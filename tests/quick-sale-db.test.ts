/**
 * «البيع السريع» (src/modules/pos/quick.ts) against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * Claims: turning it on makes one hidden service item per department, named as the owner named it; a sale of a department at the
 * amount the cashier typed goes through without the price-override right, is written under the department's name and moves no
 * stock; an amount of nothing is refused, and a typed price on an ordinary product still needs the right; renaming a department
 * renames its item, dropping one puts its item away, and turning quick sale off puts them all away; the hidden items never show up
 * in the till's search or the products page; the till's boot carries it all.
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
const quick = url ? require('../src/modules/pos/quick') as typeof import('../src/modules/pos/quick') : null;
const auth = url ? require('../src/platform/auth') as typeof import('../src/platform/auth') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const MODULES = new Set(['catalog', 'inventory', 'warehouses', 'pos', 'cash_register', 'crm']);
let app: any, T: any, tid = '', user = '', WH = '', BRANCH = '', REG = '', piece = '', tea = '';
const DEPTS = [{ code: '1', name: 'مشتريات' }, { code: '2', name: 'خضار' }];

/** A till context: a cashier WITHOUT the right to type a price over an item's own. */
const ctx = () => ({
  tenantId: tid, actor: { type: 'user' as const, id: user, label: 'cashier' }, userId: user, userLabel: 'منى',
  register: { id: REG, branch_id: BRANCH, name: 'كاشير ١' }, branchId: BRANCH, warehouseId: WH, shiftId: null,
  settings: {}, pos: pos!.posSettings({}), inv: inv!.invSettings({}), modules: MODULES, can: (p: string) => p !== 'pos.price_override', authorized: null,
} as any);
const sell = (input: any) => db!.withTenant(tid, (c) => sales!.completeSale(c, ctx(), input));
const items = () => db!.tq(tid, `SELECT sku, name, kind, status, track_inventory FROM products WHERE sku LIKE '\\_\\_quick\\_%' ORDER BY sku`);

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  const s = await plat!.createStore({ template: 'GROCERY', name: 'بقالة الحاج', slug: 'quick-a', owner: { name: 'A', username: 'owner' }, branch: { name: 'الرئيسي' } }, { type: 'platform', id: null, label: 'test' });
  tid = s.tenant.id;
  const a = await db.withTenant(tid, async (c) => ({
    user: (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id,
    wh: (await c.query(`SELECT id FROM warehouses WHERE tenant_id=$1`, [tid])).rows[0].id,
    branch: (await c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [tid])).rows[0].id,
    piece: (await c.query(`SELECT id FROM units WHERE code='piece' AND tenant_id=$1`, [tid])).rows[0].id,
  }));
  user = a.user; WH = a.wh; BRANCH = a.branch; piece = a.piece;
  REG = (await db.tq(tid, `INSERT INTO registers(tenant_id, branch_id, code, name, warehouse_id) VALUES ($1,$2,'R1','كاشير ١',$3) RETURNING id`, [tid, BRANCH, WH]))[0].id;
  const catCtx = { tenantId: tid, userId: user, modules: MODULES, canPrice: true, canCost: true, settings: {}, actor: { type: 'user' as const, id: user, label: 'owner' } };
  const pid = await db.withTenant(tid, (c) => cat!.writeProduct(c, catCtx as any, { kind: 'product', name: 'شاي', base_unit_id: piece, track_inventory: false, sold_by_weight: false, track_expiry: false, serial_kind: 'none', status: 'active', variants: [{ price: 20 }] } as any));
  tea = (await db.tq(tid, `SELECT id FROM product_variants WHERE tenant_id=$1 AND product_id=$2 AND is_default`, [tid, pid]))[0].id;
  T = await auth!.loadTenantCtx(tid);
  const Fastify = require('fastify');
  app = Fastify();
  app.addHook('preHandler', async (req: any) => {
    req.staff = { id: user, tenantId: tid, username: 'owner', name: 'A', isOwner: true, allBranches: true, branchIds: [BRANCH], roles: [], permissions: new Set(['settings.manage', 'pos.sell', 'product.view', 'product.manage']), mustChangePassword: false, preferences: {} };
    req.tenant = T;
  });
  app.setErrorHandler((e: any, _req: any, reply: any) => reply.code(e?.name === 'ZodError' ? 400 : e.status || e.statusCode || 500).send({ error: e.code || e.message, message_ar: e.messageAr }));
  await app.register(require('../src/modules/pos/admin-routes').salesAdminRoutes, { prefix: '/api/v1' });
  await app.register(require('../src/modules/pos/routes').posRoutes, { prefix: '/api/v1' });
  await app.register(require('../src/modules/catalog/product-routes').productRoutes, { prefix: '/api/v1' });
  await app.ready();
});
after(async () => { if (app) await app.close(); if (db) await db.pool.end(); });

