import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor, auditIn } from '../../platform/audit';
import { InvSettings, num } from '../inventory/service';
import { PaymentIn, PosCtx, completeSale } from '../pos/sales';
import { m2 } from '../pos/service';
import { MembershipCtx, coverWith, membershipsFor, useMembership } from './memberships';
import {
  APPOINTMENT_STATUS_AR, MIN, ServiceSettings, appointmentView, assertFree, nextAppointmentCode,
  serviceList, staffForService,
} from './service';
import { onAppointmentBooked, onAppointmentMoved } from './hooks';

/**
 * The life of a booking: written, kept, honoured.
 *
 * Two things make it safe. The slot is checked again inside the booking transaction behind an advisory lock
 * on that person's diary, so two tills racing on the last hour cannot both win. And the moment a booking is
 * honoured it becomes an invoice through the till's own engine — the same one the counter uses — so a chair
 * that was sold lands in the day's takings in exactly one place.
 */

export type AppointmentCtx = {
  tenantId: string; actor: Actor; userId: string | null; userLabel: string;
  who: { type: 'user' | 'customer' | 'system'; id: string | null; label: string };
  settings: any; timezone: string; services: ServiceSettings; modules: Set<string>; inv: InvSettings;
  can: (perm: string) => boolean;
};
const memCtx = (ctx: AppointmentCtx): MembershipCtx => ({ tenantId: ctx.tenantId, actor: ctx.actor, userId: ctx.userId, userLabel: ctx.userLabel });

export const APPOINTMENT_STATUSES = ['booked', 'confirmed', 'arrived', 'in_progress', 'done', 'no_show', 'cancelled'] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];
const NEXT: Record<AppointmentStatus, AppointmentStatus[]> = {
  booked: ['confirmed', 'arrived', 'in_progress', 'no_show', 'cancelled'],
  confirmed: ['arrived', 'in_progress', 'no_show', 'cancelled'],
  arrived: ['in_progress', 'done', 'no_show', 'cancelled'],
  in_progress: ['done', 'cancelled'],
  done: [], no_show: ['cancelled'], cancelled: [],
};
export const canMove = (from: AppointmentStatus, to: AppointmentStatus) => NEXT[from]?.includes(to) ?? false;
export const isLive = (s: string) => ['booked', 'confirmed', 'arrived', 'in_progress'].includes(s);

