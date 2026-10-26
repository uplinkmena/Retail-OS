/**
 * The vet clinic, against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * What matters: the clinic opens ready (services, vaccines as stock and as a schedule) once; an owner is one
 * person per phone; the queue numbers the day and a pet already inside is not queued twice; the exam's bill
 * becomes one invoice that takes the vaccine out of the stock; a vaccine sets its next date and the owner is
 * reminded once; a vaccine struck off leaves the bill; boarding bills the nights; another clinic sees none of it.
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
const vet = url ? require('../src/modules/vet/core') as typeof import('../src/modules/vet/core') : null;
const ticks = url ? require('../src/modules/vet/ticks') as typeof import('../src/modules/vet/ticks') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const TZ = 'Africa/Cairo';
const platformActor = { type: 'platform' as const, id: null, label: 'test' };
type Shop = { T: string; user: string; branch: string; wh: string; reg: string; shift: string; modules: Set<string> };
let S: Shop, O: Shop;

const actor = (s: Shop) => ({ type: 'user' as const, id: s.user, label: 'owner' });
const vctx = (s: Shop = S) => ({ tenantId: s.T, actor: actor(s), userId: s.user, userLabel: 'د. منى', timezone: TZ, country: 'EG' });
const till = (s: Shop) => ({ tenantId: s.T, actor: actor(s), userId: s.user, userLabel: 'owner', register: { id: s.reg, branch_id: s.branch, name: 'خزنة' }, branchId: s.branch, warehouseId: s.wh, shiftId: s.shift,
  settings: {}, timezone: TZ, pos: pos!.posSettings({}), inv: inv!.invSettings({}), modules: s.modules, can: () => true, authorized: null } as any);
const tq = (s: Shop, q: string, p: any[] = []) => db!.tq<any>(s.T, q, p);
const ws = (fn: (c: any) => Promise<any>, s: Shop = S) => db!.withTenant(s.T, fn);
const onHand = async (variant: string) => Number((await tq(S, `SELECT coalesce(sum(on_hand),0) AS n FROM stock_levels WHERE tenant_id=$1 AND variant_id=$2`, [S.T, variant]))[0].n);
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });
const plus = (n: number) => { const [y, m, d] = today().split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };

async function store(template: string, slug: string): Promise<Shop> {
  const A = await plat!.createStore({ template, name: slug, slug, owner: { name: 'owner', username: 'owner' }, branch: { name: 'الرئيسي' } }, platformActor);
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
  S = await store('VET_PETS', 'vet-a'); O = await store('VET_PETS', 'vet-b');
});
after(async () => { if (db) await db.pool.end(); });

let TRI: any, RABIES: any, CONSULT: string, OWNER: string, LUCY: any, MAX: any;
test('a clinic opens ready: its services, its vaccines in stock and on a schedule — once', { skip }, async () => {
  assert.ok(S.modules.has('vet_clinic') && S.modules.has('appointments'));
  await ws((c) => vet!.ensureSetup(c, S.T, {}));
  const fresh = (await tq(S, `SELECT settings FROM tenants WHERE id=$1`, [S.T]))[0].settings;
  await ws((c) => vet!.ensureSetup(c, S.T, fresh));
  const types = await tq(S, `SELECT * FROM vet_vaccine_types WHERE tenant_id=$1 ORDER BY sort`, [S.T]);
  assert.equal(types.length, 6);
  assert.ok(types.every((x) => x.variant_id));
  TRI = types.find((x) => x.name === 'الثلاثي (قطط)'); RABIES = types.find((x) => x.name === 'السعار');
  assert.deepEqual(TRI.species, ['cat']);
  CONSULT = (await tq(S, `SELECT v.id FROM products p JOIN product_variants v ON v.product_id=p.id WHERE p.tenant_id=$1 AND p.name='كشف' AND p.kind='service'`, [S.T]))[0].id;
  assert.equal((await tq(S, `SELECT count(*)::int AS n FROM products WHERE tenant_id=$1 AND name='كشف'`, [S.T]))[0].n, 1);
  await ws(async (c) => {
    const v = (await c.query(`SELECT product_id FROM product_variants WHERE tenant_id=$1 AND id=$2`, [S.T, TRI.variant_id])).rows[0];
    await inv!.applyMove(c, { tenantId: S.T, actor: actor(S), settings: inv!.invSettings({}) }, { warehouseId: S.wh, variantId: TRI.variant_id, productId: v.product_id, qty: 10, unitCost: 260, reason: 'receive' });
  });
});

test('an owner is one person per phone; their pets get codes', { skip }, async () => {
  OWNER = await ws((c) => vet!.ensureOwner(c, vctx(), 'نورهان سامي', '01011112222'));
  assert.equal(await ws((c) => vet!.ensureOwner(c, vctx(), 'نورهان', '+201011112222')), OWNER);
  LUCY = await ws((c) => vet!.createPet(c, vctx(), OWNER, { name: 'لوسي', species: 'cat', breed: 'شيرازي', sex: 'female', birth_date: plus(-200), alerts: 'بتخربش' }));
  MAX = await ws((c) => vet!.createPet(c, vctx(), OWNER, { name: 'ماكس', species: 'dog' }));
  assert.match(LUCY.code, /^PET-\d{5}$/);
  assert.notEqual(LUCY.code, MAX.code);
});

let V1: any;
test('the queue numbers the day; a pet already inside is the same visit, not a second one', { skip }, async () => {
  const a = await ws((c) => vet!.checkIn(c, vctx(), S.branch, { pet_id: LUCY.id, kind: 'vaccine', complaint: 'تطعيم ومتابعة' }));
  const b = await ws((c) => vet!.checkIn(c, vctx(), S.branch, { pet_id: MAX.id, kind: 'consult' }));
  const again = await ws((c) => vet!.checkIn(c, vctx(), S.branch, { pet_id: LUCY.id, kind: 'consult' }));
  assert.deepEqual([a.visit.queue_no, b.visit.queue_no], [1, 2]);
  assert.equal(again.again, true); assert.equal(again.visit.id, a.visit.id);
  V1 = a.visit;
});

test('the exam and its bill: one invoice, the vaccine leaves the stock, the next date is set, the file is updated', { skip }, async () => {
  await ws((c) => vet!.startVisit(c, vctx(), V1.id));
  await ws((c) => vet!.saveVisit(c, vctx(), V1.id, { weight_kg: 3.4, temp_c: 38.6, diagnosis: 'سليمة', rx: [{ name: 'فيتامينات', dose: '1 مل', times: 'مرة في اليوم', days: 10 }], items: [{ variant_id: CONSULT, qty: 1 }] }));
  const vac = await ws((c) => vet!.giveVaccine(c, vctx(), LUCY.id, { type_id: TRI.id, visit_id: V1.id, batch_no: 'B-77' }));
  assert.equal(String(vac.next_due_on instanceof Date ? vac.next_due_on.toISOString().slice(0, 10) : vac.next_due_on).slice(0, 10), plus(365));
  // a kitten's second dose: the doctor sets it weeks away
  const kitten = await ws((c) => vet!.giveVaccine(c, vctx(), LUCY.id, { type_id: RABIES.id, visit_id: V1.id, next_due_on: plus(21) }));
  const v = (await tq(S, `SELECT items, total FROM vet_visits WHERE tenant_id=$1 AND id=$2`, [S.T, V1.id]))[0];
  assert.equal(v.items.length, 3);
  assert.equal(Number(v.total), 200 + 450 + 300);
  // struck off by mistake: off the bill too
  await ws((c) => vet!.voidVaccination(c, vctx(), kitten.id));
  assert.equal((await tq(S, `SELECT jsonb_array_length(items) AS n FROM vet_visits WHERE tenant_id=$1 AND id=$2`, [S.T, V1.id]))[0].n, 2);
  const out = await ws((c) => vet!.checkout(c, vctx(), till(S), V1.id, [{ method: 'cash', amount: 650 }]));
  assert.equal(Number(out.sale.total), 650);
  assert.equal(out.visit.status, 'done');
  assert.equal(await onHand(TRI.variant_id), 9);
  const pet = (await tq(S, `SELECT weight_kg, last_visit_at FROM vet_pets WHERE tenant_id=$1 AND id=$2`, [S.T, LUCY.id]))[0];
  assert.equal(Number(pet.weight_kg), 3.4); assert.ok(pet.last_visit_at);
  await assert.rejects(() => ws((c) => vet!.saveVisit(c, vctx(), V1.id, { diagnosis: 'x' })), /closed/i);
});

test('a cancelled visit takes back the vaccines written in it', { skip }, async () => {
  const m = (await tq(S, `SELECT id FROM vet_visits WHERE tenant_id=$1 AND pet_id=$2 AND status='waiting'`, [S.T, MAX.id]))[0];
  const x = await ws((c) => vet!.giveVaccine(c, vctx(), MAX.id, { type_id: RABIES.id, visit_id: m.id }));
  await ws((c) => vet!.cancelVisit(c, vctx(), m.id));
  assert.equal((await tq(S, `SELECT status FROM vet_vaccinations WHERE tenant_id=$1 AND id=$2`, [S.T, x.id]))[0].status, 'void');
});

test('due vaccines: the latest dose of each counts, and the owner is reminded once', { skip }, async () => {
  // given elsewhere a year ago minus two days: due in two days
  await ws((c) => vet!.giveVaccine(c, vctx(), MAX.id, { type_id: RABIES.id, given_on: plus(-363), elsewhere: true }));
  const due = await ws((c) => vet!.dueVaccines(c, S.T, today(), 7));
  assert.equal(due.length, 1);
  assert.equal(due[0].pet_name, 'ماكس'); assert.equal(Number(due[0].days_left), 2);
  await ticks!.vetTick(true); await ticks!.vetTick(true);
  const r = await tq(S, `SELECT reminded_at FROM vet_vaccinations WHERE tenant_id=$1 AND pet_id=$2 AND status='given'`, [S.T, MAX.id]);
  assert.ok(r[0].reminded_at);
  // Lucy's triple is a year away: not due
  assert.ok(!due.some((d: any) => d.pet_name === 'لوسي'));
});

test('boarding: booked, in, out — the nights at the agreed rate on one invoice; no double booking', { skip }, async () => {
  const st = await ws((c) => vet!.createStay(c, vctx(), S.branch, { pet_id: LUCY.id, from_on: today(), to_on: plus(3), rate: 180, cage: 'A2', check_in: true }, vet!.vetSettings({})));
  await assert.rejects(() => ws((c) => vet!.createStay(c, vctx(), S.branch, { pet_id: LUCY.id, from_on: plus(1), to_on: plus(2) }, vet!.vetSettings({}))), /booked/i);
  const out = await ws((c) => vet!.stayOut(c, vctx(), till(S), st.id, [{ method: 'cash', amount: 180 }]));
  assert.equal(out.stay.nights, 1, 'out the same day = one night');
  assert.equal(Number(out.sale.total), 180);
});

test('another clinic sees none of it', { skip }, async () => {
  assert.equal((await tq(O, `SELECT count(*)::int AS n FROM vet_pets`))[0].n, 0);
  assert.equal((await tq(O, `SELECT count(*)::int AS n FROM vet_visits`))[0].n, 0);
  await assert.rejects(() => ws((c) => vet!.checkIn(c, vctx(O), O.branch, { pet_id: LUCY.id, kind: 'consult' }), O), /not found/i);
});
