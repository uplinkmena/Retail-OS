import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { auditIn } from '../../platform/audit';
import { num } from '../inventory/service';
import { m2 } from '../pos/service';
import { PosCtx, completeSale, type PaymentIn } from '../pos/sales';
import { type SportCtx, nextBookingCode } from './members';

/**
 * Pitches and courts, booked by the hour.
 *
 * A facility opens and closes at set times (a closing time before the opening time runs past midnight),
 * charges a day price and a night price per hour, and never takes two bookings for the same minute — the
 * facility's row is locked while a booking is checked and written. A deposit is cash into the drawer the day
 * it is taken; the invoice after the game spends it.
 */

const toMin = (t: string) => { const [h, m] = String(t).slice(0, 5).split(':').map(Number); return h * 60 + (m || 0); };

/** Minutes past midnight on the store's clock, for an instant. */
function localMinutes(at: Date, tz: string): number {
  const g = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).formatToParts(at).map((p) => [p.type, p.value]));
  return Number(g.hour) * 60 + Number(g.minute);
}

/** The price of a stretch of time: each quarter hour at the day or night rate it falls in (night: from `night_from` to 6 am). */
export function priceFor(f: { price_day: any; price_night: any; night_from: string }, start: Date, minutes: number, tz: string): number {
  const nightFrom = toMin(f.night_from); const morning = 6 * 60;
  let total = 0;
  for (let t = 0; t < minutes; t += 15) {
    const m = localMinutes(new Date(start.getTime() + t * 60000), tz);
    const night = m >= nightFrom || m < morning;
    total += (num(night ? f.price_night : f.price_day) / 60) * Math.min(15, minutes - t);
  }
  return m2(total);
}

/** Is [start, start+minutes) inside the facility's opening hours on the store's clock? */
function withinHours(f: { opens_at: string; closes_at: string }, start: Date, minutes: number, tz: string): boolean {
  const open = toMin(f.opens_at); let close = toMin(f.closes_at); if (close === 0) close = 24 * 60;
  const s = localMinutes(start, tz); const e = s + minutes;
  if (close > open) return s >= open && e <= close;
  // runs past midnight: open from `open` to 24:00, then from 0:00 to `close`
  return (s >= open && e <= 24 * 60 + close) || (s < close && e <= close);
}

/** The slots of one day: free or taken, with their price, and past ones marked so. */
export async function daySlots(c: PoolClient, tenantId: string, facilityId: string, day: string, tz: string): Promise<{ facility: any; slots: any[] }> {
  const f = await row<any>(c, `SELECT * FROM facilities WHERE tenant_id=$1 AND id=$2 AND status='active'`, [tenantId, facilityId]);
  if (!f) throw errors.notFound('Facility');
  const open = toMin(f.opens_at); let close = toMin(f.closes_at); if (close === 0 || close <= open) close += 24 * 60;
  const base = await row<any>(c, `SELECT ($1::date::timestamp AT TIME ZONE $2) AS midnight`, [day, tz]);
  const midnight = new Date(base!.midnight);
  const from = new Date(midnight.getTime() + open * 60000); const to = new Date(midnight.getTime() + close * 60000);
  const taken = await rows<any>(c, `SELECT id, code, starts_at, ends_at, customer_label, status FROM facility_bookings
     WHERE tenant_id=$1 AND facility_id=$2 AND status <> 'cancelled' AND starts_at < $4 AND ends_at > $3`, [tenantId, facilityId, from, to]);
  const slots: any[] = [];
  for (let t = open; t + f.slot_minutes <= close; t += f.slot_minutes) {
    const s = new Date(midnight.getTime() + t * 60000); const e = new Date(s.getTime() + f.slot_minutes * 60000);
    const hit = taken.find((b) => new Date(b.starts_at) < e && new Date(b.ends_at) > s);
    slots.push({ starts_at: s.toISOString(), ends_at: e.toISOString(), price: priceFor(f, s, f.slot_minutes, tz), past: e.getTime() <= Date.now(),
      booking: hit ? { id: hit.id, code: hit.code, label: hit.customer_label, status: hit.status } : null });
  }
  return { facility: { ...f, price_day: num(f.price_day), price_night: num(f.price_night), deposit: num(f.deposit) }, slots };
}

export type BookIn = { facility_id: string; starts_at: string; minutes: number; customer_id?: string | null; customer_label?: string | null; phone?: string | null; note?: string | null; source?: 'staff' | 'online'; deposit?: { amount: number; shift_id?: string | null } | null };