async function event(c: PoolClient, ctx: AppointmentCtx, id: string, status: string, note?: string | null, data?: any) {
  await c.query(`INSERT INTO appointment_events(tenant_id, appointment_id, status, actor_type, actor_id, actor_label, note, data) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [ctx.tenantId, id, status, ctx.who.type, ctx.who.id, ctx.who.label, note ?? null, JSON.stringify(data || {})]);
}
async function load(c: PoolClient, tenantId: string, id: string, lock = false): Promise<any> {
  const a = await row<any>(c, `SELECT * FROM appointments WHERE tenant_id=$1 AND id=$2 ${lock ? 'FOR UPDATE' : ''}`, [tenantId, id]);
  if (!a) throw errors.notFound('Appointment');
  return a;
}

export type BookIn = {
  branch_id: string;
  starts_at: string;
  product_ids: string[];                 // one appointment, one chair, several services
  staff_id?: string | null;
  customer_id?: string | null;
  customer_label?: string | null;
  phone?: string | null;
  note?: string | null;
  source?: 'staff' | 'online' | 'queue' | 'phone';
};

/** Books an hour: the services decide how long it is, and the diary decides whether it is free. */
export async function bookAppointment(c: PoolClient, ctx: AppointmentCtx, input: BookIn): Promise<any> {
  const branch = await row<any>(c, `SELECT id, name, status FROM branches WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, input.branch_id]);
  if (!branch || branch.status !== 'active') throw errors.notFound('Branch');
  if (!input.product_ids?.length) throw errors.validation('Pick a service', 'اختار الخدمة');

  const all = await serviceList(c, ctx.tenantId, input.product_ids);
  const picked = input.product_ids.map((id) => all.find((s) => s.product_id === id));
  if (picked.some((s) => !s)) throw errors.notFound('Service');
  const services = picked as NonNullable<(typeof picked)[number]>[];

  // the person doing it may be quicker or slower at it than the shelf price says
  let minutes = 0;
  if (input.staff_id) {
    const own = await rows<any>(c, `SELECT product_id, duration_minutes FROM service_staff WHERE tenant_id=$1 AND user_id=$2 AND product_id = ANY($3::uuid[])`,
      [ctx.tenantId, input.staff_id, input.product_ids]);
    minutes = services.reduce((n, s) => n + (own.find((o) => o.product_id === s.product_id)?.duration_minutes || s.duration_minutes), 0);
  } else {
    minutes = services.reduce((n, s) => n + s.duration_minutes, 0);
  }
  if (minutes <= 0 || minutes > 1440) throw errors.validation('That is not a length of time', 'مدة الخدمة مش منطقية');

  const startsAt = new Date(input.starts_at);
  if (Number.isNaN(startsAt.getTime())) throw errors.validation('That is not a time', 'الوقت مش صالح');
  const endsAt = new Date(startsAt.getTime() + minutes * MIN);
  const earliest = Date.now() + (ctx.who.type === 'customer' ? ctx.services.lead_minutes * MIN : 0);
  if (startsAt.getTime() < earliest) throw errors.validation('That time has passed', 'الوقت ده عدّى — اختار وقت تاني');
  if (ctx.who.type === 'customer' && startsAt.getTime() > Date.now() + ctx.services.horizon_days * 86400_000) {
    throw errors.validation('Too far ahead', `الحجز متاح لحد ${ctx.services.horizon_days} يوم`);
  }

  // whoever is asked for must be allowed to do it, and must actually be free
  let staffId = input.staff_id ?? null;
  const able = await staffForService(c, ctx.tenantId, services[0].product_id, branch.id);
  if (staffId && !able.some((s) => s.id === staffId)) throw errors.validation('That person does not do this service', 'الشخص ده مش بيعمل الخدمة دي');
  await assertFree(c, ctx.tenantId, { branchId: branch.id, staffId, startsAt, endsAt, settings: ctx.services });

  let label = input.customer_label ?? null;
  let phone = input.phone ?? null;
  if (input.customer_id) {
    const cust = await row<any>(c, `SELECT name, phone, status FROM customers WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, input.customer_id]);
    if (!cust) throw errors.notFound('Customer');
    if (cust.status !== 'active') throw errors.state('This account is blocked', 'الحساب ده موقوف');
    label = label || cust.name; phone = phone || cust.phone;
  }
  if (!label) throw errors.validation('Who is this booking for?', 'اكتب اسم العميل');

  const total = m2(services.reduce((n, s) => n + s.price, 0));
  const deposit = m2((total * ctx.services.deposit_pct) / 100);
  const code = await nextAppointmentCode(c, ctx.tenantId);
  const a = await row<any>(c, `
    INSERT INTO appointments(tenant_id, code, branch_id, customer_id, customer_label, phone, staff_id, starts_at, ends_at,
                             duration_minutes, source, lines_count, total, deposit_required, note, created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
    [ctx.tenantId, code, branch.id, input.customer_id ?? null, label, phone, staffId, startsAt, endsAt,
     minutes, input.source || 'staff', services.length, total, deposit, input.note ?? null, ctx.userId]);

  let i = 0;
  for (const s of services) {
    await c.query(`INSERT INTO appointment_lines(tenant_id, appointment_id, product_id, variant_id, name, duration_minutes, price, sort)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [ctx.tenantId, a!.id, s.product_id, s.variant_id, s.name, s.duration_minutes, s.price, i++]);
  }
  await event(c, ctx, a!.id, 'booked', input.note ?? null, { total, minutes, staff: staffId });
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'appointment.booked', branchId: branch.id, target: { type: 'appointment', id: a!.id, label: code }, after: { at: startsAt.toISOString(), minutes, total } });
  await onAppointmentBooked(c, ctx.tenantId, a);
  return a;
}

/** Moves a booking along its own line; a step that does not exist is refused by name. */
export async function moveAppointment(c: PoolClient, ctx: AppointmentCtx, id: string, to: AppointmentStatus, opts: { note?: string | null } = {}): Promise<any> {
  const a = await load(c, ctx.tenantId, id, true);
  if (a.status === to) return a;
  if (!canMove(a.status, to)) throw errors.state(`Cannot go from ${a.status} to ${to}`, `الحجز «${APPOINTMENT_STATUS_AR[a.status]}» — مينفعش يبقى «${APPOINTMENT_STATUS_AR[to]}»`);
  if (to === 'done') throw errors.state('Finish it by taking the money', 'قفل الحجز من زرار «خلص وحاسب»');
  const next = await row<any>(c, `
    UPDATE appointments SET status=$3,
      arrived_at = CASE WHEN $3='arrived' THEN now() ELSE arrived_at END,
      started_at = CASE WHEN $3='in_progress' THEN now() ELSE started_at END,
      cancelled_at = CASE WHEN $3 IN ('cancelled','no_show') THEN now() ELSE cancelled_at END,
      cancel_reason = CASE WHEN $3 IN ('cancelled','no_show') THEN $4 ELSE cancel_reason END
     WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, to, opts.note ?? null]);
  await event(c, ctx, id, to, opts.note ?? null);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: `appointment.${to}`, branchId: a.branch_id, target: { type: 'appointment', id, label: a.code }, before: { status: a.status }, after: { status: to } });
  await onAppointmentMoved(c, ctx.tenantId, next, to);
  return next;
}

