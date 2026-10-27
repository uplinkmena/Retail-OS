/**
 * Free trials opened from UPLINKO Control, against a real PostgreSQL (TEST_DATABASE_URL, wiped here) and a small
 * fake Control on a local port.
 *
 * What matters: only a call Control signed — fresh, through the internal door — is heard; a trial opens once per
 * request however many times it is asked; its owner's welcome link sets a password once; activating a trial
 * never replaces the installation code the installation's own licence renews by, and each renews by its own;
 * a trial that ran out closes that business completely — and only that one — and an extension opens it again.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, generateKeyPairSync, sign } from 'crypto';
import http from 'http';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.LICENSE_PUBLIC_KEY = '';
const SECRET = 'trial-test-secret-0123456789';
process.env.TRIAL_PROVISION_SECRET = SECRET;

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const PUB = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const KID = 'k-test';

const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const lic = url ? require('../src/platform/license') as typeof import('../src/platform/license') : null;
const tr = url ? require('../src/modules/trials/core') as typeof import('../src/modules/trials/core') : null;
const ticks = url ? require('../src/modules/trials/ticks') as typeof import('../src/modules/trials/ticks') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const b64u = (b: any) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const now = () => Math.floor(Date.now() / 1000);
const day = 86400;
let seq = 100;
function ulc(over: any = {}): string {
  const payload = { v: 1, kid: KID, iss: 'uplink-control-center', lic: 'LIC-INSTALL', ten: 'TEN-000001', ext: null, sys: 'retail-os', typ: 'lifetime', st: 'active',
    iat: now() - 60, nbf: now() - 60, exp: null, grace: 0, off: 30, rb: 'restricted', lease: { ttl: 86400, seq: ++seq, srv: now() - 30 }, lim: {}, ent: {}, ins: null, ...over };
  const body = `ULC1.${b64u(JSON.stringify(payload))}`;
  return `${body}.${b64u(sign(null, Buffer.from(body), privateKey))}`;
}

/* ---- a fake UPLINKO Control: activation and lease, and a record of which installation asked */
let trialExp = now() + 14 * day; const leasedBy: string[] = []; let activations = 0;
const trialToken = () => ulc({ lic: 'LIC-TRIAL1', ten: 'TEN-000077', typ: 'trial', exp: trialExp, grace: 0, rb: 'restricted' });
const fake = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => {
    const b = body ? JSON.parse(body) : {};
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/v1/sys/licenses/activate') { activations++; return res.end(JSON.stringify({ token: trialToken(), installation: { code: 'INS-TRIAL1' }, device: { code: 'DEV-1' } })); }
    if (req.url === '/api/v1/sys/licenses/lease') { leasedBy.push(b.installation); return res.end(JSON.stringify({ token: b.installation === 'INS-TRIAL1' ? trialToken() : ulc(), installation: { code: b.installation } })); }
    res.statusCode = 404; res.end('{}');
  });
});

let app: any; let TID = '';
before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', () => r()));
  const port = (fake.address() as any).port;
  await db.pq(`INSERT INTO platform_settings(key, value) VALUES ('cc_keys', $1)`, [JSON.stringify({ keys: { [KID]: PUB }, active: KID, at: new Date().toISOString() })]);
  await db.pq(`INSERT INTO platform_settings(key, value) VALUES ('control_center', $1)`, [JSON.stringify({ url: `http://127.0.0.1:${port}`, key: 'ucc_sys_test' })]);
  await db.pq(`INSERT INTO platform_settings(key, value) VALUES ('cc_installation', $1)`, [JSON.stringify({ installation: 'INS-MAIN', device: null })]);
  // the installation's own licence, renewed by the installation-wide code
  await lic!.saveLicense(ulc(), { tenantId: null, source: 'control-center' });
  const Fastify = require('fastify');
  const { ApiError } = require('../src/platform/errors');
  app = Fastify();
  await app.register(require('@fastify/cookie'));
  await app.register(require('@fastify/jwt'), { secret: process.env.JWT_SECRET });
  app.setErrorHandler((err: any, _req: any, reply: any) => {
    if (err instanceof ApiError) return reply.code(err.status).send({ error: err.code, message: err.message, message_ar: err.messageAr });
    if (err?.name === 'ZodError') return reply.code(400).send({ error: 'validation_error', message: err.message });
    return reply.code(err.statusCode || 500).send({ error: 'error', message: err.message });
  });
  const routes = require('../src/modules/trials/routes');
  await app.register(routes.trialControlRoutes, { prefix: '/api/v1/platform/trials' });
  await app.register(routes.welcomeRoutes, { prefix: '/api/v1/auth' });
  await app.ready();
});
after(async () => { if (app) await app.close(); fake.close(); if (db) await db.pool.end(); });

