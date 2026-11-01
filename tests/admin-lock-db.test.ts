/**
 * «قفل الإدارة» against a real PostgreSQL (TEST_DATABASE_URL = retail_os_test, wiped here).
 *
 * The claims a shop owner would care about: with the lock on, nothing in the section changes until the owner's password is given — the
 * screen cannot skip it; reading the branches and the staff list (which other screens need) stays open; a wrong password is refused and
 * written down; the right one opens it for that person only; «lock now» and the lock being off do what they say.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.REDIS_URL = process.env.REDIS_URL || 'memory';
const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const plat = url ? require('../src/modules/platform/service') as typeof import('../src/modules/platform/service') : null;
const lock = url ? require('../src/modules/auth/admin-lock') as typeof import('../src/modules/auth/admin-lock') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;
const PW = 'Owner-Pass-123';
let S: any, OWNER: string, CLERK: string;

/** The store's routes as the app mounts them: a signed-in person, the lock's own routes, one guarded module and one guarded for reading. */
async function appFor(staffId: string, settings: any) {
  const Fastify = require('fastify'); const app = Fastify();
  // the app's own error shape ({ error: <code> }), as src/index.ts answers a refusal
  const { ApiError } = require('../src/platform/errors');
  app.setErrorHandler((err: any, _req: any, reply: any) => (err instanceof ApiError ? reply.code(err.status).send({ error: err.code, message_ar: err.messageAr }) : reply.send(err)));
  await app.register(require('@fastify/cookie'));
  await app.register(require('@fastify/jwt'), { secret: process.env.JWT_SECRET });
  app.decorateRequest('tenant', null); app.decorateRequest('staff', null);
  app.addHook('preHandler', async (req: any) => {
    req.tenant = { id: S.tenant.id, name: S.tenant.name, settings, modules: new Set(), timezone: 'Africa/Cairo' };
    req.staff = { id: staffId, username: staffId === OWNER ? 'owner' : 'clerk', permissions: new Set(['settings.manage']), allBranches: true, branchIds: [] };
  });
  await app.register(async (v1: any) => {
    await v1.register(lock!.adminLockRoutes);
    await v1.register(async (admin: any) => {
      admin.addHook('preHandler', lock!.adminGuard(app));
      admin.get('/branches', async () => ({ ok: 'read' }));
      admin.put('/branches/x', async () => ({ ok: 'changed' }));
    });
    await v1.register(async (admin: any) => {
      admin.addHook('preHandler', lock!.adminGuard(app, { reads: true }));
      admin.get('/audit', async () => ({ ok: 'audit' }));
    });
  }, { prefix: '/api/v1' });
  await app.ready();
  return app;
}
const cookieOf = (r: any) => String(r.headers['set-cookie'] || '').split(';')[0];

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  S = await plat!.createStore({ template: 'GROCERY', name: 'محل القفل', slug: 'lock-a', owner: { name: 'المالك', username: 'owner', password: PW }, branch: { name: 'الرئيسي' } }, { type: 'platform', id: null, label: 'test' });
  OWNER = await db.withTenant(S.tenant.id, async (c) => (await c.query(`SELECT id FROM users WHERE tenant_id=$1 AND is_owner`, [S.tenant.id])).rows[0].id);
  // a manager who may change settings, but is not the owner and does not know the owner's password
  CLERK = await db.withTenant(S.tenant.id, async (c) => (await c.query(`INSERT INTO users (tenant_id, username, name, password_hash, is_owner, status) VALUES ($1, 'clerk', 'مدير', 'x$y$z', false, 'active') RETURNING id`, [S.tenant.id])).rows[0].id);
});
after(async () => { if (db) await db.pool.end(); });

test('with the lock on, a change is refused until the owner\'s password is given; reading stays open; the audit log is closed even to read', { skip }, async () => {
  const app = await appFor(OWNER, { security: { admin_lock: true } });
  const put = await app.inject({ method: 'PUT', url: '/api/v1/branches/x' });
  assert.equal(put.statusCode, 403);
  assert.equal(put.json().error, 'admin_locked');
  assert.equal((await app.inject({ url: '/api/v1/branches' })).statusCode, 200, 'other screens still read the branches');
  assert.equal((await app.inject({ url: '/api/v1/audit' })).json().error, 'admin_locked');
  const st = await app.inject({ url: '/api/v1/auth/admin-lock' });
  assert.deepEqual(st.json(), { on: true, until: null });
  await app.close();
});

