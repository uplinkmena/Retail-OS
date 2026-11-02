/**
 * The scale half of the barcode wizard (GET /catalog/scale-check, PUT /products/:id/scale-plu), against a real PostgreSQL
 * (TEST_DATABASE_URL, wiped here).
 *
 * Claims: a code that is not a whole EAN-13 is said not to be a label; a label is read with the store's layout even before the
 * scale is switched on, and the product its PLU belongs to is named; from the weight printed on it the layout is worked out, with
 * the product for each reading; a product sold by the kilo is tied to the PLU (and then sold by weight), a product sold by the piece
 * is refused in the owner's words, and a PLU already on another product is refused with that product's name.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const plat = url ? require('../src/modules/platform/service') as typeof import('../src/modules/platform/service') : null;
const cat = url ? require('../src/modules/catalog/service') as typeof import('../src/modules/catalog/service') : null;
const auth = url ? require('../src/platform/auth') as typeof import('../src/platform/auth') : null;
const routes = url ? require('../src/modules/catalog/product-routes') as typeof import('../src/modules/catalog/product-routes') : null;
const { encodeScale } = require('../src/modules/catalog/codes') as typeof import('../src/modules/catalog/codes');
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

let app: any; let T: any; let tomato = '', cheese = '', bread = '';
before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  const s = await plat!.createStore({ template: 'GROCERY', name: 'خضار الحاج', slug: 'scale-a', owner: { name: 'A', username: 'owner' }, branch: { name: 'm' } }, { type: 'platform', id: null, label: 'test' });
  const tid = s.tenant.id;
  const u = await db.withTenant(tid, async (c) => ({ user: (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id, kg: (await c.query(`SELECT id FROM units WHERE code='kg'`)).rows[0].id, piece: (await c.query(`SELECT id FROM units WHERE code='piece'`)).rows[0].id }));
  const ctx = { tenantId: tid, userId: u.user, modules: new Set(['catalog', 'weights', 'inventory']), canPrice: true, canCost: true, settings: {}, actor: { type: 'user' as const, id: u.user, label: 'owner' } };
  const mk = (name: string, unit: string, price: number) => db!.withTenant(tid, (c) => cat!.writeProduct(c, ctx as any, { kind: 'product', name, base_unit_id: unit, track_inventory: true, sold_by_weight: false, track_expiry: false, serial_kind: 'none', status: 'active', variants: [{ price }] } as any));
  tomato = await mk('طماطم', u.kg, 15); cheese = await mk('جبنة رومي', u.kg, 280); bread = await mk('عيش فينو', u.piece, 2);
  T = await auth!.loadTenantCtx(tid);
  const Fastify = require('fastify');
  app = Fastify();
  app.addHook('preHandler', async (req: any) => { req.staff = { id: u.user, tenantId: tid, username: 'owner', name: 'A', isOwner: true, allBranches: true, branchIds: [], roles: [], permissions: new Set(['product.view', 'product.manage']), mustChangePassword: false, preferences: {} }; req.tenant = T; });
  app.setErrorHandler((e: any, _req: any, reply: any) => reply.code(e?.name === 'ZodError' ? 400 : e.status || e.statusCode || 500).send({ error: e.code || e.message, message_ar: e.messageAr }));
  await app.register(routes!.productRoutes, { prefix: '/api/v1' });
  await app.ready();
});
after(async () => { if (app) await app.close(); if (db) await db.pool.end(); });

const label = encodeScale('21', '123', 0.75, { plu_length: 5, value_length: 5, mode: 'weight' });
const check = async (q: string) => (await app.inject({ url: `/api/v1/catalog/scale-check?${q}` })).json();

test('a code that is not a whole EAN-13 is not a label', { skip }, async () => {
  const r = await check('code=12345');
  assert.equal(r.label, false);
  assert.equal(r.weights, true);
});

test('a label is read with the store’s layout, and from the weight on it the layout is worked out', { skip }, async () => {
  const r = await check(`code=${label}`);
  assert.equal(r.label, true);
  assert.equal(r.config.enabled, false, 'the scale is not switched on yet');
  assert.deepEqual({ plu: r.current.plu, value: r.current.value, product: r.current.product }, { plu: '00123', value: 0.75, product: null }, 'read, but no product has that PLU');
  const g = await check(`code=${label}&weight=0.75`);
  assert.ok(g.candidates.length >= 1);
  assert.deepEqual({ prefixes: g.candidates[0].prefixes, plu: g.candidates[0].plu, mode: g.candidates[0].mode }, { prefixes: ['21'], plu: '00123', mode: 'weight' });
});

test('a product sold by the kilo is tied to the PLU; by the piece, or a PLU already used, is refused in words', { skip }, async () => {
  const ok = await app.inject({ method: 'PUT', url: `/api/v1/products/${tomato}/scale-plu`, payload: { plu: '00123' } });
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.json().scale_plu, '123', 'kept without the leading zeros the scale pads it with');
  const p = await db!.tq(T.id, `SELECT sold_by_weight, scale_plu FROM products WHERE id=$1`, [tomato]);
  assert.deepEqual(p[0], { sold_by_weight: true, scale_plu: '123' });
  const r = await check(`code=${label}`);
  assert.equal(r.current.product.name, 'طماطم', 'the label now names its product');

  const piece = await app.inject({ method: 'PUT', url: `/api/v1/products/${bread}/scale-plu`, payload: { plu: '777' } });
  assert.equal(piece.statusCode, 400);
  assert.match(piece.json().message_ar, /بالقطعة/);
  const taken = await app.inject({ method: 'PUT', url: `/api/v1/products/${cheese}/scale-plu`, payload: { plu: '0123' } });
  assert.equal(taken.statusCode, 409);
  assert.match(taken.json().message_ar, /طماطم/);
  const audit = await db!.tq(T.id, `SELECT action FROM audit_log WHERE action='product.scale_plu'`);
  assert.equal(audit.length, 1, 'the one change is on the log');
});
