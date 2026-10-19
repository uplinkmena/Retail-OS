/**
 * The till on its own, against a real PostgreSQL (TEST_DATABASE_URL = trendora_cloud_test, wiped here).
 *
 * The three things worth proving: a sale taken while the line was down reaches the books exactly once, the
 * price the customer actually paid survives the trip (and the difference from the shop's own rules is named
 * rather than hidden), and nothing that needs the server to decide — credit, a coupon, points — can be
 * smuggled in from a copy. Plus the two promises M10 kept: a repair part is spoken for from the moment the
 * customer agrees, and outward links follow the address the owner configured.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.PUBLIC_URL = process.env.PUBLIC_URL || 'http://from-the-environment:3000';
const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const plat = url ? require('../src/modules/platform/service') as typeof import('../src/modules/platform/service') : null;
const cat = url ? require('../src/modules/catalog/service') as typeof import('../src/modules/catalog/service') : null;
const inv = url ? require('../src/modules/inventory/service') as typeof import('../src/modules/inventory/service') : null;
const docs = url ? require('../src/modules/inventory/documents') as typeof import('../src/modules/inventory/documents') : null;
const offline = url ? require('../src/modules/pos/offline') as typeof import('../src/modules/pos/offline') : null;
const shifts = url ? require('../src/modules/pos/shifts') as typeof import('../src/modules/pos/shifts') : null;
const purl = url ? require('../src/platform/public-url') as typeof import('../src/platform/public-url') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const platformActor = { type: 'platform' as const, id: null, label: 'test' };
const MODULES = new Set(['catalog', 'inventory', 'pos', 'cash_register', 'crm', 'credit_accounts', 'promotions', 'offline_pos', 'services', 'repairs']);
let A: any, userA: string, WH: string, BRANCH: string, REG: string, piece: string;

const catCtx = () => ({ tenantId: A.tenant.id, userId: userA, modules: MODULES, canPrice: true, canCost: true, settings: {}, actor: { type: 'user' as const, id: userA, label: 'owner' } });
const invCtx = () => ({ tenantId: A.tenant.id, actor: { type: 'user' as const, id: null, label: 'tester' }, settings: inv!.invSettings({}) });
const ctx = (over: any = {}): any => ({
  tenantId: A.tenant.id, actor: { type: 'user' as const, id: userA, label: 'cashier' }, userId: userA, userLabel: 'منى',
  settings: over.settings ?? {}, timezone: 'Africa/Cairo', modules: over.modules || MODULES,
  inv: inv!.invSettings(over.settings ?? {}), can: over.can ?? (() => true),
});
const reg = () => ({ id: REG, branch_id: BRANCH, warehouse_id: WH, name: 'كاشير ١' });

async function product(name: string, price: number, extra: any = {}): Promise<string> {
  return db!.withTenant(A.tenant.id, async (c) => {
    const id = await cat!.writeProduct(c, catCtx() as any, {
      kind: 'product', name, base_unit_id: piece, track_inventory: true, sold_by_weight: false, track_expiry: false,
      serial_kind: 'none', status: 'active', variants: [{ price, cost: price * 0.6 }], ...extra,
    } as any);
    return (await db!.row<any>(c, `SELECT id FROM product_variants WHERE tenant_id=$1 AND product_id=$2 AND is_default`, [A.tenant.id, id]))!.id as string;
  });
}
async function stockUp(variantId: string, qty: number, cost = 10) {
  await db!.withTenant(A.tenant.id, async (c) => {
    const d = await docs!.createAdjustment(c, invCtx(), { warehouse_id: WH, kind: 'receive', lines: [{ variant_id: variantId, qty, unit_cost: cost }], created_by: userA }, { modules: MODULES });
    await docs!.postAdjustment(c, invCtx(), d.id, { modules: MODULES, userId: userA });
  });
}
const onHand = async (variantId: string) =>
  inv!.num((await db!.tone<any>(A.tenant.id, `SELECT on_hand FROM stock_levels WHERE tenant_id=$1 AND variant_id=$2 AND warehouse_id=$3`, [A.tenant.id, variantId, WH]))?.on_hand);
const reserved = async (variantId: string) =>
  inv!.num((await db!.tone<any>(A.tenant.id, `SELECT reserved FROM stock_levels WHERE tenant_id=$1 AND variant_id=$2 AND warehouse_id=$3`, [A.tenant.id, variantId, WH]))?.reserved);

const apply = (a: any, over: any = {}) => db!.withTenant(A.tenant.id, (c) => offline!.applyAction(c, ctx(over), reg(), a));
const action = (kind: any, data: any, client_id = `c-${Math.random().toString(36).slice(2)}-${Date.now()}`) =>
  ({ client_id, kind, at: new Date().toISOString(), data });

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'trendora_cloud_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  A = await plat!.createStore({ template: 'SUPERMARKET', name: 'ماركت النت', slug: 'off-a', owner: { name: 'A', username: 'owner' }, branch: { name: 'الفرع الرئيسي' } }, platformActor);
  const a = await db.withTenant(A.tenant.id, async (c) => ({
    user: (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id,
    wh: (await c.query(`SELECT id FROM warehouses WHERE tenant_id=$1`, [A.tenant.id])).rows[0].id,
    branch: (await c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [A.tenant.id])).rows[0].id,
    piece: (await c.query(`SELECT id FROM units WHERE code='piece' AND tenant_id=$1`, [A.tenant.id])).rows[0].id,
  }));
  userA = a.user; WH = a.wh; BRANCH = a.branch; piece = a.piece;
  REG = (await db.withTenant(A.tenant.id, (c) => c.query(
    `INSERT INTO registers(tenant_id, branch_id, warehouse_id, code, name, offline_enabled) VALUES ($1,$2,$3,'K1','كاشير ١',true) RETURNING id`,
    [A.tenant.id, BRANCH, WH]))).rows[0].id;
  for (const m of [...MODULES]) {
    await db.pq(`INSERT INTO tenant_modules(tenant_id, module, enabled) VALUES ($1,$2,true) ON CONFLICT (tenant_id, module) DO UPDATE SET enabled=true`, [A.tenant.id, m]);
  }
});
after(async () => { if (db) await db.pool.end(); });

/* ---------------------------------------------------------------- the register's own copy */

