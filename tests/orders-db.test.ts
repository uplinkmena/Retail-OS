/**
 * Orders against a real PostgreSQL (TEST_DATABASE_URL = trendora_cloud_test, wiped here): what a basket costs with
 * a delivery fee, the stock an order holds from the moment it is confirmed, the invoice the handover writes,
 * the driver's cash custody, and the messages the customer gets on the way.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const plat = url ? require('../src/modules/platform/service') as typeof import('../src/modules/platform/service') : null;
const cat = url ? require('../src/modules/catalog/service') as typeof import('../src/modules/catalog/service') : null;
const inv = url ? require('../src/modules/inventory/service') as typeof import('../src/modules/inventory/service') : null;
const docs = url ? require('../src/modules/inventory/documents') as typeof import('../src/modules/inventory/documents') : null;
const shifts = url ? require('../src/modules/pos/shifts') as typeof import('../src/modules/pos/shifts') : null;
const msg = url ? require('../src/modules/messaging/service') as typeof import('../src/modules/messaging/service') : null;
const provider = url ? require('../src/modules/messaging/provider') as typeof import('../src/modules/messaging/provider') : null;
const ord = url ? require('../src/modules/orders/orders') as typeof import('../src/modules/orders/orders') : null;
const osvc = url ? require('../src/modules/orders/service') as typeof import('../src/modules/orders/service') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const platformActor = { type: 'platform' as const, id: null, label: 'test' };
const MODULES = new Set(['catalog', 'inventory', 'pos', 'cash_register', 'crm', 'credit_accounts', 'whatsapp', 'online_store', 'pickup', 'delivery']);
let A: any, B: any, userA: string, WH: string, BRANCH: string, piece: string, REG: string, driver: string, ZONE: string;

const catCtx = (tenantId: string, userId: string) => ({ tenantId, userId, modules: MODULES, canPrice: true, canCost: true, settings: {}, actor: { type: 'user' as const, id: userId, label: 'owner' } });
const invCtx = (tenantId: string) => ({ tenantId, actor: { type: 'user' as const, id: null, label: 'tester' }, settings: inv!.invSettings({}) });

/** A staff context: everything allowed unless a test says otherwise. */
function ctx(tenantId: string, over: any = {}) {
  const settings = over.settings ?? {};
  return {
    tenantId, actor: { type: 'user' as const, id: userA, label: 'owner' },
    who: over.who ?? { type: 'user' as const, id: userA, label: 'منى' },
    userId: over.userId === undefined ? userA : over.userId, userLabel: 'منى',
    settings, modules: MODULES, inv: inv!.invSettings(settings), can: over.can ?? (() => true),
  } as any;
}
async function product(tenantId: string, name: string, price: number): Promise<string> {
  return db!.withTenant(tenantId, async (c) => {
    const id = await cat!.writeProduct(c, catCtx(tenantId, userA) as any, {
      kind: 'product', name, base_unit_id: piece, track_inventory: true, sold_by_weight: false, track_expiry: false,
      serial_kind: 'none', status: 'active', variants: [{ price, cost: price * 0.6 }],
    } as any);
    return (await db!.row<any>(c, `SELECT id FROM product_variants WHERE tenant_id=$1 AND product_id=$2 AND is_default`, [tenantId, id]))!.id as string;
  });
}
async function stockUp(tenantId: string, variantId: string, qty: number, cost: number) {
  await db!.withTenant(tenantId, async (c) => {
    const d = await docs!.createAdjustment(c, invCtx(tenantId), { warehouse_id: WH, kind: 'receive', lines: [{ variant_id: variantId, qty, unit_cost: cost }], created_by: userA }, { modules: MODULES });
    await docs!.postAdjustment(c, invCtx(tenantId), d.id, { modules: MODULES, userId: userA });
  });
}
const level = async (tenantId: string, variantId: string) =>
  db!.tone<any>(tenantId, `SELECT on_hand, reserved FROM stock_levels WHERE tenant_id=$1 AND variant_id=$2 AND warehouse_id=$3`, [tenantId, variantId, WH]);

