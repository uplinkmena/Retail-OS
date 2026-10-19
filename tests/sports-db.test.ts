/**
 * The sports complex, against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * Subscriptions: sold as one ordinary invoice at the till, stamped with the plan's sports, daily cap and freeze
 * allowance, with a member card whose link survives a reminder and dies when rotated. The door: yes for a live
 * subscription that covers the sport, no (and why) for the rest, and every answer written down; a sessions
 * card gives one session a day however many doors the member walks through. Freezing moves the end date by the
 * days frozen, never more than allowed. Pitches: day and night prices by the quarter hour, no two bookings for
 * one minute, a deposit into the drawer spent by the invoice after the game. Classes: a place needs a covering
 * subscription, the last place is taken once, an academy is a roster, attendance takes a session and gives it
 * back, and the trainer's month is counted from it.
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
const mem = url ? require('../src/modules/sports/members') as typeof import('../src/modules/sports/members') : null;
const fac = url ? require('../src/modules/sports/facilities') as typeof import('../src/modules/sports/facilities') : null;
const cls = url ? require('../src/modules/sports/classes') as typeof import('../src/modules/sports/classes') : null;
const ticks = url ? require('../src/modules/sports/ticks') as typeof import('../src/modules/sports/ticks') : null;
const crypto = url ? require('../src/platform/crypto') as typeof import('../src/platform/crypto') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const TZ = 'Africa/Cairo';
const platformActor = { type: 'platform' as const, id: null, label: 'test' };
let T: string, userA: string, WH: string, BRANCH: string, REG: string, SHIFT: string;
let GYM: string, FOOT: string, MMA: string;
let PLAN_MONTH: string, PLAN_MMA8: string;
const CU: Record<string, string> = {};

const w = <X>(fn: (c: any) => Promise<X>) => db!.withTenant(T, fn);
const actor = () => ({ type: 'user' as const, id: userA, label: 'owner' });
const sctx = () => ({ tenantId: T, actor: actor(), userId: userA, userLabel: 'هشام', timezone: TZ });
let MODULES: Set<string>;
const till = () => ({ tenantId: T, actor: actor(), userId: userA, userLabel: 'هشام', register: { id: REG, branch_id: BRANCH, name: 'استقبال' }, branchId: BRANCH, warehouseId: WH, shiftId: SHIFT,
  settings: {}, pos: pos!.posSettings({}), inv: inv!.invSettings({}), modules: MODULES, can: () => true, authorized: null } as any);
/** Cairo's calendar day, `plus` days on — calendar arithmetic, because adding 24-hour steps lands on the wrong day across a DST change. */
const cairoDay = (plus = 0) => {
  const [y, m, d] = new Date().toLocaleDateString('en-CA', { timeZone: TZ }).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + plus)).toISOString().slice(0, 10);
};
/** h:mm on Cairo's clock, `plus` days from today, as an instant. */
const cairoAt = (plus: number, h: number, m = 0) => {
  const day = cairoDay(plus);
  const guess = new Date(`${day}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`);
  const g = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(guess).map((p) => [p.type, p.value]));
  const seen = Date.UTC(Number(g.year), Number(g.month) - 1, Number(g.day), Number(g.hour), Number(g.minute));
  return new Date(guess.getTime() - (seen - guess.getTime())).toISOString();
};
const checkIn = (who: string, sport?: string | null) => w((c) => mem!.checkIn(c, sctx(), { customer_id: CU[who], branch_id: BRANCH, sport_id: sport ?? null }));
const sessionsLeft = async (id: string) => { const r = await db!.tone<any>(T, `SELECT sessions_total - sessions_used AS n FROM memberships WHERE tenant_id=$1 AND id=$2`, [T, id]); return Number(r?.n); };

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'trendora_cloud_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  const A = await plat!.createStore({ template: 'SPORTS_CLUB', name: 'نادي الأبطال', slug: 'club-a', owner: { name: 'هشام', username: 'owner' }, branch: { name: 'الرئيسي' } }, platformActor);
  T = A.tenant.id;
  MODULES = new Set((await db.pq<any>(`SELECT module FROM tenant_modules WHERE tenant_id=$1 AND enabled`, [T])).map((r) => r.module));
  await w(async (c) => {
    userA = (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id;
    WH = (await c.query(`SELECT id FROM warehouses WHERE tenant_id=$1`, [T])).rows[0].id;
    BRANCH = (await c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [T])).rows[0].id;
    REG = (await c.query(`INSERT INTO registers(tenant_id, branch_id, code, name) VALUES ($1,$2,'R1','استقبال') RETURNING id`, [T, BRANCH])).rows[0].id;
    SHIFT = (await shifts!.openShift(c, { tenantId: T, actor: actor(), userId: userA, userLabel: 'هشام' } as any, { register_id: REG, opening_float: 0 })).id;
    const sport = async (name: string, levels: string[]) => (await c.query(`INSERT INTO sports (tenant_id, name, levels) VALUES ($1,$2,$3) RETURNING id`, [T, name, JSON.stringify(levels.map((n) => ({ name: n })))])).rows[0].id;
    GYM = await sport('جيم', []); FOOT = await sport('كرة قدم', []); MMA = await sport('MMA', ['أبيض', 'أصفر', 'أخضر']);
    for (const [k, name, phone] of [['ali', 'علي', '+201001110001'], ['sara', 'سارة', '+201001110002'], ['omar', 'عمر', '+201001110003'], ['kid', 'يوسف', '+201001110004']]) {
      CU[k] = (await c.query(`INSERT INTO customers (tenant_id, code, name, phone) VALUES ($1,$2,$3,$4) RETURNING id`, [T, `CUS-${k}`, name, phone])).rows[0].id;
    }
    const plan = async (name: string, kind: string, price: number, o: any) => {
      const p = (await c.query(`INSERT INTO membership_plans (tenant_id, code, name, kind, sessions, price, validity_days, sport_ids, visits_per_day, max_freeze_days, trainer_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`, [T, `P-${name}`, name, kind, o.sessions ?? null, price, o.days ?? null, o.sports ?? [], o.perDay ?? null, o.freeze ?? 0, o.trainer ?? null])).rows[0];
      await mem!.planVariant(c, T, p);
      return p.id;
    };
    PLAN_MONTH = await plan('جيم شهر', 'period', 600, { days: 30, sports: [GYM], perDay: 1, freeze: 10 });
    PLAN_MMA8 = await plan('MMA ثمان حصص', 'sessions', 800, { sessions: 8, days: 60, sports: [MMA], trainer: userA });
  });
});
after(async () => { if (db) await db.pool.end(); });

