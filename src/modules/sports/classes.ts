import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { auditIn } from '../../platform/audit';
import { num } from '../inventory/service';
import { useMembership } from '../services/memberships';
import { type SportCtx } from './members';

/**
 * Classes and academies on a weekly timetable.
 *
 * A class says when it happens each week (Sunday 18:00, Tuesday 18:00); the sessions of a given day are made
 * the first time anybody looks at that day, in the store's timezone, so the timetable is always there and
 * never pre-generated months ahead. A class takes bookings up to its capacity; an academy is a class with a
 * fixed roster, whose players appear on every session without booking. Attendance is the record a coach is
 * paid on, and a sessions card gives one session for it.
 */

/** Makes the sessions of the active classes for these days (idempotent). */
export async function ensureSessions(c: PoolClient, tenantId: string, fromDay: string, days: number, tz: string): Promise<void> {
  await c.query(`
    INSERT INTO class_sessions (tenant_id, class_id, starts_at, ends_at, trainer_id)
    SELECT k.tenant_id, k.id, ((d.day::date + (s->>'time')::time)::timestamp AT TIME ZONE $4),
           ((d.day::date + (s->>'time')::time)::timestamp AT TIME ZONE $4) + make_interval(mins => k.duration_minutes), k.trainer_id
      FROM sport_classes k
      CROSS JOIN LATERAL jsonb_array_elements(k.schedule) s
      CROSS JOIN generate_series($2::date, $2::date + ($3::int - 1), interval '1 day') AS d(day)
     WHERE k.tenant_id=$1 AND k.status='active' AND extract(dow FROM d.day) = (s->>'dow')::int
    ON CONFLICT (tenant_id, class_id, starts_at) DO NOTHING`, [tenantId, fromDay, days, tz]);
}

/** The timetable from a day, for some days: every session with who teaches, how full it is, and the class. */
export async function timetable(c: PoolClient, tenantId: string, q: { from: string; days: number; tz: string; branch_id?: string | null; online_only?: boolean; customer_id?: string | null }) {
  await ensureSessions(c, tenantId, q.from, q.days, q.tz);
  const list = await rows<any>(c, `
    SELECT cs.id, cs.class_id, cs.starts_at, cs.ends_at, cs.status, k.name, k.kind, k.capacity, k.age_note, k.sport_id, sp.name AS sport, sp.color, u.name AS trainer, f.name AS facility,
           (SELECT count(*)::int FROM class_bookings b WHERE b.tenant_id=cs.tenant_id AND b.session_id=cs.id AND b.status IN ('booked','attended')) AS booked,
           (SELECT count(*)::int FROM academy_roster r WHERE r.tenant_id=cs.tenant_id AND r.class_id=k.id AND r.status='active') AS roster,
           (SELECT b.status FROM class_bookings b WHERE b.tenant_id=cs.tenant_id AND b.session_id=cs.id AND b.customer_id=$6) AS mine
      FROM class_sessions cs JOIN sport_classes k ON k.id=cs.class_id AND k.tenant_id=cs.tenant_id
      JOIN sports sp ON sp.id=k.sport_id AND sp.tenant_id=k.tenant_id
      LEFT JOIN users u ON u.id=cs.trainer_id AND u.tenant_id=cs.tenant_id
      LEFT JOIN facilities f ON f.id=k.facility_id AND f.tenant_id=k.tenant_id
     WHERE cs.tenant_id=$1 AND cs.starts_at >= ($2::date::timestamp AT TIME ZONE $4) AND cs.starts_at < (($2::date + $3::int)::timestamp AT TIME ZONE $4)
       AND ($5::uuid IS NULL OR k.branch_id=$5) AND (NOT $7 OR k.online) AND k.status='active'
     ORDER BY cs.starts_at, k.name`, [tenantId, q.from, q.days, q.tz, q.branch_id ?? null, q.customer_id ?? null, !!q.online_only]);
  return list.map((s) => ({ ...s, left: s.kind === 'academy' ? null : Math.max(0, s.capacity - s.booked) }));
}

/** A live subscription that covers this sport today, if the member has one. */
async function coveringMembership(c: PoolClient, tenantId: string, customerId: string, sportId: string, day: string): Promise<any | null> {
  return row<any>(c, `SELECT * FROM memberships WHERE tenant_id=$1 AND customer_id=$2 AND status='active' AND kind IN ('period','sessions')
      AND (cardinality(sport_ids) = 0 OR $3 = ANY(sport_ids)) AND (expires_on IS NULL OR expires_on >= $4::date)
      AND (kind='period' OR sessions_total > sessions_used)
     ORDER BY (kind='period') DESC, expires_on NULLS LAST LIMIT 1`, [tenantId, customerId, sportId, day]);
}

