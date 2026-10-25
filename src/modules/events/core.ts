import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor, auditIn } from '../../platform/audit';
import { num } from '../inventory/service';
import { m2 } from '../pos/service';
import { PosCtx, type PaymentIn } from '../pos/sales';
import { nextCounter } from '../catalog/service';
import { queueMessage, storeInfo, whenText, money } from '../messaging/service';
import { holdIn, payOut, serviceVariant, settle, type Method } from '../booking/money';

/**
 * The events hall. A booking is a hall for a session on a day, for so many guests, with a package and extras,
 * at a price agreed and written down. It starts as a hold (the date is kept for a few days), becomes confirmed
 * (usually when the deposit is paid), and is closed by one invoice after the event. The database refuses two
 * live bookings of one hall that overlap; this file turns that refusal into a sentence a person understands.
 */

export type EventsCtx = { tenantId: string; actor: Actor; userId: string | null; userLabel: string; timezone: string; settings: EventsSettings };
export type EventsSettings = { hold_days: number; deposit_pct: number; reminders: boolean; terms: string };
export const EVENTS_DEFAULTS: EventsSettings = {
  hold_days: 3, deposit_pct: 30, reminders: true,
  terms: 'العربون مايترجعش لو الإلغاء قبل الميعاد بأقل من شهر.\nالباقي بيتدفع قبل المناسبة بأسبوع.\nعدد الضيوف النهائي بيتأكد قبلها بـ 3 أيام.\nأي تلفيات بتتحسب على صاحب المناسبة.',
};
export function eventsSettings(settings: any): EventsSettings {
  const e = settings?.events || {};
  const out: any = { ...EVENTS_DEFAULTS };
  for (const k of Object.keys(EVENTS_DEFAULTS) as (keyof EventsSettings)[]) if (e[k] !== undefined && e[k] !== null) out[k] = e[k];
  return out;
}

export const KIND_AR: Record<string, string> = { wedding: 'فرح', engagement: 'خطوبة', birthday: 'عيد ميلاد', aqiqa: 'سبوع / عقيقة', graduation: 'تخرّج', conference: 'مؤتمر / حفلة شركة', other: 'مناسبة' };

/* ------------------------------------------------------------------ the clock */

export function localDay(tz: string, plus = 0, from: Date = new Date()): string {
  const [y, m, d] = from.toLocaleDateString('en-CA', { timeZone: tz }).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + plus)).toISOString().slice(0, 10);
}
/** «Thursday at 19:00» on the hall's clock, as the instant the database stores. */
export function zoned(day: string, hm: string, tz: string): Date {
  const guess = new Date(`${day}T${hm}:00Z`);
  const g = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(guess).map((p) => [p.type, p.value]));
  const seen = Date.UTC(Number(g.year), Number(g.month) - 1, Number(g.day), Number(g.hour), Number(g.minute));
  return new Date(guess.getTime() - (seen - guess.getTime()));
}
const addDay = (d: string, n: number) => { const [y, m, dd] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10); };
/** A session's start and end; an end at or before the start is after midnight. */
export function sessionTimes(day: string, from: string, to: string, tz: string): { starts_at: Date; ends_at: Date } {
  const starts_at = zoned(day, from, tz);
  const ends_at = zoned(to <= from ? addDay(day, 1) : day, to, tz);
  return { starts_at, ends_at };
}

/* ------------------------------------------------------------------ the price */

export type BookingIn = {
  space_id: string; day: string; session_key?: string | null; from?: string | null; to?: string | null; guests: number;
  package_id?: string | null; extras?: { id: string; qty?: number }[]; discount?: number; customer_id?: string | null; customer_label: string; phone?: string | null;
  kind?: string; title?: string | null; notes?: string | null; status?: 'request' | 'hold' | 'confirmed'; coordinator_id?: string | null; source?: 'staff' | 'online';
};

