/**
 * Where a backup goes on the shop's own PC, chosen by the owner.
 *
 * Claims: a place is refused for a reason the owner can read when it is the photos folder, the database folder, under Windows or
 * not a full path, and accepted (and made) when it is a folder we can write; a drive and a folder name make the folder; a chosen
 * place that is not there when the backup runs (a flash drive left at home) does not cost the night's backup: the copy goes to
 * the program's own folder and the row says so; the screen's view names the drive the place is on, the last copy and where it
 * landed; marking a drive means the backup is copied there too.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.EDITION = 'desktop';
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ros-bkp-'));
process.env.MEDIA_DIR = path.join(work, 'data', 'media');
process.env.BACKUP_DIR = path.join(work, 'data', 'backups');
fs.mkdirSync(process.env.MEDIA_DIR, { recursive: true });
fs.writeFileSync(path.join(process.env.MEDIA_DIR, 'photo.webp'), 'a photo');
const FLASH = path.join(work, 'flash');   // a flash drive, plugged in
// a drive that was taken home: a folder under a FILE cannot be made, the way a folder under a missing drive letter cannot
const GONE = path.join(work, 'gone', 'UPLINKO Backups');

const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const plat = url ? require('../src/modules/platform/service') as typeof import('../src/modules/platform/service') : null;
const bk = url ? require('../src/platform/backup') as typeof import('../src/platform/backup') : null;
const places = require('../src/platform/backup-places') as typeof import('../src/platform/backup-places');
const owner = url ? require('../src/modules/platform/backup-owner-routes') as typeof import('../src/modules/platform/backup-owner-routes') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const platformActor = { type: 'platform' as const, id: null, label: 'test' };
const setSettings = (over: any = {}) => db!.pq(
  `INSERT INTO platform_settings(key, value) VALUES ('backup', $1) ON CONFLICT (key) DO UPDATE SET value=$1`,
  [JSON.stringify({ enabled: true, at: '11:00', local_dir: process.env.BACKUP_DIR, keep_local: 0, removable: { enabled: true, marker: 'UPLINK-BACKUP.txt', roots: [FLASH], keep: 0 }, remote: { kind: 'none' }, encrypt: false, passphrase: '', ...over })]);

before(async () => {
  fs.mkdirSync(FLASH, { recursive: true });
  fs.writeFileSync(path.join(work, 'gone'), 'the drive is not here');
  // the pretend PC: Windows' own drive, a second disk, and a flash drive
  places.setDriveLister(async (marker) => [
    { root: path.join(work, 'c') + path.sep, label: '', kind: 'fixed', free: 50e9, total: 240e9, marked: false, system: true },
    { root: path.join(work, 'd') + path.sep, label: 'بيانات', kind: 'fixed', free: 400e9, total: 1000e9, marked: false, system: false },
    { root: FLASH + path.sep, label: 'KINGSTON', kind: 'removable', free: 14e9, total: 16e9, marked: fs.existsSync(path.join(FLASH, marker)), system: false },
  ]);
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  await plat!.createStore({ template: 'GROCERY', name: 'محل النسخ', slug: 'bkp-a', owner: { name: 'A', username: 'owner' }, branch: { name: 'الفرع الرئيسي' } }, platformActor);
});
after(async () => {
  if (db) await db.pool.end();
  try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* goes either way */ }
});

test('on the shop’s PC a backup is on from the first day, until somebody says otherwise', { skip }, () => {
  const fresh = bk!.backupSettings(undefined);
  assert.equal(fresh.enabled, true);
  assert.equal(fresh.at, '11:00');
  assert.equal(fresh.removable.enabled, true);
  assert.equal(bk!.backupSettings({ enabled: false, at: '09:30' }).enabled, false, 'a saved choice is kept');
  assert.equal(bk!.backupSettings({ enabled: true }).removable.enabled, true, 'a row that never mentioned the flash drive keeps the default');
});

