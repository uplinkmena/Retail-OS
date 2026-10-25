import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { auditIn } from '../../platform/audit';
import { sha256 } from '../../platform/crypto';
import { m2 } from '../pos/service';
import { NurseryCtx, allergyLine, expectedOn, hm, localDay, localMinutes, timeText, RELATION_AR } from './core';
import { tellFamily, tellOwners } from './notify';

/**
 * The gate. Coming in is easy; going out is the one act in a nursery that must never go wrong: a child leaves
 * only with a person on that child's list who may collect them. Anyone else is refused — and the refusal is
 * written down and the owner is told, in the same breath, so it cannot be quietly retried until it works.
 */

const today = (ctx: NurseryCtx) => localDay(ctx.timezone);

async function gateLog(c: PoolClient, ctx: NurseryCtx, e: { branch_id?: string | null; child_id: string; kind: string; person_id?: string | null; person_label?: string | null; reason?: string | null }) {
  await c.query(`INSERT INTO nursery_gate_log (tenant_id, branch_id, child_id, kind, person_id, person_label, reason, by_id, by_label) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [ctx.tenantId, e.branch_id ?? null, e.child_id, e.kind, e.person_id ?? null, e.person_label ?? null, e.reason ?? null, ctx.userId, ctx.userLabel]);
}

async function lockChild(c: PoolClient, ctx: NurseryCtx, childId: string): Promise<any> {
  const k = await row<any>(c, `SELECT * FROM nursery_children WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, childId]);
  if (!k) throw errors.notFound('Child');
  return k;
}

const personLabel = (p: any) => (p ? `${p.name}${p.relation ? ` (${RELATION_AR[p.relation] || p.relation})` : ''}` : null);

/* ------------------------------------------------------------------ in */

export async function checkIn(c: PoolClient, ctx: NurseryCtx, input: { child_id: string; person_id?: string | null; note?: string | null }): Promise<any> {
  const k = await lockChild(c, ctx, input.child_id);
  if (k.status !== 'enrolled') throw errors.state('Not enrolled', `«${k.name}» مش مسجّل حاليًا في الحضانة`);
  const day = today(ctx);
  const a = await row<any>(c, `SELECT * FROM nursery_attendance WHERE tenant_id=$1 AND child_id=$2 AND day=$3`, [ctx.tenantId, k.id, day]);
  if (a?.status === 'present' && a.in_at && !a.out_at) throw errors.state('Already in', `«${k.name}» داخل بالفعل من ${timeText(a.in_at, ctx.timezone)}`);
  let person: any = null;
  if (input.person_id) {
    person = await row<any>(c, `SELECT p.id, p.name, l.relation FROM nursery_child_people l JOIN nursery_people p ON p.id=l.person_id AND p.tenant_id=l.tenant_id WHERE l.tenant_id=$1 AND l.child_id=$2 AND l.person_id=$3`, [ctx.tenantId, k.id, input.person_id]);
  }
  const label = personLabel(person);
  await c.query(`INSERT INTO nursery_attendance (tenant_id, child_id, day, room_id, status, in_at, in_by_label, dropped_by_person_id, dropped_by_label)
      VALUES ($1,$2,$3,$4,'present', now(), $5, $6, $7)
    ON CONFLICT (tenant_id, child_id, day) DO UPDATE SET status='present', in_at=now(), in_by_label=$5, dropped_by_person_id=$6, dropped_by_label=$7, out_at=NULL, out_by_label=NULL, picked_by_person_id=NULL, picked_by_label=NULL, room_id=$4`,
    [ctx.tenantId, k.id, day, k.room_id, ctx.userLabel, person?.id ?? null, label]);
  await gateLog(c, ctx, { branch_id: k.branch_id, child_id: k.id, kind: 'in', person_id: person?.id, person_label: label, reason: input.note ?? null });
  if (ctx.settings.notify_in) {
    await tellFamily(c, ctx.tenantId, k.id, { event: 'nursery_checked_in', vars: { child: k.nickname || k.name, time: timeText(new Date(), ctx.timezone), person: label || '' }, dedupe: `nin:${k.id}:${Date.now()}` });
  }
  const meds = await rows<any>(c, `SELECT name, dose, times FROM nursery_medications WHERE tenant_id=$1 AND child_id=$2 AND status='active' AND $3::date BETWEEN starts_on AND ends_on`, [ctx.tenantId, k.id, day]);
  return { ok: true, child: { id: k.id, code: k.code, name: k.name, allergies: k.allergies, allergy_line: allergyLine(k.allergies) }, medicine_today: meds };
}

/* ------------------------------------------------------------------ out */

