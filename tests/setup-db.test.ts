/**
 * The Windows program's first run, against a real PostgreSQL (retail_os_test, wiped here): on an empty PC it
 * asks to be set up; nothing opens before a licence; a grant/licence activates it; then the shop and its owner
 * are made — the owner keeps the password they chose — and the setup door closes for good.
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

const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const lic = url ? require('../src/platform/license') as typeof import('../src/platform/license') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;
const b64url = (b: any) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const now = () => Math.floor(Date.now() / 1000);
const token = () => { const body = `${b64url(JSON.stringify({ alg: 'EdDSA', typ: 'JWT' }))}.${b64url(JSON.stringify({ iss: 'uplink-licensor', sub: 'LIC-DESK', aud: 'retail-os', iat: now(), exp: now() + 365 * 86400, customer: { name: 'قطع غيار السعد' }, plan: 'standard', grace_days: 7 }))}`; return `${body}.${b64url(sign(null, Buffer.from(body), privateKey))}`; };

let app: any;
before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  lic!.forgetLicense();
  const Fastify = require('fastify'); const { setupRoutes } = require('../src/modules/platform/setup-routes');
  app = Fastify();
  app.setErrorHandler((e: any, _q: any, r: any) => r.code(e.status || e.statusCode || 500).send({ code: e.code, message: e.message }));
  await app.register(setupRoutes, { prefix: '/setup' });
});
after(async () => { if (app) await app.close(); if (db) await db.pool.end(); });

const shop = { template: 'AUTO_PARTS', name: 'قطع غيار السعد', owner_name: 'سعد عبد الله', phone: '01012345678', password: 'Saad-2026-pass' };
test('an empty PC asks to be set up, and opens no shop before it is activated', { skip }, async () => {
  const s = (await app.inject({ url: '/setup' })).json();
  assert.equal(s.needed, true); assert.equal(s.activated, false); assert.ok(s.types.some((t: any) => t.code === 'AUTO_PARTS'));
  assert.equal((await app.inject({ method: 'POST', url: '/setup/store', payload: shop })).statusCode, 409);
  assert.equal((await app.inject({ method: 'POST', url: '/setup/license', payload: { key: 'x'.repeat(40) } })).statusCode >= 400, true);
});

test('a licence activates it; the shop and its owner are made with the password they chose; the door closes', { skip }, async () => {
  const r = await app.inject({ method: 'POST', url: '/setup/license', payload: { key: token() } });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal((await app.inject({ url: '/setup' })).json().activated, true);
  const made = await app.inject({ method: 'POST', url: '/setup/store', payload: shop });
  assert.equal(made.statusCode, 200, made.body);
  assert.deepEqual(made.json(), { store: 'shop', username: '01012345678' });
  const u = (await db!.asPlatform((c: any) => c.query(`SELECT must_change_password, is_owner FROM users WHERE username='01012345678'`))).rows[0];
  assert.equal(u.is_owner, true); assert.equal(u.must_change_password, false);
  const t = (await db!.asPlatform((c: any) => c.query(`SELECT branding->>'look' AS l, settings->'pos'->>'layout' AS p FROM tenants`))).rows[0];
  assert.equal(t.l, 'nashat', 'a new shop opens in its own trade\'s look («شكل نشاطك»)'); assert.equal(t.p, 'scan', 'and keeps its template\'s till');
  assert.equal((await app.inject({ url: '/setup' })).json().needed, false);
  assert.equal((await app.inject({ method: 'POST', url: '/setup/store', payload: { ...shop, phone: '01099999999' } })).statusCode, 409, 'a second shop is not made through the setup door');
});