const signed = (method: string, path: string, body?: any, o: { ts?: number; secret?: string; internet?: boolean } = {}) => {
  const raw = body === undefined ? '' : JSON.stringify(body);
  const ts = String(o.ts ?? now());
  const sig = `sha256=${createHmac('sha256', o.secret ?? SECRET).update(`${ts}.${raw}`).digest('hex')}`;
  return app.inject({ method, url: `/api/v1/platform/trials${path}`, payload: raw || undefined, headers: { 'content-type': 'application/json', 'x-ucc-timestamp': ts, 'x-ucc-signature': sig, ...(o.internet ? { 'x-uplinko-public': '1' } : {}) } });
};
const REQ = { request_id: 'TRQ-000001', tenant_ref: 'TEN-000077', license_key: 'UPL-TRIAL-KEY-0001', owner_name: 'أحمد محمد', owner_phone: '+201011112222',
  business_name: 'سوبر ماركت النور', business_type: 'supermarket', city: 'الإسكندرية', locale: 'ar' };

test('only a fresh call Control signed, through the internal door, is heard', { skip }, async () => {
  assert.equal((await signed('GET', '/types')).statusCode, 200);
  assert.ok((await signed('GET', '/types')).json().items.some((x: any) => x.slug === 'vet-pets' && x.ar === 'عيادة بيطرية وبيت شوب'));
  assert.equal((await signed('GET', '/types', undefined, { secret: 'wrong' })).statusCode, 401);
  assert.equal((await signed('GET', '/types', undefined, { ts: now() - 600 })).statusCode, 401, 'older than five minutes');
  assert.equal((await signed('GET', '/types', undefined, { internet: true })).statusCode, 404, 'through the public gateway it is not there');
  assert.equal((await app.inject({ method: 'POST', url: '/api/v1/platform/trials/provision', payload: REQ })).statusCode, 401, 'unsigned');
  // a body changed after signing is not the body that was signed
  const raw = JSON.stringify(REQ); const ts = String(now());
  const sig = `sha256=${createHmac('sha256', SECRET).update(`${ts}.${raw}`).digest('hex')}`;
  const r = await app.inject({ method: 'POST', url: '/api/v1/platform/trials/provision', payload: raw.replace('النور', 'الأمل'), headers: { 'content-type': 'application/json', 'x-ucc-timestamp': ts, 'x-ucc-signature': sig } });
  assert.equal(r.statusCode, 401);
});

test('a trial opens once: the business, its owner by phone, its licence — and asking again changes nothing', { skip }, async () => {
  const r = await signed('POST', '/provision', REQ);
  assert.equal(r.statusCode, 201, r.body);
  const b = r.json();
  assert.match(b.slug, /^supermarket-[0-9a-f]{4}$/);
  assert.match(b.login_url, /\/login\?store=supermarket-/);
  assert.match(b.app_url, /\/s\/supermarket-/);
  assert.equal(b.welcome_sent, false, 'no UPLINKO WhatsApp key yet: the trial opens anyway');
  assert.match(b.welcome_url, /\/welcome\?t=/, 'so Control can hand Ibrahim the one-time link to send himself');
  assert.equal((await db!.pone<any>(`SELECT result::text AS r FROM trial_provisions WHERE request_id=$1`, [REQ.request_id])).r.includes('welcome?t='), false, 'the link is never stored');
  TID = b.business_id;
  const t = await db!.pone<any>(`SELECT name, business_template FROM tenants WHERE id=$1`, [TID]);
  assert.deepEqual([t.name, t.business_template], ['سوبر ماركت النور', 'SUPERMARKET']);
  const u = await db!.pone<any>(`SELECT username, phone, is_owner FROM users WHERE tenant_id=$1`, [TID]);
  assert.deepEqual([u.username, u.is_owner], ['01011112222', true]);
  const l = await db!.pone<any>(`SELECT plan, mode, installation FROM licenses WHERE tenant_id=$1`, [TID]);
  assert.deepEqual([l.plan, l.mode, l.installation], ['trial', 'full', 'INS-TRIAL1']);
  // the installation's own code is untouched
  assert.equal((await db!.pone<any>(`SELECT value FROM platform_settings WHERE key='cc_installation'`)).value.installation, 'INS-MAIN');
  const again = await signed('POST', '/provision', REQ);
  assert.equal(again.statusCode, 200);
  assert.equal(again.json().business_id, TID);
  // the welcome never went, so a repeat makes a fresh link and the first one stops working
  const first = new URL(b.welcome_url).searchParams.get('t');
  assert.notEqual(new URL(again.json().welcome_url).searchParams.get('t'), first);
  assert.equal((await app.inject({ method: 'GET', url: `/api/v1/auth/welcome?t=${first}` })).statusCode, 410);
  assert.equal(activations, 1);
  assert.equal((await db!.pone<any>(`SELECT count(*)::int AS n FROM tenants`)).n, 1);
  assert.equal((await signed('POST', '/provision', { ...REQ, request_id: 'TRQ-000002', business_type: 'spaceship' })).statusCode, 400);
});

