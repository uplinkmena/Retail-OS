/**
 * The events hall and the rental shop, against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * Events: the price is the hall, the package per guest and the extras; a hall is never held twice for
 * overlapping hours (a request keeps nothing); paying the deposit confirms; cash needs an open drawer; the closing
 * invoice spends exactly what was held, once; cancelling pays back from the drawer and invoices what is kept; an
 * unpaid hold frees itself; with exclusive tax the invoice still totals the agreed price.
 * Rental: a piece is never out twice on overlapping days, cleaning days included; a piece goes out on its day;
 * handover invoices the fee from the deposit and holds the security; a late return charges the late days from
 * the security and pays the rest back; damage beyond the security must be paid; cancelling frees the days.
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
const ev = url ? require('../src/modules/events/core') as typeof import('../src/modules/events/core') : null;
const evt = url ? require('../src/modules/events/ticks') as typeof import('../src/modules/events/ticks') : null;
const rn = url ? require('../src/modules/rental/core') as typeof import('../src/modules/rental/core') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const TZ = 'Africa/Cairo';
const platformActor = { type: 'platform' as const, id: null, label: 'test' };
type Shop = { T: string; user: string; branch: string; wh: string; reg: string; shift: string; modules: Set<string> };
let H: Shop, R: Shop;
let HALL: string, GARDEN: string, PKG: string, EXTRA: string;
let DRESS: string, U1: string, U2: string;

const actor = (s: Shop) => ({ type: 'user' as const, id: s.user, label: 'owner' });
const ectx = (over: any = {}) => ({ tenantId: H.T, actor: actor(H), userId: H.user, userLabel: 'هشام', timezone: TZ, settings: { ...ev!.EVENTS_DEFAULTS, ...over } });
const rctx = () => ({ tenantId: R.T, actor: actor(R), userId: R.user, userLabel: 'سارة', timezone: TZ, settings: { ...rn!.RENTAL_DEFAULTS } });
const till = (s: Shop, settings: any = {}) => ({ tenantId: s.T, actor: actor(s), userId: s.user, userLabel: 'owner', register: { id: s.reg, branch_id: s.branch, name: 'خزنة' }, branchId: s.branch, warehouseId: s.wh, shiftId: s.shift,
  settings, timezone: TZ, pos: pos!.posSettings(settings), inv: inv!.invSettings({}), modules: s.modules, can: () => true, authorized: null } as any);
const day = (plus = 0) => { const [y, m, d] = new Date().toLocaleDateString('en-CA', { timeZone: TZ }).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + plus)).toISOString().slice(0, 10); };
const tq = (s: Shop, q: string, p: any[] = []) => db!.tq<any>(s.T, q, p);

async function store(template: string, slug: string): Promise<Shop> {
  const A = await plat!.createStore({ template, name: slug, slug, owner: { name: 'owner', username: 'owner' }, branch: { name: 'الرئيسي' } }, platformActor);
  const T = A.tenant.id;
  const modules = new Set((await db!.pq<any>(`SELECT module FROM tenant_modules WHERE tenant_id=$1 AND enabled`, [T])).map((r) => r.module));
  return db!.withTenant(T, async (c: any) => {
    const user = (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id;
    const wh = (await c.query(`SELECT id FROM warehouses WHERE tenant_id=$1`, [T])).rows[0].id;
    const branch = (await c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [T])).rows[0].id;
    const reg = (await c.query(`INSERT INTO registers(tenant_id, branch_id, code, name) VALUES ($1,$2,'R1','خزنة') RETURNING id`, [T, branch])).rows[0].id;
    const shift = (await shifts!.openShift(c, { tenantId: T, actor: { type: 'user', id: user, label: 'owner' }, userId: user, userLabel: 'owner' } as any, { register_id: reg, opening_float: 1000 })).id;
    return { T, user, branch, wh, reg, shift, modules };
  });
}

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  H = await store('EVENTS_HALL', 'hall-a'); R = await store('RENTAL', 'rent-a');
  await db.withTenant(H.T, async (c: any) => {
    HALL = (await c.query(`INSERT INTO event_spaces (tenant_id, branch_id, name, capacity, price) VALUES ($1,$2,'القاعة الكبرى',300,10000) RETURNING id`, [H.T, H.branch])).rows[0].id;
    GARDEN = (await c.query(`INSERT INTO event_spaces (tenant_id, branch_id, name, capacity, price) VALUES ($1,$2,'الجاردن',150,6000) RETURNING id`, [H.T, H.branch])).rows[0].id;
    PKG = (await c.query(`INSERT INTO event_packages (tenant_id, name, per_guest, fixed, includes) VALUES ($1,'الفضية',150,2000,'{بوفيه,كوشة}') RETURNING id`, [H.T])).rows[0].id;
    EXTRA = (await c.query(`INSERT INTO event_extras (tenant_id, name, price) VALUES ($1,'زفة',3000) RETURNING id`, [H.T])).rows[0].id;
  });
  await db.withTenant(R.T, async (c: any) => {
    DRESS = (await c.query(`INSERT INTO rental_items (tenant_id, name, price, security, late_fee, buffer_days) VALUES ($1,'فستان لونا',1500,2000,300,1) RETURNING id`, [R.T])).rows[0].id;
    U1 = (await c.query(`INSERT INTO rental_units (tenant_id, item_id, code, size) VALUES ($1,$2,'R-000001','38') RETURNING id`, [R.T, DRESS])).rows[0].id;
    U2 = (await c.query(`INSERT INTO rental_units (tenant_id, item_id, code, size) VALUES ($1,$2,'R-000002','40') RETURNING id`, [R.T, DRESS])).rows[0].id;
  });
});
after(async () => { if (db) await db.pool.end(); });

const wh = (fn: (c: any) => Promise<any>) => db!.withTenant(H.T, fn);
const wr = (fn: (c: any) => Promise<any>) => db!.withTenant(R.T, fn);
const booking = (o: any = {}) => ({ space_id: HALL, day: day(30), session_key: 'night', guests: 200, package_id: PKG, extras: [{ id: EXTRA }], customer_label: 'أحمد محمود', phone: '01000000001', kind: 'wedding', ...o });

test('the templates open as their own products', { skip }, async () => {
  for (const m of ['events_hall', 'pos', 'online_store']) assert.ok(H.modules.has(m), m);
  for (const m of ['rental', 'pos']) assert.ok(R.modules.has(m), m);
  const roles = (await tq(R, `SELECT code FROM roles WHERE tenant_id=$1`, [R.T])).map((r) => r.code);
  assert.ok(roles.includes('rental_agent'));
});

test('the price: hall, package per guest, extras; the deposit is a share of it', { skip }, async () => {
  const q = await wh((c) => ev!.quote(c, ectx(), booking()));
  assert.equal(q.total, 10000 + 2000 + 150 * 200 + 3000);
  assert.equal(q.deposit, Math.ceil(q.total * 0.3));
  assert.equal(q.free, true);
  await assert.rejects(() => wh((c) => ev!.quote(c, ectx(), booking({ guests: 400 }))), /capacity/i);
});

test('a booking keeps the extras picked, so changing it starts from them', { skip }, async () => {
  const b = await wh((c) => ev!.createBooking(c, ectx(), booking({ day: day(45), extras: [{ id: EXTRA }, { id: EXTRA }] })));
  assert.deepEqual(b.extras, [{ id: EXTRA, qty: 1 }]);
  const u = await wh((c) => ev!.updateBooking(c, ectx(), b.id, booking({ day: day(45), guests: 220, extras: b.extras })));
  assert.deepEqual(u.extras, [{ id: EXTRA, qty: 1 }]);
  assert.equal(Number(u.total), 10000 + 2000 + 150 * 220 + 3000);
  await wh((c) => ev!.cancelBooking(c, ectx(), null, b.id, { reason: 'تجربة', refund: 0, method: 'cash' }));
});

test('a hall is never held twice for overlapping hours; a request keeps nothing', { skip }, async () => {
  const a = await wh((c) => ev!.createBooking(c, ectx(), booking()));
  assert.equal(a.status, 'hold'); assert.ok(a.hold_until);
  await assert.rejects(() => wh((c) => ev!.createBooking(c, ectx(), booking({ customer_label: 'حد تاني' }))), /taken/);
  // the database refuses it too, whatever the code checked first
  await assert.rejects(() => wh((c) => c.query(`INSERT INTO event_bookings (tenant_id, code, branch_id, space_id, customer_label, day, starts_at, ends_at, status) VALUES ($1,'X-1',$2,$3,'x',$4,$5,$6,'confirmed')`,
    [H.T, H.branch, HALL, a.day, a.starts_at, a.ends_at])), /conflict|exclu/i);
  const req = await wh((c) => ev!.createBooking(c, ectx(), booking({ status: 'request', customer_label: 'من التطبيق' })));
  assert.equal(req.status, 'request');
  const day2 = await wh((c) => ev!.createBooking(c, ectx(), booking({ session_key: 'day' })));
  assert.equal(day2.status, 'hold', 'the day session of the same day is free');
  const other = await wh((c) => ev!.createBooking(c, ectx(), booking({ space_id: GARDEN, guests: 100 })));
  assert.equal(other.status, 'hold', 'another hall the same night is free');
});

test('the deposit confirms; cash goes into the drawer; more than the price is refused', { skip }, async () => {
  const b = (await tq(H, `SELECT * FROM event_bookings WHERE tenant_id=$1 AND status='hold' AND space_id=$2 AND session_key='night'`, [H.T, HALL]))[0];
  await assert.rejects(() => wh((c) => ev!.takePayment(c, ectx(), b.id, { amount: 99999999, method: 'cash' })), /range/i);
  const out = await wh((c) => ev!.takePayment(c, ectx(), b.id, { amount: Number(b.deposit_required), method: 'cash' }));
  assert.equal(out.status, 'confirmed');
  const mv = await tq(H, `SELECT amount FROM cash_movements WHERE tenant_id=$1 AND shift_id=$2 AND kind='in'`, [H.T, H.shift]);
  assert.equal(Number(mv[0].amount), Number(b.deposit_required));
  await wh((c) => ev!.takePayment(c, ectx(), b.id, { amount: 5000, method: 'transfer', reference: 'IP-1' }));
});

test('closing invoices the agreed price, paid first from what was held — once', { skip }, async () => {
  const b = (await tq(H, `SELECT * FROM event_bookings WHERE tenant_id=$1 AND status='confirmed'`, [H.T]))[0];
  const held = Number(b.paid) - Number(b.refunded); const left = Number(b.total) - held;
  await assert.rejects(() => wh((c) => ev!.closeBooking(c, ectx(), till(H), b.id, [])), /paid/i);
  const r = await wh((c) => ev!.closeBooking(c, ectx(), till(H), b.id, [{ method: 'card', amount: left }]));
  assert.equal(Number(r.sale.total), Number(b.total));
  const pays = await tq(H, `SELECT method, amount FROM sale_payments WHERE tenant_id=$1 AND sale_id=$2 ORDER BY method`, [H.T, r.sale.id]);
  assert.deepEqual(pays.map((p) => [p.method, Number(p.amount)]), [['card', left], ['deposit', held]]);
  assert.equal(r.booking.status, 'done');
  await assert.rejects(() => wh((c) => ev!.closeBooking(c, ectx(), till(H), b.id, [{ method: 'cash', amount: 1 }])), /confirmed|Closed/i);
});

test('cancelling pays back from the drawer, invoices what is kept, and frees the date', { skip }, async () => {
  const b = (await tq(H, `SELECT * FROM event_bookings WHERE tenant_id=$1 AND status='hold' AND session_key='day'`, [H.T]))[0];
  await wh((c) => ev!.takePayment(c, ectx(), b.id, { amount: 10000, method: 'cash' }));
  await assert.rejects(() => wh((c) => ev!.cancelBooking(c, ectx(), till(H), b.id, { reason: 'x', refund: 20000, method: 'cash' })), /paid/);
  const r = await wh((c) => ev!.cancelBooking(c, ectx(), till(H), b.id, { reason: 'العريس سافر', refund: 6000, method: 'cash' }));
  assert.equal(r.refund, 6000); assert.equal(r.kept, 4000);
  assert.equal(Number(r.sale.total), 4000);
  const out = await tq(H, `SELECT amount FROM cash_movements WHERE tenant_id=$1 AND kind='out'`, [H.T]);
  assert.equal(Number(out[0].amount), 6000);
  const again = await wh((c) => ev!.createBooking(c, ectx(), booking({ session_key: 'day', customer_label: 'حجز جديد' })));
  assert.equal(again.status, 'hold', 'the date is free again');
});

test('an unpaid hold past its time frees the date by itself', { skip }, async () => {
  const b = (await tq(H, `SELECT id FROM event_bookings WHERE tenant_id=$1 AND customer_label='حجز جديد'`, [H.T]))[0];
  await tq(H, `UPDATE event_bookings SET hold_until = now() - interval '1 minute' WHERE tenant_id=$1 AND id=$2`, [H.T, b.id]);
  await evt!.eventsTick(true);
  assert.equal((await tq(H, `SELECT status FROM event_bookings WHERE tenant_id=$1 AND id=$2`, [H.T, b.id]))[0].status, 'cancelled');
});

test('with exclusive tax the closing invoice still totals the agreed price', { skip }, async () => {
  const b = await wh((c) => ev!.createBooking(c, ectx(), booking({ day: day(60), status: 'confirmed', package_id: null, extras: [] })));
  const r = await wh((c) => ev!.closeBooking(c, ectx(), till(H, { tax: { enabled: true, rate: 14, inclusive: false } }), b.id, [{ method: 'cash', amount: 10000 }]));
  assert.ok(Math.abs(Number(r.sale.total) - 10000) <= 0.01, `invoice ${r.sale.total}`);
});

/* ---------------------------------------------------------------- rental */