async function customer(tenantId: string, name: string, phone: string): Promise<string> {
  return db!.withTenant(tenantId, async (c) => {
    const n = (await c.query(`SELECT count(*)::int AS n FROM customers WHERE tenant_id=$1`, [tenantId])).rows[0].n;
    const r = await c.query(`INSERT INTO customers(tenant_id, code, name, phone) VALUES ($1,$2,$3,$4) RETURNING id`, [tenantId, `CUS-${String(n + 1).padStart(6, '0')}`, name, phone]);
    return r.rows[0].id as string;
  });
}
async function address(tenantId: string, customerId: string, zoneId: string | null): Promise<string> {
  return db!.withTenant(tenantId, async (c) => {
    const r = await c.query(`INSERT INTO customer_addresses(tenant_id, customer_id, zone_id, street, building, landmark) VALUES ($1,$2,$3,'شارع ٩','12','جنب الصيدلية') RETURNING id`, [tenantId, customerId, zoneId]);
    return r.rows[0].id as string;
  });
}
const place = (tenantId: string, input: any, over: any = {}) => db!.withTenant(tenantId, (c) => ord!.placeOrder(c, ctx(tenantId, over), input));
const move = (tenantId: string, id: string, to: any, over: any = {}) => db!.withTenant(tenantId, (c) => ord!.moveOrder(c, ctx(tenantId, over), id, to));
const outbox = (tenantId: string, event?: string) =>
  db!.tq<any>(tenantId, `SELECT * FROM message_outbox WHERE tenant_id=$1 ${event ? 'AND event=$2' : ''} ORDER BY created_at, id`, event ? [tenantId, event] : [tenantId]);

function installFakeCarrier() {
  provider!.useProviderFactory(() => ({
    name: 'fake',
    async send() { return { providerMessageId: `wa-${randomUUID()}`, status: 'sent' as const }; },
    async verify() { return { ok: true, sandbox: true, account: { client: { billing_mode: 'subscription' }, services: [{ code: 'whatsapp_notify' }], subscription: { remaining: 100 } } }; },
    async state() { return { state: 'sent' as const }; },
    async sendOtp() { return { requestId: 'req-1', expiresIn: 300 }; },
    async verifyOtp(_id, code) { return { verified: code === '1234', attemptsLeft: 2 }; },
  }));
}

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'trendora_cloud_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  A = await plat!.createStore({ template: 'GROCERY', name: 'بقالة الطلبات', slug: 'ord-a', owner: { name: 'A', username: 'owner' }, branch: { name: 'الفرع الرئيسي' } }, platformActor);
  B = await plat!.createStore({ template: 'GROCERY', name: 'بقالة تانية', slug: 'ord-b', owner: { name: 'B', username: 'owner' }, branch: { name: 'الفرع الرئيسي' } }, platformActor);
  const a = await db.withTenant(A.tenant.id, async (c) => ({
    user: (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id,
    wh: (await c.query(`SELECT id FROM warehouses WHERE tenant_id=$1`, [A.tenant.id])).rows[0].id,
    branch: (await c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [A.tenant.id])).rows[0].id,
    piece: (await c.query(`SELECT id FROM units WHERE code='piece' AND tenant_id=$1`, [A.tenant.id])).rows[0].id,
  }));
  userA = a.user; WH = a.wh; BRANCH = a.branch; piece = a.piece;
  REG = (await db.withTenant(A.tenant.id, (c) => c.query(`INSERT INTO registers(tenant_id, branch_id, warehouse_id, code, name) VALUES ($1,$2,$3,'K1','كاشير ١') RETURNING id`, [A.tenant.id, BRANCH, WH]))).rows[0].id;
  driver = (await db.withTenant(A.tenant.id, (c) => c.query(`INSERT INTO users(tenant_id, username, name, password_hash, status) VALUES ($1,'driver','محمود المندوب','x','active') RETURNING id`, [A.tenant.id]))).rows[0].id;
  ZONE = (await db.withTenant(A.tenant.id, (c) => c.query(`INSERT INTO delivery_zones(tenant_id, name, fee, min_order, free_over, eta_minutes) VALUES ($1,'المعادي',20,50,300,45) RETURNING id`, [A.tenant.id]))).rows[0].id;
  for (const t of [A.tenant.id, B.tenant.id]) {
    for (const m of ['whatsapp', 'crm', 'online_store', 'pickup', 'delivery', 'inventory', 'pos', 'cash_register', 'credit_accounts']) {
      await db.pq(`INSERT INTO tenant_modules(tenant_id, module, enabled) VALUES ($1,$2,true) ON CONFLICT (tenant_id, module) DO UPDATE SET enabled=true`, [t, m]);
    }
    await db.withTenant(t, async (c) => {
      await c.query(`INSERT INTO wa_connections(tenant_id, base_url, api_key_enc, api_key_hint, webhook_secret, status, sandbox)
        VALUES ($1,'http://wa.invalid','v1.x.y.z','sk_test_…aaaa','whsec','connected',true) ON CONFLICT (tenant_id) DO NOTHING`, [t]);
      await msg!.ensureTemplates(c, t);
    });
  }
  installFakeCarrier();
});
after(async () => { if (db) { provider!.useProviderFactory(null); await db.pool.end(); } });