test('the copy a till takes carries what it needs to sell and nothing clever', { skip }, async () => {
  const v = await product('سكر ١ كجم', 40);
  await stockUp(v, 25, 28);
  await db!.withTenant(A.tenant.id, (c) => c.query(`INSERT INTO barcodes(tenant_id, variant_id, code) VALUES ($1,$2,'6221000000017')`, [A.tenant.id, v]));
  const snap = await db!.withTenant(A.tenant.id, (c) => offline!.snapshot(c, A.tenant.id, { warehouseId: WH, limit: 500, offset: 0 }));
  const item = snap.items.find((i) => i.variant_id === v)!;
  assert.ok(item, 'the thing the shop sells is in the copy');
  assert.equal(item.price, 40);
  assert.equal(item.on_hand, 25, 'and what the shelf said at the moment the copy was taken');
  assert.deepEqual(item.barcodes, ['6221000000017'], 'with the barcode, because that is how a till finds it');
  assert.ok(snap.total >= 1);
});

/* ---------------------------------------------------------------- a fact, exactly once */

test('a sale taken with the line down reaches the books once, however many times it is sent', { skip }, async () => {
  const v = await product('زيت ٨٠٠ مل', 90);
  await stockUp(v, 10, 70);
  const a = action('sale', { lines: [{ variant_id: v, qty: 2 }], payments: [{ method: 'cash', amount: 180 }] });

  const first = await apply(a);
  assert.equal(first.status, 'applied');
  assert.match(first.code!, /^INV-\d{6}$/);
  assert.equal(await onHand(v), 8, 'the goods left the shelf');

  const again = await apply(a);
  assert.equal(again.status, 'duplicate', 'the same id is answered from the book, not done again');
  assert.equal(again.id, first.id);
  assert.equal(again.code, first.code);
  assert.equal(await onHand(v), 8, 'and nothing moved the second time');

  const sales = await db!.tq<any>(A.tenant.id, `SELECT id, client_id, offline_at FROM sales WHERE tenant_id=$1 AND client_id=$2`, [A.tenant.id, a.client_id]);
  assert.equal(sales.length, 1);
  assert.ok(sales[0].offline_at, 'and the invoice remembers it was taken blind');
  await assert.rejects(
    () => db!.pq(`INSERT INTO sales(tenant_id, code, branch_id, warehouse_id, client_id, status) VALUES ($1,'INV-DUP',$2,$3,$4,'completed')`, [A.tenant.id, BRANCH, WH, a.client_id]),
    /duplicate key|unique/i, 'the database itself refuses a second invoice under the same id');
});

