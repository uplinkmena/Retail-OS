/**
 * The optics shop on the job engine, against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * What matters: a prescription is written the way an optician writes it (quarter steps, an axis with every cylinder, sane
 * ranges) and a test is never edited; each person keeps every test, the newest in use and the change since the last one said;
 * a pair of glasses is a job priced with its lens options, with the prescription and the frame on the line; it moves through
 * the lab's stages, and at handover one invoice spends the deposit and the frame leaves the shelf; another shop sees none of it.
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
const op = require('../src/modules/workshop/optics') as typeof import('../src/modules/workshop/optics');
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const TZ = 'Africa/Cairo';
const platformActor = { type: 'platform' as const, id: null, label: 'test' };
type Shop = { T: string; user: string; branch: string; wh: string; reg: string; shift: string; modules: Set<string>; settings: any };
let S: Shop, O: Shop;
const actor = (s: Shop) => ({ type: 'user' as const, id: s.user, label: 'owner' });
const ctx = (s: Shop = S) => ({ tenantId: s.T, actor: actor(s), userId: s.user, userLabel: 'د. منى', timezone: TZ, country: 'EG', settings: s.settings });
const till = (s: Shop) => ({ tenantId: s.T, actor: actor(s), userId: s.user, userLabel: 'owner', register: { id: s.reg, branch_id: s.branch, name: 'خزنة' }, branchId: s.branch, warehouseId: s.wh, shiftId: s.shift,
  settings: {}, timezone: TZ, pos: pos!.posSettings({}), inv: inv!.invSettings({}), modules: s.modules, can: () => true, authorized: null } as any);
const w = (fn: (c: any) => Promise<any>, s: Shop = S) => db!.withTenant(s.T, fn);

async function store(template: string, slug: string): Promise<Shop> {
  const A = await plat!.createStore({ template, name: slug, slug, owner: { name: 'owner', username: 'owner' }, branch: { name: 'المحل' } }, platformActor);
  const T = A.tenant.id;
  const modules = new Set((await db!.pq<any>(`SELECT module FROM tenant_modules WHERE tenant_id=$1 AND enabled`, [T])).map((r) => r.module));
  return db!.withTenant(T, async (c: any) => {
    const user = (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id;
    const wh = (await c.query(`SELECT id FROM warehouses WHERE tenant_id=$1`, [T])).rows[0].id;
    const branch = (await c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [T])).rows[0].id;
    const reg = (await c.query(`INSERT INTO registers(tenant_id, branch_id, code, name) VALUES ($1,$2,'R1','خزنة') RETURNING id`, [T, branch])).rows[0].id;
    const shift = (await shifts!.openShift(c, { tenantId: T, actor: { type: 'user', id: user, label: 'owner' }, userId: user, userLabel: 'owner' } as any, { register_id: reg, opening_float: 500 })).id;
    const settings = await ws!.saveSettings(c, T, {}, { trades: [ws!.tradeOfModules((m) => modules.has(m))!], deposit_pct: 50 });
    return { T, user, branch, wh, reg, shift, modules, settings };
  });
}

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  S = await store('OPTICS', 'optics-a'); O = await store('OPTICS', 'optics-b');
});
after(async () => { if (db) await db.pool.end(); });

test('a prescription is written the way an optician writes it', () => {
  const r = op.cleanRx({ od_sph: '-2.30', od_cyl: '-0.5', od_axis: '90', os_sph: '-1.75', pd: '63' });
  assert.equal(r.od_sph, -2.25); assert.equal(r.od_cyl, -0.5); assert.equal(r.od_axis, 90); assert.equal(r.os_sph, -1.75); assert.equal(r.pd, 63);
  assert.throws(() => op.cleanRx({ od_sph: -1, od_cyl: -1 }), /axis missing/);
  assert.throws(() => op.cleanRx({ od_sph: -40 }), /Out of range/);
  assert.throws(() => op.cleanRx({ od_sph: -1, od_axis: 200, od_cyl: -1 }), /Axis/);
  assert.throws(() => op.cleanRx({}), /Empty test/);
  assert.deepEqual(op.rxDiff({ od_sph: -2.5, os_sph: -1.75 }, { od_sph: -2.25, os_sph: -1.75 }), { od_sph: -0.25 });
});

let CUST: string, PERSON: string, RX: any;
test('each person keeps every test; the newest is in use and the change is said', { skip }, async () => {
  assert.ok(S.modules.has('optics') && S.modules.has('workshop'));
  assert.equal(ws!.tradeOfModules((m) => S.modules.has(m)), 'optics');
  CUST = await w((c) => ws!.findOrMakeCustomer(c, ctx(), 'أستاذ كريم', '01022223333'));
  const first = await w((c) => op.personWithExam(c, ctx(), { customer_id: CUST, person: 'كريم', rx: { od_sph: -2.25, os_sph: -1.75, pd: 63 } }));
  PERSON = first.profile_id;
  RX = await w((c) => op.addExam(c, ctx(), PERSON, { od_sph: -2.5, os_sph: -1.75, od_cyl: -0.5, od_axis: 180, pd: 63 }, { source: 'doctor', doctor: 'د. سامي' }));
  const people = await w((c) => op.peopleOf(c, S.T, CUST));
  assert.equal(people.length, 1); assert.equal(people[0].tests, 2);
  assert.equal(people[0].latest.od_sph, -2.5); assert.deepEqual(people[0].diff, { od_sph: -0.25 });
  await assert.rejects(() => w((c) => c.query(`UPDATE op_exams SET od_sph=0 WHERE tenant_id=$1`, [S.T])), /append-only/);
});

test('glasses: a job with lens options, the prescription and the frame; the frame leaves the shelf at handover', { skip }, async () => {
  const full = (await w((c) => c.query(`SELECT * FROM ws_item_types WHERE tenant_id=$1 AND name LIKE 'نظارة طبية كاملة%'`, [S.T]))).rows[0];
  assert.ok(full, 'the optics items are there');
  const frame = await w(async (c) => {
    const unit = (await c.query(`SELECT id FROM units WHERE tenant_id=$1 AND code='piece'`, [S.T])).rows[0].id;
    const p = (await c.query(`INSERT INTO products(tenant_id, kind, name, base_unit_id, track_inventory, status) VALUES ($1,'product','إطار معدن رجالي',$2,true,'active') RETURNING id`, [S.T, unit])).rows[0].id;
    const v = (await c.query(`INSERT INTO product_variants(tenant_id, product_id, price, cost, is_default) VALUES ($1,$2,0,300,true) RETURNING id`, [S.T, p])).rows[0].id;
    await inv!.applyMove(c, { tenantId: S.T, actor: actor(S), settings: inv!.invSettings({}) }, { warehouseId: S.wh, variantId: v, productId: p, qty: 3, unitCost: 300, reason: 'receive' });
    return v;
  });
  const v = await w((c) => ws!.createJob(c, ctx(), { customer_id: CUST, customer_label: 'أستاذ كريم', trade: 'optics', title: 'نظارة كريم',
    lines: [{ item_type_id: full.id, qty: 1, options: { lens: 'مضادة للانعكاس', index: '1.61 رفيع' }, spec: { person: 'كريم', profile_id: PERSON, rx_id: RX.id, frame: { variant_id: frame, name: 'إطار معدن رجالي' } } }] } as any));
  const job = v.job;
  assert.equal(Number(job.total), 1200 + 250 + 300);
  const line = v.lines[0];
  assert.equal(line.spec.rx_id, RX.id); assert.equal(line.spec.frame.variant_id, frame);
  await w((c) => ws!.takePayment(c, ctx(), job.id, { amount: Number(job.deposit_required), method: 'cash' }));
  // the deposit sends it to the lab: the first stage
  const paid = (await w((c) => c.query(`SELECT status, stage FROM ws_jobs WHERE id=$1`, [job.id]))).rows[0];
  assert.deepEqual([paid.status, paid.stage], ['in_progress', 'اتطلبت من المعمل']);
  let st = await w((c) => ws!.moveStage(c, ctx(), job.id, { to: 'next' }));
  assert.equal(st.job.stage, 'العدسات وصلت');
  await w((c) => ws!.moveStage(c, ctx(), job.id, { to: 'next' }));
  st = await w((c) => ws!.moveStage(c, ctx(), job.id, { to: 'next' }));
  assert.equal(st.job.status, 'ready');
  const r = await w((c) => ws!.handover(c, ctx(), till(S), job.id, [{ method: 'cash', amount: 1750 - Number(job.deposit_required) }]));
  assert.ok(r.sale.code);
  const left = await w(async (c) => Number((await c.query(`SELECT on_hand FROM stock_levels WHERE tenant_id=$1 AND variant_id=$2`, [S.T, frame])).rows[0].on_hand));
  assert.equal(left, 2, 'the frame left the shelf');
});

test('another shop sees none of it', { skip }, async () => {
  assert.equal(await w(async (c) => (await c.query(`SELECT count(*)::int AS n FROM op_exams`)).rows[0].n, O), 0);
  assert.deepEqual(await w((c) => op.peopleOf(c, O.T, CUST), O), []);
});