test('the sports complex template seeds its modules and its roles', { skip }, async () => {
  for (const m of ['sports_club', 'facility_booking', 'classes', 'memberships', 'pos']) assert.ok(MODULES.has(m), m);
  const roles = (await db!.pq<any>(`SELECT code FROM roles WHERE tenant_id=$1`, [T])).map((r) => r.code);
  for (const r of ['receptionist', 'coach']) assert.ok(roles.includes(r), r);
});

let MONTH: string;
test('a subscription is one invoice at the till, stamped with the plan, with a card', { skip }, async () => {
  const out = await w((c) => mem!.sellSubscription(c, sctx(), till(), { plan_id: PLAN_MONTH, customer_id: CU.ali, payments: [{ method: 'cash', amount: 600 } as any] }));
  MONTH = out.membership.id;
  assert.equal(Number(out.sale.total), 600);
  assert.equal(out.membership.kind, 'period');
  assert.deepEqual(out.membership.sport_ids, [GYM]);
  assert.equal(out.membership.visits_per_day, 1);
  assert.equal(out.membership.max_freeze_days, 10);
  const exp = await db!.tone<any>(T, `SELECT to_char(expires_on,'YYYY-MM-DD') AS d FROM memberships WHERE id=$1`, [MONTH]);
  assert.equal(exp.d, cairoDay(30));
  assert.match(out.card!.code, /^M-\d{6}$/);
  // a second subscription does not make a second card
  const again = await w((c) => mem!.sellSubscription(c, sctx(), till(), { plan_id: PLAN_MMA8, customer_id: CU.ali, payments: [{ method: 'cash', amount: 800 } as any] }));
  assert.equal(again.card, null);
  // the plan's service item never shows in the shop's catalogue
  const sku = await db!.tone<any>(T, `SELECT p.sku FROM membership_plans mp JOIN product_variants v ON v.id=mp.variant_id JOIN products p ON p.id=v.product_id WHERE mp.id=$1`, [PLAN_MONTH]);
  assert.match(sku.sku, /^__plan_/);
});

