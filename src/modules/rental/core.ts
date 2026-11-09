import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor, auditIn } from '../../platform/audit';
import { num } from '../inventory/service';
import { m2 } from '../pos/service';
import { PosCtx, type PaymentIn } from '../pos/sales';
import { nextCounter } from '../catalog/service';
import { queueMessage, storeInfo, money, notify } from '../messaging/service';
import { holdIn, payOut, serviceVariant, settle, type Method } from '../booking/money';

/**
 * Rental. Every piece is its own thing: «the black evening dress, size 38, code R-000123». A rental books pieces
 * for days — and the cleaning days after them — and the database refuses to book one piece twice for overlapping
 * days. Money: a booking deposit is held; at handover the fee is invoiced (spending the deposit) and the security
 * is taken; at return late days and damage are invoiced from the security and the rest goes back.
 */

export type RentalCtx = { tenantId: string; actor: Actor; userId: string | null; userLabel: string; timezone: string; settings: RentalSettings };
export type RentalSettings = { deposit_pct: number; reminders: boolean; terms: string };
export const RENTAL_DEFAULTS: RentalSettings = {
  deposit_pct: 30, reminders: true,
  terms: 'القطعة بترجع في ميعادها، وكل يوم تأخير بيتحسب.\nأي تلف أو بقعة مابتطلعش بتتخصم من التأمين.\nالعربون مايترجعش لو الإلغاء قبل الميعاد بأقل من 3 أيام.',
};
export function rentalSettings(settings: any): RentalSettings {
  const e = settings?.rental || {};
  const out: any = { ...RENTAL_DEFAULTS };
  for (const k of Object.keys(RENTAL_DEFAULTS) as (keyof RentalSettings)[]) if (e[k] !== undefined && e[k] !== null) out[k] = e[k];
  return out;
}

export function localDay(tz: string, plus = 0, from: Date = new Date()): string {
  const [y, m, d] = from.toLocaleDateString('en-CA', { timeZone: tz }).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + plus)).toISOString().slice(0, 10);
}
export const addDays = (d: string, n: number) => { const [y, m, dd] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10); };
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
const clash = (e: any) => (e?.code === '23P01' ? errors.conflict('A piece is taken on those days', 'قطعة من دول محجوزة في الأيام دي — اختار قطعة تانية أو أيام تانية') : e);

/* ------------------------------------------------------------------ what is free */

/** Pieces of an item (or all items) and whether each is free from a day to a day, its cleaning days included. */
export async function availability(c: PoolClient, tenantId: string, input: { from: string; to: string; item_id?: string | null; exclude_order?: string | null }): Promise<any[]> {
  return rows<any>(c, `
    SELECT u.id, u.code, u.size, u.color, u.status, u.condition, i.id AS item_id, i.name AS item, i.category, i.price, i.pricing, i.security, i.buffer_days, i.photo_media_id,
      (u.status = 'available' AND NOT EXISTS (
         SELECT 1 FROM rental_order_units r WHERE r.tenant_id=u.tenant_id AND r.unit_id=u.id AND r.active AND r.order_id IS DISTINCT FROM $5
           AND daterange(r.starts_on, r.blocked_until, '[]') && daterange($2::date, ($3::date + i.buffer_days), '[]'))) AS free,
      (SELECT to_char(min(r.starts_on), 'YYYY-MM-DD') FROM rental_order_units r WHERE r.tenant_id=u.tenant_id AND r.unit_id=u.id AND r.active AND r.starts_on > $3::date) AS next_out
      FROM rental_units u JOIN rental_items i ON i.id=u.item_id AND i.tenant_id=u.tenant_id
     WHERE u.tenant_id=$1 AND i.status='active' AND u.status <> 'retired' AND ($4::uuid IS NULL OR u.item_id=$4)
     ORDER BY i.sort, i.name, u.size NULLS LAST, u.code`, [tenantId, input.from, input.to, input.item_id ?? null, input.exclude_order ?? null]);
}

