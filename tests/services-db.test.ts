/**
 * Selling time, against a real PostgreSQL (TEST_DATABASE_URL = trendora_cloud_test, wiped here): the hours a shop
 * actually works, the slots left in them, the queue by the door, packages drawn down session by session, the
 * repair bench, warranties that end, and used devices bought in.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const plat = url ? require('../src/modules/platform/service') as typeof import('../src/modules/platform/service') : null;
const cat = url ? require('../src/modules/catalog/service') as typeof import('../src/modules/catalog/service') : null;
const inv = url ? require('../src/modules/inventory/service') as typeof import('../src/modules/inventory/service') : null;
const docs = url ? require('../src/modules/inventory/documents') as typeof import('../src/modules/inventory/documents') : null;
const provider = url ? require('../src/modules/messaging/provider') as typeof import('../src/modules/messaging/provider') : null;
const msg = url ? require('../src/modules/messaging/service') as typeof import('../src/modules/messaging/service') : null;
const svc = url ? require('../src/modules/services/service') as typeof import('../src/modules/services/service') : null;
const appt = url ? require('../src/modules/services/appointments') as typeof import('../src/modules/services/appointments') : null;
const queue = url ? require('../src/modules/services/queue') as typeof import('../src/modules/services/queue') : null;
const mem = url ? require('../src/modules/services/memberships') as typeof import('../src/modules/services/memberships') : null;
const rep = url ? require('../src/modules/services/repairs') as typeof import('../src/modules/services/repairs') : null;
const war = url ? require('../src/modules/services/warranty') as typeof import('../src/modules/services/warranty') : null;
const tin = url ? require('../src/modules/services/tradein') as typeof import('../src/modules/services/tradein') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const platformActor = { type: 'platform' as const, id: null, label: 'test' };
const MODULES = new Set(['catalog', 'services', 'inventory', 'serials', 'pos', 'cash_register', 'crm', 'credit_accounts', 'whatsapp', 'appointments', 'queue', 'memberships', 'repairs', 'warranty', 'trade_in']);
const TZ = 'Africa/Cairo';
let A: any, userA: string, userB: string, WH: string, BRANCH: string, piece: string, REG: string;
let CUT: string, COLOUR: string, SCREEN: string, PHONE: string;

const catCtx = (tenantId: string, userId: string) => ({ tenantId, userId, modules: MODULES, canPrice: true, canCost: true, settings: {}, actor: { type: 'user' as const, id: userId, label: 'owner' } });
const invCtx = (tenantId: string) => ({ tenantId, actor: { type: 'user' as const, id: null, label: 'tester' }, settings: inv!.invSettings({}) });

function ctx(over: any = {}): any {
  return {
    tenantId: A.tenant.id, actor: { type: 'user' as const, id: userA, label: 'owner' }, userId: userA, userLabel: 'منى',
    who: { type: over.who || 'user', id: userA, label: 'منى' },
    settings: over.settings ?? {}, timezone: TZ, services: svc!.serviceSettings(over.settings ?? {}),
    modules: over.modules || MODULES, inv: inv!.invSettings({}), can: over.can ?? (() => true),
  };
}

/** A service the shop sells: a name, a price and the minutes it really takes. */
async function service(name: string, price: number, minutes: number): Promise<string> {
  return db!.withTenant(A.tenant.id, async (c) => {
    const id = await cat!.writeProduct(c, catCtx(A.tenant.id, userA) as any, {
      kind: 'service', name, base_unit_id: piece, track_inventory: false, sold_by_weight: false, track_expiry: false,
      serial_kind: 'none', status: 'active', duration_minutes: minutes, variants: [{ price }],
    } as any);
    return id as string;
  });
}
async function product(name: string, price: number, over: any = {}): Promise<string> {
  return db!.withTenant(A.tenant.id, async (c) => {
    const id = await cat!.writeProduct(c, catCtx(A.tenant.id, userA) as any, {
      kind: 'product', name, base_unit_id: piece, track_inventory: true, sold_by_weight: false, track_expiry: false,
      serial_kind: over.serial_kind || 'none', warranty_months: over.warranty_months ?? null, status: 'active',
      variants: [{ price, cost: price * 0.6 }],
    } as any);
    return (await db!.row<any>(c, `SELECT id FROM product_variants WHERE tenant_id=$1 AND product_id=$2 AND is_default`, [A.tenant.id, id]))!.id as string;
  });
}
async function stockUp(variantId: string, qty: number, serials?: string[]) {
  await db!.withTenant(A.tenant.id, async (c) => {
    const d = await docs!.createAdjustment(c, invCtx(A.tenant.id), { warehouse_id: WH, kind: 'receive', lines: [{ variant_id: variantId, qty, unit_cost: 10, serials }], created_by: userA }, { modules: MODULES });
    await docs!.postAdjustment(c, invCtx(A.tenant.id), d.id, { modules: MODULES, userId: userA });
  });
}
async function customer(name: string, phone: string): Promise<string> {
  return db!.withTenant(A.tenant.id, async (c) => {
    const n = (await c.query(`SELECT count(*)::int AS n FROM customers WHERE tenant_id=$1`, [A.tenant.id])).rows[0].n;
    const r = await c.query(`INSERT INTO customers(tenant_id, code, name, phone, credit_limit) VALUES ($1,$2,$3,$4,5000) RETURNING id`, [A.tenant.id, `CUS-${String(n + 1).padStart(6, '0')}`, name, phone]);
    return r.rows[0].id as string;
  });
}
/** Working hours as a shop writes them: the same window every day, for everybody. */
async function openAllWeek(from = '10:00', to = '22:00', userId: string | null = null) {
  await db!.withTenant(A.tenant.id, async (c) => {
    for (let d = 0; d < 7; d++) {
      await c.query(`INSERT INTO work_hours(tenant_id, branch_id, user_id, weekday, from_time, to_time) VALUES ($1,$2,$3,$4,$5,$6)
        ON CONFLICT DO NOTHING`, [A.tenant.id, BRANCH, userId, d, from, to]);
    }
  });
}
/** A date a few days out, in the shop's own calendar, so a test never lands in the past. */
async function soon(days = 2): Promise<string> {
  const r = await db!.pool.query(`SELECT ((now() AT TIME ZONE $1)::date + $2::int)::text AS d`, [TZ, days]);
  return r.rows[0].d;
}
/** The instant of a local time on a given day in the shop's clock. */
async function at(date: string, time: string): Promise<string> {
  const r = await db!.pool.query(`SELECT (($1::date + $2::time) AT TIME ZONE $3) AS t`, [date, time, TZ]);
  return new Date(r.rows[0].t).toISOString();
}
const slots = (date: string, productIds: string[], staffIds: string[], over: any = {}) =>
  db!.withTenant(A.tenant.id, async (c) => {
    const services = await svc!.serviceList(c, A.tenant.id, productIds);
    return svc!.freeSlots(c, A.tenant.id, {
      branchId: BRANCH, date, durationMinutes: services.reduce((n, s) => n + s.duration_minutes, 0),
      timezone: TZ, staffIds, settings: svc!.serviceSettings(over.settings ?? {}), ...over,
    });
  });