const rental = (o: any = {}) => ({ unit_ids: [U1], starts_on: day(10), ends_on: day(12), customer_label: 'منى', phone: '01000000002', branch_id: R.branch, ...o });

test('a piece is never out twice on overlapping days, its cleaning day included', { skip }, async () => {
  const free = await wr((c) => rn!.availability(c, R.T, { from: day(10), to: day(12) }));
  assert.equal(free.filter((u) => u.free).length, 2);
  const a = await wr((c) => rn!.createRental(c, rctx(), rental()));
  assert.equal(a.status, 'reserved');
  await assert.rejects(() => wr((c) => rn!.createRental(c, rctx(), rental({ starts_on: day(13), ends_on: day(14) }))), /taken/, 'day 13 is its cleaning day');
  const later = await wr((c) => rn!.createRental(c, rctx(), rental({ starts_on: day(14), ends_on: day(15) })));
  assert.equal(later.status, 'reserved');
  const other = await wr((c) => rn!.createRental(c, rctx(), rental({ unit_ids: [U2] })));
  assert.equal(other.status, 'reserved', 'the other size is its own piece');
  const after = await wr((c) => rn!.availability(c, R.T, { from: day(11), to: day(11) }));
  assert.equal(after.filter((u) => u.free).length, 0);
});