test('a saved path to the program’s own backups folder follows the data when it moves; a place the owner picked stays', { skip }, () => {
  const own = process.env.BACKUP_DIR!;
  // the data moved off C: (or to another drive): the old default, saved by a «احفظ», must not bring the old folder back
  assert.equal(bk!.backupSettings({ enabled: true, local_dir: 'C:\\ProgramData\\UPLINKO\\RetailOS\\backups' }).local_dir, own);
  assert.equal(bk!.backupSettings({ enabled: true, local_dir: 'D:\\UPLINKO\\Retail OS Data\\backups' }).local_dir, own);
  assert.equal(bk!.backupSettings({ enabled: true, local_dir: 'E:\\Shop\\Retail OS Data\\backups\\' }).local_dir, own);
  assert.equal(bk!.backupSettings({ enabled: true, local_dir: 'D:\\UPLINKO Backups' }).local_dir, 'D:\\UPLINKO Backups', 'a place the owner picked is the owner’s');
  assert.equal(bk!.backupSettings({ enabled: true, local_dir: 'F:\\Retail OS Data\\backups\\old' }).local_dir, 'F:\\Retail OS Data\\backups\\old');
});

test('a place is refused for a reason the owner can read, or made and proven writable', () => {
  assert.match(places.placeProblem('backups')!, /مكان كامل/);
  assert.match(places.placeProblem(path.join(process.env.MEDIA_DIR!, 'x'))!, /صور/);
  assert.match(places.placeProblem(path.join(work, 'data', 'pgdata', 'x'))!, /قاعدة البيانات/);
  assert.equal(places.placeProblem(path.join(work, 'd', 'UPLINKO Backups')), null);
  const made = path.join(work, 'd', 'UPLINKO Backups');
  const r = places.tryPlace(made);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(fs.existsSync(made) && fs.statSync(made).isDirectory(), 'the folder was made');
  assert.equal(fs.readdirSync(made).length, 0, 'and nothing was left in it');
  const bad = places.tryPlace(GONE);
  assert.equal(bad.ok, false, 'a folder under a file cannot be made');
  assert.ok(!bad.ok && /مش موجود|مقدرناش/.test(bad.error_ar), (bad as any).error_ar);
  assert.equal(places.placeFor('D:\\', 'UPLINKO Backups'), path.join('D:\\', 'UPLINKO Backups'));
  assert.equal(places.placeFor('/media/flash', ''), '/media/flash');
});

test('a chosen place that is away tonight does not cost the backup: the copy goes to the program’s folder and says so', { skip }, async () => {
  await setSettings({ local_dir: GONE });
  const r = await bk!.runBackup({ trigger: 'schedule' });
  assert.equal(r.status, 'ok', r.error || '');
  const local = r.destinations.find((d: any) => d.kind === 'local');
  assert.equal(local.ok, true);
  assert.equal(local.fallback, true);
  assert.equal(local.wanted, GONE);
  assert.ok(local.path.startsWith(process.env.BACKUP_DIR!), `landed in the program’s own folder: ${local.path}`);
  assert.ok(fs.existsSync(local.path));
  const view = await owner!.backupView();
  assert.equal(view.last!.ok, true);
  assert.equal(view.last!.fallback, true);
  assert.equal(view.last!.wanted, GONE);
  assert.equal(view.place.ok, false, 'the screen says the chosen place is not there');
});

test('the owner’s view: the drive the place is on, the flash drive it is also copied to', { skip }, async () => {
  const dir = path.join(FLASH, 'UPLINKO Backups');
  await setSettings({ local_dir: dir });
  fs.writeFileSync(path.join(FLASH, 'UPLINK-BACKUP.txt'), 'marker');
  const r = await bk!.runBackup({ trigger: 'manual' });
  assert.equal(r.status, 'ok', r.error || '');
  const view = await owner!.backupView();
  assert.equal(view.dir, dir);
  assert.equal(view.on_drive, FLASH + path.sep);
  assert.equal(view.drives.length, 3);
  assert.equal(view.drives.find((d) => d.kind === 'removable')!.marked, true);
  assert.equal(view.removable.now, FLASH, 'the marked drive is the one found');
  assert.equal(view.last!.ok, true);
  assert.equal(view.last!.fallback, false);
  assert.ok(view.last!.path!.startsWith(dir));
  assert.equal(view.last!.removable!.ok, true, 'copied to the flash drive as well');
  assert.ok(view.last!.size > 1000);
});
