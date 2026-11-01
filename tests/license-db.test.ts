/**
 * The licence, against a real PostgreSQL (TEST_DATABASE_URL = retail_os_test, wiped here).
 *
 * The claims worth proving are the ones a customer would argue about: a key that was edited stops working,
 * a key for somebody else's product is refused, a licence that ran out still sells but stops growing, and a
 * build with no key of its own enforces nothing at all rather than locking a shop out of its own system.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'crypto';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const PUB = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const OTHER = generateKeyPairSync('ed25519').privateKey;
process.env.LICENSE_PUBLIC_KEY = PUB;

const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const plat = url ? require('../src/modules/platform/service') as typeof import('../src/modules/platform/service') : null;
const lic = url ? require('../src/platform/license') as typeof import('../src/platform/license') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const platformActor = { type: 'platform' as const, id: null, label: 'test' };
const b64url = (b: any) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function issue(claims: any, key: any = privateKey): string {
  const body = `${b64url(JSON.stringify({ alg: 'EdDSA', typ: 'JWT' }))}.${b64url(JSON.stringify(claims))}`;
  return `${body}.${b64url(sign(null, Buffer.from(body), key))}`;
}
const day = 86400;
const now = () => Math.floor(Date.now() / 1000);
const base = (over: any = {}) => ({ iss: 'uplink-licensor', sub: 'LIC-TEST', aud: 'retail-os', iat: now(), exp: now() + 30 * day, customer: { name: 'محل الاختبار' }, plan: 'standard', grace_days: 7, ...over });

test('a key file beside the program carries the keys of a build, and only that build accepts what they sign', { skip }, async () => {
  const fs = require('fs'), os = require('os'), nodePath = require('path');
  const other = generateKeyPairSync('ed25519');
  const file = nodePath.join(fs.mkdtempSync(nodePath.join(os.tmpdir(), 'ros-keys-')), 'license-keys.pem');
  fs.writeFileSync(file, `# a build's keys\n${other.publicKey.export({ type: 'spki', format: 'pem' }).toString()}\n${PUB}`);
  const savedEnv = process.env.LICENSE_PUBLIC_KEY; delete process.env.LICENSE_PUBLIC_KEY; process.env.LICENSE_KEYS_FILE = file;
  try {
    assert.equal(lic!.readLicense(issue(base(), other.privateKey)).ok, true, 'a key in the file verifies what its private half signed');
    assert.equal(lic!.readLicense(issue(base(), privateKey)).ok, true, 'and a second block in the same file works too (a key being rotated)');
    assert.equal(lic!.readLicense(issue(base(), OTHER)).ok, false, 'a key that is not in the file signs nothing');
  } finally { process.env.LICENSE_PUBLIC_KEY = savedEnv; delete process.env.LICENSE_KEYS_FILE; }
});

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
});
after(async () => { if (db) await db.pool.end(); });

test('a licence signed by UPLINK is read; one edited on the way is not', { skip }, async () => {
  const token = issue(base());
  const good = lic!.readLicense(token);
  assert.equal(good.ok, true);
  assert.equal((good as any).claims.sub, 'LIC-TEST');

  // change one character of the payload and the signature stops matching — which is the whole point
  const parts = token.split('.');
  const claims = JSON.parse(Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString());
  claims.limits = { branches: 999 };
  const tampered = `${parts[0]}.${b64url(JSON.stringify(claims))}.${parts[2]}`;
  const bad = lic!.readLicense(tampered);
  assert.equal(bad.ok, false);
  assert.match((bad as any).reason, /signature/i);

  assert.equal(lic!.readLicense(issue(base(), OTHER)).ok, false, 'and a key we never gave out signs nothing');
  assert.equal(lic!.readLicense(issue(base({ aud: 'some-other-product' }))).ok, false, 'a licence for another product is not ours');
  assert.equal(lic!.readLicense('not-a-licence').ok, false);
});

test('a licence that ran out keeps the shop selling and stops it growing', { skip }, async () => {
  await lic!.installLicense(issue(base({ exp: now() + 10 * day })), null);
  let s = await lic!.licenseState();
  assert.equal(s.status, 'ok');
  assert.equal(s.blocked, false);
  assert.equal(s.days_left, 9, 'nine and a bit days, counted down not up');
  await lic!.assertGrowthAllowed('branch');

  // two days past the end, with a week of grace written into it
  lic!.forgetLicense();
  await lic!.installLicense(issue(base({ exp: now() - 2 * day, grace_days: 7 })), null);
  s = await lic!.licenseState();
  assert.equal(s.status, 'grace');
  assert.equal(s.blocked, false, 'grace is grace: nothing is closed yet');
  await lic!.assertGrowthAllowed('branch');

  // and past the grace as well
  lic!.forgetLicense();
  await lic!.installLicense(issue(base({ exp: now() - 30 * day, grace_days: 7 })), null);
  s = await lic!.licenseState();
  assert.equal(s.status, 'expired');
  assert.equal(s.blocked, true);
  await assert.rejects(() => lic!.assertGrowthAllowed('branch'), /no new branch/i, 'growth stops');
  await assert.rejects(() => lic!.assertGrowthAllowed('register'), /Selling is unaffected/i, 'and says so in the same breath');
});

test('a ceiling is counted against what is really there', { skip }, async () => {
  lic!.forgetLicense();
  await lic!.installLicense(issue(base({ limits: { stores: 1, branches: 1 } })), null);
  await plat!.createStore({ template: 'GROCERY', name: 'محل الترخيص', slug: 'lic-a', owner: { name: 'A', username: 'owner' }, branch: { name: 'الفرع الرئيسي' } }, platformActor);

  await assert.rejects(() => lic!.assertGrowthAllowed('store'), /covers 1 stores/, 'the second store is the one that is refused');
  await assert.rejects(() => lic!.assertGrowthAllowed('branch'), /covers 1 branches/);
  await lic!.assertGrowthAllowed('user');
  await lic!.assertGrowthAllowed('register');

  lic!.forgetLicense();
  await lic!.installLicense(issue(base({ limits: { stores: 5 } })), null);
  await lic!.assertGrowthAllowed('store');
});

test('a licence tied to one installation does not move to another', { skip }, async () => {
  const mine = await lic!.installId();
  assert.match(mine, /^[0-9a-f-]{36}$/, 'the installation names itself once, at the first migration');
  lic!.forgetLicense();
  await assert.rejects(() => lic!.installLicense(issue(base({ install_id: 'somebody-elses-install' })), null), /another installation/);
  await lic!.installLicense(issue(base({ install_id: mine })), null);
  assert.equal((await lic!.licenseState()).status, 'ok');
});

test('a licence that names its features narrows what may be switched on', { skip }, async () => {
  lic!.forgetLicense();
  await lic!.installLicense(issue(base({ features: ['pos', 'inventory'] })), null);
  assert.equal(await lic!.licenseAllowsModule('pos'), true);
  assert.equal(await lic!.licenseAllowsModule('loyalty'), false, 'what was not bought cannot be turned on');

  lic!.forgetLicense();
  await lic!.installLicense(issue(base()), null);
  assert.equal(await lic!.licenseAllowsModule('loyalty'), true, 'and a licence that names none narrows none');
});

test('a copy that was given a key and no licence sells, and does not grow', { skip }, async () => {
  lic!.forgetLicense();
  await lic!.clearLicense(null);
  const s = await lic!.licenseState();
  assert.equal(s.status, 'none');
  assert.equal(s.unenforced, false, 'a build with a key is enforcing, licence or no licence');
  assert.equal(s.blocked, true, 'otherwise a customer could simply never install one');
  await assert.rejects(() => lic!.assertGrowthAllowed('branch'), /No licence is installed/);
  await assert.rejects(() => lic!.assertGrowthAllowed('branch'), /Selling is unaffected/);
});

test('a build with no key of its own enforces nothing, and says that plainly', { skip }, async () => {
  const keep = process.env.LICENSE_PUBLIC_KEY;
  process.env.LICENSE_PUBLIC_KEY = '';
  try {
    lic!.forgetLicense();
    const s = await lic!.licenseState();
    assert.equal(s.unenforced, true, 'it does not pretend to be licensed');
    assert.equal(s.blocked, false, 'and it does not lock anybody out of a system they already run');
    await lic!.assertGrowthAllowed('store');
    assert.equal(await lic!.licenseAllowsModule('anything'), true);
  } finally { process.env.LICENSE_PUBLIC_KEY = keep; lic!.forgetLicense(); }
});

test('every licence decision is written down, and the log cannot be tidied up afterwards', { skip }, async () => {
  const rows = await db!.pq<any>(`SELECT event FROM license_events ORDER BY at`);
  assert.ok(rows.some((r) => r.event === 'installed'), 'installing one is a fact');
  assert.ok(rows.some((r) => r.event === 'rejected'), 'so is refusing one');
  await assert.rejects(() => db!.pq(`UPDATE license_events SET event='never happened'`), /append/i);
  await assert.rejects(() => db!.pq(`DELETE FROM license_events`), /append/i);

  const one = await db!.pone<any>(`SELECT detail FROM license_events WHERE event='installed' LIMIT 1`);
  assert.equal(JSON.stringify(one!.detail).includes('eyJ'), false, 'and the signed key itself is never copied into the log');
});
