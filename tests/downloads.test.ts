/**
 * The page a customer downloads the Windows program from (/download) and the file beside it: only plain names from the folder, a
 * dropped download picks up where it stopped, and the page says plainly when no version is there yet.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { downloadRoutes, byteRange, readLatest, SAFE_NAME, downloadPage, fontFaces } from '../src/platform/downloads';

let dir = '';
let app: FastifyInstance;
const FILE = 'UPLINKO-Retail-OS-Setup-9.9.9.exe';
const BODY = Buffer.from('0123456789abcdefghij');
const SUM = 'a'.repeat(64);

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ros-dl-'));
  fs.writeFileSync(path.join(dir, FILE), BODY);
  fs.writeFileSync(path.join(dir, 'secret.txt'), 'no');
  fs.writeFileSync(path.join(dir, 'latest.json'), JSON.stringify({ version: '9.9.9', file: FILE, size: 1, sha256: SUM, date: '2026-11-08' }));
  app = Fastify();
  await app.register(downloadRoutes, { dir });
  await app.ready();
});
after(async () => { await app?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('the page offers the newest installer with its real size, its version and its fingerprint', async () => {
  const r = await app.inject({ method: 'GET', url: '/download' });
  assert.equal(r.statusCode, 200);
  assert.match(String(r.headers['content-type']), /text\/html/);
  assert.equal(r.headers['cache-control'], 'no-cache');
  assert.match(r.body, /href="\/download\/UPLINKO-Retail-OS-Setup-9\.9\.9\.exe\?k=[0-9a-f]+-[0-9a-f]+"/, 'a link Cloudflare has never kept');
  const viaLink = await app.inject({ method: 'GET', url: `/download/${FILE}?k=${readLatest(dir)!.tag}`, headers: { range: 'bytes=0-3' } });
  assert.equal(viaLink.statusCode, 206);
  assert.equal(viaLink.rawPayload.toString(), '0123');
  assert.ok(r.body.includes('9.9.9') && r.body.includes(SUM));
  assert.ok(r.body.includes('dir="rtl"') && !r.body.includes('<script'), 'Arabic, right to left, and no script on it');
  assert.equal(readLatest(dir)?.size, BODY.length, 'the size is read from the file, not trusted from latest.json');
});

test('the file comes whole, as a download, and a dropped download goes on from where it stopped', async () => {
  const r = await app.inject({ method: 'GET', url: `/download/${FILE}` });
  assert.equal(r.statusCode, 200);
  assert.equal(r.rawPayload.toString(), BODY.toString());
  assert.equal(r.headers['content-length'], String(BODY.length));
  assert.match(String(r.headers['content-disposition']), /attachment; filename="UPLINKO-Retail-OS-Setup-9\.9\.9\.exe"/);
  assert.equal(r.headers['cache-control'], 'private, no-store', 'never kept by Cloudflare, so a resumed download is passed straight through');
  assert.match(String(r.headers.etag), /^"[0-9a-f]+-[0-9a-f]+"$/);
  assert.equal(r.headers['accept-ranges'], 'bytes');
  const rest = await app.inject({ method: 'GET', url: `/download/${FILE}`, headers: { range: 'bytes=10-' } });
  assert.equal(rest.statusCode, 206);
  assert.equal(rest.rawPayload.toString(), 'abcdefghij');
  assert.equal(rest.headers['content-range'], `bytes 10-19/${BODY.length}`);
  const tail = await app.inject({ method: 'GET', url: `/download/${FILE}`, headers: { range: 'bytes=-3' } });
  assert.equal(tail.rawPayload.toString(), 'hij');
  const past = await app.inject({ method: 'GET', url: `/download/${FILE}`, headers: { range: 'bytes=99-' } });
  assert.equal(past.statusCode, 416);
});

test('nothing else in the folder or beside it can be fetched', async () => {
  for (const url of ['/download/secret.txt', '/download/latest.json', '/download/..%2Fsecret.exe', '/download/%2E%2E%2Fx.exe', '/download/missing-1.0.exe', '/download/.hidden.exe']) {
    const r = await app.inject({ method: 'GET', url });
    assert.equal(r.statusCode, 404, url);
  }
  assert.ok(!SAFE_NAME.test('../x.exe') && !SAFE_NAME.test('a/b.exe') && !SAFE_NAME.test('a\\b.exe') && SAFE_NAME.test('UPLINKO-Retail-OS-0.42.0.uplinko'));
});

test('ranges: whole file when none or several are asked, refused outside the file', () => {
  assert.equal(byteRange(undefined, 10), null);
  assert.equal(byteRange('bytes=0-1,4-5', 10), null);
  assert.deepEqual(byteRange('bytes=2-4', 10), { start: 2, end: 4 });
  assert.deepEqual(byteRange('bytes=5-100', 10), { start: 5, end: 9 });
  assert.equal(byteRange('bytes=10-', 10), 'bad');
  assert.equal(byteRange('bytes=-0', 10), 'bad');
});

test('with no version in the folder yet, the page says so and offers no broken button', () => {
  const html = downloadPage(null);
  assert.ok(!html.includes('href="/download/'));
  assert.ok(html.includes('بتترفع دلوقتي'));
  assert.equal(readLatest(path.join(dir, 'nowhere')), null);
});

test('the page wears the app\'s own Arabic face from the build, and does without when there is none', () => {
  const web = fs.mkdtempSync(path.join(os.tmpdir(), 'ros-dl-web-'));
  fs.mkdirSync(path.join(web, 'assets'));
  for (const f of ['ibm-plex-sans-arabic-arabic-400-normal-CyU-ddYS.woff2', 'ibm-plex-sans-arabic-arabic-700-normal-Ab12Cd34.woff2', 'ibm-plex-sans-arabic-latin-400-normal-Xy.woff2']) fs.writeFileSync(path.join(web, 'assets', f), '');
  const css = fontFaces(web);
  assert.match(css, /url\(\/assets\/ibm-plex-sans-arabic-arabic-400-normal-CyU-ddYS\.woff2\)/);
  assert.match(css, /font-weight:700/);
  assert.ok(downloadPage(null, css).includes('Plex Arabic'));
  assert.equal(fontFaces(path.join(web, 'nowhere')), '');
  assert.equal(fontFaces(undefined), '');
  fs.rmSync(web, { recursive: true, force: true });
});
