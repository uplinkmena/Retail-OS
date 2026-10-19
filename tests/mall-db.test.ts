/**
 * Mall mode, against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * One basket from two shops becomes one order in each shop, through each shop's own engine and under a
 * `mall` channel; a shop that refuses its part leaves no half-basket behind; the mall's order follows its
 * parts (ready only when every shop is ready, cheaper when a shop cancels); the courier cannot leave before
 * everything is ready; delivery closes each shop's order with a `mall` payment and writes the ledger once;
 * the mall cannot pay a shop more than it owes nor take more from a courier than they hold; the ledger cannot
 * be edited; a shop's own customers hear nothing from a mall order; and a tracking link shows one order only.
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
const ord = url ? require('../src/modules/orders/orders') as typeof import('../src/modules/orders/orders') : null;
const auth = url ? require('../src/platform/auth') as typeof import('../src/platform/auth') : null;
const mall = url ? require('../src/modules/mall/service') as typeof import('../src/modules/mall/service') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const platformActor = { type: 'platform' as const, id: null, label: 'test' };
const MODULES = new Set(['catalog', 'inventory', 'pos', 'cash_register', 'crm', 'online_store', 'mall_mode']);
type Shop = { id: string; user: string; branch: string; wh: string; variant: string };
let A: Shop, B: Shop, M: any, courier: string, other: string;

async function makeShop(slug: string, name: string, price: number): Promise<Shop> {
  const r = await plat!.createStore({ template: 'GROCERY', name, slug, owner: { name: 'مالك', username: 'owner' }, branch: { name: 'الرئيسي' } }, platformActor);
  const id = r.tenant.id;
  for (const m of MODULES) await db!.pq(`INSERT INTO tenant_modules(tenant_id, module, enabled) VALUES ($1,$2,true) ON CONFLICT (tenant_id, module) DO UPDATE SET enabled=true`, [id, m]);
  // the pickup module is deliberately off: a shop hands a bag to the mall's courier without offering pickup itself
  await db!.pq(`UPDATE tenant_modules SET enabled=false WHERE tenant_id=$1 AND module='pickup'`, [id]);
  return db!.withTenant(id, async (c) => {
    const user = (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id;
    const wh = (await c.query(`SELECT id FROM warehouses WHERE tenant_id=$1`, [id])).rows[0].id;
    const branch = (await c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [id])).rows[0].id;
    const piece = (await c.query(`SELECT id FROM units WHERE code='piece' AND tenant_id=$1`, [id])).rows[0].id;
    const actor = { type: 'user' as const, id: user, label: 'owner' };
    const pid = await cat!.writeProduct(c, { tenantId: id, userId: user, modules: MODULES, canPrice: true, canCost: true, settings: {}, actor } as any,
      { kind: 'product', name: `صنف ${name}`, base_unit_id: piece, track_inventory: true, sold_by_weight: false, track_expiry: false, serial_kind: 'none', status: 'active', variants: [{ price, cost: price / 2, barcodes: [] }] } as any);
    const variant = (await db!.row<any>(c, `SELECT id FROM product_variants WHERE tenant_id=$1 AND product_id=$2 AND is_default`, [id, pid]))!.id as string;
    const d = await docs!.createAdjustment(c, { tenantId: id, actor, settings: inv!.invSettings({}) } as any, { warehouse_id: wh, kind: 'receive', lines: [{ variant_id: variant, qty: 20, unit_cost: price / 2 }], created_by: user }, { modules: MODULES });
    await docs!.postAdjustment(c, { tenantId: id, actor, settings: inv!.invSettings({}) } as any, d.id, { modules: MODULES, userId: user });
    return { id, user, branch, wh, variant };
  });
}

/** The shop's own staff moving its part along, as they would from the orders screen. */
async function staffMove(s: Shop, orderId: string, to: 'confirmed' | 'ready') {
  return db!.withTenant(s.id, async (c) => {
    const t = (await auth!.tenantCtxIn(c, s.id))!;
    const ctx = { tenantId: s.id, actor: { type: 'user' as const, id: s.user, label: 'owner' }, who: { type: 'user' as const, id: s.user, label: 'owner' }, userId: s.user, userLabel: 'owner',
      settings: t.settings, timezone: t.timezone, modules: t.modules, inv: inv!.invSettings(t.settings), can: () => true } as any;
    return ord!.moveOrder(c, ctx, orderId, to);
  });
}
async function staffCancel(s: Shop, orderId: string) {
  return db!.withTenant(s.id, async (c) => {
    const t = (await auth!.tenantCtxIn(c, s.id))!;
    const ctx = { tenantId: s.id, actor: { type: 'user' as const, id: s.user, label: 'owner' }, who: { type: 'user' as const, id: s.user, label: 'owner' }, userId: s.user, userLabel: 'owner',
      settings: t.settings, timezone: t.timezone, modules: t.modules, inv: inv!.invSettings(t.settings), can: () => true } as any;
    return ord!.cancelOrder(c, ctx, orderId, 'خلصان');
  });
}
const parts = (moId: string) => db!.pq<any>(`SELECT * FROM mall_order_parts WHERE mall_order_id=$1 ORDER BY store_name`, [moId]);
const mallOrder = (moId: string) => db!.pone<any>(`SELECT * FROM mall_orders WHERE id=$1`, [moId]);
const address = { area: 'مدينة نصر', street: 'عباس العقاد', building: '12' };

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'trendora_cloud_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  A = await makeShop('mall-a', 'أ عطارة', 40);
  B = await makeShop('mall-b', 'ب مكتبة', 25);
  M = await db.pone(`INSERT INTO malls (code, slug, name, delivery_fee, free_over, min_order) VALUES ('ML0001','city','سيتي مول',20,500,30) RETURNING *`);
  courier = (await db.pone<any>(`INSERT INTO mall_staff (mall_id, username, name, role, password_hash) VALUES ($1,'c1','حسن','courier','x') RETURNING id`, [M.id]))!.id;
  other = (await db.pone<any>(`INSERT INTO mall_staff (mall_id, username, name, role, password_hash) VALUES ($1,'c2','سيد','courier','x') RETURNING id`, [M.id]))!.id;
  await db.pq(`INSERT INTO mall_members (mall_id, tenant_id, status, branch_id) VALUES ($1,$2,'active',$3), ($1,$4,'active',$5)`, [M.id, A.id, A.branch, B.id, B.branch]);
});
after(async () => { if (db) await db.pool.end(); });