const localTimes = (list: any[]) => db!.pool.query(`SELECT to_char(unnest($1::timestamptz[]) AT TIME ZONE $2, 'HH24:MI') AS t`, [list.map((s) => s.at), TZ]).then((r) => r.rows.map((x: any) => x.t));

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'trendora_cloud_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  A = await plat!.createStore({ template: 'SALON', name: 'صالون القمر', slug: 'svc-a', owner: { name: 'A', username: 'owner' }, branch: { name: 'الفرع الرئيسي' } }, platformActor);
  const a = await db.withTenant(A.tenant.id, async (c) => ({
    user: (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id,
    wh: (await c.query(`SELECT id FROM warehouses WHERE tenant_id=$1`, [A.tenant.id])).rows[0].id,
    branch: (await c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [A.tenant.id])).rows[0].id,
    piece: (await c.query(`SELECT id FROM units WHERE code='piece' AND tenant_id=$1`, [A.tenant.id])).rows[0].id,
  }));
  userA = a.user; WH = a.wh; BRANCH = a.branch; piece = a.piece;
  userB = (await db.withTenant(A.tenant.id, (c) => c.query(
    `INSERT INTO users(tenant_id, username, name, password_hash, all_branches, status) VALUES ($1,'sara','سارة','x',true,'active') RETURNING id`, [A.tenant.id]))).rows[0].id;
  REG = (await db.withTenant(A.tenant.id, (c) => c.query(`INSERT INTO registers(tenant_id, branch_id, warehouse_id, code, name) VALUES ($1,$2,$3,'K1','كاشير ١') RETURNING id`, [A.tenant.id, BRANCH, WH]))).rows[0].id;
  for (const m of [...MODULES]) {
    await db.pq(`INSERT INTO tenant_modules(tenant_id, module, enabled) VALUES ($1,$2,true) ON CONFLICT (tenant_id, module) DO UPDATE SET enabled=true`, [A.tenant.id, m]);
  }
  await db.pq(`UPDATE tenants SET timezone=$2 WHERE id=$1`, [A.tenant.id, TZ]);
  CUT = await service('قص شعر', 100, 30);
  COLOUR = await service('صبغة', 300, 60);
  SCREEN = await product('شاشة iPhone 12', 900);
  PHONE = await product('iPhone 12 مستعمل', 9000, { serial_kind: 'imei', warranty_months: 6 });
  await stockUp(SCREEN, 10);
  await db.withTenant(A.tenant.id, async (c) => {
    await c.query(`INSERT INTO wa_connections(tenant_id, base_url, api_key_enc, api_key_hint, webhook_secret, status, sandbox)
      VALUES ($1,'http://wa.invalid','v1.x.y.z','sk_test_…aaaa','whsec','connected',true) ON CONFLICT (tenant_id) DO NOTHING`, [A.tenant.id]);
    await msg!.ensureTemplates(c, A.tenant.id);
  });
  provider!.useProviderFactory(() => ({
    name: 'fake',
    async send() { return { providerMessageId: 'wa-1', status: 'sent' as const }; },
    async verify() { return { ok: true, sandbox: true }; },
    async state() { return { state: 'sent' as const }; },
    async sendOtp() { return { requestId: 'r', expiresIn: 300 }; },
    async verifyOtp() { return { verified: true }; },
  }));
  await openAllWeek();
});
after(async () => { if (db) { provider!.useProviderFactory(null); await db.pool.end(); } });

/* ---------------------------------------------------------------- the day, and what is left of it */

test('a free time is what is left of a working day, on the shop’s own grid', { skip }, async () => {
  const day = await soon(3);
  const list = await slots(day, [CUT], [userB]);
  const times = await localTimes(list);
  assert.equal(times[0], '10:00', 'the day starts when the shop opens');
  assert.equal(times[1], '10:15', 'and is offered on the fifteen-minute grid the shop chose');
  assert.equal(times[times.length - 1], '21:30', 'the last half hour that still finishes before closing');
  assert.ok(!times.includes('21:45'), 'nothing is offered that would run past the shutter');
});

