/**
 * The support door, against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * What is worth proving is not that it opens — it is that it closes: once used it cannot be used again,
 * once ended the account behind it is disabled and every cookie already issued is dead, and an hour that
 * has passed cannot be walked through even if nobody was watching.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const sup = url ? require('../src/platform/support') as typeof import('../src/platform/support') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;
const actor = { type: 'platform' as const, id: null, label: 'test' };

const admin = () => db!.pone<any>(`SELECT id, role, status, session_version FROM platform_admins WHERE lower(email)='support@uplink.local'`);

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'trendora_cloud_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
});
after(async () => { if (db) await db.pool.end(); });

test('a code is shown once, and what is kept is a hash of it', { skip }, async () => {
  const r = await sup!.openSupport({ hours: 8, note: 'الكاشير بيعلّق', by: null, actor });
  assert.match(r.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const row = await db!.pone<any>(`SELECT code_hash, note, hours FROM support_sessions WHERE id=$1`, [r.session.id]);
  assert.match(row!.code_hash, /^[0-9a-f]{64}$/);
  assert.equal(row!.code_hash.includes(r.code.replace(/-/g, '')), false, 'the code itself is not in the row');
  assert.equal(row!.note, 'الكاشير بيعلّق', 'and the reason it was opened is');
});

test('the door works once, and the wrong code does not work at all', { skip }, async () => {
  const { code } = await sup!.openSupport({ hours: 8, by: null, actor });
  await assert.rejects(() => sup!.redeemSupport('AAAA-BBBB-CCCC-DDDD', '1.2.3.4'), /not open/);

  const first = await sup!.redeemSupport(code, '10.0.0.9');
  assert.ok(first.id);
  const a = await admin();
  assert.equal(a!.role, 'support', 'it grants the support role, never an owner');
  assert.equal(a!.status, 'active');

  await assert.rejects(() => sup!.redeemSupport(code, '10.0.0.9'), /not open/, 'a code already walked through is not a code any more');
  const used = await db!.pone<any>(`SELECT used_at, used_ip FROM support_sessions WHERE code_hash IS NOT NULL AND used_at IS NOT NULL ORDER BY used_at DESC LIMIT 1`);
  assert.equal(used!.used_ip, '10.0.0.9', 'and where it was walked through from is written down');
});

test('ending it disables the account and kills the cookie that was already issued', { skip }, async () => {
  await db!.pq(`UPDATE support_sessions SET ended_at=now() WHERE ended_at IS NULL`);
  const { session, code } = await sup!.openSupport({ hours: 8, by: null, actor });
  const before = await sup!.redeemSupport(code, null);
  assert.equal((await admin())!.status, 'active');

  // a second door, opened while the first is still in use: ending one must not shut the other
  const second = await sup!.openSupport({ hours: 8, by: null, actor });
  await sup!.endSupport(session.id, null, actor);
  assert.equal((await admin())!.status, 'active', 'somebody is still inside');

  await sup!.endSupport(second.session.id, null, actor);
  const a = await admin();
  assert.equal(a!.status, 'disabled', 'and when the last one closes, the account closes with it');
  assert.ok(a!.session_version > before.sv, 'a bumped session version is what makes an issued cookie stop working');
  await assert.rejects(() => sup!.endSupport(session.id, null, actor), /No open support session/);
});

test('an hour that has passed cannot be walked through, and the clock closes what nobody closed', { skip }, async () => {
  const { session, code } = await sup!.openSupport({ hours: 1, by: null, actor });
  await db!.pq(`UPDATE support_sessions SET expires_at = now() - interval '1 minute' WHERE id=$1`, [session.id]);
  await assert.rejects(() => sup!.redeemSupport(code, null), /not open/);

  // one that is still open keeps the account alive; the clock only closes when nothing is open
  const live = await sup!.openSupport({ hours: 2, by: null, actor });
  await sup!.redeemSupport(live.code, null);
  assert.equal(await sup!.closeIfNothingOpen(), false, 'a session still running is not tidied away');
  assert.equal((await admin())!.status, 'active');

  await db!.pq(`UPDATE support_sessions SET expires_at = now() - interval '1 minute' WHERE ended_at IS NULL`);
  assert.equal(await sup!.closeIfNothingOpen(), true);
  assert.equal((await admin())!.status, 'disabled', 'when the hours run out the account goes with them');
});

test('the list says who is in the building right now', { skip }, async () => {
  await db!.pq(`UPDATE support_sessions SET ended_at=now() WHERE ended_at IS NULL`);
  assert.equal((await sup!.listSupport()).active, null);
  const r = await sup!.openSupport({ hours: 3, note: 'تحديث', by: null, actor });
  const l = await sup!.listSupport();
  assert.equal(l.active?.id, r.session.id);
  assert.equal(l.sessions.some((s) => s.id === r.session.id), true);
  assert.equal(JSON.stringify(l).includes('code_hash'), false, 'and never the hash of anybody’s code');
});