test('a quote is each shop pricing its own part, plus the mall fee', { skip }, async () => {
  const q = await mall!.quoteMall(M, [{ tenant_id: A.id, variant_id: A.variant, qty: 2 }, { tenant_id: B.id, variant_id: B.variant, qty: 1 }]);
  assert.equal(q.parts.length, 2);
  assert.equal(q.subtotal, 105);
  assert.equal(q.delivery_fee, 20);
  assert.equal(q.total, 125);
  // a shop that is not in the mall cannot be in the basket
  await assert.rejects(mall!.quoteMall(M, [{ tenant_id: A.id, variant_id: B.variant, qty: 1 }]), /not found|Variant|غير موجود/i);
  await db!.pq(`UPDATE mall_members SET status='left' WHERE tenant_id=$1`, [B.id]);
  await assert.rejects(mall!.quoteMall(M, [{ tenant_id: B.id, variant_id: B.variant, qty: 1 }]), /not in the mall/);
  await db!.pq(`UPDATE mall_members SET status='active' WHERE tenant_id=$1`, [B.id]);
  // a shop with the module off is out of the mall too
  await db!.pq(`UPDATE tenant_modules SET enabled=false WHERE tenant_id=$1 AND module='mall_mode'`, [B.id]);
  await assert.rejects(mall!.quoteMall(M, [{ tenant_id: B.id, variant_id: B.variant, qty: 1 }]), /not in the mall/);
  await db!.pq(`UPDATE tenant_modules SET enabled=true WHERE tenant_id=$1 AND module='mall_mode'`, [B.id]);
});