/** What it costs, line by line, and what is asked up front — the same sum the form shows and the contract prints. */
export async function quote(c: PoolClient, ctx: EventsCtx, b: BookingIn): Promise<any> {
  const sp = await row<any>(c, `SELECT * FROM event_spaces WHERE tenant_id=$1 AND id=$2 AND status='active'`, [ctx.tenantId, b.space_id]);
  if (!sp) throw errors.notFound('Hall');
  const sessions: any[] = sp.sessions || [];
  const s = b.session_key ? sessions.find((x) => x.key === b.session_key) : null;
  if (b.session_key && !s) throw errors.validation('Unknown session', 'الفترة دي مش موجودة في القاعة');
  const from = s?.from || b.from; const to = s?.to || b.to;
  if (!from || !to || !/^\d{2}:\d{2}$/.test(from) || !/^\d{2}:\d{2}$/.test(to)) throw errors.validation('Pick a session or the hours', 'اختار الفترة أو الساعات');
  if (b.guests > sp.capacity) throw errors.validation('Over the hall capacity', `القاعة بتشيل ${sp.capacity} ضيف بس`);
  const lines: { name: string; qty: number; unit: number; amount: number }[] = [];
  lines.push({ name: `${sp.name}${s ? ` — ${s.name}` : ''}`, qty: 1, unit: num(sp.price), amount: num(sp.price) });
  if (b.package_id) {
    const p = await row<any>(c, `SELECT * FROM event_packages WHERE tenant_id=$1 AND id=$2 AND status='active'`, [ctx.tenantId, b.package_id]);
    if (!p) throw errors.notFound('Package');
    if (p.min_guests && b.guests < p.min_guests) throw errors.validation('Below the package minimum', `الباقة دي لأقل عدد ${p.min_guests} ضيف`);
    if (num(p.fixed) > 0) lines.push({ name: p.name, qty: 1, unit: num(p.fixed), amount: num(p.fixed) });
    if (num(p.per_guest) > 0) lines.push({ name: `${p.name} (للفرد)`, qty: b.guests, unit: num(p.per_guest), amount: m2(num(p.per_guest) * b.guests) });
  }
  const picked: { id: string; qty: number }[] = [];
  for (const e of b.extras || []) {
    if (picked.some((p) => p.id === e.id)) continue;
    const x = await row<any>(c, `SELECT * FROM event_extras WHERE tenant_id=$1 AND id=$2 AND status='active'`, [ctx.tenantId, e.id]);
    if (!x) throw errors.notFound('Extra');
    const qty = x.per_guest ? b.guests : Math.max(1, Math.floor(e.qty || 1));
    picked.push({ id: x.id, qty });
    lines.push({ name: x.name, qty, unit: num(x.price), amount: m2(num(x.price) * qty) });
  }
  const subtotal = m2(lines.reduce((n, l) => n + l.amount, 0));
  const discount = m2(Math.min(subtotal, Math.max(0, b.discount || 0)));
  const total = m2(subtotal - discount);
  const deposit = m2(Math.ceil((total * ctx.settings.deposit_pct) / 100));
  const { starts_at, ends_at } = sessionTimes(b.day, from, to, ctx.timezone);
  const clash = await row<any>(c, `SELECT code, status, customer_label FROM event_bookings WHERE tenant_id=$1 AND space_id=$2 AND status IN ('hold','confirmed','done')
      AND tstzrange(starts_at, ends_at) && tstzrange($3::timestamptz, $4::timestamptz)`, [ctx.tenantId, b.space_id, starts_at, ends_at]);
  return { space: { id: sp.id, name: sp.name, capacity: sp.capacity }, session: s ? { key: s.key, name: s.name } : null, from, to, starts_at, ends_at, lines, picked, subtotal, discount, total, deposit,
    free: !clash, clash: clash ? { code: clash.code, status: clash.status } : null };
}

