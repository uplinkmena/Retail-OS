/**
 * Store isolation against a real PostgreSQL (TEST_DATABASE_URL, never the live DB).
 * Proves that Row-Level Security holds even when application code "forgets" a tenant filter.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const svc = url ? require('../src/modules/platform/service') as typeof import('../src/modules/platform/service') : null;
const aud = url ? require('../src/platform/audit') as typeof import('../src/platform/audit') : null;

const actor = { type: 'platform' as const, id: null, label: 'test' };
let A: any, B: any;

before(async () => {
  if (!db) return;
  const name = (await db.pool.query('SELECT current_database() AS d')).rows[0].d;
  assert.equal(name, 'trendora_cloud_test', 'refusing to reset a database that is not trendora_cloud_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  A = await svc!.createStore({ template: 'SUPERMARKET', name: 'Store A', slug: 'store-a', owner: { name: 'Owner A', username: 'owner' }, branch: { name: 'A main' } }, actor);
  B = await svc!.createStore({ template: 'SALON', name: 'Store B', slug: 'store-b', owner: { name: 'Owner B', username: 'owner' }, branch: { name: 'B main' } }, actor);
});
after(async () => { if (db) await db.pool.end(); });

const skip = !url ? 'TEST_DATABASE_URL not set' : false;

test('each store sees only its own rows', { skip }, async () => {
  const a = await db!.tq(A.tenant.id, 'SELECT tenant_id, username FROM users');
  assert.equal(a.length, 1);
  assert.equal(a[0].tenant_id, A.tenant.id);
  const tenants = await db!.tq(A.tenant.id, 'SELECT id FROM tenants');
  assert.deepEqual(tenants.map((t) => t.id), [A.tenant.id]);
  const roles = await db!.tq(B.tenant.id, 'SELECT DISTINCT tenant_id FROM roles');
  assert.deepEqual(roles.map((r) => r.tenant_id), [B.tenant.id]);
});

test('queries without a store context see nothing (fails closed)', { skip }, async () => {
  const r = await db!.pool.query('SELECT count(*)::int AS n FROM users');
  assert.equal(r.rows[0].n, 0);
  const t = await db!.pool.query('SELECT count(*)::int AS n FROM tenants');
  assert.equal(t.rows[0].n, 0);
});

test('a store cannot update or delete another store\'s rows even by id', { skip }, async () => {
  const bUser = (await db!.tq(B.tenant.id, 'SELECT id FROM users'))[0].id;
  const upd = await db!.withTenant(A.tenant.id, (c) => c.query(`UPDATE users SET name='hacked' WHERE id=$1`, [bUser]));
  assert.equal(upd.rowCount, 0);
  const del = await db!.withTenant(A.tenant.id, (c) => c.query(`DELETE FROM branches WHERE tenant_id=$1`, [B.tenant.id]));
  assert.equal(del.rowCount, 0);
  const still = await db!.tq(B.tenant.id, 'SELECT name FROM users WHERE id=$1', [bUser]);
  assert.equal(still[0].name, 'Owner B');
});

test('a store cannot insert rows into another store', { skip }, async () => {
  await assert.rejects(
    db!.withTenant(A.tenant.id, (c) => c.query(`INSERT INTO branches(tenant_id, code, name) VALUES ($1,'X','evil')`, [B.tenant.id])),
    /row-level security/,
  );
});

test('cross-store references are rejected by composite foreign keys', { skip }, async () => {
  const aUser = (await db!.tq(A.tenant.id, 'SELECT id FROM users'))[0].id;
  const bRole = (await db!.tq(B.tenant.id, `SELECT id FROM roles WHERE code='owner'`))[0].id;
  await assert.rejects(db!.asPlatform((c) => c.query(`INSERT INTO user_roles(tenant_id, user_id, role_id) VALUES ($1,$2,$3)`, [A.tenant.id, aUser, bRole])), /foreign key/);
});

test('global media is readable by every store but only the platform can create it', { skip }, async () => {
  await db!.asPlatform((c) => c.query(`INSERT INTO media_assets(tenant_id, kind, sha256, mime, bytes, storage_key) VALUES (NULL,'product','x','image/webp',1,'k')`));
  const seen = await db!.tq(A.tenant.id, 'SELECT count(*)::int AS n FROM media_assets WHERE tenant_id IS NULL');
  assert.equal(seen[0].n, 1);
  await assert.rejects(db!.withTenant(A.tenant.id, (c) => c.query(`INSERT INTO media_assets(tenant_id, kind, sha256, mime, bytes, storage_key) VALUES (NULL,'product','y','image/webp',1,'k')`)), /row-level security/);
  await db!.withTenant(B.tenant.id, (c) => c.query(`INSERT INTO media_assets(tenant_id, kind, sha256, mime, bytes, storage_key) VALUES ($1,'product','z','image/webp',1,'k')`, [B.tenant.id]));
  const aSees = await db!.tq(A.tenant.id, `SELECT count(*)::int AS n FROM media_assets WHERE sha256='z'`);
  assert.equal(aSees[0].n, 0);
});

test('templates seed the right modules and roles per business', { skip }, async () => {
  const aMods = (await db!.tq(A.tenant.id, 'SELECT module FROM tenant_modules WHERE enabled')).map((r) => r.module);
  const bMods = (await db!.tq(B.tenant.id, 'SELECT module FROM tenant_modules WHERE enabled')).map((r) => r.module);
  assert.ok(aMods.includes('weights') && aMods.includes('delivery'));
  assert.ok(bMods.includes('appointments') && !bMods.includes('delivery'));
  const bRoles = (await db!.tq(B.tenant.id, 'SELECT code FROM roles')).map((r) => r.code).sort();
  assert.ok(bRoles.includes('stylist') && !bRoles.includes('delivery_agent'));
  assert.ok(A.temp_password && A.temp_password.length >= 10, 'owner gets a one-time temporary password');
});

test('audit log is hash-chained per store and append-only', { skip }, async () => {
  for (let i = 0; i < 3; i++) await aud!.audit({ tenantId: A.tenant.id, actor, action: `test.${i}`, after: { i } });
  const v = await db!.withTenant(A.tenant.id, (c) => aud!.verifyChain(c, A.tenant.id));
  assert.equal(v.ok, true);
  assert.ok(v.checked >= 4);
  await assert.rejects(db!.withTenant(A.tenant.id, (c) => c.query(`UPDATE audit_log SET action='x' WHERE tenant_id=$1`, [A.tenant.id])), /append-only/);
});

test('slug uniqueness is enforced', { skip }, async () => {
  await assert.rejects(svc!.createStore({ template: 'GROCERY', name: 'Dup', slug: 'STORE-A', owner: { name: 'x', username: 'x1' }, branch: { name: 'm' } }, actor), /taken/);
});