/* ---------------------------------------------------------------- what it costs */

test('the fee comes from the store’s own zone table, not from the basket', { skip }, async () => {
  const v = await product(A.tenant.id, 'عيش بلدي', 40);
  await stockUp(A.tenant.id, v, 100, 25);
  const priceIt = (type: any, qty: number, zone?: string | null) =>
    db!.withTenant(A.tenant.id, (c) => osvc!.priceOrder(c, { tenantId: A.tenant.id, settings: {}, modules: MODULES }, { lines: [{ variant_id: v, qty }], type, zone_id: zone }));

  const pick = await priceIt('pickup', 2);
  assert.equal(pick.total, 80);
  assert.equal(pick.delivery_fee, 0, 'nobody pays for delivery on a collection');

  const near = await priceIt('delivery', 2, ZONE);
  assert.equal(near.delivery_fee, 20);
  assert.equal(near.total, 100, 'the fee is added on top of the goods');

  const big = await priceIt('delivery', 10, ZONE);
  assert.equal(big.delivery_fee, 0, 'a big enough basket rides free');
  assert.equal(big.total, 400);

  await assert.rejects(() => priceIt('delivery', 1, ZONE), /minimum/i, 'below this area’s minimum it is refused here, not at the door');
  await assert.rejects(() => priceIt('delivery', 2, null as any), /Pick the area/);
});

/* ---------------------------------------------------------------- the promise, and the stock behind it */

test('a new order promises nothing off the shelf until the shop confirms it', { skip }, async () => {
  const v = await product(A.tenant.id, 'جبنة بيضا', 60);
  await stockUp(A.tenant.id, v, 20, 40);
  const cust = await customer(A.tenant.id, 'أم محمد', '01011112222');
  const o = await place(A.tenant.id, { type: 'pickup', branch_id: BRANCH, customer_id: cust, lines: [{ variant_id: v, qty: 3 }] });
  assert.match(o.code, /^ORD-\d{6}$/);
  assert.equal(o.status, 'placed');
  assert.equal(inv!.num(o.total), 180);
  let l = await level(A.tenant.id, v);
  assert.equal(inv!.num(l!.reserved), 0, 'a promise the shop has not accepted holds nothing');

  await move(A.tenant.id, o.id, 'confirmed');
  l = await level(A.tenant.id, v);
  assert.equal(inv!.num(l!.reserved), 3, 'confirming holds it');
  assert.equal(inv!.num(l!.on_hand), 20, 'and nothing has left the shelf yet');
});