test('below the mall minimum nothing is placed anywhere', { skip }, async () => {
  const before = await db!.pone<any>(`SELECT count(*)::int AS n FROM mall_orders`);
  await assert.rejects(mall!.placeMallOrder(M, { name: 'منى', phone: '01011111111', address, lines: [{ tenant_id: B.id, variant_id: B.variant, qty: 1 }] }), /minimum/);
  assert.equal((await db!.pone<any>(`SELECT count(*)::int AS n FROM mall_orders`))!.n, before!.n);
  assert.equal((await db!.tq(B.id, `SELECT id FROM orders WHERE tenant_id=$1`, [B.id])).length, 0);
});

test('a shop that refuses its part leaves no half-basket behind', { skip }, async () => {
  // B knows this phone as a blocked customer; its engine refuses, after A has already taken its part
  await db!.withTenant(B.id, (c) => c.query(`INSERT INTO customers (tenant_id, code, name, phone, status) VALUES ($1,'CUS-B-X','محظور','201099999999','blocked')`, [B.id]));
  await assert.rejects(mall!.placeMallOrder(M, { name: 'محظور', phone: '01099999999', address, lines: [{ tenant_id: A.id, variant_id: A.variant, qty: 1 }, { tenant_id: B.id, variant_id: B.variant, qty: 1 }] }), /blocked|موقوف/);
  const a = await db!.tq(A.id, `SELECT status, cancel_reason, channel FROM orders WHERE tenant_id=$1`, [A.id]);
  assert.equal(a.length, 1);
  assert.equal(a[0].status, 'cancelled');
  assert.equal(a[0].channel, 'mall');
  assert.match(a[0].cancel_reason, /MALL-/);
  assert.equal((await db!.pone<any>(`SELECT count(*)::int AS n FROM mall_orders`))!.n, 0);
});

let MO: any, TRACK: string;

test('one basket becomes one mall order and one order in each shop, and the shops send nothing', { skip }, async () => {
  const out = await mall!.placeMallOrder(M, { name: 'منى', phone: '01011111111', address, note: 'الدور التالت', lines: [{ tenant_id: A.id, variant_id: A.variant, qty: 2 }, { tenant_id: B.id, variant_id: B.variant, qty: 1 }] });
  MO = out.order; TRACK = out.track;
  assert.match(MO.code, /^MALL-\d{6}$/);
  assert.equal(Number(MO.total), 125);
  assert.equal(MO.status, 'placed');
  const ps = await parts(MO.id);
  assert.equal(ps.length, 2);
  for (const [s, total] of [[A, 80], [B, 25]] as const) {
    const o = (await db!.tq(s.id, `SELECT * FROM orders WHERE tenant_id=$1 AND status <> 'cancelled'`, [s.id]))[0];
    assert.equal(o.channel, 'mall'); assert.equal(o.payment_method, 'mall'); assert.equal(o.type, 'pickup');
    assert.equal(Number(o.total), total);
    assert.match(o.note, new RegExp(MO.code));
    // the shop knows the customer now, under its own customer list
    assert.ok(o.customer_id);
    const msgs = await db!.tq(s.id, `SELECT event FROM message_outbox WHERE tenant_id=$1 AND doc_id=$2`, [s.id, o.id]);
    assert.equal(msgs.length, 0, 'a mall order sends nothing from the shop');
  }
  // the code counter is the mall's own and does not repeat even after a failed checkout used a number
  assert.equal(MO.code, 'MALL-000002');
});