const DEFAULT_TASKS: [string, number][] = [['تأكيد عدد الضيوف النهائي', -3], ['اختيار المنيو والتورتة', -14], ['تجهيز الكوشة والديكور', -1], ['تأكيد الدي جي والتصوير', -7], ['تحصيل الباقي', -7]];

const clashMessage = (e: any) => (e?.code === '23P01' ? errors.conflict('The hall is taken then', 'القاعة محجوزة في الوقت ده — اختار فترة أو يوم تاني') : e);

export async function createBooking(c: PoolClient, ctx: EventsCtx, b: BookingIn): Promise<any> {
  const q = await quote(c, ctx, b);
  const status = b.status || 'hold';
  if (status !== 'request' && !q.free) throw errors.conflict('The hall is taken then', `القاعة محجوزة في الوقت ده (${q.clash.code})`);
  const sp = await row<any>(c, `SELECT branch_id FROM event_spaces WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, b.space_id]);
  const code = `EVT-${String(await nextCounter(c, ctx.tenantId, 'event_booking')).padStart(5, '0')}`;
  const holdUntil = status === 'hold' ? new Date(Date.now() + ctx.settings.hold_days * 86400000) : null;
  let bk: any;
  try {
    await c.query('SAVEPOINT evt_insert');
    bk = await row<any>(c, `INSERT INTO event_bookings (tenant_id, code, branch_id, space_id, customer_id, customer_label, phone, kind, title, day, session_key, starts_at, ends_at, guests, package_id,
        lines, subtotal, discount, total, deposit_required, status, hold_until, source, coordinator_id, notes, created_by, extras)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27) RETURNING *`,
      [ctx.tenantId, code, sp.branch_id, b.space_id, b.customer_id ?? null, b.customer_label, b.phone ?? null, b.kind || 'wedding', b.title ?? null, b.day, q.session?.key ?? null, q.starts_at, q.ends_at,
       b.guests, b.package_id ?? null, JSON.stringify(q.lines), q.subtotal, q.discount, q.total, q.deposit, status, holdUntil, b.source || 'staff', b.coordinator_id ?? null, b.notes ?? null, ctx.userId, JSON.stringify(q.picked)]);
    await c.query('RELEASE SAVEPOINT evt_insert');
  } catch (e) { await c.query('ROLLBACK TO SAVEPOINT evt_insert').catch(() => undefined); throw clashMessage(e); }
  for (const [i, [title, days]] of DEFAULT_TASKS.entries()) {
    const due = addDay(b.day, days);
    await c.query(`INSERT INTO event_tasks (tenant_id, booking_id, title, due_on, sort) VALUES ($1,$2,$3,$4,$5)`, [ctx.tenantId, bk.id, title, due, i]);
  }
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'events.booked', target: { type: 'event_booking', id: bk.id, label: code }, after: { day: b.day, space: q.space.name, total: q.total, status } });
  if (status !== 'request') await tellCustomer(c, ctx, bk, status === 'hold' ? 'event_hold' : 'event_confirmed');
  return bk;
}

/** Change the date, the hall, the guests or what is included — the price is worked out again and written down. */
export async function updateBooking(c: PoolClient, ctx: EventsCtx, id: string, b: BookingIn): Promise<any> {
  const cur = await lock(c, ctx, id);
  if (cur.status === 'done' || cur.status === 'cancelled') throw errors.state('Closed', 'الحجز مقفول');
  const q = await quote(c, ctx, b);
  if (q.clash && q.clash.code !== cur.code && cur.status !== 'request') throw errors.conflict('The hall is taken then', `القاعة محجوزة في الوقت ده (${q.clash.code})`);
  if (q.total + 0.004 < num(cur.paid) - num(cur.refunded)) throw errors.validation('Below what was paid', `اتدفع ${num(cur.paid)} — السعر مايقلش عن كده`);
  try {
    await c.query('SAVEPOINT evt_update');
    const out = await row<any>(c, `UPDATE event_bookings SET space_id=$3, day=$4, session_key=$5, starts_at=$6, ends_at=$7, guests=$8, package_id=$9, lines=$10, subtotal=$11, discount=$12, total=$13,
        deposit_required=$14, customer_label=$15, phone=$16, kind=$17, title=$18, notes=$19, coordinator_id=$20, extras=$21 WHERE tenant_id=$1 AND id=$2 RETURNING *`,
      [ctx.tenantId, id, b.space_id, b.day, q.session?.key ?? null, q.starts_at, q.ends_at, b.guests, b.package_id ?? null, JSON.stringify(q.lines), q.subtotal, q.discount, q.total, q.deposit,
       b.customer_label, b.phone ?? null, b.kind || cur.kind, b.title ?? null, b.notes ?? null, b.coordinator_id ?? null, JSON.stringify(q.picked)]);
    await c.query('RELEASE SAVEPOINT evt_update');
    await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'events.changed', target: { type: 'event_booking', id, label: cur.code }, before: { day: cur.day, total: num(cur.total), guests: cur.guests }, after: { day: b.day, total: q.total, guests: b.guests } });
    return out;
  } catch (e) { await c.query('ROLLBACK TO SAVEPOINT evt_update').catch(() => undefined); throw clashMessage(e); }
}

async function lock(c: PoolClient, ctx: EventsCtx, id: string): Promise<any> {
  const b = await row<any>(c, `SELECT * FROM event_bookings WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, id]);
  if (!b) throw errors.notFound('Booking');
  return b;
}