test('a wrong password is refused (not as a lost session) and written down; the right one opens the section for that person', { skip }, async () => {
  const app = await appFor(OWNER, { security: { admin_lock: true } });
  const bad = await app.inject({ method: 'POST', url: '/api/v1/auth/admin-unlock', payload: { password: 'nope' } });
  assert.equal(bad.statusCode, 403, 'a 401 would throw the owner out to the login page');
  assert.equal(bad.json().error, 'bad_admin_password');
  const denied = await db!.withTenant(S.tenant.id, async (c) => (await c.query(`SELECT count(*)::int AS n FROM audit_log WHERE tenant_id=$1 AND action='admin.unlock' AND result='denied'`, [S.tenant.id])).rows[0].n);
  assert.equal(denied, 1);

  const ok = await app.inject({ method: 'POST', url: '/api/v1/auth/admin-unlock', payload: { password: PW } });
  assert.equal(ok.statusCode, 200);
  assert.ok(Date.parse(ok.json().until) > Date.now() + 14 * 60000, 'open for a quarter of an hour');
  const cookie = cookieOf(ok);
  assert.match(cookie, /^ros_admin=/);
  const put = await app.inject({ method: 'PUT', url: '/api/v1/branches/x', headers: { cookie } });
  assert.equal(put.statusCode, 200);
  assert.equal((await app.inject({ url: '/api/v1/audit', headers: { cookie } })).statusCode, 200);
  assert.ok((await app.inject({ url: '/api/v1/auth/admin-lock', headers: { cookie } })).json().until, 'the screen can see until when');
  await app.close();

  // the same cookie in somebody else's session opens nothing
  const other = await appFor(CLERK, { security: { admin_lock: true } });
  assert.equal((await other.inject({ method: 'PUT', url: '/api/v1/branches/x', headers: { cookie } })).statusCode, 403);
  await other.close();
});

test('a manager who is not the owner opens it with the OWNER\'s password, not their own', { skip }, async () => {
  const app = await appFor(CLERK, { security: { admin_lock: true } });
  const ok = await app.inject({ method: 'POST', url: '/api/v1/auth/admin-unlock', payload: { password: PW } });
  assert.equal(ok.statusCode, 200);
  assert.equal((await app.inject({ method: 'PUT', url: '/api/v1/branches/x', headers: { cookie: cookieOf(ok) } })).statusCode, 200);
  await app.close();
});

test('«lock now» closes it again, and with the lock off nothing asks', { skip }, async () => {
  const app = await appFor(OWNER, { security: { admin_lock: true } });
  const ok = await app.inject({ method: 'POST', url: '/api/v1/auth/admin-unlock', payload: { password: PW } });
  const off = await app.inject({ method: 'POST', url: '/api/v1/auth/admin-lock', headers: { cookie: cookieOf(ok) } });
  assert.match(String(off.headers['set-cookie']), /ros_admin=;/);
  assert.equal((await app.inject({ method: 'PUT', url: '/api/v1/branches/x' })).statusCode, 403);
  await app.close();

  const open = await appFor(OWNER, { security: { admin_lock: false } });
  assert.equal((await open.inject({ method: 'PUT', url: '/api/v1/branches/x' })).statusCode, 200);
  assert.deepEqual((await open.inject({ url: '/api/v1/auth/admin-lock' })).json(), { on: false, until: null });
  await open.close();
  assert.equal(lock!.adminLockOn({ settings: {} }), false, 'a shop on the server has it off until it is turned on');
});

test('guessing is cut off after a handful of tries', { skip }, async () => {
  const app = await appFor(OWNER, { security: { admin_lock: true } });
  const codes: number[] = [];
  for (let i = 0; i < 10; i++) codes.push((await app.inject({ method: 'POST', url: '/api/v1/auth/admin-unlock', payload: { password: 'guess' + i } })).statusCode);
  assert.ok(codes.includes(429), `refused with 429 at some point: ${codes.join(',')}`);
  await app.close();
});
