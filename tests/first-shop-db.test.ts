/**
 * A new shop's first minutes, against a real PostgreSQL (TEST_DATABASE_URL, wiped here). Found on a real Windows PC with 0.41.0:
 * a new shop could not sell until it added a till, every new item had a stock of nought, and the day's profit ignored what an item
 * whose stock is not counted had cost.
 *
 * Claims: a new shop comes with its till; a shop opened before that, with no till at all, gets one on the Windows program's start,
 * and a shop that has a till (even a stopped one) is left alone; a new item can come with the quantity on the shelf, posted as its
 * opening stock, so it sells straight away; that quantity waits for a manager above the shop's approval line, and is refused (with
 * nothing saved) for an item with variants or expiry dates, or for someone who may not enter stock; what an item whose stock is not
 * counted cost is counted against the sale's profit, and comes off again when it is returned.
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
const pos = url ? require('../src/modules/pos/service') as typeof import('../src/modules/pos/service') : null;
const sales = url ? require('../src/modules/pos/sales') as typeof import('../src/modules/pos/sales') : null;
const auth = url ? require('../src/platform/auth') as typeof import('../src/platform/auth') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const MODULES = new Set(['catalog', 'inventory', 'warehouses', 'pos', 'cash_register', 'crm']);
let app: any, T: any, tid = '', other = '', user = '', WH = '', BRANCH = '', REG = '', piece = '';
const perms = new Set<string>(['product.view', 'product.manage', 'product.cost', 'inventory.view', 'inventory.adjust']);
const actor = { type: 'platform' as const, id: null, label: 'test' };

const ctx = () => ({
  tenantId: tid, actor: { type: 'user' as const, id: user, label: 'owner' }, userId: user, userLabel: 'المالك',
  register: { id: REG, branch_id: BRANCH, name: 'كاشير 1' }, branchId: BRANCH, warehouseId: WH, shiftId: null,
  settings: {}, pos: pos!.posSettings({}), inv: inv!.invSettings({}), modules: MODULES, can: () => true, authorized: null,
} as any);
const newItem = (o: any = {}) => ({ kind: 'product', name: 'سكر', base_unit_id: piece, track_inventory: true, sold_by_weight: false, track_expiry: false, serial_kind: 'none', status: 'active', variants: [{ price: 30, cost: 22 }], ...o });
const onHand = async (variant: string) => Number((await db!.tq(tid, `SELECT coalesce(sum(on_hand), 0) AS n FROM stock_levels WHERE tenant_id=$1 AND variant_id=$2`, [tid, variant]))[0].n);
const productCount = async () => Number((await db!.tq(tid, `SELECT count(*)::int AS n FROM products WHERE tenant_id=$1`, [tid]))[0].n);

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  tid = (await plat!.createStore({ template: 'GROCERY', name: 'بقالة أول يوم', slug: 'first-a', owner: { name: 'المالك', username: 'owner' } as any, branch: { name: 'الرئيسي' } }, actor)).tenant.id;
  other = (await plat!.createStore({ template: 'GROCERY', name: 'بقالة تانية', slug: 'first-b', owner: { name: 'المالك', username: 'owner' } as any, branch: { name: 'الرئيسي' } }, actor)).tenant.id;
  const a = await db.withTenant(tid, async (c) => ({
    user: (await c.query(`SELECT id FROM users WHERE tenant_id=$1 AND is_owner LIMIT 1`, [tid])).rows[0].id,
    wh: (await c.query(`SELECT id FROM warehouses WHERE tenant_id=$1`, [tid])).rows[0].id,
    branch: (await c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [tid])).rows[0].id,
    piece: (await c.query(`SELECT id FROM units WHERE code='piece' AND tenant_id=$1`, [tid])).rows[0].id,
  }));
  user = a.user; WH = a.wh; BRANCH = a.branch; piece = a.piece;
  T = await auth!.loadTenantCtx(tid);
  const Fastify = require('fastify');
  app = Fastify();
  app.addHook('preHandler', async (req: any) => {
    req.staff = { id: user, tenantId: tid, username: 'owner', name: 'المالك', isOwner: false, allBranches: true, branchIds: [BRANCH], roles: [], permissions: perms, mustChangePassword: false, preferences: {} };
    req.tenant = T;
  });
  app.setErrorHandler((e: any, _req: any, reply: any) => reply.code(e?.name === 'ZodError' ? 400 : e.status || e.statusCode || 500).send({ error: e.code || e.message, message_ar: e.messageAr }));
  await app.register(require('../src/modules/catalog/product-routes').productRoutes, { prefix: '/api/v1' });
  await app.ready();
});
after(async () => { if (app) await app.close(); if (db) await db.pool.end(); });

test('a new shop comes with its till, at its main branch', { skip }, async () => {
  const tills = await db!.tq(tid, `SELECT r.code, r.name, r.status, b.is_main FROM registers r JOIN branches b ON b.id=r.branch_id WHERE r.tenant_id=$1`, [tid]);
  assert.deepEqual(tills, [{ code: 'POS-1', name: 'كاشير 1', status: 'active', is_main: true }]);
  REG = (await db!.tq(tid, `SELECT id FROM registers WHERE tenant_id=$1`, [tid]))[0].id;
  assert.equal(await db!.withTenant(tid, (c) => pos!.registerWarehouse(c, tid, { id: REG, branch_id: BRANCH, warehouse_id: null })), WH, 'it sells from the main branch\'s warehouse');
});

test('an older shop with no till gets one when the Windows program starts; a shop with a till, even a stopped one, is left alone', { skip }, async () => {
  await db!.asPlatform((c) => c.query(`DELETE FROM registers WHERE tenant_id=$1`, [other]));
  await db!.tq(tid, `UPDATE registers SET status='inactive' WHERE tenant_id=$1`, [tid]);
  assert.equal(await plat!.ensureFirstTill(), 1, 'only the shop with no till at all');
  assert.deepEqual(await db!.tq(other, `SELECT code, name FROM registers WHERE tenant_id=$1`, [other]), [{ code: 'POS-1', name: 'كاشير 1' }]);
  assert.deepEqual(await db!.tq(tid, `SELECT code, status FROM registers WHERE tenant_id=$1`, [tid]), [{ code: 'POS-1', status: 'inactive' }], 'the stopped till is not brought back, and no second one is made');
  assert.equal(await plat!.ensureFirstTill(), 0, 'nothing the second time');
  await db!.tq(tid, `UPDATE registers SET status='active' WHERE tenant_id=$1`, [tid]);
});

test('a new item with the quantity on the shelf is in stock straight away, and sells', { skip }, async () => {
  const r = await app.inject({ method: 'POST', url: '/api/v1/products', payload: { ...newItem(), opening_qty: 10 } });
  assert.equal(r.statusCode, 201, r.body);
  const p = r.json();
  assert.equal(p.opening, 'posted');
  const variant = p.variants[0].id;
  assert.equal(await onHand(variant), 10);
  const [adj] = await db!.tq(tid, `SELECT kind, status, warehouse_id, total_qty FROM stock_adjustments WHERE tenant_id=$1`, [tid]);
  assert.deepEqual({ ...adj, total_qty: Number(adj.total_qty) }, { kind: 'opening', status: 'posted', warehouse_id: WH, total_qty: 10 });
  const [cost] = await db!.tq(tid, `SELECT avg_cost FROM stock_levels WHERE tenant_id=$1 AND variant_id=$2`, [tid, variant]);
  assert.equal(Number(cost.avg_cost), 22, 'valued at the item\'s own cost');
  const sale = await db!.withTenant(tid, (c) => sales!.completeSale(c, ctx(), { lines: [{ variant_id: variant, qty: 3 }], payments: [{ method: 'cash', amount: 90 }] } as any));
  assert.equal(sale.status, 'completed');
  assert.equal(await onHand(variant), 7);
});

test('without a quantity the item is saved as before, with no stock entry', { skip }, async () => {
  const before = Number((await db!.tq(tid, `SELECT count(*)::int AS n FROM stock_adjustments WHERE tenant_id=$1`, [tid]))[0].n);
  const r = await app.inject({ method: 'POST', url: '/api/v1/products', payload: newItem({ name: 'رز' }) });
  assert.equal(r.statusCode, 201, r.body);
  assert.equal(r.json().opening, undefined);
  assert.equal(Number((await db!.tq(tid, `SELECT count(*)::int AS n FROM stock_adjustments WHERE tenant_id=$1`, [tid]))[0].n), before);
});

test('above the shop\'s approval line, the quantity waits for a manager', { skip }, async () => {
  await db!.tq(tid, `UPDATE tenants SET settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{inventory}', '{"approval_value": 100}'::jsonb) WHERE id=$1`, [tid]);
  T = await auth!.loadTenantCtx(tid);
  try {
    const r = await app.inject({ method: 'POST', url: '/api/v1/products', payload: { ...newItem({ name: 'زيت' }), opening_qty: 50 } });
    assert.equal(r.statusCode, 201, r.body);
    assert.equal(r.json().opening, 'pending');
    assert.equal(await onHand(r.json().variants[0].id), 0, 'nothing in stock until it is approved');
    const [adj] = await db!.tq(tid, `SELECT status, approval_required FROM stock_adjustments WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 1`, [tid]);
    assert.deepEqual(adj, { status: 'pending', approval_required: true });
  } finally {
    await db!.tq(tid, `UPDATE tenants SET settings = settings - 'inventory' WHERE id=$1`, [tid]);
    T = await auth!.loadTenantCtx(tid);
  }
});

test('a quantity is refused for an item with variants or expiry dates, and for someone who may not enter stock; nothing is saved', { skip }, async () => {
  // variants and expiry dates switched on, so the item itself is allowed and only its quantity is in question
  await db!.tq(tid, `INSERT INTO tenant_modules(tenant_id, module, enabled) VALUES ($1,'variants',true),($1,'batches_expiry',true) ON CONFLICT (tenant_id, module) DO UPDATE SET enabled=true`, [tid]);
  T = await auth!.loadTenantCtx(tid);
  const was = await productCount();
  const variants = await app.inject({ method: 'POST', url: '/api/v1/products', payload: { ...newItem({ name: 'تيشيرت', variant_options: [{ name: 'المقاس', values: ['S', 'M'] }], variants: [{ name: 'S', options: { 'المقاس': 'S' }, price: 100 }, { name: 'M', options: { 'المقاس': 'M' }, price: 100 }] }), opening_qty: 5 } });
  assert.equal(variants.statusCode, 400, variants.body);
  const expiry = await app.inject({ method: 'POST', url: '/api/v1/products', payload: { ...newItem({ name: 'لبن', track_expiry: true }), opening_qty: 5 } });
  assert.equal(expiry.statusCode, 400, expiry.body);
  perms.delete('inventory.adjust');
  try {
    const denied = await app.inject({ method: 'POST', url: '/api/v1/products', payload: { ...newItem({ name: 'عيش' }), opening_qty: 5 } });
    assert.equal(denied.statusCode, 403, denied.body);
  } finally { perms.add('inventory.adjust'); }
  assert.equal(await productCount(), was, 'the item is not saved without its quantity');
});

test('what an item whose stock is not counted cost is counted against the profit, and comes off again when it is returned', { skip }, async () => {
  const catCtx = { tenantId: tid, userId: user, modules: MODULES, canPrice: true, canCost: true, settings: {}, actor: { type: 'user' as const, id: user, label: 'owner' } };
  const pid = await db!.withTenant(tid, (c) => cat!.writeProduct(c, catCtx as any, { kind: 'product', name: 'شاي', base_unit_id: piece, track_inventory: false, sold_by_weight: false, track_expiry: false, serial_kind: 'none', status: 'active', variants: [{ price: 25, cost: 15 }] } as any));
  const tea = (await db!.tq(tid, `SELECT id FROM product_variants WHERE tenant_id=$1 AND product_id=$2 AND is_default`, [tid, pid]))[0].id;
  const sale = await db!.withTenant(tid, (c) => sales!.completeSale(c, ctx(), { lines: [{ variant_id: tea, qty: 2 }], payments: [{ method: 'cash', amount: 50 }] } as any));
  const [s] = await db!.tq(tid, `SELECT total, tax_total, cost_total FROM sales WHERE tenant_id=$1 AND id=$2`, [tid, sale.id]);
  assert.equal(Number(s.cost_total), 30, 'two teas at 15');
  assert.equal(Number(s.total) - Number(s.tax_total) - Number(s.cost_total), 20, 'the profit is 50 less tax less 30');
  const [line] = await db!.tq(tid, `SELECT id, unit_cost FROM sale_lines WHERE tenant_id=$1 AND sale_id=$2`, [tid, sale.id]);
  assert.equal(Number(line.unit_cost), 15);
  const ret = await db!.withTenant(tid, (c) => sales!.returnSale(c, ctx(), { original_sale_id: sale.id, lines: [{ line_id: line.id, qty: 1 }], refunds: [{ method: 'cash', amount: 25 }] } as any));
  const [r] = await db!.tq(tid, `SELECT cost_total FROM sales WHERE tenant_id=$1 AND id=$2`, [tid, ret.id]);
  assert.equal(Number(r.cost_total), 15, 'the returned tea takes its cost back with it');
});
