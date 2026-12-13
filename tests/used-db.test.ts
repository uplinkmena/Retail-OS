/**
 * The used-goods business against a real PostgreSQL (TEST_DATABASE_URL = retail_os_test, wiped here): buying devices on one invoice,
 * their costs and status, selling them on invoices of their own numbers, people's accounts, the cash box and its closing — and that
 * none of it touches the shop: its stock, its till sales, its drawers and shifts, its customers or their credit book (and the other way
 * round). The ten isolation tests asked for in the brief are marked TEST 1 … TEST 10.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.REDIS_URL = process.env.REDIS_URL || 'memory';
const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const plat = url ? require('../src/modules/platform/service') as typeof import('../src/modules/platform/service') : null;
const cat = url ? require('../src/modules/catalog/service') as typeof import('../src/modules/catalog/service') : null;
const inv = url ? require('../src/modules/inventory/service') as typeof import('../src/modules/inventory/service') : null;
const docs = url ? require('../src/modules/inventory/documents') as typeof import('../src/modules/inventory/documents') : null;
const pos = url ? require('../src/modules/pos/service') as typeof import('../src/modules/pos/service') : null;
const sales = url ? require('../src/modules/pos/sales') as typeof import('../src/modules/pos/sales') : null;
const shifts = url ? require('../src/modules/pos/shifts') as typeof import('../src/modules/pos/shifts') : null;
const ug = url ? require('../src/modules/used/core') as typeof import('../src/modules/used/core') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const platformActor = { type: 'platform' as const, id: null, label: 'test' };
const MODULES = new Set(['catalog', 'inventory', 'warehouses', 'serials', 'variants', 'pos', 'cash_register', 'crm', 'credit_accounts', 'used_goods']);
let A: any, B: any, userA: string, WH: string, REG: string, BRANCH: string, piece: string, SHIFT: string, regular: string;

/** A valid IMEI from any 14 digits: the 15th is the Luhn digit. */
function imei(body14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) { let d = Number(body14[i]); if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; } sum += d; }
  return body14 + ((10 - (sum % 10)) % 10);
}
let seq = 0;
const nextImei = () => imei(`35693803${String(100000 + ++seq).slice(-6)}`);

const uctx = (tenantId = A.tenant.id) => ({ tenantId, actor: { type: 'user' as const, id: userA, label: 'منى' }, userId: userA, userLabel: 'منى', timezone: 'Africa/Cairo', country: 'EG' });
const U = <T>(fn: (c: any) => Promise<T>, tenantId = A.tenant.id) => db!.withTenant(tenantId, fn);
const catCtx = (tenantId: string) => ({ tenantId, userId: userA, modules: MODULES, canPrice: true, canCost: true, settings: {}, actor: { type: 'user' as const, id: userA, label: 'owner' } });
const invCtx = (tenantId: string) => ({ tenantId, actor: { type: 'user' as const, id: null, label: 'tester' }, settings: inv!.invSettings({}) });
function posCtx(tenantId: string) {
  return { tenantId, actor: { type: 'user' as const, id: userA, label: 'cashier' }, userId: userA, userLabel: 'منى', register: { id: REG, branch_id: BRANCH, name: 'كاشير ١' }, branchId: BRANCH,
    warehouseId: WH, shiftId: SHIFT, settings: {}, pos: pos!.posSettings({}), inv: inv!.invSettings({}), modules: MODULES, can: () => true, authorized: null } as any;
}
const shiftCtx = () => ({ tenantId: A.tenant.id, actor: { type: 'user' as const, id: userA, label: 'منى' }, userId: userA, userLabel: 'منى' });

/** Everything of the shop that the used-goods business must never move. */
async function shopState() {
  return U(async (c) => ({
    stock: inv!.num((await c.query(`SELECT coalesce(sum(on_hand),0) AS s FROM stock_levels WHERE tenant_id=$1`, [A.tenant.id])).rows[0].s),
    moves: Number((await c.query(`SELECT count(*) AS n FROM stock_moves WHERE tenant_id=$1`, [A.tenant.id])).rows[0].n),
    sales: Number((await c.query(`SELECT count(*) AS n FROM sales WHERE tenant_id=$1`, [A.tenant.id])).rows[0].n),
    drawer: (await shifts!.shiftTotals(c, A.tenant.id, SHIFT)).expected_cash,
    credit: inv!.num((await c.query(`SELECT coalesce(sum(balance),0) AS s FROM customers WHERE tenant_id=$1`, [A.tenant.id])).rows[0].s),
    customers: Number((await c.query(`SELECT count(*) AS n FROM customers WHERE tenant_id=$1`, [A.tenant.id])).rows[0].n),
    serials: Number((await c.query(`SELECT count(*) AS n FROM stock_serials WHERE tenant_id=$1`, [A.tenant.id])).rows[0].n),
  }));
}
/** Everything of the used-goods business the shop must never move. */
async function usedState() {
  return U(async (c) => ({
    box: await ug!.boxCash(c, A.tenant.id, BRANCH),
    devices: Number((await c.query(`SELECT count(*) AS n FROM ug_devices WHERE tenant_id=$1`, [A.tenant.id])).rows[0].n),
    sales: Number((await c.query(`SELECT count(*) AS n FROM ug_sales WHERE tenant_id=$1`, [A.tenant.id])).rows[0].n),
    accounts: inv!.num((await c.query(`SELECT coalesce(sum(balance),0) AS s FROM ug_accounts WHERE tenant_id=$1`, [A.tenant.id])).rows[0].s),
    movements: Number((await c.query(`SELECT count(*) AS n FROM ug_cash WHERE tenant_id=$1`, [A.tenant.id])).rows[0].n),
  }));
}
const phone = { category: 'phone' as const, brand: 'Samsung', model: 'A55', grade: 'good' as const };
const buy = (devices: any[], paid: number, seller: any = { name: 'أحمد البائع', phone: '01011112222' }, tenantId?: string) =>
  U((c) => ug!.createPurchase(c, uctx(tenantId), { branch_id: tenantId && tenantId !== A.tenant.id ? BRANCH_B : BRANCH, seller, devices, paid, method: 'cash' }), tenantId);