/** A request from the app or a hold becomes a confirmed booking — the date is now the customer's. */
export async function confirm(c: PoolClient, ctx: EventsCtx, id: string): Promise<any> {
  const b = await lock(c, ctx, id);
  if (b.status === 'confirmed') return b;
  if (b.status !== 'hold' && b.status !== 'request') throw errors.state('Not open', 'الحجز مش مفتوح');
  try {
    await c.query('SAVEPOINT evt_confirm');
    const out = await row<any>(c, `UPDATE event_bookings SET status='confirmed', hold_until=NULL WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id]);
    await c.query('RELEASE SAVEPOINT evt_confirm');
    await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'events.confirmed', target: { type: 'event_booking', id, label: b.code } });
    await tellCustomer(c, ctx, out, 'event_confirmed');
    return out;
  } catch (e) { await c.query('ROLLBACK TO SAVEPOINT evt_confirm').catch(() => undefined); throw clashMessage(e); }
}

/** A payment against the booking: held, not sold. Paying the deposit confirms a hold. */
export async function takePayment(c: PoolClient, ctx: EventsCtx, id: string, input: { amount: number; method: Method; reference?: string | null; shift_id?: string | null }): Promise<any> {
  const b = await lock(c, ctx, id);
  if (b.status === 'done' || b.status === 'cancelled') throw errors.state('Closed', 'الحجز مقفول');
  const amount = m2(input.amount);
  const left = m2(num(b.total) - num(b.paid) + num(b.refunded));
  if (amount <= 0 || amount > left + 0.004) throw errors.validation('Out of range', `الباقي ${left}`);
  const shift = await holdIn(c, ctx, { amount, method: input.method, shift_id: input.shift_id, reason: `دفعة حجز ${b.code} — ${b.customer_label}` });
  await c.query(`INSERT INTO event_payments (tenant_id, booking_id, kind, amount, method, reference, shift_id, by_label) VALUES ($1,$2,'in',$3,$4,$5,$6,$7)`,
    [ctx.tenantId, id, amount, input.method, input.reference ?? null, shift, ctx.userLabel]);
  let out = await row<any>(c, `UPDATE event_bookings SET paid = paid + $3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, amount]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'events.payment', target: { type: 'event_booking', id, label: b.code }, after: { amount, method: input.method, paid: num(out!.paid) } });
  if ((b.status === 'hold' || b.status === 'request') && num(out!.paid) + 0.004 >= num(b.deposit_required)) out = await confirm(c, ctx, id);
  await tellCustomer(c, ctx, out, 'event_payment', { amount: money(amount) });
  return out;
}

