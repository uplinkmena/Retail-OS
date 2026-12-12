/**
 * The till against a real PostgreSQL (TEST_DATABASE_URL = retail_os_test, wiped here): pricing with tax and
 * discounts, the stock that leaves the shelf with each sale, change and short payments, parked baskets,
 * credit sales and the customer's book, returns and voids, and the shift that has to add up at closing.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const plat = url ? require('../src/modules/platform/service') as typeof import('../src/modules/platform/service') : null;
const cat = url ? require('../src/modules/catalog/service') as typeof import('../src/modules/catalog/service') : null;
const inv = url ? require('../src/modules/inventory/service') as typeof import('../src/modules/inventory/service') : null;
const docs = url ? require('../src/modules/inventory/documents') as typeof import('../src/modules/inventory/documents') : null;
const pos = url ? require('../src/modules/pos/service') as typeof import('../src/modules/pos/service') : null;
const sales = url ? require('../src/modules/pos/sales') as typeof import('../src/modules/pos/sales') : null;
const shifts = url ? require('../src/modules/pos/shifts') as typeof import('../src/modules/pos/shifts') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const platformActor = { type: 'platform' as const, id: null, label: 'test' };
const MODULES = new Set(['catalog', 'inventory', 'warehouses', 'batches_expiry', 'serials', 'variants', 'weights', 'pos', 'cash_register', 'crm', 'credit_accounts', 'approvals']);
let A: any, B: any, userA: string, WH: string, REG: string, BRANCH: string, piece: string, userB: string;

const catCtx = (tenantId: string, userId: string) => ({ tenantId, userId, modules: MODULES, canPrice: true, canCost: true, settings: {}, actor: { type: 'user' as const, id: userId, label: 'owner' } });
const invCtx = (tenantId: string) => ({ tenantId, actor: { type: 'user' as const, id: null, label: 'tester' }, settings: inv!.invSettings({}) });

/** A till context: everything allowed unless the test says otherwise. */
function ctx(tenantId: string, over: any = {}) {
  const settings = over.settings ?? {};
  return {
    tenantId, actor: { type: 'user' as const, id: userA, label: 'cashier' }, userId: over.userId ?? userA, userLabel: 'منى',
    register: over.register === null ? null : { id: REG, branch_id: BRANCH, name: 'كاشير ١' }, branchId: BRANCH,
    warehouseId: WH, shiftId: over.shiftId ?? null,
    settings, pos: pos!.posSettings(settings), inv: inv!.invSettings(settings), modules: MODULES,
    can: over.can ?? (() => true), authorized: over.authorized ?? null,
  } as any;
}
async function product(tenantId: string, name: string, price: number, extra: any = {}): Promise<string> {
  return db!.withTenant(tenantId, async (c) => {
    const id = await cat!.writeProduct(c, catCtx(tenantId, userA) as any, {
      kind: 'product', name, base_unit_id: piece, track_inventory: true, sold_by_weight: false, track_expiry: false,
      serial_kind: 'none', status: 'active', variants: [{ price, cost: price * 0.6 }], ...extra,
    } as any);
    return (await db!.row<any>(c, `SELECT id FROM product_variants WHERE tenant_id=$1 AND product_id=$2 AND is_default`, [tenantId, id]))!.id as string;
  });
}
async function stockUp(tenantId: string, variantId: string, qty: number, cost: number, extra: any = {}) {
  return db!.withTenant(tenantId, async (c) => {
    const d = await docs!.createAdjustment(c, invCtx(tenantId), { warehouse_id: WH, kind: 'receive', lines: [{ variant_id: variantId, qty, unit_cost: cost, ...extra }], created_by: userA }, { modules: MODULES });
    return docs!.postAdjustment(c, invCtx(tenantId), d.id, { modules: MODULES, userId: userA });
  });
}
const onHand = async (tenantId: string, variantId: string) =>
  inv!.num((await db!.tone<any>(tenantId, `SELECT on_hand FROM stock_levels WHERE tenant_id=$1 AND variant_id=$2 AND warehouse_id=$3`, [tenantId, variantId, WH]))?.on_hand);
