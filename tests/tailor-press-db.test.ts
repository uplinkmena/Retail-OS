/**
 * The tailor and the print shop on the job engine, against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * The tailor: a customer's people are kept with every time they were measured (the newest in use, the change since
 * last time said out loud, the same card saved twice leaves one row); a line is priced with its fabric and options;
 * the fitting has a date; an order can be repeated.
 * The print shop: the quantity breaks the price and the minimum holds; a proof goes to the customer, who approves it
 * or sends it back; NOTHING is printed on a proof nobody approved; another shop sees none of it.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const plat = url ? require('../src/modules/platform/service') as typeof import('../src/modules/platform/service') : null;
const shifts = url ? require('../src/modules/pos/shifts') as typeof import('../src/modules/pos/shifts') : null;
const ws = url ? require('../src/modules/workshop/core') as typeof import('../src/modules/workshop/core') : null;
const tl = url ? require('../src/modules/workshop/tailor') as typeof import('../src/modules/workshop/tailor') : null;
const pr = url ? require('../src/modules/workshop/press') as typeof import('../src/modules/workshop/press') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const platformActor = { type: 'platform' as const, id: null, label: 'test' };
type Shop = { T: string; user: string; branch: string; shift: string; modules: Set<string>; settings: any };
let TA: Shop, PA: Shop, PB: Shop;
const actor = (s: Shop) => ({ type: 'user' as const, id: s.user, label: 'owner' });
const ctx = (s: Shop) => ({ tenantId: s.T, actor: actor(s), userId: s.user, userLabel: 'المعلم', timezone: 'Africa/Cairo', country: 'EG', settings: s.settings });
const w = (s: Shop, fn: (c: any) => Promise<any>) => db!.withTenant(s.T, fn);
const tq = (s: Shop, q: string, p: any[] = []) => db!.tq<any>(s.T, q, p);

async function store(template: string, slug: string, trade: 'tailor' | 'print'): Promise<Shop> {
  const A = await plat!.createStore({ template, name: slug, slug, owner: { name: 'owner', username: 'owner' }, branch: { name: 'المحل' } }, platformActor);
  const T = A.tenant.id;
  const modules = new Set((await db!.pq<any>(`SELECT module FROM tenant_modules WHERE tenant_id=$1 AND enabled`, [T])).map((r) => r.module));
  return db!.withTenant(T, async (c: any) => {
    const user = (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id;
    const branch = (await c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [T])).rows[0].id;
    const reg = (await c.query(`INSERT INTO registers(tenant_id, branch_id, code, name) VALUES ($1,$2,'R1','خزنة') RETURNING id`, [T, branch])).rows[0].id;
    const shift = (await shifts!.openShift(c, { tenantId: T, actor: { type: 'user', id: user, label: 'owner' }, userId: user, userLabel: 'owner' } as any, { register_id: reg, opening_float: 500 })).id;
    const settings = await ws!.saveSettings(c, T, {}, { trades: [trade], deposit_pct: 50 });
    return { T, user, branch, shift, modules, settings };
  });
}
const customer = (s: Shop, name: string, phone: string) => w(s, (c) => ws!.findOrMakeCustomer(c, ctx(s), name, phone));
const item = async (s: Shop, name: string) => (await tq(s, `SELECT * FROM ws_item_types WHERE tenant_id=$1 AND name=$2`, [s.T, name]))[0];

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  TA = await store('TAILOR', 'tailor-a', 'tailor'); PA = await store('PRINT_SHOP', 'press-a', 'print'); PB = await store('PRINT_SHOP', 'press-b', 'print');
});
after(async () => { if (db) await db.pool.end(); });

let SUIT: any, TROUSERS: any, ALTER: any; let AHMED: string;
test('a tailor opens with its garments, each with the measurements it needs; a print shop with its price breaks', { skip }, async () => {
  assert.ok(TA.modules.has('tailoring') && TA.modules.has('workshop') && PA.modules.has('print_shop'));
  assert.deepEqual(TA.settings.stages.tailor, ['قص', 'خياطة', 'بروفة', 'تشطيب وكوي']);
  SUIT = await item(TA, 'بدلة رجالي (جاكيت + بنطلون)'); TROUSERS = await item(TA, 'بنطلون'); ALTER = await item(TA, 'تعديل (تقصير / تضييق)');
  assert.ok(SUIT.meta.measures.includes('chest') && SUIT.meta.measures.includes('trouser_length'), 'a suit needs both halves');
  assert.deepEqual(TROUSERS.meta.measures, ['waist', 'hips', 'rise', 'thigh', 'trouser_length', 'bottom']);
  assert.deepEqual(ALTER.meta.measures, [], 'a quick alteration needs no sizes');
  const cards = await item(PA, 'كارت شخصي');
  assert.equal(cards.tiers.length, 3); assert.equal(Number(cards.meta.min_total), 100);
  AHMED = await customer(TA, 'أحمد محمود', '01011112222');
});

test('a line is priced with the fabric from the shop, the options, and the rush', { skip }, () => {
  const p = ws!.priceLine({ ...SUIT, price: 2500, min_charge: 0 }, { qty: 1, options: { lining: 'حرير', rush: 'مستعجل' }, spec: { fabric: { source: 'shop', name: 'صوف إيطالي', metres: 3.2, price_per_m: 450 } } });
  assert.equal(p.total, 4865, '2500 × 1.25 + 300 silk lining + 3.2 m × 450');
  assert.equal(p.extras, 1740, 'the lining and the fabric are what sits on top of the work');
  assert.equal(ws!.priceLine(SUIT, { qty: 1, options: {}, spec: { fabric: { source: 'own', name: 'قماش العميل', metres: 3.2 } } }).total, 2500, 'the customer\'s own fabric costs nothing here');
  assert.equal(ws!.priceLine(ALTER, { qty: 3, options: {} }).total, 240, 'three alterations');
});

let JOB1: string; const DUE = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
test('an order measures each person once, and the sizes go to their file; the next card fills itself and says what changed', { skip }, async () => {
  const suitSizes = { neck: 40, shoulder: 47, chest: 104, waist: 92, hips: 100, sleeve: 63, length: 76, thigh: 62, rise: 29, trouser_length: 104, bottom: 22 };
  const v = await w(TA, (c) => ws!.createJob(c, ctx(TA), { customer_id: AHMED, customer_label: 'أحمد محمود', phone: '01011112222', title: 'بدلة العيد', trade: 'tailor', due_on: DUE,
    lines: [{ item_type_id: SUIT.id, qty: 1, options: { lining: 'حرير' }, spec: { person: 'أحمد', measures: suitSizes, fabric: { source: 'shop', name: 'صوف', metres: 3.2, price_per_m: 450 } } },
      { item_type_id: TROUSERS.id, qty: 1, spec: { person: 'يوسف (الابن)', gender: 'child', measures: { waist: 70, hips: 82, trouser_length: 90 } } }] }));
  JOB1 = v.job.id;
  assert.equal(v.job.trade, 'tailor'); assert.equal(v.job.status, 'quoted'); assert.equal(v.lines.length, 2);
  assert.equal(v.lines[0].spec.measures.chest, 104, 'the order keeps the sizes it was cut to');
  const people = await w(TA, (c) => tl!.listProfiles(c, TA.T, AHMED));
  assert.deepEqual(people.map((p: any) => p.person).sort(), ['أحمد', 'يوسف (الابن)']);
  const ahmed = people.find((p: any) => p.person === 'أحمد');
  assert.equal(ahmed.latest.sizes.chest, 104); assert.equal(ahmed.times, 1); assert.deepEqual(ahmed.diff, {});

  // a month later he has put on weight: the new card is a new row, and the difference is said out loud
  await w(TA, (c) => ws!.createJob(c, ctx(TA), { customer_id: AHMED, customer_label: 'أحمد محمود', trade: 'tailor',
    lines: [{ item_type_id: SUIT.id, qty: 1, spec: { person: 'أحمد', profile_id: ahmed.id, measures: { ...suitSizes, chest: 106, waist: 94 } } }] }));
  let again = (await w(TA, (c) => tl!.listProfiles(c, TA.T, AHMED))).find((p: any) => p.person === 'أحمد');
  assert.equal(again.times, 2); assert.equal(again.latest.sizes.chest, 106); assert.deepEqual(again.diff, { chest: 2, waist: 2 });
  // saving the very same card again changes nothing
  assert.equal(await w(TA, (c) => tl!.saveSizes(c, ctx(TA), ahmed.id, { ...suitSizes, chest: 106, waist: 94 })), false);
  // an order that only touches the waist keeps every other number of the newest set
  await w(TA, (c) => tl!.saveSizes(c, ctx(TA), ahmed.id, { waist: 95 }));
  again = (await w(TA, (c) => tl!.listProfiles(c, TA.T, AHMED))).find((p: any) => p.person === 'أحمد');
  assert.equal(again.times, 3); assert.equal(again.latest.sizes.waist, 95); assert.equal(again.latest.sizes.shoulder, 47, 'the rest stays');
  // numbers that are not sizes never get in
  assert.deepEqual(tl!.cleanSizes({ chest: '104.04', waist: 4, hips: 'x', wingspan: 180, neck: 400 }), { chest: 104 });
});

test('the deposit starts the work; the fitting has a date and shows on the day, and the load of the weeks is counted in pieces', { skip }, async () => {
  const j = await tq(TA, `SELECT total, deposit_required FROM ws_jobs WHERE id=$1`, [JOB1]);
  assert.equal(Number(j[0].total), 4840, 'the suit 2500 + silk lining 300 + 3.2 m × 450, and the trousers 600');
  assert.equal(Number(j[0].deposit_required), 2420);
  const v = await w(TA, (c) => ws!.takePayment(c, ctx(TA), JOB1, { amount: Number(j[0].deposit_required), method: 'cash' }));
  assert.equal(v.job.status, 'in_progress'); assert.equal(v.job.stage, 'قص');
  const f = await w(TA, (c) => ws!.setFitting(c, ctx(TA), JOB1, new Date(Date.now() + 20 * 3600000).toISOString()));
  assert.ok(f.job.fitting_at);
  const day = await w(TA, (c) => ws!.home(c, ctx(TA)));
  assert.ok(day.fittings.some((x: any) => x.id === JOB1), 'a fitting today or tomorrow is on the day');
  assert.ok(day.load.some((x: any) => x.day === DUE && x.pieces === 2 && x.jobs === 1), 'the two pieces are due on their day');
  const tboard = await w(TA, (c) => ws!.listJobs(c, TA.T, { tab: 'open', q: '' } as any));
  assert.equal(Number(tboard.find((x: any) => x.id === JOB1)?.pieces), 2, 'the board card counts pieces');
});

test('«اعمل زيها»: the same lines at today\'s prices, a typed price kept', { skip }, async () => {
  const src = await w(TA, (c) => ws!.createJob(c, ctx(TA), { customer_id: AHMED, customer_label: 'أحمد محمود', trade: 'tailor', lines: [{ item_type_id: ALTER.id, qty: 2, unit_price: 100, options: {} }, { item_type_id: ALTER.id, qty: 1, options: {} }] }));
  await tq(TA, `UPDATE ws_item_types SET price=90 WHERE id=$1`, [ALTER.id]);
  const copy = await w(TA, (c) => ws!.repeatJob(c, ctx(TA), src.job.id));
  assert.notEqual(copy.job.id, src.job.id); assert.equal(copy.job.status, 'quoted'); assert.equal(copy.lines.length, 2);
  assert.equal(copy.lines[0].unit_price, 100, 'the price somebody typed is kept');
  assert.equal(copy.lines[1].unit_price, 90, 'the other one follows today\'s price');
  assert.match(copy.job.request_text, /^زي J-\d{5}/);
});

test('in the print shop the quantity breaks the price, and a small order still pays its minimum', { skip }, async () => {
  const cards = await item(PA, 'كارت شخصي'); const a5 = await item(PA, 'فلاير A5');
  const total = (qty: number, options: any = {}) => ws!.priceLine(cards, { qty, options }).total;
  assert.equal(total(50), 100, '50 × 1.2 = 60 — under the minimum of 100');
  assert.equal(total(100), 120); assert.equal(total(500), 350, '500 at the first break'); assert.equal(total(1000), 600); assert.equal(total(5000), 2250);
  assert.equal(total(500, { paper: 'ماط 300 جم', sides: 'وجهين' }), 483, '350 × 1.38');
  assert.equal(ws!.priceLine(cards, { qty: 500, unit_price: 1 }).total, 500, 'a typed price beats the breaks');
  assert.equal(ws!.priceLine(a5, { qty: 1000, options: {} }).total, 1000);
  const banner = await item(PA, 'بنر فلكس');
  assert.equal(ws!.priceLine(banner, { qty: 1, width_cm: 300, height_cm: 100, options: { material: 'فلكس مضيء' } }).total, 432, '3 m² × 120 × 1.2');
  assert.equal(ws!.priceLine(banner, { qty: 1, width_cm: 50, height_cm: 50, options: {} }).total, 150, 'a small banner pays the minimum');
});

let PJOB: any, CUST: string, OTHER: string;
test('nothing is printed on a proof nobody approved: sent, sent back, sent again, approved — only then does it move', { skip }, async () => {
  CUST = await customer(PA, 'منى عادل', '01022223333'); OTHER = await customer(PA, 'هاني فاروق', '01033334444');
  const sign = await item(PA, 'لافتة محل');
  PJOB = (await w(PA, (c) => ws!.createJob(c, ctx(PA), { customer_id: CUST, customer_label: 'منى عادل', title: 'لافتة الصيدلية', trade: 'print', lines: [{ item_type_id: sign.id, width_cm: 300, height_cm: 80, qty: 1, options: { material: 'ألوميتال بوند', light: 'ليد' } }] }))).job;
  await w(PA, (c) => ws!.takePayment(c, ctx(PA), PJOB.id, { amount: PJOB.deposit_required, method: 'cash' }));
  let v = await w(PA, (c) => ws!.moveStage(c, ctx(PA), PJOB.id, { to: 'next' }));
  assert.equal(v.job.stage, 'بروفة', 'design is done, the proof stage is next');
  await assert.rejects(() => w(PA, (c) => ws!.moveStage(c, ctx(PA), PJOB.id, { to: 'next' })), /No approved proof/, 'no proof at all: no printing');

  const p1 = await w(PA, (c) => pr!.addProof(c, ctx(PA), PJOB.id, { media_id: randomUUID(), note: 'النسخة الأولى' }));
  assert.equal(p1.version, 1); assert.equal(p1.status, 'draft');
  const sent = await w(PA, (c) => pr!.markSent(c, ctx(PA), p1.id));
  assert.equal(sent.proof.status, 'sent');
  await assert.rejects(() => w(PA, (c) => ws!.moveStage(c, ctx(PA), PJOB.id, { to: 'next' })), /No approved proof/, 'sent is not approved');
  // somebody else's customer cannot decide it; the right one must say what to change
  await assert.rejects(() => w(PA, (c) => pr!.decide(c, null, PA.T, p1.id, { decision: 'approved', by: 'customer', customer_id: OTHER })), /not found/i);
  await assert.rejects(() => w(PA, (c) => pr!.decide(c, null, PA.T, p1.id, { decision: 'changes', by: 'customer', customer_id: CUST })), /ما|اكتب|Say what/i);
  const back = await w(PA, async (c) => { const r = await pr!.decide(c, null, PA.T, p1.id, { decision: 'changes', note: 'الخط أكبر واللون أزرق', by: 'customer', customer_id: CUST }); await ws!.afterProof(c, ctx(PA), PJOB.id, 'changes', 'الخط أكبر واللون أزرق', 'العميل', 1); return r; });
  assert.equal(back.proof.status, 'changes'); assert.equal(back.proof.decided_by, 'العميل');
  assert.equal((await tq(PA, `SELECT stage FROM ws_jobs WHERE id=$1`, [PJOB.id]))[0].stage, 'تصميم', 'sent back, the job goes back to design');
  const wait = await w(PA, (c) => pr!.waiting(c, PA.T));
  assert.equal(wait.changes.length, 1); assert.equal(wait.sent.length, 0);
  const board = await w(PA, (c) => ws!.listJobs(c, PA.T, { tab: 'open', q: '' } as any));
  assert.equal(board.find((x: any) => x.id === PJOB.id)?.proof_status, 'changes', 'the board says where the proof stands');

  // the second version replaces the first (the record stays), goes out, and is approved
  const p2 = await w(PA, (c) => pr!.addProof(c, ctx(PA), PJOB.id, { media_id: randomUUID(), note: 'بعد التعديل' }));
  assert.equal(p2.version, 2);
  assert.equal((await tq(PA, `SELECT status FROM pr_proofs WHERE id=$1`, [p1.id]))[0].status, 'replaced');
  await w(PA, (c) => ws!.moveStage(c, ctx(PA), PJOB.id, { to: 'next' }));
  await w(PA, (c) => pr!.markSent(c, ctx(PA), p2.id));
  assert.equal((await w(PA, (c) => pr!.waiting(c, PA.T))).sent.length, 1, 'the day shows a proof waiting on the customer');
  await w(PA, (c) => pr!.decide(c, null, PA.T, p2.id, { decision: 'approved', by: 'customer', customer_id: CUST }));
  v = await w(PA, (c) => ws!.moveStage(c, ctx(PA), PJOB.id, { to: 'next' }));
  assert.equal(v.job.stage, 'طباعة', 'approved — printing may start');
  await assert.rejects(() => w(PA, (c) => pr!.decide(c, null, PA.T, p2.id, { decision: 'changes', note: 'غيرت رأيي', by: 'customer', customer_id: CUST })), /not waiting|مش مستنية/i, 'a decision is made once');
  const all = await w(PA, (c) => pr!.listProofs(c, PA.T, PJOB.id));
  assert.deepEqual(all.map((p: any) => p.status), ['approved', 'replaced'], 'both versions are in the record, newest first');
});

test('an approval by hand needs its words; a new version after approval has to be approved again', { skip }, async () => {
  const sticker = await item(PA, 'ستيكر');
  const j = (await w(PA, (c) => ws!.createJob(c, ctx(PA), { customer_id: OTHER, customer_label: 'هاني فاروق', trade: 'print', lines: [{ item_type_id: sticker.id, width_cm: 100, height_cm: 100, qty: 1, options: {} }] }))).job;
  await w(PA, (c) => ws!.takePayment(c, ctx(PA), j.id, { amount: j.deposit_required, method: 'cash' }));
  await w(PA, (c) => ws!.moveStage(c, ctx(PA), j.id, { to: 'next' }));
  await assert.rejects(() => w(PA, (c) => pr!.recordApproval(c, ctx(PA), j.id, ' ')), /how it was agreed|اتوافق/i);
  const a = await w(PA, (c) => pr!.recordApproval(c, ctx(PA), j.id, 'وافق على واتساب الساعة 3'));
  assert.equal(a.status, 'approved'); assert.equal(a.media_id, null); assert.equal(a.decided_by, 'المعلم');
  const v = await w(PA, (c) => ws!.moveStage(c, ctx(PA), j.id, { to: 'next' }));
  assert.equal(v.job.stage, 'طباعة');
  // the customer asked for another version after that: it is a draft again, and the old approval does not cover it
  await w(PA, (c) => pr!.addProof(c, ctx(PA), j.id, { media_id: randomUUID() }));
  await assert.rejects(() => w(PA, (c) => pr!.assertProofApproved(c, PA.T, j.id)), /No approved proof/);
});

test('the other print shop sees none of it', { skip }, async () => {
  assert.equal((await tq(PB, `SELECT count(*)::int AS n FROM pr_proofs`))[0].n, 0);
  assert.equal((await tq(PB, `SELECT count(*)::int AS n FROM ws_jobs`))[0].n, 0);
  assert.equal((await tq(PB, `SELECT count(*)::int AS n FROM tl_profiles`))[0].n, 0);
  assert.equal((await w(PB, (c) => pr!.listProofs(c, PB.T, PJOB.id))).length, 0);
  await assert.rejects(() => w(PB, (c) => pr!.addProof(c, ctx(PB), PJOB.id, { media_id: randomUUID() })), /not found/i);
});