/** After the event: one invoice for the agreed price, paid from what was held and the rest now. */
export async function closeBooking(c: PoolClient, ctx: EventsCtx, pos: PosCtx, id: string, rest: PaymentIn[]): Promise<any> {
  const b = await lock(c, ctx, id);
  if (b.status !== 'confirmed') throw errors.state('Only a confirmed booking closes', 'الحجز لازم يكون مؤكد');
  const variant = await serviceVariant(c, ctx.tenantId, '__event_booking', 'حجز قاعة مناسبات');
  const sale = await settle(c, pos, { variantId: variant, amount: num(b.total), note: `${b.code} — ${b.title || KIND_AR[b.kind]} — ${b.customer_label}`, customerId: b.customer_id, held: m2(num(b.paid) - num(b.refunded)), doc: { kind: 'event', id }, rest });
  const out = await row<any>(c, `UPDATE event_bookings SET status='done', sale_id=$3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, sale.id]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'events.closed', target: { type: 'event_booking', id, label: b.code }, after: { sale: sale.code, total: num(b.total) } });
  return { booking: out, sale };
}

/**
 * Cancelling: what goes back to the customer leaves the drawer; what the hall keeps becomes an invoice paid from
 * the deposit (it is revenue now). Either may be zero.
 */
export async function cancelBooking(c: PoolClient, ctx: EventsCtx, pos: PosCtx | null, id: string, input: { reason: string; refund: number; method: Method; shift_id?: string | null }): Promise<any> {
  const b = await lock(c, ctx, id);
  if (b.status === 'done' || b.status === 'cancelled') throw errors.state('Closed', 'الحجز مقفول');
  const heldNow = m2(num(b.paid) - num(b.refunded));
  const refund = m2(input.refund || 0);
  if (refund < 0 || refund > heldNow + 0.004) throw errors.validation('More than was paid', `اتدفع ${heldNow} بس`);
  if (refund > 0) {
    const shift = await payOut(c, ctx, { amount: refund, method: input.method, shift_id: input.shift_id, reason: `رد فلوس حجز ${b.code} — ${b.customer_label}` });
    await c.query(`INSERT INTO event_payments (tenant_id, booking_id, kind, amount, method, shift_id, by_label) VALUES ($1,$2,'refund',$3,$4,$5,$6)`, [ctx.tenantId, id, refund, input.method, shift, ctx.userLabel]);
  }
  const kept = m2(heldNow - refund);
  let sale: any = null;
  await c.query(`UPDATE event_bookings SET refunded = refunded + $3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id, refund]);
  if (kept > 0) {
    if (!pos) throw errors.validation('Pick a till', 'اختار الخزنة عشان يتعمل إيصال بالمبلغ المحتفظ بيه');
    const variant = await serviceVariant(c, ctx.tenantId, '__event_kept', 'عربون حجز ملغي');
    sale = await settle(c, pos, { variantId: variant, amount: kept, note: `عربون محتفظ بيه — ${b.code} — ${b.customer_label}`, customerId: b.customer_id, held: kept, doc: { kind: 'event', id } });
  }
  const out = await row<any>(c, `UPDATE event_bookings SET status='cancelled', cancelled_reason=$3, sale_id=$4, hold_until=NULL WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, input.reason, sale?.id ?? null]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'events.cancelled', target: { type: 'event_booking', id, label: b.code }, reason: input.reason, after: { refund, kept } });
  await tellCustomer(c, ctx, out, 'event_cancelled', { refund: refund > 0 ? money(refund) : '' });
  return { booking: out, sale, refund, kept };
}

/* ------------------------------------------------------------------ telling the customer */

export async function tellCustomer(c: PoolClient, ctx: EventsCtx | { tenantId: string; timezone: string }, b: any, event: string, extra: Record<string, string> = {}): Promise<boolean> {
  const store = await storeInfo(c, ctx.tenantId);
  if (!store?.whatsapp) return false;
  const sp = await row<any>(c, `SELECT name FROM event_spaces WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, b.space_id]);
  const left = m2(num(b.total) - num(b.paid) + num(b.refunded));
  const r = await queueMessage(c, ctx.tenantId, {
    event, customerId: b.customer_id, phone: b.customer_id ? null : b.phone, label: b.customer_label,
    vars: { customer: b.customer_label, title: b.title || KIND_AR[b.kind] || '', hall: sp?.name || '', when: whenText(b.starts_at, ctx.timezone), code: b.code,
      total: money(b.total), paid: money(num(b.paid) - num(b.refunded)), left: left > 0 ? money(left) : '', until: b.hold_until ? whenText(b.hold_until, ctx.timezone) : '', ...extra },
    docType: 'event_booking', docId: b.id, docCode: b.code, dedupeKey: `${event}:${b.id}:${extra.amount || extra.key || num(b.paid)}`,
  }, store).catch(() => ({ ok: false }));
  return !!(r as any).ok;
}