test('a sale that arrives after the shelf ran out is still recorded, because the goods are already gone', { skip }, async () => {
  const v = await product('شاي ٢٥٠ جم', 65);
  await stockUp(v, 1, 40);
  const r = await apply(action('sale', { lines: [{ variant_id: v, qty: 3 }], payments: [{ method: 'cash', amount: 195 }] }));
  assert.equal(r.status, 'applied', 'an invoice is not lost because a number disagrees with the shop floor');
  assert.equal(await onHand(v), -2, 'and the shelf says what it really is, which is a thing to fix');
});

test('what the shop would have charged is named, not quietly applied', { skip }, async () => {
  const v = await product('مكرونة ٤٠٠ جم', 20);
  await stockUp(v, 50, 12);
  await db!.withTenant(A.tenant.id, (c) => c.query(`
    INSERT INTO promotions(tenant_id, code, name, kind, scope, scope_ids, value, channels, priority, status)
    VALUES ($1,'OFF10','خصم ١٠٪','percent','variant',$2,10,ARRAY['pos'],100,'active')`, [A.tenant.id, [v]]));
  const r = await apply(action('sale', { lines: [{ variant_id: v, qty: 5 }], payments: [{ method: 'cash', amount: 100 }] }));
  assert.equal(r.status, 'applied');
  assert.equal(r.variance, 10, 'the customer paid the shelf price; the offer would have taken ten off');
  const sale = await db!.tone<any>(A.tenant.id, `SELECT total, offline_variance FROM sales WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, r.id]);
  assert.equal(inv!.num(sale!.total), 100, 'the receipt in the customer’s hand is the one that stands');
  assert.equal(inv!.num(sale!.offline_variance), 10, 'and the difference is written on the invoice');
  const told = await db!.tq<any>(A.tenant.id, `SELECT kind FROM notifications WHERE tenant_id=$1 AND kind='offline_variance'`, [A.tenant.id]);
  assert.equal(told.length, 1, 'and somebody is told');
});

test('nothing that needs the server to decide can arrive from a copy', { skip }, async () => {
  const v = await product('لبن ١ لتر', 42);
  await stockUp(v, 10, 30);
  const bad = await apply(action('sale', { lines: [{ variant_id: v, qty: 1 }], payments: [{ method: 'credit', amount: 42 }] }));
  assert.equal(bad.status, 'refused');
  assert.match(bad.error!, /آجل|credit/i, 'credit needs a limit somebody checked');
  const log = await db!.tone<any>(A.tenant.id, `SELECT status, error FROM offline_actions WHERE tenant_id=$1 AND client_id=$2`, [A.tenant.id, (bad as any).client_id]);
  assert.equal(log!.status, 'refused', 'a refusal is written down, not swallowed');
  const empty = await apply(action('sale', { lines: [], payments: [] }));
  assert.equal(empty.status, 'refused');
});

test('a drawer that was closed before the invoice arrived is not reopened behind the count', { skip }, async () => {
  const v = await product('مياه ١.٥ لتر', 9);
  await stockUp(v, 20, 5);
  const sh = await db!.withTenant(A.tenant.id, (c) => shifts!.openShift(c, { tenantId: A.tenant.id, actor: { type: 'user', id: userA, label: 'م' }, userId: userA, userLabel: 'منى' }, { register_id: REG, opening_float: 100 }));
  await db!.withTenant(A.tenant.id, (c) => shifts!.closeShift(c, { tenantId: A.tenant.id, actor: { type: 'user', id: userA, label: 'م' }, userId: userA, userLabel: 'منى' }, sh.id, { counted_cash: 100 }));
  const r = await apply(action('sale', { shift_id: sh.id, lines: [{ variant_id: v, qty: 1 }], payments: [{ method: 'cash', amount: 9 }] }));
  assert.equal(r.status, 'applied', 'the money was taken, so the invoice exists');
  const sale = await db!.tone<any>(A.tenant.id, `SELECT shift_id FROM sales WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, r.id]);
  assert.equal(sale!.shift_id, null, 'but a closed count is not rewritten under somebody who already signed it');
  const told = await db!.tq<any>(A.tenant.id, `SELECT kind FROM notifications WHERE tenant_id=$1 AND kind='offline_no_shift'`, [A.tenant.id]);
  assert.equal(told.length, 1, 'somebody is asked to account for the cash by hand');
});