test('the card link survives being sent again and dies when rotated', { skip }, async () => {
  const a = await w((c) => mem!.issueCard(c, T, CU.ali));
  const b = await w((c) => mem!.issueCard(c, T, CU.ali));
  assert.equal(a.token, b.token);
  const seen = await mem!.cardByToken(a.token);
  assert.equal(seen.name, 'علي');
  assert.ok(seen.subscriptions.some((s: any) => s.kind === 'period'));
  const r = await w((c) => mem!.issueCard(c, T, CU.ali, true));
  assert.notEqual(r.token, a.token);
  assert.equal(r.code, a.code, 'the printed number stays the same');
  assert.equal(await mem!.cardByToken(a.token), null);
  assert.ok(await mem!.cardByToken(r.token));
  // the desk finds the member by the card's number and by the phone, whichever way it is typed
  const byCard = await w((c) => mem!.findMembers(c, T, r.code.toLowerCase(), 'EG'));
  assert.equal(byCard[0].id, CU.ali);
  const byPhone = await w((c) => mem!.findMembers(c, T, '01001110001', 'EG'));
  assert.equal(byPhone[0].id, CU.ali);
});

test('the door: yes once a day on the month, no for a sport it does not cover, no without one', { skip }, async () => {
  const first = await checkIn('ali', GYM);
  assert.equal(first.allowed, true);
  assert.equal(first.membership.kind, 'period');
  assert.equal(first.days_left, 30);
  const second = await checkIn('ali', GYM);
  assert.equal(second.allowed, false);
  assert.match(second.reason!, /أقصى/);
  const foot = await checkIn('ali', FOOT);
  assert.equal(foot.allowed, false);
  assert.match(foot.reason!, /مش شامل/);
  const none = await checkIn('omar', GYM);
  assert.equal(none.allowed, false);
  assert.match(none.reason!, /مالوش اشتراك/);
  // every answer is written down, the refusals too
  const log = await db!.tone<any>(T, `SELECT count(*) FILTER (WHERE result='allowed')::int AS yes, count(*) FILTER (WHERE result='denied')::int AS no FROM check_ins WHERE tenant_id=$1`, [T]);
  assert.deepEqual([log.yes, log.no], [1, 3]);
  await assert.rejects(db!.pq(`UPDATE check_ins SET result='allowed' WHERE tenant_id=$1`, [T]), /append-only/);
});

let MMA8: string;
test('a sessions card gives one session a day, whichever door', { skip }, async () => {
  MMA8 = (await db!.tone<any>(T, `SELECT id FROM memberships WHERE tenant_id=$1 AND customer_id=$2 AND kind='sessions'`, [T, CU.ali])).id;
  const a = await checkIn('ali', MMA);
  assert.equal(a.allowed, true);
  assert.equal(a.sessions_left, 7);
  const b = await checkIn('ali', MMA);
  assert.equal(b.allowed, true, 'back through the door the same day');
  assert.equal(await sessionsLeft(MMA8), 7, 'and not charged twice');
});