test('a closed day offers nothing at all', { skip }, async () => {
  await db!.pq(`DELETE FROM work_hours WHERE tenant_id=$1 AND branch_id=$2 AND user_id IS NULL AND weekday=5`, [A.tenant.id, BRANCH]);
  const friday = (await db!.pool.query(`SELECT ((now() AT TIME ZONE $1)::date + ((5 - extract(dow FROM (now() AT TIME ZONE $1))::int + 7) % 7 + 7))::text AS d`, [TZ])).rows[0].d;
  assert.equal((await slots(friday, [CUT], [userB])).length, 0);
  await openAllWeek();
});

test('a booking takes its hour out of the day, and nobody else can have it', { skip }, async () => {
  const day = await soon(4);
  const start = await at(day, '12:00');
  const cust = await customer('هدى', '01055500011');
  const a = await db!.withTenant(A.tenant.id, async (c) => appt!.bookAppointment(c, ctx(), { branch_id: BRANCH, starts_at: start, product_ids: [CUT], staff_id: userB, customer_id: cust }));
  assert.match(a.code, /^APT-\d{6}$/);
  assert.equal(Number(a.duration_minutes), 30);
  assert.equal(inv!.num(a.total), 100);

  const times = await localTimes(await slots(day, [CUT], [userB]));
  assert.ok(!times.includes('12:00'), 'the hour that was sold is gone');
  assert.ok(!times.includes('11:45'), 'and so is the half hour that would have run into it');
  assert.ok(times.includes('12:30'), 'the one right after it is still there');

  await assert.rejects(
    () => db!.withTenant(A.tenant.id, async (c) => appt!.bookAppointment(c, ctx(), { branch_id: BRANCH, starts_at: start, product_ids: [CUT], staff_id: userB, customer_label: 'حد تاني', phone: '01055500012' })),
    /already taken/, 'the same chair cannot be sold twice');

  // somebody else's diary is their own
  await db!.withTenant(A.tenant.id, async (c) => appt!.bookAppointment(c, ctx(), { branch_id: BRANCH, starts_at: start, product_ids: [CUT], staff_id: userA, customer_label: 'زبونة تانية', phone: '01055500013' }));
});

test('two services in one booking take the time of both', { skip }, async () => {
  const day = await soon(5);
  const a = await db!.withTenant(A.tenant.id, async (c) => appt!.bookAppointment(c, ctx(), {
    branch_id: BRANCH, starts_at: await at(day, '11:00'), product_ids: [CUT, COLOUR], staff_id: userB, customer_label: 'أمل', phone: '01055500014',
  }));
  assert.equal(Number(a.duration_minutes), 90);
  assert.equal(inv!.num(a.total), 400);
  const times = await localTimes(await slots(day, [CUT], [userB]));
  assert.ok(!times.includes('12:00'), 'the middle of a long booking is not free either');
  assert.ok(times.includes('12:30'));
});

test('time off beats the timetable', { skip }, async () => {
  const day = await soon(6);
  await db!.pq(`INSERT INTO time_off(tenant_id, user_id, branch_id, starts_at, ends_at, reason) VALUES ($1,$2,$3,$4,$5,'إجازة')`,
    [A.tenant.id, userB, BRANCH, await at(day, '10:00'), await at(day, '14:00')]);
  const times = await localTimes(await slots(day, [CUT], [userB]));
  assert.ok(!times.includes('11:00'));
  assert.ok(times.includes('14:00'), 'the afternoon is still theirs');
});

test('a customer may not book in the past, inside the notice, or past the horizon', { skip }, async () => {
  const day = await soon(1);
  const settings = { services: { lead_minutes: 120, horizon_days: 3 } };
  await assert.rejects(
    () => db!.withTenant(A.tenant.id, async (c) => appt!.bookAppointment(c, ctx({ who: 'customer', settings }), { branch_id: BRANCH, starts_at: new Date(Date.now() - 3600e3).toISOString(), product_ids: [CUT], customer_label: 'x', phone: '0100' })),
    /has passed/);
  const farOff = await at(await soon(30), '12:00');
  await assert.rejects(
    () => db!.withTenant(A.tenant.id, async (c) => appt!.bookAppointment(c, ctx({ who: 'customer', settings }), { branch_id: BRANCH, starts_at: farOff, product_ids: [CUT], customer_label: 'x', phone: '0100' })),
    /Too far ahead/);
  // the shop itself may write one for right now, because somebody is standing in front of them
  const ok = await db!.withTenant(A.tenant.id, async (c) => appt!.bookAppointment(c, ctx({ settings }), { branch_id: BRANCH, starts_at: await at(day, '20:00'), product_ids: [CUT], staff_id: userA, customer_label: 'ماشية', phone: '01055500015' }));
  assert.ok(ok.id);
});

test('moving a booking frees the hour it left', { skip }, async () => {
  const day = await soon(7);
  const a = await db!.withTenant(A.tenant.id, async (c) => appt!.bookAppointment(c, ctx(), { branch_id: BRANCH, starts_at: await at(day, '15:00'), product_ids: [CUT], staff_id: userB, customer_label: 'سلمى', phone: '01055500016' }));
  await db!.withTenant(A.tenant.id, async (c) => appt!.rescheduleAppointment(c, ctx(), a.id, { starts_at: await at(day, '17:00') }));
  const times = await localTimes(await slots(day, [CUT], [userB]));
  assert.ok(times.includes('15:00'), 'the old hour is back on the board');
  assert.ok(!times.includes('17:00'), 'and the new one is taken');
});