/**
 * A place in a class. The session is locked while it is counted, so the last place is taken once. A member
 * books on a subscription that covers the sport; the desk may book a guest without one (a trial class).
 */
export async function bookClass(c: PoolClient, ctx: SportCtx, sessionId: string, customerId: string, opts: { source: 'staff' | 'online'; allowWithout?: boolean }): Promise<any> {
  const s = await row<any>(c, `SELECT cs.*, k.capacity, k.kind, k.sport_id, k.name FROM class_sessions cs JOIN sport_classes k ON k.id=cs.class_id AND k.tenant_id=cs.tenant_id
     WHERE cs.tenant_id=$1 AND cs.id=$2 FOR UPDATE OF cs`, [ctx.tenantId, sessionId]);
  if (!s) throw errors.notFound('Session');
  if (s.status !== 'scheduled') throw errors.state('Cancelled', 'الحصة دي اتلغت');
  if (new Date(s.ends_at).getTime() < Date.now()) throw errors.state('It is over', 'الحصة دي خلصت');
  if (opts.source === 'online' && new Date(s.starts_at).getTime() < Date.now()) throw errors.state('It has started', 'الحصة بدأت خلاص — احجز اللي بعدها');
  if (s.kind === 'academy') throw errors.state('An academy has a roster', 'دي أكاديمية بمجموعة ثابتة — الانضمام من الاستقبال');
  const day = new Date(s.starts_at).toLocaleDateString('en-CA', { timeZone: ctx.timezone });
  const m = await coveringMembership(c, ctx.tenantId, customerId, s.sport_id, day);
  if (!m && !opts.allowWithout) throw errors.state('No subscription covers this', 'مفيش اشتراك ساري يشمل الحصة دي');
  const had = await row<any>(c, `SELECT status FROM class_bookings WHERE tenant_id=$1 AND session_id=$2 AND customer_id=$3`, [ctx.tenantId, sessionId, customerId]);
  if (had && had.status !== 'cancelled') return had;
  const taken = await row<any>(c, `SELECT count(*)::int AS n FROM class_bookings WHERE tenant_id=$1 AND session_id=$2 AND status IN ('booked','attended')`, [ctx.tenantId, sessionId]);
  if ((taken?.n || 0) >= s.capacity) throw errors.state('Full', `«${s.name}» كاملة`);
  return row<any>(c, `INSERT INTO class_bookings (tenant_id, session_id, customer_id, membership_id, status, source) VALUES ($1,$2,$3,$4,'booked',$5)
    ON CONFLICT (tenant_id, session_id, customer_id) DO UPDATE SET status='booked', membership_id=$4, source=$5, marked_at=NULL RETURNING *`, [ctx.tenantId, sessionId, customerId, m?.id ?? null, opts.source]);
}

export async function cancelClassBooking(c: PoolClient, ctx: SportCtx, sessionId: string, customerId: string): Promise<void> {
  const r = await row<any>(c, `UPDATE class_bookings SET status='cancelled' WHERE tenant_id=$1 AND session_id=$2 AND customer_id=$3 AND status='booked' RETURNING 1`, [ctx.tenantId, sessionId, customerId]);
  if (!r) throw errors.state('Nothing to cancel', 'مفيش حجز يتلغي');
}

/** Who is expected in a session: the bookings, and for an academy its whole roster. */
export async function sessionRoster(c: PoolClient, tenantId: string, sessionId: string) {
  const s = await row<any>(c, `SELECT cs.*, k.name, k.kind, k.capacity, k.sport_id, sp.name AS sport, sp.levels, u.name AS trainer FROM class_sessions cs
     JOIN sport_classes k ON k.id=cs.class_id AND k.tenant_id=cs.tenant_id JOIN sports sp ON sp.id=k.sport_id AND sp.tenant_id=k.tenant_id
     LEFT JOIN users u ON u.id=cs.trainer_id AND u.tenant_id=cs.tenant_id WHERE cs.tenant_id=$1 AND cs.id=$2`, [tenantId, sessionId]);
  if (!s) throw errors.notFound('Session');
  const people = await rows<any>(c, `
    WITH expected AS (
      SELECT b.customer_id, b.status, b.source FROM class_bookings b WHERE b.tenant_id=$1 AND b.session_id=$2 AND b.status <> 'cancelled'
      UNION
      SELECT r.customer_id, 'booked', 'roster' FROM academy_roster r WHERE r.tenant_id=$1 AND r.class_id=$3 AND r.status='active'
        AND NOT EXISTS (SELECT 1 FROM class_bookings b WHERE b.tenant_id=$1 AND b.session_id=$2 AND b.customer_id=r.customer_id)
    )
    SELECT e.customer_id, e.status, e.source, cu.name, cu.phone, ap.guardian_phone, ap.medical_notes,
           (SELECT l.level FROM athlete_levels l WHERE l.tenant_id=$1 AND l.customer_id=e.customer_id AND l.sport_id=$4 ORDER BY l.at DESC LIMIT 1) AS level
      FROM expected e JOIN customers cu ON cu.id=e.customer_id AND cu.tenant_id=$1
      LEFT JOIN athlete_profiles ap ON ap.customer_id=e.customer_id AND ap.tenant_id=$1
     ORDER BY cu.name`, [tenantId, sessionId, s.class_id, s.sport_id]);
  return { session: s, people };
}