let BRANCH_B: string;
const ready = (id: string) => U(async (c) => { await ug!.moveDevice(c, uctx(), id, 'ready'); });
const sellUg = (lines: any[], paid: number, extra: any = {}) => U((c) => ug!.createSale(c, uctx(), { branch_id: BRANCH, lines, paid, method: 'cash', ...extra }));

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  A = await plat!.createStore({ template: 'ELECTRONICS', name: 'موبايلات أ', slug: 'ug-a', owner: { name: 'A', username: 'owner' }, branch: { name: 'الرئيسي' } }, platformActor);
  B = await plat!.createStore({ template: 'ELECTRONICS', name: 'موبايلات ب', slug: 'ug-b', owner: { name: 'B', username: 'owner' }, branch: { name: 'الرئيسي' } }, platformActor);
  const a = await U(async (c) => ({
    user: (await c.query(`SELECT id FROM users WHERE tenant_id=$1 LIMIT 1`, [A.tenant.id])).rows[0].id,
    wh: (await c.query(`SELECT id FROM warehouses WHERE tenant_id=$1`, [A.tenant.id])).rows[0].id,
    branch: (await c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [A.tenant.id])).rows[0].id,
    piece: (await c.query(`SELECT id FROM units WHERE code='piece' AND tenant_id=$1`, [A.tenant.id])).rows[0].id,
  }));
  userA = a.user; WH = a.wh; BRANCH = a.branch; piece = a.piece;
  BRANCH_B = (await U((c) => c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [B.tenant.id]), B.tenant.id)).rows[0].id;
  REG = (await U((c) => c.query(`INSERT INTO registers(tenant_id, branch_id, code, name) VALUES ($1,$2,'K1','كاشير ١') RETURNING id`, [A.tenant.id, BRANCH]))).rows[0].id;
  SHIFT = (await U((c) => shifts!.openShift(c, shiftCtx(), { register_id: REG, opening_float: 500 }))).id;
  regular = await U(async (c) => {
    const id = await cat!.writeProduct(c, catCtx(A.tenant.id) as any, { kind: 'product', name: 'شاحن أصلي', base_unit_id: piece, track_inventory: true, sold_by_weight: false, track_expiry: false, serial_kind: 'none', status: 'active', variants: [{ price: 1000, cost: 600 }] } as any);
    return (await db!.row<any>(c, `SELECT id FROM product_variants WHERE tenant_id=$1 AND product_id=$2 AND is_default`, [A.tenant.id, id]))!.id as string;
  });
  await U(async (c) => {
    const d = await docs!.createAdjustment(c, invCtx(A.tenant.id), { warehouse_id: WH, kind: 'receive', lines: [{ variant_id: regular, qty: 10, unit_cost: 600 }], created_by: userA }, { modules: MODULES });
    await docs!.postAdjustment(c, invCtx(A.tenant.id), d.id, { modules: MODULES, userId: userA });
  });
});
after(async () => { if (db) await db.pool.end(); });

test('an IMEI is checked by its Luhn digit', () => {
  const ok = imei('49015420323751');
  assert.equal(ok, '490154203237518');
  assert.equal(require('../src/modules/used/core').imeiValid(ok), true);
  assert.equal(require('../src/modules/used/core').imeiValid('490154203237519'), false);
  assert.equal(require('../src/modules/used/core').imeiValid('49015420323751'), false);
});

test('the box starts with its own opening balance, once', { skip }, async () => {
  await U((c) => ug!.boxEntry(c, uctx(), { branch_id: BRANCH, kind: 'opening', amount: 20000, reason: 'رصيد أول المدة' }));
  assert.equal((await usedState()).box, 20000);
  await assert.rejects(U((c) => ug!.boxEntry(c, uctx(), { branch_id: BRANCH, kind: 'opening', amount: 5, reason: 'تاني' })), /The box has started/);
});

test('TEST 1 – a regular till sale of 1,000 moves the shop and nothing of the used-goods business', { skip }, async () => {
  const used0 = await usedState(); const shop0 = await shopState();
  const s = await U((c) => sales!.completeSale(c, posCtx(A.tenant.id), { lines: [{ variant_id: regular, qty: 1 }], payments: [{ method: 'cash', amount: 1000 }] }));
  assert.equal(inv!.num(s.total), 1000);
  const shop1 = await shopState();
  assert.equal(shop1.sales, shop0.sales + 1);
  assert.equal(shop1.drawer, shop0.drawer + 1000);
  assert.equal(shop1.stock, shop0.stock - 1);
  assert.deepEqual(await usedState(), used0, 'the used-goods box, devices, invoices and accounts did not move');
});

test('TEST 2 – buying a used device for 5,000 moves only the used-goods devices and box', { skip }, async () => {
  const used0 = await usedState(); const shop0 = await shopState();
  const im = nextImei();
  const r = await buy([{ ...phone, imei1: im, cost: 5000, evaluated: 4800 }], 5000);
  assert.match(r.purchase.code, /^UGP-\d{6}$/);
  assert.match(r.devices[0].code, /^UG-\d{6}$/);
  assert.equal(r.devices[0].status, 'purchased');
  const used1 = await usedState();
  assert.equal(used1.devices, used0.devices + 1);
  assert.equal(used1.box, used0.box - 5000);
  assert.equal(used1.accounts, used0.accounts, 'paid in full: nobody is owed anything');
  const shop1 = await shopState();
  assert.deepEqual({ ...shop1 }, { ...shop0 }, 'shop stock, serials, till sales, drawer and credit book did not move');
  // the seller is in the used-goods business's own list of people, and never becomes a shop customer
  const who = await U((c) => c.query(`SELECT name, balance FROM ug_accounts WHERE tenant_id=$1 AND phone LIKE '%1011112222'`, [A.tenant.id]));
  assert.equal(who.rows.length, 1);
  assert.equal(who.rows[0].name, 'أحمد البائع');
  assert.equal(shop1.customers, shop0.customers, 'no shop customer was made');
  // the same seller coming back is found by phone, not made twice
  await buy([{ ...phone, imei1: nextImei(), cost: 50 }], 50);
  assert.equal((await U((c) => c.query(`SELECT count(*)::int AS n FROM ug_accounts WHERE tenant_id=$1 AND phone LIKE '%1011112222'`, [A.tenant.id]))).rows[0].n, 1);
});

test('a purchase refuses a 0 price, a wrong IMEI, a device already in the shop, the same number twice, and cash the box does not have', { skip }, async () => {
  const used0 = await usedState();
  await assert.rejects(buy([{ ...phone, imei1: nextImei(), cost: 0 }], 0), /Price/);
  await assert.rejects(buy([{ ...phone, imei1: '490154203237519', cost: 100 }], 0), /is not valid/);
  const im = nextImei();
  await buy([{ ...phone, imei1: im, cost: 100 }], 0);
  await assert.rejects(buy([{ ...phone, imei1: im, cost: 100 }], 0), /already in the shop/);
  await assert.rejects(buy([{ ...phone, serial: 'ABC', imei1: null, cost: 100 }, { ...phone, serial: 'abc', cost: 100 }], 0), /on two devices/);
  await assert.rejects(buy([{ ...phone, imei1: nextImei(), cost: 100 }], 101), /Paid/);
  await assert.rejects(buy([{ ...phone, imei1: nextImei(), cost: 10_000_000 }], 10_000_000), /used-goods box holds/);
  const used1 = await usedState();
  assert.equal(used1.devices, used0.devices + 1, 'only the one good purchase was kept');
  assert.equal(used1.box, used0.box);
});