test('a freeze keeps the member out and moves the end date by the days frozen, never more than allowed', { skip }, async () => {
  const before = (await db!.tone<any>(T, `SELECT to_char(expires_on,'YYYY-MM-DD') AS d FROM memberships WHERE id=$1`, [MONTH])).d;
  await w((c) => mem!.freeze(c, sctx(), MONTH));
  await assert.rejects(w((c) => mem!.freeze(c, sctx(), MONTH)), /Not active/);
  await assert.rejects(w((c) => mem!.freeze(c, sctx(), MMA8)), /Only a time subscription/);
  const door = await checkIn('ali', GYM);
  assert.equal(door.allowed, false);
  assert.match(door.reason!, /متجمّد/);
  // frozen four days ago: four days more
  await db!.pq(`UPDATE memberships SET frozen_from = $2::date - 4 WHERE id=$1`, [MONTH, cairoDay()]);
  const out = await w((c) => mem!.unfreeze(c, sctx(), MONTH));
  assert.equal(out.days_added, 4);
  const after = (await db!.tone<any>(T, `SELECT to_char(expires_on,'YYYY-MM-DD') AS d, freeze_days_used FROM memberships WHERE id=$1`, [MONTH]));
  assert.equal(after.d, new Date(Date.parse(`${before}T12:00:00Z`) + 4 * 86400000).toISOString().slice(0, 10));
  assert.equal(after.freeze_days_used, 4);
  // frozen for a month with six days left: the clock thaws it after six, adding six
  await w((c) => mem!.freeze(c, sctx(), MONTH));
  await db!.pq(`UPDATE memberships SET frozen_from = $2::date - 30 WHERE id=$1`, [MONTH, cairoDay()]);
  await ticks!.sportsTick(true);
  const thawed = await db!.tone<any>(T, `SELECT status, freeze_days_used, to_char(expires_on,'YYYY-MM-DD') AS d FROM memberships WHERE id=$1`, [MONTH]);
  assert.equal(thawed.status, 'active');
  assert.equal(thawed.freeze_days_used, 10);
  assert.equal(thawed.d, new Date(Date.parse(`${before}T12:00:00Z`) + 10 * 86400000).toISOString().slice(0, 10));
  await assert.rejects(w((c) => mem!.freeze(c, sctx(), MONTH)), /No freeze days left/);
});

test('levels: only the sport\'s own, kept as a history', { skip }, async () => {
  await assert.rejects(w((c) => mem!.promote(c, sctx(), { customer_id: CU.kid, sport_id: MMA, level: 'أسود' })), /Not a level/);
  await w((c) => mem!.promote(c, sctx(), { customer_id: CU.kid, sport_id: MMA, level: 'أبيض' }));
  await w((c) => mem!.promote(c, sctx(), { customer_id: CU.kid, sport_id: MMA, level: 'أصفر', note: 'اختبار سبتمبر' }));
  const v = await w((c) => mem!.memberView(c, T, CU.kid, TZ));
  assert.equal(v.levels.find((l: any) => l.sport_id === MMA)?.level ?? v.levels[0]?.level, 'أصفر');
});

let PITCH: string;
test('a pitch: day and night prices, no two bookings for one minute, and only in its hours', { skip }, async () => {
  PITCH = (await db!.tone<any>(T, `INSERT INTO facilities (tenant_id, branch_id, sport_id, name, slot_minutes, opens_at, closes_at, price_day, price_night, night_from, deposit)
    VALUES ($1,$2,$3,'ملعب 1',60,'08:00','24:00',200,300,'18:00',100) RETURNING id`, [T, BRANCH, FOOT])).id;
  // 17:00 to 19:00 tomorrow: an hour of day, an hour of night
  const b = await w((c) => fac!.book(c, sctx(), { facility_id: PITCH, starts_at: cairoAt(1, 17), minutes: 120, customer_label: 'فريق الحي', phone: '+201009998887' }));
  assert.equal(Number(b.price), 500);
  assert.match(b.code, /^BKG-\d{6}$/);
  await assert.rejects(w((c) => fac!.book(c, sctx(), { facility_id: PITCH, starts_at: cairoAt(1, 18, 30), minutes: 60, customer_label: 'فريق تاني' })), /Taken/);
  await assert.rejects(w((c) => fac!.book(c, sctx(), { facility_id: PITCH, starts_at: cairoAt(1, 7), minutes: 60, customer_label: 'بدري' })), /opening hours/);
  await assert.rejects(w((c) => fac!.book(c, sctx(), { facility_id: PITCH, starts_at: cairoAt(1, 20), minutes: 90, customer_id: CU.sara, source: 'online' })), /Whole slots/);
  // right after the booking ends is free
  const next = await w((c) => fac!.book(c, sctx(), { facility_id: PITCH, starts_at: cairoAt(1, 19), minutes: 60, customer_id: CU.sara, source: 'online' }));
  assert.equal(Number(next.price), 300);
  assert.equal(next.customer_label, 'سارة');
  // the day's board shows both as taken
  const board = await w((c) => fac!.daySlots(c, T, PITCH, cairoDay(1), TZ));
  const taken = board.slots.filter((s) => s.booking).map((s) => new Date(s.starts_at).toISOString());
  assert.deepEqual(taken, [cairoAt(1, 17), cairoAt(1, 18), cairoAt(1, 19)]);
  assert.equal(board.slots.length, 16, 'eight in the morning to midnight, by the hour');
  PITCH_BOOKING = b.id;
});