const sell = (tenantId: string, input: any, over: any = {}) => db!.withTenant(tenantId, (c) => sales!.completeSale(c, ctx(tenantId, over), input));

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  A = await plat!.createStore({ template: 'ENTERPRISE_RETAIL', name: 'ماركت أ', slug: 'pos-a', owner: { name: 'A', username: 'owner' }, branch: { name: 'الفرع الرئيسي' } }, platformActor);
  B = await plat!.createStore({ template: 'GROCERY', name: 'ماركت ب', slug: 'pos-b', owner: { name: 'B', username: 'owner' }, branch: { name: 'الفرع الرئيسي' } }, platformActor);
  const a = await db.withTenant(A.tenant.id, async (c) => ({
    user: (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id,
    wh: (await c.query(`SELECT id FROM warehouses WHERE tenant_id=$1`, [A.tenant.id])).rows[0].id,
    branch: (await c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [A.tenant.id])).rows[0].id,
    piece: (await c.query(`SELECT id FROM units WHERE code='piece' AND tenant_id=$1`, [A.tenant.id])).rows[0].id,
  }));
  userA = a.user; WH = a.wh; BRANCH = a.branch; piece = a.piece;
  REG = (await db.withTenant(A.tenant.id, (c) => c.query(`INSERT INTO registers(tenant_id, branch_id, code, name) VALUES ($1,$2,'K1','كاشير ١') RETURNING id`, [A.tenant.id, BRANCH]))).rows[0].id;
  userB = (await db.withTenant(B.tenant.id, (c) => c.query(`SELECT id FROM users LIMIT 1`))).rows[0].id;
});
after(async () => { if (db) await db.pool.end(); });

test('a cash sale takes the money, the stock and writes the ledger', { skip }, async () => {
  const v = await product(A.tenant.id, 'أرز ١ كجم', 38);
  await stockUp(A.tenant.id, v, 50, 30);
  const sale = await sell(A.tenant.id, { lines: [{ variant_id: v, qty: 2 }], payments: [{ method: 'cash', amount: 100 }] });
  assert.equal(inv!.num(sale.total), 76);
  assert.equal(inv!.num(sale.change_given), 24);
  assert.match(sale.code, /^INV-\d{6}$/);
  assert.equal(await onHand(A.tenant.id, v), 48);
  const moves = await db!.tq<any>(A.tenant.id, `SELECT qty, reason, doc_code FROM stock_moves WHERE tenant_id=$1 AND variant_id=$2 AND reason='sale'`, [A.tenant.id, v]);
  assert.equal(moves.length, 1);
  assert.equal(inv!.num(moves[0].qty), -2);
  assert.equal(moves[0].doc_code, sale.code);
  assert.equal(inv!.num(sale.cost_total), 60, 'profit needs the cost that actually left the shelf');
});

test('a payment that does not cover the basket is refused', { skip }, async () => {
  const v = await product(A.tenant.id, 'سكر ١ كجم', 36);
  await stockUp(A.tenant.id, v, 10, 28);
  await assert.rejects(() => sell(A.tenant.id, { lines: [{ variant_id: v, qty: 2 }], payments: [{ method: 'cash', amount: 50 }] }), /Payment is short/);
  assert.equal(await onHand(A.tenant.id, v), 10, 'the failed sale changed nothing');
  await assert.rejects(() => sell(A.tenant.id, { lines: [{ variant_id: v, qty: 1 }], payments: [{ method: 'card', amount: 100 }] }), /Only cash can give change/);
});

test('tax: an inclusive price already contains it, an exclusive one adds it', { skip }, async () => {
  const v = await product(A.tenant.id, 'شاي ٢٥٠ جم', 100);
  await stockUp(A.tenant.id, v, 20, 60);
  const incl = await sell(A.tenant.id, { lines: [{ variant_id: v, qty: 1 }], payments: [{ method: 'cash', amount: 100 }] }, { settings: { tax: { enabled: true, rate: 14, inclusive: true } } });
  assert.equal(inv!.num(incl.total), 100);
  assert.equal(inv!.num(incl.tax_total), 12.28);
  assert.equal(inv!.num(incl.subtotal), 87.72);
  const excl = await sell(A.tenant.id, { lines: [{ variant_id: v, qty: 1 }], payments: [{ method: 'cash', amount: 114 }] }, { settings: { tax: { enabled: true, rate: 14, inclusive: false } } });
  assert.equal(inv!.num(excl.total), 114);
  assert.equal(inv!.num(excl.tax_total), 14);
});

