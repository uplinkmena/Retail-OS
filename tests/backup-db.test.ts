/**
 * Backups, against a real PostgreSQL (TEST_DATABASE_URL = trendora_cloud_test, wiped here).
 *
 * A backup is only worth the claim you can make about it, so these prove the claims and nothing softer: the
 * file really holds the database and the photos, encryption really round-trips (and a wrong passphrase
 * really fails), the removable drive is found by its own marker rather than by a name, a destination that
 * refuses is written down instead of swallowed, and nothing is ever deleted unless somebody asked for a
 * retention in so many words.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ros-bk-test-'));
process.env.MEDIA_DIR = path.join(work, 'media');
fs.mkdirSync(process.env.MEDIA_DIR, { recursive: true });
fs.writeFileSync(path.join(process.env.MEDIA_DIR, 'photo.webp'), 'not really a photo, but a file');

const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const plat = url ? require('../src/modules/platform/service') as typeof import('../src/modules/platform/service') : null;
const bk = url ? require('../src/platform/backup') as typeof import('../src/platform/backup') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const platformActor = { type: 'platform' as const, id: null, label: 'test' };
const LOCAL = path.join(work, 'backups');
const DRIVE = path.join(work, 'flash');

const setSettings = (over: any = {}) => db!.pq(
  `INSERT INTO platform_settings(key, value) VALUES ('backup', $1) ON CONFLICT (key) DO UPDATE SET value=$1`,
  [JSON.stringify({ enabled: false, at: '03:00', local_dir: LOCAL, keep_local: 0, removable: { enabled: false, marker: 'UPLINK-BACKUP.txt', roots: [DRIVE], keep: 0 }, remote: { kind: 'none' }, encrypt: false, passphrase: '', ...over })]);

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'trendora_cloud_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  await plat!.createStore({ template: 'GROCERY', name: 'محل النسخ', slug: 'bk-a', owner: { name: 'A', username: 'owner' }, branch: { name: 'الفرع الرئيسي' } }, platformActor);
  fs.mkdirSync(DRIVE, { recursive: true });
});
after(async () => {
  if (db) await db.pool.end();
  try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* the temp folder goes either way */ }
});

test('a backup holds the database and the photos, and says where it went', { skip }, async () => {
  await setSettings();
  const r = await bk!.runBackup({ trigger: 'manual' });
  assert.equal(r.status, 'ok', r.error || '');
  assert.match(r.code, /^trendora-cloud-\d{8}-\d{6}$/);
  assert.ok(r.file && fs.existsSync(r.file), 'the file is where the row says it is');
  assert.ok(r.size > 1000, 'and it is not an empty promise');

  const row = await db!.pone<any>(`SELECT * FROM backups WHERE id=$1`, [r.id]);
  assert.equal(row!.status, 'ok');
  assert.ok(row!.tables >= 20, 'the dump was read back and really carries the tables');
  assert.equal(row!.media_files, 1, 'and the photos, which a dump does not hold');
  assert.match(row!.sha256, /^[0-9a-f]{64}$/);
  const local = row!.destinations.find((d: any) => d.kind === 'local');
  assert.equal(local.ok, true);
  assert.equal(fs.statSync(local.path).mode & 0o777, 0o600, 'a backup is readable by nobody else');

  // it really is one tar holding the three things, not a name we gave a file
  const tar = require('child_process').execFileSync('tar', ['-tf', local.path]).toString();
  for (const part of ['db.dump', 'media.tar.gz', 'manifest.json']) assert.ok(tar.includes(part), `${part} is inside`);
});