test('one invoice for two devices paid in part: the seller is owed the rest on the used-goods account, and is paid from the box', { skip }, async () => {
  const shop0 = await shopState(); const used0 = await usedState();
  const r = await buy([{ ...phone, imei1: nextImei(), imei2: nextImei(), cost: 3000 }, { ...phone, model: 'S21', imei1: nextImei(), cost: 2000 }], 4000, { name: 'محمود', phone: '01022223333', national_id: '29001011234567' });
  assert.equal(r.devices.length, 2);
  assert.equal(inv!.num(r.purchase.total), 5000);
  const acc = await U((c) => c.query(`SELECT * FROM ug_accounts WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, r.purchase.account_id]));
  assert.equal(inv!.num(acc.rows[0].balance), -1000, 'the shop owes the seller 1,000');
  assert.equal(acc.rows[0].national_id, '29001011234567');
  await assert.rejects(U((c) => ug!.settleAccount(c, uctx(), r.purchase.account_id, 'pay', { branch_id: BRANCH, amount: 1500 })), /More than owed/);
  await assert.rejects(U((c) => ug!.settleAccount(c, uctx(), r.purchase.account_id, 'collect', { branch_id: BRANCH, amount: 10 })), /More than owed/);
  const paid = await U((c) => ug!.settleAccount(c, uctx(), r.purchase.account_id, 'pay', { branch_id: BRANCH, amount: 1000 }));
  assert.equal(paid.balance, 0);
  const used1 = await usedState();
  assert.equal(used1.box, used0.box - 4000 - 1000);
  assert.deepEqual(await shopState(), shop0);
  const ledger = await U((c) => c.query(`SELECT kind, amount, balance_after FROM ug_ledger WHERE tenant_id=$1 AND account_id=$2 ORDER BY created_at, id`, [A.tenant.id, r.purchase.account_id]));
  assert.deepEqual(ledger.rows.map((l: any) => [l.kind, inv!.num(l.amount), inv!.num(l.balance_after)]), [['purchase', -1000, -1000], ['pay', 1000, 0]]);
});

test('TEST 10 + TEST 3 – bought at 5,000, repaired for 300, sold at 6,500: profit 1,200, and only the used-goods books move', { skip }, async () => {
  const r = await buy([{ ...phone, model: 'iPhone 12', brand: 'Apple', imei1: nextImei(), cost: 5000 }], 5000);
  const dev = r.devices[0];
  await U((c) => ug!.moveDevice(c, uctx(), dev.id, 'maintenance'));
  await U((c) => ug!.addCost(c, uctx(), dev.id, { kind: 'repair', amount: 300, note: 'شاشة', paid: 'box' }));
  await U((c) => ug!.inspectDevice(c, uctx(), dev.id, { grade: 'very_good', checks: { screen: true, battery: true }, battery: 88 }));
  await ready(dev.id);
  const shop0 = await shopState(); const used0 = await usedState();
  const sale = await sellUg([{ device_id: dev.id, price: 6500 }], 6500, { customer: { name: 'كريم', phone: '01033334444' } });
  assert.match(sale.code, /^UGS-\d{6}$/);
  const line = await U((c) => c.query(`SELECT price, net, cost FROM ug_sale_lines WHERE tenant_id=$1 AND sale_id=$2`, [A.tenant.id, sale.id]));
  assert.deepEqual([inv!.num(line.rows[0].net), inv!.num(line.rows[0].cost)], [6500, 5300]);
  assert.equal(inv!.num(line.rows[0].net) - inv!.num(line.rows[0].cost), 1200);
  const d = await U((c) => c.query(`SELECT status, cost, extra_cost FROM ug_devices WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, dev.id]));
  assert.equal(d.rows[0].status, 'sold');
  assert.equal(inv!.num(d.rows[0].cost), 5000, 'the purchase price never changes');
  assert.equal(inv!.num(d.rows[0].extra_cost), 300);
  const used1 = await usedState();
  assert.equal(used1.box, used0.box + 6500);
  assert.equal(used1.sales, used0.sales + 1);
  assert.deepEqual(await shopState(), shop0, 'the till, the shop stock and drawer did not see the sale');
  const events = await U((c) => c.query(`SELECT kind FROM ug_events WHERE tenant_id=$1 AND device_id=$2 ORDER BY created_at, id`, [A.tenant.id, dev.id]));
  assert.deepEqual(events.rows.map((e: any) => e.kind), ['bought', 'status', 'cost', 'inspection', 'status', 'sold']);
  // the period's figures carry it
  const s = await U((c) => ug!.summary(c, A.tenant.id, 'Africa/Cairo', { from: '2000-01-01', to: '2100-01-01' }));
  assert.ok(s.profit.gross >= 1200);
  assert.equal(s.profit.net, Math.round((s.sold.revenue - s.sold.cost - s.profit.expenses) * 100) / 100);
});

