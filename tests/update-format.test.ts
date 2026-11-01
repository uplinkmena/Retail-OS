/**
 * The update file: what a shop's PC accepts and what it refuses.
 *
 * Claims: a file packed and signed here is read back whole, with the program's files and nothing else (never the licence keys of
 * the build it came from); a file signed by a key the program does not carry, a manifest edited after signing, a payload damaged
 * in transit, a truncated download and a file that is not an update at all are each refused with their own reason, before
 * anything is unpacked; and a signed file that names a place outside the program is refused while unpacking.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { cmpVersion, extract, MAGIC, pack, safeEntryName, verifyFile } from '../src/updater/format';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const KID = 'test-key-1';
const PRIV = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const KEYS = { [KID]: publicKey.export({ type: 'spki', format: 'pem' }).toString() };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'upd-fmt-'));

function appDir(version = '1.2.3'): string {
  const d = tmp();
  const put = (rel: string, body: string) => { fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true }); fs.writeFileSync(path.join(d, rel), body); };
  put('package.json', JSON.stringify({ name: 'x', version }));
  put('dist/index.js', 'console.log("hi")');
  put('dist/updater/apply.js', '// updater');
  put('migrations/001_core.sql', 'SELECT 1;');
  put('web/dist/index.html', '<!doctype html><title>مرحبا</title>');
  put('node_modules/left-pad/index.js', 'module.exports = 1');
  put('license-keys.pem', 'THE BUILD’S OWN');
  return d;
}
const packed = (o: Partial<Parameters<typeof pack>[0]> = {}) => {
  const out = path.join(tmp(), 'x.uplinko');
  const m = pack({ appDir: appDir(), out, version: '1.2.3', minFrom: '1.0.0', node: '22.23.4', notes: ['حاجة جديدة', '  ', 'وحاجة كمان'],
    withModules: true, modulesSha: 'ab'.repeat(32), key: { kid: KID, privateKeyPem: PRIV }, ...o });
  return { out, m };
};

test('a signed file is read back whole: the program files, the notes, never the build’s licence keys', async () => {
  const { out, m } = packed();
  assert.equal(m.version, '1.2.3');
  assert.deepEqual(m.notes, ['حاجة جديدة', 'وحاجة كمان']);
  const v = await verifyFile(out, KEYS);
  assert.equal(v.manifest.version, '1.2.3');
  assert.equal(v.kid, KID);
  assert.equal(v.sha256, createHash('sha256').update(fs.readFileSync(out)).digest('hex'));
  const dest = tmp();
  const r = await extract(out, v.payloadOffset, (name) => path.join(dest, name));
  assert.equal(r.files, m.files);
  assert.equal(fs.readFileSync(path.join(dest, 'app/web/dist/index.html'), 'utf8'), '<!doctype html><title>مرحبا</title>');
  assert.equal(fs.readFileSync(path.join(dest, 'app/node_modules/left-pad/index.js'), 'utf8'), 'module.exports = 1');
  assert.ok(!fs.existsSync(path.join(dest, 'app/license-keys.pem')), 'a build’s licence keys never travel in an update');
});

test('without node_modules the file says so, and carries none', async () => {
  const { out, m } = packed({ withModules: false });
  assert.equal(m.has_modules, false);
  const v = await verifyFile(out, KEYS);
  const dest = tmp();
  await extract(out, v.payloadOffset, (name) => path.join(dest, name));
  assert.ok(!fs.existsSync(path.join(dest, 'app/node_modules')));
  assert.ok(fs.existsSync(path.join(dest, 'app/dist/index.js')));
});

test('refused, each for its own reason: another key, an edited manifest, a damaged or cut payload, not an update at all', async () => {
  const { out } = packed();
  const other = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString();
  await assert.rejects(verifyFile(out, { 'someone-else': other }), (e: any) => e.code === 'unknown_key' && /UPLINKO/.test(e.messageAr));
  await assert.rejects(verifyFile(out, { [KID]: other }), (e: any) => e.code === 'bad_signature');

  const buf = fs.readFileSync(out);
  const edited = Buffer.from(buf.toString('latin1').replace('"version":"1.2.3"', '"version":"9.2.3"'), 'latin1');
  fs.writeFileSync(out + '.edited', edited);
  await assert.rejects(verifyFile(out + '.edited', KEYS), (e: any) => e.code === 'bad_signature');

  const damaged = Buffer.from(buf); damaged[damaged.length - 10] ^= 0xff;
  fs.writeFileSync(out + '.damaged', damaged);
  await assert.rejects(verifyFile(out + '.damaged', KEYS), (e: any) => e.code === 'corrupt' && /نزّله تاني/.test(e.messageAr));

  fs.writeFileSync(out + '.cut', buf.subarray(0, buf.length - 100));
  await assert.rejects(verifyFile(out + '.cut', KEYS), (e: any) => e.code === 'corrupt');

  fs.writeFileSync(out + '.zip', Buffer.from('PK\x03\x04 not an update'));
  await assert.rejects(verifyFile(out + '.zip', KEYS), (e: any) => e.code === 'format');
});

test('names: only the program’s own folders, nothing Windows would read twice', () => {
  for (const ok of ['app/dist/index.js', 'app/node_modules/@img/sharp-win32-x64/lib/sharp-win32-x64.node', 'app/web/dist/assets/a-1b2C.js', 'launcher/UPLINKO.exe', 'app/.modules-sha2']) {
    assert.ok(safeEntryName(ok), ok);
  }
  for (const bad of ['../x', 'app/../setup/install.ps1', 'app/a/../../b', '/app/x', 'C:/Windows/x', 'app\\x', 'app/x:stream', 'app/con', 'app/aux.js',
    'app/x.', 'app/x ', 'launcher/other.exe', 'setup/install.ps1', 'app', 'app/', 'app//x', 'pgsql/bin/psql.exe']) {
    assert.ok(!safeEntryName(bad), bad);
  }
});

test('a signed file that names a place outside the program is refused while unpacking', async () => {
  // a hand-made payload, signed with the right key, so only the name check stands in its way
  const name = Buffer.from('app/../../evil.txt');
  const h = Buffer.alloc(3); h[0] = 0x46; h.writeUInt16BE(name.length, 1);
  const size = Buffer.alloc(4); size.writeUInt32BE(4, 0);
  const payload = zlib.gzipSync(Buffer.concat([h, name, size, Buffer.from('evil'), Buffer.from('Z')]));
  const manifest = { product: 'retail-os', version: '1.2.3', min_from: '1.0.0', built_at: 'x', node: '22.23.4', payload_sha256: createHash('sha256').update(payload).digest('hex'),
    payload_size: payload.length, files: 1, unpacked_size: 4, has_modules: true, modules_sha: '', launcher: false, notes: [] };
  const line = JSON.stringify(manifest);
  const sig = sign(null, Buffer.from(`${MAGIC}\n${line}`), privateKey).toString('base64');
  const file = path.join(tmp(), 'evil.uplinko');
  fs.writeFileSync(file, Buffer.concat([Buffer.from(`${MAGIC}\n${line}\nsig:${KID}:${sig}\n`), payload]));
  const v = await verifyFile(file, KEYS);
  const dest = tmp();
  await assert.rejects(extract(file, v.payloadOffset, (n) => path.join(dest, n)), (e: any) => e.code === 'bad_name');
  assert.ok(!fs.existsSync(path.join(dest, '..', 'evil.txt')));
});

test('versions compare as numbers', () => {
  assert.equal(cmpVersion('0.36.10', '0.36.9'), 1);
  assert.equal(cmpVersion('0.36.0', '0.36.0'), 0);
  assert.equal(cmpVersion('0.35.2', '0.36.0'), -1);
  assert.equal(cmpVersion('1.0.0', '0.99.99'), 1);
});
