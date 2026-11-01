/**
 * The Windows program activating itself once over the line (src/platform/online-activation.ts), on the program's side.
 *
 * Claims: a serial is read the way Control reads it (small letters, no dashes, O for 0 and I/L for 1); a mistyped one is refused
 * before anything is sent; Control's own words reach the owner when it refuses (a used-up serial says so); no answer from Control
 * is said plainly with the way out («من غير نت»); and the serial is remembered only as a hash, which is enough for «نسيت كلمة
 * السر؟» to accept it later with no line. The whole exchange against the real Control is deploy/qa/activation-int.sh.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.EDITION = 'desktop';

let port = 0, answer: { status: number; body: any } = { status: 200, body: {} }, seen: any[] = [];
const server = http.createServer(async (req, res) => {
  let b = ''; for await (const c of req) b += c;
  seen.push({ url: req.url, body: JSON.parse(b || '{}') });
  res.statusCode = answer.status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(answer.body));
});

const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const cfg = require('../src/config') as typeof import('../src/config');
const oa = url ? require('../src/platform/online-activation') as typeof import('../src/platform/online-activation') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  port = (server.address() as any).port;
  if (!db) return;
  await db.migrate();
  await db.pool.query(`DELETE FROM platform_settings WHERE key IN ('activation', 'offline_challenge')`);
});
after(async () => { server.close(); if (db) { await db.pool.query(`DELETE FROM platform_settings WHERE key='activation'`); await db.pool.end(); } });

test('a serial is read the way Control reads it', { skip }, () => {
  assert.equal(oa!.normalizeSerial('abcde fghjk mnpqr stvwx'), 'ABCDE-FGHJK-MNPQR-STVWX');
  assert.equal(oa!.normalizeSerial('AbCdE-FgHjK-MnPqR-StVwX'), 'ABCDE-FGHJK-MNPQR-STVWX');
  assert.equal(oa!.normalizeSerial('0O0O0-1IL11-ABCDE-FGHJK'), '00000-11111-ABCDE-FGHJK');
  assert.equal(oa!.normalizeSerial('ABCDE-FGHJK-MNPQR'), null, 'too short');
  assert.equal(oa!.normalizeSerial('ABCDE-FGHJK-MNPQR-STVWU'), null, 'U is not a serial letter');
});

test('a mistyped serial is refused before anything is sent; Control’s refusal reaches the owner in its own words', { skip }, async () => {
  (cfg.config as any).controlUrl = `http://127.0.0.1:${port}`;
  seen = [];
  await assert.rejects(oa!.activateOnline('not a serial'), (e: any) => e.code === 'bad_key' && /مكتوب غلط/.test(e.messageAr));
  assert.equal(seen.length, 0);

  answer = { status: 409, body: { error: 'activations_used', message: 'All 1 activations are used', message_ar: 'السيريال ده متفعّل على كل الأجهزة المسموحة (1 من 1). لو هتنقله لجهاز جديد، كلّم UPLINKO.' } };
  await assert.rejects(oa!.activateOnline('abcde-fghjk-mnpqr-stvwx'), (e: any) => e.code === 'activations_used' && /كل الأجهزة المسموحة/.test(e.messageAr));
  assert.equal(seen[0].url, '/api/v1/desktop/activate');
  assert.equal(seen[0].body.product, 'retail-os');
  assert.equal(seen[0].body.license_key, 'ABCDE-FGHJK-MNPQR-STVWX', 'sent the way Control stores it');
  assert.match(seen[0].body.challenge, /^[0-9A-Z-]{20,}$/, 'with this PC’s challenge');
  const pending = await db!.pone<any>(`SELECT value FROM platform_settings WHERE key='offline_challenge'`);
  assert.ok(pending?.value?.nonce, 'the nonce is kept so the grant can be checked against it');

  answer = { status: 429, body: { error: 'rate_limited' } };
  await assert.rejects(oa!.activateOnline('ABCDE-FGHJK-MNPQR-STVWX'), (e: any) => e.status === 429 && /استنى ساعة/.test(e.messageAr));
});

test('no answer from Control is said plainly, with the way out', { skip }, async () => {
  (cfg.config as any).controlUrl = 'http://127.0.0.1:9';
  await assert.rejects(oa!.activateOnline('ABCDE-FGHJK-MNPQR-STVWX'), (e: any) => e.code === 'control_unreachable' && /من غير نت/.test(e.messageAr));
});

test('the serial is kept only as a hash, and that is enough to recognise it with no line', { skip }, async () => {
  const serial = 'ABCDE-FGHJK-MNPQR-STVWX';
  await db!.pq(`INSERT INTO platform_settings(key, value) VALUES ('activation', $1) ON CONFLICT (key) DO UPDATE SET value=$1`,
    [JSON.stringify({ key_sha: oa!.serialHash(serial), license_code: 'LIC-000001', customer: 'محمصة الخديو', installation: 'INS-000001', device: 'DEV-000001', at: new Date().toISOString(), how: 'online' })]);
  const stored = JSON.stringify((await db!.pone<any>(`SELECT value FROM platform_settings WHERE key='activation'`))!.value);
  assert.ok(!stored.includes('ABCDE') && !stored.includes('STVWX'), 'the serial itself is nowhere');
  assert.equal(await oa!.isActivationSerial('abcde fghjk mnpqr stvwx'), true);
  assert.equal(await oa!.isActivationSerial('ABCDE-FGHJK-MNPQR-STVWY'), false);
  assert.equal(await oa!.isActivationSerial('nonsense'), false);
});