test('the shop cannot promise what it does not have', { skip }, async () => {
  const v = await product(A.tenant.id, 'زبادي', 12);
  await stockUp(A.tenant.id, v, 4, 8);
  const cust = await customer(A.tenant.id, 'طلب كبير', '01011113333');
  const o = await place(A.tenant.id, { type: 'pickup', branch_id: BRANCH, customer_id: cust, lines: [{ variant_id: v, qty: 6 }] });
  await assert.rejects(() => move(A.tenant.id, o.id, 'confirmed'), /Not enough stock/);
  const l = await level(A.tenant.id, v);
  assert.equal(inv!.num(l!.reserved), 0, 'a refused confirmation holds nothing');
});

test('an order only moves the way the board allows', { skip }, async () => {
  const v = await product(A.tenant.id, 'شاي', 30);
  await stockUp(A.tenant.id, v, 10, 20);
  const cust = await customer(A.tenant.id, 'ترتيب', '01011114444');
  const o = await place(A.tenant.id, { type: 'pickup', branch_id: BRANCH, customer_id: cust, lines: [{ variant_id: v, qty: 1 }] });
  await assert.rejects(() => move(A.tenant.id, o.id, 'ready'), /Cannot go from placed to ready/);
  await move(A.tenant.id, o.id, 'confirmed');
  const ready = await move(A.tenant.id, o.id, 'ready');
  assert.match(ready.pickup_code, /^\d{4}$/, 'a collection gets a code the customer reads out');
  await assert.rejects(() => move(A.tenant.id, o.id, 'out_for_delivery'), /Only a delivery goes out/);
});

/* ---------------------------------------------------------------- the handover */

test('handing a collection over writes a real invoice and takes the goods off the shelf', { skip }, async () => {
  const v = await product(A.tenant.id, 'سكر', 36);
  await stockUp(A.tenant.id, v, 50, 28);
  const cust = await customer(A.tenant.id, 'الحاج سيد', '01011115555');
  const o = await place(A.tenant.id, { type: 'pickup', branch_id: BRANCH, customer_id: cust, lines: [{ variant_id: v, qty: 2 }] });
  await move(A.tenant.id, o.id, 'confirmed');
  const ready = await move(A.tenant.id, o.id, 'ready');

  await assert.rejects(
    () => db!.withTenant(A.tenant.id, (c) => ord!.completeOrder(c, ctx(A.tenant.id), o.id, { payments: [{ method: 'cash', amount: 72 }], pickup_code: '0000' })),
    /Wrong pickup code/, 'the code is what proves this is the right person');

  const out = await db!.withTenant(A.tenant.id, (c) => ord!.completeOrder(c, ctx(A.tenant.id), o.id, {
    payments: [{ method: 'cash', amount: 100 }], pickup_code: ready.pickup_code,
    register: { id: REG, branch_id: BRANCH, name: 'كاشير ١' },
  }));
  assert.equal(out.order.status, 'completed');
  assert.match(out.sale.code, /^INV-/);
  assert.equal(inv!.num(out.sale.total), 72);
  assert.equal(inv!.num(out.sale.change_given), 28);
  assert.equal(out.sale.order_id, o.id, 'the invoice says which order it came from');
  assert.equal(out.sale.register_id, REG, 'money handed over at the counter belongs to that till');

  const l = await level(A.tenant.id, v);
  assert.equal(inv!.num(l!.on_hand), 48, 'now it has actually left');
  assert.equal(inv!.num(l!.reserved), 0, 'and the hold is gone');
  const res = await db!.tq<any>(A.tenant.id, `SELECT status FROM stock_reservations WHERE tenant_id=$1 AND ref_id=$2`, [A.tenant.id, o.id]);
  assert.equal(res[0].status, 'fulfilled');
  const moves = await db!.tq<any>(A.tenant.id, `SELECT reason, doc_code FROM stock_moves WHERE tenant_id=$1 AND variant_id=$2 AND reason='sale'`, [A.tenant.id, v]);
  assert.equal(moves.length, 1, 'through the same ledger a counter sale uses');
});