test('a person who does not do the service cannot be booked for it', { skip }, async () => {
  await db!.pq(`INSERT INTO service_staff(tenant_id, user_id, product_id) VALUES ($1,$2,$3)`, [A.tenant.id, userB, COLOUR]);
  const when = await at(await soon(8), '12:00');
  await assert.rejects(
    () => db!.withTenant(A.tenant.id, async (c) => appt!.bookAppointment(c, ctx(), { branch_id: BRANCH, starts_at: when, product_ids: [COLOUR], staff_id: userA, customer_label: 'x', phone: '0100' })),
    /does not do this service/);
  await db!.pq(`DELETE FROM service_staff WHERE tenant_id=$1`, [A.tenant.id]);
});

test('the status of a booking only moves the ways it can', { skip }, async () => {
  const a = await db!.withTenant(A.tenant.id, async (c) => appt!.bookAppointment(c, ctx(), { branch_id: BRANCH, starts_at: await at(await soon(9), '12:00'), product_ids: [CUT], staff_id: userB, customer_label: 'نهى', phone: '01055500017' }));
  await db!.withTenant(A.tenant.id, async (c) => appt!.moveAppointment(c, ctx(), a.id, 'arrived'));
  await assert.rejects(() => db!.withTenant(A.tenant.id, async (c) => appt!.moveAppointment(c, ctx(), a.id, 'done')), /taking the money/);
  await db!.withTenant(A.tenant.id, async (c) => appt!.moveAppointment(c, ctx(), a.id, 'in_progress'));
  await assert.rejects(() => db!.withTenant(A.tenant.id, async (c) => appt!.moveAppointment(c, ctx(), a.id, 'no_show')), /Cannot go from/);
});

/* ---------------------------------------------------------------- the money side of an hour */

test('a deposit is cash in the drawer that the final invoice spends', { skip }, async () => {
  const cust = await customer('منال', '01055500020');
  const a = await db!.withTenant(A.tenant.id, async (c) => appt!.bookAppointment(c, ctx(), { branch_id: BRANCH, starts_at: await at(await soon(10), '13:00'), product_ids: [COLOUR], staff_id: userB, customer_id: cust }));
  const shift = (await db!.withTenant(A.tenant.id, async (c) => c.query(`INSERT INTO shifts(tenant_id, branch_id, register_id, user_id, code, opening_float, status) VALUES ($1,$2,$3,$4,'SH-T1',0,'open') RETURNING id`, [A.tenant.id, BRANCH, REG, userA]))).rows[0].id;
  await db!.withTenant(A.tenant.id, async (c) => appt!.takeDeposit(c, ctx(), a.id, { amount: 100, shift_id: shift }));
  const moved = await db!.tone<any>(A.tenant.id, `SELECT kind, amount, reason FROM cash_movements WHERE tenant_id=$1 AND shift_id=$2 ORDER BY id DESC LIMIT 1`, [A.tenant.id, shift]);
  assert.equal(moved!.kind, 'in');
  assert.equal(inv!.num(moved!.amount), 100, 'the drawer counts it tonight');

  await assert.rejects(
    () => db!.withTenant(A.tenant.id, async (c) => appt!.takeDeposit(c, ctx(), a.id, { amount: 9999, shift_id: shift })),
    /More than the booking is worth/);

  const out = await db!.withTenant(A.tenant.id, async (c) => appt!.finishAppointment(c, ctx(), a.id, {
    payments: [{ method: 'cash', amount: 200 }], register: { id: REG, branch_id: BRANCH, name: 'كاشير ١' }, shiftId: shift,
  }));
  assert.equal(inv!.num(out.sale.total), 300, 'the invoice is the whole job');
  assert.equal(inv!.num(out.sale.deposit_total), 100, 'and a hundred of it was already in the drawer');
  assert.equal(inv!.num(out.sale.paid_total), 300);
  assert.equal(out.appointment.status, 'done');
  const pays = await db!.tq<any>(A.tenant.id, `SELECT method, amount FROM sale_payments WHERE tenant_id=$1 AND sale_id=$2 ORDER BY method`, [A.tenant.id, out.sale.id]);
  assert.deepEqual(pays.map((p) => p.method).sort(), ['cash', 'deposit']);
});