test('cancelling a reservation frees its days and pays the deposit back', { skip }, async () => {
  const o = (await tq(R, `SELECT id FROM rental_orders WHERE tenant_id=$1 AND starts_on=$2 AND lines::text LIKE '%R-000002%'`, [R.T, day(10)]))[0];
  await wr((c) => rn!.takeDeposit(c, rctx(), o.id, { amount: 500, method: 'cash' }));
  const r = await wr((c) => rn!.cancelRental(c, rctx(), null, o.id, { reason: 'غيّرت رأيها', refund: 500, method: 'cash' }));
  assert.equal(r.kept, 0);
  const free = await wr((c) => rn!.availability(c, R.T, { from: day(10), to: day(12), item_id: DRESS }));
  assert.equal(free.find((u) => u.id === U2).free, true);
});

test('handover: on its day, the fee invoiced from the deposit, the security held', { skip }, async () => {
  const future = (await tq(R, `SELECT id FROM rental_orders WHERE tenant_id=$1 AND starts_on=$2`, [R.T, day(10)]))[0];
  await assert.rejects(() => wr((c) => rn!.handOver(c, rctx(), till(R), future.id, { rest: [{ method: 'cash', amount: 1500 }], security: 2000, security_method: 'cash' })), /early/i);
  const o = await wr((c) => rn!.createRental(c, rctx(), rental({ unit_ids: [U2], starts_on: day(-3), ends_on: day(-1) })));
  await wr((c) => rn!.takeDeposit(c, rctx(), o.id, { amount: 500, method: 'cash' }));
  const h = await wr((c) => rn!.handOver(c, rctx(), till(R), o.id, { rest: [{ method: 'cash', amount: 1000 }], security: 2000, security_method: 'cash' }));
  assert.equal(Number(h.sale.total), 1500);
  assert.equal(h.order.status, 'out');
  assert.equal(Number(h.order.security_held), 2000);
});