test('a cancelled order gives the shelf back', { skip }, async () => {
  const v = await product(A.tenant.id, 'مكرونة', 18);
  await stockUp(A.tenant.id, v, 30, 12);
  const cust = await customer(A.tenant.id, 'ملغي', '01011116666');
  const o = await place(A.tenant.id, { type: 'pickup', branch_id: BRANCH, customer_id: cust, lines: [{ variant_id: v, qty: 5 }] });
  await move(A.tenant.id, o.id, 'confirmed');
  assert.equal(inv!.num((await level(A.tenant.id, v))!.reserved), 5);
  const c1 = await db!.withTenant(A.tenant.id, (cc) => ord!.cancelOrder(cc, ctx(A.tenant.id), o.id, 'الصنف خلص'));
  assert.equal(c1.status, 'cancelled');
  assert.equal(inv!.num((await level(A.tenant.id, v))!.reserved), 0);
  assert.equal(inv!.num((await level(A.tenant.id, v))!.on_hand), 30, 'nothing ever left');
});

test('an order that was handed over cannot be cancelled, only returned', { skip }, async () => {
  const done = await db!.tone<any>(A.tenant.id, `SELECT id FROM orders WHERE tenant_id=$1 AND status='completed' LIMIT 1`, [A.tenant.id]);
  await assert.rejects(() => db!.withTenant(A.tenant.id, (c) => ord!.cancelOrder(c, ctx(A.tenant.id), done!.id, 'ندمت')), /already been handed over/);
});

/* ---------------------------------------------------------------- delivery and the driver */

test('a delivery goes out with a driver and the cash stays on his name', { skip }, async () => {
  const v = await product(A.tenant.id, 'زيت', 100);
  await stockUp(A.tenant.id, v, 40, 70);
  const cust = await customer(A.tenant.id, 'عميل بيت', '01011117777');
  const addr = await address(A.tenant.id, cust, ZONE);
  const o = await place(A.tenant.id, { type: 'delivery', branch_id: BRANCH, customer_id: cust, address_id: addr, lines: [{ variant_id: v, qty: 1 }] });
  assert.equal(inv!.num(o.delivery_fee), 20);
  assert.equal(inv!.num(o.total), 120, 'the goods plus the trip');
  assert.ok(o.address.landmark, 'the address is copied onto the order, not linked to a row that can change');

  await move(A.tenant.id, o.id, 'confirmed');
  await move(A.tenant.id, o.id, 'ready');
  await assert.rejects(() => move(A.tenant.id, o.id, 'out_for_delivery'), /Assign a driver first/);
  await db!.withTenant(A.tenant.id, (c) => ord!.assignDriver(c, ctx(A.tenant.id), o.id, driver));
  await move(A.tenant.id, o.id, 'out_for_delivery');

  const out = await db!.withTenant(A.tenant.id, (c) => ord!.completeOrder(c, ctx(A.tenant.id, { userId: driver }), o.id, { payments: [{ method: 'cash', amount: 120 }] }));
  assert.equal(out.order.status, 'completed');
  assert.equal(out.sale.register_id, null, 'no till was involved, and the invoice says so');
  assert.equal(inv!.num(out.sale.total), 120);
  const held = await db!.withTenant(A.tenant.id, (c) => ord!.driverBalance(c, A.tenant.id, driver));
  assert.equal(held, 120, 'the driver is holding the money until he brings it back');
});

