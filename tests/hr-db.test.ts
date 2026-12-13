/**
 * Staff and attendance against a real PostgreSQL (TEST_DATABASE_URL = retail_os_test, wiped here): the working day of a punch
 * (a night shift's morning belongs to the evening before), PINs (easy ones refused, one per person, gone when they leave),
 * punches (in/out by turn, a double tap is one, lateness past the grace, typed and voided ones), the day's status (absent, day
 * off, holiday, leave), leave (working days only, the year's balance, overlaps), advances from the drawer (cash out of the shift
 * and back), the phone at the shop (place or network), the doors' permissions, and another store seeing nothing.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.REDIS_URL = process.env.REDIS_URL || 'memory';
const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const plat = url ? require('../src/modules/platform/service') as typeof import('../src/modules/platform/service') : null;
const shifts = url ? require('../src/modules/pos/shifts') as typeof import('../src/modules/pos/shifts') : null;
const hr = url ? require('../src/modules/hr/core') as typeof import('../src/modules/hr/core') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const platformActor = { type: 'platform' as const, id: null, label: 'test' };
let A: any, B: any, userA: string, BRANCH: string, BRANCH_B: string, REG: string, SHIFT: string;
const TZ = 'Africa/Cairo';
const ctx = (tenantId = A.tenant.id) => ({ tenantId, actor: { type: 'user' as const, id: userA, label: 'منى' }, userId: userA, userLabel: 'منى', timezone: TZ });
const U = <T>(fn: (c: any) => Promise<T>, tenantId = A.tenant.id) => db!.withTenant(tenantId, fn);
const person = (extra: any = {}) => U((c) => hr!.createEmployee(c, ctx(), { name: 'محمد علي', phone: '01011112222', branch_id: BRANCH, salary: 6000, shift_start: '09:00', shift_end: '17:00', days_off: [5], ...extra }));
/** a Cairo wall-clock time (UTC+2 in March) as an instant */
const cairo = (d: string, t: string) => new Date(`${d}T${t}:00+02:00`).toISOString();
const dayOf = (id: string, d: string) => U(async (c) => (await hr!.sheet(c, A.tenant.id, TZ, { from: d, to: d, employee_ids: [id], status: 'all' })).people[0].days[0]);

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  A = await plat!.createStore({ template: 'ELECTRONICS', name: 'محل أ', slug: 'hr-a', owner: { name: 'A', username: 'owner' }, branch: { name: 'الرئيسي' } }, platformActor);
  B = await plat!.createStore({ template: 'ELECTRONICS', name: 'محل ب', slug: 'hr-b', owner: { name: 'B', username: 'owner' }, branch: { name: 'الرئيسي' } }, platformActor);
  userA = (await U((c) => c.query(`SELECT id FROM users WHERE tenant_id=$1 LIMIT 1`, [A.tenant.id]))).rows[0].id;
  BRANCH = (await U((c) => c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [A.tenant.id]))).rows[0].id;
  BRANCH_B = (await U((c) => c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [B.tenant.id]), B.tenant.id)).rows[0].id;
  REG = (await U((c) => c.query(`INSERT INTO registers(tenant_id, branch_id, code, name) VALUES ($1,$2,'K1','كاشير ١') RETURNING id`, [A.tenant.id, BRANCH]))).rows[0].id;
  SHIFT = (await U((c) => shifts!.openShift(c, { tenantId: A.tenant.id, actor: { type: 'user', id: userA, label: 'منى' }, userId: userA, userLabel: 'منى' } as any, { register_id: REG, opening_float: 1000 }))).id;
  await db.asPlatform((c) => c.query(`INSERT INTO tenant_modules(tenant_id, module, enabled) VALUES ($1,'hr',true) ON CONFLICT (tenant_id, module) DO UPDATE SET enabled=true`, [A.tenant.id]));
});
after(async () => { if (db) await db.pool.end(); });

test('the working day follows the shift: a night shift\'s morning belongs to the evening before', { skip }, async () => {
  const day = (at: string, s: string, e: string) => U(async (c) => hr!.workDayOf(c, TZ, at, { shift_start: s, shift_end: e }));
  assert.equal(await day(cairo('2026-03-10', '09:05'), '09:00', '17:00'), '2026-03-10');
  assert.equal(await day(cairo('2026-03-10', '02:30'), '09:00', '17:00'), '2026-03-09', 'small hours go to the day before');
  assert.equal(await day(cairo('2026-03-11', '01:50'), '16:00', '02:00'), '2026-03-10', 'the night shift\'s morning');
  assert.equal(await day(cairo('2026-03-11', '15:55'), '16:00', '02:00'), '2026-03-11');
  const m = await U(async (c) => (await c.query(`SELECT hr_day_min($1::timestamptz, $2, '2026-03-10') AS m`, [cairo('2026-03-11', '01:30'), TZ])).rows[0].m);
  assert.equal(m, 1440 + 90);
});