test('a deposit cannot be spent twice, or by a basket it never belonged to', { skip }, async () => {
  const a = await db!.withTenant(A.tenant.id, async (c) => appt!.bookAppointment(c, ctx(), { branch_id: BRANCH, starts_at: await at(await soon(11), '13:00'), product_ids: [CUT], staff_id: userB, customer_label: 'ريم', phone: '01055500021' }));
  await assert.rejects(
    () => db!.withTenant(A.tenant.id, async (c) => appt!.finishAppointment(c, ctx(), a.id, { payments: [{ method: 'deposit', amount: 50 }] })),
    /More than the deposit/, 'a deposit nobody paid buys nothing');
  const still = await db!.tone<any>(A.tenant.id, `SELECT status FROM appointments WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, a.id]);
  assert.equal(still!.status, 'booked', 'and the booking is untouched by the attempt');
});

/* ---------------------------------------------------------------- packages */

test('a package is opened, drawn down session by session, and closes itself at zero', { skip }, async () => {
  const cust = await customer('داليا', '01055500030');
  const m = await db!.withTenant(A.tenant.id, async (c) => mem!.sellMembership(c, ctx(), {
    customer_id: cust, name: 'باقة ٣ جلسات', kind: 'sessions', sessions: 3, price: 250, product_ids: [CUT],
  }));
  assert.match(m.code, /^MEM-\d{6}$/);
  const opened = await db!.tq<any>(A.tenant.id, `SELECT kind, sessions, sessions_left FROM membership_uses WHERE tenant_id=$1 AND membership_id=$2`, [A.tenant.id, m.id]);
  assert.deepEqual(opened.map((x) => [x.kind, x.sessions, x.sessions_left]), [['open', 3, 3]]);

  for (const left of [2, 1, 0]) {
    const r = await db!.withTenant(A.tenant.id, async (c) => mem!.useMembership(c, ctx(), m.id, { sessions: -1, note: 'جلسة' }));
    assert.equal(r.sessionsLeft, left);
  }
  const done = await db!.tone<any>(A.tenant.id, `SELECT status FROM memberships WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, m.id]);
  assert.equal(done!.status, 'used_up', 'a card with nothing left closes itself');
  await assert.rejects(
    () => db!.withTenant(A.tenant.id, async (c) => mem!.useMembership(c, ctx(), m.id, { sessions: -1 })),
    /Nothing left/, 'and never gives a fourth session on a three-session card');
  await assert.rejects(() => db!.pq(`UPDATE membership_uses SET sessions = 0 WHERE membership_id=$1`, [m.id]), /append-only|immutable|not allowed|cannot/i);
});

test('a package pays for the session instead of the customer, and the money is not counted twice', { skip }, async () => {
  const cust = await customer('ياسمين', '01055500031');
  const m = await db!.withTenant(A.tenant.id, async (c) => mem!.sellMembership(c, ctx(), { customer_id: cust, name: 'باقة قص', kind: 'sessions', sessions: 2, price: 180, product_ids: [CUT] }));
  const a = await db!.withTenant(A.tenant.id, async (c) => appt!.bookAppointment(c, ctx(), { branch_id: BRANCH, starts_at: await at(await soon(12), '16:00'), product_ids: [CUT], staff_id: userB, customer_id: cust }));
  const out = await db!.withTenant(A.tenant.id, async (c) => appt!.finishAppointment(c, ctx(), a.id, { payments: [], membership_id: m.id }));
  assert.equal(inv!.num(out.sale.total), 0, 'nothing more to pay — it was paid for when the package was bought');
  assert.equal(inv!.num(out.sale.membership_discount), 100, 'and the invoice says which package covered it');
  const now = await db!.tone<any>(A.tenant.id, `SELECT sessions_used FROM memberships WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, m.id]);
  assert.equal(Number(now!.sessions_used), 1);
  const use = await db!.tone<any>(A.tenant.id, `SELECT kind, sessions, sessions_left, appointment_id FROM membership_uses WHERE tenant_id=$1 AND membership_id=$2 ORDER BY id DESC LIMIT 1`, [A.tenant.id, m.id]);
  assert.equal(use!.kind, 'use');
  assert.equal(use!.sessions, -1);
  assert.equal(use!.sessions_left, 1);
  assert.equal(use!.appointment_id, a.id);
});

test('a package held as credit is spent, not handed back', { skip }, async () => {
  const cust = await customer('شيرين', '01055500033');
  const m = await db!.withTenant(A.tenant.id, async (c) => mem!.sellMembership(c, ctx(), {
    customer_id: cust, name: 'محفظة ٥٠٠', kind: 'credit', credit: 500, price: 450, product_ids: [CUT, COLOUR],
  }));
  const a = await db!.withTenant(A.tenant.id, async (c) => appt!.bookAppointment(c, ctx(), { branch_id: BRANCH, starts_at: await at(await soon(14), '12:00'), product_ids: [COLOUR], staff_id: userB, customer_id: cust }));
  const out = await db!.withTenant(A.tenant.id, async (c) => appt!.finishAppointment(c, ctx(), a.id, { payments: [], membership_id: m.id }));
  assert.equal(inv!.num(out.sale.total), 0, 'the wallet paid for the whole thing');
  const now = await db!.tone<any>(A.tenant.id, `SELECT credit_used FROM memberships WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, m.id]);
  assert.equal(inv!.num(now!.credit_used), 300, 'and the money came OFF the card, not onto it');
  const use = await db!.tone<any>(A.tenant.id, `SELECT amount, credit_left FROM membership_uses WHERE tenant_id=$1 AND membership_id=$2 ORDER BY id DESC LIMIT 1`, [A.tenant.id, m.id]);
  assert.equal(inv!.num(use!.amount), -300, 'the book stores the change to what is left');
  assert.equal(inv!.num(use!.credit_left), 200);
});