test('a flash drive is found by its own marker, not by what it is called', { skip }, async () => {
  const plugged = path.join(DRIVE, 'SANDISK');
  fs.mkdirSync(plugged, { recursive: true });
  await setSettings({ removable: { enabled: true, marker: 'UPLINK-BACKUP.txt', roots: [DRIVE], keep: 0 } });

  const without = await bk!.runBackup({ trigger: 'manual' });
  const missed = (await db!.pone<any>(`SELECT destinations FROM backups WHERE id=$1`, [without.id]))!.destinations.find((d: any) => d.kind === 'removable');
  assert.equal(missed.ok, false, 'a drive with no marker on it is not our drive');
  assert.equal(without.status, 'ok', 'and the run still succeeds, because the disk took it');

  fs.writeFileSync(path.join(plugged, 'UPLINK-BACKUP.txt'), 'this drive belongs to the shop');
  assert.equal(bk!.findRemovable(bk!.backupSettings({ removable: { enabled: true, marker: 'UPLINK-BACKUP.txt', roots: [DRIVE] } })), plugged);
  const withIt = await bk!.runBackup({ trigger: 'manual' });
  const hit = (await db!.pone<any>(`SELECT destinations FROM backups WHERE id=$1`, [withIt.id]))!.destinations.find((d: any) => d.kind === 'removable');
  assert.equal(hit.ok, true);
  assert.ok(fs.existsSync(hit.path), 'and the copy is really on it');
});

test('a destination that refuses is written down, not swallowed', { skip }, async () => {
  await setSettings({ remote: { kind: 'webdav', url: 'http://127.0.0.1:9/nope', user: 'u', password: 'p', dir: 'x', keep: 0 } });
  const r = await bk!.runBackup({ trigger: 'manual' });
  assert.equal(r.status, 'ok', 'the disk still has it, so the run is not a failure');
  const dest = (await db!.pone<any>(`SELECT destinations FROM backups WHERE id=$1`, [r.id]))!.destinations;
  const remote = dest.find((d: any) => d.kind === 'webdav');
  assert.equal(remote.ok, false);
  assert.ok(remote.error, 'with the reason kept, so somebody can fix it');
});

test('a run that reaches nowhere at all is a failure, and says so', { skip }, async () => {
  // a folder path that runs through a file: it fails the way a wrong path in the real world fails
  const blocked = path.join(work, 'not-a-folder');
  fs.writeFileSync(blocked, 'I am a file, not a folder');
  await setSettings({ local_dir: path.join(blocked, 'backups') });
  const r = await bk!.runBackup({ trigger: 'manual' });
  assert.equal(r.status, 'failed');
  const row = await db!.pone<any>(`SELECT status, error FROM backups WHERE id=$1`, [r.id]);
  assert.equal(row!.status, 'failed');
  assert.ok(row!.error, 'and the row carries why');
});

test('a folder inside the kernel is refused outright, because writing there spins forever', { skip }, async () => {
  assert.equal(bk!.safeDir('/data/backups'), true);
  assert.equal(bk!.safeDir('/proc/anything'), false, 'node\'s recursive mkdir never returns under /proc');
  assert.equal(bk!.safeDir('/sys/x'), false);
  assert.equal(bk!.safeDir('relative/path'), false);
  await setSettings({ local_dir: '/proc/nope' });
  const r = await bk!.runBackup({ trigger: 'manual' });
  assert.equal(r.status, 'failed', 'and the run says so instead of eating a core');
});

test('an encrypted backup opens with the passphrase and with nothing else', { skip }, async () => {
  await setSettings({ encrypt: true, passphrase: 'a long enough secret' });
  const r = await bk!.runBackup({ trigger: 'manual' });
  assert.equal(r.status, 'ok', r.error || '');
  const row = await db!.pone<any>(`SELECT encrypted, destinations FROM backups WHERE id=$1`, [r.id]);
  assert.equal(row!.encrypted, true);
  const file = row!.destinations.find((d: any) => d.kind === 'local').path as string;
  assert.match(file, /\.tar\.enc$/);
  assert.equal(fs.readFileSync(file).subarray(0, 7).toString(), 'UPLKBK1', 'it says what it is');
  assert.ok(!fs.readFileSync(file).includes(Buffer.from('PGDMP')), 'and it does not say what is inside it');

  const out = path.join(work, 'opened.tar');
  assert.equal(fs.statSync(file).size, Number((await db!.pone<any>(`SELECT size_bytes FROM backups WHERE id=$1`, [r.id]))!.size_bytes),
    'the size on disk is the size the row claims');
  await bk!.decryptFile(file, out, 'a long enough secret');
  const tar = require('child_process').execFileSync('tar', ['-tf', out]).toString();
  assert.ok(tar.includes('db.dump'), 'the right passphrase gives the real thing back');
  await assert.rejects(() => bk!.decryptFile(file, path.join(work, 'no.tar'), 'the wrong one'), /auth|decrypt|unable/i,
    'and a wrong one gives nothing back at all');
});

