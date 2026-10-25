/**
 * Two-step sign-in for the platform console, against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * What matters: the codes are the standard ones (RFC 6238), a code works once, a recovery code works once,
 * and from the internet (the gateway's header) an account without two-step never gets a session — and an
 * existing session stops working there too.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.REDIS_URL = process.env.REDIS_URL || 'memory';

import { base32Decode, base32Encode, checkCode, codeAt, stepAt } from '../src/platform/totp';

const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;
const EMAIL = 'owner@uplinko.test', PW = 'Owner-Pass-2026';
let app: any;

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  const { hashPassword } = require('../src/platform/crypto');
  await db.pq(`INSERT INTO platform_admins (email, name, password_hash, role) VALUES ($1,'Owner',$2,'owner')`, [EMAIL, hashPassword(PW)]);
  const Fastify = require('fastify');
  const { ApiError } = require('../src/platform/errors');
  app = Fastify();
  await app.register(require('@fastify/cookie'));
  await app.register(require('@fastify/jwt'), { secret: process.env.JWT_SECRET });
  app.setErrorHandler((err: any, _req: any, reply: any) => {
    if (err instanceof ApiError) return reply.code(err.status).send({ error: err.code, message: err.message, message_ar: err.messageAr });
    return reply.code(err.statusCode || 500).send({ error: 'error', message: err.message });
  });
  await app.register(require('../src/modules/platform/routes').platformRoutes, { prefix: '/api/v1/platform' });
  await app.ready();
});
after(async () => { if (app) await app.close(); if (db) await db.pool.end(); });

const cookieOf = (r: any) => String(r.headers['set-cookie'] || '').split(';')[0];
const login = (body: any, internet = false) => app.inject({ method: 'POST', url: '/api/v1/platform/auth/login', payload: body, remoteAddress: `10.0.0.${Math.floor(Math.random() * 250) + 1}`, headers: internet ? { 'x-uplinko-public': '1' } : {} });
const as = (cookie: string, method: string, path: string, payload?: any, internet = false) => app.inject({ method, url: `/api/v1/platform${path}`, payload, headers: { cookie, ...(internet ? { 'x-uplinko-public': '1' } : {}) } });

test('the codes are the standard ones (RFC 6238 test vector) and base32 round-trips', () => {
  const secret = base32Encode(Buffer.from('12345678901234567890'));
  assert.equal(secret, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.equal(base32Decode(secret).toString(), '12345678901234567890');
  assert.equal(codeAt(secret, stepAt(59_000)), '287082');
  assert.equal(codeAt(secret, stepAt(1_111_111_109_000)), '081804');
  const now = 1_111_111_109_000;
  assert.equal(checkCode(secret, '081804', null, now), stepAt(now));
  assert.equal(checkCode(secret, '081804', stepAt(now), now), null, 'a step already used is refused');
  assert.equal(checkCode(secret, '12345', null, now), null);
});

test('from the internet, an account without two-step gets no session; at home it does', { skip }, async () => {
  const outside = await login({ email: EMAIL, password: PW }, true);
  assert.equal(outside.statusCode, 403);
  assert.match(outside.json().message_ar, /التحقق بخطوتين/);
  assert.equal(outside.headers['set-cookie'], undefined);
  const home = await login({ email: EMAIL, password: PW });
  assert.equal(home.statusCode, 200);
  const c = cookieOf(home);
  assert.equal((await as(c, 'GET', '/me')).statusCode, 200);
  assert.equal((await as(c, 'GET', '/me', undefined, true)).statusCode, 403, 'a home session is not honoured from the internet either');
});

let secret = ''; let recovery: string[] = [];
test('switching it on: password, a QR, the first code — then recovery codes once', { skip }, async () => {
  const c = cookieOf(await login({ email: EMAIL, password: PW }));
  assert.equal((await as(c, 'POST', '/auth/2fa/setup', { password: 'wrong' })).statusCode, 400);
  const s = (await as(c, 'POST', '/auth/2fa/setup', { password: PW })).json();
  assert.match(s.uri, /^otpauth:\/\/totp\//);
  assert.match(s.qr, /<svg/);
  secret = s.secret;
  assert.equal((await as(c, 'POST', '/auth/2fa/enable', { code: '000000' })).statusCode, 400);
  const on = await as(c, 'POST', '/auth/2fa/enable', { code: codeAt(secret, stepAt()) });
  assert.equal(on.statusCode, 200);
  recovery = on.json().recovery_codes;
  assert.equal(recovery.length, 8);
  assert.equal((await as(c, 'GET', '/me')).statusCode, 401, 'other sessions (this old cookie) end');
  const row = await db!.pone<any>(`SELECT totp_secret, recovery_hashes FROM platform_admins WHERE email=$1`, [EMAIL]);
  assert.ok(!row.totp_secret.includes(secret), 'the secret is sealed, not stored plain');
  assert.ok(!row.recovery_hashes.includes(recovery[0]), 'recovery codes are stored as hashes');
});

test('with two-step on: password then code; a code works once; a recovery code works once', { skip }, async () => {
  const first = await login({ email: EMAIL, password: PW }, true);
  assert.deepEqual(first.json(), { ok: false, two_step: true });
  assert.equal(first.headers['set-cookie'], undefined, 'no session for the password alone');
  assert.equal((await login({ email: EMAIL, password: PW, code: '000000' }, true)).statusCode, 400);
  // the code from enabling was already used; take the next step's code to sign in
  await db!.pq(`UPDATE platform_admins SET totp_last_step=$2, failed_logins=0 WHERE email=$1`, [EMAIL, stepAt() - 2]);
  const code = codeAt(secret, stepAt());
  const ok = await login({ email: EMAIL, password: PW, code }, true);
  assert.equal(ok.statusCode, 200);
  const c = cookieOf(ok);
  assert.equal((await as(c, 'GET', '/me', undefined, true)).json().admin.two_step, true, 'the console opens from the internet');
  assert.equal((await login({ email: EMAIL, password: PW, code }, true)).statusCode, 400, 'the same code twice is refused');
  await db!.pq(`UPDATE platform_admins SET failed_logins=0 WHERE email=$1`, [EMAIL]);
  assert.equal((await login({ email: EMAIL, password: PW, code: recovery[0] }, true)).statusCode, 200);
  assert.equal((await login({ email: EMAIL, password: PW, code: recovery[0] }, true)).statusCode, 400, 'a recovery code works once');
  assert.equal((await as(c, 'POST', '/auth/2fa/disable', { password: PW, code: recovery[1] }, true)).statusCode, 403, 'it cannot be switched off from the internet');
});

test('five wrong codes lock the account like five wrong passwords', { skip }, async () => {
  await db!.pq(`UPDATE platform_admins SET failed_logins=0, locked_until=NULL WHERE email=$1`, [EMAIL]);
  for (let i = 0; i < 5; i++) await login({ email: EMAIL, password: PW, code: '111111' });
  assert.equal((await login({ email: EMAIL, password: PW, code: codeAt(secret, stepAt()) })).statusCode, 429);
});