test('a package only covers what it says, where it says, while it lasts', { skip }, async () => {
  const cust = await customer('ملك', '01055500032');
  const m = await db!.withTenant(A.tenant.id, async (c) => mem!.sellMembership(c, ctx(), { customer_id: cust, name: 'باقة قص بس', kind: 'sessions', sessions: 2, price: 180, product_ids: [CUT] }));
  const a = await db!.withTenant(A.tenant.id, async (c) => appt!.bookAppointment(c, ctx(), { branch_id: BRANCH, starts_at: await at(await soon(13), '16:00'), product_ids: [COLOUR], staff_id: userB, customer_id: cust }));
  await assert.rejects(
    () => db!.withTenant(A.tenant.id, async (c) => appt!.finishAppointment(c, ctx(), a.id, { payments: [{ method: 'cash', amount: 300 }], membership_id: m.id })),
    /does not cover/);
  await db!.pq(`UPDATE memberships SET expires_on = current_date - 1 WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, m.id]);
  const cut = await db!.withTenant(A.tenant.id, async (c) => appt!.bookAppointment(c, ctx(), { branch_id: BRANCH, starts_at: await at(await soon(13), '18:00'), product_ids: [CUT], staff_id: userB, customer_id: cust }));
  await assert.rejects(
    () => db!.withTenant(A.tenant.id, async (c) => appt!.finishAppointment(c, ctx(), cut.id, { payments: [{ method: 'cash', amount: 100 }], membership_id: m.id })),
    /does not cover/, 'a card whose day has passed pays for nothing');
});

test('the shop\'s own plumbing is not something a customer can book an hour of', { skip }, async () => {
  const repairs = require('../src/modules/services/repairs') as typeof import('../src/modules/services/repairs');
  await db!.withTenant(A.tenant.id, (c) => repairs.labourVariant(c, A.tenant.id));
  const list = await db!.withTenant(A.tenant.id, (c) => svc!.serviceList(c, A.tenant.id));
  assert.equal(list.filter((x: any) => x.name === 'أجرة صيانة').length, 0, 'repair labour is a line on an invoice, not a service on the wall');
  assert.ok(list.some((x: any) => x.product_id === CUT), 'while the things the shop really sells are still there');
});

/* ---------------------------------------------------------------- the queue */

test('the queue hands out numbers in order and calls the one who waited longest', { skip }, async () => {
  const t1 = await db!.withTenant(A.tenant.id, async (c) => queue!.takeTicket(c, ctx(), { branch_id: BRANCH, customer_label: 'أول', phone: '01055500040' }));
  const t2 = await db!.withTenant(A.tenant.id, async (c) => queue!.takeTicket(c, ctx(), { branch_id: BRANCH, customer_label: 'تاني', phone: '01055500041' }));
  assert.equal(t2.number, t1.number + 1);
  const called = await db!.withTenant(A.tenant.id, async (c) => queue!.callNext(c, ctx(), BRANCH));
  assert.equal(called!.id, t1.id, 'the longest wait goes first');
  assert.equal(called!.status, 'called');
  const board = await db!.withTenant(A.tenant.id, async (c) => queue!.queueBoard(c, A.tenant.id, BRANCH, await queue!.shopToday(c, TZ)));
  assert.equal(board.counts.active, 1);
  assert.equal(board.waiting[0].id, t2.id);
  assert.equal(board.waiting[0].position, 1);
  // the one who is nearly up hears about it exactly once
  const told = await db!.tq<any>(A.tenant.id, `SELECT id FROM message_outbox WHERE tenant_id=$1 AND event='queue_nearly_up' AND doc_id=$2`, [A.tenant.id, t2.id]);
  assert.equal(told.length, 1);
  await db!.withTenant(A.tenant.id, async (c) => queue!.moveTicket(c, ctx(), t1.id, 'done'));
  const again = await db!.tq<any>(A.tenant.id, `SELECT id FROM message_outbox WHERE tenant_id=$1 AND event='queue_nearly_up' AND doc_id=$2`, [A.tenant.id, t2.id]);
  assert.equal(again.length, 1, 'and never twice');

  // a shop that switched the notice off is not told "we still sent one anyway"
  const off = ctx({ settings: { services: { queue_notify_ahead: 0 } } });
  const t3 = await db!.withTenant(A.tenant.id, async (c) => queue!.takeTicket(c, off, { branch_id: BRANCH, customer_label: 'تالت', phone: '01055500042' }));
  const silent = await db!.tq<any>(A.tenant.id, `SELECT id FROM message_outbox WHERE tenant_id=$1 AND event='queue_nearly_up' AND doc_id=$2`, [A.tenant.id, t3.id]);
  assert.equal(silent.length, 0, 'zero means nobody is messaged');
});

/* ---------------------------------------------------------------- the bench */

test('a repair is quoted, agreed to, fitted and handed back — with the parts leaving the shelf then', { skip }, async () => {
  const cust = await customer('أستاذ سيد', '01055500050');
  const before = inv!.num((await db!.tone<any>(A.tenant.id, `SELECT coalesce(sum(on_hand),0) n FROM stock_levels WHERE tenant_id=$1 AND variant_id=$2`, [A.tenant.id, SCREEN]))!.n);
  const r = await db!.withTenant(A.tenant.id, async (c) => rep!.openRepair(c, ctx(), {
    branch_id: BRANCH, device: 'iPhone 12 أسود', fault: 'الشاشة مكسورة', customer_id: cust, imei: '356789012345678', warranty_days: 30,
  }));
  assert.match(r.code, /^REP-\d{6}$/);

  await assert.rejects(() => db!.withTenant(A.tenant.id, async (c) => rep!.deliverRepair(c, ctx(), r.id, { payments: [] })), /Repair is received/);

  await db!.withTenant(A.tenant.id, async (c) => rep!.quoteRepair(c, ctx(), r.id, { diagnosis: 'الشاشة محتاجة تغيير', quote_amount: 1200, labour_amount: 300 }));
  const quoted = await db!.tone<any>(A.tenant.id, `SELECT status FROM repair_tickets WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, r.id]);
  assert.equal(quoted!.status, 'waiting_approval');
  const sent = await db!.tq<any>(A.tenant.id, `SELECT event FROM message_outbox WHERE tenant_id=$1 AND doc_id=$2`, [A.tenant.id, r.id]);
  assert.ok(sent.some((x) => x.event === 'repair_quote'), 'the customer was told the price before anybody opened it');

  await db!.withTenant(A.tenant.id, async (c) => rep!.answerQuote(c, ctx(), r.id, { approved: true, by: 'سيد بنفسه' }));
  const ok = await db!.tone<any>(A.tenant.id, `SELECT status, approved_by, approved_at FROM repair_tickets WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, r.id]);
  assert.equal(ok!.status, 'approved');
  assert.equal(ok!.approved_by, 'سيد بنفسه');
  assert.ok(ok!.approved_at, 'with the time they said it');

  await db!.withTenant(A.tenant.id, async (c) => rep!.addPart(c, ctx(), r.id, { variant_id: SCREEN, qty: 1, unit_price: 900 }));
  const withPart = await db!.tone<any>(A.tenant.id, `SELECT parts_total FROM repair_tickets WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, r.id]);
  assert.equal(inv!.num(withPart!.parts_total), 900);
  assert.equal(inv!.num((await db!.tone<any>(A.tenant.id, `SELECT coalesce(sum(on_hand),0) n FROM stock_levels WHERE tenant_id=$1 AND variant_id=$2`, [A.tenant.id, SCREEN]))!.n), before,
    'a part written on a ticket has not left the shelf yet');

  await db!.withTenant(A.tenant.id, async (c) => rep!.moveRepair(c, ctx(), r.id, 'repairing'));
  await db!.withTenant(A.tenant.id, async (c) => rep!.moveRepair(c, ctx(), r.id, 'ready'));
  const ready = await db!.tq<any>(A.tenant.id, `SELECT event FROM message_outbox WHERE tenant_id=$1 AND doc_id=$2`, [A.tenant.id, r.id]);
  assert.ok(ready.some((x) => x.event === 'repair_ready'));

  const out = await db!.withTenant(A.tenant.id, async (c) => rep!.deliverRepair(c, ctx(), r.id, {
    payments: [{ method: 'cash', amount: 1200 }], register: { id: REG, branch_id: BRANCH, name: 'كاشير ١' },
  }));
  assert.equal(inv!.num(out.sale.total), 1200, 'the parts and the labour, once');
  assert.equal(inv!.num((await db!.tone<any>(A.tenant.id, `SELECT coalesce(sum(on_hand),0) n FROM stock_levels WHERE tenant_id=$1 AND variant_id=$2`, [A.tenant.id, SCREEN]))!.n), before - 1,
    'and now the screen has left the shelf');
  assert.ok(out.warranty?.code, 'a ticket that promised thirty days issued them');
  const w = await db!.tone<any>(A.tenant.id, `SELECT source, serial, status, (ends_on - starts_on) AS days FROM warranties WHERE tenant_id=$1 AND repair_id=$2`, [A.tenant.id, r.id]);
  assert.equal(w!.source, 'repair');
  assert.equal(w!.serial, '356789012345678');
  assert.equal(Number(w!.days), 30);
  await assert.rejects(() => db!.pq(`UPDATE repair_events SET note='x' WHERE repair_id=$1`, [r.id]), /append-only|immutable|not allowed|cannot/i);
});

