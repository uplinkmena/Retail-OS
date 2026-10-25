/**
 * The nursery, against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * The rules that make it a nursery: a full room refuses one more child; a child leaves only with a person on its
 * own list who may collect it — anyone else is refused, the refusal is written down and the owner is told, and
 * only a manager's override with a reason lets it through; a late pickup becomes one charge on the next bill.
 * Medicine needs a parent's consent on record, a dose answers its slot once, a skipped dose says why. An incident
 * reaches the family at once and is acknowledged once. Bills: one per child per month however often the run is
 * pressed, the sibling discount on the second child, a one-off fee billed once, payments through a till at 0%
 * VAT even when the store taxes everything else, and a paid bill cannot be voided. Photos: a family sees its own
 * child's photos and a group photo it is in — never another child's. The clock marks an expected child absent
 * once and a later arrival still counts.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.MEDIA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ros-nursery-'));

const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const plat = url ? require('../src/modules/platform/service') as typeof import('../src/modules/platform/service') : null;
const inv = url ? require('../src/modules/inventory/service') as typeof import('../src/modules/inventory/service') : null;
const pos = url ? require('../src/modules/pos/service') as typeof import('../src/modules/pos/service') : null;
const shifts = url ? require('../src/modules/pos/shifts') as typeof import('../src/modules/pos/shifts') : null;
const crypto = url ? require('../src/platform/crypto') as typeof import('../src/platform/crypto') : null;
const core = url ? require('../src/modules/nursery/core') as typeof import('../src/modules/nursery/core') : null;
const gate = url ? require('../src/modules/nursery/gate') as typeof import('../src/modules/nursery/gate') : null;
const book = url ? require('../src/modules/nursery/daybook') as typeof import('../src/modules/nursery/daybook') : null;
const health = url ? require('../src/modules/nursery/health') as typeof import('../src/modules/nursery/health') : null;
const fees = url ? require('../src/modules/nursery/fees') as typeof import('../src/modules/nursery/fees') : null;
const bus = url ? require('../src/modules/nursery/bus') as typeof import('../src/modules/nursery/bus') : null;
const media = url ? require('../src/modules/nursery/media') as typeof import('../src/modules/nursery/media') : null;
const ticks = url ? require('../src/modules/nursery/ticks') as typeof import('../src/modules/nursery/ticks') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const TZ = 'Africa/Cairo';
const platformActor = { type: 'platform' as const, id: null, label: 'test' };
let T: string, userA: string, WH: string, BRANCH: string, REG: string, SHIFT: string, ROOM: string, SMALL: string;
let FEE_TUITION: string, FEE_REG: string;
const K: Record<string, string> = {};   // children
const P: Record<string, any> = {};      // people
let MODULES: Set<string>;
let SETTINGS: any = {};

const w = <X>(fn: (c: any) => Promise<X>) => db!.withTenant(T, fn);
const actor = () => ({ type: 'user' as const, id: userA, label: 'owner' });
const ctx = (over: any = {}) => ({ tenantId: T, actor: actor(), userId: userA, userLabel: 'مس هبة', timezone: TZ, settings: core!.nurserySettings({ nursery: { ...SETTINGS, ...over } }) });
const till = (settings: any = {}) => ({ tenantId: T, actor: actor(), userId: userA, userLabel: 'مس هبة', register: { id: REG, branch_id: BRANCH, name: 'الإدارة' }, branchId: BRANCH, warehouseId: WH, shiftId: SHIFT,
  settings, pos: pos!.posSettings(settings), inv: inv!.invSettings({}), modules: MODULES, can: () => true, authorized: null } as any);
const png = async (rgb: [number, number, number]) => require('sharp')({ create: { width: 300, height: 300, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } } }).png().toBuffer();

async function child(name: string, o: any = {}) {
  return w(async (c) => (await core!.createChild(c, ctx(), { name, branch_id: BRANCH, room_id: o.room ?? ROOM, days: [0, 1, 2, 3, 4, 5, 6], status: o.status, birthdate: o.birthdate ?? '2023-05-10' })).id);
}
async function person(childId: string, name: string, phone: string | null, o: { relation?: string; payer?: boolean; pickup?: boolean; customer?: boolean } = {}) {
  return w(async (c) => {
    const customerId = o.customer !== false && phone ? await core!.ensureCustomer(c, T, name, phone, 'EG', userA) : null;
    const p = await core!.upsertPerson(c, T, { customer_id: customerId, name, phone }, 'EG');
    await core!.linkPerson(c, ctx(), childId, p.id, { relation: o.relation || 'mother', is_payer: !!o.payer, can_pickup: o.pickup ?? true, receives_updates: true });
    return p;
  });
}

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  const A = await plat!.createStore({ template: 'NURSERY', name: 'حضانة البراعم', slug: 'buds', owner: { name: 'هبة', username: 'owner' }, branch: { name: 'الرئيسي' } }, platformActor);
  T = A.tenant.id;
  MODULES = new Set((await db.pq<any>(`SELECT module FROM tenant_modules WHERE tenant_id=$1 AND enabled`, [T])).map((r) => r.module));
  await w(async (c) => {
    userA = (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id;
    WH = (await c.query(`SELECT id FROM warehouses WHERE tenant_id=$1`, [T])).rows[0].id;
    BRANCH = (await c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [T])).rows[0].id;
    REG = (await c.query(`INSERT INTO registers(tenant_id, branch_id, code, name) VALUES ($1,$2,'R1','الإدارة') RETURNING id`, [T, BRANCH])).rows[0].id;
    SHIFT = (await shifts!.openShift(c, { tenantId: T, actor: actor(), userId: userA, userLabel: 'هبة' } as any, { register_id: REG, opening_float: 0 })).id;
    ROOM = (await c.query(`INSERT INTO nursery_rooms (tenant_id, branch_id, name, capacity, ratio) VALUES ($1,$2,'KG1',20,8) RETURNING id`, [T, BRANCH])).rows[0].id;
    SMALL = (await c.query(`INSERT INTO nursery_rooms (tenant_id, branch_id, name, capacity, ratio) VALUES ($1,$2,'الرضع',2,3) RETURNING id`, [T, BRANCH])).rows[0].id;
    FEE_TUITION = (await c.query(`INSERT INTO nursery_fees (tenant_id, name, kind, period, program, amount) VALUES ($1,'مصروفات شهرية','tuition','monthly','full',2000) RETURNING id`, [T])).rows[0].id;
    FEE_REG = (await c.query(`INSERT INTO nursery_fees (tenant_id, name, kind, period, amount, sibling_discount) VALUES ($1,'رسوم تسجيل','registration','once',500,false) RETURNING id`, [T])).rows[0].id;
    await c.query(`INSERT INTO wa_connections(tenant_id, base_url, api_key_enc, api_key_hint, webhook_secret, status, sandbox) VALUES ($1,'http://wa.invalid',$2,'uplk…cdef','whsec-test','connected',true)`, [T, crypto!.seal('uplk_test_key_0000000000000000cdef')]);
    await c.query(`UPDATE tenants SET settings = jsonb_set(coalesce(settings,'{}'::jsonb), '{messaging}', $2::jsonb, true) WHERE id=$1`, [T, JSON.stringify({ owner_phones: ['+201000000009'], quiet: { enabled: false, from: '22:00', to: '09:00' } })]);
  });
  SETTINGS = { working_days: [0, 1, 2, 3, 4, 5, 6] };
  K.laila = await child('ليلى أحمد'); K.yousef = await child('يوسف أحمد'); K.omar = await child('عمر سامي');
  P.mama = await person(K.laila, 'منى', '01011112222', { payer: true });
  await w((c) => core!.linkPerson(c, ctx(), K.yousef, P.mama.id, { relation: 'mother', is_payer: true }));
  P.driver = await person(K.laila, 'عم سيد السواق', '01033334444', { relation: 'driver', customer: false });
  P.aunt = await person(K.laila, 'خالتها', '01055556666', { relation: 'relative', pickup: false, customer: false });
  P.samy = await person(K.omar, 'سامي', '01077778888', { relation: 'father', payer: true });
});
after(async () => { if (db) await db.pool.end(); fs.rmSync(process.env.MEDIA_DIR!, { recursive: true, force: true }); });

test('the template opens as a nursery: its modules, its roles, its own words', { skip }, async () => {
  for (const m of ['nursery', 'nursery_fees', 'nursery_bus', 'online_store', 'pos']) assert.ok(MODULES.has(m), m);
  const roles = (await db!.tq<any>(T, `SELECT code FROM roles WHERE tenant_id=$1`, [T])).map((r) => r.code);
  for (const r of ['teacher', 'gate_officer', 'nursery_admin', 'bus_supervisor']) assert.ok(roles.includes(r), r);
});

test('a full room refuses one more enrolled child; the waiting list does not count against it', { skip }, async () => {
  await child('رضيع 1', { room: SMALL }); await child('رضيع 2', { room: SMALL });
  await assert.rejects(() => child('رضيع 3', { room: SMALL }), /full/);
  await child('رضيع 4', { room: SMALL, status: 'waitlist' });
});

test('one person, one pass: the same phone on two children is the same person', { skip }, async () => {
  const people = await w((c) => c.query(`SELECT count(*)::int AS n FROM nursery_people WHERE tenant_id=$1 AND phone IN ('+201011112222','201011112222','01011112222')`, [T]));
  assert.equal(people.rows[0].n, 1);
  assert.match(P.mama.pass_code, /^P-\d{6}$/);
  const pass = await w((c) => core!.passToken(c, T, P.mama.id));
  const again = await w((c) => core!.passToken(c, T, P.mama.id));
  assert.equal(pass.token, again.token, 'the link a family saved keeps working');
  const rotated = await w((c) => core!.passToken(c, T, P.mama.id, true));
  assert.notEqual(rotated.token, pass.token, 'a lost phone gets a new link');
  assert.equal(rotated.code, pass.code, 'and keeps its code');
});

test('the gate: in once; out only to a person on the list who may collect', { skip }, async () => {
  const r = await w((c) => gate!.checkIn(c, ctx(), { child_id: K.laila, person_id: P.mama.id }));
  assert.equal(r.ok, true);
  await assert.rejects(() => w((c) => gate!.checkIn(c, ctx(), { child_id: K.laila })), /Already in/);

  // Omar's father is not on Laila's list
  const stranger = await w((c) => gate!.checkOut(c, ctx(), { child_id: K.laila, pass: P.samy.pass_code }));
  assert.equal(stranger.ok, false);
  assert.match((stranger as any).reason, /مش في قائمة/);
  // the aunt is on the list but may not collect
  const aunt = await w((c) => gate!.checkOut(c, ctx(), { child_id: K.laila, person_id: P.aunt.id }));
  assert.equal(aunt.ok, false);
  // an unknown pass
  const fake = await w((c) => gate!.checkOut(c, ctx(), { child_id: K.laila, pass: 'P-000001' }));
  assert.equal(fake.ok, false);
  const log = await db!.tq<any>(T, `SELECT kind FROM nursery_gate_log WHERE tenant_id=$1 AND child_id=$2 AND kind='refused'`, [T, K.laila]);
  assert.equal(log.length, 3, 'every refusal is written down');
  const told = await db!.tq<any>(T, `SELECT count(*)::int AS n FROM message_outbox WHERE tenant_id=$1 AND event='nursery_pickup_refused'`, [T]);
  assert.equal(told[0].n, 3, 'and the owner is told each time');
  const still = await db!.tq<any>(T, `SELECT out_at FROM nursery_attendance WHERE tenant_id=$1 AND child_id=$2`, [T, K.laila]);
  assert.equal(still[0].out_at, null, 'the child is still inside');

  // a refusal is not a password guess: an override without the right still refuses
  const tried = await w((c) => gate!.checkOut(c, ctx(), { child_id: K.laila, pass: P.samy.pass_code, override_reason: 'قال إنه عمها', may_override: false }));
  assert.equal(tried.ok, false);

  const ok = await w((c) => gate!.checkOut(c, ctx(), { child_id: K.laila, pass: P.driver.pass_code }));
  assert.equal(ok.ok, true);
  assert.match((ok as any).person, /عم سيد/);
  const out = await db!.tq<any>(T, `SELECT picked_by_person_id FROM nursery_attendance WHERE tenant_id=$1 AND child_id=$2`, [T, K.laila]);
  assert.equal(out[0].picked_by_person_id, P.driver.id);
  const fam = await db!.tq<any>(T, `SELECT to_phone FROM message_outbox WHERE tenant_id=$1 AND event='nursery_checked_out'`, [T]);
  assert.ok(fam.some((m) => m.to_phone.endsWith('1011112222')), 'the mother hears who collected');
  await assert.rejects(() => w((c) => gate!.checkOut(c, ctx(), { child_id: K.laila, pass: P.driver.pass_code })), /Already out/);
});

test('a manager may override, with a reason the audit log keeps', { skip }, async () => {
  await w((c) => gate!.checkIn(c, ctx(), { child_id: K.yousef }));
  const r = await w((c) => gate!.checkOut(c, ctx(), { child_id: K.yousef, pass: P.samy.pass_code, override_reason: 'الأم اتصلت وأكدت', may_override: true }));
  assert.equal(r.ok, true);
  const a = await db!.tq<any>(T, `SELECT reason FROM audit_log WHERE tenant_id=$1 AND action='nursery.pickup_override'`, [T]);
  assert.equal(a[0].reason, 'الأم اتصلت وأكدت');
});

test('a late pickup is one charge, and an undo takes it back', { skip }, async () => {
  const now = core!.localMinutes(TZ);
  if (now < 45) return; // just after midnight there is no «31 minutes past closing» today
  const closes = `${String(Math.floor((now - 31) / 60)).padStart(2, '0')}:${String((now - 31) % 60).padStart(2, '0')}`;
  await w((c) => gate!.checkIn(c, ctx(), { child_id: K.omar }));
  const r = await w((c) => gate!.checkOut(c, ctx({ closes_at: closes, late_grace_minutes: 0, late_fee: 50, late_block_minutes: 15 }), { child_id: K.omar, person_id: P.samy.id }));
  assert.equal(r.ok, true);
  assert.ok((r as any).late_minutes >= 30);
  assert.equal((r as any).late_fee, 150, 'three started blocks of 15 minutes');
  await w((c) => gate!.undoLast(c, ctx(), K.omar));
  const left = await db!.tq<any>(T, `SELECT count(*)::int AS n FROM nursery_charges WHERE tenant_id=$1 AND child_id=$2`, [T, K.omar]);
  assert.equal(left[0].n, 0);
  const again = await w((c) => gate!.checkOut(c, ctx({ closes_at: closes, late_grace_minutes: 0, late_fee: 50, late_block_minutes: 15 }), { child_id: K.omar, person_id: P.samy.id }));
  assert.equal((again as any).late_fee, 150);
});

test('the day book: one tap for two children, folded into a report sent once', { skip }, async () => {
  const day = core!.localDay(TZ);
  await w((c) => c.query(`DELETE FROM nursery_day_reports WHERE tenant_id=$1`, [T]));
  const r = await w((c) => book!.addEntry(c, ctx(), { child_ids: [K.laila, K.yousef], kind: 'meal', payload: { meal: 'breakfast', amount: 'all' } }));
  assert.equal(r.ids.length, 2); assert.ok(r.group_id);
  await w((c) => book!.addEntry(c, ctx(), { child_ids: [K.laila], kind: 'nap', payload: { from: '12:10', to: '13:25' } }));
  await w((c) => book!.addEntry(c, ctx(), { child_ids: [K.laila], kind: 'mood', payload: { mood: 'happy' } }));
  await w((c) => book!.addEntry(c, ctx(), { child_ids: [K.laila], kind: 'note', text: 'ملاحظة للمدرّسة بس', for_parents: false }));
  await assert.rejects(() => w((c) => book!.addEntry(c, ctx(), { child_ids: [K.laila], kind: 'photo' })), /photo/);
  const first = await w((c) => book!.sendReport(c, ctx(), K.laila, day));
  assert.equal(first.already, false);
  assert.match(first.body, /الفطار: كله/);
  assert.match(first.body, /ساعة و 15 دقيقة/);
  assert.doesNotMatch(first.body, /للمدرّسة بس/, 'a staff-only note never reaches the family');
  const second = await w((c) => book!.sendReport(c, ctx(), K.laila, day));
  assert.equal(second.already, true);
  const sent = await db!.tq<any>(T, `SELECT count(*)::int AS n FROM message_outbox WHERE tenant_id=$1 AND event='nursery_day_report' AND doc_id=$2`, [T, K.laila]);
  assert.equal(sent[0].n, 3, 'one per person who gets updates (mother, driver, aunt) — once, however often it is pressed');
});

test('medicine: consent on record, one answer per slot, a skipped dose says why', { skip }, async () => {
  const d = core!.localDay(TZ);
  await assert.rejects(() => w((c) => health!.addMedication(c, ctx(), { child_id: K.laila, name: 'شراب', dose: '5 مل', times: ['10:00'], starts_on: d, ends_on: d })), /consent/i);
  await assert.rejects(() => w((c) => health!.addMedication(c, ctx(), { child_id: K.laila, name: 'شراب', dose: '5 مل', times: ['10:00'], starts_on: d, ends_on: d, consent_person_id: P.samy.id })), /list/);
  const m = await w((c) => health!.addMedication(c, ctx(), { child_id: K.laila, name: 'شراب الكحة', dose: '5 مل', times: ['13:00', '10:00'], starts_on: d, ends_on: d, consent_person_id: P.mama.id }));
  assert.deepEqual(m.times, ['10:00', '13:00']);
  assert.match(m.consent_label, /منى \(الأم\)/);
  await w((c) => health!.giveDose(c, ctx(), { medication_id: m.id, slot: '10:00' }));
  await assert.rejects(() => w((c) => health!.giveDose(c, ctx(), { medication_id: m.id, slot: '10:00' })), /Already/);
  await assert.rejects(() => w((c) => health!.giveDose(c, ctx(), { medication_id: m.id, slot: '13:00', given: false })), /Why/);
  await w((c) => health!.giveDose(c, ctx(), { medication_id: m.id, slot: '13:00', given: false, note: 'كانت نايمة' }));
  const due = await w((c) => health!.dosesDue(c, ctx()));
  assert.deepEqual(due.filter((x) => x.medication_id === m.id).map((x) => x.state), ['given', 'skipped']);
  await assert.rejects(() => db!.tq(T, `UPDATE nursery_med_doses SET note='x' WHERE tenant_id=$1`, [T]), /append-only|not allowed|denied/i);
});

test('an incident reaches the family at once and is acknowledged once', { skip }, async () => {
  const i = await w((c) => health!.recordIncident(c, ctx(), { child_id: K.laila, kind: 'fall', severity: 'minor', description: 'وقعت في الجنينة وخبطت ركبتها', action_taken: 'اتغسل الجرح واتحط عليه لزقة' }));
  assert.match(i.code, /^INC-\d{5}$/);
  assert.equal(i.parent_told, true);
  await w((c) => health!.acknowledgeIncident(c, T, i.id, 'منى', 'شكرًا'));
  await assert.rejects(() => w((c) => health!.acknowledgeIncident(c, T, i.id, 'منى', null)), /Already/);
});

test('bills: one per child per month, sibling discount, a one-off fee once, a late charge carried', { skip }, async () => {
  await w(async (c) => {
    for (const k of [K.laila, K.yousef]) {
      await c.query(`INSERT INTO nursery_child_fees (tenant_id, child_id, fee_id) VALUES ($1,$2,$3),($1,$2,$4)`, [T, k, FEE_TUITION, FEE_REG]);
    }
    await c.query(`INSERT INTO nursery_charges (tenant_id, child_id, kind, name, amount, day) VALUES ($1,$2,'other','رحلة الحديقة',75,$3)`, [T, K.yousef, core!.localDay(TZ)]);
  });
  const period = core!.localDay(TZ).slice(0, 7);
  const run = await w((c) => fees!.runBilling(c, ctx(), { period, child_ids: [K.laila, K.yousef] }));
  assert.equal(run.created, 2);
  const bills = await db!.tq<any>(T, `SELECT child_id, total, discount, lines FROM nursery_bills WHERE tenant_id=$1 AND period=$2`, [T, period]);
  const laila = bills.find((b) => b.child_id === K.laila); const yousef = bills.find((b) => b.child_id === K.yousef);
  assert.equal(Number(laila.total), 2500, 'the first child: full tuition + registration');
  assert.equal(Number(yousef.discount), 200, '10% sibling discount on tuition only (registration opts out)');
  assert.equal(Number(yousef.total), 2000 - 200 + 500 + 75);
  const again = await w((c) => fees!.runBilling(c, ctx(), { period, child_ids: [K.laila, K.yousef] }));
  assert.equal(again.created, 0, 'pressing it twice issues nothing twice');
  const [y, m] = period.split('-').map(Number);
  const next = `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}`;
  const later = await w((c) => fees!.draftLines(c, ctx(), K.laila, next));
  assert.deepEqual(later.lines.map((l) => l.name), ['مصروفات شهرية'], 'registration is billed once');
  const ch = await db!.tq<any>(T, `SELECT status FROM nursery_charges WHERE tenant_id=$1 AND child_id=$2 AND name='رحلة الحديقة'`, [T, K.yousef]);
  assert.equal(ch[0].status, 'billed');
});

test('paying a bill is an invoice at a till, at 0% VAT even when the store taxes the rest', { skip }, async () => {
  const period = core!.localDay(TZ).slice(0, 7);
  const b = (await db!.tq<any>(T, `SELECT id, total FROM nursery_bills WHERE tenant_id=$1 AND child_id=$2 AND period=$3`, [T, K.laila, period]))[0];
  const taxed = { tax: { enabled: true, rate: 14, inclusive: false } };
  const r = await w((c) => fees!.payBill(c, ctx(), till(taxed), { bill_id: b.id, amount: 1000, payments: [{ method: 'cash', amount: 1000 }] }));
  assert.equal(r.bill.status, 'partial');
  assert.equal(Number(r.sale.total), 1000, 'no tax on school fees');
  await assert.rejects(() => w((c) => fees!.payBill(c, ctx(), till(taxed), { bill_id: b.id, amount: 5000, payments: [{ method: 'cash', amount: 5000 }] })), /range/);
  await assert.rejects(() => w((c) => fees!.voidBill(c, ctx(), b.id, 'غلط')), /paid/);
  const done = await w((c) => fees!.payBill(c, ctx(), till(taxed), { bill_id: b.id, amount: 1500, payments: [{ method: 'card', amount: 1500 }] }));
  assert.equal(done.bill.status, 'paid');
  const pays = await db!.tq<any>(T, `SELECT count(*)::int AS n FROM nursery_bill_payments WHERE tenant_id=$1 AND bill_id=$2`, [T, b.id]);
  assert.equal(pays[0].n, 2);
});

test('voiding an unpaid bill puts its one-off fees and charges back in line', { skip }, async () => {
  const period = core!.localDay(TZ).slice(0, 7);
  const b = (await db!.tq<any>(T, `SELECT id FROM nursery_bills WHERE tenant_id=$1 AND child_id=$2 AND period=$3`, [T, K.yousef, period]))[0];
  await w((c) => fees!.voidBill(c, ctx(), b.id, 'اتعملت بالغلط'));
  const once = await db!.tq<any>(T, `SELECT billed_once FROM nursery_child_fees WHERE tenant_id=$1 AND child_id=$2 AND fee_id=$3`, [T, K.yousef, FEE_REG]);
  assert.equal(once[0].billed_once, false);
  const ch = await db!.tq<any>(T, `SELECT status FROM nursery_charges WHERE tenant_id=$1 AND child_id=$2 AND name='رحلة الحديقة'`, [T, K.yousef]);
  assert.equal(ch[0].status, 'pending');
  const re = await w((c) => fees!.runBilling(c, ctx(), { period, child_ids: [K.yousef] }));
  assert.equal(re.created, 1, 'and the month can be billed again');
});

test('photos: a family sees its own child and the group photo it is in — never another child', { skip }, async () => {
  const own = await w(async (c) => (await media!.saveNurseryPhoto(c, T, userA, await png([200, 30, 30]), 'image/png', 'a.png')).id);
  const other = await w(async (c) => (await media!.saveNurseryPhoto(c, T, userA, await png([30, 200, 30]), 'image/png', 'b.png')).id);
  const group = await w(async (c) => (await media!.saveNurseryPhoto(c, T, userA, await png([30, 30, 200]), 'image/png', 'g.png')).id);
  await w((c) => book!.addEntry(c, ctx(), { child_ids: [K.laila], kind: 'photo', media_ids: [own] }));
  await w((c) => book!.addEntry(c, ctx(), { child_ids: [K.omar], kind: 'photo', media_ids: [other] }));
  await w((c) => book!.addEntry(c, ctx(), { child_ids: [K.laila, K.omar], kind: 'activity', payload: { title: 'رسم' }, media_ids: [group] }));
  const mama = P.mama.customer_id; const samy = P.samy.customer_id;
  assert.ok(await w((c) => media!.familyPhoto(c, T, mama, own)));
  assert.ok(await w((c) => media!.familyPhoto(c, T, mama, group)));
  assert.ok(await w((c) => media!.familyPhoto(c, T, samy, group)));
  await assert.rejects(() => w((c) => media!.familyPhoto(c, T, mama, other)), /not found/i);
  const pub = await db!.tq<any>(T, `SELECT is_public FROM media_assets WHERE tenant_id=$1 AND id=$2`, [T, own]);
  assert.equal(pub[0].is_public, false, 'the open /media door never serves it');
});

test('the bus: a trip starts once, «nearly there» tells the stop, a child left on the pm bus is shouted about', { skip }, async () => {
  const { route, stop } = await w(async (c) => {
    const r = (await c.query(`INSERT INTO nursery_bus_routes (tenant_id, branch_id, name) VALUES ($1,$2,'خط المعادي') RETURNING id`, [T, BRANCH])).rows[0].id;
    const s = (await c.query(`INSERT INTO nursery_bus_stops (tenant_id, route_id, name, sort) VALUES ($1,$2,'ميدان الحرية',1) RETURNING id`, [T, r])).rows[0].id;
    await bus!.setRider(c, ctx(), { child_id: K.laila, route_id: r, stop_id: s });
    return { route: r, stop: s };
  });
  const t1 = await w((c) => bus!.trip(c, ctx(), route, 'pm', true));
  const t2 = await w((c) => bus!.trip(c, ctx(), route, 'pm', true));
  assert.equal(t1.trip.id, t2.trip.id);
  const near = await w((c) => bus!.tripEvent(c, ctx(), { trip_id: t1.trip.id, kind: 'near', stop_id: stop }));
  assert.ok(near.told >= 1);
  await w((c) => bus!.tripEvent(c, ctx(), { trip_id: t1.trip.id, kind: 'boarded', stop_id: stop, child_id: K.laila }));
  const fin = await w((c) => bus!.finishTrip(c, ctx(), t1.trip.id));
  assert.deepEqual(fin.still_on_bus, ['ليلى أحمد']);
});

test('the clock marks an expected child absent once, and a later arrival still counts', { skip }, async () => {
  const fresh = await child('سلمى');
  await person(fresh, 'أم سلمى', '01099990000', { payer: true });
  await db!.pq(`UPDATE tenants SET settings = jsonb_set(coalesce(settings,'{}'::jsonb), '{nursery}', $2::jsonb, true) WHERE id=$1`, [T, JSON.stringify({ working_days: [0, 1, 2, 3, 4, 5, 6], absence_alert_at: '00:00', closes_at: '23:59', auto_report: false })]);
  await ticks!.nurseryTick(true);
  await ticks!.nurseryTick(true);
  const a = await db!.tq<any>(T, `SELECT status FROM nursery_attendance WHERE tenant_id=$1 AND child_id=$2`, [T, fresh]);
  assert.equal(a[0].status, 'absent');
  const msgs = await db!.tq<any>(T, `SELECT count(*)::int AS n FROM message_outbox WHERE tenant_id=$1 AND event='nursery_absent' AND doc_id=$2`, [T, fresh]);
  assert.equal(msgs[0].n, 1, 'asked once');
  await w((c) => gate!.checkIn(c, ctx(), { child_id: fresh }));
  const b = await db!.tq<any>(T, `SELECT status, in_at FROM nursery_attendance WHERE tenant_id=$1 AND child_id=$2`, [T, fresh]);
  assert.equal(b[0].status, 'present'); assert.ok(b[0].in_at);
});

test('another nursery sees none of it', { skip }, async () => {
  const B = await plat!.createStore({ template: 'NURSERY', name: 'حضانة تانية', slug: 'other-nursery', owner: { name: 'س', username: 'owner' }, branch: { name: 'ر' } }, platformActor);
  const seen = await db!.withTenant(B.tenant.id, (c: any) => c.query(`SELECT count(*)::int AS n FROM nursery_children`));
  assert.equal(seen.rows[0].n, 0);
  const people = await db!.withTenant(B.tenant.id, (c: any) => c.query(`SELECT count(*)::int AS n FROM nursery_people`));
  assert.equal(people.rows[0].n, 0);
});
