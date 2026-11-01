/**
 * Reading a code that the Control Center's «بدون إنترنت» page issued, on a till that has never been on the line.
 *
 * What makes it possible is a file that travels with the build (control-keys.json: the Control Center's public keys). The claims
 * worth proving: with the file the code is read and says what it grants; without it the refusal names the cause instead of
 * calling the code wrong; a code signed by a key the build does not carry is refused as not UPLINKO's; and what the database
 * learns later is added to what shipped, never swapped for it.
 *
 * The encoder below is the Control Center's, copied — the till's own file only reads.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'crypto';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
delete process.env.CONTROL_KEYS_FILE;

const fs = require('fs'), os = require('os'), nodePath = require('path');
const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const oa = url ? require('../src/platform/offline-activation') as typeof import('../src/platform/offline-activation') : null;
const cc = url ? require('../src/platform/control-center') as typeof import('../src/platform/control-center') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const INF = 0xffffffff;
function encode32(buf: Buffer): string {
  let bits = 0, acc = 0, out = '';
  for (const b of buf) { acc = (acc << 8) | b; bits += 8; while (bits >= 5) { out += B32[(acc >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits) out += B32[(acc << (5 - bits)) & 31];
  return out;
}
function crc16(buf: Buffer): number {
  let c = 0xffff;
  for (const b of buf) { c ^= b << 8; for (let i = 0; i < 8; i++) c = (c & 0x8000) ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff; }
  return c;
}
function varint(n: number): Buffer {
  const out: number[] = [];
  for (;;) { const b = n % 128; n = Math.floor(n / 128); if (n) out.push(b | 0x80); else { out.push(b); break; } }
  return Buffer.from(out);
}

/** A grant as the Control Center cuts it: version, key byte, flags, licence, machine, nonce, end day, grace, five limits, signature, checksum. */
function grant(o: { kid: string; key: any; fp: Buffer; limits?: (number | null)[] }): string {
  const kidByte = createHash('sha256').update(o.kid).digest()[0];
  const limits = o.limits || [null, null, null, null, null];
  const signed = Buffer.concat([
    Buffer.from([1, kidByte, 0]), Buffer.from('a1b2c3d4', 'hex'), o.fp, Buffer.alloc(6, 7),
    varint(0), varint(14), ...limits.map((l) => varint(l === null ? INF : l)),
  ]);
  const body = Buffer.concat([signed, sign(null, Buffer.concat([Buffer.from('UCA1'), signed]), o.key)]);
  const crc = Buffer.alloc(2); crc.writeUInt16BE(crc16(body));
  return (encode32(Buffer.concat([body, crc])).match(/.{1,5}/g) || []).join('-');
}

const pem = (k: any) => k.export({ type: 'spki', format: 'pem' }).toString();
/** A control-keys.json in a folder of its own, shaped like what the Control Center publishes. */
function keysFile(entries: Record<string, any>): string {
  const f = nodePath.join(fs.mkdtempSync(nodePath.join(os.tmpdir(), 'ros-cckeys-')), 'control-keys.json');
  fs.writeFileSync(f, JSON.stringify({ active: Object.keys(entries)[0], algorithm: 'Ed25519', keys: Object.entries(entries).map(([kid, k]) => ({ kid, public_key: pem(k) })) }));
  return f;
}

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
});
after(async () => { delete process.env.CONTROL_KEYS_FILE; if (db) await db.pool.end(); });

test('a code signed by a key that shipped with the build is read, with no line to the Control Center', { skip }, async () => {
  const k = generateKeyPairSync('ed25519');
  process.env.CONTROL_KEYS_FILE = keysFile({ 'ktest-1': k.publicKey });
  const g = await oa!.readGrant(grant({ kid: 'ktest-1', key: k.privateKey, fp: await oa!.machineDigest(), limits: [5, null, 2, null, null] }), { requireNonce: false });
  assert.equal(g.kid, 'ktest-1');
  assert.equal(g.lic, 'a1b2c3d4');
  assert.equal(g.until, null, 'no end date: a lifetime licence');
  assert.equal(g.limits.users, 5);
  assert.equal(g.limits.devices, null, 'no ceiling stays no ceiling');
  assert.equal(g.limits.branches, 2);
});

test('without the file the refusal says why, instead of calling the code wrong', { skip }, async () => {
  const k = generateKeyPairSync('ed25519');
  process.env.CONTROL_KEYS_FILE = nodePath.join(os.tmpdir(), 'ros-no-such-folder', 'control-keys.json');
  const code = grant({ kid: 'ktest-1', key: k.privateKey, fp: await oa!.machineDigest() });
  await assert.rejects(oa!.readGrant(code, { requireNonce: false }), (e: any) => e.code === 'no_keys' && /holds no UPLINKO public key/.test(e.message));
});

test('a code signed by a key the build does not carry is refused as not UPLINKO\'s', { skip }, async () => {
  const shipped = generateKeyPairSync('ed25519'), stranger = generateKeyPairSync('ed25519');
  process.env.CONTROL_KEYS_FILE = keysFile({ 'ktest-1': shipped.publicKey });
  const code = grant({ kid: 'ktest-1', key: stranger.privateKey, fp: await oa!.machineDigest() });
  await assert.rejects(oa!.readGrant(code, { requireNonce: false }), (e: any) => e.code === 'bad_signature');
});

test('keys learned from the Control Center later are added to the shipped ones, never swapped for them', { skip }, async () => {
  const a = generateKeyPairSync('ed25519'), b = generateKeyPairSync('ed25519');
  process.env.CONTROL_KEYS_FILE = keysFile({ 'kship-1': a.publicKey });
  await db!.pool.query(`INSERT INTO platform_settings(key, value) VALUES ('cc_keys', $1) ON CONFLICT (key) DO UPDATE SET value=$1`,
    [JSON.stringify({ keys: { 'klater-2': pem(b.publicKey) }, at: new Date().toISOString() })]);
  assert.deepEqual(Object.keys(await cc!.ccKeys()).sort(), ['klater-2', 'kship-1'], 'both are there: the one that shipped and the one learned later');
});