test('turning it on makes one hidden service item per department, named as the owner named it', { skip }, async () => {
  const r = await app.inject({ method: 'PUT', url: '/api/v1/pos/quick', payload: { enabled: true, start: true, departments: DEPTS } });
  assert.equal(r.statusCode, 200, r.body);
  const v = r.json();
  assert.equal(v.enabled, true);
  assert.deepEqual(v.departments.map((d: any) => [d.code, d.name, !!d.variant_id]), [['1', 'مشتريات', true], ['2', 'خضار', true]]);
  assert.deepEqual(await items(), [
    { sku: '__quick_1', name: 'مشتريات', kind: 'service', status: 'active', track_inventory: false },
    { sku: '__quick_2', name: 'خضار', kind: 'service', status: 'active', track_inventory: false },
  ]);
  T = await auth!.loadTenantCtx(tid);
  const boot = (await app.inject({ url: '/api/v1/pos/boot' })).json();
  assert.equal(boot.quick.enabled, true);
  assert.equal(boot.quick.departments[1].name, 'خضار');
  assert.equal(boot.quick.departments[0].variant_id, v.departments[0].variant_id, 'the till gets the item behind each department');
});

test('a department sells at the amount the cashier typed, with no price right, under its name, moving no stock', { skip }, async () => {
  const v = (await db!.withTenant(tid, (c) => quick!.quickView(c, tid, { quick_sale: { enabled: true, departments: DEPTS } }))).departments;
  const sale = await sell({ lines: [{ variant_id: v[0].variant_id, qty: 1, unit_price: 300 }, { variant_id: v[1].variant_id, qty: 1, unit_price: 75 }], payments: [{ method: 'cash', amount: 375 }] });
  assert.equal(inv!.num(sale.total), 375);
  assert.equal(inv!.num(sale.change_given), 0);
  const lines = await db!.tq(tid, `SELECT name, qty, unit_price, total FROM sale_lines WHERE tenant_id=$1 AND sale_id=$2 ORDER BY sort`, [tid, sale.id]);
  assert.deepEqual(lines.map((l) => [l.name, inv!.num(l.qty), inv!.num(l.unit_price), inv!.num(l.total)]), [['مشتريات', 1, 300, 300], ['خضار', 1, 75, 75]]);
  assert.equal((await db!.tq(tid, `SELECT count(*)::int AS n FROM stock_moves WHERE tenant_id=$1`, [tid]))[0].n, 0, 'nothing left any shelf');

  await assert.rejects(sell({ lines: [{ variant_id: v[0].variant_id, qty: 1, unit_price: 0 }], payments: [{ method: 'cash', amount: 0 }] }), (e: any) => /اكتب المبلغ/.test(e.messageAr || ''), 'an amount of nothing');
  await assert.rejects(sell({ lines: [{ variant_id: tea, qty: 1, unit_price: 5 }], payments: [{ method: 'cash', amount: 5 }] }), (e: any) => e.status === 403, 'an ordinary product still needs the right');
});

test('the hidden items are in no list a cashier or the owner browses', { skip }, async () => {
  const s = (await app.inject({ url: '/api/v1/pos/search?q=' + encodeURIComponent('مشتريات') })).json();
  assert.deepEqual(s.items, [], 'the till search');
  const all = (await app.inject({ url: '/api/v1/pos/search?limit=60' })).json();
  assert.ok(all.items.some((i: any) => i.name === 'شاي') && !all.items.some((i: any) => /quick/.test(i.sku || '') || i.name === 'خضار'), 'nor the shelf');
  const p = (await app.inject({ url: '/api/v1/products?q=' + encodeURIComponent('خضار') })).json();
  assert.deepEqual(p.items, [], 'the products page');
});

test('renaming a department renames its item; dropping one puts its item away; off puts them all away', { skip }, async () => {
  let r = await app.inject({ method: 'PUT', url: '/api/v1/pos/quick', payload: { enabled: true, start: false, departments: [{ code: '1', name: 'بضاعة' }] } });
  assert.equal(r.statusCode, 200, r.body);
  assert.deepEqual((await items()).map((i) => [i.sku, i.name, i.status]), [['__quick_1', 'بضاعة', 'active'], ['__quick_2', 'خضار', 'archived']]);
  r = await app.inject({ method: 'PUT', url: '/api/v1/pos/quick', payload: { enabled: true, start: true, departments: [{ code: '1', name: 'بضاعة' }, { code: '1', name: 'تاني' }] } });
  assert.equal(r.statusCode, 400, 'one name per number');
  r = await app.inject({ method: 'PUT', url: '/api/v1/pos/quick', payload: { enabled: false, start: true, departments: [{ code: '1', name: 'بضاعة' }] } });
  assert.equal(r.statusCode, 200);
  assert.equal(r.json().enabled, false);
  assert.ok((await items()).every((i) => i.status === 'archived'), 'off: nothing can be sold at a typed price any more');
  const v = (await db!.withTenant(tid, (c) => quick!.quickView(c, tid, { quick_sale: { enabled: true, departments: DEPTS } }))).departments;
  await assert.rejects(sell({ lines: [{ variant_id: v[0].variant_id, qty: 1, unit_price: 300 }], payments: [{ method: 'cash', amount: 300 }] }), 'an archived department does not sell');
});