/* ------------------------------------------------------------------ views */

export async function bookingView(c: PoolClient, tenantId: string, id: string): Promise<any> {
  const b = await row<any>(c, `SELECT b.*, to_char(b.day, 'YYYY-MM-DD') AS day, s.name AS space, s.capacity, p.name AS package, u.name AS coordinator, sa.code AS sale_code
      FROM event_bookings b JOIN event_spaces s ON s.id=b.space_id AND s.tenant_id=b.tenant_id LEFT JOIN event_packages p ON p.id=b.package_id AND p.tenant_id=b.tenant_id
      LEFT JOIN users u ON u.id=b.coordinator_id AND u.tenant_id=b.tenant_id LEFT JOIN sales sa ON sa.id=b.sale_id AND sa.tenant_id=b.tenant_id WHERE b.tenant_id=$1 AND b.id=$2`, [tenantId, id]);
  if (!b) throw errors.notFound('Booking');
  const payments = (await rows<any>(c, `SELECT kind, amount, method, reference, at, by_label FROM event_payments WHERE tenant_id=$1 AND booking_id=$2 ORDER BY at`, [tenantId, id])).map((p) => ({ ...p, amount: num(p.amount) }));
  const tasks = await rows<any>(c, `SELECT id, title, to_char(due_on, 'YYYY-MM-DD') AS due_on, done_at, done_by FROM event_tasks WHERE tenant_id=$1 AND booking_id=$2 ORDER BY due_on NULLS LAST, sort`, [tenantId, id]);
  const total = num(b.total), paid = m2(num(b.paid) - num(b.refunded));
  return { booking: { ...b, total, paid, subtotal: num(b.subtotal), discount: num(b.discount), deposit_required: num(b.deposit_required), refunded: num(b.refunded), left: b.status === 'cancelled' ? 0 : m2(total - paid), kind_text: KIND_AR[b.kind] }, payments, tasks };
}

/** A month on the calendar: every live booking (and requests) by day and hall. */
export async function month(c: PoolClient, tenantId: string, m: string, branchId: string | null): Promise<any[]> {
  return rows<any>(c, `SELECT b.id, b.code, to_char(b.day, 'YYYY-MM-DD') AS day, b.session_key, b.starts_at, b.ends_at, b.space_id, b.status, b.customer_label, b.title, b.kind, b.guests, b.total, b.paid - b.refunded AS paid
      FROM event_bookings b WHERE b.tenant_id=$1 AND to_char(b.day, 'YYYY-MM')=$2 AND b.status IN ('request','hold','confirmed','done') AND ($3::uuid IS NULL OR b.branch_id=$3) ORDER BY b.starts_at`, [tenantId, m, branchId]);
}
