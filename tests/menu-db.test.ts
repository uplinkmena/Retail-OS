/**
 * Settings › «القايمة الجانبية» (PUT /api/v1/settings/menu, and /me carrying it), against a real PostgreSQL (TEST_DATABASE_URL,
 * wiped here).
 *
 * Claims: the owner's list of hidden side-menu pages is kept once each and in order, never with the first screen or Settings
 * (so the choice can always be undone); /me hands it to everyone in the store at once; a path that is not a page is refused;
 * an empty list shows everything again; a staff member without settings.manage cannot change it.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const plat = url ? require('../src/modules/platform/service') as typeof import('../src/modules/platform/service') : null;
const auth = url ? require('../src/platform/auth') as typeof import('../src/platform/auth') : null;
const me = url ? require('../src/modules/auth/routes') as typeof import('../src/modules/auth/routes') : null;
const settings = url ? require('../src/modules/settings/routes') as typeof import('../src/modules/settings/routes') : null;
const { menuHidden, MENU_LOCKED } = require('../src/catalog/menu') as typeof import('../src/catalog/menu');
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

let app: any, who: any, tid = '';
before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  await plat!.createStore({ template: 'ROASTERY', name: 'محمصة القايمة', slug: 'menu-a', owner: { name: 'محمد', username: 'owner' }, branch: { name: 'الرئيسي' } }, { type: 'platform', id: null, label: 'test' });
  tid = (await db.pone<any>(`SELECT id FROM tenants WHERE slug='menu-a'`))!.id;
  const u = (await db.withTenant(tid, (c) => db.row<any>(c, `SELECT id, username, name FROM users WHERE tenant_id=$1 AND username='owner'`, [tid])))!;
  who = { id: u.id, tenantId: tid, username: u.username, name: u.name, isOwner: true, allBranches: true, branchIds: [], roles: [], permissions: new Set<string>(['settings.view', 'settings.manage']), mustChangePassword: false, preferences: {} };
  const Fastify = require('fastify');
  app = Fastify();
  // what staffGuard puts on a request: this person, and the store as it is in the database now
  app.addHook('preHandler', async (req: any) => { req.staff = who; req.tenant = await auth!.loadTenantCtx(tid); });
  app.setErrorHandler((e: any, _req: any, reply: any) => reply.code(e?.name === 'ZodError' ? 400 : e.statusCode || e.status || 500).send({ error: e.message }));
  await app.register(me!.meRoutes, { prefix: '/api/v1' });
  await app.register(settings!.settingsRoutes, { prefix: '/api/v1' });
  await app.ready();
});
after(async () => { if (app) await app.close(); if (db) await db.pool.end(); });

const put = (hidden: any) => app.inject({ method: 'PUT', url: '/api/v1/settings/menu', payload: { hidden } });
const shown = async () => (await app.inject({ url: '/api/v1/me' })).json().tenant.menu_hidden;

test('the owner hides pages for everyone: kept once each, in order, never the first screen or Settings', { skip }, async () => {
  assert.deepEqual(await shown(), [], 'nothing hidden at first');
  const r = await put(['/orders', '/chat-orders', '/', '/settings', '/orders', '/stock/expiry']);
  assert.equal(r.statusCode, 200, r.body);
  assert.deepEqual(r.json().hidden, ['/chat-orders', '/orders', '/stock/expiry']);
  assert.deepEqual(await shown(), ['/chat-orders', '/orders', '/stock/expiry'], '/me carries it at once');
  const audit = await db!.tq(tid, `SELECT action FROM audit_log WHERE tenant_id=$1 AND action='store.menu_updated'`, [tid]);
  assert.equal(audit.length, 1, 'the change is in the audit log');
});

test('a path that is not a page is refused and nothing changes; an empty list shows everything again', { skip }, async () => {
  for (const bad of ['orders', 'javascript:alert(1)', '/ORDERS', '/a b', `/${'x'.repeat(90)}`]) assert.equal((await put([bad])).statusCode, 400, bad);
  assert.equal((await app.inject({ method: 'PUT', url: '/api/v1/settings/menu', payload: { hidden: 'not a list' } })).statusCode, 400);
  assert.deepEqual(await shown(), ['/chat-orders', '/orders', '/stock/expiry']);
  assert.equal((await put([])).statusCode, 200);
  assert.deepEqual(await shown(), []);
});

test('a staff member without settings.manage cannot change it', { skip }, async () => {
  const keep = who.permissions;
  who.permissions = new Set(['settings.view']);
  try { assert.equal((await put(['/orders'])).statusCode, 403); } finally { who.permissions = keep; }
  assert.deepEqual(await shown(), []);
});

test('what /me reads is cleaned even if the stored list was not (an old or hand-edited value)', () => {
  assert.deepEqual(menuHidden({ menu_hidden: ['/orders', '/', '/settings', 7, 'x', '/a b'] }), ['/orders']);
  assert.deepEqual(menuHidden({}), []);
  assert.deepEqual(menuHidden(null), []);
  assert.deepEqual(MENU_LOCKED, ['/', '/settings']);
});