test('the mall order follows its parts, and the courier cannot leave early', { skip }, async () => {
  const [pa, pb] = await parts(MO.id);
  const partOf = (s: Shop) => (pa.tenant_id === s.id ? pa : pb);
  await staffMove(A, partOf(A).order_id, 'confirmed');
  assert.equal((await mallOrder(MO.id))!.status, 'preparing');
  await staffMove(A, partOf(A).order_id, 'ready');
  assert.equal((await mallOrder(MO.id))!.status, 'preparing', 'one shop ready is not the basket ready');
  await assert.rejects(mall!.outForDelivery(M.id, MO.id, courier), /ready/);
  await staffMove(B, partOf(B).order_id, 'confirmed');
  await staffMove(B, partOf(B).order_id, 'ready');
  assert.equal((await mallOrder(MO.id))!.status, 'ready');
  for (const p of await parts(MO.id)) assert.match(p.pickup_code, /^\d+$/, 'the courier has a code to show at each counter');
  // the shop's counter cannot close a mall order for cash: it is paid to the mall at the customer's door
  await assert.rejects(db!.withTenant(A.id, async (c) => {
    const t = (await auth!.tenantCtxIn(c, A.id))!;
    return ord!.completeOrder(c, { tenantId: A.id, actor: { type: 'user', id: A.user, label: 'owner' }, who: { type: 'user', id: A.user, label: 'owner' }, userId: A.user, userLabel: 'owner',
      settings: t.settings, timezone: t.timezone, modules: t.modules, inv: inv!.invSettings(t.settings), can: () => true } as any, partOf(A).order_id, { payments: [{ method: 'cash', amount: 80 }] });
  }), /closes when the mall delivers/);
  await mall!.assignCourier(M.id, MO.id, courier);
  await assert.rejects(mall!.outForDelivery(M.id, MO.id, other), /Another courier/);
  await mall!.outForDelivery(M.id, MO.id, courier);
  assert.equal((await mallOrder(MO.id))!.status, 'out_for_delivery');
});

test('delivery closes each shop with a mall payment and writes the ledger once', { skip }, async () => {
  await assert.rejects(mall!.deliver(M, MO.id, { id: other, name: 'سيد' }), /Another courier/);
  const done = await mall!.deliver(M, MO.id, { id: courier, name: 'حسن' });
  assert.equal(done.status, 'delivered');
  for (const [s, total] of [[A, 80], [B, 25]] as const) {
    const o = (await db!.tq(s.id, `SELECT * FROM orders WHERE tenant_id=$1 AND channel='mall' AND status='completed'`, [s.id]))[0];
    assert.ok(o.sale_id);
    const pays = await db!.tq(s.id, `SELECT method, amount, reference FROM sale_payments WHERE tenant_id=$1 AND sale_id=$2`, [s.id, o.sale_id]);
    assert.deepEqual(pays.map((p: any) => [p.method, Number(p.amount), p.reference]), [['mall', total, MO.code]]);
    // the goods left the shelf on the sale, and the hold is gone
    const lvl = await db!.tq(s.id, `SELECT on_hand, reserved FROM stock_levels WHERE tenant_id=$1 AND variant_id=$2`, [s.id, s.variant]);
    assert.equal(Number(lvl[0].reserved), 0);
  }
  const led = await db!.pq<any>(`SELECT kind, amount, tenant_id, courier_id FROM mall_ledger WHERE mall_order_id=$1 ORDER BY kind, amount`, [MO.id]);
  assert.deepEqual(led.map((l) => [l.kind, Number(l.amount)]), [['collected', 125], ['fee', 20], ['owed', 25], ['owed', 80]]);
  await assert.rejects(mall!.deliver(M, MO.id, { id: courier, name: 'حسن' }), /not out for delivery/);
  assert.equal((await db!.pq(`SELECT 1 FROM mall_ledger WHERE mall_order_id=$1`, [MO.id])).length, 4);
});