test('discounts: within the limit anyone may, above it needs a manager', { skip }, async () => {
  const v = await product(A.tenant.id, 'زيت ٨٠٠ مل', 100);
  await stockUp(A.tenant.id, v, 30, 70);
  const cashier = (p: string) => ['pos.sell', 'pos.discount'].includes(p);
  const ok = await sell(A.tenant.id, { lines: [{ variant_id: v, qty: 1 }], discount_pct: 10, payments: [{ method: 'cash', amount: 90 }] }, { can: cashier, settings: { pos: { max_discount_pct: 10 } } });
  assert.equal(inv!.num(ok.total), 90);
  assert.equal(inv!.num(ok.discount_total), 10);
  await assert.rejects(
    () => sell(A.tenant.id, { lines: [{ variant_id: v, qty: 1 }], discount_pct: 25, payments: [{ method: 'cash', amount: 75 }] }, { can: cashier, settings: { pos: { max_discount_pct: 10 } } }),
    /above the 10% limit/);
  const allowed = await sell(A.tenant.id, { lines: [{ variant_id: v, qty: 1 }], discount_pct: 25, payments: [{ method: 'cash', amount: 75 }] },
    { can: cashier, settings: { pos: { max_discount_pct: 10 } }, authorized: { userId: userA, label: 'المدير', actions: new Set(['pos.discount_override']) } });
  assert.equal(inv!.num(allowed.total), 75);
  assert.equal(allowed.authorized_by, userA, 'the manager who allowed it is on the invoice');
});

test('a price can only be typed over by someone allowed to', { skip }, async () => {
  const v = await product(A.tenant.id, 'مكرونة', 20);
  await stockUp(A.tenant.id, v, 10, 12);
  await assert.rejects(() => sell(A.tenant.id, { lines: [{ variant_id: v, qty: 1, unit_price: 5 }], payments: [{ method: 'cash', amount: 5 }] }, { can: (p: string) => p === 'pos.sell' }), /Price override/);
  const s = await sell(A.tenant.id, { lines: [{ variant_id: v, qty: 1, unit_price: 5 }], payments: [{ method: 'cash', amount: 5 }] });
  assert.equal(inv!.num(s.total), 5);
});

test('an invoice discount is spread over the lines so the totals still add up', { skip }, async () => {
  const a = await product(A.tenant.id, 'صابون', 30);
  const b = await product(A.tenant.id, 'شامبو', 70);
  await stockUp(A.tenant.id, a, 10, 20); await stockUp(A.tenant.id, b, 10, 45);
  const s = await sell(A.tenant.id, { lines: [{ variant_id: a, qty: 1 }, { variant_id: b, qty: 1 }], discount_amount: 10, payments: [{ method: 'cash', amount: 90 }] });
  assert.equal(inv!.num(s.total), 90);
  const lines = await db!.tq<any>(A.tenant.id, `SELECT total, discount_amount FROM sale_lines WHERE tenant_id=$1 AND sale_id=$2 ORDER BY sort`, [A.tenant.id, s.id]);
  assert.equal(inv!.num(lines[0].total) + inv!.num(lines[1].total), 90, 'the lines add up to what the customer paid');
  assert.equal(inv!.num(lines[0].discount_amount) + inv!.num(lines[1].discount_amount), 10);
});

test('selling more than is on the shelf is refused', { skip }, async () => {
  const v = await product(A.tenant.id, 'عدس', 55);
  await stockUp(A.tenant.id, v, 3, 40);
  await assert.rejects(() => sell(A.tenant.id, { lines: [{ variant_id: v, qty: 5 }], payments: [{ method: 'cash', amount: 275 }] }), /Not enough stock/);
  assert.equal(await onHand(A.tenant.id, v), 3);
  assert.equal((await db!.tq(A.tenant.id, `SELECT 1 FROM sales WHERE tenant_id=$1 AND status='completed' AND total=275`, [A.tenant.id])).length, 0);
});