test('the welcome link sets the password once and signs in', { skip }, async () => {
  const u = await db!.pone<any>(`SELECT id FROM users WHERE tenant_id=$1`, [TID]);
  const link = await tr!.makeWelcomeLink(TID, u.id, 7);
  const token = new URL(link).searchParams.get('t')!;
  const info = await app.inject({ method: 'GET', url: `/api/v1/auth/welcome?t=${token}` });
  assert.equal(info.statusCode, 200);
  assert.equal(info.json().username, '01011112222');
  const set = await app.inject({ method: 'POST', url: '/api/v1/auth/welcome', payload: { t: token, password: 'Nour-Market-2026' } });
  assert.equal(set.statusCode, 200, set.body);
  assert.ok(String(set.headers['set-cookie'] || '').length > 0, 'signed in');
  assert.equal((await db!.pone<any>(`SELECT must_change_password FROM users WHERE id=$1`, [u.id])).must_change_password, false);
  assert.equal((await app.inject({ method: 'POST', url: '/api/v1/auth/welcome', payload: { t: token, password: 'Another-Pass-99' } })).statusCode, 410);
});

test('the platform owner saves UPLINKO\'s WhatsApp for trials: the key sealed, never shown back', { skip }, async () => {
  const admin = await db!.pone<any>(`INSERT INTO platform_admins (email, name, password_hash, role) VALUES ('owner@uplink.local','Owner','x','owner') RETURNING id`);
  const Fastify = require('fastify');
  const p = Fastify();
  p.addHook('preHandler', async (req: any) => { req.platformAdmin = { id: admin.id, email: 'owner@uplink.local', name: 'Owner', role: 'owner', two_step: true }; });
  await p.register(require('../src/modules/trials/routes').trialPlatformRoutes);
  await p.ready();
  const r = await p.inject({ method: 'PUT', url: '/trials/settings', payload: { wa_api_key: 'wa_live_test_key_123', subscribe_phone: '01206860390', link_days: 7, remind_days: 3 } });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().settings.has_wa_key, true);
  assert.equal(JSON.stringify(r.json()).includes('wa_live_test_key_123'), false, 'the key never comes back');
  const row = await db!.pone<any>(`SELECT value, updated_by FROM platform_settings WHERE key='trials'`);
  assert.equal(row.updated_by, admin.id);
  assert.equal(JSON.stringify(row.value).includes('wa_live_test_key_123'), false, 'stored sealed');
  // saving again without a key keeps the one there
  const again = await p.inject({ method: 'PUT', url: '/trials/settings', payload: { subscribe_phone: '01206860390' } });
  assert.equal(again.json().settings.has_wa_key, true);
  await p.close();
});

test('a trial that ran out closes that business completely — and only that one; an extension opens it', { skip }, async () => {
  trialExp = now() - 60;
  lic!.forgetLicense();
  const st = await lic!.renewLease(TID, null);
  assert.equal(st.mode, 'suspended', 'a trial closes even though its licence says "restricted"');
  assert.equal(leasedBy.at(-1), 'INS-TRIAL1', 'it renews by its own installation');
  assert.deepEqual(await tr!.trialLock(TID).then((x) => [x.trial, x.locked]), [true, true]);
  assert.equal((await lic!.licenseState(null)).mode, 'full', 'the installation is not touched');
  await lic!.renewLease(null, null);
  assert.equal(leasedBy.at(-1), 'INS-MAIN', 'and the installation renews by its own code');
  await ticks!.trialsTick(true);
  assert.ok(await db!.pone(`SELECT 1 FROM trial_notices WHERE tenant_id=$1 AND kind='ended'`, [TID]), 'the end is noted, to be told once');
  // UPLINKO extends it: the next lease opens it again
  trialExp = now() + 30 * day;
  lic!.forgetLicense();
  const back = await lic!.renewLease(TID, null);
  assert.equal(back.mode, 'full');
  assert.equal((await tr!.trialLock(TID)).locked, false);
});