let PITCH_BOOKING: string;
test('a deposit goes into the drawer, and the invoice after the game spends it', { skip }, async () => {
  await assert.rejects(w((c) => fac!.takeDeposit(c, sctx(), PITCH_BOOKING, { amount: 600, shift_id: SHIFT })), /More than the booking/);
  await w((c) => fac!.takeDeposit(c, sctx(), PITCH_BOOKING, { amount: 100, shift_id: SHIFT }));
  const drawer = await db!.tone<any>(T, `SELECT sum(amount)::numeric AS n FROM cash_movements WHERE tenant_id=$1 AND shift_id=$2 AND kind='in'`, [T, SHIFT]);
  assert.equal(Number(drawer.n), 100);
  const out = await w((c) => fac!.settle(c, sctx(), till(), PITCH_BOOKING, { payments: [{ method: 'cash', amount: 400 } as any] }));
  assert.equal(Number(out.sale.total), 500);
  assert.equal(out.booking.status, 'done');
  const pays = await db!.pq<any>(`SELECT method, amount FROM sale_payments WHERE tenant_id=$1 AND sale_id=$2 ORDER BY method`, [T, out.sale.id]);
  assert.deepEqual(pays.map((p) => [p.method, Number(p.amount)]), [['cash', 400], ['deposit', 100]]);
  await assert.rejects(w((c) => fac!.settle(c, sctx(), till(), PITCH_BOOKING, { payments: [{ method: 'cash', amount: 500 } as any] })), /Already settled/);
});

let CLASS: string, ACADEMY: string;
test('a class: a place needs a covering subscription, and the last place is taken once', { skip }, async () => {
  const dow = new Date(`${cairoDay(1)}T12:00:00Z`).getUTCDay();
  await w(async (c) => {
    CLASS = (await c.query(`INSERT INTO sport_classes (tenant_id, branch_id, sport_id, kind, name, trainer_id, capacity, duration_minutes, schedule) VALUES ($1,$2,$3,'class','MMA كبار',$4,1,60,$5) RETURNING id`,
      [T, BRANCH, MMA, userA, JSON.stringify([{ dow, time: '19:00' }])])).rows[0].id;
    ACADEMY = (await c.query(`INSERT INTO sport_classes (tenant_id, branch_id, sport_id, kind, name, trainer_id, capacity, duration_minutes, schedule, age_note) VALUES ($1,$2,$3,'academy','أكاديمية الكرة تحت 12',$4,25,90,$5,'8–12 سنة') RETURNING id`,
      [T, BRANCH, FOOT, userA, JSON.stringify([{ dow, time: '16:00' }])])).rows[0].id;
  });
  const tt = await w((c) => cls!.timetable(c, T, { from: cairoDay(1), days: 1, tz: TZ }));
  const s = tt.find((x: any) => x.class_id === CLASS)!;
  assert.equal(new Date(s.starts_at).toISOString(), cairoAt(1, 19));
  // looking again does not make the sessions twice
  await w((c) => cls!.timetable(c, T, { from: cairoDay(1), days: 1, tz: TZ }));
  assert.equal((await db!.tone<any>(T, `SELECT count(*)::int AS n FROM class_sessions WHERE tenant_id=$1`, [T])).n, 2);
  await assert.rejects(w((c) => cls!.bookClass(c, sctx(), s.id, CU.omar, { source: 'online' })), /No subscription covers/);
  await w((c) => cls!.bookClass(c, sctx(), s.id, CU.ali, { source: 'online' }));
  await assert.rejects(w((c) => cls!.bookClass(c, sctx(), s.id, CU.omar, { source: 'staff', allowWithout: true })), /Full/);
  // booking twice is the same booking, not a second place
  const again = await w((c) => cls!.bookClass(c, sctx(), s.id, CU.ali, { source: 'online' }));
  assert.equal(again.status, 'booked');
  await w((c) => cls!.cancelClassBooking(c, sctx(), s.id, CU.ali));
  await w((c) => cls!.bookClass(c, sctx(), s.id, CU.omar, { source: 'staff', allowWithout: true }));
  await assert.rejects(w((c) => cls!.markAttendance(c, sctx(), s.id, CU.omar, true)), /Not started/);
  // an academy is a roster, not a booking
  const a = tt.find((x: any) => x.class_id === ACADEMY)!;
  await assert.rejects(w((c) => cls!.bookClass(c, sctx(), a.id, CU.kid, { source: 'online' })), /roster/);
  await w((c) => cls!.setRoster(c, sctx(), ACADEMY, CU.kid, true));
  const r = await w((c) => cls!.sessionRoster(c, T, a.id));
  assert.equal(r.people.length, 1);
  assert.equal(r.people[0].source, 'roster');
  await assert.rejects(w((c) => cls!.setRoster(c, sctx(), CLASS, CU.kid, true)), /Only an academy/);
});