test('the driver hands the cash over and it lands in an open drawer', { skip }, async () => {
  const shiftCtx = { tenantId: A.tenant.id, actor: { type: 'user' as const, id: userA, label: 'منى' }, userId: userA, userLabel: 'منى' };
  const sh = await db!.withTenant(A.tenant.id, (c) => shifts!.openShift(c, shiftCtx, { register_id: REG, opening_float: 200 }));
  await assert.rejects(
    () => db!.withTenant(A.tenant.id, (c) => ord!.handOverCash(c, ctx(A.tenant.id), driver, 500, sh.id)),
    /More than the driver is holding/);
  await db!.withTenant(A.tenant.id, (c) => ord!.handOverCash(c, ctx(A.tenant.id), driver, 120, sh.id, 'توريد آخر اليوم'));
  assert.equal(await db!.withTenant(A.tenant.id, (c) => ord!.driverBalance(c, A.tenant.id, driver)), 0);
  const mv = await db!.tq<any>(A.tenant.id, `SELECT kind, amount, reason FROM cash_movements WHERE tenant_id=$1 AND shift_id=$2`, [A.tenant.id, sh.id]);
  assert.equal(mv.length, 1);
  assert.equal(mv[0].kind, 'in');
  assert.equal(inv!.num(mv[0].amount), 120);
  assert.match(mv[0].reason, /المندوب/);
  const t = await db!.withTenant(A.tenant.id, (c) => shifts!.shiftTotals(c, A.tenant.id, sh.id));
  assert.equal(t.expected_cash, 320, 'the drawer knows about it: 200 float + 120 from the road');
});

test('«أنا وصلت» is for the customer standing outside, and only then', { skip }, async () => {
  const v = await product(A.tenant.id, 'لبن', 42);
  await stockUp(A.tenant.id, v, 10, 30);
  const cust = await customer(A.tenant.id, 'واصل', '01011118888');
  const del = await place(A.tenant.id, { type: 'delivery', branch_id: BRANCH, customer_id: cust, address_id: await address(A.tenant.id, cust, ZONE), lines: [{ variant_id: v, qty: 2 }] });
  await assert.rejects(() => db!.withTenant(A.tenant.id, (c) => ord!.markArrived(c, ctx(A.tenant.id), del.id)), /Only a pickup can arrive/);

  const pick = await place(A.tenant.id, { type: 'pickup', branch_id: BRANCH, customer_id: cust, lines: [{ variant_id: v, qty: 1 }] });
  await assert.rejects(() => db!.withTenant(A.tenant.id, (c) => ord!.markArrived(c, ctx(A.tenant.id), pick.id)), /Not waiting for collection/);
  await move(A.tenant.id, pick.id, 'confirmed');
  const arrived = await db!.withTenant(A.tenant.id, (c) => ord!.markArrived(c, ctx(A.tenant.id), pick.id));
  assert.ok(arrived.arrived_at, 'the counter now knows he is at the door');
});

/* ---------------------------------------------------------------- what the customer hears */

test('every step the customer cares about sends exactly one message', { skip }, async () => {
  const v = await product(A.tenant.id, 'عسل', 150);
  await stockUp(A.tenant.id, v, 10, 100);
  const cust = await customer(A.tenant.id, 'مستني', '01011119999');
  const before = (await outbox(A.tenant.id)).length;
  const o = await place(A.tenant.id, { type: 'pickup', branch_id: BRANCH, customer_id: cust, lines: [{ variant_id: v, qty: 1 }] });

  const placed = (await outbox(A.tenant.id, 'order_placed')).filter((m) => m.doc_id === o.id);
  assert.equal(placed.length, 1);
  assert.match(placed[0].body, /عسل/);
  assert.match(placed[0].body, new RegExp(o.code));
  assert.ok(!placed[0].body.includes('التوصيل:'), 'a collection has no delivery line');

  await move(A.tenant.id, o.id, 'confirmed');
  assert.equal((await outbox(A.tenant.id, 'order_confirmed')).filter((m) => m.doc_id === o.id).length, 0, 'the confirmation message starts switched off: the receipt and «جاهز» are enough');

  const ready = await move(A.tenant.id, o.id, 'ready');
  const readyMsg = (await outbox(A.tenant.id, 'order_ready')).filter((m) => m.doc_id === o.id);
  assert.equal(readyMsg.length, 1);
  assert.match(readyMsg[0].body, new RegExp(ready.pickup_code));

  await db!.withTenant(A.tenant.id, (c) => ord!.completeOrder(c, ctx(A.tenant.id), o.id, { payments: [{ method: 'cash', amount: 150 }], register: { id: REG, branch_id: BRANCH, name: 'كاشير ١' } }));
  const receipts = (await outbox(A.tenant.id, 'sale_receipt')).filter((m) => m.customer_id === cust);
  assert.equal(receipts.length, 1, 'the handover sends the invoice, not a second "delivered" message');
  assert.ok((await outbox(A.tenant.id)).length > before);
});