export async function cancelAppointment(c: PoolClient, ctx: AppointmentCtx, id: string, reason: string): Promise<any> {
  const a = await load(c, ctx.tenantId, id, true);
  if (a.status === 'done') throw errors.state('It already happened', 'الحجز خلص خلاص');
  if (a.status === 'cancelled') return a;
  return moveAppointment(c, ctx, id, 'cancelled', { note: reason });
}

/** Moves an hour to another hour: the same checks as booking it, because it is the same promise. */
export async function rescheduleAppointment(c: PoolClient, ctx: AppointmentCtx, id: string, input: { starts_at: string; staff_id?: string | null }): Promise<any> {
  const a = await load(c, ctx.tenantId, id, true);
  if (!isLive(a.status)) throw errors.state(`Appointment is ${a.status}`, 'الحجز ده اتقفل خلاص');
  const startsAt = new Date(input.starts_at);
  if (Number.isNaN(startsAt.getTime())) throw errors.validation('That is not a time', 'الوقت مش صالح');
  const endsAt = new Date(startsAt.getTime() + Number(a.duration_minutes) * MIN);
  const staffId = input.staff_id === undefined ? a.staff_id : input.staff_id;
  await assertFree(c, ctx.tenantId, { branchId: a.branch_id, staffId, startsAt, endsAt, ignoreAppointmentId: id, settings: ctx.services });
  const next = await row<any>(c, `UPDATE appointments SET starts_at=$3, ends_at=$4, staff_id=$5, status = CASE WHEN status='confirmed' THEN 'booked' ELSE status END, reminded_at=NULL
     WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, startsAt, endsAt, staffId]);
  await event(c, ctx, id, 'rescheduled', null, { from: a.starts_at, to: startsAt.toISOString() });
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'appointment.rescheduled', branchId: a.branch_id, target: { type: 'appointment', id, label: a.code }, before: { at: a.starts_at }, after: { at: startsAt.toISOString() } });
  await onAppointmentMoved(c, ctx.tenantId, next, 'rescheduled');
  return next;
}

/* ------------------------------------------------------------------ the money */

/**
 * The deposit somebody leaves to hold an hour. It is not a sale — nothing has been done yet — it is cash into
 * the drawer against this booking, so the drawer counts it tonight and the final invoice can spend it.
 */
export async function takeDeposit(c: PoolClient, ctx: AppointmentCtx, id: string, input: { amount: number; shift_id?: string | null }): Promise<any> {
  const a = await load(c, ctx.tenantId, id, true);
  if (!isLive(a.status)) throw errors.state(`Appointment is ${a.status}`, 'الحجز ده اتقفل خلاص');
  const amount = m2(input.amount);
  if (amount <= 0) throw errors.validation('Amount must be positive', 'المبلغ لازم يكون أكبر من صفر');
  if (m2(num(a.deposit_paid) + amount) > num(a.total) + 0.004) throw errors.validation('More than the booking is worth', `الحجز كله ${num(a.total)}`);
  if (input.shift_id) {
    const sh = await row<any>(c, `SELECT id, status FROM shifts WHERE tenant_id=$1 AND id=$2 AND user_id=$3`, [ctx.tenantId, input.shift_id, ctx.userId]);
    if (!sh || sh.status !== 'open') throw errors.state('No open drawer', 'مفيش وردية مفتوحة باسمك');
    await c.query(`INSERT INTO cash_movements(tenant_id, shift_id, kind, amount, reason, actor_id, actor_label) VALUES ($1,$2,'in',$3,$4,$5,$6)`,
      [ctx.tenantId, input.shift_id, amount, `عربون حجز ${a.code} — ${a.customer_label}`, ctx.userId, ctx.userLabel]);
  }
  const next = await row<any>(c, `UPDATE appointments SET deposit_paid = deposit_paid + $3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, amount]);
  await event(c, ctx, id, 'deposit', null, { amount, in_drawer: !!input.shift_id });
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'appointment.deposit', branchId: a.branch_id, target: { type: 'appointment', id, label: a.code }, after: { amount, paid: num(next!.deposit_paid) } });
  return next;
}