test('only a ready device in this branch can be sold, once; a buyer who leaves owing must be a named person', { skip }, async () => {
  const r = await buy([{ ...phone, imei1: nextImei(), cost: 1000 }], 1000);
  const id = r.devices[0].id;
  await assert.rejects(sellUg([{ device_id: id, price: 1500 }], 1500), /اتشترى|is purchased/);
  await ready(id);
  await assert.rejects(sellUg([{ device_id: id, price: 1500 }], 1000), /Who owes it/);
  const s = await sellUg([{ device_id: id, price: 1500 }], 1000, { customer: { name: 'سارة', phone: '01044445555' } });
  await assert.rejects(sellUg([{ device_id: id, price: 1500 }], 1500), /is sold/);
  await assert.rejects(U((c) => ug!.moveDevice(c, uctx(), id, 'ready')), /cannot become/);
  const acc = await U((c) => c.query(`SELECT balance FROM ug_accounts WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, s.account_id]));
  assert.equal(inv!.num(acc.rows[0].balance), 500, 'the buyer owes 500 on the used-goods account');
  assert.equal((await shopState()).credit, 0, 'and nothing on the shop credit book');
  const box0 = (await usedState()).box;
  await U((c) => ug!.settleAccount(c, uctx(), s.account_id, 'collect', { branch_id: BRANCH, amount: 500 }));
  assert.equal((await usedState()).box, box0 + 500);
});

test('an invoice discount and extra are shared over its lines, which add up to the total exactly', { skip }, async () => {
  const r = await buy([{ ...phone, imei1: nextImei(), cost: 700 }, { ...phone, imei1: nextImei(), cost: 2000 }], 2700);
  for (const d of r.devices) await ready(d.id);
  const s = await sellUg([{ device_id: r.devices[0].id, price: 1000 }, { device_id: r.devices[1].id, price: 3000 }], 3633.33, { discount: 400, extra: 33.33 });
  assert.equal(inv!.num(s.total), 3633.33);
  const lines = await U((c) => c.query(`SELECT net FROM ug_sale_lines WHERE tenant_id=$1 AND sale_id=$2 ORDER BY sort`, [A.tenant.id, s.id]));
  const nets = lines.rows.map((l: any) => inv!.num(l.net));
  assert.equal(Math.round((nets[0] + nets[1]) * 100) / 100, 3633.33);
  assert.equal(nets[0], 908.33);
});

test('cancelling a sale puts the devices back and the money back, as reversals beside the original rows', { skip }, async () => {
  const r = await buy([{ ...phone, imei1: nextImei(), cost: 1000 }], 1000);
  await ready(r.devices[0].id);
  const s = await sellUg([{ device_id: r.devices[0].id, price: 1400 }], 1000, { customer: { name: 'هاني', phone: '01055556666' } });
  const used0 = await usedState();
  await assert.rejects(U((c) => ug!.cancelSale(c, uctx(), s.id, '')), /Why/);
  await U((c) => ug!.cancelSale(c, uctx(), s.id, 'العميل رجع في كلامه'));
  const used1 = await usedState();
  assert.equal(used1.box, used0.box - 1000);
  assert.equal(used1.accounts, used0.accounts - 400);
  assert.equal(used1.sales, used0.sales, 'the cancelled invoice stays');
  const d = await U((c) => c.query(`SELECT status, sale_id FROM ug_devices WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, r.devices[0].id]));
  assert.deepEqual([d.rows[0].status, d.rows[0].sale_id], ['ready', null]);
  await assert.rejects(U((c) => ug!.cancelSale(c, uctx(), s.id, 'تاني')), /Already cancelled/);
  const kinds = await U((c) => c.query(`SELECT kind FROM ug_cash WHERE tenant_id=$1 AND doc_id=$2 ORDER BY created_at, id`, [A.tenant.id, s.id]));
  assert.deepEqual(kinds.rows.map((k: any) => k.kind), ['sale', 'reversal']);
});

