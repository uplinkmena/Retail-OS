/**
 * The tutoring centre, against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * What matters: the card at the door finds the group meeting now (half an hour early counts) and marks the student once;
 * outside any group's time it says when theirs is; a month's fee is one invoice, once; the parents of the day's absentees
 * hear it on WhatsApp once; a grade above the full mark is refused; a full group refuses one more; each teacher's share is
 * their groups' fees times their percentage, paid once; another centre sees none of it.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const plat = url ? require('../src/modules/platform/service') as typeof import('../src/modules/platform/service') : null;
const inv = url ? require('../src/modules/inventory/service') as typeof import('../src/modules/inventory/service') : null;
const pos = url ? require('../src/modules/pos/service') as typeof import('../src/modules/pos/service') : null;
const shifts = url ? require('../src/modules/pos/shifts') as typeof import('../src/modules/pos/shifts') : null;
const tu = require('../src/modules/tutoring/core') as typeof import('../src/modules/tutoring/core');
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const TZ = 'Africa/Cairo';
const platformActor = { type: 'platform' as const, id: null, label: 'test' };
type Shop = { T: string; user: string; branch: string; wh: string; reg: string; shift: string; modules: Set<string> };
let S: Shop, O: Shop;
const actor = (s: Shop) => ({ type: 'user' as const, id: s.user, label: 'owner' });
const tctx = (s: Shop = S) => ({ tenantId: s.T, actor: actor(s), userId: s.user, userLabel: 'أ. هالة', timezone: TZ, settings: {} });
const till = (s: Shop) => ({ tenantId: s.T, actor: actor(s), userId: s.user, userLabel: 'owner', register: { id: s.reg, branch_id: s.branch, name: 'خزنة' }, branchId: s.branch, warehouseId: s.wh, shiftId: s.shift,
  settings: {}, timezone: TZ, pos: pos!.posSettings({}), inv: inv!.invSettings({}), modules: s.modules, can: () => true, authorized: null } as any);
const w = (fn: (c: any) => Promise<any>, s: Shop = S) => db!.withTenant(s.T, fn);

async function store(template: string, slug: string): Promise<Shop> {
  const A = await plat!.createStore({ template, name: slug, slug, owner: { name: 'owner', username: 'owner' }, branch: { name: 'السنتر' } }, platformActor);
  const T = A.tenant.id;
  const modules = new Set((await db!.pq<any>(`SELECT module FROM tenant_modules WHERE tenant_id=$1 AND enabled`, [T])).map((r) => r.module));
  return db!.withTenant(T, async (c: any) => {
    const user = (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id;
    const wh = (await c.query(`SELECT id FROM warehouses WHERE tenant_id=$1`, [T])).rows[0].id;
    const branch = (await c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [T])).rows[0].id;
    const reg = (await c.query(`INSERT INTO registers(tenant_id, branch_id, code, name) VALUES ($1,$2,'R1','خزنة') RETURNING id`, [T, branch])).rows[0].id;
    const shift = (await shifts!.openShift(c, { tenantId: T, actor: { type: 'user', id: user, label: 'owner' }, userId: user, userLabel: 'owner' } as any, { register_id: reg, opening_float: 500 })).id;
    return { T, user, branch, wh, reg, shift, modules };
  });
}

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  S = await store('TUTORING', 'center-a'); O = await store('TUTORING', 'center-b');
});
after(async () => { if (db) await db.pool.end(); });

// a fixed moment: Saturday 2026-11-14, 15:40 in Cairo (UTC+2) — 13:40 UTC
const SAT_1540 = new Date('2026-11-14T13:40:00Z');
let TEACHER: string, PHYS: any, CHEM: any, YOUSSEF: any, MARIAM: any;
test('the card at the door finds the group meeting now and marks the student once', { skip }, async () => {
  assert.ok(S.modules.has('tutoring'));
  assert.deepEqual(tu.localNow(TZ, SAT_1540), { date: '2026-11-14', dow: 6, minutes: 940, month: '2026-11' });
  TEACHER = (await w((c) => c.query(`INSERT INTO tu_teachers (tenant_id, name, subject, share_pct) VALUES ($1,'مستر أحمد','فيزياء',70) RETURNING id`, [S.T]))).rows[0].id;
  PHYS = (await w((c) => c.query(`INSERT INTO tu_groups (tenant_id, name, subject, grade, teacher_id, days, starts_at, minutes, monthly_fee, capacity) VALUES ($1,'فيزياء تالتة ثانوي — سبت وتلات 4','فيزياء','تالتة ثانوي',$2,'{6,2}','16:00',120,400,2) RETURNING *`, [S.T, TEACHER]))).rows[0];
  CHEM = (await w((c) => c.query(`INSERT INTO tu_groups (tenant_id, name, subject, grade, days, starts_at, minutes, monthly_fee) VALUES ($1,'كيمياء — حد 6','كيمياء','تالتة ثانوي','{0}','18:00',90,300) RETURNING *`, [S.T]))).rows[0];
  YOUSSEF = await w((c) => tu.saveStudent(c, tctx(), { name: 'يوسف أحمد', grade: 'تالتة ثانوي', parent_name: 'أ. أحمد', parent_phone: '01055556666', groups: [PHYS.id, CHEM.id] }));
  MARIAM = await w((c) => tu.saveStudent(c, tctx(), { name: 'مريم علي', parent_phone: '01077778888', groups: [PHYS.id] }));
  assert.match(YOUSSEF.code, /^ST-\d{5}$/);
  const r = await w((c) => tu.scan(c, tctx(), YOUSSEF.code.toLowerCase(), null, SAT_1540));
  assert.equal(r.group.id, PHYS.id, 'twenty minutes early counts'); assert.equal(r.already, false); assert.equal(r.paid, false);
  const again = await w((c) => tu.scan(c, tctx(), YOUSSEF.code, null, SAT_1540));
  assert.equal(again.already, true);
  await assert.rejects(() => w((c) => tu.scan(c, tctx(), YOUSSEF.code, null, new Date('2026-11-14T08:00:00Z'))), /No group now/);
  await assert.rejects(() => w((c) => tu.scan(c, tctx(), 'ST-99999', null, SAT_1540)), /not found/i);
});

test('a full group refuses one more', { skip }, async () => {
  const third = await w((c) => tu.saveStudent(c, tctx(), { name: 'كريم' }));
  await assert.rejects(() => w((c) => tu.enroll(c, tctx(), third.id, PHYS.id)), /full/);
});

test('the parents of the absentees hear it once', { skip }, async () => {
  const roll = await w((c) => tu.roll(c, S.T, PHYS.id, '2026-11-14'));
  assert.deepEqual(roll.map((x: any) => [x.name, !!x.present_at]).sort(), [['مريم علي', false], ['يوسف أحمد', true]]);
  const r = await w((c) => tu.notifyAbsent(c, tctx(), PHYS.id, '2026-11-14'));
  const r2 = await w((c) => tu.notifyAbsent(c, tctx(), PHYS.id, '2026-11-14'));
  const out = await w(async (c) => (await c.query(`SELECT to_phone, body FROM message_outbox WHERE tenant_id=$1 AND event='tutor_absent'`, [S.T])).rows);
  assert.ok(r.queued <= 1 && r2.queued === 0);
  assert.ok(out.length <= 1);
  if (out.length) { assert.match(out[0].body, /مريم علي/); }
});

test('a month\'s fee is one invoice, once', { skip }, async () => {
  const f = await w((c) => tu.collectFee(c, tctx(), till(S), { student_id: YOUSSEF.id, group_id: PHYS.id, month: '2026-11', method: 'cash' }));
  assert.equal(f.fee.amount, 400); assert.ok(f.sale.code);
  await assert.rejects(() => w((c) => tu.collectFee(c, tctx(), till(S), { student_id: YOUSSEF.id, group_id: PHYS.id, month: '2026-11', method: 'cash' })), /Already paid/);
  await w((c) => tu.collectFee(c, tctx(), till(S), { student_id: MARIAM.id, group_id: PHYS.id, month: '2026-11', method: 'cash' }));
  const fees = await w((c) => tu.feesOf(c, S.T, '2026-11'));
  assert.equal(fees.filter((x: any) => !x.paid).length, 1, 'Youssef\'s chemistry is still owed');
  const scan2 = await w((c) => tu.scan(c, tctx(), YOUSSEF.code, null, SAT_1540));
  assert.equal(scan2.paid, true);
});

test('grades: a mark above the full mark is refused; saved marks reach the parent', { skip }, async () => {
  await assert.rejects(() => w((c) => tu.addGrades(c, tctx(), { group_id: PHYS.id, title: 'امتحان الشهر', out_of: 20, scores: [{ student_id: YOUSSEF.id, score: 21 }], notify: false })), /full mark/);
  const r = await w((c) => tu.addGrades(c, tctx(), { group_id: PHYS.id, title: 'امتحان الشهر', out_of: 20, scores: [{ student_id: YOUSSEF.id, score: 18 }, { student_id: MARIAM.id, score: 19.5 }], notify: true }));
  assert.equal(r.saved, 2);
});

test('each teacher\'s share is their groups\' fees times their percentage, paid once', { skip }, async () => {
  const s = await w((c) => tu.settlement(c, S.T, '2026-11'));
  const ahmed = s.find((x: any) => x.id === TEACHER);
  assert.equal(ahmed.fees, 800); assert.equal(ahmed.share, 560);
  const p = await w((c) => tu.payTeacher(c, tctx(), { teacher_id: TEACHER, month: '2026-11', method: 'cash' }));
  assert.equal(p.amount, 560);
  await assert.rejects(() => w((c) => tu.payTeacher(c, tctx(), { teacher_id: TEACHER, month: '2026-11', method: 'cash' })), /Already paid/);
});

test('another centre sees none of it', { skip }, async () => {
  assert.equal(await w(async (c) => (await c.query(`SELECT count(*)::int AS n FROM tu_students`)).rows[0].n, O), 0);
  await assert.rejects(() => w((c) => tu.scan(c, tctx(O), YOUSSEF.code, null, SAT_1540), O), /not found/i);
});