/**
 * Marks who came. The first time a member is marked present, a sessions card gives one session and the visit
 * is written at the door's log too; marking them absent again gives the session back.
 */
export async function markAttendance(c: PoolClient, ctx: SportCtx, sessionId: string, customerId: string, present: boolean): Promise<any> {
  const s = await row<any>(c, `SELECT cs.*, k.sport_id, k.branch_id, k.kind FROM class_sessions cs JOIN sport_classes k ON k.id=cs.class_id AND k.tenant_id=cs.tenant_id WHERE cs.tenant_id=$1 AND cs.id=$2`, [ctx.tenantId, sessionId]);
  if (!s) throw errors.notFound('Session');
  if (new Date(s.starts_at).getTime() > Date.now() + 60 * 60000) throw errors.state('Not started', 'الحصة لسه مابدأتش');
  const day = new Date(s.starts_at).toLocaleDateString('en-CA', { timeZone: ctx.timezone });
  let b = await row<any>(c, `SELECT * FROM class_bookings WHERE tenant_id=$1 AND session_id=$2 AND customer_id=$3 FOR UPDATE`, [ctx.tenantId, sessionId, customerId]);
  if (!b) {
    const onRoster = s.kind === 'academy' && (await row(c, `SELECT 1 FROM academy_roster WHERE tenant_id=$1 AND class_id=$2 AND customer_id=$3 AND status='active'`, [ctx.tenantId, s.class_id, customerId]));
    const m = await coveringMembership(c, ctx.tenantId, customerId, s.sport_id, day);
    b = await row<any>(c, `INSERT INTO class_bookings (tenant_id, session_id, customer_id, membership_id, status, source) VALUES ($1,$2,$3,$4,'booked',$5) RETURNING *`,
      [ctx.tenantId, sessionId, customerId, m?.id ?? null, onRoster ? 'roster' : 'door']);
  }
  const was = b!.status === 'attended';
  if (present === was) return b;
  const next = await row<any>(c, `UPDATE class_bookings SET status=$4, marked_at=now() WHERE tenant_id=$1 AND session_id=$2 AND customer_id=$3 RETURNING *`,
    [ctx.tenantId, sessionId, customerId, present ? 'attended' : 'no_show']);
  const m = b!.membership_id ? await row<any>(c, `SELECT id, kind FROM memberships WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, b!.membership_id]) : null;
  const mctx = { tenantId: ctx.tenantId, actor: ctx.actor, userId: ctx.userId, userLabel: ctx.userLabel };
  if (m?.kind === 'sessions' && present && !(await sessionTakenToday(c, ctx.tenantId, m.id, day, ctx.timezone, sessionId))) {
    await useMembership(c, mctx, m.id, { sessions: -1, note: 'حضور حصة' });
    await c.query(`UPDATE class_bookings SET session_taken=true WHERE tenant_id=$1 AND session_id=$2 AND customer_id=$3`, [ctx.tenantId, sessionId, customerId]);
  } else if (m?.kind === 'sessions' && !present && b!.session_taken) {
    await useMembership(c, mctx, m.id, { sessions: 1, kind: 'refund', note: 'اتشال من الحضور' });
    await c.query(`UPDATE class_bookings SET session_taken=false WHERE tenant_id=$1 AND session_id=$2 AND customer_id=$3`, [ctx.tenantId, sessionId, customerId]);
  }
  if (present) {
    await c.query(`INSERT INTO check_ins (tenant_id, branch_id, customer_id, membership_id, sport_id, result, source, by_id, by_label) VALUES ($1,$2,$3,$4,$5,'allowed','class',$6,$7)`,
      [ctx.tenantId, s.branch_id, customerId, m?.id ?? null, s.sport_id, ctx.userId, ctx.userLabel]);
  }
  return next;
}

/**
 * A sessions card gives one session a day, however many doors the member walks through: the desk's check-in
 * and a class the same day are one visit, not two.
 */
export async function sessionTakenToday(c: PoolClient, tenantId: string, membershipId: string, day: string, tz: string, exceptSession?: string | null): Promise<boolean> {
  const r = await row<any>(c, `SELECT (EXISTS (SELECT 1 FROM check_ins WHERE tenant_id=$1 AND membership_id=$2 AND result='allowed' AND source IN ('desk','card') AND (at AT TIME ZONE $4)::date = $3::date)
      OR EXISTS (SELECT 1 FROM class_bookings b JOIN class_sessions cs ON cs.id=b.session_id AND cs.tenant_id=b.tenant_id
                  WHERE b.tenant_id=$1 AND b.membership_id=$2 AND b.session_taken AND b.session_id IS DISTINCT FROM $5::uuid AND (cs.starts_at AT TIME ZONE $4)::date = $3::date)) AS taken`,
    [tenantId, membershipId, day, tz, exceptSession ?? null]);
  return !!r?.taken;
}

export async function setRoster(c: PoolClient, ctx: SportCtx, classId: string, customerId: string, active: boolean): Promise<void> {
  const k = await row<any>(c, `SELECT id, name, kind FROM sport_classes WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, classId]);
  if (!k) throw errors.notFound('Class');
  if (k.kind !== 'academy') throw errors.state('Only an academy has a roster', 'المجموعة الثابتة للأكاديميات بس');
  await c.query(`INSERT INTO academy_roster (tenant_id, class_id, customer_id, status) VALUES ($1,$2,$3,$4)
    ON CONFLICT (tenant_id, class_id, customer_id) DO UPDATE SET status=$4, joined_on=CASE WHEN $4='active' AND academy_roster.status<>'active' THEN current_date ELSE academy_roster.joined_on END`,
    [ctx.tenantId, classId, customerId, active ? 'active' : 'left']);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: active ? 'academy.joined' : 'academy.left', target: { type: 'sport_class', id: classId, label: k.name }, after: { customer_id: customerId } });
}