test('a phone is sold by its IMEI and leaves stock by that number', { skip }, async () => {
  const v = await product(A.tenant.id, 'موبايل', 18000, { serial_kind: 'imei' });
  await stockUp(A.tenant.id, v, 2, 15000, { serials: ['356938035643809', '356938035643810'] });
  const s = await sell(A.tenant.id, { lines: [{ variant_id: v, qty: 1, serials: ['356938035643809'] }], payments: [{ method: 'card', amount: 18000, reference: '4242' }] });
  assert.equal(inv!.num(s.total), 18000);
  assert.equal(await onHand(A.tenant.id, v), 1);
  const sold = await db!.tone<any>(A.tenant.id, `SELECT status, sold_at FROM stock_serials WHERE tenant_id=$1 AND serial='356938035643809'`, [A.tenant.id]);
  assert.equal(sold.status, 'sold');
  assert.ok(sold.sold_at);
  await assert.rejects(() => sell(A.tenant.id, { lines: [{ variant_id: v, qty: 1 }], payments: [{ method: 'cash', amount: 18000 }] }), /Pick the serial numbers/);
});

test('the IMEI scanned off a phone box finds that phone, and says why when it cannot be sold', { skip }, async () => {
  const v = await product(A.tenant.id, 'موبايل سكان', 9000, { serial_kind: 'imei' });
  await stockUp(A.tenant.id, v, 2, 7000, { serials: ['490154203237518', 'r58n12abcd'] });
  const scan = (code: string, wh = WH) => db!.withTenant(A.tenant.id, (c) => inv!.serialForScan(c, A.tenant.id, wh, code));
  const hit = await scan('490154203237518');
  assert.equal(hit?.variant_id, v);
  assert.equal(hit?.serial, '490154203237518');
  // a serial with letters typed in another case comes back exactly as it was stored
  assert.equal((await scan('R58N12ABCD'))?.serial, 'r58n12abcd');
  // a number no piece has is not a serial: the till goes on to SKUs
  assert.equal(await scan('6221033123456'), null);
  assert.equal(await scan('a b'), null);
  await sell(A.tenant.id, { lines: [{ variant_id: v, qty: 1, serials: ['490154203237518'] }], payments: [{ method: 'cash', amount: 9000 }] });
  await assert.rejects(() => scan('490154203237518'), (e: any) => /is sold/.test(e.message) && /اتباع قبل كده/.test(e.messageAr));
  // another branch's shelf
  const other = await db!.withTenant(A.tenant.id, async (c) => (await c.query(`INSERT INTO warehouses(tenant_id, name, code) VALUES ($1, 'مخزن السكان', 'WSCAN') RETURNING id`, [A.tenant.id])).rows[0].id);
  await assert.rejects(() => scan('R58N12ABCD', other), (e: any) => /another warehouse/.test(e.message));
  // another store never sees this store's phones
  assert.equal(await db!.withTenant(B.tenant.id, (c) => inv!.serialForScan(c, B.tenant.id, WH, 'r58n12abcd')), null);
});

test('an expiry-tracked item goes out of the lot that expires first', { skip }, async () => {
  const v = await product(A.tenant.id, 'لبن ١ لتر', 42, { track_expiry: true });
  await stockUp(A.tenant.id, v, 10, 30, { batch_no: 'L-LATE', expires_on: '2027-06-01' });
  await stockUp(A.tenant.id, v, 10, 31, { batch_no: 'L-SOON', expires_on: '2027-01-01' });
  await sell(A.tenant.id, { lines: [{ variant_id: v, qty: 12 }], payments: [{ method: 'cash', amount: 504 }] });
  const lots = await db!.tq<any>(A.tenant.id, `SELECT batch_no, qty FROM stock_batches WHERE tenant_id=$1 AND variant_id=$2 ORDER BY expires_on`, [A.tenant.id, v]);
  assert.deepEqual(lots.map((l) => [l.batch_no, inv!.num(l.qty)]), [['L-SOON', 0], ['L-LATE', 8]]);
});