export type CheckOutIn = { child_id: string; person_id?: string | null; pass?: string | null; override_reason?: string | null; may_override?: boolean };
export type CheckOutResult =
  | { ok: true; person: string; late_minutes: number; late_fee: number }
  | { ok: false; refused: true; reason: string; person: string | null };

/**
 * Hands a child over. The person is the one whose pass was scanned (a P- code, or the token behind a pass
 * link) or the one picked from the child's list on screen — and either way must be on this child's list, may
 * collect, and not be blocked. A manager may override, with a reason the audit log keeps forever.
 */
export async function checkOut(c: PoolClient, ctx: NurseryCtx, input: CheckOutIn): Promise<CheckOutResult> {
  const k = await lockChild(c, ctx, input.child_id);
  const day = today(ctx);
  const a = await row<any>(c, `SELECT * FROM nursery_attendance WHERE tenant_id=$1 AND child_id=$2 AND day=$3 FOR UPDATE`, [ctx.tenantId, k.id, day]);
  if (!a || a.status !== 'present' || !a.in_at) throw errors.state('Not in', `«${k.name}» مش متسجّل دخوله النهارده`);
  if (a.out_at) throw errors.state('Already out', `«${k.name}» اتسلّم بالفعل الساعة ${timeText(a.out_at, ctx.timezone)} لـ ${a.picked_by_label || ''}`);

  // who is standing at the gate
  let who: any = null;
  const pass = (input.pass || '').trim();
  if (pass) {
    const code = /^p-?\d{6}$/i.test(pass) ? `P-${pass.replace(/\D/g, '')}` : null;
    who = await row<any>(c, code ? `SELECT id, name, status FROM nursery_people WHERE tenant_id=$1 AND pass_code=$2` : `SELECT id, name, status FROM nursery_people WHERE tenant_id=$1 AND pass_token_hash=$2`,
      [ctx.tenantId, code || sha256(pass.replace(/^.*\/pass\//, ''))]);
  } else if (input.person_id) {
    who = await row<any>(c, `SELECT id, name, status FROM nursery_people WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, input.person_id]);
  } else if (!input.override_reason) {
    throw errors.validation('Who is collecting?', 'اختار مين اللي بيستلم، أو امسح تصريح الاستلام بتاعه');
  }
  const link = who ? await row<any>(c, `SELECT relation, can_pickup FROM nursery_child_people WHERE tenant_id=$1 AND child_id=$2 AND person_id=$3`, [ctx.tenantId, k.id, who.id]) : null;
  const allowed = !!who && who.status === 'active' && !!link?.can_pickup;
  const label = who ? personLabel({ ...who, relation: link?.relation }) : (pass ? `تصريح غير معروف (${pass.slice(0, 12)})` : null);

  if (!allowed) {
    const reason = !who ? (pass ? 'التصريح ده مش من الحضانة' : 'مفيش شخص محدد')
      : who.status !== 'active' ? 'الشخص ده موقوف من الاستلام'
      : !link ? 'الشخص ده مش في قائمة الطفل'
      : 'الشخص ده مش مسموح له يستلم الطفل';
    if (!(input.override_reason && input.may_override)) {
      await gateLog(c, ctx, { branch_id: k.branch_id, child_id: k.id, kind: 'refused', person_id: who?.id ?? null, person_label: label, reason });
      await tellOwners(c, ctx.tenantId, 'nursery_pickup_refused', { child: k.name, person: label || 'شخص مجهول', by: ctx.userLabel, time: timeText(new Date(), ctx.timezone) },
        `nref:${k.id}:${Date.now()}`, { title: `اترفض تسليم ${k.name}`, body: `${label || 'شخص مجهول'} — ${reason}`, link: `/children/${k.id}` });
      return { ok: false, refused: true, reason, person: label };
    }
    await gateLog(c, ctx, { branch_id: k.branch_id, child_id: k.id, kind: 'override', person_id: who?.id ?? null, person_label: label, reason: input.override_reason });
    await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'nursery.pickup_override', target: { type: 'nursery_child', id: k.id, label: k.name }, reason: input.override_reason, after: { person: label, why_not: reason } });
    await tellOwners(c, ctx.tenantId, 'nursery_pickup_refused', { child: k.name, person: `${label || 'شخص'} — اتسلّم باستثناء: ${input.override_reason}`, by: ctx.userLabel, time: timeText(new Date(), ctx.timezone) },
      `nover:${k.id}:${day}`, { title: `تسليم ${k.name} باستثناء`, body: `${label || ''} — ${input.override_reason}`, link: `/children/${k.id}` });
  }

  // late: past the hour the child's program is due out, after the grace
  const due = hm(k.program === 'half' ? ctx.settings.half_day_until : ctx.settings.closes_at);
  const lateMin = Math.max(0, localMinutes(ctx.timezone) - due - ctx.settings.late_grace_minutes);
  let fee = 0;
  if (lateMin > 0 && ctx.settings.late_fee > 0) {
    fee = m2(Math.ceil(lateMin / Math.max(1, ctx.settings.late_block_minutes)) * ctx.settings.late_fee);
    await c.query(`INSERT INTO nursery_charges (tenant_id, child_id, kind, name, amount, day, by_label) VALUES ($1,$2,'late',$3,$4,$5,$6) ON CONFLICT (tenant_id, child_id, day) WHERE kind = 'late' DO NOTHING`,
      [ctx.tenantId, k.id, `تأخير استلام ${lateMin} دقيقة (${day})`, fee, day, ctx.userLabel]);
  }
  await c.query(`UPDATE nursery_attendance SET out_at=now(), out_by_label=$4, picked_by_person_id=$5, picked_by_label=$6, late_minutes=$7 WHERE tenant_id=$1 AND child_id=$2 AND day=$3`,
    [ctx.tenantId, k.id, day, ctx.userLabel, who?.id ?? null, label, lateMin]);
  if (allowed) await gateLog(c, ctx, { branch_id: k.branch_id, child_id: k.id, kind: 'out', person_id: who.id, person_label: label });
  if (ctx.settings.notify_out) {
    await tellFamily(c, ctx.tenantId, k.id, { event: 'nursery_checked_out', vars: { child: k.nickname || k.name, time: timeText(new Date(), ctx.timezone), person: label || '' }, dedupe: `nout:${k.id}:${day}` });
  }
  return { ok: true, person: label || '', late_minutes: lateMin, late_fee: fee };
}

/* ------------------------------------------------------------------ absences */

/** «مش جاي النهارده»: from the parent's app or the desk. A child already in cannot be excused. */
export async function excuse(c: PoolClient, ctx: NurseryCtx, input: { child_id: string; day: string; reason: string; by: 'parent' | 'staff' }): Promise<any> {
  const k = await lockChild(c, ctx, input.child_id);
  if (input.day < today(ctx)) throw errors.validation('That day has passed', 'اليوم ده عدّى');
  const a = await row<any>(c, `SELECT status, in_at FROM nursery_attendance WHERE tenant_id=$1 AND child_id=$2 AND day=$3`, [ctx.tenantId, k.id, input.day]);
  if (a?.status === 'present' && a.in_at) throw errors.state('Already in', `«${k.name}» دخل بالفعل النهارده`);
  await c.query(`INSERT INTO nursery_attendance (tenant_id, child_id, day, room_id, status, excuse, excused_by) VALUES ($1,$2,$3,$4,'excused',$5,$6)
    ON CONFLICT (tenant_id, child_id, day) DO UPDATE SET status='excused', excuse=$5, excused_by=$6`, [ctx.tenantId, k.id, input.day, k.room_id, input.reason, input.by]);
  await gateLog(c, ctx, { branch_id: k.branch_id, child_id: k.id, kind: 'excused', reason: `${input.day}: ${input.reason}` });
  return { ok: true };
}

/** The gate pressed the wrong child: the last move of the day is undone within 30 minutes, and the undo is logged. */
export async function undoLast(c: PoolClient, ctx: NurseryCtx, childId: string): Promise<any> {
  const k = await lockChild(c, ctx, childId);
  const day = today(ctx);
  const a = await row<any>(c, `SELECT * FROM nursery_attendance WHERE tenant_id=$1 AND child_id=$2 AND day=$3 FOR UPDATE`, [ctx.tenantId, k.id, day]);
  if (!a || a.status !== 'present') throw errors.state('Nothing to undo', 'مفيش حاجة تترجع');
  const last = a.out_at || a.in_at;
  if (Date.now() - new Date(last).getTime() > 30 * 60000) throw errors.state('Too late to undo', 'عدّى أكتر من نص ساعة — اطلب من المدير يصحّح');
  if (a.out_at) {
    await c.query(`UPDATE nursery_attendance SET out_at=NULL, out_by_label=NULL, picked_by_person_id=NULL, picked_by_label=NULL, late_minutes=0 WHERE tenant_id=$1 AND child_id=$2 AND day=$3`, [ctx.tenantId, k.id, day]);
    await c.query(`DELETE FROM nursery_charges WHERE tenant_id=$1 AND child_id=$2 AND day=$3 AND kind='late' AND status='pending'`, [ctx.tenantId, k.id, day]);
  } else {
    await c.query(`DELETE FROM nursery_attendance WHERE tenant_id=$1 AND child_id=$2 AND day=$3`, [ctx.tenantId, k.id, day]);
  }
  await gateLog(c, ctx, { branch_id: k.branch_id, child_id: k.id, kind: 'undo', reason: a.out_at ? 'رجوع عن التسليم' : 'رجوع عن الدخول' });
  return { ok: true, undone: a.out_at ? 'out' : 'in' };
}

/* ------------------------------------------------------------------ the board */

/**
 * Today at a glance, for the gate and the home screen: every enrolled child of the branch with where they are
 * (expected, in, gone home, excused, absent), the rooms with how many are in against how many teachers, and
 * what the gate must not miss — severe allergies and medicine due today.
 */
export async function board(c: PoolClient, ctx: NurseryCtx, branchId: string | null, day = today(ctx)): Promise<any> {
  const kids = await rows<any>(c, `SELECT k.id, k.code, k.name, k.nickname, k.photo_media_id, k.room_id, k.program, k.days, k.status, k.starts_on, k.allergies, k.branch_id,
        a.status AS att, a.in_at, a.out_at, a.picked_by_label, a.dropped_by_label, a.excuse, a.late_minutes,
        (SELECT count(*)::int FROM nursery_medications m WHERE m.tenant_id=k.tenant_id AND m.child_id=k.id AND m.status='active' AND $3::date BETWEEN m.starts_on AND m.ends_on) AS meds
      FROM nursery_children k LEFT JOIN nursery_attendance a ON a.child_id=k.id AND a.tenant_id=k.tenant_id AND a.day=$3
     WHERE k.tenant_id=$1 AND k.status='enrolled' AND ($2::uuid IS NULL OR k.branch_id=$2) ORDER BY k.name`, [ctx.tenantId, branchId, day]);
  const rooms = await rows<any>(c, `SELECT r.id, r.name, r.color, r.capacity, r.ratio,
        (SELECT count(*)::int FROM nursery_staff_days s WHERE s.tenant_id=r.tenant_id AND s.room_id=r.id AND s.day=$3 AND s.out_at IS NULL) AS staff_in,
        (SELECT count(*)::int FROM nursery_room_staff s WHERE s.tenant_id=r.tenant_id AND s.room_id=r.id) AS staff_assigned
      FROM nursery_rooms r WHERE r.tenant_id=$1 AND r.status='active' AND ($2::uuid IS NULL OR r.branch_id=$2) ORDER BY r.sort, r.name`, [ctx.tenantId, branchId, day]);
  const children = kids.map((k) => {
    const state = k.att === 'present' ? (k.out_at ? 'out' : 'in') : k.att === 'excused' ? 'excused' : k.att === 'absent' ? 'absent' : expectedOn(k, day, ctx.settings) ? 'expected' : 'off';
    return { id: k.id, code: k.code, name: k.name, nickname: k.nickname, photo_media_id: k.photo_media_id, room_id: k.room_id, program: k.program, state,
      in_at: k.in_at, out_at: k.out_at, picked_by: k.picked_by_label, dropped_by: k.dropped_by_label, excuse: k.excuse, late_minutes: k.late_minutes,
      allergies: k.allergies, severe: (k.allergies || []).some((x: any) => x.severity === 'severe'), meds: k.meds };
  });
  const roomsOut = rooms.map((r) => {
    const here = children.filter((k) => k.room_id === r.id && k.state === 'in').length;
    const need = Math.ceil(here / Math.max(1, r.ratio));
    return { ...r, in: here, enrolled: children.filter((k) => k.room_id === r.id).length, need_staff: need, short: here > 0 && r.staff_in < need };
  });
  const count = (s: string) => children.filter((k) => k.state === s).length;
  return { day, children, rooms: roomsOut, totals: { in: count('in'), expected: count('expected'), out: count('out'), excused: count('excused'), absent: count('absent'), enrolled: children.length } };
}

/** Teachers on the floor: clocking in to a room counts them in that room's ratio. */
export async function staffClock(c: PoolClient, ctx: NurseryCtx, input: { user_id: string; room_id?: string | null; out?: boolean }): Promise<any> {
  const day = today(ctx);
  if (input.out) {
    const r = await row<any>(c, `UPDATE nursery_staff_days SET out_at=now() WHERE tenant_id=$1 AND user_id=$2 AND day=$3 AND out_at IS NULL RETURNING *`, [ctx.tenantId, input.user_id, day]);
    if (!r) throw errors.state('Not clocked in', 'مش مسجّلة حضور النهارده');
    return r;
  }
  return row(c, `INSERT INTO nursery_staff_days (tenant_id, user_id, day, room_id) VALUES ($1,$2,$3,$4)
    ON CONFLICT (tenant_id, user_id, day) DO UPDATE SET room_id=$4, out_at=NULL RETURNING *`, [ctx.tenantId, input.user_id, day, input.room_id ?? null]);
}
