import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { nextCounter } from '../catalog/service';
import { num } from '../inventory/service';

/**
 * Time, as a thing a shop sells.
 *
 * A free slot is never stored. It is what is left of a working day once the bookings, the breaks and the
 * time off have been taken out of it, worked out fresh every time somebody asks — because a stored slot is a
 * promise that goes stale the moment anybody books anything, and two people would eventually be sold it.
 *
 * Every boundary here is a real instant. Working hours are written as local times and turned into instants
 * by PostgreSQL with the store's own timezone, so an hour that moves with the clock still lands where the
 * shop's door actually opens.
 */

export type ServiceSettings = {
  slot_minutes: number;        // the grid a day is offered on: 15 means 10:00, 10:15, 10:30 …
  lead_minutes: number;        // how soon from now a customer may still book
  horizon_days: number;        // how far ahead the calendar is open
  buffer_minutes: number;      // quiet minutes kept after every appointment
  reminder_hours: number;      // how long before an appointment the reminder goes out (0 = never)
  online_booking: boolean;     // may a customer book from their own app
  deposit_pct: number;         // the share of the price asked for up front (0 = no deposit)
  queue_notify_ahead: number;  // tell somebody they are next when this many are in front of them
};
export const DEFAULT_SERVICES: ServiceSettings = {
  slot_minutes: 15, lead_minutes: 60, horizon_days: 30, buffer_minutes: 0,
  reminder_hours: 3, online_booking: true, deposit_pct: 0, queue_notify_ahead: 1,
};
export function serviceSettings(settings: any): ServiceSettings {
  const s = { ...DEFAULT_SERVICES, ...(settings?.services || {}) };
  const clamp = (v: any, lo: number, hi: number, d: number) => Math.min(hi, Math.max(lo, Number.isFinite(Number(v)) ? Number(v) : d));
  return {
    slot_minutes: [5, 10, 15, 20, 30, 60].includes(Number(s.slot_minutes)) ? Number(s.slot_minutes) : 15,
    lead_minutes: clamp(s.lead_minutes, 0, 20160, 60),
    horizon_days: clamp(s.horizon_days, 1, 365, 30),
    buffer_minutes: clamp(s.buffer_minutes, 0, 240, 0),
    reminder_hours: clamp(s.reminder_hours, 0, 168, 3),
    online_booking: s.online_booking !== false,
    deposit_pct: clamp(s.deposit_pct, 0, 100, 0),
    queue_notify_ahead: clamp(s.queue_notify_ahead, 0, 10, 1),
  };
}

export const MIN = 60_000;

/**
 * A calendar day as text, whatever the driver handed us. `date` columns arrive as JavaScript Date objects,
 * and `String(aDate).slice(0, 10)` quietly yields "Sat Sep 26" — which is not a date anybody can compare or
 * send back to PostgreSQL. Everything here goes through this.
 */
export function ymd(v: any): string | null {
  if (!v) return null;
  if (v instanceof Date) {
    return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  }
  const s = String(v);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : new Date(s).toISOString().slice(0, 10);
}
export type Span = { from: number; to: number };            // epoch milliseconds
export type Slot = { at: string; staff_id: string | null };

/** The statuses that still hold a place in the day; anything else is history and blocks nobody. */
export const LIVE_APPOINTMENT = ['booked', 'confirmed', 'arrived', 'in_progress'];

export async function nextAppointmentCode(c: PoolClient, tenantId: string): Promise<string> {
  return `APT-${String(await nextCounter(c, tenantId, 'appointment')).padStart(6, '0')}`;
}
export async function nextMembershipCode(c: PoolClient, tenantId: string): Promise<string> {
  return `MEM-${String(await nextCounter(c, tenantId, 'membership')).padStart(6, '0')}`;
}
export async function nextRepairCode(c: PoolClient, tenantId: string): Promise<string> {
  return `REP-${String(await nextCounter(c, tenantId, 'repair')).padStart(6, '0')}`;
}
export async function nextWarrantyCode(c: PoolClient, tenantId: string): Promise<string> {
  return `WRN-${String(await nextCounter(c, tenantId, 'warranty')).padStart(6, '0')}`;
}
export async function nextTradeInCode(c: PoolClient, tenantId: string): Promise<string> {
  return `TIN-${String(await nextCounter(c, tenantId, 'trade_in')).padStart(6, '0')}`;
}