test('a parked basket becomes the sale without selling anything twice', { skip }, async () => {
  const v = await product(A.tenant.id, 'بسكويت', 15);
  await stockUp(A.tenant.id, v, 20, 9);
  const parked = await db!.withTenant(A.tenant.id, (c) => sales!.parkSale(c, ctx(A.tenant.id), { lines: [{ variant_id: v, qty: 3 }], label: 'الست أم محمد' }));
  assert.equal(await onHand(A.tenant.id, v), 20, 'parking does not touch stock');
  const done = await sell(A.tenant.id, { lines: [{ variant_id: v, qty: 3 }], payments: [{ method: 'cash', amount: 45 }], sale_id: parked.id });
  assert.equal(done.id, parked.id, 'the same invoice number is kept');
  assert.equal(done.code, parked.code);
  assert.equal(await onHand(A.tenant.id, v), 17);
  assert.equal((await db!.tq(A.tenant.id, `SELECT 1 FROM sale_lines WHERE tenant_id=$1 AND sale_id=$2`, [A.tenant.id, parked.id])).length, 1, 'lines were replaced, not doubled');
});

test('credit: it needs a customer with a limit, and it lands in the credit book', { skip }, async () => {
  const v = await product(A.tenant.id, 'كرتونة مياه', 90);
  await stockUp(A.tenant.id, v, 20, 70);
  const cust = await db!.withTenant(A.tenant.id, (c) => db!.row<any>(c, `INSERT INTO customers(tenant_id, code, name, phone, credit_limit) VALUES ($1,'CUS-000001','الحاج سيد','01000000001',200) RETURNING id`, [A.tenant.id]));
  await assert.rejects(() => sell(A.tenant.id, { lines: [{ variant_id: v, qty: 1 }], payments: [{ method: 'credit', amount: 90 }] }), /credit sale needs a customer/);
  const s = await sell(A.tenant.id, { lines: [{ variant_id: v, qty: 1 }], customer_id: cust!.id, payments: [{ method: 'cash', amount: 40 }, { method: 'credit', amount: 50 }] });
  assert.equal(inv!.num(s.credit_total), 50);
  const after = await db!.tone<any>(A.tenant.id, `SELECT balance, orders_count FROM customers WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, cust!.id]);
  assert.equal(inv!.num(after.balance), 50);
  assert.equal(after.orders_count, 1);
  const led = await db!.tq<any>(A.tenant.id, `SELECT kind, amount, balance_after FROM customer_ledger WHERE tenant_id=$1 AND customer_id=$2`, [A.tenant.id, cust!.id]);
  assert.deepEqual(led.map((l) => [l.kind, inv!.num(l.amount), inv!.num(l.balance_after)]), [['sale', 50, 50]]);
  await assert.rejects(() => sell(A.tenant.id, { lines: [{ variant_id: v, qty: 2 }], customer_id: cust!.id, payments: [{ method: 'credit', amount: 180 }] }), /Over the credit limit/);
});

test('the credit book is append-only', { skip }, async () => {
  await assert.rejects(() => db!.tq(A.tenant.id, `UPDATE customer_ledger SET amount = 1 WHERE tenant_id=$1`, [A.tenant.id]), /append-only/);
});

test('a return puts the goods back and the money out', { skip }, async () => {
  const v = await product(A.tenant.id, 'تيشيرت', 250);
  await stockUp(A.tenant.id, v, 10, 150);
  const s = await sell(A.tenant.id, { lines: [{ variant_id: v, qty: 3 }], payments: [{ method: 'cash', amount: 750 }] });
  const line = await db!.tone<any>(A.tenant.id, `SELECT id FROM sale_lines WHERE tenant_id=$1 AND sale_id=$2`, [A.tenant.id, s.id]);
  await assert.rejects(
    () => db!.withTenant(A.tenant.id, (c) => sales!.returnSale(c, ctx(A.tenant.id), { original_sale_id: s.id, lines: [{ line_id: line.id, qty: 1 }], refunds: [{ method: 'cash', amount: 100 }] })),
    /Refund must equal/);
  const ret = await db!.withTenant(A.tenant.id, (c) => sales!.returnSale(c, ctx(A.tenant.id), { original_sale_id: s.id, lines: [{ line_id: line.id, qty: 1 }], refunds: [{ method: 'cash', amount: 250 }], reason: 'المقاس مش مظبوط' }));
  assert.match(ret.code, /^RET-\d{6}$/);
  assert.equal(inv!.num(ret.total), 250);
  assert.equal(await onHand(A.tenant.id, v), 8, 'the piece is back on the shelf');
  const orig = await db!.tone<any>(A.tenant.id, `SELECT returned_total FROM sales WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, s.id]);
  assert.equal(inv!.num(orig.returned_total), 250);
  await assert.rejects(
    () => db!.withTenant(A.tenant.id, (c) => sales!.returnSale(c, ctx(A.tenant.id), { original_sale_id: s.id, lines: [{ line_id: line.id, qty: 3 }], refunds: [{ method: 'cash', amount: 750 }] })),
    /Return quantity is out of range/);
});