test('a central warehouse beside a branch never steals the branch\'s own shelf', { skip }, async () => {
  const pos = require('../src/modules/pos/service') as typeof import('../src/modules/pos/service');
  // a warehouse that belongs to no branch compares NULL, and NULLs sort first under DESC — the branch's own
  // shelf must still win, or a repair would look for its parts in a warehouse the branch never stocks
  const central = (await db!.withTenant(A.tenant.id, (c) => c.query(
    `INSERT INTO warehouses(tenant_id, branch_id, code, name, kind, status) VALUES ($1,NULL,'WH-CENTRAL','مخزن مركزي','central','active') RETURNING id`,
    [A.tenant.id]))).rows[0].id;
  const bare = (await db!.withTenant(A.tenant.id, (c) => c.query(
    `INSERT INTO registers(tenant_id, branch_id, warehouse_id, code, name) VALUES ($1,$2,NULL,'K9','كاشير بدون مخزن') RETURNING id`,
    [A.tenant.id, BRANCH]))).rows[0].id;
  try {
    assert.equal(await db!.withTenant(A.tenant.id, (c) => appt!.branchWarehouse(c, A.tenant.id, BRANCH)), WH, 'the diary takes from the branch');
    assert.equal(await db!.withTenant(A.tenant.id, (c) => pos.registerWarehouse(c, A.tenant.id, { id: bare, branch_id: BRANCH, warehouse_id: null })), WH, 'and so does the till');
  } finally {
    await db!.pq(`DELETE FROM registers WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, bare]);
    await db!.pq(`DELETE FROM warehouses WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, central]);
  }
});

/* ---------------------------------------------------------------- warranties */