/* ------------------------------------------------------------------ what a service is */

export type ServiceInfo = {
  product_id: string; variant_id: string; name: string; price: number;
  duration_minutes: number; status: string; kind: string;
};

/** The services a shop can book, with the minutes each one really takes. */
export async function serviceList(c: PoolClient, tenantId: string, ids?: string[]): Promise<ServiceInfo[]> {
  return (await rows<any>(c, `
    SELECT p.id AS product_id, v.id AS variant_id, p.name, v.price, p.duration_minutes, p.status, p.kind
      FROM products p
      JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id AND v.is_default
     WHERE p.tenant_id=$1 AND p.kind='service' AND p.status='active'
       -- the shop's own plumbing (repair labour, a delivery fee) is a service row nobody books an hour of
       AND coalesce(left(p.sku, 2), '') <> '__'
       AND ($2::uuid[] IS NULL OR p.id = ANY($2::uuid[]))
     ORDER BY p.name`, [tenantId, ids && ids.length ? ids : null]))
    .map((x) => ({ ...x, price: num(x.price), duration_minutes: Number(x.duration_minutes) || 30 }));
}

/** The people who may do this service; empty means the shop has not said, so anybody on the floor may. */
export async function staffForService(c: PoolClient, tenantId: string, productId: string, branchId: string): Promise<{ id: string; name: string; duration_minutes: number | null }[]> {
  const named = await rows<any>(c, `
    SELECT u.id, u.name, s.duration_minutes
      FROM service_staff s
      JOIN users u ON u.id=s.user_id AND u.tenant_id=s.tenant_id
     WHERE s.tenant_id=$1 AND s.product_id=$2 AND u.status='active' AND u.deleted_at IS NULL
       AND (u.all_branches OR EXISTS (SELECT 1 FROM user_branches ub WHERE ub.tenant_id=u.tenant_id AND ub.user_id=u.id AND ub.branch_id=$3))
     ORDER BY u.name`, [tenantId, productId, branchId]);
  if (named.length) return named.map((x) => ({ id: x.id, name: x.name, duration_minutes: x.duration_minutes }));
  return (await rows<any>(c, `
    SELECT u.id, u.name FROM users u
     WHERE u.tenant_id=$1 AND u.status='active' AND u.deleted_at IS NULL
       AND (u.all_branches OR EXISTS (SELECT 1 FROM user_branches ub WHERE ub.tenant_id=u.tenant_id AND ub.user_id=u.id AND ub.branch_id=$2))
     ORDER BY u.name`, [tenantId, branchId])).map((x) => ({ id: x.id, name: x.name, duration_minutes: null }));
}

/* ------------------------------------------------------------------ the day, in instants */

/**
 * The working windows of one day as real instants: this person's own hours when they have any, the branch's
 * otherwise. PostgreSQL does the conversion, so the shop's ten o'clock is ten o'clock whatever the clock did.
 */
export async function workingSpans(
  c: PoolClient, tenantId: string,
  q: { branchId: string; userId?: string | null; date: string; timezone: string },
): Promise<Span[]> {
  const r = await rows<any>(c, `
    WITH d AS (SELECT $3::date AS day, extract(dow FROM $3::date)::int AS dow),
    mine AS (
      SELECT from_time, to_time FROM work_hours, d
       WHERE tenant_id=$1 AND branch_id=$2 AND user_id=$4::uuid AND weekday=d.dow AND $4::uuid IS NOT NULL
    ),
    shop AS (
      SELECT from_time, to_time FROM work_hours, d WHERE tenant_id=$1 AND branch_id=$2 AND user_id IS NULL AND weekday=d.dow
    ),
    pick AS (SELECT * FROM mine UNION ALL SELECT * FROM shop WHERE NOT EXISTS (SELECT 1 FROM mine))
    SELECT ((SELECT day FROM d) + from_time) AT TIME ZONE $5 AS starts,
           ((SELECT day FROM d) + to_time) AT TIME ZONE $5 AS ends
      FROM pick ORDER BY from_time`, [tenantId, q.branchId, q.date, q.userId ?? null, q.timezone]);
  return r.map((x) => ({ from: new Date(x.starts).getTime(), to: new Date(x.ends).getTime() }));
}