test('attendance takes a session and gives it back, and the trainer\'s month is counted from it', { skip }, async () => {
  const S = (await db!.tone<any>(T, `INSERT INTO class_sessions (tenant_id, class_id, starts_at, ends_at, trainer_id) VALUES ($1,$2, now() - interval '10 minutes', now() + interval '50 minutes', $3) RETURNING id`, [T, CLASS, userA])).id;
  await db!.pq(`INSERT INTO trainer_rates (tenant_id, user_id, per_session, per_attendee, per_pt) VALUES ($1,$2,100,10,50)`, [T, userA]);
  // sara has a card of her own and came to the class without passing the desk
  const sara = await w((c) => mem!.sellSubscription(c, sctx(), till(), { plan_id: PLAN_MMA8, customer_id: CU.sara, payments: [{ method: 'cash', amount: 800 } as any] }));
  await w((c) => cls!.markAttendance(c, sctx(), S, CU.sara, true));
  assert.equal(await sessionsLeft(sara.membership.id), 7);
  await w((c) => cls!.markAttendance(c, sctx(), S, CU.sara, true));
  assert.equal(await sessionsLeft(sara.membership.id), 7, 'marking present twice is one session');
  await w((c) => cls!.markAttendance(c, sctx(), S, CU.sara, false));
  assert.equal(await sessionsLeft(sara.membership.id), 8, 'taken off the list, given back');
  await w((c) => cls!.markAttendance(c, sctx(), S, CU.sara, true));
  // ali already came through the desk on his card today: the class is the same visit
  const aliBefore = await sessionsLeft(MMA8);
  await w((c) => cls!.markAttendance(c, sctx(), S, CU.ali, true));
  assert.equal(await sessionsLeft(MMA8), aliBefore);
  const month = cairoDay().slice(0, 7);
  const rep = await w((c) => cls!.trainerReport(c, T, month, TZ));
  const me = rep.find((x: any) => x.id === userA)!;
  assert.equal(me.sessions, 1);
  assert.equal(me.attendees, 2);
  // PT: his card (1 at the door) and hers (1 net: taken, given back, taken)
  assert.equal(me.pt, 2);
  assert.equal(me.due, 100 + 2 * 10 + 2 * 50);
});

test('the clock reminds a subscription ending in three days once, with the same card link', { skip }, async () => {
  const card = await w((c) => mem!.issueCard(c, T, CU.ali));
  await db!.pq(`UPDATE memberships SET expires_on = $2::date + 2 WHERE id=$1`, [MONTH, cairoDay()]);
  // no WhatsApp line yet: nothing sent, and nothing marked as sent
  await ticks!.sportsTick(true);
  assert.equal((await db!.tone<any>(T, `SELECT reminded_at FROM memberships WHERE id=$1`, [MONTH])).reminded_at, null);
  await w((c) => c.query(`INSERT INTO wa_connections(tenant_id, base_url, api_key_enc, api_key_hint, webhook_secret, status, sandbox) VALUES ($1,'http://wa.invalid',$2,'uplk…cdef','whsec-test','connected',true)`, [T, crypto!.seal('uplk_test_key_0000000000000000cdef')]));
  await ticks!.sportsTick(true);
  await ticks!.sportsTick(true);
  const sent = await db!.pq<any>(`SELECT body FROM message_outbox WHERE tenant_id=$1 AND event='membership_expiring'`, [T]);
  assert.equal(sent.length, 1);
  assert.ok(sent[0].body.includes(`/card/${card.token}`), 'the reminder carries the link the member already has');
  assert.ok(await mem!.cardByToken(card.token), 'and never replaces it');
});