/**
 * What each trainer earned in a month: sessions held (with at least one member present), members who came,
 * and personal-training sessions taken on packages that name them — each at the trainer's own rate.
 */
export async function trainerReport(c: PoolClient, tenantId: string, month: string, tz: string) {
  const list = await rows<any>(c, `
    WITH bounds AS (SELECT ($2::date::timestamp AT TIME ZONE $3) AS a, (($2::date + interval '1 month')::timestamp AT TIME ZONE $3) AS b),
    held AS (
      SELECT cs.trainer_id, count(DISTINCT cs.id)::int AS sessions, count(b.*)::int AS attendees
        FROM class_sessions cs JOIN class_bookings b ON b.tenant_id=cs.tenant_id AND b.session_id=cs.id AND b.status='attended', bounds
       WHERE cs.tenant_id=$1 AND cs.status='scheduled' AND cs.starts_at >= bounds.a AND cs.starts_at < bounds.b AND cs.trainer_id IS NOT NULL
       GROUP BY cs.trainer_id
    ), pt AS (
      SELECT m.trainer_id, sum(-u.sessions)::int AS pt FROM membership_uses u JOIN memberships m ON m.id=u.membership_id AND m.tenant_id=u.tenant_id, bounds
       WHERE u.tenant_id=$1 AND u.kind IN ('use','refund') AND m.trainer_id IS NOT NULL AND u.at >= bounds.a AND u.at < bounds.b GROUP BY m.trainer_id
    )
    SELECT u.id, u.name, coalesce(r.per_session, 0) AS per_session, coalesce(r.per_attendee, 0) AS per_attendee, coalesce(r.per_pt, 0) AS per_pt,
           coalesce(h.sessions, 0) AS sessions, coalesce(h.attendees, 0) AS attendees, coalesce(pt.pt, 0) AS pt
      FROM users u LEFT JOIN trainer_rates r ON r.user_id=u.id AND r.tenant_id=u.tenant_id
      LEFT JOIN held h ON h.trainer_id=u.id LEFT JOIN pt ON pt.trainer_id=u.id
     WHERE u.tenant_id=$1 AND u.deleted_at IS NULL AND (r.user_id IS NOT NULL OR h.trainer_id IS NOT NULL OR pt.trainer_id IS NOT NULL)
     ORDER BY u.name`, [tenantId, `${month}-01`, tz]);
  return list.map((x) => {
    const due = num(x.per_session) * x.sessions + num(x.per_attendee) * x.attendees + num(x.per_pt) * x.pt;
    return { ...x, per_session: num(x.per_session), per_attendee: num(x.per_attendee), per_pt: num(x.per_pt), due: Math.round(due * 100) / 100 };
  });
}