/** Books a stretch of a facility. Refuses what overlaps, what is outside the hours, and what has already started. */
export async function book(c: PoolClient, ctx: SportCtx, input: BookIn): Promise<any> {
  const f = await row<any>(c, `SELECT * FROM facilities WHERE tenant_id=$1 AND id=$2 AND status='active' FOR UPDATE`, [ctx.tenantId, input.facility_id]);
  if (!f) throw errors.notFound('Facility');
  const start = new Date(input.starts_at);
  const minutes = Math.round(input.minutes);
  if (!(minutes >= 15 && minutes <= 12 * 60)) throw errors.validation('Book between a quarter hour and twelve hours', 'الحجز من ربع ساعة لـ 12 ساعة');
  if (input.source === 'online' && minutes % f.slot_minutes !== 0) throw errors.validation('Whole slots only', `الحجز بالـ ${f.slot_minutes} دقيقة`);
  if (start.getTime() < Date.now() - 5 * 60000) throw errors.validation('That time has passed', 'الميعاد ده فات');
  if (!withinHours(f, start, minutes, ctx.timezone)) throw errors.validation('Outside the opening hours', `«${f.name}» بيفتح من ${String(f.opens_at).slice(0, 5)} لـ ${String(f.closes_at).slice(0, 5)}`);
  const end = new Date(start.getTime() + minutes * 60000);
  const clash = await row<any>(c, `SELECT code, customer_label FROM facility_bookings WHERE tenant_id=$1 AND facility_id=$2 AND status <> 'cancelled' AND starts_at < $4 AND ends_at > $3 LIMIT 1`,
    [ctx.tenantId, f.id, start, end]);
  if (clash) throw errors.conflict('Taken', `الميعاد ده محجوز (${clash.code})`);
  let label = input.customer_label?.trim() || null; let phone = input.phone?.trim() || null;
  if (input.customer_id) {
    const cu = await row<any>(c, `SELECT name, phone, status FROM customers WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, input.customer_id]);
    if (!cu) throw errors.notFound('Customer');
    if (cu.status !== 'active') throw errors.state('This account is blocked', 'الحساب ده موقوف');
    label = label || cu.name; phone = phone || cu.phone;
  }
  if (!label) throw errors.validation('Who is it for?', 'اكتب اسم اللي حاجز');
  const code = await nextBookingCode(c, ctx.tenantId);
  const price = priceFor(f, start, minutes, ctx.timezone);
  const b = await row<any>(c, `INSERT INTO facility_bookings (tenant_id, code, facility_id, branch_id, customer_id, customer_label, phone, starts_at, ends_at, price, source, note, created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
    [ctx.tenantId, code, f.id, f.branch_id, input.customer_id ?? null, label, phone, start, end, price, input.source || 'staff', input.note ?? null, ctx.userId]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'facility.booked', branchId: f.branch_id, target: { type: 'facility_booking', id: b!.id, label: code }, after: { facility: f.name, starts_at: start, minutes, price } });
  if (input.deposit?.amount) return takeDeposit(c, ctx, b!.id, input.deposit);
  return b;
}

/** A deposit on a booking: cash into the drawer against it, never more than the booking is worth. */
export async function takeDeposit(c: PoolClient, ctx: SportCtx, bookingId: string, input: { amount: number; shift_id?: string | null }): Promise<any> {
  const b = await row<any>(c, `SELECT * FROM facility_bookings WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, bookingId]);
  if (!b) throw errors.notFound('Booking');
  if (['done', 'cancelled', 'no_show'].includes(b.status) || b.sale_id) throw errors.state('This booking is closed', 'الحجز ده اتقفل');
  const amount = m2(input.amount);
  if (amount <= 0) throw errors.validation('Amount must be positive', 'المبلغ لازم يكون أكبر من صفر');
  if (m2(num(b.deposit_paid) + amount) > num(b.price) + 0.004) throw errors.validation('More than the booking is worth', `الحجز كله ${num(b.price)}`);
  if (input.shift_id) {
    const sh = await row<any>(c, `SELECT id, status FROM shifts WHERE tenant_id=$1 AND id=$2 AND user_id=$3`, [ctx.tenantId, input.shift_id, ctx.userId]);
    if (!sh || sh.status !== 'open') throw errors.state('No open drawer', 'مفيش وردية مفتوحة باسمك');
    await c.query(`INSERT INTO cash_movements(tenant_id, shift_id, kind, amount, reason, actor_id, actor_label) VALUES ($1,$2,'in',$3,$4,$5,$6)`,
      [ctx.tenantId, input.shift_id, amount, `عربون حجز ${b.code} — ${b.customer_label}`, ctx.userId, ctx.userLabel]);
  }
  const out = await row<any>(c, `UPDATE facility_bookings SET deposit_paid = deposit_paid + $3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, bookingId, amount]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'facility.deposit', target: { type: 'facility_booking', id: bookingId, label: b.code }, after: { amount, in_drawer: !!input.shift_id } });
  return out;
}