test('cancelling a purchase sends the devices back and takes the money back; not once a device is sold', { skip }, async () => {
  const r = await buy([{ ...phone, imei1: nextImei(), cost: 1200 }], 1000, { name: 'وليد', phone: '01066667777' });
  const used0 = await usedState();
  await U((c) => ug!.cancelPurchase(c, uctx(), r.purchase.id, 'الجهاز طلع مسروق'));
  const used1 = await usedState();
  assert.equal(used1.box, used0.box + 1000);
  assert.equal(used1.accounts, used0.accounts + 200);
  const d = await U((c) => c.query(`SELECT status FROM ug_devices WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, r.devices[0].id]));
  assert.equal(d.rows[0].status, 'returned');
  // the same IMEI can come back later on a new purchase
  await buy([{ ...phone, imei1: r.devices[0].imei1, cost: 900 }], 900);
  // a purchase whose device was sold cannot be undone
  const r2 = await buy([{ ...phone, imei1: nextImei(), cost: 800 }], 800);
  await ready(r2.devices[0].id);
  await sellUg([{ device_id: r2.devices[0].id, price: 1000 }], 1000);
  await assert.rejects(U((c) => ug!.cancelPurchase(c, uctx(), r2.purchase.id, 'غلط')), /cannot go back/);
});

test('a device is written off only with a reason, and stays in its history', { skip }, async () => {
  const r = await buy([{ ...phone, imei1: nextImei(), cost: 300 }], 300);
  await assert.rejects(U((c) => ug!.moveDevice(c, uctx(), r.devices[0].id, 'written_off')), /written off/);
  await U((c) => ug!.moveDevice(c, uctx(), r.devices[0].id, 'written_off', 'وقع واتكسر'));
  await assert.rejects(U((c) => ug!.addCost(c, uctx(), r.devices[0].id, { kind: 'repair', amount: 10, paid: 'none' })), /left the shop/);
});

test('TEST 4 + TEST 5 – a shift closes on the shop money only; the one door between the two is a transfer written on both sides', { skip }, async () => {
  const before = await U((c) => shifts!.shiftTotals(c, A.tenant.id, SHIFT));
  const box0 = (await usedState()).box;
  // the used-goods business's own operations leave the drawer alone
  const r = await buy([{ ...phone, imei1: nextImei(), cost: 400 }], 400);
  await ready(r.devices[0].id);
  await sellUg([{ device_id: r.devices[0].id, price: 600 }], 600);
  await U((c) => ug!.boxEntry(c, uctx(), { branch_id: BRANCH, kind: 'expense', amount: 50, reason: 'كهربا' }));
  assert.equal((await U((c) => shifts!.shiftTotals(c, A.tenant.id, SHIFT))).expected_cash, before.expected_cash);
  assert.equal((await usedState()).box, box0 - 400 + 600 - 50, 'the box is the sum of its own movements');
  // carrying 300 from the drawer to the box: out of the shift, into the box
  await U((c) => ug!.transferWithShop(c, uctx(), { branch_id: BRANCH, way: 'from_shop', amount: 300, shift_id: SHIFT }));
  const after = await U((c) => shifts!.shiftTotals(c, A.tenant.id, SHIFT));
  assert.equal(after.expected_cash, before.expected_cash - 300);
  assert.equal((await usedState()).box, box0 - 400 + 600 - 50 + 300);
  // closing the shift counts exactly what the drawer should hold
  const closed = await U((c) => shifts!.closeShift(c, shiftCtx() as any, SHIFT, { counted_cash: after.expected_cash }));
  assert.equal(inv!.num(closed.variance), 0);
  await assert.rejects(U((c) => ug!.transferWithShop(c, uctx(), { branch_id: BRANCH, way: 'to_shop', amount: 10, shift_id: SHIFT })), /No open shift/);
});

test('closing the box: the counted cash is the new start, and the difference is kept', { skip }, async () => {
  const expected = (await usedState()).box;
  const cl = await U((c) => ug!.closeBox(c, uctx(), { branch_id: BRANCH, counted: expected - 25, note: 'ناقص 25' }));
  assert.equal(inv!.num(cl.diff), -25);
  assert.equal((await usedState()).box, expected - 25);
  const adj = await U((c) => c.query(`SELECT amount, kind FROM ug_cash WHERE tenant_id=$1 AND doc_id=$2`, [A.tenant.id, cl.id]));
  assert.deepEqual(adj.rows.map((x: any) => [x.kind, inv!.num(x.amount)]), [['adjust', -25]]);
});

test('TEST 6 (devices) – used devices never enter shop stock or its serial numbers', { skip }, async () => {
  const shop0 = await shopState();
  await buy([{ ...phone, imei1: nextImei(), cost: 250 }], 250);
  const shop1 = await shopState();
  assert.equal(shop1.stock, shop0.stock); assert.equal(shop1.serials, shop0.serials); assert.equal(shop1.moves, shop0.moves);
});

test('another store sees none of it, and numbers its own invoices from one', { skip }, async () => {
  assert.equal((await U((c) => c.query(`SELECT count(*)::int AS n FROM ug_devices`), B.tenant.id)).rows[0].n, 0);
  await U((c) => ug!.boxEntry(c, uctx(B.tenant.id), { branch_id: BRANCH_B, kind: 'opening', amount: 1000, reason: 'بداية' }), B.tenant.id);
  const r = await buy([{ ...phone, imei1: nextImei(), cost: 100 }], 100, { name: 'زبون ب' }, B.tenant.id);
  assert.equal(r.purchase.code, 'UGP-000001');
});

/* ---------------------------------------------------------------- the HTTP doors: module switch and permissions */

async function appFor(modules: string[], perms: string[]) {
  const Fastify = require('fastify'); const app = Fastify();
  const { ApiError } = require('../src/platform/errors');
  app.setErrorHandler((err: any, _req: any, reply: any) => (err instanceof ApiError ? reply.code(err.status).send({ error: err.code }) : reply.code(err.statusCode || 500).send({ error: err.message })));
  app.decorateRequest('tenant', null); app.decorateRequest('staff', null);
  app.addHook('preHandler', async (req: any) => {
    req.tenant = { id: A.tenant.id, name: 'x', settings: {}, modules: new Set(modules), timezone: 'Africa/Cairo', country: 'EG' };
    req.staff = { id: userA, name: 'منى', username: 'owner', permissions: new Set(perms), allBranches: true, branchIds: [] };
  });
  await app.register(require('../src/modules/used/routes').usedRoutes, { prefix: '/api/v1' });
  await app.ready();
  return app;
}
const ALL = ['used.view', 'used.buy', 'used.inspect', 'used.sell', 'used.cash', 'used.profit', 'used.cancel'];

test('TEST 7 + TEST 8 – switched off, every door is shut and nothing is lost; switched back on, it is all there', { skip }, async () => {
  const on = await appFor(['used_goods'], ALL);
  const before = await on.inject({ method: 'GET', url: '/api/v1/used/devices?status=in_shop' });
  assert.equal(before.statusCode, 200);
  const count = before.json().total;
  const off = await appFor([], ALL);
  for (const [method, path] of [['GET', '/used/devices'], ['GET', '/used/summary'], ['POST', '/used/purchases'], ['POST', '/used/sales'], ['POST', '/used/cash']]) {
    const r = await off.inject({ method, url: `/api/v1${path}`, payload: {} });
    assert.equal(r.statusCode, 403, `${method} ${path} is shut while off`);
    assert.equal(r.json().error, 'module_disabled');
  }
  const again = await on.inject({ method: 'GET', url: '/api/v1/used/devices?status=in_shop' });
  assert.equal(again.json().total, count, 'every device is still there');
  const box = await on.inject({ method: 'GET', url: `/api/v1/used/cash?branch_id=${BRANCH}` });
  assert.equal(box.statusCode, 200);
  assert.equal(box.json().cash, (await usedState()).box);
  // the shop itself does not depend on the module
  const s = await U((c) => sales!.completeSale(c, { ...posCtx(A.tenant.id), shiftId: null }, { lines: [{ variant_id: regular, qty: 1 }], payments: [{ method: 'card', amount: 1000, reference: 'x' }] }));
  assert.equal(inv!.num(s.total), 1000);
  await Promise.all([on.close(), off.close()]);
});

test('TEST 9 – permissions are checked by the server: seeing, buying, the box and the profit each need their own', { skip }, async () => {
  const none = await appFor(['used_goods'], ['pos.sell', 'customer.view']);
  assert.equal((await none.inject({ method: 'GET', url: '/api/v1/used/devices' })).statusCode, 403);
  assert.equal((await none.inject({ method: 'GET', url: `/api/v1/used/cash?branch_id=${BRANCH}` })).statusCode, 403);
  const viewer = await appFor(['used_goods'], ['used.view']);
  const list = await viewer.inject({ method: 'GET', url: '/api/v1/used/devices' });
  assert.equal(list.statusCode, 200);
  assert.equal(list.json().items[0].cost, undefined, 'no price paid without the profit or buying permission');
  const sum = await viewer.inject({ method: 'GET', url: '/api/v1/used/summary?from=2000-01-01&to=2100-01-01' });
  assert.equal(sum.json().profit, null);
  const buyR = await viewer.inject({ method: 'POST', url: '/api/v1/used/purchases', payload: { branch_id: BRANCH, seller: { name: 'x' }, devices: [{ brand: 'a', model: 'b', cost: 1 }], paid: 0 } });
  assert.equal(buyR.statusCode, 403);
  const cashR = await viewer.inject({ method: 'POST', url: '/api/v1/used/cash', payload: { branch_id: BRANCH, kind: 'income', amount: 1, reason: 'xx' } });
  assert.equal(cashR.statusCode, 403);
  const cancel = await viewer.inject({ method: 'POST', url: `/api/v1/used/sales/${'0'.repeat(8)}-0000-4000-8000-${'0'.repeat(12)}/cancel`, payload: { reason: 'xxx' } });
  assert.equal(cancel.statusCode, 403);
  await Promise.all([none.close(), viewer.close()]);
});

/* ---------------------------------------------------------------- phase 2: warranty, returns, stocktake, reports */

const more = url ? require('../src/modules/used/more') as typeof import('../src/modules/used/more') : null;
const cairoToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const plusDays = (d: string, n: number) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const ymd = (v: any) => (v instanceof Date ? new Date(v.getTime() - v.getTimezoneOffset() * 60000).toISOString().slice(0, 10) : String(v).slice(0, 10));

test('a sale carries its warranty: the last day is on the store calendar, and the device page knows it', { skip }, async () => {
  const r = await buy([{ ...phone, imei1: nextImei(), cost: 1000 }], 1000);
  await ready(r.devices[0].id);
  const s = await sellUg([{ device_id: r.devices[0].id, price: 1300 }], 1300, { warranty_days: 14 });
  assert.equal(s.warranty_days, 14);
  const l = await U((c) => c.query(`SELECT warranty_until FROM ug_sale_lines WHERE tenant_id=$1 AND sale_id=$2`, [A.tenant.id, s.id]));
  assert.equal(ymd(l.rows[0].warranty_until), plusDays(cairoToday(), 14));
  const none = await sellUg([{ device_id: (await buy([{ ...phone, imei1: nextImei(), cost: 200 }], 200).then(async (x) => { await ready(x.devices[0].id); return x.devices[0].id; })), price: 300 }], 300);
  const l2 = await U((c) => c.query(`SELECT warranty_until FROM ug_sale_lines WHERE tenant_id=$1 AND sale_id=$2`, [A.tenant.id, none.id]));
  assert.equal(l2.rows[0].warranty_until, null, 'no warranty, no date');
});

test('a buyer returns a device: the money goes back from the box, the device goes to inspection, the sale stays and its profit shrinks', { skip }, async () => {
  const r = await buy([{ ...phone, imei1: nextImei(), cost: 2000 }, { ...phone, imei1: nextImei(), cost: 1000 }], 3000);
  for (const d of r.devices) await ready(d.id);
  const s = await sellUg([{ device_id: r.devices[0].id, price: 2600 }, { device_id: r.devices[1].id, price: 1400 }], 4000, { warranty_days: 7 });
  const shop0 = await shopState(); const used0 = await usedState();
  const before = await U((c) => ug!.summary(c, A.tenant.id, 'Africa/Cairo', { from: '2000-01-01', to: '2100-01-01' }));
  // the first comes back in warranty, 100 kept as a fee
  const out = await U((c) => more!.returnFromBuyer(c, uctx(), s.id, { lines: [{ device_id: r.devices[0].id, amount: 2500 }], settle: 'cash', reason: 'الشاشة فيها مشكلة' }));
  assert.equal(out.amount, 2500);
  assert.equal(out.returns[0].in_warranty, true);
  assert.match(out.returns[0].code, /^UGR-\d{6}$/);
  const used1 = await usedState();
  assert.equal(used1.box, used0.box - 2500);
  assert.equal(used1.sales, used0.sales, 'the sale is not deleted');
  assert.deepEqual(await shopState(), shop0, 'the shop did not see it');
  const d = await U((c) => c.query(`SELECT status, sale_id FROM ug_devices WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, r.devices[0].id]));
  assert.deepEqual([d.rows[0].status, d.rows[0].sale_id], ['inspection', null], 'it is inspected again before it is sold again');
  const after = await U((c) => ug!.summary(c, A.tenant.id, 'Africa/Cairo', { from: '2000-01-01', to: '2100-01-01' }));
  // the line's revenue becomes the fee kept (100) and its cost goes back to the shelf
  assert.equal(Math.round((before.sold.revenue - after.sold.revenue) * 100) / 100, 2500);
  assert.equal(Math.round((before.sold.cost - after.sold.cost) * 100) / 100, 2000);
  assert.equal(after.sold.returned, before.sold.returned + 1);
  // the same device cannot come back twice, more than was paid is refused, and the sale can no longer be cancelled
  await assert.rejects(U((c) => more!.returnFromBuyer(c, uctx(), s.id, { lines: [{ device_id: r.devices[0].id, amount: 1 }], settle: 'cash', reason: 'تاني' })), /Already back/);
  await assert.rejects(U((c) => more!.returnFromBuyer(c, uctx(), s.id, { lines: [{ device_id: r.devices[1].id, amount: 5000 }], settle: 'cash', reason: 'كتير' })), /Amount/);
  await assert.rejects(U((c) => ug!.cancelSale(c, uctx(), s.id, 'إلغاء')), /returned/);
  // a walk-in sale has no account to put a refund on
  await assert.rejects(U((c) => more!.returnFromBuyer(c, uctx(), s.id, { lines: [{ device_id: r.devices[1].id, amount: 100 }], settle: 'account', reason: 'حساب' })), /No account/);
});