test('a PIN: 4–6 digits, never an easy one, one per person, found again by the screen, and gone when they leave', { skip }, async () => {
  const a = await person({ name: 'أحمد' }); const b = await person({ name: 'بسمة' });
  assert.match(a.code, /^E-\d{4}$/);
  for (const weak of ['1234', '0000', '4321', '1111']) await assert.rejects(U((c) => hr!.setPin(c, ctx(), a.id, weak)), /Easy PIN/);
  await assert.rejects(U((c) => hr!.setPin(c, ctx(), a.id, '12a4')), /PIN/);
  await U((c) => hr!.setPin(c, ctx(), a.id, '4821'));
  await assert.rejects(U((c) => hr!.setPin(c, ctx(), b.id, '4821')), /PIN taken/);
  const gen = await U((c) => hr!.setPin(c, ctx(), b.id));
  assert.match(gen.pin, /^\d{4}$/); assert.notEqual(gen.pin, '4821'); assert.equal(hr!.weakPin(gen.pin), false);
  assert.equal((await U((c) => hr!.byPin(c, A.tenant.id, '4821'))).id, a.id);
  assert.equal((await U((c) => hr!.byPin(c, A.tenant.id, gen.pin))).id, b.id);
  const stored = (await U((c) => c.query(`SELECT pin_lookup FROM hr_employees WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, a.id]))).rows[0].pin_lookup;
  assert.ok(stored && !stored.includes('4821'), 'only a hash is kept');
  await U((c) => hr!.setLeft(c, ctx(), a.id, {}));
  assert.equal(await U((c) => hr!.byPin(c, A.tenant.id, '4821')), null, 'a person who left cannot clock in');
  assert.equal(await U((c) => hr!.byPin(c, B.tenant.id, gen.pin), B.tenant.id), null, 'another store does not know the number');
});

test('punches go in, out by turn; a double tap is one; late only past the grace; the day adds up', { skip }, async () => {
  const e = await person({ name: 'كريم' });
  const p1 = await U((c) => hr!.punch(c, ctx(), e.id, { source: 'screen', at: cairo('2026-03-09', '09:15') }));
  assert.equal(p1.punch.kind, 'in'); assert.equal(p1.late_min, 15); assert.equal(p1.day, '2026-03-09');
  const again = await U((c) => hr!.punch(c, ctx(), e.id, { source: 'screen', at: cairo('2026-03-09', '09:16') }));
  assert.equal(again.repeat, true, 'within two minutes it is the same punch');
  const out = await U((c) => hr!.punch(c, ctx(), e.id, { source: 'screen', at: cairo('2026-03-09', '17:00') }));
  assert.equal(out.punch.kind, 'out');
  const d = await dayOf(e.id, '2026-03-09');
  assert.deepEqual([d.status, d.late_min, d.worked_min, d.early_min, d.first_in_hm, d.last_out_hm], ['out', 15, 465, 0, '09:15', '17:00']);
  const g = await person({ name: 'جمال' });
  const ontime = await U((c) => hr!.punch(c, ctx(), g.id, { source: 'screen', at: cairo('2026-03-09', '09:08') }));
  assert.equal(ontime.late_min, 0, 'eight minutes is inside the ten-minute grace');
  await U((c) => hr!.punch(c, ctx(), g.id, { source: 'screen', at: cairo('2026-03-09', '16:30') }));
  assert.equal((await dayOf(g.id, '2026-03-09')).early_min, 30, 'left half an hour early');
  const n = await person({ name: 'نادر', shift_start: '16:00', shift_end: '02:00' });
  await U((c) => hr!.punch(c, ctx(), n.id, { source: 'screen', at: cairo('2026-03-09', '16:05') }));
  const nOut = await U((c) => hr!.punch(c, ctx(), n.id, { source: 'screen', at: cairo('2026-03-10', '01:50') }));
  assert.deepEqual([nOut.punch.kind, nOut.day], ['out', '2026-03-09'], 'the night shift closes on its own evening');
  assert.equal((await dayOf(n.id, '2026-03-09')).worked_min, 585);
});

test('a typed punch says so and why; a voided one stops counting but stays', { skip }, async () => {
  const e = await person({ name: 'سامح' });
  await U((c) => hr!.punch(c, ctx(), e.id, { source: 'screen', at: cairo('2026-03-09', '08:58') }));
  await assert.rejects(U((c) => hr!.manualPunch(c, ctx(), { employee_id: e.id, local: '2026-03-09T17:00', kind: 'out', note: '' })), /Why/);
  const typed = await U((c) => hr!.manualPunch(c, ctx(), { employee_id: e.id, local: '2026-03-09T17:00', kind: 'out', note: 'نسي يبصم انصراف' }));
  assert.equal(typed.flag, 'typed'); assert.equal(typed.source, 'manual');
  assert.equal((await dayOf(e.id, '2026-03-09')).worked_min, 482);
  await U((c) => hr!.voidPunch(c, ctx(), typed.id, 'غلط في الساعة'));
  const d = await dayOf(e.id, '2026-03-09');
  assert.equal(d.missing_out, true, 'without the voided punch, the day has no clock-out');
  assert.equal((await U((c) => c.query(`SELECT count(*)::int AS n FROM hr_punches WHERE tenant_id=$1 AND employee_id=$2`, [A.tenant.id, e.id]))).rows[0].n, 2, 'nothing is deleted');
  await assert.rejects(U((c) => hr!.voidPunch(c, ctx(), typed.id, 'تاني')), /Already voided/);
});

test('a day with no punch: absent on a working day, nothing on a day off, a holiday or leave', { skip }, async () => {
  const e = await person({ name: 'هالة', hired_on: '2026-03-01' });
  await U((c) => c.query(`INSERT INTO hr_holidays(tenant_id, day, name) VALUES ($1,'2026-03-11','إجازة رسمية')`, [A.tenant.id]));
  await U((c) => hr!.requestLeave(c, ctx(), { employee_id: e.id, kind: 'sick', from: '2026-03-12', to: '2026-03-12' }, 'staff', true));
  const sh = await U((c) => hr!.sheet(c, A.tenant.id, TZ, { from: '2026-03-09', to: '2026-03-13', employee_ids: [e.id] }));
  const st = Object.fromEntries(sh.people[0].days.map((d: any) => [d.day, d.status]));
  assert.deepEqual(st, { '2026-03-09': 'absent', '2026-03-10': 'absent', '2026-03-11': 'holiday', '2026-03-12': 'leave', '2026-03-13': 'off' });
  const t = hr!.totals(sh.people[0].days);
  assert.deepEqual([t.work_days, t.absent, t.leave_days], [2, 2, 1]);
});

test('leave: working days only, the year\'s balance, no overlaps; asked from the phone waits for a manager', { skip }, async () => {
  const e = await person({ name: 'ريم', annual_leave: 5 });
  // Sunday 15 → Saturday 21 March: Friday off and a holiday on Thursday 19 → 5 working days
  await U((c) => c.query(`INSERT INTO hr_holidays(tenant_id, day, name) VALUES ($1,'2026-03-19','عيد') ON CONFLICT DO NOTHING`, [A.tenant.id]));
  const l = await U((c) => hr!.requestLeave(c, ctx(), { employee_id: e.id, kind: 'annual', from: '2026-03-15', to: '2026-03-21' }, 'staff', true));
  assert.equal(Number(l.days), 5); assert.equal(l.status, 'approved'); assert.match(l.code, /^LV-\d{6}$/);
  await assert.rejects(U((c) => hr!.requestLeave(c, ctx(), { employee_id: e.id, kind: 'casual', from: '2026-04-01', to: '2026-04-01' }, 'phone', false)), /Over balance/);
  await assert.rejects(U((c) => hr!.requestLeave(c, ctx(), { employee_id: e.id, kind: 'unpaid', from: '2026-03-20', to: '2026-03-22' }, 'staff', true)), /Overlaps/);
  const asked = await U((c) => hr!.requestLeave(c, ctx(), { employee_id: e.id, kind: 'unpaid', from: '2026-04-05', to: '2026-04-06' }, 'phone', false));
  assert.equal(asked.status, 'pending');
  await U((c) => hr!.decideLeave(c, ctx(), asked.id, true, 'تمام'));
  await assert.rejects(U((c) => hr!.decideLeave(c, ctx(), asked.id, false)), /Decided/);
  await U((c) => hr!.cancelLeave(c, ctx(), l.id, 'اتلغت'));
  const bal = await U(async (c) => hr!.leaveBalance(c, A.tenant.id, await hr!.loadEmployee(c, A.tenant.id, e.id), 2026));
  assert.equal(bal.left, 5, 'a cancelled leave gives its days back');
});

test('an advance from the drawer leaves the cashier\'s shift as cash out; paid back in cash it comes back; cancelled only untouched', { skip }, async () => {
  const e = await person({ name: 'وليد' });
  const drawer = () => U(async (c) => (await shifts!.shiftTotals(c, A.tenant.id, SHIFT)).expected_cash);
  const d0 = await drawer();
  const a = await U((c) => hr!.giveAdvance(c, ctx(), { employee_id: e.id, amount: 1000, installments: 3, paid_from: 'drawer', shift_id: SHIFT, start_month: '2026-04' }));
  assert.match(a.code, /^ADV-\d{6}$/); assert.equal(Number(a.per_month), 333.34); assert.equal(Number(a.remaining), 1000);
  assert.equal(await drawer(), d0 - 1000);
  await assert.rejects(U((c) => hr!.repayAdvance(c, ctx(), a.id, { amount: 2000, to: 'outside' })), /Too much/);
  await U((c) => hr!.repayAdvance(c, ctx(), a.id, { amount: 400, to: 'drawer', shift_id: SHIFT }));
  assert.equal(await drawer(), d0 - 600);
  await assert.rejects(U((c) => hr!.cancelAdvance(c, ctx(), a.id, { reason: 'غلط', shift_id: SHIFT })), /Started/);
  const done = await U((c) => hr!.repayAdvance(c, ctx(), a.id, { amount: 600, to: 'outside' }));
  assert.equal(done.status, 'done');
  const b = await U((c) => hr!.giveAdvance(c, ctx(), { employee_id: e.id, amount: 300, paid_from: 'outside' }));
  assert.equal(await drawer(), d0 - 600, 'from outside, the drawer does not move');
  await U((c) => hr!.cancelAdvance(c, ctx(), b.id, { reason: 'اتكتبت مرتين' }));
  const c2 = await U((c) => hr!.giveAdvance(c, ctx(), { employee_id: e.id, amount: 200, paid_from: 'drawer', shift_id: SHIFT }));
  await U((c) => hr!.cancelAdvance(c, ctx(), c2.id, { reason: 'غلط', shift_id: SHIFT }));
  assert.equal(await drawer(), d0 - 600, 'a cancelled drawer advance puts its cash back');
  await assert.rejects(U((c) => hr!.giveAdvance(c, ctx(), { employee_id: e.id, amount: 100, paid_from: 'drawer' })), /Shift/);
});

test('the phone at the shop: by its place within the radius, by the shop\'s network, or either', { skip }, async () => {
  const branch = { id: BRANCH, location: { lat: 30.0444, lng: 31.2357 } };
  const near = { lat: 30.0450, lng: 31.2360 }; const far = { lat: 30.0500, lng: 31.2357 };
  const check = (mode: string, q: any) => U(async (c) => hr!.atShop(c, A.tenant.id, branch, { grace_minutes: 10, photo_on_punch: true, phone_punch: true, phone_check: mode as any, radius_m: 150, pin_salt: 'x' }, q));
  const ok = await check('place', { ip: '41.1.1.1', internet: true, ...near, accuracy: 20 });
  assert.equal(ok.ok, true); assert.ok(ok.distance! < 150);
  const no = await check('place', { ip: '41.1.1.1', internet: true, ...far, accuracy: 20 });
  assert.equal(no.ok, false); assert.match(no.why!, /بعيد عن المحل حوالي \d+ متر/);
  assert.equal((await check('place', { ip: '41.1.1.1', internet: true, ...near, accuracy: 900 })).ok, false, 'a vague reading is not trusted');
  assert.equal((await check('network', { ip: '192.168.1.40', internet: false })).network, 'lan');
  assert.equal((await check('network', { ip: '192.168.1.40', internet: false })).ok, true, 'on the shop\'s own network (the Windows program)');
  assert.equal((await check('network', { ip: '41.1.1.1', internet: true })).ok, false);
  await U((c) => c.query(`INSERT INTO hr_networks(tenant_id, branch_id, ip) VALUES ($1,$2,'41.1.1.1')`, [A.tenant.id, BRANCH]));
  assert.equal((await check('network', { ip: '41.1.1.1', internet: true })).network, 'shop', 'the shop\'s own internet address');
  assert.equal((await check('either', { ip: '8.8.8.8', internet: true, ...near, accuracy: 30 })).ok, true);
  assert.equal((await check('either', { ip: '8.8.8.8', internet: true, ...far, accuracy: 30 })).ok, false);
});

/* ---------------------------------------------------------------- the doors */
async function appFor(perms: string[], modules = ['hr']) {
  const Fastify = require('fastify'); const app = Fastify();
  const { ApiError } = require('../src/platform/errors');
  app.setErrorHandler((err: any, _req: any, reply: any) => (err instanceof ApiError ? reply.code(err.status).send({ error: err.code, ar: err.messageAr }) : reply.code(err.statusCode || 500).send({ error: err.message })));
  app.decorateRequest('tenant', null); app.decorateRequest('staff', null);
  app.addHook('preHandler', async (req: any) => {
    req.tenant = { id: A.tenant.id, name: 'محل أ', settings: {}, modules: new Set(modules), timezone: TZ, country: 'EG' };
    req.staff = { id: userA, name: 'منى', username: 'owner', permissions: new Set(perms), allBranches: true, branchIds: [] };
  });
  await app.register(require('../src/modules/hr/routes').hrRoutes, { prefix: '/api/v1' });
  await app.ready();
  return app;
}

test('the doors: salaries only with hr.pay, the screen only clocks, five wrong PINs and the screen waits', { skip }, async () => {
  const viewer = await appFor(['hr.view']);
  const list = (await viewer.inject({ method: 'GET', url: '/api/v1/hr/employees' })).json();
  assert.ok(list.items.length > 0 && list.items.every((e: any) => e.salary === undefined), 'no salary without hr.pay');
  const payer = await appFor(['hr.view', 'hr.pay']);
  assert.ok((await payer.inject({ method: 'GET', url: '/api/v1/hr/employees' })).json().items.some((e: any) => e.salary === 6000));
  const manager = await appFor(['hr.view', 'hr.manage']);
  assert.equal((await manager.inject({ method: 'POST', url: '/api/v1/hr/employees', payload: { name: 'سارة', branch_id: BRANCH, salary: 5000 } })).statusCode, 403, 'a salary needs hr.pay');
  assert.equal((await manager.inject({ method: 'POST', url: '/api/v1/hr/employees', payload: { name: 'سارة', branch_id: BRANCH } })).statusCode, 200);
  const screen = await appFor(['hr.clock']);
  assert.equal((await screen.inject({ method: 'GET', url: '/api/v1/hr/employees' })).statusCode, 403, 'the clock-in screen cannot list people');
  const e = await person({ name: 'تامر' });
  await U((c) => hr!.setPin(c, ctx(), e.id, '7391'));
  const ok = await screen.inject({ method: 'POST', url: '/api/v1/hr/clock', payload: { pin: '7391' } });
  assert.equal(ok.statusCode, 200); assert.equal(ok.json().name, 'تامر'); assert.equal(ok.json().kind, 'in');
  for (let i = 0; i < 5; i++) assert.equal((await screen.inject({ method: 'POST', url: '/api/v1/hr/clock', payload: { pin: '9990' } })).statusCode, 400);
  const locked = await screen.inject({ method: 'POST', url: '/api/v1/hr/clock', payload: { pin: '7391' } });
  assert.equal(locked.statusCode, 429, 'after five wrong numbers, even the right one waits a minute');
  const off = await appFor(['hr.view'], []);
  assert.equal((await off.inject({ method: 'GET', url: '/api/v1/hr/board' })).statusCode, 403, 'switched off, closed');
  await Promise.all([viewer.close(), payer.close(), manager.close(), screen.close(), off.close()]);
});

test('the phone link: one person of one store; the PIN and the shop are checked; another store\'s link opens nothing', { skip }, async () => {
  const Fastify = require('fastify'); const app = Fastify();
  const { ApiError } = require('../src/platform/errors');
  app.setErrorHandler((err: any, _req: any, reply: any) => (err instanceof ApiError ? reply.code(err.status).send({ error: err.code, ar: err.messageAr }) : reply.code(err.statusCode || 500).send({ error: err.message })));
  await app.register(require('../src/modules/hr/staff-app').staffAppRoutes, { prefix: '/api/v1/staff-app' });
  await app.ready();
  const e = await person({ name: 'ليلى' });
  const token = await U((c) => hr!.newLink(c, ctx(), e.id));
  const H = { 'x-staff-link': token };
  assert.equal((await app.inject({ method: 'GET', url: '/api/v1/staff-app/me', headers: { 'x-staff-link': 'x'.repeat(32) } })).statusCode, 401);
  const me = (await app.inject({ method: 'GET', url: '/api/v1/staff-app/me', headers: H })).json();
  assert.deepEqual([me.name, me.has_pin, me.phone_punch], ['ليلى', false, false]);
  assert.equal((await app.inject({ method: 'POST', url: '/api/v1/staff-app/pin', headers: H, payload: { pin: '5827' } })).statusCode, 200, 'the first PIN is chosen on the phone');
  assert.equal((await app.inject({ method: 'POST', url: '/api/v1/staff-app/pin', headers: H, payload: { pin: '6638' } })).statusCode, 400, 'changing it needs the old one');
  const offPunch = await app.inject({ method: 'POST', url: '/api/v1/staff-app/punch', headers: H, payload: { pin: '5827' } });
  assert.equal(offPunch.statusCode, 403, 'phones are off until the shop allows them');
  await U((c) => hr!.saveSettings(c, ctx(), { phone_punch: true, phone_check: 'network', photo_on_punch: false }));
  // inject comes from 127.0.0.1: the shop's own network, unless it came through the internet gateway
  const inside = await app.inject({ method: 'POST', url: '/api/v1/staff-app/punch', headers: H, payload: { pin: '5827' } });
  assert.equal(inside.statusCode, 200); assert.deepEqual([inside.json().kind, inside.json().network], ['in', 'lan']);
  const outside = await app.inject({ method: 'POST', url: '/api/v1/staff-app/punch', headers: { ...H, 'x-uplinko-public': '1' }, payload: { pin: '5827' } });
  assert.equal(outside.statusCode, 403); assert.match(outside.json().ar, /واي فاي المحل/);
  const wrong = await app.inject({ method: 'POST', url: '/api/v1/staff-app/punch', headers: H, payload: { pin: '1357' } });
  assert.equal(wrong.statusCode, 400);
  const leave = await app.inject({ method: 'POST', url: '/api/v1/staff-app/leave', headers: H, payload: { kind: 'casual', from: '2026-05-04', to: '2026-05-04', reason: 'ظرف' } });
  assert.equal(leave.statusCode, 200); assert.equal(leave.json().status, 'pending');
  await U((c) => hr!.setLeft(c, ctx(), e.id, {}));
  assert.equal((await app.inject({ method: 'GET', url: '/api/v1/staff-app/me', headers: H })).statusCode, 401, 'a person who left loses the link');
  // store B: its own person, its own link; A's people are not there
  const bp = await U((c) => hr!.createEmployee(c, ctx(B.tenant.id), { name: 'من ب', branch_id: BRANCH_B }), B.tenant.id);
  assert.equal((await U((c) => c.query(`SELECT count(*)::int AS n FROM hr_employees`), B.tenant.id)).rows[0].n, 1, 'store B sees only its own');
  const tb = await U((c) => hr!.newLink(c, ctx(B.tenant.id), bp.id), B.tenant.id);
  assert.equal((await app.inject({ method: 'GET', url: '/api/v1/staff-app/me', headers: { 'x-staff-link': tb } })).statusCode, 401, 'store B has not switched staff on');
  await app.close();
});

/* ---------------------------------------------------------------- phase 2: closing the month */
const pay = url ? require('../src/modules/hr/payroll') as typeof import('../src/modules/hr/payroll') : null;

test('closing February: base, absence, unpaid leave, lateness, bonus, penalty and an advance instalment add up to the net', { skip }, async () => {
  const e = await person({ name: 'فاطمة', salary: 6000, hired_on: '2026-02-01' });
  for (let d = 1; d <= 28; d++) {
    const day = `2026-02-${String(d).padStart(2, '0')}`;
    if (new Date(`${day}T00:00:00Z`).getUTCDay() === 5 || [2, 3, 5].includes(d)) continue;
    await U((c) => hr!.punch(c, ctx(), e.id, { source: 'screen', at: cairo(day, d === 4 ? '09:30' : '09:00') }));
    await U((c) => hr!.punch(c, ctx(), e.id, { source: 'screen', at: cairo(day, '17:00') }));
  }
  await U((c) => hr!.requestLeave(c, ctx(), { employee_id: e.id, kind: 'unpaid', from: '2026-02-05', to: '2026-02-05' }, 'staff', true));
  await U((c) => pay!.addAdjustment(c, ctx(), { employee_id: e.id, month: '2026-02', kind: 'bonus', amount: 300, reason: 'مبيعات' }));
  await U((c) => pay!.addAdjustment(c, ctx(), { employee_id: e.id, month: '2026-02', kind: 'penalty', amount: 100, reason: 'تأخير تسليم' }));
  const adv = await U((c) => hr!.giveAdvance(c, ctx(), { employee_id: e.id, amount: 900, installments: 3, start_month: '2026-02', paid_from: 'outside' }));
  const run = await U((c) => pay!.draftRun(c, ctx(), '2026-02'));
  assert.equal(run.status, 'draft'); assert.equal(run.code, 'PAY-2026-02');
  const sl = (await U((c) => c.query(`SELECT * FROM hr_payslips WHERE tenant_id=$1 AND payrun_id=$2 AND employee_id=$3`, [A.tenant.id, run.id, e.id]))).rows[0];
  const n = (k: string) => Number(sl[k]);
  assert.deepEqual([sl.work_days, sl.present_days, sl.absent_days, n('unpaid_leave_days'), sl.late_min], [23, 21, 2, 1, 30]);
  assert.deepEqual([n('base'), n('absence_deduct'), n('unpaid_deduct'), n('late_deduct'), n('bonuses'), n('penalties'), n('advance_deduct'), n('net')], [6000, 400, 200, 12.5, 300, 100, 300, 5287.5]);
  const words = pay!.slipDetails(sl);
  assert.match(words, /خصم غياب \(2 يوم\): 400\.00/); assert.match(words, /قسط سلفة ADV-\d{6}: 300\.00 \(باقي 600\.00\)/); assert.match(words, /مكافأة \(مبيعات\): 300\.00/);
  // the draft takes nothing yet; closing takes the instalment and ties the bonus
  assert.equal(Number((await U((c) => c.query(`SELECT remaining FROM hr_advances WHERE id=$1`, [adv.id]))).rows[0].remaining), 900);
  await U((c) => pay!.approveRun(c, ctx(), run.id));
  assert.equal(Number((await U((c) => c.query(`SELECT remaining FROM hr_advances WHERE id=$1`, [adv.id]))).rows[0].remaining), 600);
  await assert.rejects(U((c) => pay!.approveRun(c, ctx(), run.id)), /Closed/);
  await assert.rejects(U((c) => pay!.addAdjustment(c, ctx(), { employee_id: e.id, month: '2026-02', kind: 'bonus', amount: 50, reason: 'متأخرة' })), /Closed/);
  await assert.rejects(U((c) => pay!.draftRun(c, ctx(), '2026-02')), /Closed/);
  // reopened (nothing paid yet): the instalment goes back; closed again
  await U((c) => pay!.reopenRun(c, ctx(), run.id));
  assert.equal(Number((await U((c) => c.query(`SELECT remaining FROM hr_advances WHERE id=$1`, [adv.id]))).rows[0].remaining), 900);
  await U((c) => pay!.approveRun(c, ctx(), run.id));
  const sl2 = (await U((c) => c.query(`SELECT id, net FROM hr_payslips WHERE tenant_id=$1 AND payrun_id=$2 AND employee_id=$3`, [A.tenant.id, run.id, e.id]))).rows[0];
  const drawer = () => U(async (c) => (await shifts!.shiftTotals(c, A.tenant.id, SHIFT)).expected_cash);
  const d0 = await drawer();
  await U((c) => pay!.paySlip(c, ctx(), sl2.id, { from: 'drawer', shift_id: SHIFT }));
  assert.equal(await drawer(), d0 - 5287.5, 'paid from the drawer, the shift knows');
  await assert.rejects(U((c) => pay!.paySlip(c, ctx(), sl2.id, { from: 'outside' })), /Paid/);
  await assert.rejects(U((c) => pay!.reopenRun(c, ctx(), run.id)), /Paid/, 'a month with a paid salary stays closed');
  await assert.rejects(U((c) => pay!.draftRun(c, ctx(), '2027-01')), /Future/);
});

test('a monthly salary starting mid-month is paid in proportion; a daily wage pays the days present', { skip }, async () => {
  const late = await person({ name: 'جديد', salary: 3100, hired_on: '2026-01-17' });
  const daily = await person({ name: 'يومية', salary: 250, pay_type: 'daily', hired_on: '2025-12-01' });
  for (const day of ['2026-01-18', '2026-01-19', '2026-01-20']) {
    await U((c) => hr!.punch(c, ctx(), daily.id, { source: 'screen', at: cairo(day, '09:00') }));
    await U((c) => hr!.punch(c, ctx(), daily.id, { source: 'screen', at: cairo(day, '17:00') }));
  }
  const run = await U((c) => pay!.draftRun(c, ctx(), '2026-01'));
  const get = async (id: string) => (await U((c) => c.query(`SELECT * FROM hr_payslips WHERE tenant_id=$1 AND payrun_id=$2 AND employee_id=$3`, [A.tenant.id, run.id, id]))).rows[0];
  assert.equal(Number((await get(late.id)).base), 1500, '15 of 31 days');
  const d = await get(daily.id);
  assert.deepEqual([Number(d.base), Number(d.absence_deduct)], [750, 0], 'three days at 250, no absence deduction on a daily wage');
});

/* ---------------------------------------------------------------- phase 3: fingerprint devices */
const dev = url ? require('../src/modules/hr/devices') as typeof import('../src/modules/hr/devices') : null;

test('device readings: tabs or spaces, leading zeros, the odd line counted as bad, in time order', { skip }, () => {
  const r = dev!.parseReadings('   007\t2026-03-09 17:00:05\t1\t1\t0\t0\nrubbish\n7 2026-03-09 9:01\n');
  assert.equal(r.bad, 1);
  assert.deepEqual(r.readings, [{ user: '7', local: '2026-03-09 09:01:00', status: null }, { user: '7', local: '2026-03-09 17:00:05', status: '1' }]);
});

test('a device pushing its readings (ADMS): known by its serial, matched by the device number, the same reading twice is one', { skip }, async () => {
  const e = await person({ name: 'حسن', zk_user: '7' });
  await U((c) => c.query(`INSERT INTO hr_devices(tenant_id, branch_id, name, serial) VALUES ($1,$2,'الباب','CQZ7231500123')`, [A.tenant.id, BRANCH]));
  const Fastify = require('fastify'); const app = Fastify();
  await app.register(dev!.admsRoutes); await app.ready();
  const hello = await app.inject({ method: 'GET', url: '/iclock/cdata?SN=CQZ7231500123&options=all' });
  assert.equal(hello.statusCode, 200); assert.match(hello.body, /GET OPTION FROM: CQZ7231500123/); assert.match(hello.body, /Realtime=1/);
  assert.equal((await app.inject({ method: 'GET', url: '/iclock/cdata?SN=NOPE123' })).statusCode, 404, 'an unknown serial gets nothing');
  const log = '7\t2026-03-10 08:55:00\t0\t1\t0\t0\n7\t2026-03-10 17:02:00\t0\t1\t0\t0\n99\t2026-03-10 09:00:00\t0\t1\t0\t0\n';
  const post = (body: string) => app.inject({ method: 'POST', url: '/iclock/cdata?SN=CQZ7231500123&table=ATTLOG&Stamp=1', headers: { 'content-type': 'text/plain' }, payload: body });
  const r1 = await post(log);
  assert.equal(r1.statusCode, 200); assert.equal(r1.body, 'OK: 3');
  const ps = (await U((c) => c.query(`SELECT kind, source, to_char(work_day,'YYYY-MM-DD') AS d FROM hr_punches WHERE tenant_id=$1 AND employee_id=$2 ORDER BY at`, [A.tenant.id, e.id]))).rows;
  assert.deepEqual(ps.map((p: any) => `${p.kind}:${p.source}:${p.d}`), ['in:device:2026-03-10', 'out:device:2026-03-10']);
  await post(log);
  assert.equal((await U((c) => c.query(`SELECT count(*)::int AS n FROM hr_punches WHERE tenant_id=$1 AND employee_id=$2`, [A.tenant.id, e.id]))).rows[0].n, 2, 'sent again after a network drop: still two');
  const d = (await U((c) => c.query(`SELECT readings, unknown_users, last_seen_at FROM hr_devices WHERE tenant_id=$1 AND serial='CQZ7231500123'`, [A.tenant.id]))).rows[0];
  assert.equal(d.readings, 2); assert.deepEqual(d.unknown_users, ['99'], 'a number with no employee is shown to the owner'); assert.ok(d.last_seen_at);
  assert.equal((await post('')).body, 'OK: 0');
  await U((c) => c.query(`UPDATE hr_devices SET status='off' WHERE tenant_id=$1 AND serial='CQZ7231500123'`, [A.tenant.id]));
  assert.equal((await post(log)).statusCode, 404, 'a device switched off is not heard');
  await app.close();
});

test('a USB file import: by the key pressed when asked, a double read is one, again changes nothing', { skip }, async () => {
  const e = await person({ name: 'رامي', zk_user: '12' });
  const text = '12\t2026-03-12 09:20:00\t0\t1\n12\t2026-03-12 09:20:40\t0\t1\n12\t2026-03-12 13:00:00\t1\t1\n12\t2026-03-12 14:00:00\t0\t1\n12\t2026-03-12 17:00:00\t1\t1\n';
  const { readings } = dev!.parseReadings(text);
  const r = await U((c) => dev!.ingest(c, ctx(), { branch_id: BRANCH, kinds: 'status', name: 'USB' }, readings));
  assert.deepEqual([r.added, r.again], [5, 0], 'with the key pressed, each reading is its own punch');
  const r2 = await U((c) => dev!.ingest(c, ctx(), { branch_id: BRANCH, kinds: 'status', name: 'USB' }, readings));
  assert.deepEqual([r2.added, r2.again], [0, 5]);
  const day = await dayOf(e.id, '2026-03-12');
  assert.equal(day.late_min, 20); assert.equal(day.worked_min, 220 + 180, 'in–out pairs, the lunch hour out');
  const f = await person({ name: 'فريد', zk_user: '13' });
  const auto = dev!.parseReadings('13\t2026-03-12 09:00:00\t0\n13\t2026-03-12 09:00:50\t0\n13\t2026-03-12 17:00:00\t0\n').readings;
  const r3 = await U((c) => dev!.ingest(c, ctx(), { branch_id: BRANCH, kinds: 'auto', name: 'USB' }, auto));
  assert.deepEqual([r3.added, r3.again], [2, 1], 'by turn, a finger read twice within two minutes is one');
  assert.equal((await dayOf(f.id, '2026-03-12')).last_out_hm, '17:00');
});
