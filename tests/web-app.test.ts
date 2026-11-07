/**
 * The white screen after an update: a page kept from the version before asked for scripts the new version no longer has, and got
 * the web page instead. These are the rules that stop it: index.html is always checked with the server, the hashed files are kept,
 * and a missing script is a plain 404.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { registerWebApp, cacheRule, buildOf, readBuild } from '../src/platform/web-app';

let dir = '';
let app: FastifyInstance;
const INDEX = '<!doctype html><html><head><script type="module" crossorigin src="/assets/index-Q1VQRGhJ.js"></script></head><body><div id="app"></div></body></html>';

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ros-web-'));
  fs.mkdirSync(path.join(dir, 'assets'));
  fs.mkdirSync(path.join(dir, 'icons'));
  fs.writeFileSync(path.join(dir, 'index.html'), INDEX);
  fs.writeFileSync(path.join(dir, 'assets', 'index-Q1VQRGhJ.js'), 'console.log(1)');
  fs.writeFileSync(path.join(dir, 'assets', 'Pos-DVo5G90Z.js'), 'export default 1');
  fs.writeFileSync(path.join(dir, 'icons', 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  fs.writeFileSync(path.join(dir, 'sw.js'), 'self.addEventListener("fetch", () => {})');
  app = Fastify();
  await registerWebApp(app, dir);
  await app.ready();
});
after(async () => { await app?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('every screen address answers with index.html that must be checked with the server first', async () => {
  for (const url of ['/', '/pos', '/products?x=1', '/s/hager']) {
    const r = await app.inject({ method: 'GET', url });
    assert.equal(r.statusCode, 200, url);
    assert.match(String(r.headers['content-type']), /text\/html/, url);
    assert.equal(r.headers['cache-control'], 'no-cache', `${url} must never be kept without asking`);
    assert.ok(r.body.includes('index-Q1VQRGhJ'), url);
  }
});

test('index.html asked for by name is checked with the server too, and a repeat costs a 304', async () => {
  const r = await app.inject({ method: 'GET', url: '/index.html' });
  assert.equal(r.headers['cache-control'], 'no-cache');
  const tag = r.headers.etag as string;
  assert.ok(tag, 'an ETag, so the check is cheap');
  const again = await app.inject({ method: 'GET', url: '/index.html', headers: { 'if-none-match': tag } });
  assert.equal(again.statusCode, 304);
});

test('hashed files are kept for a year; a missing one is a 404 and never the web page', async () => {
  const js = await app.inject({ method: 'GET', url: '/assets/Pos-DVo5G90Z.js' });
  assert.equal(js.statusCode, 200);
  assert.match(String(js.headers['content-type']), /javascript/);
  assert.equal(js.headers['cache-control'], 'public, max-age=31536000, immutable');

  const old = await app.inject({ method: 'GET', url: '/assets/Pos-DaEgbEfn.js' });
  assert.equal(old.statusCode, 404, 'a script of the version before');
  assert.doesNotMatch(String(old.headers['content-type']), /html/);
  assert.equal(old.headers['cache-control'], 'no-store');
  assert.ok(!old.body.includes('<html'), 'not the web page');
});

test('the service worker is checked every time; other files keep an hour; the API and media are never the web page', async () => {
  assert.equal((await app.inject({ method: 'GET', url: '/sw.js' })).headers['cache-control'], 'no-cache');
  assert.equal((await app.inject({ method: 'GET', url: '/icons/icon.svg' })).headers['cache-control'], 'public, max-age=3600');
  for (const url of ['/api/v1/nothing', '/media/x.webp']) {
    const r = await app.inject({ method: 'GET', url });
    assert.equal(r.statusCode, 404, url);
    assert.match(String(r.headers['content-type']), /json/, url);
  }
  assert.equal((await app.inject({ method: 'POST', url: '/pos' })).statusCode, 404);
});

test('the rules by path, and the build name read from index.html', () => {
  assert.equal(cacheRule('assets/index-abc.css'), 'public, max-age=31536000, immutable');
  assert.equal(cacheRule('/index.html'), 'no-cache');
  assert.equal(cacheRule('app.webmanifest'), 'no-cache');
  assert.equal(cacheRule('brand/icon/sm.webp'), 'public, max-age=3600');
  assert.equal(buildOf(INDEX), 'index-Q1VQRGhJ');
  assert.equal(buildOf('<script type="module" src="/src/app/main.ts"></script>'), null, 'the dev server has no build');
  assert.equal(readBuild(dir), 'index-Q1VQRGhJ');
  assert.equal(readBuild(path.join(dir, 'nowhere')), null);
});