test('a refund onto the buyer\'s account takes it off what they owe, with no cash', { skip }, async () => {
  const r = await buy([{ ...phone, imei1: nextImei(), cost: 500 }], 500);
  await ready(r.devices[0].id);
  const s = await sellUg([{ device_id: r.devices[0].id, price: 900 }], 300, { customer: { name: 'رامي', phone: '01077770000' } });
  const box0 = (await usedState()).box;
  await U((c) => more!.returnFromBuyer(c, uctx(), s.id, { lines: [{ device_id: r.devices[0].id, amount: 600 }], settle: 'account', reason: 'رجّعه' }));
  const acc = await U((c) => c.query(`SELECT balance FROM ug_accounts WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, s.account_id]));
  assert.equal(inv!.num(acc.rows[0].balance), 0, 'owed 600, refunded 600 on the account');
  assert.equal((await usedState()).box, box0);
});

test('a device goes back to its seller: the money they return comes into the box, and what did not come back is a loss', { skip }, async () => {
  const r = await buy([{ ...phone, imei1: nextImei(), cost: 3000 }], 3000, { name: 'سيد', phone: '01066660000' });
  const before = await U((c) => ug!.summary(c, A.tenant.id, 'Africa/Cairo', { from: '2000-01-01', to: '2100-01-01' }));
  const box0 = (await usedState()).box;
  const ret = await U((c) => more!.returnToSeller(c, uctx(), r.devices[0].id, { amount: 2800, settle: 'cash', reason: 'الجهاز طلع عليه حساب' }));
  assert.equal(ret.kind, 'to_seller');
  assert.equal((await usedState()).box, box0 + 2800);
  const d = await U((c) => c.query(`SELECT status FROM ug_devices WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, r.devices[0].id]));
  assert.equal(d.rows[0].status, 'returned');
  const after = await U((c) => ug!.summary(c, A.tenant.id, 'Africa/Cairo', { from: '2000-01-01', to: '2100-01-01' }));
  assert.equal(Math.round((after.profit.losses - before.profit.losses) * 100) / 100, 200);
  await assert.rejects(U((c) => more!.returnToSeller(c, uctx(), r.devices[0].id, { amount: 1, settle: 'cash', reason: 'تاني' })), /A returned device/);
});

