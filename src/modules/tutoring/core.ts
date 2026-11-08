import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor, auditIn } from '../../platform/audit';
import { num } from '../inventory/service';
import { nextCounter } from '../catalog/service';
import { payOut, serviceVariant, settle, type Method } from '../booking/money';
import { type PosCtx } from '../pos/sales';
import { queueMessage } from '../messaging/service';

/**
 * The tutoring centre (docs/TUTORING.md). Days and times are the centre's own clock. A card at the door marks the student
 * present in the group meeting now (or the one asked for); a month's fee is an invoice; an absence and a grade reach the
 * parent on WhatsApp once; a teacher's share is their groups' fees that month times their percentage.
 */

export type TuCtx = { tenantId: string; actor: Actor; userId: string | null; userLabel: string; timezone: string; settings: any };
const r2 = (n: number) => Math.round(n * 100) / 100;
export const DAYS_AR = ['الحد', 'الاتنين', 'التلات', 'الأربع', 'الخميس', 'الجمعة', 'السبت'];

/** The centre's date, weekday and minute of the day now. */
export function localNow(tz: string, at = new Date()): { date: string; dow: number; minutes: number; month: string } {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' }).formatToParts(at);
  const g = (k: string) => p.find((x) => x.type === k)?.value || '';
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(g('weekday'));
  const date = `${g('year')}-${g('month')}-${g('day')}`;
  return { date, dow, minutes: Number(g('hour')) * 60 + Number(g('minute')), month: date.slice(0, 7) };
}
const minutesOf = (t: string) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
const dateDow = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();

export const groupOut = (g: any) => g && ({ ...g, monthly_fee: num(g.monthly_fee), starts_at: String(g.starts_at).slice(0, 5), days: (g.days || []).map(Number),
  days_text: (g.days || []).map((d: number) => DAYS_AR[d]).join(' و') });

/** The groups that meet on a day, by time, with how many are enrolled and how many came. */
export async function groupsOn(c: PoolClient, tenantId: string, date: string): Promise<any[]> {
  const dow = dateDow(date);
  return (await rows<any>(c, `SELECT g.*, t.name AS teacher_name,
        (SELECT count(*)::int FROM tu_enrollments e WHERE e.tenant_id=g.tenant_id AND e.group_id=g.id AND e.status='active') AS enrolled,
        (SELECT count(*)::int FROM tu_attendance a WHERE a.tenant_id=g.tenant_id AND a.group_id=g.id AND a.on_date=$3::date) AS present
      FROM tu_groups g LEFT JOIN tu_teachers t ON t.id=g.teacher_id AND t.tenant_id=g.tenant_id
     WHERE g.tenant_id=$1 AND g.status='active' AND $2 = ANY(g.days) ORDER BY g.starts_at, g.name`, [tenantId, dow, date])).map(groupOut);
}

/* ---------------------------------------------------------------- students */