/* ------------------------------------------------------------------ the price */

export type RentalIn = {
  unit_ids: string[]; starts_on: string; ends_on: string; fitting_on?: string | null; discount?: number;
  customer_id?: string | null; customer_label: string; phone?: string | null; notes?: string | null; status?: 'request' | 'reserved'; source?: 'staff' | 'online'; branch_id: string;
};

export async function quote(c: PoolClient, ctx: RentalCtx, b: { unit_ids: string[]; starts_on: string; ends_on: string; discount?: number }): Promise<any> {
  if (b.ends_on < b.starts_on) throw errors.validation('Back before out', 'يوم الرجوع قبل يوم الاستلام');
  const ids = [...new Set(b.unit_ids)];
  if (!ids.length) throw errors.validation('Pick a piece', 'اختار قطعة واحدة على الأقل');
  const units = await rows<any>(c, `SELECT u.id, u.code, u.size, u.color, u.status, i.id AS item_id, i.name, i.pricing, i.price, i.security, i.late_fee, i.rental_days, i.buffer_days
      FROM rental_units u JOIN rental_items i ON i.id=u.item_id AND i.tenant_id=u.tenant_id WHERE u.tenant_id=$1 AND u.id = ANY($2::uuid[])`, [ctx.tenantId, ids]);
  if (units.length !== ids.length) throw errors.notFound('Piece');
  if (units.some((u) => u.pricing === 'per_night') && b.ends_on <= b.starts_on) throw errors.validation('Leave after you arrive', 'يوم الخروج لازم يكون بعد يوم الدخول');
  const days = Math.max(1, daysBetween(b.starts_on, b.ends_on));
  const lines = units.map((u) => {
    const amount = u.pricing === 'per_day' || u.pricing === 'per_night' ? m2(num(u.price) * days) : num(u.price);
    return { unit_id: u.id, item_id: u.item_id, name: u.name, code: u.code, size: u.size, color: u.color, pricing: u.pricing, price: num(u.price), days, amount, security: num(u.security), late_fee: num(u.late_fee), buffer_days: u.buffer_days };
  });
  const subtotal = m2(lines.reduce((n, l) => n + l.amount, 0));
  const discount = m2(Math.min(subtotal, Math.max(0, b.discount || 0)));
  const total = m2(subtotal - discount);
  return { lines, days, subtotal, discount, total, deposit: m2(Math.ceil((total * ctx.settings.deposit_pct) / 100)), security: m2(lines.reduce((n, l) => n + l.security, 0)) };
}

/**
 * The last day a booking holds its piece: the day it is due back plus its cleaning days — except a stay counted in nights,
 * which holds its room until the night before the guest leaves, so the next guest can arrive the day this one leaves.
 */
const nightsEnd = (ends: string, l: { pricing?: string; buffer_days?: number }) => addDays(ends, (l.buffer_days || 0) - (l.pricing === 'per_night' ? 1 : 0));