test('an expense keeps what it was for', { skip }, async () => {
  const m = await U((c) => ug!.boxEntry(c, uctx(), { branch_id: BRANCH, kind: 'expense', amount: 75, reason: 'نور الشهر', category: 'utilities' }));
  const x = await U((c) => c.query(`SELECT category, amount FROM ug_cash WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, m.id]));
  assert.deepEqual([x.rows[0].category, inv!.num(x.rows[0].amount)], ['utilities', -75]);
});

test('the stocktake: found, twice, another branch, gone from the shop, unknown and missing — and only the approval changes the books', { skip }, async () => {
  const other = (await U((c) => c.query(`INSERT INTO branches(tenant_id, code, name) VALUES ($1,'B2','فرع تاني') RETURNING id`, [A.tenant.id]))).rows[0].id;
  // what the books say is on the main branch's shelf right now, before this test's devices
  const r = await buy([{ ...phone, imei1: nextImei(), cost: 100 }, { ...phone, imei1: nextImei(), cost: 150 }], 250);
  const elsewhere = await U((c) => ug!.createPurchase(c, uctx(), { branch_id: other, seller: { name: 'فرع تاني' }, devices: [{ ...phone, imei1: nextImei(), cost: 120 }], paid: 0 }));
  const goneR = await buy([{ ...phone, imei1: nextImei(), cost: 90 }], 90);
  await ready(goneR.devices[0].id);
  await sellUg([{ device_id: goneR.devices[0].id, price: 120 }], 120);
  const ct = await U((c) => more!.startCount(c, uctx(), BRANCH, 'جرد آخر الشهر'));
  assert.match(ct.code, /^UGT-\d{6}$/);
  await assert.rejects(U((c) => more!.startCount(c, uctx(), BRANCH)), /A stocktake is open/);
  const v0 = await U((c) => more!.countView(c, A.tenant.id, ct.id, true));
  const expected = v0.totals.expected;
  assert.ok(expected >= 2);
  // scan: the first device (by its label code), again (by IMEI), one of the other branch, one sold, and a stranger
  assert.equal((await U((c) => more!.scanCount(c, uctx(), ct.id, r.devices[0].code))).kind, 'found');
  assert.equal((await U((c) => more!.scanCount(c, uctx(), ct.id, r.devices[0].imei1))).kind, 'duplicate');
  assert.equal((await U((c) => more!.scanCount(c, uctx(), ct.id, elsewhere.devices[0].imei1))).kind, 'wrong_branch');
  assert.equal((await U((c) => more!.scanCount(c, uctx(), ct.id, goneR.devices[0].imei1))).kind, 'not_in_shop');
  assert.equal((await U((c) => more!.scanCount(c, uctx(), ct.id, '999999999999999'))).kind, 'unknown');
  const v1 = await U((c) => more!.countView(c, A.tenant.id, ct.id, true));
  assert.equal(v1.totals.found, 1);
  assert.equal(v1.totals.missing, expected - 1);
  assert.deepEqual([v1.totals.duplicate, v1.totals.wrong_branch, v1.totals.not_in_shop, v1.totals.unknown], [1, 1, 1, 1]);
  assert.ok(v1.missing.some((m: any) => m.id === r.devices[1].id), 'the second device was not scanned: missing');
  assert.equal(v1.totals.missing_value, Math.round(v1.missing.reduce((s: number, m: any) => s + m.total_cost, 0) * 100) / 100);
  // nothing has moved yet
  const still = await U((c) => c.query(`SELECT status FROM ug_devices WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, r.devices[1].id]));
  assert.equal(still.rows[0].status, 'purchased');
  await assert.rejects(U((c) => more!.approveCount(c, uctx(), ct.id)), /Not submitted/);
  await U((c) => more!.submitCount(c, uctx(), ct.id));
  await assert.rejects(U((c) => more!.scanCount(c, uctx(), ct.id, r.devices[1].code)), /Not open/);
  const ap = await U((c) => more!.approveCount(c, uctx(), ct.id));
  assert.equal(ap.status, 'approved');
  assert.ok(ap.result.written_off.includes(r.devices[1].code));
  assert.deepEqual(ap.result.moved, [elsewhere.devices[0].code]);
  const after = await U((c) => c.query(`SELECT id, status, branch_id FROM ug_devices WHERE tenant_id=$1 AND id = ANY($2::uuid[])`, [A.tenant.id, [r.devices[0].id, r.devices[1].id, elsewhere.devices[0].id]]));
  const by = Object.fromEntries(after.rows.map((x: any) => [x.id, x]));
  assert.equal(by[r.devices[0].id].status, 'purchased', 'found: untouched');
  assert.equal(by[r.devices[1].id].status, 'written_off', 'missing: written off as a stocktake shortfall');
  assert.equal(by[elsewhere.devices[0].id].branch_id, BRANCH, 'found on this shelf: moved to this branch');
  const ev = await U((c) => c.query(`SELECT kind, note FROM ug_events WHERE tenant_id=$1 AND device_id=$2 ORDER BY created_at DESC LIMIT 1`, [A.tenant.id, r.devices[1].id]));
  assert.equal(ev.rows[0].kind, 'counted');
  assert.match(ev.rows[0].note, /عجز جرد UGT-/);
  const shop = await shopState();
  assert.equal(shop.serials, 0, 'the shop stock was never part of it');
});

test('reports: the period\'s rows on screen and the same in a CSV Excel opens in Arabic; cost and profit only with their permission', { skip }, async () => {
  const q = { from: '2000-01-01', to: '2100-01-01' };
  const s = await U((c) => more!.report(c, A.tenant.id, 'Africa/Cairo', 'sales', q, true));
  assert.ok(s.rows.length > 0);
  assert.ok(s.columns.some((x: any) => x.key === 'profit'));
  assert.equal(s.totals.net, Math.round(s.rows.reduce((n: number, r: any) => n + r.net, 0) * 100) / 100);
  const hidden = await U((c) => more!.report(c, A.tenant.id, 'Africa/Cairo', 'sales', q, false));
  assert.ok(!hidden.columns.some((x: any) => x.key === 'cost' || x.key === 'profit'));
  assert.ok(!('profit' in hidden.rows[0]));
  for (const k of more!.REPORTS) {
    const r = await U((c) => more!.report(c, A.tenant.id, 'Africa/Cairo', k, q, true));
    assert.ok(Array.isArray(r.rows), k);
  }
  const csv = more!.toCsv(s);
  assert.ok(csv.startsWith('﻿'), 'UTF-8 mark for Excel');
  assert.match(csv.split('\r\n')[0], /الفاتورة/);
  assert.equal(more!.toCsv({ columns: [{ key: 'a', label: 'a' }], rows: [{ a: '=1+1' }, { a: -5 }] }).split('\r\n').slice(1, 3).join('|'), `"'=1+1"|-5`, 'a formula stays text, a number stays a number');
  const st = await U((c) => more!.report(c, A.tenant.id, 'Africa/Cairo', 'staff', q, true));
  assert.ok(st.rows.some((r: any) => r.by === 'منى'));
});

