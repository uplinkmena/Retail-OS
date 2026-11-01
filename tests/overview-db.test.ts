/**
 * The owner's first screen against a real PostgreSQL (TEST_DATABASE_URL = retail_os_test, wiped here): the day, the last
 * full week against the one before it, the best sellers, and the list of what needs the owner — each from the rows that
 * exist, in the shop's own day, and only for what the person may see.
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

const TZ = 'Africa/Cairo';
const platformActor = { type: 'platform' as const, id: null, label: 'test' };
const MODULES = new Set(['catalog', 'inventory', 'warehouses', 'batches_expiry', 'pos', 'cash_register', 'crm', 'credit_accounts', 'online_store', 'analytics']);
let A: any, B: any, userA: string, WH: string, REG: string, BRANCH: string, piece: string, SHIFT: string, P1: string, P2: string;
const ALL = ['report.view', 'pos.sell', 'product.cost', 'inventory.view', 'customer.view', 'order.view', 'cash.view_all', 'audit.view'];

const catCtx = (tenantId: string) => ({ tenantId, userId: userA, modules: MODULES, canPrice: true, canCost: true, settings: {}, actor: { type: 'user' as const, id: userA, label: 'owner' } });
const invCtx = (tenantId: string) => ({ tenantId, actor: { type: 'user' as const, id: null, label: 'tester' }, settings: inv!.invSettings({}) });
const till = (tenantId: string) => ({ tenantId, actor: { type: 'user' as const, id: userA, label: 'cashier' }, userId: userA, userLabel: 'منى', register: { id: REG, branch_id: BRANCH, name: 'كاشير ١' }, branchId: BRANCH, warehouseId: WH,
  shiftId: SHIFT, settings: {}, pos: pos!.posSettings({}), inv: inv!.invSettings({}), modules: MODULES, can: () => true, authorized: null } as any);
async function product(tenantId: string, name: string, price: number): Promise<string> {
  return db!.withTenant(tenantId, async (c) => {
    const id = await cat!.writeProduct(c, catCtx(tenantId) as any, { kind: 'product', name, base_unit_id: piece, track_inventory: true, sold_by_weight: false, track_expiry: false, serial_kind: 'none', status: 'active', variants: [{ price, cost: price * 0.6 }] } as any);
    return (await db!.row<any>(c, `SELECT id FROM product_variants WHERE tenant_id=$1 AND product_id=$2 AND is_default`, [tenantId, id]))!.id as string;
  });
}
const stockUp = (tenantId: string, variantId: string, qty: number) => db!.withTenant(tenantId, async (c) => {
  const d = await docs!.createAdjustment(c, invCtx(tenantId), { warehouse_id: WH, kind: 'receive', lines: [{ variant_id: variantId, qty, unit_cost: 6 }], created_by: userA }, { modules: MODULES });
  return docs!.postAdjustment(c, invCtx(tenantId), d.id, { modules: MODULES, userId: userA });
});
const sell = (tenantId: string, variantId: string, qty: number) => db!.withTenant(tenantId, (c) => sales!.completeSale(c, till(tenantId), { lines: [{ variant_id: variantId, qty }], payments: [{ method: 'cash', amount: 1000 }] } as any));

/** The route as the app serves it, for a store and a person with exactly these permissions. */
async function overview(store: any, perms: string[], modules = MODULES) {
  const Fastify = require('fastify'); const app = Fastify();
  app.decorateRequest('tenant', null); app.decorateRequest('staff', null);
  app.addHook('preHandler', async (req: any) => {
    req.tenant = { id: store.tenant.id, timezone: TZ, settings: {}, modules, country: 'EG', slug: store.tenant.slug, template: 'ENTERPRISE_RETAIL', code: store.tenant.code, name: store.tenant.name };
    req.staff = { id: userA, name: 'owner', permissions: new Set(perms), allBranches: true, branchIds: [], mustChangePassword: false };
  });
  await app.register(require('../src/modules/overview/routes').overviewRoutes, { prefix: '/api/v1' });
  const r = await app.inject({ url: '/api/v1/overview' }); const body = r.json(); await app.close();
  assert.equal(r.statusCode, 200, r.body);
  return body;
}
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  A = await plat!.createStore({ template: 'ENTERPRISE_RETAIL', name: 'ماركت أ', slug: 'ov-a', owner: { name: 'A', username: 'owner' }, branch: { name: 'الفرع الرئيسي' } }, platformActor);
  B = await plat!.createStore({ template: 'GROCERY', name: 'ماركت ب', slug: 'ov-b', owner: { name: 'B', username: 'owner' }, branch: { name: 'الفرع الرئيسي' } }, platformActor);
  const a = await db.withTenant(A.tenant.id, async (c) => ({
    user: (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id,
    wh: (await c.query(`SELECT id FROM warehouses WHERE tenant_id=$1`, [A.tenant.id])).rows[0].id,
    branch: (await c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [A.tenant.id])).rows[0].id,
    piece: (await c.query(`SELECT id FROM units WHERE code='piece' AND tenant_id=$1`, [A.tenant.id])).rows[0].id,
  }));
  userA = a.user; WH = a.wh; BRANCH = a.branch; piece = a.piece;
  REG = (await db.withTenant(A.tenant.id, (c) => c.query(`INSERT INTO registers(tenant_id, branch_id, code, name) VALUES ($1,$2,'K1','كاشير ١') RETURNING id`, [A.tenant.id, BRANCH]))).rows[0].id;
  SHIFT = (await db.withTenant(A.tenant.id, (c) => shifts!.openShift(c, { tenantId: A.tenant.id, actor: { type: 'user', id: userA, label: 'owner' }, userId: userA, userLabel: 'owner' } as any, { register_id: REG, opening_float: 100 } as any))).id;
  P1 = await product(A.tenant.id, 'زيت عباد الشمس', 100); P2 = await product(A.tenant.id, 'شاي ناعم', 50);
  await stockUp(A.tenant.id, P1, 500); await stockUp(A.tenant.id, P2, 4);
});
after(async () => { if (db) await db.pool.end(); });