async function bookUnits(c: PoolClient, ctx: RentalCtx, orderId: string, lines: any[], starts: string, ends: string): Promise<void> {
  try {
    await c.query('SAVEPOINT rnt_units');
    for (const l of lines) {
      const u = await row<any>(c, `SELECT status FROM rental_units WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, l.unit_id]);
      if (u?.status !== 'available') throw errors.state('Not available', `القطعة ${l.code} مش متاحة (صيانة أو متشالة)`);
      await c.query(`INSERT INTO rental_order_units (tenant_id, order_id, unit_id, item_id, starts_on, blocked_until) VALUES ($1,$2,$3,$4,$5,$6)`,
        [ctx.tenantId, orderId, l.unit_id, l.item_id, starts, nightsEnd(ends, l)]);
    }
    await c.query('RELEASE SAVEPOINT rnt_units');
  } catch (e) { await c.query('ROLLBACK TO SAVEPOINT rnt_units').catch(() => undefined); throw clash(e); }
}

export async function createRental(c: PoolClient, ctx: RentalCtx, b: RentalIn): Promise<any> {
  const q = await quote(c, ctx, b);
  const status = b.status || 'reserved';
  const code = `RNT-${String(await nextCounter(c, ctx.tenantId, 'rental_order')).padStart(5, '0')}`;
  const o = await row<any>(c, `INSERT INTO rental_orders (tenant_id, code, branch_id, customer_id, customer_label, phone, starts_on, ends_on, fitting_on, lines, subtotal, discount, total, security_required, status, source, notes, created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING *`,
    [ctx.tenantId, code, b.branch_id, b.customer_id ?? null, b.customer_label, b.phone ?? null, b.starts_on, b.ends_on, b.fitting_on ?? null, JSON.stringify(q.lines), q.subtotal, q.discount, q.total, q.security, status, b.source || 'staff', b.notes ?? null, ctx.userId]);
  if (status === 'reserved') await bookUnits(c, ctx, o!.id, q.lines, b.starts_on, b.ends_on);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'rental.booked', target: { type: 'rental_order', id: o!.id, label: code }, after: { from: b.starts_on, to: b.ends_on, pieces: q.lines.map((l: any) => l.code), total: q.total, status } });
  if (status === 'reserved') await tell(c, ctx, o, 'rental_reserved');
  return o;
}

async function lock(c: PoolClient, ctx: RentalCtx, id: string): Promise<any> {
  const o = await row<any>(c, `SELECT *, to_char(starts_on, 'YYYY-MM-DD') AS s_on, to_char(ends_on, 'YYYY-MM-DD') AS e_on FROM rental_orders WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, id]);
  if (!o) throw errors.notFound('Rental');
  return o;
}

/** A request from the app becomes a booking: the shop picks the actual pieces, and only free ones can be picked. */
export async function reserveRequest(c: PoolClient, ctx: RentalCtx, id: string, unitIds: string[]): Promise<any> {
  const o = await lock(c, ctx, id);
  if (o.status !== 'request') throw errors.state('Not a request', 'الطلب ده مش مستني');
  const q = await quote(c, ctx, { unit_ids: unitIds, starts_on: o.s_on, ends_on: o.e_on, discount: num(o.discount) });
  await bookUnits(c, ctx, id, q.lines, o.s_on, o.e_on);
  const out = await row<any>(c, `UPDATE rental_orders SET status='reserved', lines=$3, subtotal=$4, total=$5, security_required=$6 WHERE tenant_id=$1 AND id=$2 RETURNING *`,
    [ctx.tenantId, id, JSON.stringify(q.lines), q.subtotal, q.total, q.security]);
  await tell(c, ctx, out, 'rental_reserved');
  return out;
}

/** The booking deposit (عربون): held, not sold. */
export async function takeDeposit(c: PoolClient, ctx: RentalCtx, id: string, input: { amount: number; method: Method; reference?: string | null }): Promise<any> {
  const o = await lock(c, ctx, id);
  if (o.status !== 'reserved' && o.status !== 'request') throw errors.state('Not open', 'الحجز مش مفتوح');
  const amount = m2(input.amount); const left = m2(num(o.total) - num(o.paid));
  if (amount <= 0 || amount > left + 0.004) throw errors.validation('Out of range', `الباقي ${left}`);
  const shift = await holdIn(c, ctx, { amount, method: input.method, reason: `عربون تأجير ${o.code} — ${o.customer_label}` });
  await c.query(`INSERT INTO rental_payments (tenant_id, order_id, kind, amount, method, reference, shift_id, by_label) VALUES ($1,$2,'deposit',$3,$4,$5,$6,$7)`, [ctx.tenantId, id, amount, input.method, input.reference ?? null, shift, ctx.userLabel]);
  const out = await row<any>(c, `UPDATE rental_orders SET paid = paid + $3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, amount]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'rental.deposit', target: { type: 'rental_order', id, label: o.code }, after: { amount, method: input.method } });
  return out;
}

/** A night stay goes in and out from the units board (stays), where every guest's ID is written down and the unit is left to be cleaned. */
export async function notAStay(c: PoolClient, tenantId: string, orderId: string) {
  const s = await row<{ n: number }>(c, `SELECT count(*)::int AS n FROM rental_order_units r JOIN rental_units u ON u.id=r.unit_id AND u.tenant_id=r.tenant_id
      JOIN rental_items i ON i.id=u.item_id AND i.tenant_id=u.tenant_id WHERE r.tenant_id=$1 AND r.order_id=$2 AND i.pricing='per_night'`, [tenantId, orderId]);
  if (s && s.n > 0) throw errors.state('A stay checks in and out from the units board', 'دخول وخروج النزلاء من شاشة «الوحدات النهارده»، عشان بطايق النزلاء تتكتب في السجل والوحدة تتعلّم للتنضيف');
}

/**
 * Handover: the fee is invoiced now (the deposit pays part of it), and the security is taken — usually cash, so it
 * can go back the same way. A piece goes out only on or after its first day.
 */
export async function handOver(c: PoolClient, ctx: RentalCtx, pos: PosCtx, id: string, input: { rest: PaymentIn[]; security: number; security_method: Method }): Promise<any> {
  const o = await lock(c, ctx, id);
  if (o.status !== 'reserved') throw errors.state('Not reserved', 'الحجز لازم يكون محجوز عشان يتسلّم');
  if (localDay(ctx.timezone) < o.s_on) throw errors.state('Too early', `ميعاد الاستلام ${o.s_on}`);
  const variant = await serviceVariant(c, ctx.tenantId, '__rental_fee', 'إيجار');
  const sale = await settle(c, pos, { variantId: variant, amount: num(o.total), note: `${o.code} — ${o.customer_label}`, customerId: o.customer_id, held: num(o.paid), doc: { kind: 'rental', id }, rest: input.rest });
  const security = m2(input.security);
  let shift: string | null = null;
  if (security > 0) {
    shift = await holdIn(c, ctx, { amount: security, method: input.security_method, reason: `تأمين تأجير ${o.code} — ${o.customer_label}` });
    await c.query(`INSERT INTO rental_payments (tenant_id, order_id, kind, amount, method, shift_id, by_label) VALUES ($1,$2,'security',$3,$4,$5,$6)`, [ctx.tenantId, id, security, input.security_method, shift, ctx.userLabel]);
  }
  const out = await row<any>(c, `UPDATE rental_orders SET status='out', sale_id=$3, security_held=$4, handed_at=now(), handed_by=$5 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, sale.id, security, ctx.userLabel]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'rental.handed_over', target: { type: 'rental_order', id, label: o.code }, after: { sale: sale.code, security } });
  return { order: out, sale };
}