test('the new doors each need their own permission', { skip }, async () => {
  const viewer = await appFor(['used_goods'], ['used.view']);
  const sid = '00000000-0000-4000-8000-000000000000';
  assert.equal((await viewer.inject({ method: 'POST', url: `/api/v1/used/sales/${sid}/returns`, payload: { lines: [{ device_id: sid, amount: 1 }], reason: 'xxx' } })).statusCode, 403);
  assert.equal((await viewer.inject({ method: 'POST', url: '/api/v1/used/counts', payload: { branch_id: BRANCH } })).statusCode, 403);
  assert.equal((await viewer.inject({ method: 'GET', url: '/api/v1/used/reports/sales?format=csv' })).statusCode, 403);
  const ok = await viewer.inject({ method: 'GET', url: '/api/v1/used/reports/sales?from=2000-01-01&to=2100-01-01' });
  assert.equal(ok.statusCode, 200);
  assert.ok(!ok.json().columns.some((x: any) => x.key === 'profit'));
  const exporter = await appFor(['used_goods'], ['used.view', 'used.export']);
  const csv = await exporter.inject({ method: 'GET', url: '/api/v1/used/reports/purchases?from=2000-01-01&to=2100-01-01&format=csv' });
  assert.equal(csv.statusCode, 200);
  assert.match(String(csv.headers['content-type']), /text\/csv/);
  await Promise.all([viewer.close(), exporter.close()]);
});

/* ---------------------------------------------------------------- optional photos: the device and the seller's ID card */

const { randomBytes } = require('node:crypto');
/** A stored picture's row, as the photo door leaves it (the file itself is not needed for these checks). */
const photo = (kind: string, tenantId = A.tenant.id) => U(async (c) => (await c.query(
  `INSERT INTO media_assets(tenant_id, kind, sha256, mime, bytes, width, height, storage_key, is_public) VALUES ($1,$2,$3,'image/webp',100,10,10,$4,false) RETURNING id`,
  [tenantId, kind, randomBytes(32).toString('hex'), `blobs/aa/bb/${randomBytes(32).toString('hex')}`])).rows[0].id as string, tenantId);
const purchases = () => U(async (c) => Number((await c.query(`SELECT count(*) AS n FROM ug_purchases WHERE tenant_id=$1`, [A.tenant.id])).rows[0].n));

test('photos at purchase are optional, must be this shop\'s own and of the right kind, and a device takes 8 at most', { skip }, async () => {
  const dev = await photo('used'); const card = await photo('id_card'); const elsewhere = await photo('used', B.tenant.id);
  const r = await buy([{ ...phone, imei1: nextImei(), cost: 500, photos: [dev] }], 0, { name: 'بائع بصورة', phone: '01055556666', id_photos: [card] });
  const p = await U((c) => c.query(`SELECT id_photos FROM ug_purchases WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, r.purchase.id]));
  assert.deepEqual(p.rows[0].id_photos, [card]);
  assert.deepEqual(r.devices[0].photos, [dev]);
  assert.deepEqual(ug!.deviceOut(r.devices[0], false).photos.map((x: any) => x.id), [dev]);
  const n0 = await purchases();
  await assert.rejects(buy([{ ...phone, imei1: nextImei(), cost: 100, photos: [elsewhere] }], 0), 'another shop\'s picture');
  await assert.rejects(buy([{ ...phone, imei1: nextImei(), cost: 100, photos: [card] }], 0), 'an ID card is not a device photo');
  await assert.rejects(buy([{ ...phone, imei1: nextImei(), cost: 100 }], 0, { name: 'س', id_photos: [dev] }), 'a device photo is not an ID card');
  assert.equal(await purchases(), n0, 'a refused purchase leaves nothing behind');
  // taken later on the bench, up to 8
  for (let i = 0; i < 7; i++) await U(async (c) => ug!.addDevicePhoto(c, uctx(), r.devices[0].id, await photo('used')));
  const full = await U((c) => c.query(`SELECT cardinality(photos) AS n FROM ug_devices WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, r.devices[0].id]));
  assert.equal(full.rows[0].n, 8);
  const ninth = await photo('used');
  await assert.rejects(U((c) => ug!.addDevicePhoto(c, uctx(), r.devices[0].id, ninth)), /Too many photos/);
});

test('the seller\'s ID card is seen and taken only by who buys devices', { skip }, async () => {
  const card = await photo('id_card');
  const r = await buy([{ ...phone, imei1: nextImei(), cost: 300 }], 0, { name: 'بائع تاني', id_photos: [card] });
  const viewer = await appFor(['used_goods'], ['used.view']);
  const inspector = await appFor(['used_goods'], ['used.view', 'used.inspect']);
  const buyer = await appFor(['used_goods'], ['used.view', 'used.buy']);
  const seen = (await viewer.inject({ method: 'GET', url: `/api/v1/used/purchases/${r.purchase.id}` })).json().purchase;
  assert.deepEqual([seen.has_id_photo, seen.id_photos.length], [true, 0], 'the viewer knows it is kept, and does not see it');
  const shown = (await buyer.inject({ method: 'GET', url: `/api/v1/used/purchases/${r.purchase.id}` })).json().purchase;
  assert.equal(shown.id_photos[0].id, card);
  assert.equal((await viewer.inject({ method: 'GET', url: `/api/v1/used/photos/${card}/sm` })).statusCode, 404, 'not even its address answers');
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  assert.equal((await viewer.inject({ method: 'POST', url: '/api/v1/used/photos?kind=device', headers: { 'content-type': 'image/png' }, payload: png })).statusCode, 403);
  assert.equal((await inspector.inject({ method: 'POST', url: '/api/v1/used/photos?kind=id', headers: { 'content-type': 'image/png' }, payload: png })).statusCode, 403, 'the bench takes device photos, not ID cards');
  await Promise.all([viewer.close(), inspector.close(), buyer.close()]);
});
