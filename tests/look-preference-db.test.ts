/**
 * A staff member's own look over the store's (PUT /api/v1/me/preferences), against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * Claims: any of the store looks can be kept as one person's own, with their light/dark choice left as it was; null gives them the
 * store's look again; a look that does not exist is refused; and /me hands the choice back, beside the store's own look, which it
 * never changes.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const plat = url ? require('../src/modules/platform/service') as typeof import('../src/modules/platform/service') : null;
const routes = url ? require('../src/modules/auth/routes') as typeof import('../src/modules/auth/routes') : null;
const { LOOK_KEYS } = require('../src/catalog/themes') as typeof import('../src/catalog/themes');
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

let app: any, who: any, where: any;
before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  await plat!.createStore({ template: 'GROCERY', name: 'محل الأشكال', slug: 'looks-a', look: 'pro', owner: { name: 'محمد', username: 'owner' }, branch: { name: 'الرئيسي' } }, { type: 'platform', id: null, label: 'test' });
  const t = (await db.pone<any>(`SELECT id, slug, name, business_template AS template, branding FROM tenants WHERE slug='looks-a'`))!;
  const u = (await db.withTenant(t.id, (c) => db.row<any>(c, `SELECT id, username, name FROM users WHERE tenant_id=$1 AND username='owner'`, [t.id])))!;
  who = { id: u.id, tenantId: t.id, username: u.username, name: u.name, isOwner: true, allBranches: true, branchIds: [], roles: [], permissions: new Set<string>(), mustChangePassword: false, preferences: {} };
  where = { id: t.id, slug: t.slug, name: t.name, template: t.template };
  const Fastify = require('fastify');
  app = Fastify();
  // what staffGuard puts on a request, for the one person this test is
  app.addHook('preHandler', async (req: any) => { req.staff = who; req.tenant = where; });
  app.setErrorHandler((e: any, _req: any, reply: any) => reply.code(e?.name === 'ZodError' ? 400 : e.statusCode || 500).send({ error: e.message }));
  await app.register(routes!.meRoutes, { prefix: '/api/v1' });
  await app.ready();
});
after(async () => { if (app) await app.close(); if (db) await db.pool.end(); });

const prefs = async () => (await db!.pone<any>(`SELECT preferences FROM users WHERE id=$1`, [who.id]))!.preferences;
const put = (body: any) => app.inject({ method: 'PUT', url: '/api/v1/me/preferences', payload: body });

test('every look can be one person’s own, and their light/dark choice stays as it was', { skip }, async () => {
  assert.equal((await put({ mode: 'dark' })).statusCode, 200);
  for (const look of LOOK_KEYS) {
    const r = await put({ look });
    assert.equal(r.statusCode, 200, look);
    assert.deepEqual(await prefs(), { mode: 'dark', look });
  }
});

test('null gives them the store’s look again; a look that does not exist is refused', { skip }, async () => {
  assert.equal((await put({ look: null })).statusCode, 200);
  assert.equal((await prefs()).look, null);
  assert.equal((await put({ look: 'glass-9000' })).statusCode, 400);
  assert.equal((await prefs()).look, null, 'nothing was kept');
});

test('the store’s own look is never changed by one person’s choice', { skip }, async () => {
  await put({ look: 'neon' });
  const b = (await db!.pone<any>(`SELECT branding FROM tenants WHERE id=$1`, [where.id]))!.branding;
  assert.equal(b.look, 'pro');
  assert.equal((await prefs()).look, 'neon');
});
