/**
 * Licences that come from UPLINK Control Center, against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * The verifier itself is vendored from the Control Center and is not re-tested here. What is tested is the
 * part this product is responsible for: that a token for somebody else is refused, that the two counters
 * which catch a replayed lease and a clock turned back really survive a restart because they are written to
 * a row, that a lease which could not be renewed keeps the shop selling, and that the only thing which ever
 * stops a shop writing is an operator deliberately revoking with that behaviour.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'crypto';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.LICENSE_PUBLIC_KEY = '';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const PUB = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const KID = 'k-test';

const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const plat = url ? require('../src/modules/platform/service') as typeof import('../src/modules/platform/service') : null;
const lic = url ? require('../src/platform/license') as typeof import('../src/platform/license') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const platformActor = { type: 'platform' as const, id: null, label: 'test' };
const b64u = (b: any) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const now = () => Math.floor(Date.now() / 1000);
const day = 86400;

/** Cuts a ULC1 token the way the Control Center does. */
function ulc(over: any = {}, key: any = privateKey): string {
  const payload = {
    v: 1, kid: KID, iss: 'uplink-control-center',
    lic: 'LIC-000123', ten: 'TEN-000017', ext: null, sys: 'trendora-cloud',
    typ: 'annual', st: 'active',
    iat: now() - 60, nbf: now() - 60, exp: now() + 365 * day,
    grace: 14, off: 30, rb: 'restricted',
    lease: { ttl: 86400, seq: 10, srv: now() - 60 },
    lim: { branches: 2, users: 10, devices: 3 },
    ent: { pos: true, inventory: true, ai: false },
    ins: null,
    ...over,
  };
  const body = `ULC1.${b64u(JSON.stringify(payload))}`;
  return `${body}.${b64u(sign(null, Buffer.from(body), key))}`;
}

const putKeys = (keys: Record<string, string>) => db!.pq(
  `INSERT INTO platform_settings(key, value) VALUES ('cc_keys', $1) ON CONFLICT (key) DO UPDATE SET value=$1`,
  [JSON.stringify({ keys, active: KID, at: new Date().toISOString() })]);

let tenantId = '';

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'trendora_cloud_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  await putKeys({ [KID]: PUB });
  // the installation's own licence has to exist before the first shop does: once a copy can check licences,
  // adding a shop is growth like any other. In real use this is the licence the customer's key activates,
  // before there is any shop for the Control Center to name.
  await lic!.saveLicense(ulc({ lic: 'LIC-INSTALL', lim: {} }), { tenantId: null, source: 'control-center' });
  const r = await plat!.createStore({ template: 'GROCERY', name: 'محل المركز', slug: 'cc-a', owner: { name: 'احمد', username: 'owner' }, branch: { name: 'الفرع الرئيسي' } }, platformActor);
  tenantId = r.tenant.id;
  lic!.forgetLicense();
});
after(async () => { if (db) await db.pool.end(); });

test('a leased licence from the Control Center is read, and one signed by anybody else is not', { skip }, async () => {
  const s = await lic!.saveLicense(ulc(), { tenantId, source: 'control-center' });
  assert.equal(s.mode, 'full');
  assert.equal(s.format, 'ulc1');
  assert.equal(s.source, 'control-center');
  assert.equal(s.license_id, 'LIC-000123');
  assert.equal(s.limits.branches, 2);
  assert.equal(s.limits.registers, 3, 'a device to the Control Center is a till to us');

  const stranger = generateKeyPairSync('ed25519').privateKey;
  await assert.rejects(() => lic!.saveLicense(ulc({}, stranger), { tenantId, source: 'control-center' }), /bad_signature/);
  await assert.rejects(() => lic!.saveLicense(ulc({ sys: 'uplink-otp' }), { tenantId, source: 'control-center' }), /wrong_system/);
  await assert.rejects(() => lic!.saveLicense(ulc({ iss: 'somebody-else' }), { tenantId, source: 'control-center' }), /wrong_issuer/);
});

test('an old lease cannot be replayed, and a clock turned back is noticed', { skip }, async () => {
  lic!.forgetLicense();
  await lic!.saveLicense(ulc({ lease: { ttl: 86400, seq: 20, srv: now() - 60 } }), { tenantId, source: 'control-center' });
  assert.equal((await lic!.licenseState(tenantId)).mode, 'full');

  await assert.rejects(
    () => lic!.saveLicense(ulc({ lease: { ttl: 86400, seq: 19, srv: now() - 120 } }), { tenantId, source: 'control-center' }),
    /stale_token/, 'a sequence number that went backwards is a replay, not a renewal');

  const row = await db!.pone<any>(`SELECT lease_seq, lease_srv FROM licenses WHERE tenant_id=$1`, [tenantId]);
  assert.equal(Number(row!.lease_seq), 20, 'the counters live in the row, so a restart does not forget them');
  assert.ok(Number(row!.lease_srv) > 0);

  // a token whose own server time is far in the future means our clock is behind the last truth we saw
  await assert.rejects(
    () => lic!.saveLicense(ulc({ lease: { ttl: 86400, seq: 21, srv: now() + 30 * day } }), { tenantId, source: 'control-center' })
      .then(() => lic!.saveLicense(ulc({ lease: { ttl: 86400, seq: 22, srv: now() - 60 } }), { tenantId, source: 'control-center' })),
    /clock_rollback/);
});

