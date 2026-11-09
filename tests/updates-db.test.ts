/**
 * The Windows program's side of updates, against a pretend UPLINKO Control on a local port.
 *
 * Claims: asking sends who and what this copy is (never the shop's books) and reports the last install once; an offer comes down
 * in the background, resumes after a cut line from where it stopped, is checked against the announced hash and the program's
 * keys, and waits on disk with an order for the next start of the PC; «حدّث دلوقتي» rewrites that order and starts the task;
 * what the updater leaves behind is read once, and a version that failed here is never queued again by itself; a version Control
 * took back is dropped even after it came down; a file opened by the owner is held to the same checks; nothing older is accepted.
 */
import { test, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import http from 'node:http';
import { Readable } from 'node:stream';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.EDITION = 'desktop';
const fs = require('fs'), os = require('os'), nodePath = require('path');
const updDir = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'upd-db-'));
process.env.UPDATES_DIR = updDir;

let port = 0;
const srv = { checks: [] as any[], offer: null as any, withdrawn: [] as string[], file: '', cutAt: 0, ranges: [] as string[], status: 200 };
const server = http.createServer(async (req, res) => {
  if (req.url === '/api/v1/updates/check' && req.method === 'POST') {
    let b = ''; for await (const c of req) b += c;
    srv.checks.push(JSON.parse(b));
    res.statusCode = srv.status;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ update: srv.offer, withdrawn: srv.withdrawn, check_hours: 12 }));
    return;
  }
  if (req.url?.startsWith('/api/v1/updates/download/')) {
    const all: Buffer = fs.readFileSync(srv.file);
    const m = /bytes=(\d+)-/.exec(String(req.headers.range || ''));
    srv.ranges.push(String(req.headers.range || ''));
    const from = m ? Number(m[1]) : 0;
    res.statusCode = m ? 206 : 200;
    res.setHeader('content-length', String(all.length - from));
    if (srv.cutAt && !m) { res.write(all.subarray(0, srv.cutAt)); setTimeout(() => res.destroy(), 50); return; }
    res.end(all.subarray(from));
    return;
  }
  res.statusCode = 404; res.end('{}');
});

const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const cfg = require('../src/config') as typeof import('../src/config');
const up = url ? require('../src/platform/updates') as typeof import('../src/platform/updates') : null;
const fmt = require('../src/updater/format') as typeof import('../src/updater/format');
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const KID = 'test-upd-db';
const bump = (v: string, n = 1) => { const p = v.split('.').map(Number); p[2] += n; return p.join('.'); };
const NEXT = bump(cfg.VERSION), LATER = bump(cfg.VERSION, 2);

function makeFile(version: string, minFrom = cfg.VERSION): { file: string; sha: string; size: number } {
  const app = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'upd-db-app-'));
  fs.mkdirSync(nodePath.join(app, 'dist'), { recursive: true });
  fs.writeFileSync(nodePath.join(app, 'dist', 'index.js'), `// ${version}`);
  // something big enough that a cut in the middle means something
  fs.writeFileSync(nodePath.join(app, 'dist', 'big.js'), require('crypto').randomBytes(300 * 1024).toString('base64'));
  fs.writeFileSync(nodePath.join(app, 'package.json'), JSON.stringify({ version }));
  const out = nodePath.join(fs.mkdtempSync(nodePath.join(os.tmpdir(), 'upd-db-out-')), `x-${version}.uplinko`);
  fmt.pack({ appDir: app, out, version, minFrom, node: process.versions.node, notes: [`نسخة ${version}`], withModules: true, modulesSha: '',
    key: { kid: KID, privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() } });
  const buf = fs.readFileSync(out);
  return { file: out, sha: require('crypto').createHash('sha256').update(buf).digest('hex'), size: buf.length };
}
const offerFor = (f: { sha: string; size: number }, version: string) => ({ version, sha256: f.sha, size: f.size, url: `/api/v1/updates/download/${version}`, notes: [`نسخة ${version}`], published_at: new Date().toISOString(), min_from: cfg.VERSION });
const pendingNow = () => { try { return JSON.parse(fs.readFileSync(nodePath.join(updDir, 'pending.json'), 'utf8')); } catch { return null; } };
async function settle() { await up!.downloadSettled(); return up!.updatesView(); }

before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  port = (server.address() as any).port;
  (cfg.config as any).updateUrl = `http://127.0.0.1:${port}`;
  if (!db) return;
  await db.migrate();
  await db.pool.query(`DELETE FROM platform_settings WHERE key='updates'`);
  up!.trustKeysForTests({ [KID]: publicKey.export({ type: 'spki', format: 'pem' }).toString() });
});
after(async () => { server.close(); if (db) { await db.pool.query(`DELETE FROM platform_settings WHERE key='updates'`); await db.pool.end(); } });

test('an offer comes down after a cut line, checked, and waits for the next start of the PC', { skip }, async () => {
  const f = makeFile(NEXT);
  srv.file = f.file; srv.offer = offerFor(f, NEXT); srv.cutAt = 100 * 1024;
  await up!.checkNow();
  const sent = srv.checks.at(-1);
  assert.equal(sent.product, 'retail-os');
  assert.equal(sent.version, cfg.VERSION);
  assert.ok(sent.install_id !== undefined && !('sales' in sent) && !('customers' in sent));
  let v = await up!.updatesView();
  assert.equal(v.offer?.version, NEXT);

  up!.startDownload();
  v = await settle();
  assert.ok(v.download?.error, 'the first try was cut in the middle');
  assert.equal(v.staged, null);
  srv.cutAt = 0;
  up!.startDownload();
  v = await settle();
  assert.equal(v.staged?.version, NEXT, JSON.stringify(v.download));
  assert.match(srv.ranges.at(-1)!, /^bytes=\d+-$/, 'the second try asked only for the rest');
  assert.equal(pendingNow()?.reason, 'next_start');
  assert.equal(pendingNow()?.version, NEXT);
});