test('the drawer can be counted and closed from a till that was on its own', { skip }, async () => {
  const sh = await db!.withTenant(A.tenant.id, (c) => shifts!.openShift(c, { tenantId: A.tenant.id, actor: { type: 'user', id: userA, label: 'م' }, userId: userA, userLabel: 'منى' }, { register_id: REG, opening_float: 200 }));
  const move = await apply(action('cash_move', { shift_id: sh.id, kind: 'out', amount: 50, reason: 'مشتريات' }));
  assert.equal(move.status, 'applied');
  const close = await apply(action('shift_close', { shift_id: sh.id, counted_cash: 150 }));
  assert.equal(close.status, 'applied');
  const after = await db!.tone<any>(A.tenant.id, `SELECT status, counted_cash, variance FROM shifts WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, sh.id]);
  assert.equal(after!.status, 'closed');
  assert.equal(inv!.num(after!.counted_cash), 150);
  assert.equal(inv!.num(after!.variance), 0, 'two hundred, less the fifty that went out, is what was in the drawer');
  const twice = await apply(action('shift_close', { shift_id: sh.id, counted_cash: 150 }));
  assert.equal(twice.status, 'applied', 'closing an already-closed drawer is not an error a cashier can act on');
});

test('the log the shop reads afterwards adds up', { skip }, async () => {
  const out = await db!.withTenant(A.tenant.id, (c) => offline!.offlineLog(c, A.tenant.id, { limit: 100, offset: 0 }));
  assert.ok(out.total >= 6);
  assert.ok(out.counts.applied >= 4);
  assert.ok(out.counts.refused >= 2);
  await assert.rejects(() => db!.pq(`UPDATE offline_actions SET status='applied' WHERE tenant_id=$1`, [A.tenant.id]), /append-only|immutable|not allowed|cannot/i);
});

/* ---------------------------------------------------------------- the two promises M10 kept */

test('a repair part is spoken for from the moment the customer agrees', { skip }, async () => {
  const repairs = require('../src/modules/services/repairs') as typeof import('../src/modules/services/repairs');
  const screen = await product('شاشة موبايل', 900);
  await stockUp(screen, 3, 600);
  const rctx = {
    tenantId: A.tenant.id, actor: { type: 'user' as const, id: userA, label: 'owner' }, userId: userA, userLabel: 'منى',
    who: { type: 'user' as const, id: userA, label: 'منى' }, settings: {}, timezone: 'Africa/Cairo',
    services: {} as any, modules: MODULES, inv: inv!.invSettings({}), can: () => true,
  } as any;
  const r = await db!.withTenant(A.tenant.id, (c) => repairs.openRepair(c, rctx, {
    branch_id: BRANCH, device: 'iPhone 12', fault: 'الشاشة مكسورة', customer_label: 'سيد', warranty_days: 0,
  }));
  await db!.withTenant(A.tenant.id, (c) => repairs.addPart(c, rctx, r.id, { variant_id: screen, qty: 1, unit_price: 900 }));
  assert.equal(await reserved(screen), 0, 'a part somebody wrote down is not yet spoken for');

  await db!.withTenant(A.tenant.id, (c) => repairs.quoteRepair(c, rctx, r.id, { diagnosis: 'تغيير الشاشة', quote_amount: 1000, labour_amount: 100 }));
  await db!.withTenant(A.tenant.id, (c) => repairs.answerQuote(c, rctx, r.id, { approved: true, by: 'سيد' }));
  assert.equal(await reserved(screen), 1, 'the moment the customer agrees, the shelf holds it');
  assert.equal(await onHand(screen), 3, 'without pretending it has left');

  await db!.withTenant(A.tenant.id, (c) => repairs.moveRepair(c, rctx, r.id, 'cancelled'));
  assert.equal(await reserved(screen), 0, 'and a ticket that dies gives the shelf back');
});

test('a part held for a bench leaves the hold when the device goes home', { skip }, async () => {
  const repairs = require('../src/modules/services/repairs') as typeof import('../src/modules/services/repairs');
  const part = await product('بطارية', 300);
  await stockUp(part, 4, 180);
  const rctx = {
    tenantId: A.tenant.id, actor: { type: 'user' as const, id: userA, label: 'owner' }, userId: userA, userLabel: 'منى',
    who: { type: 'user' as const, id: userA, label: 'منى' }, settings: {}, timezone: 'Africa/Cairo',
    services: {} as any, modules: MODULES, inv: inv!.invSettings({}), can: () => true,
  } as any;
  const r = await db!.withTenant(A.tenant.id, (c) => repairs.openRepair(c, rctx, { branch_id: BRANCH, device: 'Samsung', fault: 'بطارية', customer_label: 'هالة', warranty_days: 0 }));
  await db!.withTenant(A.tenant.id, (c) => repairs.quoteRepair(c, rctx, r.id, { diagnosis: 'تغيير بطارية', quote_amount: 400, labour_amount: 100 }));
  await db!.withTenant(A.tenant.id, (c) => repairs.answerQuote(c, rctx, r.id, { approved: true, by: 'هالة' }));
  await db!.withTenant(A.tenant.id, (c) => repairs.addPart(c, rctx, r.id, { variant_id: part, qty: 1, unit_price: 300 }));
  assert.equal(await reserved(part), 1, 'a part added after the customer agreed is held straight away');
  await db!.withTenant(A.tenant.id, (c) => repairs.moveRepair(c, rctx, r.id, 'repairing'));
  await db!.withTenant(A.tenant.id, (c) => repairs.moveRepair(c, rctx, r.id, 'ready'));
  await db!.withTenant(A.tenant.id, (c) => repairs.deliverRepair(c, rctx, r.id, { payments: [{ method: 'cash', amount: 400 }], register: { id: REG, branch_id: BRANCH, name: 'كاشير ١' } }));
  assert.equal(await reserved(part), 0, 'the hold ends when the goods really leave');
  assert.equal(await onHand(part), 3, 'and they really left');
});

test('outward links follow the address the owner configured, and fall back to the deployment’s own', { skip }, async () => {
  const supply = require('../src/modules/supply/service') as typeof import('../src/modules/supply/service');
  assert.equal(await purl!.publicUrl(), 'http://from-the-environment:3000', 'with nothing set, the environment answers');
  assert.match(supply.portalUrl('abc'), /^http:\/\/from-the-environment:3000\/po\/abc$/);
  await purl!.setPublicUrl('https://shop.example.com/', null);
  assert.equal(await purl!.publicUrl(), 'https://shop.example.com', 'a trailing slash is not part of an address');
  assert.equal(supply.portalUrl('abc'), 'https://shop.example.com/po/abc', 'and the links move with it, with no redeploy');
  await purl!.setPublicUrl('', null);
  assert.equal(await purl!.publicUrl(), 'http://from-the-environment:3000', 'clearing it goes back to the deployment’s own');
});