/**
 * Return: late days and damage are charged from the security by one invoice (any excess is paid now), the rest of
 * the security goes back the way it came, and the pieces are free again after their cleaning days.
 */
export async function takeBack(c: PoolClient, ctx: RentalCtx, pos: PosCtx | null, id: string, input: { damage: number; damage_note?: string | null; waive_late?: boolean; rest?: PaymentIn[]; back_method?: Method; conditions?: Record<string, string> }): Promise<any> {
  const o = await lock(c, ctx, id);
  if (o.status !== 'out') throw errors.state('Not out', 'الحجز مش متسلّم');
  const today = localDay(ctx.timezone);
  const lateDays = Math.max(0, daysBetween(o.e_on, today));
  const late = input.waive_late ? 0 : m2((o.lines || []).reduce((n: number, l: any) => n + num(l.late_fee) * lateDays, 0));
  const damage = m2(Math.max(0, input.damage || 0));
  const charges = m2(late + damage);
  const available = m2(num(o.security_held));
  const kept = m2(Math.min(charges, available));
  let sale: any = null;
  if (charges > 0) {
    if (!pos) throw errors.validation('Pick a till', 'اختار الخزنة عشان يتعمل إيصال الغرامة');
    const variant = await serviceVariant(c, ctx.tenantId, '__rental_charges', 'غرامة تأجير');
    sale = await settle(c, pos, { variantId: variant, amount: charges, note: `${o.code} — ${[late ? `تأخير ${lateDays} يوم` : '', damage ? `تلف: ${input.damage_note || ''}` : ''].filter(Boolean).join(' · ')}`,
      customerId: o.customer_id, held: kept, doc: { kind: 'rental_security', id }, rest: input.rest || [] });
  }
  const back = m2(available - kept);
  if (back > 0) {
    const method = input.back_method || (await row<any>(c, `SELECT method FROM rental_payments WHERE tenant_id=$1 AND order_id=$2 AND kind='security' ORDER BY at DESC LIMIT 1`, [ctx.tenantId, id]))?.method || 'cash';
    const shift = await payOut(c, ctx, { amount: back, method, reason: `رجوع تأمين ${o.code} — ${o.customer_label}` });
    await c.query(`INSERT INTO rental_payments (tenant_id, order_id, kind, amount, method, shift_id, by_label) VALUES ($1,$2,'security_back',$3,$4,$5,$6)`, [ctx.tenantId, id, back, method, shift, ctx.userLabel]);
  }
  // the pieces are free after their cleaning days from today — earlier than planned when back early
  for (const l of o.lines || []) {
    try {
      await c.query('SAVEPOINT rnt_back');
      await c.query(`UPDATE rental_order_units SET blocked_until=greatest(starts_on, $4::date) WHERE tenant_id=$1 AND order_id=$2 AND unit_id=$3`, [ctx.tenantId, id, l.unit_id, nightsEnd(today, l)]);
      await c.query('RELEASE SAVEPOINT rnt_back');
    } catch { await c.query('ROLLBACK TO SAVEPOINT rnt_back').catch(() => undefined); }
    const cond = input.conditions?.[l.unit_id];
    if (cond) await c.query(`UPDATE rental_units SET condition=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, l.unit_id, cond.slice(0, 300)]);
  }
  const out = await row<any>(c, `UPDATE rental_orders SET status='returned', late_days=$3, damage=$4, damage_note=$5, security_kept=$6, security_returned=$7, charges_sale_id=$8, returned_at=now(), returned_by=$9
      WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, lateDays, damage, input.damage_note ?? null, kept, back, sale?.id ?? null, ctx.userLabel]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'rental.returned', target: { type: 'rental_order', id, label: o.code }, after: { late_days: lateDays, late, damage, kept, back } });
  await tell(c, ctx, out, 'rental_returned', { back: back > 0 ? money(back) : '', kept: kept > 0 ? money(kept) : '' });
  return { order: out, sale, late_days: lateDays, late, damage, kept, back };
}