test('«حدّث دلوقتي» rewrites the order and starts the task; the updater’s answer is read once and reported once', { skip }, async () => {
  let asked = 0;
  up!.setInstallRunner(async () => { asked += 1; });
  const r = await up!.installNow('now', 'owner');
  assert.equal(r.version, NEXT);
  assert.equal(asked, 1);
  assert.equal(pendingNow()?.reason, 'now');
  assert.equal((await up!.updatesView()).installing?.version, NEXT);

  // what the updater leaves when the new version would not start
  fs.writeFileSync(nodePath.join(updDir, 'result.json'), JSON.stringify({ id: 'r-1', from: cfg.VERSION, to: NEXT, ok: false, rolled_back: true, db_restored: true, stage: 'start', reason: 'x', reason_ar: 'رجّعنا', started_at: new Date().toISOString(), finished_at: new Date().toISOString(), took_s: 70 }));
  fs.rmSync(nodePath.join(updDir, 'pending.json'), { force: true });
  // the page asking is enough: no minute's tick needed before «التحديث شغال» goes away (Windows test 3)
  const v = await up!.updatesView();
  await up!.ingestResult();
  assert.equal(v.installing, null);
  assert.equal(v.last_result?.ok, false);
  assert.equal(v.staged?.failed_before, true);

  srv.offer = null;
  await up!.checkNow();
  assert.equal(srv.checks.at(-1).result?.id, 'r-1');
  await up!.checkNow();
  assert.equal(srv.checks.at(-1).result, null, 'told once');
});

test('a version that failed here is not queued again by itself, even when it comes again', { skip }, async () => {
  const again = makeFile(NEXT);
  const st = await up!.receiveFile(Readable.from(fs.readFileSync(again.file)));
  assert.equal(st.version, NEXT);
  assert.equal(pendingNow(), null, 'no order for the next start: the owner decides');
});

test('a newer offer replaces what waits; one Control takes back is dropped even after it came down', { skip }, async () => {
  const f = makeFile(LATER);
  srv.file = f.file; srv.offer = offerFor(f, LATER);
  await up!.checkNow();
  up!.startDownload();
  let v = await settle();
  assert.equal(v.staged?.version, LATER);
  assert.deepEqual(fs.readdirSync(nodePath.join(updDir, 'staged')), [`UPLINKO-Retail-OS-${LATER}.uplinko`]);
  srv.offer = null; srv.withdrawn = [LATER];
  await up!.checkNow();
  v = await up!.updatesView();
  assert.equal(v.staged, null);
  assert.equal(pendingNow(), null);
  srv.withdrawn = [];
});

test('a file opened by the owner is held to the same checks: signed, whole, newer', { skip }, async () => {
  const other = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const app = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'upd-db-x-'));
  fs.mkdirSync(nodePath.join(app, 'dist')); fs.writeFileSync(nodePath.join(app, 'dist', 'index.js'), '//'); fs.writeFileSync(nodePath.join(app, 'package.json'), '{}');
  const forged = nodePath.join(app, '..', 'forged.uplinko');
  fmt.pack({ appDir: app, out: forged, version: LATER, minFrom: cfg.VERSION, node: process.versions.node, notes: [], withModules: true, modulesSha: '', key: { kid: KID, privateKeyPem: other } });
  await assert.rejects(up!.receiveFile(Readable.from(fs.readFileSync(forged))), (e: any) => e.code === 'bad_signature');
  const older = makeFile(cfg.VERSION, '0.0.1');
  await assert.rejects(up!.receiveFile(Readable.from(fs.readFileSync(older.file))), (e: any) => e.code === 'not_newer' && /مفيش حاجة تتحدّث/.test(e.messageAr));
  await assert.rejects(up!.receiveFile(Readable.from(Buffer.from('hello'))), (e: any) => e.code === 'format');
  assert.equal(fs.readdirSync(nodePath.join(updDir, 'incoming')).length, 0, 'nothing refused is left lying around');
});

test('a line that does not answer is said plainly, and asked again later by itself', { skip }, async () => {
  srv.status = 500;
  await assert.rejects(up!.checkNow(), (e: any) => e.code === 'update_check_failed' && /هنحاول تاني/.test(e.messageAr));
  const v = await up!.updatesView();
  assert.equal(v.last_check?.ok, false);
  assert.ok(Date.parse(v.next_check_at!) > Date.now() + 3600000);
  srv.status = 200;
});

test('the night install waits for a shop where nobody has done anything for a while', { skip }, () => {
  // the clock is pinned to 2:55 so the check does not depend on when the suite runs
  const at3 = new Date(); at3.setHours(3, 0, 0, 0);
  mock.timers.enable({ apis: ['Date'], now: at3.getTime() - 5 * 60000 });
  try { up!.noteActivity(); } finally { mock.timers.reset(); }
  assert.equal(up!.quietNight(new Date(at3.getTime())), false, 'somebody just did something');
  assert.equal(up!.quietNight(new Date(at3.getTime() + 3600000)), true, 'an hour later the shop is quiet');
  const noon = new Date(); noon.setHours(12, 0, 0, 0);
  assert.equal(up!.quietNight(new Date(noon.getTime() + 86400000)), false, 'never at noon');
});