/** Everything that is already taken: appointments that still hold their place, and time off. */
export async function busySpans(
  c: PoolClient, tenantId: string,
  q: { branchId: string; userId?: string | null; from: Date; to: Date; ignoreAppointmentId?: string | null; bufferMinutes?: number },
): Promise<Span[]> {
  const buffer = (q.bufferMinutes || 0) * MIN;
  const appts = await rows<any>(c, `
    SELECT starts_at, ends_at FROM appointments
     WHERE tenant_id=$1 AND status = ANY($2) AND starts_at < $4 AND ends_at > $3
       AND ($5::uuid IS NULL OR staff_id=$5::uuid)
       AND ($6::uuid IS NULL OR id <> $6::uuid)`,
    [tenantId, LIVE_APPOINTMENT, q.from, q.to, q.userId ?? null, q.ignoreAppointmentId ?? null]);
  const off = await rows<any>(c, `
    SELECT starts_at, ends_at FROM time_off
     WHERE tenant_id=$1 AND starts_at < $3 AND ends_at > $2
       AND (user_id IS NULL OR user_id=$4::uuid)
       AND (branch_id IS NULL OR branch_id=$5)`,
    [tenantId, q.from, q.to, q.userId ?? null, q.branchId]);
  return [...appts, ...off].map((x) => ({
    from: new Date(x.starts_at).getTime() - buffer,
    to: new Date(x.ends_at).getTime() + buffer,
  }));
}

/** Takes the busy pieces out of a window and hands back what is genuinely left of it. */
export function subtract(spans: Span[], busy: Span[]): Span[] {
  let out = spans.map((s) => ({ ...s }));
  for (const b of busy) {
    const next: Span[] = [];
    for (const s of out) {
      if (b.to <= s.from || b.from >= s.to) { next.push(s); continue; }
      if (b.from > s.from) next.push({ from: s.from, to: b.from });
      if (b.to < s.to) next.push({ from: b.to, to: s.to });
    }
    out = next;
  }
  return out.filter((s) => s.to > s.from);
}

export type SlotQuery = {
  branchId: string;
  date: string;                       // YYYY-MM-DD in the store's own calendar
  durationMinutes: number;
  timezone: string;
  staffIds: string[];                 // the people who could do it; one entry to pin a person
  settings: ServiceSettings;
  ignoreAppointmentId?: string | null;
  now?: Date;
};

/**
 * The times a customer can actually be given, each with somebody free to keep the promise. A slot survives
 * only if the whole appointment fits inside one unbroken working stretch — a half hour that straddles the
 * lunch break is not half an hour.
 */
export async function freeSlots(c: PoolClient, tenantId: string, q: SlotQuery): Promise<Slot[]> {
  const step = q.settings.slot_minutes * MIN;
  const need = q.durationMinutes * MIN;
  const earliest = (q.now ? q.now.getTime() : Date.now()) + q.settings.lead_minutes * MIN;
  const found = new Map<number, string | null>();

  for (const staffId of q.staffIds.length ? q.staffIds : [null]) {
    const work = await workingSpans(c, tenantId, { branchId: q.branchId, userId: staffId, date: q.date, timezone: q.timezone });
    if (!work.length) continue;
    const dayFrom = new Date(Math.min(...work.map((w) => w.from)));
    const dayTo = new Date(Math.max(...work.map((w) => w.to)));
    const busy = await busySpans(c, tenantId, {
      branchId: q.branchId, userId: staffId, from: dayFrom, to: dayTo,
      ignoreAppointmentId: q.ignoreAppointmentId, bufferMinutes: q.settings.buffer_minutes,
    });
    for (const span of subtract(work, busy)) {
      // start on the grid, so a day reads 10:00, 10:15, 10:30 and not 10:07
      const first = Math.ceil(span.from / step) * step;
      for (let at = first; at + need <= span.to; at += step) {
        if (at < earliest) continue;
        if (!found.has(at)) found.set(at, staffId);
      }
    }
  }
  return [...found.entries()].sort((a, b) => a[0] - b[0]).map(([at, staff_id]) => ({ at: new Date(at).toISOString(), staff_id }));
}