/** Cancel before handover: pieces freed, money back from the drawer, what the shop keeps invoiced from the deposit. */
export async function cancelRental(c: PoolClient, ctx: RentalCtx, pos: PosCtx | null, id: string, input: { reason: string; refund: number; method: Method }): Promise<any> {
  const o = await lock(c, ctx, id);
  if (o.status !== 'reserved' && o.status !== 'request') throw errors.state('Cannot cancel now', 'الحجز ده مايتلغيش دلوقتي');
  const paid = num(o.paid); const refund = m2(input.refund || 0);
  if (refund < 0 || refund > paid + 0.004) throw errors.validation('More than was paid', `اتدفع ${paid} بس`);
  if (refund > 0) {
    const shift = await payOut(c, ctx, { amount: refund, method: input.method, reason: `رد عربون ${o.code} — ${o.customer_label}` });
    await c.query(`INSERT INTO rental_payments (tenant_id, order_id, kind, amount, method, shift_id, by_label) VALUES ($1,$2,'refund',$3,$4,$5,$6)`, [ctx.tenantId, id, refund, input.method, shift, ctx.userLabel]);
    await c.query(`UPDATE rental_orders SET paid = paid - $3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id, refund]);
  }
  const kept = m2(paid - refund); let sale: any = null;
  if (kept > 0) {
    if (!pos) throw errors.validation('Pick a till', 'اختار الخزنة عشان يتعمل إيصال بالمبلغ المحتفظ بيه');
    const variant = await serviceVariant(c, ctx.tenantId, '__rental_kept', 'عربون تأجير ملغي');
    sale = await settle(c, pos, { variantId: variant, amount: kept, note: `عربون محتفظ بيه — ${o.code}`, customerId: o.customer_id, held: kept, doc: { kind: 'rental', id } });
  }
  await c.query(`UPDATE rental_order_units SET active=false WHERE tenant_id=$1 AND order_id=$2`, [ctx.tenantId, id]);
  const out = await row<any>(c, `UPDATE rental_orders SET status='cancelled', cancelled_reason=$3, sale_id=$4 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, input.reason, sale?.id ?? null]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'rental.cancelled', target: { type: 'rental_order', id, label: o.code }, reason: input.reason, after: { refund, kept } });
  return { order: out, sale, refund, kept };
}

