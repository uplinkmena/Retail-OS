/**
 * Furnished stays on the rental engine, against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * What matters: a stay is priced by the night; it holds the unit until the night before departure, so the next guest can
 * arrive the day this one leaves, and two stays over the same night are refused; check-in writes every guest's ID (an
 * Egyptian national ID is 14 digits) and holds the security; check-out leaves the unit dirty until it is cleaned; the
 * register lists who stayed a night; another place sees none of it.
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
const rental = url ? require('../src/modules/rental/core') as typeof import('../src/modules/rental/core') : null;
const st = url ? require('../src/modules/stays/core') as typeof import('../src/modules/stays/core') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const TZ = 'Africa/Cairo';
const platformActor = { type: 'platform' as const, id: null, label: 'test' };
type Shop = { T: string; user: string; branch: string; wh: string; reg: string; shift: string; modules: Set<string> };
let S: Shop, O: Shop;
const actor = (s: Shop) => ({ type: 'user' as const, id: s.user, label: 'owner' });
const rctx = (s: Shop = S) => ({ tenantId: s.T, actor: actor(s), userId: s.user, userLabel: 'الاستقبال', timezone: TZ, settings: rental!.rentalSettings({}) });
const till = (s: Shop) => ({ tenantId: s.T, actor: actor(s), userId: s.user, userLabel: 'owner', register: { id: s.reg, branch_id: s.branch, name: 'خزنة' }, branchId: s.branch, warehouseId: s.wh, shiftId: s.shift,
  settings: {}, timezone: TZ, pos: pos!.posSettings({}), inv: inv!.invSettings({}), modules: s.modules, can: () => true, authorized: null } as any);
const w = (fn: (c: any) => Promise<any>, s: Shop = S) => db!.withTenant(s.T, fn);

async function store(template: string, slug: string): Promise<Shop> {
  const A = await plat!.createStore({ template, name: slug, slug, owner: { name: 'owner', username: 'owner' }, branch: { name: 'الاستقبال' } }, platformActor);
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
  S = await store('STAYS', 'stays-a'); O = await store('STAYS', 'stays-b');
});
after(async () => { if (db) await db.pool.end(); });

let UNITS: string[], A101: string, A102: string, STAY: any;
const today = () => rental!.localDay(TZ);
test('units are priced by the night; the next guest arrives the day the last one leaves', { skip }, async () => {
  assert.ok(S.modules.has('stays') && S.modules.has('rental'));
  const r = await w((c) => st!.addUnits(c, rctx(), { name: 'شقة غرفتين', price: 800, security: 1000, count: 3, first_code: 'A-101' }));
  assert.deepEqual(r.units, ['A-101', 'A-102', 'A-103']);
  UNITS = await w(async (c) => (await c.query(`SELECT id FROM rental_units WHERE tenant_id=$1 ORDER BY code`, [S.T])).rows.map((x: any) => x.id));
  [A101, A102] = UNITS;
  const d0 = today(), d2 = rental!.addDays(d0, 2), d4 = rental!.addDays(d0, 4);
  STAY = await w((c) => rental!.createRental(c, rctx(), { unit_ids: [A101], starts_on: d0, ends_on: d2, customer_label: 'أستاذ سامح', phone: '01099990000', branch_id: S.branch }));
  assert.equal(Number(STAY.total), 1600, 'two nights');
  // the next guest arrives the morning this one leaves
  const next = await w((c) => rental!.createRental(c, rctx(), { unit_ids: [A101], starts_on: d2, ends_on: d4, customer_label: 'مدام هبة', branch_id: S.branch }));
  assert.equal(Number(next.total), 1600);
  // but not over a night already taken
  await assert.rejects(() => w((c) => rental!.createRental(c, rctx(), { unit_ids: [A101], starts_on: rental!.addDays(d0, 1), ends_on: rental!.addDays(d0, 3), customer_label: 'x', branch_id: S.branch })));
  await assert.rejects(() => w((c) => rental!.createRental(c, rctx(), { unit_ids: [A102], starts_on: d0, ends_on: d0, customer_label: 'x', branch_id: S.branch })), /Leave after you arrive/);
});

test('check-in writes every guest\'s ID and holds the security; the board shows the unit occupied', { skip }, async () => {
  await assert.rejects(() => w((c) => st!.checkIn(c, rctx(), till(S), STAY.id, { guests: [{ name: 'سامح', id_number: '123' }], rest: [{ method: 'cash', amount: 1600 }], security: 1000, security_method: 'cash' })), /14 digits/);
  const r = await w((c) => st!.checkIn(c, rctx(), till(S), STAY.id, { guests: [{ name: 'سامح فؤاد', id_number: '28801011234567' }, { name: 'رانيا', id_number: '29001011234567', relation: 'زوجة' }],
    rest: [{ method: 'cash', amount: 1600 }], security: 1000, security_method: 'cash' }));
  assert.equal(r.guests, 2);
  const b = await w((c) => st!.board(c, S.T, TZ));
  const u = b.units.find((x: any) => x.id === A101);
  assert.equal(u.state, 'occupied'); assert.equal(u.stay.nights, 2); assert.equal(u.stay.guests, 2);
  assert.equal(b.counts.occupied, 1); assert.equal(b.counts.units, 3);
  const reg = await w((c) => st!.register(c, S.T, today()));
  assert.equal(reg.length, 2); assert.equal(reg[0].units, 'A-101');
});

test('check-out leaves the unit dirty until it is cleaned', { skip }, async () => {
  const r = await w((c) => st!.checkOut(c, rctx(), till(S), STAY.id, { damage: 0 }));
  assert.equal(r.back, 1000, 'the security goes back');
  let u = await w(async (c) => (await c.query(`SELECT clean_state FROM rental_units WHERE id=$1`, [A101])).rows[0]);
  assert.equal(u.clean_state, 'dirty');
  await w((c) => st!.setClean(c, rctx(), A101, 'clean'));
  u = await w(async (c) => (await c.query(`SELECT clean_state, cleaned_by FROM rental_units WHERE id=$1`, [A101])).rows[0]);
  assert.equal(u.clean_state, 'clean'); assert.equal(u.cleaned_by, 'الاستقبال');
});

test('another place sees none of it', { skip }, async () => {
  const b = await w((c) => st!.board(c, O.T, TZ), O);
  assert.equal(b.units.length, 0);
  await assert.rejects(() => w((c) => st!.setClean(c, rctx(O), A101, 'clean'), O), /not found/i);
});

test('the shared bookings page cannot hand a stay over without the guests\' IDs', { skip }, async () => {
  await assert.rejects(() => w((c) => rental!.notAStay(c, S.T, STAY.id)), /units board/);
  // a dress or a tool rented by the day is still handed over from the bookings page
  const day = await w(async (c) => {
    const it = (await c.query(`INSERT INTO rental_items (tenant_id, name, pricing, price, security) VALUES ($1,'مرتبة إضافية','per_day',50,0) RETURNING id`, [S.T])).rows[0].id;
    const un = (await c.query(`INSERT INTO rental_units (tenant_id, item_id, code) VALUES ($1,$2,'X-1') RETURNING id`, [S.T, it])).rows[0].id;
    return rental!.createRental(c, rctx(), { unit_ids: [un], starts_on: today(), ends_on: rental!.addDays(today(), 1), customer_label: 'ضيف', branch_id: S.branch });
  });
  await w((c) => rental!.notAStay(c, S.T, day.id));
});
