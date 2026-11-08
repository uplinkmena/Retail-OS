/**
 * The shop never stops selling (Ibrahim, 2026-11-08: «مش عايز الداتا بيز تفصل تاني… العميل مينفعش يقف في وقت الشغل»), against a
 * real PostgreSQL (TEST_DATABASE_URL, wiped here), as the Windows program.
 *
 * Claims: on the Windows program every till may keep sales on the PC while the system is away, whatever its own switch or the
 * store's modules say; a basket sent twice with the same name is one sale; a basket that was saved online just as the line dropped,
 * and then sent again from the PC, is recognised as that sale and not made twice; the database being away is told apart from a
 * refusal (so only the first is kept on the PC); and the server's watch starts a stopped database again, once its grace is over,
 * and again later while it stays away, and notes when it is back.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.REDIS_URL = process.env.REDIS_URL || 'memory';
process.env.EDITION = 'desktop';
const dbm = require('../src/platform/db') as typeof import('../src/platform/db');
const st = require('../src/platform/startup') as typeof import('../src/platform/startup');
const db = url ? dbm : null;
const plat = url ? require('../src/modules/platform/service') as typeof import('../src/modules/platform/service') : null;
const cat = url ? require('../src/modules/catalog/service') as typeof import('../src/modules/catalog/service') : null;
const auth = url ? require('../src/platform/auth') as typeof import('../src/platform/auth') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let app: any, T: any, tid = '', user = '', BRANCH = '', REG = '', piece = '', tea = '', SHIFT = '';
const MODULES = new Set(['catalog', 'inventory', 'pos', 'cash_register']);

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  // a kind of shop whose modules do not include «الكاشير بدون إنترنت»
  tid = (await plat!.createStore({ template: 'GROCERY', name: 'بقالة الزحمة', slug: 'busy-a', owner: { name: 'المالك', username: 'owner' } as any, branch: { name: 'الرئيسي' } }, { type: 'platform', id: null, label: 'test' })).tenant.id;
  const a = await db.withTenant(tid, async (c) => ({
    user: (await c.query(`SELECT id FROM users WHERE tenant_id=$1 AND is_owner LIMIT 1`, [tid])).rows[0].id,
    branch: (await c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [tid])).rows[0].id,
    reg: (await c.query(`SELECT id FROM registers WHERE tenant_id=$1`, [tid])).rows[0].id,
    piece: (await c.query(`SELECT id FROM units WHERE code='piece' AND tenant_id=$1`, [tid])).rows[0].id,
  }));
  user = a.user; BRANCH = a.branch; REG = a.reg; piece = a.piece;
  await db.tq(tid, `UPDATE tenant_modules SET enabled=false WHERE tenant_id=$1 AND module='offline_pos'`, [tid]);
  await db.tq(tid, `UPDATE registers SET offline_enabled=false WHERE tenant_id=$1`, [tid]);
  const catCtx = { tenantId: tid, userId: user, modules: MODULES, canPrice: true, canCost: true, settings: {}, actor: { type: 'user' as const, id: user, label: 'owner' } };
  const pid = await db.withTenant(tid, (c) => cat!.writeProduct(c, catCtx as any, { kind: 'product', name: 'شاي', base_unit_id: piece, track_inventory: false, sold_by_weight: false, track_expiry: false, serial_kind: 'none', status: 'active', variants: [{ price: 20 }] } as any));
  tea = (await db.tq(tid, `SELECT id FROM product_variants WHERE tenant_id=$1 AND product_id=$2 AND is_default`, [tid, pid]))[0].id;
  T = await auth!.loadTenantCtx(tid);
  const Fastify = require('fastify');
  app = Fastify();
  app.addHook('preHandler', async (req: any) => {
    req.staff = { id: user, tenantId: tid, username: 'owner', name: 'المالك', isOwner: true, allBranches: true, branchIds: [BRANCH], roles: [], permissions: new Set(['pos.sell', 'pos.reprint', 'report.view', 'cash.shift', 'product.view']), mustChangePassword: false, preferences: {} };
    req.tenant = T;
  });
  app.setErrorHandler((e: any, _req: any, reply: any) => reply.code(e?.name === 'ZodError' ? 400 : e.status || e.statusCode || 500).send({ error: e.code || e.message, message_ar: e.messageAr }));
  await app.register(require('../src/modules/pos/routes').posRoutes, { prefix: '/api/v1' });
  await app.ready();
  const open = await app.inject({ method: 'POST', url: '/api/v1/pos/shifts', payload: { register_id: REG, opening_float: 0 } });
  assert.equal(open.statusCode < 300, true, open.body);
  SHIFT = open.json().id;
});
after(async () => { if (app) await app.close(); if (db) await db.pool.end(); });

const basket = (client_id?: string) => ({ register_id: REG, lines: [{ variant_id: tea, qty: 1 }], payments: [{ method: 'cash', amount: 20 }], ...(client_id ? { client_id } : {}) });
const salesNamed = async (name: string) => Number((await db!.tq(tid, `SELECT count(*)::int AS n FROM sales WHERE tenant_id=$1 AND client_id=$2`, [tid, name]))[0].n);

test('on the Windows program every till may keep sales on the PC, whatever its switch and the shop\'s modules say', { skip }, async () => {
  const boot = (await app.inject({ url: '/api/v1/pos/boot' })).json();
  assert.equal(boot.registers.find((r: any) => r.id === REG).offline_enabled, true);
  const snap = await app.inject({ url: `/api/v1/pos/snapshot?register_id=${REG}` });
  assert.equal(snap.statusCode, 200, snap.body);
  assert.ok(snap.json().items.some((i: any) => i.variant_id === tea), 'the copy of the catalogue comes down');
});

test('a basket sent twice with the same name is one sale', { skip }, async () => {
  const first = await app.inject({ method: 'POST', url: '/api/v1/pos/sales', payload: basket('basket-0001-twice') });
  assert.equal(first.statusCode, 201, first.body);
  const again = await app.inject({ method: 'POST', url: '/api/v1/pos/sales', payload: basket('basket-0001-twice') });
  assert.ok(again.statusCode < 300, again.body);
  assert.equal(again.json().id, first.json().id, 'the same sale comes back');
  assert.equal(await salesNamed('basket-0001-twice'), 1);
});

test('a basket saved online just as the line dropped, then sent again from the PC, is that sale and not a second one', { skip }, async () => {
  const online = await app.inject({ method: 'POST', url: '/api/v1/pos/sales', payload: basket('basket-0002-kept') });
  assert.equal(online.statusCode, 201, online.body);
  const { client_id: _c, ...data } = basket() as any;
  const r = await app.inject({ method: 'POST', url: '/api/v1/pos/sync', payload: { register_id: REG, actions: [{ client_id: 'basket-0002-kept', kind: 'sale', at: new Date().toISOString(), data: { ...data, shift_id: SHIFT } }] } });
  assert.equal(r.statusCode, 200, r.body);
  const res = r.json().results[0];
  assert.equal(res.status, 'duplicate');
  assert.equal(res.id, online.json().id);
  assert.equal(await salesNamed('basket-0002-kept'), 1);
  // and a sale only ever kept on the PC goes in once, however often it is sent
  const kept = { client_id: 'basket-0003-only-pc', kind: 'sale', at: new Date().toISOString(), data: { ...data, shift_id: SHIFT } };
  const s1 = (await app.inject({ method: 'POST', url: '/api/v1/pos/sync', payload: { register_id: REG, actions: [kept] } })).json().results[0];
  const s2 = (await app.inject({ method: 'POST', url: '/api/v1/pos/sync', payload: { register_id: REG, actions: [kept] } })).json().results[0];
  assert.deepEqual([s1.status, s2.status], ['applied', 'duplicate']);
  assert.equal(await salesNamed('basket-0003-only-pc'), 1);
});

test('the database being away is told apart from a refusal', () => {
  const away = dbm.databaseAway;
  assert.equal(away({ code: '57P01', message: 'terminating connection due to administrator command' }), true);
  assert.equal(away({ code: '57P03', message: 'the database system is starting up' }), true);
  assert.equal(away({ code: '08006' }), true);
  assert.equal(away({ code: 'ECONNREFUSED', port: 5432 }), true, 'nothing on the database\'s port');
  assert.equal(away(new Error('Connection terminated unexpectedly')), true);
  assert.equal(away(new Error('timeout exceeded when trying to connect')), true);
  assert.equal(away({ code: 'ECONNREFUSED', port: 443 }), false, 'another service refusing is not the database');
  assert.equal(away({ code: '23505', message: 'duplicate key value violates unique constraint' }), false);
  assert.equal(away({ code: '23503' }), false);
  assert.equal(away(new Error('Not enough stock')), false);
  assert.equal(away(null), false);
});

test('the watch starts a stopped database once its grace is over, again later while it stays away, and notes its return', async () => {
  const said: string[] = [];
  const log = { warn: (_o: object, m: string) => { said.push(m); } };
  let up = true, kicks = 0;
  const stop = st.watchDatabase(log, { every: 20, grace: 80, again: 250, look: async () => { if (!up) throw Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }); }, kick: async () => { kicks++; } });
  try {
    await sleep(60);
    assert.equal(kicks, 0, 'nothing while it answers');
    up = false;
    await sleep(50);
    assert.equal(kicks, 0, 'a few seconds of grace first (Windows may be restarting it)');
    await sleep(120);
    assert.equal(kicks, 1, 'then its service is started');
    await sleep(300);
    assert.equal(kicks, 2, 'and again while it stays away');
    up = true;
    await sleep(60);
    assert.ok(said.includes('the database stopped answering') && said.includes('the database answers again'), said.join(' | '));
    const before = kicks;
    await sleep(100);
    assert.equal(kicks, before, 'nothing more once it is back');
  } finally { stop(); }
});