test('a cancelled order tells the customer why', { skip }, async () => {
  const v = await product(A.tenant.id, 'تمر', 90);
  await stockUp(A.tenant.id, v, 10, 60);
  const cust = await customer(A.tenant.id, 'اتلغى', '01011110000');
  const o = await place(A.tenant.id, { type: 'pickup', branch_id: BRANCH, customer_id: cust, lines: [{ variant_id: v, qty: 1 }] });
  await db!.withTenant(A.tenant.id, (c) => ord!.cancelOrder(c, ctx(A.tenant.id), o.id, 'الصنف خلص من الفرع'));
  const m = (await outbox(A.tenant.id, 'order_cancelled')).filter((x) => x.doc_id === o.id);
  assert.equal(m.length, 1);
  assert.match(m[0].body, /الصنف خلص من الفرع/);
});

test('a number the shop typed and the same number a customer proves are one person', { skip: false }, () => {
  const render = require('../src/modules/messaging/render') as typeof import('../src/modules/messaging/render');
  const forms = render.phoneCandidates('01099887766', 'EG');
  assert.ok(forms.includes('+201099887766'));
  assert.ok(forms.includes('201099887766'));
  assert.ok(forms.includes('01099887766'), 'the local spelling a shop is most likely to have typed');
  assert.deepEqual(render.phoneCandidates('+201099887766', 'EG').sort(), forms.sort(), 'either way in, the same set out');
  assert.deepEqual(render.phoneCandidates('nonsense', 'EG'), []);
});

/* ---------------------------------------------------------------- the timeline and isolation */

test('the timeline keeps every step, and nobody can rewrite it', { skip }, async () => {
  const o = await db!.tone<any>(A.tenant.id, `SELECT id FROM orders WHERE tenant_id=$1 AND status='completed' ORDER BY completed_at LIMIT 1`, [A.tenant.id]);
  const events = await db!.tq<any>(A.tenant.id, `SELECT status, actor_label FROM order_events WHERE tenant_id=$1 AND order_id=$2 ORDER BY at, id`, [A.tenant.id, o!.id]);
  assert.deepEqual(events.map((e) => e.status), ['placed', 'confirmed', 'ready', 'completed']);
  assert.ok(events.every((e) => e.actor_label));
  await assert.rejects(
    () => db!.tq(A.tenant.id, `UPDATE order_events SET note='تعديل' WHERE tenant_id=$1 AND order_id=$2`, [A.tenant.id, o!.id]),
    /append-only/);
});

test('one store never sees another store’s orders', { skip }, async () => {
  const mine = await db!.tq<any>(A.tenant.id, `SELECT count(*)::int AS n FROM orders WHERE tenant_id=$1`, [A.tenant.id]);
  assert.ok(mine[0].n > 0);
  const theirs = await db!.tq<any>(B.tenant.id, `SELECT count(*)::int AS n FROM orders`, []);
  assert.equal(theirs[0].n, 0);
  const none = await db!.pool.query(`SELECT count(*)::int AS n FROM orders`);
  assert.equal(none.rows[0].n, 0, 'no store context, no rows at all');
  await assert.rejects(
    () => db!.withTenant(B.tenant.id, (c) => ord!.loadOrder(c, B.tenant.id, mine[0].id || '00000000-0000-0000-0000-000000000000')),
    /not found/i);
});