export async function setBookingStatus(c: PoolClient, ctx: SportCtx, bookingId: string, status: 'arrived' | 'no_show' | 'cancelled', reason?: string | null): Promise<any> {
  const b = await row<any>(c, `SELECT * FROM facility_bookings WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, bookingId]);
  if (!b) throw errors.notFound('Booking');
  if (b.status === 'done' || b.status === 'cancelled') throw errors.state('This booking is closed', 'الحجز ده اتقفل');
  const out = await row<any>(c, `UPDATE facility_bookings SET status=$3, cancelled_reason=CASE WHEN $3='cancelled' THEN $4 ELSE cancelled_reason END WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, bookingId, status, reason ?? null]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: `facility.${status}`, target: { type: 'facility_booking', id: bookingId, label: b.code }, reason: reason ?? undefined });
  return out;
}

/** The facility's service item the invoice carries, made once and hidden from the shop's catalogue. */
async function facilityVariant(c: PoolClient, tenantId: string, f: any): Promise<string> {
  const sku = `__fac_${String(f.id).replace(/-/g, '').slice(0, 16)}`;
  const hit = await row<any>(c, `SELECT v.id FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id WHERE v.tenant_id=$1 AND p.sku=$2 AND v.is_default`, [tenantId, sku]);
  if (hit) return hit.id;
  const unit = await row<any>(c, `SELECT id FROM units WHERE tenant_id=$1 ORDER BY (code='hour') DESC, (code='service') DESC, sort LIMIT 1`, [tenantId]);
  const p = await row<any>(c, `INSERT INTO products(tenant_id, kind, name, sku, base_unit_id, track_inventory, status) VALUES ($1,'service',$2,$3,$4,false,'active') RETURNING id`, [tenantId, `حجز ${f.name}`, sku, unit!.id]);
  const v = await row<any>(c, `INSERT INTO product_variants(tenant_id, product_id, price, cost, is_default) VALUES ($1,$2,0,0,true) RETURNING id`, [tenantId, p!.id]);
  return v!.id;
}

/** After the game: one invoice at the till for the booking's price, the deposit spent on it, the rest paid now. */
export async function settle(c: PoolClient, ctx: SportCtx, pos: PosCtx, bookingId: string, input: { payments: PaymentIn[] }): Promise<any> {
  const b = await row<any>(c, `SELECT * FROM facility_bookings WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, bookingId]);
  if (!b) throw errors.notFound('Booking');
  if (b.sale_id) throw errors.state('Already settled', 'الحجز ده اتحاسب خلاص');
  if (b.status === 'cancelled') throw errors.state('Cancelled', 'الحجز ده اتلغى');
  if (pos.branchId !== b.branch_id) throw errors.validation('Settle at a till in the same branch', 'اتحاسب من كاشير في نفس الفرع');
  const f = await row<any>(c, `SELECT * FROM facilities WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, b.facility_id]);
  const variantId = await facilityVariant(c, ctx.tenantId, f);
  const deposit = num(b.deposit_paid);
  const payments = deposit > 0 && !input.payments.some((p) => p.method === 'deposit') ? [{ method: 'deposit' as const, amount: deposit, reference: `عربون ${b.code}` }, ...input.payments] : input.payments;
  const till: PosCtx = { ...pos, pos: { ...pos.pos, price_override: true }, can: (p: string) => (p === 'pos.price_override' ? true : pos.can(p)) };
  const minutes = Math.round((new Date(b.ends_at).getTime() - new Date(b.starts_at).getTime()) / 60000);
  const sale = await completeSale(c, till, { lines: [{ variant_id: variantId, qty: 1, unit_price: num(b.price), note: `${b.code} · ${minutes} دقيقة` }], customer_id: b.customer_id, payments, booking_id: b.id, note: b.code } as any);
  const out = await row<any>(c, `UPDATE facility_bookings SET status='done', sale_id=$3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, bookingId, sale.id]);
  return { booking: out, sale };
}