test('a late return charges the late days from the security and pays the rest back', { skip }, async () => {
  const o = (await tq(R, `SELECT id FROM rental_orders WHERE tenant_id=$1 AND status='out'`, [R.T]))[0];
  const r = await wr((c) => rn!.takeBack(c, rctx(), till(R), o.id, { damage: 0, conditions: { [U2]: 'سليم' } }));
  assert.equal(r.late_days, 1); assert.equal(r.late, 300); assert.equal(r.kept, 300); assert.equal(r.back, 1700);
  assert.equal(Number(r.sale.total), 300);
  const blk = await tq(R, `SELECT to_char(blocked_until, 'YYYY-MM-DD') AS b FROM rental_order_units WHERE tenant_id=$1 AND order_id=$2`, [R.T, o.id]);
  assert.equal(blk[0].b, day(1), 'free again after one cleaning day from today');
  assert.equal((await tq(R, `SELECT condition FROM rental_units WHERE tenant_id=$1 AND id=$2`, [R.T, U2]))[0].condition, 'سليم');
});

test('damage beyond the security must be paid on the spot', { skip }, async () => {
  const o = await wr((c) => rn!.createRental(c, rctx(), rental({ unit_ids: [U2], starts_on: day(2), ends_on: day(3) })));
  await tq(R, `UPDATE rental_orders SET starts_on=$3 WHERE tenant_id=$1 AND id=$2`, [R.T, o.id, day(0)]);
  await wr((c) => rn!.handOver(c, rctx(), till(R), o.id, { rest: [{ method: 'card', amount: 1500 }], security: 2000, security_method: 'cash' }));
  await assert.rejects(() => wr((c) => rn!.takeBack(c, rctx(), till(R), o.id, { damage: 2500, damage_note: 'قطع في الديل' })), /paid/i);
  const r = await wr((c) => rn!.takeBack(c, rctx(), till(R), o.id, { damage: 2500, damage_note: 'قطع في الديل', rest: [{ method: 'cash', amount: 500 }] }));
  assert.equal(r.kept, 2000); assert.equal(r.back, 0); assert.equal(Number(r.sale.total), 2500);
});

test('a request from the app keeps no piece until the shop picks one', { skip }, async () => {
  const o = await wr((c) => rn!.createRental(c, rctx(), rental({ unit_ids: [U1], starts_on: day(20), ends_on: day(21), status: 'request', source: 'online' })));
  assert.equal((await tq(R, `SELECT count(*)::int AS n FROM rental_order_units WHERE tenant_id=$1 AND order_id=$2`, [R.T, o.id]))[0].n, 0);
  const r = await wr((c) => rn!.reserveRequest(c, rctx(), o.id, [U1]));
  assert.equal(r.status, 'reserved');
});

test('another shop sees none of it', { skip }, async () => {
  assert.equal((await tq(R, `SELECT count(*)::int AS n FROM event_bookings`))[0].n, 0);
  assert.equal((await tq(H, `SELECT count(*)::int AS n FROM rental_orders`))[0].n, 0);
});