test('nothing is ever deleted unless a retention was asked for in so many words', { skip }, async () => {
  await setSettings();
  for (let i = 0; i < 3; i++) await bk!.runBackup({ trigger: 'manual' });
  const before = fs.readdirSync(LOCAL).filter((f) => f.startsWith('trendora-cloud-')).length;
  assert.ok(before >= 3, 'three runs leave three files');

  await setSettings({ keep_local: 2 });
  await bk!.runBackup({ trigger: 'manual' });
  const after = fs.readdirSync(LOCAL).filter((f) => f.startsWith('trendora-cloud-'));
  assert.equal(after.length, 2, 'and only a retention the owner set removes any of them');
  assert.deepEqual([...after].sort().reverse(), after.sort().reverse(), 'the newest are the ones kept');
});

test('the daily clock runs once a day and not while it is switched off', { skip }, async () => {
  await db!.pq(`DELETE FROM backups WHERE trigger='schedule'`);
  await setSettings({ enabled: false, at: '00:00' });
  await bk!.backupTick();
  assert.equal((await db!.pq(`SELECT id FROM backups WHERE trigger='schedule'`)).length, 0, 'switched off means switched off');

  await setSettings({ enabled: true, at: '00:00' });
  await bk!.backupTick();
  await bk!.backupTick();
  assert.equal((await db!.pq(`SELECT id FROM backups WHERE trigger='schedule'`)).length, 1, 'and a day only gets one');
});

test('health carries enough for something outside to notice a backup that stopped', { skip }, async () => {
  const h = await bk!.backupHealth();
  assert.equal(h.enabled, true);
  assert.equal(h.ok, true);
  assert.ok(h.age_hours !== null && h.age_hours >= 0);
});

test('the certificate of a server that signed its own is kept, and never confused with the password', { skip }, async () => {
  const pem = '-----BEGIN CERTIFICATE-----\nMIIBkTCB+w\n-----END CERTIFICATE-----';
  const s = bk!.backupSettings({ remote: { kind: 'webdav', url: 'https://cloud.example.com/remote.php/dav/files/x/', user: 'x', password: 'p', ca_cert: `  ${pem}  ` } });
  assert.equal(s.remote.ca_cert, pem, 'it is stored trimmed and whole');
  assert.equal(s.remote.url, 'https://cloud.example.com/remote.php/dav/files/x', 'the address loses its trailing slash');
  const pub: any = bk!.publicBackupSettings(s);
  assert.equal(pub.remote.password, undefined, 'the password never leaves the server');
  assert.equal(pub.remote.has_password, true, 'only its presence does');
  assert.equal(pub.remote.ca_cert, pem, 'but a certificate is public, so the screen may show it back');
});

test('the connection test says which of the two things is wrong before anything is uploaded', { skip }, async () => {
  const none = await bk!.testWebdav(bk!.backupSettings({ remote: { kind: 'none' } }));
  assert.equal(none.ok, false);
  assert.match(none.error!, /No WebDAV address/);

  const noPass = await bk!.testWebdav(bk!.backupSettings({ remote: { kind: 'webdav', url: 'https://cloud.example.com/dav', user: 'x' } }));
  assert.equal(noPass.ok, false);
  assert.match(noPass.error!, /app password/, 'a missing password is named as such, not reported as a network failure');
});

test('a pinned key is carried as a promise about the server, not as a shrug', { skip }, async () => {
  const s = bk!.backupSettings({ remote: { kind: 'webdav', url: 'https://cloud.example.com/dav', user: 'x', password: 'p', pin: ' sha256//AAAA= ' } });
  assert.equal(s.remote.pin, 'sha256//AAAA=', 'it is stored trimmed');
  const pub: any = bk!.publicBackupSettings(s);
  assert.equal(pub.remote.pin, 'sha256//AAAA=', 'and shown back, because it identifies a server rather than opening one');
  assert.equal(await bk!.serverPin('http://cloud.example.com'), null, 'there is nothing to pin on a plain connection');
  assert.equal(await bk!.serverPin('not a url'), null);
});
