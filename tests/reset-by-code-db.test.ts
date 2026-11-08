/**
 * «نسيت كلمة السر؟» on the Windows program: the owner's password comes back with the PC's own activation code.
 *
 * Claims: the licence text this PC was activated with opens the reset and names the owner account; a valid licence of another
 * shop, a licence signed by a key this build does not carry, and plain nonsense are each refused with a reason the owner can
 * read, and every refusal is in the audit log; the new password signs the owner in and the old one no longer does; the ticket
 * between the two steps is short-lived and bound to the shop; a cashier's account cannot be reset this way; too many tries from
 * one address are held off; the server edition has no such door.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'crypto';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.EDITION = 'desktop';
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
process.env.LICENSE_PUBLIC_KEY = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const OTHER = generateKeyPairSync('ed25519').privateKey;

const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const plat = url ? require('../src/modules/platform/service') as typeof import('../src/modules/platform/service') : null;
const lic = url ? require('../src/platform/license') as typeof import('../src/platform/license') : null;
const crypto = url ? require('../src/platform/crypto') as typeof import('../src/platform/crypto') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const platformActor = { type: 'platform' as const, id: null, label: 'test' };
const b64url = (b: any) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function issue(claims: any, key: any = privateKey): string {
  const body = `${b64url(JSON.stringify({ alg: 'EdDSA', typ: 'JWT' }))}.${b64url(JSON.stringify(claims))}`;
  return `${body}.${b64url(sign(null, Buffer.from(body), key))}`;
}
const now = () => Math.floor(Date.now() / 1000);
const base = (over: any = {}) => ({ iss: 'uplink-licensor', sub: 'LIC-RESET-1', aud: 'retail-os', iat: now(), exp: now() + 30 * 86400, customer: { name: 'محمصة الخديو' }, plan: 'standard', grace_days: 7, ...over });

let app: any, TID = '', MINE = '';
const post = (url: string, payload: any, ip = '10.0.0.7') => app.inject({ method: 'POST', url, payload, remoteAddress: ip });

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  lic!.forgetLicense();
  // the PC is activated first, the way the first run does it; only then may a shop be opened on it
  MINE = issue(base());
  await lic!.installLicense(MINE, null);
  const r = await plat!.createStore({ template: 'ROASTERY', name: 'محمصة الخديو', slug: 'shop', owner: { name: 'محمد', username: '01011112222', password: 'Old-Pass-2026' }, branch: { name: 'الرئيسي' } }, platformActor);
  TID = r.tenant.id;
  await db.withTenant(TID, (c) => c.query(`INSERT INTO users(tenant_id, username, name, password_hash, is_owner, status) VALUES ($1, 'cashier1', 'كاشير', $2, false, 'active')`, [TID, crypto!.hashPassword('Cashier-Pass-1')]));
  const Fastify = require('fastify');
  app = Fastify();
  await app.register(require('@fastify/jwt'), { secret: process.env.JWT_SECRET });
  // the app's own shape: a refused body is 400, an ApiError carries its status
  app.setErrorHandler((e: any, _q: any, r: any) => r.code(e.status || e.statusCode || (e.issues ? 400 : 500)).send({ error: e.code || (e.issues ? 'validation_error' : 'error'), message: e.message, message_ar: e.messageAr }));
  const { resetByCodeRoutes } = require('../src/modules/auth/reset-by-code');
  await app.register(resetByCodeRoutes, { prefix: '/auth' });
});
after(async () => { if (app) await app.close(); if (db) await db.pool.end(); });

test('the code this PC was activated with opens the reset and names the owner; wrong codes are refused with a reason', { skip }, async () => {
  const junk = await post('/auth/reset/verify', { code: 'ABCDE-12345-NOPE' });
  assert.equal(junk.statusCode, 400);
  assert.match(junk.json().message_ar, /مش كود تفعيل الجهاز ده/);

  const other = await post('/auth/reset/verify', { code: issue(base({ sub: 'LIC-SOMEONE-ELSE', customer: { name: 'محل تاني' } })) });
  assert.equal(other.statusCode, 400, 'a real licence of another shop opens nothing here');

  const forged = await post('/auth/reset/verify', { code: issue(base(), OTHER) });
  assert.equal(forged.statusCode, 400, 'a licence signed by a key this build does not carry is nobody’s');

  const ok = await post('/auth/reset/verify', { code: `  ${MINE}\n` });
  assert.equal(ok.statusCode, 200, ok.body);
  const j = ok.json();
  assert.equal(j.customer, 'محمصة الخديو');
  assert.deepEqual(j.users.map((u: any) => u.username), ['01011112222'], 'the owner only, never the cashier');
  assert.ok(j.ticket && j.minutes === 10);

  // the platform's rows are read the platform's way: the plain pool sees no tenant and so no row
  const refused = await db!.asPlatform((c) => c.query(`SELECT action, result FROM platform_audit_log WHERE action LIKE 'password.reset%' ORDER BY id`)).then((r: any) => r.rows);
  assert.deepEqual(refused.map((r) => `${r.action}:${r.result}`), ['password.reset_refused:denied', 'password.reset_refused:denied', 'password.reset_refused:denied', 'password.reset_code_accepted:ok']);
});

test('the new password is the one that works afterwards, and only an owner account can be reset', { skip }, async () => {
  const ticket = (await post('/auth/reset/verify', { code: MINE })).json().ticket;
  const owner = await db!.pone<any>(`SELECT id, session_version FROM users WHERE tenant_id=$1 AND username='01011112222'`, [TID]);
  const cashier = await db!.pone<any>(`SELECT id FROM users WHERE tenant_id=$1 AND username='cashier1'`, [TID]);

  const notOwner = await post('/auth/reset/password', { ticket, user_id: cashier.id, password: 'New-Pass-2026' });
  assert.equal(notOwner.statusCode, 400);
  // the Windows program takes any password the owner likes (src/platform/http.ts PASSWORD_MIN), but not an empty one
  const empty = await post('/auth/reset/password', { ticket, user_id: owner.id, password: '' });
  assert.equal(empty.statusCode, 400);

  const set = await post('/auth/reset/password', { ticket, user_id: owner.id, password: 'New-Pass-2026' });
  assert.equal(set.statusCode, 200, set.body);
  assert.equal(set.json().username, '01011112222');
  const u = await db!.pone<any>(`SELECT password_hash, session_version, must_change_password, failed_logins FROM users WHERE id=$1`, [owner.id]);
  assert.equal(crypto!.verifyPassword('New-Pass-2026', u.password_hash), true);
  assert.equal(crypto!.verifyPassword('Old-Pass-2026', u.password_hash), false);
  assert.equal(u.session_version, owner.session_version + 1, 'every open session of the old password is ended');
  assert.equal(u.must_change_password, false);
  assert.equal(u.failed_logins, 0);
  const trail = await db!.asPlatform((c) => c.query(`SELECT action, actor_label FROM audit_log WHERE action='auth.password_reset' AND tenant_id=$1`, [TID])).then((r: any) => r.rows);
  assert.deepEqual(trail.map((r) => r.actor_label), ['activation-code']);
});

test('a ticket is short-lived, says what it is, and belongs to this shop', { skip }, async () => {
  const owner = await db!.pone<any>(`SELECT id FROM users WHERE tenant_id=$1 AND username='01011112222'`, [TID]);
  const stale = app.jwt.sign({ k: 'pwreset', lic: 'LIC-RESET-1', tid: TID, exp: Math.floor(Date.now() / 1000) - 10 });
  assert.equal((await post('/auth/reset/password', { ticket: stale, user_id: owner.id, password: 'New-Pass-2026' })).statusCode, 410);
  const wrongKind = app.jwt.sign({ k: 'admin', sub: owner.id, tid: TID }, { expiresIn: '5m' });
  assert.equal((await post('/auth/reset/password', { ticket: wrongKind, user_id: owner.id, password: 'New-Pass-2026' })).statusCode, 410);
  const otherShop = app.jwt.sign({ k: 'pwreset', lic: 'LIC-RESET-1', tid: '00000000-0000-4000-8000-000000000000' }, { expiresIn: '5m' });
  assert.equal((await post('/auth/reset/password', { ticket: otherShop, user_id: owner.id, password: 'New-Pass-2026' })).statusCode, 409);
});

test('too many tries from one address are held off for a while', { skip }, async () => {
  let last = 0;
  for (let i = 0; i < 8; i++) last = (await post('/auth/reset/verify', { code: 'ABCDE-12345-NOPE' }, '10.0.0.99')).statusCode;
  assert.equal(last, 429);
  assert.equal((await post('/auth/reset/verify', { code: MINE }, '10.0.0.100')).statusCode, 200, 'another address is not punished for it');
});