export async function saveStudent(c: PoolClient, ctx: TuCtx, b: { id?: string | null; name: string; grade?: string | null; school?: string | null; phone?: string | null; parent_name?: string | null; parent_phone?: string | null; notes?: string | null; status?: 'active' | 'left'; groups?: string[] }): Promise<any> {
  let s: any;
  if (b.id) {
    s = await row<any>(c, `UPDATE tu_students SET name=$3, grade=$4, school=$5, phone=$6, parent_name=$7, parent_phone=$8, notes=$9, status=coalesce($10, status) WHERE tenant_id=$1 AND id=$2 RETURNING *`,
      [ctx.tenantId, b.id, b.name, b.grade ?? null, b.school ?? null, b.phone ?? null, b.parent_name ?? null, b.parent_phone ?? null, b.notes ?? null, b.status ?? null]);
    if (!s) throw errors.notFound('Student');
  } else {
    const code = `ST-${String(await nextCounter(c, ctx.tenantId, 'tu_student')).padStart(5, '0')}`;
    s = await row<any>(c, `INSERT INTO tu_students (tenant_id, code, name, grade, school, phone, parent_name, parent_phone, notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [ctx.tenantId, code, b.name, b.grade ?? null, b.school ?? null, b.phone ?? null, b.parent_name ?? null, b.parent_phone ?? null, b.notes ?? null]);
    await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'tutoring.student', target: { type: 'tu_student', id: s.id, label: `${code} ${b.name}` } });
  }
  for (const g of b.groups || []) await enroll(c, ctx, s.id, g);
  return s;
}
export async function enroll(c: PoolClient, ctx: TuCtx, studentId: string, groupId: string, fee?: number | null): Promise<void> {
  const g = await row<any>(c, `SELECT g.id, g.capacity, (SELECT count(*)::int FROM tu_enrollments e WHERE e.tenant_id=g.tenant_id AND e.group_id=g.id AND e.status='active' AND e.student_id<>$3) AS n
      FROM tu_groups g WHERE g.tenant_id=$1 AND g.id=$2 AND g.status='active'`, [ctx.tenantId, groupId, studentId]);
  if (!g) throw errors.notFound('Group');
  if (g.capacity && g.n >= g.capacity) throw errors.state('The group is full', 'المجموعة كاملة');
  await c.query(`INSERT INTO tu_enrollments (tenant_id, student_id, group_id, fee) VALUES ($1,$2,$3,$4)
      ON CONFLICT (tenant_id, student_id, group_id) DO UPDATE SET status='active', fee=coalesce(EXCLUDED.fee, tu_enrollments.fee)`, [ctx.tenantId, studentId, groupId, fee ?? null]);
}

/* ---------------------------------------------------------------- attendance */

/**
 * The card at the door: the student by code, marked present in the group meeting now — the one whose time window (from
 * half an hour before it starts to its end) holds this minute — or in the group asked for. Twice is still once.
 * Says whether this month is paid, so the desk can ask.
 */
export async function scan(c: PoolClient, ctx: TuCtx, code: string, groupId?: string | null, at = new Date()): Promise<any> {
  const st = await row<any>(c, `SELECT * FROM tu_students WHERE tenant_id=$1 AND upper(code)=upper($2)`, [ctx.tenantId, code.trim()]);
  if (!st) throw errors.notFound('Student');
  if (st.status !== 'active') throw errors.state('Left the centre', `${st.name} مش مشترك دلوقتي`);
  const now = localNow(ctx.timezone, at);
  const mine = (await rows<any>(c, `SELECT g.* FROM tu_enrollments e JOIN tu_groups g ON g.id=e.group_id AND g.tenant_id=e.tenant_id WHERE e.tenant_id=$1 AND e.student_id=$2 AND e.status='active' AND g.status='active'`, [ctx.tenantId, st.id])).map(groupOut);
  let g = groupId ? mine.find((x) => x.id === groupId) : null;
  if (groupId && !g) throw errors.state('Not in this group', `${st.name} مش في المجموعة دي`);
  if (!g) {
    const today = mine.filter((x) => x.days.includes(now.dow));
    g = today.find((x) => now.minutes >= minutesOf(x.starts_at) - 30 && now.minutes <= minutesOf(x.starts_at) + x.minutes) || null;
    if (!g) throw errors.state('No group now', today.length ? `${st.name} مجموعته النهارده الساعة ${today.map((x) => x.starts_at).join(' و')}` : `${st.name} مالوش مجموعة النهارده`);
  }
  const ins = await row<any>(c, `INSERT INTO tu_attendance (tenant_id, group_id, student_id, on_date, how, by_label) VALUES ($1,$2,$3,$4,'card',$5) ON CONFLICT DO NOTHING RETURNING id`, [ctx.tenantId, g.id, st.id, now.date, ctx.userLabel]);
  const paid = await row(c, `SELECT 1 FROM tu_fees WHERE tenant_id=$1 AND student_id=$2 AND group_id=$3 AND month=$4`, [ctx.tenantId, st.id, g.id, now.month]);
  return { student: st, group: g, date: now.date, already: !ins, paid: !!paid, month: now.month };
}
export async function markByHand(c: PoolClient, ctx: TuCtx, groupId: string, studentId: string, date: string, present: boolean): Promise<void> {
  if (!(await row(c, `SELECT 1 FROM tu_enrollments WHERE tenant_id=$1 AND group_id=$2 AND student_id=$3`, [ctx.tenantId, groupId, studentId]))) throw errors.state('Not in this group', 'الطالب مش في المجموعة دي');
  if (present) await c.query(`INSERT INTO tu_attendance (tenant_id, group_id, student_id, on_date, how, by_label) VALUES ($1,$2,$3,$4,'hand',$5) ON CONFLICT DO NOTHING`, [ctx.tenantId, groupId, studentId, date, ctx.userLabel]);
  else await c.query(`DELETE FROM tu_attendance WHERE tenant_id=$1 AND group_id=$2 AND student_id=$3 AND on_date=$4`, [ctx.tenantId, groupId, studentId, date]);
}
/** A group's students on a day: present (and when) or absent. */
export async function roll(c: PoolClient, tenantId: string, groupId: string, date: string): Promise<any[]> {
  return rows<any>(c, `SELECT s.id, s.code, s.name, s.parent_name, s.parent_phone, a.at AS present_at, a.how
      FROM tu_enrollments e JOIN tu_students s ON s.id=e.student_id AND s.tenant_id=e.tenant_id
      LEFT JOIN tu_attendance a ON a.tenant_id=e.tenant_id AND a.group_id=e.group_id AND a.student_id=e.student_id AND a.on_date=$3::date
     WHERE e.tenant_id=$1 AND e.group_id=$2 AND e.status='active' AND s.status='active' ORDER BY s.name`, [tenantId, groupId, date]);
}
/** The parents of the day's absentees hear it on WhatsApp — once per student per group per day. */
export async function notifyAbsent(c: PoolClient, ctx: TuCtx, groupId: string, date: string): Promise<{ queued: number; no_phone: number }> {
  const g = await row<any>(c, `SELECT * FROM tu_groups WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, groupId]);
  if (!g) throw errors.notFound('Group');
  let queued = 0, noPhone = 0;
  for (const s of (await roll(c, ctx.tenantId, groupId, date)).filter((x) => !x.present_at)) {
    if (!s.parent_phone) { noPhone++; continue; }
    const r = await queueMessage(c, ctx.tenantId, { event: 'tutor_absent', phone: s.parent_phone, label: s.parent_name || s.name, vars: { student: s.name, group: g.name, date },
      docType: 'tu_group', docId: groupId, dedupeKey: `tu_absent:${s.id}:${groupId}:${date}`, createdBy: ctx.userId, createdLabel: ctx.userLabel });
    if (r.ok) queued++;
  }
  return { queued, no_phone: noPhone };
}