test('a product that carries a warranty issues one per piece the moment it is sold', { skip }, async () => {
  const sales = require('../src/modules/pos/sales') as typeof import('../src/modules/pos/sales');
  const pos = require('../src/modules/pos/service') as typeof import('../src/modules/pos/service');
  await stockUp(PHONE, 1, ['111111111111111']);
  const cust = await customer('مشتري موبايل', '01055500060');
  const posCtx: any = {
    tenantId: A.tenant.id, actor: { type: 'user', id: userA, label: 'owner' }, userId: userA, userLabel: 'منى',
    register: { id: REG, branch_id: BRANCH, name: 'كاشير ١' }, branchId: BRANCH, warehouseId: WH, shiftId: null,
    settings: {}, timezone: TZ, pos: pos.posSettings({}), inv: inv!.invSettings({}), modules: MODULES, can: () => true, authorized: null,
  };
  const sale = await db!.withTenant(A.tenant.id, async (c) => sales.completeSale(c, posCtx, {
    lines: [{ variant_id: PHONE, qty: 1, serials: ['111111111111111'] }], customer_id: cust,
    payments: [{ method: 'cash', amount: 9000 }],
  }));
  const w = await db!.tone<any>(A.tenant.id, `SELECT source, serial, months, (ends_on - starts_on) AS days FROM warranties WHERE tenant_id=$1 AND sale_id=$2`, [A.tenant.id, sale.id]);
  assert.equal(w!.source, 'sale');
  assert.equal(w!.serial, '111111111111111', 'the warranty carries that piece’s own number');
  assert.equal(Number(w!.months), 6);
  assert.ok(Number(w!.days) > 150);
});

test('warranties whose day has passed are closed on the clock', { skip }, async () => {
  await db!.pq(`UPDATE warranties SET starts_on = current_date - 40, ends_on = current_date - 1 WHERE tenant_id=$1`, [A.tenant.id]);
  const n = await db!.withTenant(A.tenant.id, async (c) => war!.expireWarranties(c, A.tenant.id));
  assert.ok(n >= 1);
  const live = await db!.tq<any>(A.tenant.id, `SELECT 1 FROM warranties WHERE tenant_id=$1 AND status='active'`, [A.tenant.id]);
  assert.equal(live.length, 0);
});

/* ---------------------------------------------------------------- used devices */

test('a used device is quoted, agreed, taken in with its own IMEI, and paid for', { skip }, async () => {
  const cust = await customer('بائع الموبايل', '01055500070');
  const q = await db!.withTenant(A.tenant.id, async (c) => tin!.quoteTradeIn(c, ctx(), {
    branch_id: BRANCH, device: 'iPhone 12 مستعمل', imei: '222222222222222', grade: 'good', offered: 7000, customer_id: cust,
    checks: { screen: true, battery: '87%', camera: true },
  }));
  assert.match(q.code, /^TIN-\d{6}$/);
  await assert.rejects(
    () => db!.withTenant(A.tenant.id, async (c) => tin!.quoteTradeIn(c, ctx(), { branch_id: BRANCH, device: 'نفس الجهاز', imei: '222222222222222', offered: 6000, customer_label: 'حد تاني' })),
    /already on another trade-in/);
  await assert.rejects(
    () => db!.withTenant(A.tenant.id, async (c) => tin!.receiveTradeIn(c, ctx(), q.id, { variant_id: PHONE, warehouse_id: WH, payout: 'credit' })),
    /Trade-in is quoted/, 'nothing moves before the customer says yes');

  await db!.withTenant(A.tenant.id, async (c) => tin!.answerTradeIn(c, ctx(), q.id, true));
  const before = inv!.num((await db!.tone<any>(A.tenant.id, `SELECT coalesce(sum(on_hand),0) n FROM stock_levels WHERE tenant_id=$1 AND variant_id=$2`, [A.tenant.id, PHONE]))!.n);
  await db!.withTenant(A.tenant.id, async (c) => tin!.receiveTradeIn(c, ctx(), q.id, { variant_id: PHONE, warehouse_id: WH, payout: 'credit' }));
  assert.equal(inv!.num((await db!.tone<any>(A.tenant.id, `SELECT coalesce(sum(on_hand),0) n FROM stock_levels WHERE tenant_id=$1 AND variant_id=$2`, [A.tenant.id, PHONE]))!.n), before + 1);
  const serial = await db!.tone<any>(A.tenant.id, `SELECT status, unit_cost FROM stock_serials WHERE tenant_id=$1 AND serial='222222222222222'`, [A.tenant.id]);
  assert.equal(serial!.status, 'in_stock');
  assert.equal(inv!.num(serial!.unit_cost), 7000, 'on the shelf at what it cost the shop');
  const cu = await db!.tone<any>(A.tenant.id, `SELECT balance FROM customers WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, cust]);
  assert.equal(inv!.num(cu!.balance), -7000, 'and the customer has credit to spend here');
  const led = await db!.tone<any>(A.tenant.id, `SELECT amount, balance_after FROM customer_ledger WHERE tenant_id=$1 AND customer_id=$2 ORDER BY id DESC LIMIT 1`, [A.tenant.id, cust]);
  assert.equal(inv!.num(led!.amount), -7000);
  assert.equal(inv!.num(led!.balance_after), -7000);
});

/* ---------------------------------------------------------------- isolation */

test('the whole diary belongs to one store', { skip }, async () => {
  const B = await plat!.createStore({ template: 'BARBER', name: 'حلاق تاني', slug: 'svc-b', owner: { name: 'B', username: 'owner' }, branch: { name: 'الفرع' } }, platformActor);
  const a = await db!.tq<any>(B.tenant.id, `SELECT 1 FROM appointments`, []);
  assert.equal(a.length, 0);
  for (const table of ['appointments', 'queue_tickets', 'memberships', 'repair_tickets', 'warranties', 'trade_ins', 'work_hours']) {
    assert.equal((await db!.tq<any>(B.tenant.id, `SELECT 1 FROM ${table}`, [])).length, 0, `${table} leaked`);
  }
});