test('money: never pay a shop more than owed, never take more than a courier holds; the ledger is fixed', { skip }, async () => {
  let b = await mall!.balances(M.id);
  assert.equal(b.stores.find((s) => s.tenant_id === A.id)!.due, 80);
  assert.equal(b.couriers.find((c) => c.id === courier)!.holding, 125);
  assert.equal(b.fees, 20);
  await assert.rejects(mall!.payStore(M.id, A.id, 80.5, 'manager:x'), /More than is owed/);
  await mall!.payStore(M.id, A.id, 50, 'manager:x', 'دفعة');
  await assert.rejects(mall!.courierHandIn(M.id, courier, 200, 'manager:x'), /More than the courier holds/);
  await mall!.courierHandIn(M.id, courier, 125, 'manager:x');
  b = await mall!.balances(M.id);
  assert.equal(b.stores.find((s) => s.tenant_id === A.id)!.due, 30);
  assert.equal(b.couriers.find((c) => c.id === courier)!.holding, 0);
  // a shop sees its own line only
  const mine = await mall!.balances(M.id, B.id);
  assert.deepEqual(mine.stores.map((s) => [s.tenant_id, s.due]), [[B.id, 25]]);
  assert.equal(mine.couriers.length, 0);
  await assert.rejects(db!.pq(`UPDATE mall_ledger SET amount=1 WHERE mall_id=$1`, [M.id]), /append-only/);
  await assert.rejects(db!.pq(`DELETE FROM mall_ledger WHERE mall_id=$1`, [M.id]), /append-only/);
});

test('a shop that cancels its part is dropped from the door price; all cancelled cancels the whole', { skip }, async () => {
  const out = await mall!.placeMallOrder(M, { name: 'كريم', phone: '01022222222', address, lines: [{ tenant_id: A.id, variant_id: A.variant, qty: 1 }, { tenant_id: B.id, variant_id: B.variant, qty: 2 }] });
  const ps = await parts(out.order.id);
  const pb = ps.find((p) => p.tenant_id === B.id)!, pa = ps.find((p) => p.tenant_id === A.id)!;
  await staffCancel(B, pb.order_id);
  let mo = await mallOrder(out.order.id);
  assert.equal(Number(mo!.subtotal), 40);
  assert.equal(Number(mo!.total), 60);
  await staffMove(A, pa.order_id, 'confirmed');
  await staffMove(A, pa.order_id, 'ready');
  assert.equal((await mallOrder(out.order.id))!.status, 'ready', 'the remaining shop being ready is enough');
  await staffCancel(A, pa.order_id);
  mo = await mallOrder(out.order.id);
  assert.equal(mo!.status, 'cancelled');
});

test('a refused delivery puts the goods back in every shop', { skip }, async () => {
  const out = await mall!.placeMallOrder(M, { name: 'سلمى', phone: '01033333333', address, lines: [{ tenant_id: A.id, variant_id: A.variant, qty: 1 }] });
  const [p] = await parts(out.order.id);
  await staffMove(A, p.order_id, 'confirmed');
  const held = await db!.tq(A.id, `SELECT reserved FROM stock_levels WHERE tenant_id=$1 AND variant_id=$2`, [A.id, A.variant]);
  assert.equal(Number(held[0].reserved), 1);
  await mall!.failDelivery(M, out.order.id, 'العميل رفض', 'حسن');
  assert.equal((await mallOrder(out.order.id))!.status, 'cancelled');
  const after = await db!.tq(A.id, `SELECT reserved FROM stock_levels WHERE tenant_id=$1 AND variant_id=$2`, [A.id, A.variant]);
  assert.equal(Number(after[0].reserved), 0);
  assert.equal((await db!.pq(`SELECT 1 FROM mall_ledger WHERE mall_order_id=$1`, [out.order.id])).length, 0);
});

test('a tracking link shows its own order and nothing identifying beyond it', { skip }, async () => {
  const t = await mall!.trackByToken(TRACK);
  assert.equal(t.code, MO.code);
  assert.equal(t.status, 'delivered');
  assert.equal(t.parts.length, 2);
  assert.equal(t.id, undefined);
  assert.equal(t.courier_phone, null, 'the courier phone shows only while the order is on the road');
  assert.equal(await mall!.trackByToken('not-a-real-token-at-all'), null);
});