/* ---------------------------------------------------------------- fees */

/** What a month owes, per enrolled student and group: their own fee or the group's; paid or not. */
export async function feesOf(c: PoolClient, tenantId: string, month: string, groupId?: string | null): Promise<any[]> {
  return (await rows<any>(c, `SELECT s.id AS student_id, s.code, s.name, s.parent_phone, g.id AS group_id, g.name AS group_name, coalesce(e.fee, g.monthly_fee) AS amount,
        f.id AS fee_id, f.amount AS paid_amount, f.paid_at, f.method
      FROM tu_enrollments e JOIN tu_students s ON s.id=e.student_id AND s.tenant_id=e.tenant_id JOIN tu_groups g ON g.id=e.group_id AND g.tenant_id=e.tenant_id
      LEFT JOIN tu_fees f ON f.tenant_id=e.tenant_id AND f.student_id=e.student_id AND f.group_id=e.group_id AND f.month=$2
     WHERE e.tenant_id=$1 AND e.status='active' AND s.status='active' AND g.status='active' AND ($3::uuid IS NULL OR g.id=$3) ORDER BY (f.id IS NOT NULL), g.name, s.name`, [tenantId, month, groupId ?? null]))
    .map((x) => ({ ...x, amount: num(x.amount), paid_amount: x.paid_amount == null ? null : num(x.paid_amount), paid: !!x.fee_id }));
}
/** A month's fee into the drawer as an invoice; once per student, group and month. */
export async function collectFee(c: PoolClient, ctx: TuCtx, pos: PosCtx, b: { student_id: string; group_id: string; month: string; method: Method }): Promise<any> {
  const e = await row<any>(c, `SELECT s.name, s.code, g.name AS group_name, coalesce(e.fee, g.monthly_fee) AS amount FROM tu_enrollments e JOIN tu_students s ON s.id=e.student_id AND s.tenant_id=e.tenant_id JOIN tu_groups g ON g.id=e.group_id AND g.tenant_id=e.tenant_id
      WHERE e.tenant_id=$1 AND e.student_id=$2 AND e.group_id=$3`, [ctx.tenantId, b.student_id, b.group_id]);
  if (!e) throw errors.state('Not in this group', 'الطالب مش في المجموعة دي');
  if (await row(c, `SELECT 1 FROM tu_fees WHERE tenant_id=$1 AND student_id=$2 AND group_id=$3 AND month=$4`, [ctx.tenantId, b.student_id, b.group_id, b.month])) throw errors.state('Already paid', `اشتراك ${b.month} اتدفع قبل كده`);
  const amount = num(e.amount);
  let sale: any = null;
  if (amount > 0) {
    const variant = await serviceVariant(c, ctx.tenantId, '__tutor_fee', 'اشتراك شهري');
    sale = await settle(c, pos, { variantId: variant, amount, note: `اشتراك ${b.month} — ${e.group_name} — ${e.code} ${e.name}`, held: 0, doc: null, rest: [{ method: b.method, amount }] as any });
  }
  const f = await row<any>(c, `INSERT INTO tu_fees (tenant_id, student_id, group_id, month, amount, method, sale_id, by_label) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [ctx.tenantId, b.student_id, b.group_id, b.month, amount, b.method, sale?.id ?? null, ctx.userLabel]);
  return { fee: { ...f, amount: num(f!.amount) }, sale: sale ? { id: sale.id, code: sale.code } : null };
}

/* ---------------------------------------------------------------- grades */

export async function addGrades(c: PoolClient, ctx: TuCtx, b: { group_id: string; title: string; out_of: number; on_date?: string | null; scores: { student_id: string; score: number }[]; notify: boolean }): Promise<{ saved: number; queued: number }> {
  const g = await row<any>(c, `SELECT * FROM tu_groups WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, b.group_id]);
  if (!g) throw errors.notFound('Group');
  const date = b.on_date || localNow(ctx.timezone).date;
  let saved = 0, queued = 0;
  for (const sc of b.scores) {
    if (sc.score > b.out_of) throw errors.validation('More than the full mark', `فيه درجة أكبر من النهاية (${b.out_of})`);
    const s = await row<any>(c, `SELECT s.* FROM tu_enrollments e JOIN tu_students s ON s.id=e.student_id AND s.tenant_id=e.tenant_id WHERE e.tenant_id=$1 AND e.group_id=$2 AND e.student_id=$3`, [ctx.tenantId, b.group_id, sc.student_id]);
    if (!s) throw errors.state('Not in this group', 'فيه طالب مش في المجموعة دي');
    await c.query(`INSERT INTO tu_grades (tenant_id, group_id, student_id, title, score, out_of, on_date, by_label) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [ctx.tenantId, b.group_id, sc.student_id, b.title, sc.score, b.out_of, date, ctx.userLabel]);
    saved++;
    if (b.notify && s.parent_phone) {
      const r = await queueMessage(c, ctx.tenantId, { event: 'tutor_grade', phone: s.parent_phone, label: s.parent_name || s.name, vars: { student: s.name, group: g.name, test: b.title, score: `${sc.score} / ${b.out_of}` },
        docType: 'tu_group', docId: b.group_id, dedupeKey: `tu_grade:${s.id}:${b.group_id}:${b.title}:${date}`, createdBy: ctx.userId, createdLabel: ctx.userLabel });
      if (r.ok) queued++;
    }
  }
  return { saved, queued };
}

/* ---------------------------------------------------------------- teachers' shares */

/** Each teacher's month: their groups' fees collected, their share, and whether it was paid. */
export async function settlement(c: PoolClient, tenantId: string, month: string): Promise<any[]> {
  return (await rows<any>(c, `SELECT t.id, t.name, t.phone, t.share_pct, coalesce(sum(f.amount), 0) AS fees, count(f.id)::int AS paid_fees,
        (SELECT row_to_json(p) FROM (SELECT amount, method, paid_at FROM tu_payouts p WHERE p.tenant_id=t.tenant_id AND p.teacher_id=t.id AND p.month=$2) p) AS payout
      FROM tu_teachers t LEFT JOIN tu_groups g ON g.teacher_id=t.id AND g.tenant_id=t.tenant_id LEFT JOIN tu_fees f ON f.group_id=g.id AND f.tenant_id=g.tenant_id AND f.month=$2
     WHERE t.tenant_id=$1 AND t.status='active' GROUP BY t.id ORDER BY t.name`, [tenantId, month]))
    .map((x) => ({ ...x, share_pct: num(x.share_pct), fees: num(x.fees), share: r2(num(x.fees) * num(x.share_pct) / 100), payout: x.payout ? { ...x.payout, amount: num(x.payout.amount) } : null }));
}
export async function payTeacher(c: PoolClient, ctx: TuCtx, b: { teacher_id: string; month: string; method: Method; shift_id?: string | null }): Promise<any> {
  const s = (await settlement(c, ctx.tenantId, b.month)).find((x) => x.id === b.teacher_id);
  if (!s) throw errors.notFound('Teacher');
  if (s.payout) throw errors.state('Already paid', `حساب ${b.month} اتصرف قبل كده`);
  if (s.share > 0) await payOut(c, ctx, { amount: s.share, method: b.method, shift_id: b.shift_id, reason: `نسبة ${s.name} عن ${b.month}` });
  const p = await row<any>(c, `INSERT INTO tu_payouts (tenant_id, teacher_id, month, fees, share_pct, amount, method, by_label) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [ctx.tenantId, b.teacher_id, b.month, s.fees, s.share_pct, s.share, b.method, ctx.userLabel]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'tutoring.payout', target: { type: 'tu_teacher', id: b.teacher_id, label: s.name }, after: { month: b.month, amount: s.share } });
  return { ...p, amount: num(p!.amount) };
}