test('a store with no sales yet still answers: fourteen days of zeros, today last, nothing to compare, nothing that needs anyone', { skip: skip || false }, async () => {
  const o = await overview(B, ALL, new Set(['pos', 'cash_register', 'inventory', 'crm', 'online_store']));
  assert.equal(o.trend.days.length, 14);
  assert.equal(o.trend.days[13].day, today(), 'the last bar is today, in the shop\'s own day');
  assert.ok(o.trend.days.every((d: any) => d.revenue === 0 && d.invoices === 0));
  assert.deepEqual(o.trend.last7, { revenue: 0, invoices: 0 }); assert.deepEqual(o.trend.prev7, { revenue: 0, invoices: 0 });
  assert.deepEqual(o.trend.top, []);
  assert.deepEqual(o.attention, [], 'nothing open, nothing low, nobody owes');
});

test('today, the last full week and the week before are counted on their own days, and today is never part of the week', { skip: skip || false }, async () => {
  const s1 = await sell(A.tenant.id, P1, 2); const s2 = await sell(A.tenant.id, P1, 1); const s3 = await sell(A.tenant.id, P2, 1); const s4 = await sell(A.tenant.id, P1, 3);
  // three days ago, and nine days ago (the week before the last full week)
  await db!.withTenant(A.tenant.id, async (c) => {
    await c.query(`UPDATE sales SET completed_at = completed_at - interval '3 days' WHERE id=$1`, [s2.id]);
    await c.query(`UPDATE sales SET completed_at = completed_at - interval '9 days' WHERE id=$1`, [s4.id]);
  });
  const o = await overview(A, ALL);
  const T = Number(s1.total) + Number(s3.total);
  assert.equal(Number(o.today.sales), T, 'today = the two sales rung today');
  assert.equal(o.today.invoices, 2);
  assert.equal(o.trend.days[13].revenue, T);
  assert.equal(o.trend.days[10].revenue, Number(s2.total), 'three days ago is the bar three places before today');
  assert.equal(o.trend.last7.invoices, 1, 'the full week holds only the sale from three days ago');
  assert.equal(o.trend.last7.revenue, Number(s2.total));
  assert.equal(o.trend.prev7.invoices, 1, 'the week before holds the sale from nine days ago');
  assert.equal(o.trend.prev7.revenue, Number(s4.total));
  assert.equal(o.trend.yesterday.invoices, 0, 'yesterday is there to be compared with, even when empty');
  assert.ok(o.today.profit !== undefined, 'profit for whoever may see cost');
});

test('the best sellers are ranked by money over the week, and the items below their reorder point are named', { skip: skip || false }, async () => {
  const o = await overview(A, ALL);
  assert.deepEqual(o.trend.top.map((x: any) => x.name), ['زيت عباد الشمس', 'شاي ناعم'], 'oil sold 3 pieces for 300, tea 1 for 50');
  assert.equal(o.trend.top[0].qty, 3); assert.equal(o.trend.top[0].revenue, 300);
  await db!.withTenant(A.tenant.id, (c) => c.query(`UPDATE stock_levels SET reorder_point=10 WHERE tenant_id=$1 AND variant_id=$2`, [A.tenant.id, P2]));
  const low = (await overview(A, ALL)).attention.find((a: any) => a.key === 'low_stock');
  assert.equal(low.n, 1); assert.deepEqual(low.names, ['شاي ناعم']);
  assert.equal(low.to, '/stock?state=low', 'the door opens the list already filtered');
});

test('the needs-attention list: an open shift and a customer who owes — each only when the person may open it', { skip: skip || false }, async () => {
  await db!.withTenant(A.tenant.id, async (c) => {
    await c.query(`INSERT INTO customers (tenant_id, code, name, phone, balance) VALUES ($1,'C-1','أحمد سمير','+201011112222',450)`, [A.tenant.id]);
  });
  const o = await overview(A, ALL);
  const by = (k: string) => o.attention.find((a: any) => a.key === k);
  assert.equal(by('shifts').n, 1); assert.equal(by('shifts').to, '/shifts');
  assert.equal(by('receivables').n, 1); assert.equal(by('receivables').total, 450);
  assert.equal(by('receivables').to, '/customers?state=debtors');
  // the same store seen by a cashier: no figures that are not theirs, no list of what the owner must chase
  const c = await overview(A, ['pos.sell']);
  assert.equal(c.today !== null, true, 'a cashier sees the day');
  assert.equal(c.today.profit, undefined, 'but not the profit');
  assert.deepEqual(c.trend.top, [], 'nor the best sellers (that needs the reports permission)');
  assert.deepEqual(c.attention, [], 'nothing to chase without the permissions behind it');
  // a store without a till has no sales figures at all
  const noPos = await overview(A, ALL, new Set(['catalog', 'inventory', 'crm']));
  assert.equal(noPos.today, null); assert.equal(noPos.trend, null);
});

test('the other store sees none of it', { skip: skip || false }, async () => {
  const o = await overview(B, ALL, new Set(['pos', 'cash_register', 'inventory', 'crm']));
  assert.equal(o.today.invoices, 0); assert.equal(o.trend.last7.invoices, 0); assert.deepEqual(o.trend.top, []); assert.deepEqual(o.attention, []);
});