test('a damaged return refunds the customer but does not go back on the shelf', { skip }, async () => {
  const v = await product(A.tenant.id, 'كوباية زجاج', 40);
  await stockUp(A.tenant.id, v, 10, 25);
  const s = await sell(A.tenant.id, { lines: [{ variant_id: v, qty: 2 }], payments: [{ method: 'cash', amount: 80 }] });
  const line = await db!.tone<any>(A.tenant.id, `SELECT id FROM sale_lines WHERE tenant_id=$1 AND sale_id=$2`, [A.tenant.id, s.id]);
  await db!.withTenant(A.tenant.id, (c) => sales!.returnSale(c, ctx(A.tenant.id), { original_sale_id: s.id, lines: [{ line_id: line.id, qty: 1, restock: false }], refunds: [{ method: 'cash', amount: 40 }] }));
  assert.equal(await onHand(A.tenant.id, v), 8, 'the broken one is not counted back in');
});

test('voiding a sale undoes the stock and the credit', { skip }, async () => {
  const v = await product(A.tenant.id, 'مروحة', 700);
  await stockUp(A.tenant.id, v, 5, 500);
  const cust = await db!.withTenant(A.tenant.id, (c) => db!.row<any>(c, `INSERT INTO customers(tenant_id, code, name, credit_limit) VALUES ($1,'CUS-000002','عم رجب',1000) RETURNING id`, [A.tenant.id]));
  const s = await sell(A.tenant.id, { lines: [{ variant_id: v, qty: 1 }], customer_id: cust!.id, payments: [{ method: 'credit', amount: 700 }] });
  assert.equal(await onHand(A.tenant.id, v), 4);
  await db!.withTenant(A.tenant.id, (c) => sales!.voidSale(c, ctx(A.tenant.id), s.id, 'اتسجلت بالغلط'));
  assert.equal(await onHand(A.tenant.id, v), 5, 'the goods came back');
  assert.equal(inv!.num((await db!.tone<any>(A.tenant.id, `SELECT balance FROM customers WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, cust!.id])).balance), 0);
  const voided = await db!.tone<any>(A.tenant.id, `SELECT status, void_reason FROM sales WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, s.id]);
  assert.equal(voided.status, 'voided');
  await assert.rejects(() => db!.withTenant(A.tenant.id, (c) => sales!.voidSale(c, ctx(A.tenant.id), s.id, 'تاني')), /Sale is voided/);
});

test('a sale with a return on it cannot be voided', { skip }, async () => {
  const v = await product(A.tenant.id, 'شاحن', 120);
  await stockUp(A.tenant.id, v, 6, 80);
  const s = await sell(A.tenant.id, { lines: [{ variant_id: v, qty: 2 }], payments: [{ method: 'cash', amount: 240 }] });
  const line = await db!.tone<any>(A.tenant.id, `SELECT id FROM sale_lines WHERE tenant_id=$1 AND sale_id=$2`, [A.tenant.id, s.id]);
  await db!.withTenant(A.tenant.id, (c) => sales!.returnSale(c, ctx(A.tenant.id), { original_sale_id: s.id, lines: [{ line_id: line.id, qty: 1 }], refunds: [{ method: 'cash', amount: 120 }] }));
  await assert.rejects(() => db!.withTenant(A.tenant.id, (c) => sales!.voidSale(c, ctx(A.tenant.id), s.id, 'إلغاء')), /already has returns/);
});

test('the drawer has to add up: float + cash sales − refunds + in − out', { skip }, async () => {
  const v = await product(A.tenant.id, 'عيش', 5);
  await stockUp(A.tenant.id, v, 200, 3);
  const shiftCtx = { tenantId: A.tenant.id, actor: { type: 'user' as const, id: userA, label: 'منى' }, userId: userA, userLabel: 'منى' };
  const sh = await db!.withTenant(A.tenant.id, (c) => shifts!.openShift(c, shiftCtx, { register_id: REG, opening_float: 500 }));
  await assert.rejects(() => db!.withTenant(A.tenant.id, (c) => shifts!.openShift(c, shiftCtx, { register_id: REG, opening_float: 100 })), /already has an open shift/);

  await sell(A.tenant.id, { lines: [{ variant_id: v, qty: 10 }], payments: [{ method: 'cash', amount: 100 }] }, { shiftId: sh.id });   // 50, change 50
  await sell(A.tenant.id, { lines: [{ variant_id: v, qty: 4 }], payments: [{ method: 'card', amount: 20 }] }, { shiftId: sh.id });     // card, not cash
  await db!.withTenant(A.tenant.id, (c) => shifts!.addMovement(c, shiftCtx, { shift_id: sh.id, kind: 'expense', amount: 30, reason: 'مياه للفرع' }));
  await db!.withTenant(A.tenant.id, (c) => shifts!.addMovement(c, shiftCtx, { shift_id: sh.id, kind: 'in', amount: 200, reason: 'فكة من الخزنة' }));

  const totals = await db!.withTenant(A.tenant.id, (c) => shifts!.shiftTotals(c, A.tenant.id, sh.id));
  assert.equal(totals.expected_cash, 720, '500 + 50 cash + 200 in − 30 expense');
  assert.equal(totals.sales_total, 70);
  assert.equal(totals.by_method.find((m) => m.method === 'card')!.net, 20);

  const closed = await db!.withTenant(A.tenant.id, (c) => shifts!.closeShift(c, shiftCtx, sh.id, { counted_cash: 715 }));
  assert.equal(inv!.num(closed.expected_cash), 720);
  assert.equal(inv!.num(closed.variance), -5, 'five pounds short, and it says so');
  assert.equal(closed.status, 'closed');
});

test('a shift cannot close with a basket still parked on it', { skip }, async () => {
  const v = await product(A.tenant.id, 'جبنة', 160);
  await stockUp(A.tenant.id, v, 10, 120);
  const shiftCtx = { tenantId: A.tenant.id, actor: { type: 'user' as const, id: userA, label: 'منى' }, userId: userA, userLabel: 'منى' };
  const sh = await db!.withTenant(A.tenant.id, (c) => shifts!.openShift(c, shiftCtx, { register_id: REG, opening_float: 100 }));
  await db!.withTenant(A.tenant.id, (c) => sales!.parkSale(c, ctx(A.tenant.id, { shiftId: sh.id }), { lines: [{ variant_id: v, qty: 1 }], label: 'مستني' }));
  await assert.rejects(() => db!.withTenant(A.tenant.id, (c) => shifts!.closeShift(c, shiftCtx, sh.id, { counted_cash: 100 })), /parked baskets/);
  await db!.tq(A.tenant.id, `DELETE FROM sales WHERE tenant_id=$1 AND status='parked'`, [A.tenant.id]);
  await db!.withTenant(A.tenant.id, (c) => shifts!.closeShift(c, shiftCtx, sh.id, { counted_cash: 100 }));
});

test('one store never sees another store\'s sales', { skip }, async () => {
  const mine = await db!.tq(A.tenant.id, `SELECT 1 FROM sales WHERE tenant_id=$1`, [A.tenant.id]);
  assert.ok(mine.length > 0);
  assert.equal((await db!.tq(B.tenant.id, `SELECT 1 FROM sales`)).length, 0);
  assert.equal((await db!.tq(B.tenant.id, `SELECT 1 FROM customer_ledger`)).length, 0);
  assert.equal((await db!.pool.query(`SELECT count(*)::int AS n FROM sales`)).rows[0].n, 0, 'without a tenant in the session, RLS shows nothing');
});