test('a lease that could not be renewed keeps the shop selling for as long as the licence allows', { skip }, async () => {
  lic!.forgetLicense();
  await db!.pq(`DELETE FROM licenses WHERE tenant_id IS NOT NULL`);
  // the lease ran out two days ago, and this licence allows thirty days away from the Control Center
  const s = await lic!.saveLicense(ulc({ lease: { ttl: 86400, seq: 1, srv: now() - 3 * day }, off: 30 }), { tenantId, source: 'control-center' });
  assert.equal(s.mode, 'offline_grace');
  assert.equal(s.blocked, false, 'being away from the network is not a reason to stop a shop growing');
  assert.equal(s.read_only, false);
  await lic!.assertGrowthAllowed('branch', tenantId);

  // and past even that: UPLINK's server being off for two months is not the shop's fault — it keeps working
  // in full until the licence's own end date
  lic!.forgetLicense();
  await db!.pq(`DELETE FROM licenses WHERE tenant_id IS NOT NULL`);
  const far = await lic!.saveLicense(ulc({ lease: { ttl: 86400, seq: 1, srv: now() - 60 * day }, off: 30 }), { tenantId, source: 'control-center' });
  assert.equal(far.mode, 'offline_grace');
  assert.equal(far.blocked, false);
  assert.equal(far.read_only, false, 'still selling');
  await lic!.assertGrowthAllowed('branch', tenantId);

  // the licence's own date still counts: past its end and its grace, it sells but stops growing
  lic!.forgetLicense();
  await db!.pq(`DELETE FROM licenses WHERE tenant_id IS NOT NULL`);
  const ended = await lic!.saveLicense(ulc({ lease: { ttl: 86400, seq: 1, srv: now() - 60 * day }, off: 30, exp: now() - 40 * day, grace: 14 }), { tenantId, source: 'control-center' });
  assert.equal(ended.mode, 'restricted');
  assert.equal(ended.read_only, false, 'still selling');
  await assert.rejects(() => lic!.assertGrowthAllowed('branch', tenantId), /no new branch/);
});

test('only a deliberate revocation can stop a shop writing, and it says which one it was', { skip }, async () => {
  lic!.forgetLicense();
  await db!.pq(`DELETE FROM licenses WHERE tenant_id IS NOT NULL`);
  await lic!.saveLicense(ulc({ st: 'revoked', rb: 'read_only' }), { tenantId, source: 'control-center' });
  const s = await lic!.licenseState(tenantId);
  assert.equal(s.mode, 'read_only');
  assert.equal(s.read_only, true);
  await assert.rejects(() => lic!.assertWritable(tenantId), /read-only/i);

  lic!.forgetLicense();
  await db!.pq(`DELETE FROM licenses WHERE tenant_id IS NOT NULL`);
  await lic!.saveLicense(ulc({ st: 'revoked', rb: 'restricted' }), { tenantId, source: 'control-center' });
  const r = await lic!.licenseState(tenantId);
  assert.equal(r.mode, 'restricted');
  assert.equal(r.read_only, false, 'a revocation set to restricted still lets the till sell');
  await lic!.assertWritable(tenantId);
  await assert.rejects(() => lic!.assertGrowthAllowed('branch', tenantId), /no new branch/);
});

test('a ceiling belongs to one shop, not to every shop on the machine added together', { skip }, async () => {
  lic!.forgetLicense();
  await db!.pq(`DELETE FROM licenses WHERE tenant_id IS NOT NULL`);
  await lic!.saveLicense(ulc({ lic: 'LIC-INSTALL', lim: {} }), { tenantId: null, source: 'control-center' });
  const other = await plat!.createStore({ template: 'GROCERY', name: 'محل تاني', slug: 'cc-b', owner: { name: 'سعيد', username: 'owner' }, branch: { name: 'الفرع الرئيسي' } }, platformActor);
  // one branch each; a licence for two branches must look at this shop's branches only
  await lic!.saveLicense(ulc({ lim: { branches: 1 } }), { tenantId, source: 'control-center' });
  await assert.rejects(() => lic!.assertGrowthAllowed('branch', tenantId), /covers 1 branches/);

  lic!.forgetLicense();
  await lic!.saveLicense(ulc({ lim: { branches: 2 } }), { tenantId, source: 'control-center' });
  await lic!.assertGrowthAllowed('branch', tenantId);
  assert.ok(other.tenant.id !== tenantId);
});

test('the Control Center credential never comes back out of the settings', { skip }, async () => {
  const cc = require('../src/platform/control-center') as typeof import('../src/platform/control-center');
  await cc.setCcSettings({ url: 'https://control.uplink', key: 'ucc_sys_secret_value' }, null);
  const shown: any = await cc.publicCcSettings();
  assert.equal(shown.url, 'https://control.uplink');
  assert.equal(shown.has_key, true);
  assert.equal(JSON.stringify(shown).includes('ucc_sys_secret_value'), false, 'a credential is reported as present, never returned');

  await cc.setCcSettings({ url: 'https://control.uplink' }, null);
  assert.equal((await cc.ccSettings()).key, 'ucc_sys_secret_value', 'and saving the address again does not wipe it');
});