export type FinishIn = {
  payments: PaymentIn[];
  register?: { id: string; branch_id: string; name: string } | null;
  shiftId?: string | null;
  membership_id?: string | null;         // a package pays for what it covers
  note?: string | null;
  discount_amount?: number | null;
  discount_reason?: string | null;
};

/**
 * Done, and paid for. What a package covers comes off as its own kind of discount — that money was taken the
 * day the package was sold — and a deposit already in the drawer is spent as a payment, so the takings count
 * every pound exactly once.
 */
export async function finishAppointment(c: PoolClient, ctx: AppointmentCtx, id: string, input: FinishIn): Promise<any> {
  const a = await load(c, ctx.tenantId, id, true);
  if (a.status === 'done') throw errors.state('Already finished', 'الحجز ده اتقفل خلاص');
  if (a.status === 'cancelled' || a.status === 'no_show') throw errors.state(`Appointment is ${a.status}`, 'الحجز ده اتلغى');
  const lines = await rows<any>(c, `SELECT * FROM appointment_lines WHERE tenant_id=$1 AND appointment_id=$2 ORDER BY sort, id`, [ctx.tenantId, id]);
  if (!lines.length) throw errors.validation('Nothing to charge for', 'الحجز مفيهوش خدمات');

  // what a package pays for, decided before anything is priced
  let cover: { keys: string[]; amount: number; sessions: number } = { keys: [], amount: 0, sessions: 0 };
  if (input.membership_id) {
    if (!a.customer_id) throw errors.validation('A package needs a customer', 'الباقة لازم تكون على عميل');
    const mine = await membershipsFor(c, ctx.tenantId, a.customer_id, { liveOnly: true });
    const m = mine.find((x) => x.id === input.membership_id);
    if (!m) throw errors.notFound('Membership');
    cover = coverWith(m, lines.map((l) => ({ key: l.id, product_id: l.product_id, price: num(l.price) })), a.branch_id);
    if (!cover.keys.length) throw errors.state('This package does not cover any of it', 'الباقة دي مابتغطيش الخدمات دي');
  }

  const posCtx: PosCtx = {
    tenantId: ctx.tenantId, actor: ctx.actor, userId: ctx.userId || '', userLabel: ctx.userLabel,
    register: input.register ?? null, branchId: a.branch_id,
    warehouseId: await branchWarehouse(c, ctx.tenantId, a.branch_id),
    shiftId: input.shiftId ?? null, settings: ctx.settings, timezone: ctx.timezone,
    pos: { max_discount_pct: 100, price_override: true, require_shift: false, park_hours: 24, receipt_footer: '', layout: 'auto' },
    inv: ctx.inv, modules: ctx.modules, authorized: null,
    // the prices were agreed when the hour was booked; honouring them is not somebody typing over a price
    can: (perm: string) => (perm === 'pos.price_override' || perm === 'pos.discount' ? true : ctx.can(perm)),
    offers: false,
  };

  const deposit = num(a.deposit_paid);
  const payments = [...input.payments];
  if (deposit > 0) payments.unshift({ method: 'deposit', amount: deposit });

  const sale = await completeSale(c, posCtx, {
    lines: lines.map((l) => ({
      variant_id: l.variant_id, qty: 1, unit_price: num(l.price),
      discount_amount: cover.keys.includes(l.id) ? num(l.price) : null,
      note: cover.keys.includes(l.id) ? 'من الباقة' : null,
    })),
    discount_amount: input.discount_amount ?? null,
    discount_reason: input.discount_reason ?? null,
    customer_id: a.customer_id,
    note: [a.note, input.note].filter(Boolean).join(' · ') || null,
    payments,
    appointment_id: a.id,
    membership: cover.amount > 0 ? { id: input.membership_id!, amount: cover.amount } : null,
  });

  if (cover.amount > 0) {
    await useMembership(c, memCtx(ctx), input.membership_id!, {
      // the book stores the change to what is left, so spending is negative in both currencies
      sessions: cover.sessions ? -cover.sessions : 0,
      amount: cover.sessions ? 0 : -cover.amount,
      appointmentId: id, saleId: sale.id, note: a.code,
    });
  }
  const next = await row<any>(c, `UPDATE appointments SET status='done', done_at=now(), sale_id=$3, membership_id=$4 WHERE tenant_id=$1 AND id=$2 RETURNING *`,
    [ctx.tenantId, id, sale.id, input.membership_id ?? null]);
  await event(c, ctx, id, 'done', input.note ?? null, { sale: sale.code, total: num(sale.total), from_package: cover.amount, deposit });
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'appointment.done', branchId: a.branch_id, target: { type: 'appointment', id, label: a.code }, after: { sale: sale.code, total: num(sale.total), from_package: cover.amount } });
  await onAppointmentMoved(c, ctx.tenantId, next, 'done');
  return { appointment: next, sale };
}

/** The warehouse a branch works out of — services take nothing off a shelf, but a sale still belongs to one. */
export async function branchWarehouse(c: PoolClient, tenantId: string, branchId: string): Promise<string> {
  const w = await row<any>(c, `
    SELECT id FROM warehouses WHERE tenant_id=$1 AND status='active' AND (branch_id=$2 OR branch_id IS NULL)
     ORDER BY coalesce(branch_id = $2, false) DESC, is_default DESC, created_at LIMIT 1`, [tenantId, branchId]);
  if (!w) throw errors.state('This branch has no warehouse', 'الفرع ده مالوش مخزن — ضيف مخزن من صفحة الفروع');
  return w.id;
}

export { appointmentView };