/**
 * The one check that stops the same hour being sold twice. Called inside the booking transaction, after an
 * advisory lock on that person's diary, so two tills racing on the last slot cannot both win.
 */
export async function assertFree(
  c: PoolClient, tenantId: string,
  q: { branchId: string; staffId: string | null; startsAt: Date; endsAt: Date; ignoreAppointmentId?: string | null; settings: ServiceSettings },
): Promise<void> {
  await c.query('SELECT pg_advisory_xact_lock(7301, hashtext($1))', [`${tenantId}:${q.staffId ?? 'any'}`]);
  const busy = await busySpans(c, tenantId, {
    branchId: q.branchId, userId: q.staffId, from: q.startsAt, to: q.endsAt,
    ignoreAppointmentId: q.ignoreAppointmentId, bufferMinutes: q.settings.buffer_minutes,
  });
  const from = q.startsAt.getTime(), to = q.endsAt.getTime();
  if (busy.some((b) => b.from < to && b.to > from)) {
    throw errors.conflict('That time is already taken', 'الوقت ده اتحجز خلاص — اختار وقت تاني');
  }
}

/* ------------------------------------------------------------------ reading one back */

export async function appointmentView(c: PoolClient, tenantId: string, id: string, opts: { events?: boolean } = {}): Promise<any> {
  const a = await row<any>(c, `
    SELECT a.*, b.name AS branch_name, u.name AS staff_name, cu.name AS customer_name, cu.phone AS customer_phone,
           s.code AS sale_code, m.code AS membership_code, cb.name AS created_by_name
      FROM appointments a
      LEFT JOIN branches b ON b.id=a.branch_id AND b.tenant_id=a.tenant_id
      LEFT JOIN users u ON u.id=a.staff_id AND u.tenant_id=a.tenant_id
      LEFT JOIN users cb ON cb.id=a.created_by AND cb.tenant_id=a.tenant_id
      LEFT JOIN customers cu ON cu.id=a.customer_id AND cu.tenant_id=a.tenant_id
      LEFT JOIN sales s ON s.id=a.sale_id AND s.tenant_id=a.tenant_id
      LEFT JOIN memberships m ON m.id=a.membership_id AND m.tenant_id=a.tenant_id
     WHERE a.tenant_id=$1 AND a.id=$2`, [tenantId, id]);
  if (!a) throw errors.notFound('Appointment');
  const lines = await rows<any>(c, `SELECT * FROM appointment_lines WHERE tenant_id=$1 AND appointment_id=$2 ORDER BY sort, id`, [tenantId, id]);
  const events = opts.events
    ? await rows<any>(c, `SELECT at, status, actor_type, actor_label, note, data FROM appointment_events WHERE tenant_id=$1 AND appointment_id=$2 ORDER BY at, id`, [tenantId, id])
    : [];
  return { appointment: a, lines, events };
}

export const APPOINTMENT_STATUS_AR: Record<string, string> = {
  booked: 'محجوز', confirmed: 'مؤكد', arrived: 'وصل', in_progress: 'بيتعمل',
  done: 'خلص', no_show: 'ماجاش', cancelled: 'اتلغى',
};
export const QUEUE_STATUS_AR: Record<string, string> = {
  waiting: 'مستني', called: 'اتنادى عليه', serving: 'بيتعمل', done: 'خلص', left: 'مشي',
};
export const REPAIR_STATUS_AR: Record<string, string> = {
  received: 'استلمناه', diagnosing: 'بيتفحص', waiting_approval: 'مستني موافقة العميل', approved: 'العميل وافق',
  declined: 'العميل رفض', repairing: 'بيتصلّح', ready: 'جاهز للتسليم', delivered: 'اتسلّم',
  irreparable: 'مايتصلّحش', cancelled: 'اتلغى',
};