/* ------------------------------------------------------------------ telling the customer */

export async function tell(c: PoolClient, ctx: { tenantId: string; timezone: string }, o: any, event: string, extra: Record<string, string> = {}): Promise<boolean> {
  const store = await storeInfo(c, ctx.tenantId);
  if (!store?.whatsapp) return false;
  const ymd = (d: any) => (d instanceof Date ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : String(d).slice(0, 10));
  const dayText = (d: any) => new Date(`${ymd(d)}T12:00:00Z`).toLocaleDateString('ar-EG', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  const r = await queueMessage(c, ctx.tenantId, {
    event, customerId: o.customer_id, phone: o.customer_id ? null : o.phone, label: o.customer_label,
    vars: { customer: o.customer_label, code: o.code, items: (o.lines || []).map((l: any) => `${l.name}${l.size ? ` (${l.size})` : ''}`).join('، '), from: dayText(o.s_on || o.starts_on), to: dayText(o.e_on || o.ends_on),
      fitting: o.fitting_on ? dayText(o.fitting_on) : '', total: money(o.total), ...extra },
    docType: 'rental_order', docId: o.id, docCode: o.code, dedupeKey: `${event}:${o.id}`,
  }, store).catch(() => ({ ok: false }));
  return !!(r as any).ok;
}
export { notify };

export async function orderView(c: PoolClient, tenantId: string, id: string): Promise<any> {
  const o = await row<any>(c, `SELECT o.*, to_char(o.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(o.ends_on, 'YYYY-MM-DD') AS ends_on, to_char(o.fitting_on, 'YYYY-MM-DD') AS fitting_on,
      s1.code AS sale_code, s2.code AS charges_code FROM rental_orders o LEFT JOIN sales s1 ON s1.id=o.sale_id AND s1.tenant_id=o.tenant_id LEFT JOIN sales s2 ON s2.id=o.charges_sale_id AND s2.tenant_id=o.tenant_id
     WHERE o.tenant_id=$1 AND o.id=$2`, [tenantId, id]);
  if (!o) throw errors.notFound('Rental');
  const payments = (await rows<any>(c, `SELECT kind, amount, method, at, by_label FROM rental_payments WHERE tenant_id=$1 AND order_id=$2 ORDER BY at`, [tenantId, id])).map((p) => ({ ...p, amount: num(p.amount) }));
  const n = (k: string) => num(o[k]);
  return { order: { ...o, subtotal: n('subtotal'), discount: n('discount'), total: n('total'), paid: n('paid'), security_required: n('security_required'), security_held: n('security_held'),
    security_kept: n('security_kept'), security_returned: n('security_returned'), damage: n('damage'), left: m2(n('total') - n('paid')) }, payments };
}
