/**
 * The workshop, against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * What matters: picking a trade fills the workshop with what it makes; a line is priced from its measurements,
 * its options and the minimum; a measured job is a quote with its deposit; the deposit arriving starts the work in
 * the drawer of whoever took it; the craftsman moves it stage by stage until it is ready; the handover makes one
 * invoice that spends the deposit and takes the rest, once; cancelling pays back and keeps, each written down;
 * craftsmen are owed per job and paid from the drawer; another workshop sees none of it.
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
const ws = url ? require('../src/modules/workshop/core') as typeof import('../src/modules/workshop/core') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const TZ = 'Africa/Cairo';
const platformActor = { type: 'platform' as const, id: null, label: 'test' };
type Shop = { T: string; user: string; branch: string; wh: string; reg: string; shift: string; modules: Set<string>; settings: any };
let S: Shop, O: Shop;
const actor = (s: Shop) => ({ type: 'user' as const, id: s.user, label: 'owner' });
const ctx = (s: Shop = S) => ({ tenantId: s.T, actor: actor(s), userId: s.user, userLabel: 'أ. سعد', timezone: TZ, country: 'EG', settings: s.settings });
const till = (s: Shop) => ({ tenantId: s.T, actor: actor(s), userId: s.user, userLabel: 'owner', register: { id: s.reg, branch_id: s.branch, name: 'خزنة' }, branchId: s.branch, warehouseId: s.wh, shiftId: s.shift,
  settings: {}, timezone: TZ, pos: pos!.posSettings({}), inv: inv!.invSettings({}), modules: s.modules, can: () => true, authorized: null } as any);
const tq = (s: Shop, q: string, p: any[] = []) => db!.tq<any>(s.T, q, p);
const w = (fn: (c: any) => Promise<any>, s: Shop = S) => db!.withTenant(s.T, fn);

async function store(slug: string): Promise<Shop> {
  const A = await plat!.createStore({ template: 'WORKSHOP', name: slug, slug, owner: { name: 'owner', username: 'owner' }, branch: { name: 'الورشة' } }, platformActor);
  const T = A.tenant.id;
  const modules = new Set((await db!.pq<any>(`SELECT module FROM tenant_modules WHERE tenant_id=$1 AND enabled`, [T])).map((r) => r.module));
  return db!.withTenant(T, async (c: any) => {
    const user = (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id;
    const wh = (await c.query(`SELECT id FROM warehouses WHERE tenant_id=$1`, [T])).rows[0].id;
    const branch = (await c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [T])).rows[0].id;
    const reg = (await c.query(`INSERT INTO registers(tenant_id, branch_id, code, name) VALUES ($1,$2,'R1','خزنة') RETURNING id`, [T, branch])).rows[0].id;
    const shift = (await shifts!.openShift(c, { tenantId: T, actor: { type: 'user', id: user, label: 'owner' }, userId: user, userLabel: 'owner' } as any, { register_id: reg, opening_float: 500 })).id;
    return { T, user, branch, wh, reg, shift, modules, settings: ws!.wsSettings({}) };
  });
}

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  S = await store('alu-a'); O = await store('alu-b');
});
after(async () => { if (db) await db.pool.end(); });

let WINDOW: any, EXTRA: any;
test('choosing a trade fills the workshop with what it makes — once', { skip }, async () => {
  assert.ok(S.modules.has('workshop') && S.modules.has('pos'));
  S.settings = await w((c) => ws!.saveSettings(c, S.T, {}, { trades: ['aluminium'], deposit_pct: 50 }));
  assert.deepEqual(S.settings.seeded, ['aluminium']); assert.deepEqual(S.settings.stages.aluminium, ['قص', 'تجميع', 'تركيب الزجاج']);
  const items = await tq(S, `SELECT * FROM ws_item_types WHERE tenant_id=$1 ORDER BY sort`, [S.T]);
  assert.equal(items.length, 7);
  S.settings = await w((c) => ws!.saveSettings(c, S.T, { workshop: S.settings }, { trades: ['aluminium'] }));
  assert.equal((await tq(S, `SELECT count(*)::int AS n FROM ws_item_types WHERE tenant_id=$1`, [S.T]))[0].n, 7, 'saving again adds nothing');
  WINDOW = items.find((i: any) => i.name === 'شباك سحاب'); EXTRA = items.find((i: any) => i.pricing === 'piece');
});

test('a line is priced from its measurements, its options and the minimum charge', { skip }, () => {
  const it = { ...WINDOW, price: 1800, min_charge: 0 };
  const p = ws!.priceLine(it, { width_cm: 150, height_cm: 120, qty: 2, options: { color: 'أبيض', glass: 'مزدوج' } });
  assert.equal(p.measure, 1.8); assert.equal(p.pct, 25); assert.equal(p.total, 8100, '1.8 m² × 1800 × 1.25 × 2');
  assert.equal(ws!.priceLine({ ...it, min_charge: 500 }, { width_cm: 30, height_cm: 30, qty: 1 }).total, 500, 'a tiny window still costs the minimum');
  assert.equal(ws!.priceLine({ pricing: 'metre', price: 650, min_charge: 0, options: [] }, { width_cm: 320, qty: 1 }).total, 2080, 'a railing by the metre');
  assert.equal(ws!.priceLine(null, { pricing: 'hour', unit_price: 120, qty: 3 }).total, 360, 'hours with a typed price');
});

let JOB: string;
test('measured on the spot, a job is a quote with its deposit; the deposit arriving starts the work in the taker\'s drawer', { skip }, async () => {
  const cid = await w((c) => ws!.findOrMakeCustomer(c, ctx(), 'أحمد محمود', '01011112222'));
  const v = await w((c) => ws!.createJob(c, ctx(), { customer_id: cid, customer_label: 'أحمد محمود', phone: '01011112222', address: 'المعادي', title: 'شبابيك الدور التاني', trade: 'aluminium', due_on: '2026-11-20',
    lines: [{ item_type_id: WINDOW.id, width_cm: 150, height_cm: 120, qty: 2, options: { color: 'أبيض', glass: 'مزدوج' }, divisions: 2 }, { item_type_id: EXTRA.id, qty: 3 }] }));
  JOB = v.job.id;
  assert.match(v.job.code, /^J-\d{5}$/); assert.equal(v.job.status, 'quoted'); assert.equal(v.job.total, 8550); assert.equal(v.job.deposit_required, 4275); assert.equal(v.lines.length, 2);
  await assert.rejects(() => w((c) => ws!.moveStage(c, ctx(), JOB, { to: 'next' })), /not started/i, 'nothing moves before the deposit');
  const paid = await w((c) => ws!.takePayment(c, ctx(), JOB, { amount: 4275, method: 'cash' }));
  assert.equal(paid.job.status, 'in_progress'); assert.equal(paid.job.stage, 'قص'); assert.equal(paid.job.paid, 4275); assert.equal(paid.job.left, 4275);
  const drawer = (await tq(S, `SELECT coalesce(sum(amount),0) AS cash FROM cash_movements WHERE tenant_id=$1 AND shift_id=$2 AND kind='in'`, [S.T, S.shift]))[0];
  assert.equal(Number(drawer.cash), 4275, 'the cash is in the drawer of whoever took it');
  await assert.rejects(() => w((c) => ws!.updateJob(c, ctx(), JOB, { lines: [{ item_type_id: EXTRA.id, qty: 1 }] })), /started/i, 'the quote is fixed once the work started');
});

test('the craftsman moves it stage by stage until it is ready; the fitting gets its appointment', { skip }, async () => {
  let v = await w((c) => ws!.moveStage(c, ctx(), JOB, { to: 'next', note: 'اتقص' }));
  assert.equal(v.job.stage, 'تجميع');
  v = await w((c) => ws!.moveStage(c, ctx(), JOB, { to: 'next' })); assert.equal(v.job.stage, 'تركيب الزجاج');
  v = await w((c) => ws!.moveStage(c, ctx(), JOB, { to: 'back' })); assert.equal(v.job.stage, 'تجميع');
  v = await w((c) => ws!.moveStage(c, ctx(), JOB, { to: 'تركيب الزجاج' }));
  v = await w((c) => ws!.moveStage(c, ctx(), JOB, { to: 'next' }));
  assert.equal(v.job.status, 'ready'); assert.equal(v.job.stage, null);
  assert.ok(v.stages.some((s: any) => s.stage === 'ready'), 'the story records it');
  v = await w((c) => ws!.setInstall(c, ctx(), JOB, '2026-11-18T10:00:00+02:00'));
  assert.ok(v.job.install_at);
});

test('the handover makes one invoice that spends the deposit and takes the rest — once', { skip }, async () => {
  const r = await w((c) => ws!.handover(c, ctx(), till(S), JOB, [{ method: 'cash', amount: 4275 }]));
  assert.equal(Number(r.sale.total), 8550); assert.equal(r.job.job.status, 'done'); assert.equal(r.job.job.sale_id, r.sale.id); assert.equal(r.job.job.left, 4275, 'what was paid now is on the invoice, not the job');
  const pays = await tq(S, `SELECT method, amount FROM sale_payments WHERE tenant_id=$1 AND sale_id=$2 ORDER BY method`, [S.T, r.sale.id]);
  assert.deepEqual(pays.map((p: any) => [p.method, Number(p.amount)]), [['cash', 4275], ['deposit', 4275]]);
  await assert.rejects(() => w((c) => ws!.handover(c, ctx(), till(S), JOB, [{ method: 'cash', amount: 4275 }])), /ready/i, 'a done job is not handed over again');
});

test('cancelling pays back what goes back and invoices what the workshop keeps', { skip }, async () => {
  const v = await w((c) => ws!.createJob(c, ctx(), { customer_label: 'منى عادل', phone: '01022223333', trade: 'aluminium', lines: [{ item_type_id: WINDOW.id, width_cm: 100, height_cm: 100, qty: 1 }] }));
  assert.equal(v.job.total, 1800); assert.equal(v.job.deposit_required, 900);
  await w((c) => ws!.takePayment(c, ctx(), v.job.id, { amount: 1000, method: 'cash' }));
  const r = await w((c) => ws!.cancelJob(c, ctx(), till(S), v.job.id, { reason: 'العميل غيّر رأيه', refund: 400, method: 'cash' }));
  assert.equal(r.refund, 400); assert.equal(r.kept, 600); assert.equal(Number(r.sale.total), 600); assert.equal(r.job.job.status, 'cancelled'); assert.equal(r.job.job.refunded, 400);
  const out = await tq(S, `SELECT coalesce(sum(amount),0) AS n FROM cash_movements WHERE tenant_id=$1 AND shift_id=$2 AND kind='out'`, [S.T, S.shift]);
  assert.equal(Number(out[0].n), 400, 'the refund left the drawer');
});

test('craftsmen are owed per job and paid from the drawer, once', { skip }, async () => {
  await w((c) => ws!.addWorker(c, ctx(), JOB, { name: 'عم سيد', role: 'قص', wage: 300 }));
  const h = await w((c) => ws!.addWorker(c, ctx(), JOB, { user_id: S.user, name: 'حسن', role: 'تركيب', wage: 200 }));
  const owed = await w((c) => ws!.wagesOwed(c, S.T));
  assert.equal(owed.reduce((n: number, x: any) => n + x.owed, 0), 500);
  const ids = (await tq(S, `SELECT id FROM ws_job_workers WHERE tenant_id=$1 AND paid_at IS NULL`, [S.T])).map((x: any) => x.id);
  const paid = await w((c) => ws!.payWages(c, ctx(), { worker_ids: ids }));
  assert.equal(paid.paid, 500); assert.equal(paid.count, 2);
  assert.equal((await w((c) => ws!.wagesOwed(c, S.T))).length, 0);
  await assert.rejects(() => w((c) => ws!.removeWorker(c, ctx(), JOB, h.id)), /paid/i, 'a paid wage is not removed');
  assert.deepEqual(await w((c) => ws!.payWages(c, ctx(), { worker_ids: ids })), { paid: 0, count: 0 }, 'and not paid twice');
});

test('another workshop sees none of it', { skip }, async () => {
  assert.equal((await tq(O, `SELECT count(*)::int AS n FROM ws_jobs`))[0].n, 0);
  assert.equal((await tq(O, `SELECT count(*)::int AS n FROM ws_item_types`))[0].n, 0, 'no trade picked, nothing seeded');
  await assert.rejects(() => w((c) => ws!.jobView(c, O.T, JOB), O), /not found/i);
  const home = await w((c) => ws!.home(c, ctx(O)), O);
  assert.equal(home.outstanding, 0); assert.equal(home.wages_owed, 0);
});
