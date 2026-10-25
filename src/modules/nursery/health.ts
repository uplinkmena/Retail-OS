import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { auditIn } from '../../platform/audit';
import { NurseryCtx, localDay, localMinutes, hm, timeText, RELATION_AR } from './core';
import { appLink, tellFamily } from './notify';
import { seqCode } from './core';

/**
 * Health: the part of a nursery a parent trusts it with most.
 *
 * Medicine is given only on a parent's word that is on record (who asked, when — from the app or written at the
 * desk), on a schedule, and every dose — or a dose not given, and why — is a line nobody can change afterwards.
 * An incident is told to the family the moment it is written, and the family acknowledges it in the app.
 */

export type MedIn = { child_id: string; name: string; dose: string; times: string[]; starts_on: string; ends_on: string; instructions?: string | null; consent_person_id?: string | null; consent_label?: string | null; source?: 'staff' | 'parent_app' };

export async function addMedication(c: PoolClient, ctx: NurseryCtx, b: MedIn): Promise<any> {
  if (b.ends_on < b.starts_on) throw errors.validation('Ends before it starts', 'تاريخ النهاية قبل البداية');
  let consent = b.consent_label || null;
  if (b.consent_person_id) {
    const p = await row<any>(c, `SELECT p.name, l.relation FROM nursery_child_people l JOIN nursery_people p ON p.id=l.person_id AND p.tenant_id=l.tenant_id WHERE l.tenant_id=$1 AND l.child_id=$2 AND l.person_id=$3`, [ctx.tenantId, b.child_id, b.consent_person_id]);
    if (!p) throw errors.validation('Consent must come from the child\'s list', 'الموافقة لازم تكون من حد في قائمة الطفل');
    consent = `${p.name} (${RELATION_AR[p.relation] || p.relation})`;
  }
  if (!consent) throw errors.validation('Whose consent?', 'لازم موافقة ولي الأمر — اختار مين وافق');
  const m = await row<any>(c, `INSERT INTO nursery_medications (tenant_id, child_id, name, dose, times, starts_on, ends_on, instructions, consent_person_id, consent_label, source, created_by_label)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [ctx.tenantId, b.child_id, b.name, b.dose, [...new Set(b.times)].sort(), b.starts_on, b.ends_on, b.instructions ?? null, b.consent_person_id ?? null, consent, b.source || 'staff', ctx.userLabel]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'nursery.medication_added', target: { type: 'nursery_child', id: b.child_id }, after: { name: b.name, dose: b.dose, times: b.times, consent } });
  return m;
}

export async function stopMedication(c: PoolClient, ctx: NurseryCtx, id: string): Promise<any> {
  const m = await row<any>(c, `UPDATE nursery_medications SET status='stopped' WHERE tenant_id=$1 AND id=$2 AND status='active' RETURNING *`, [ctx.tenantId, id]);
  if (!m) throw errors.notFound('Medicine');
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'nursery.medication_stopped', target: { type: 'nursery_child', id: m.child_id }, after: { name: m.name } });
  return m;
}

/** A dose given (or not given, with why). A slot answers once a day; an extra dose has no slot. */
export async function giveDose(c: PoolClient, ctx: NurseryCtx, b: { medication_id: string; slot?: string | null; given?: boolean; note?: string | null }): Promise<any> {
  const m = await row<any>(c, `SELECT m.*, to_char(m.starts_on, 'YYYY-MM-DD') AS s_on, to_char(m.ends_on, 'YYYY-MM-DD') AS e_on, k.name AS child, k.nickname FROM nursery_medications m JOIN nursery_children k ON k.id=m.child_id AND k.tenant_id=m.tenant_id WHERE m.tenant_id=$1 AND m.id=$2 FOR UPDATE OF m`, [ctx.tenantId, b.medication_id]);
  if (!m || m.status !== 'active') throw errors.notFound('Medicine');
  const day = localDay(ctx.timezone);
  if (day < m.s_on || day > m.e_on) throw errors.state('Not today', 'الدوا ده مش مكتوب للنهارده');
  if (b.slot) {
    if (!(m.times || []).includes(b.slot)) throw errors.validation('Not one of its times', 'الميعاد ده مش من مواعيد الدوا');
    const done = await row(c, `SELECT 1 FROM nursery_med_doses WHERE tenant_id=$1 AND medication_id=$2 AND slot=$3 AND (at AT TIME ZONE $4)::date = $5::date`, [ctx.tenantId, m.id, b.slot, ctx.timezone, day]);
    if (done) throw errors.state('Already recorded', 'الجرعة دي اتسجّلت بالفعل النهارده');
  }
  const given = b.given !== false;
  if (!given && !b.note) throw errors.validation('Why not given?', 'اكتب ليه الجرعة ماتدّتش');
  const r = await row<any>(c, `INSERT INTO nursery_med_doses (tenant_id, medication_id, child_id, slot, given, note, by_id, by_label) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [ctx.tenantId, m.id, m.child_id, b.slot ?? null, given, b.note ?? null, ctx.userId, ctx.userLabel]);
  if (given) await tellFamily(c, ctx.tenantId, m.child_id, { event: 'nursery_medicine', vars: { child: m.nickname || m.child, medicine: m.name, dose: m.dose, time: timeText(new Date(), ctx.timezone) }, dedupe: `nmed:${r!.id}` });
  return r;
}

/** Doses due today across the nursery (or one room), each with whether it is done, late, or still to come. */
export async function dosesDue(c: PoolClient, ctx: NurseryCtx, roomId: string | null = null): Promise<any[]> {
  const day = localDay(ctx.timezone); const now = localMinutes(ctx.timezone);
  const meds = await rows<any>(c, `SELECT m.id, m.child_id, m.name, m.dose, m.times, m.instructions, k.name AS child, k.nickname, k.room_id, k.photo_media_id
      FROM nursery_medications m JOIN nursery_children k ON k.id=m.child_id AND k.tenant_id=m.tenant_id
     WHERE m.tenant_id=$1 AND m.status='active' AND $2::date BETWEEN m.starts_on AND m.ends_on AND k.status='enrolled' AND ($3::uuid IS NULL OR k.room_id=$3)`, [ctx.tenantId, day, roomId]);
  const done = await rows<any>(c, `SELECT medication_id, slot, given, by_label, at, note FROM nursery_med_doses WHERE tenant_id=$1 AND (at AT TIME ZONE $2)::date = $3::date AND slot IS NOT NULL`, [ctx.tenantId, ctx.timezone, day]);
  const out: any[] = [];
  for (const m of meds) for (const slot of m.times || []) {
    const d = done.find((x) => x.medication_id === m.id && x.slot === slot);
    out.push({ medication_id: m.id, child_id: m.child_id, child: m.nickname || m.child, photo_media_id: m.photo_media_id, room_id: m.room_id, name: m.name, dose: m.dose, instructions: m.instructions, slot,
      state: d ? (d.given ? 'given' : 'skipped') : hm(slot) + 30 < now ? 'late' : hm(slot) <= now + 30 ? 'due' : 'later', by: d?.by_label ?? null, at: d?.at ?? null, note: d?.note ?? null });
  }
  return out.sort((a, b) => a.slot.localeCompare(b.slot));
}

/* ------------------------------------------------------------------ incidents */

export type IncidentIn = { child_id: string; kind: string; severity: 'minor' | 'moderate' | 'serious'; description: string; action_taken: string; witness?: string | null; at?: string | null };

/** Written, numbered, and told to the family in the same transaction — an incident is never «we'll mention it later». */
export async function recordIncident(c: PoolClient, ctx: NurseryCtx, b: IncidentIn): Promise<any> {
  const k = await row<any>(c, `SELECT id, name, nickname FROM nursery_children WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, b.child_id]);
  if (!k) throw errors.notFound('Child');
  const code = await seqCode(c, ctx.tenantId, 'nursery_incident', 'INC', 5);
  const inc = await row<any>(c, `INSERT INTO nursery_incidents (tenant_id, code, child_id, at, kind, severity, description, action_taken, witness, by_id, by_label)
    VALUES ($1,$2,$3,coalesce($4::timestamptz, now()),$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [ctx.tenantId, code, k.id, b.at ?? null, b.kind, b.severity, b.description, b.action_taken, b.witness ?? null, ctx.userId, ctx.userLabel]);
  const sent = await tellFamily(c, ctx.tenantId, k.id, { event: 'nursery_incident', vars: { child: k.nickname || k.name, what: b.description, action: b.action_taken, link: await appLink(c, ctx.tenantId) }, dedupe: `ninc:${inc!.id}`, docType: 'nursery_incident', docId: inc!.id, docCode: code });
  if (sent) await c.query(`UPDATE nursery_incidents SET parent_told_at=now() WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, inc!.id]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'nursery.incident_recorded', target: { type: 'nursery_incident', id: inc!.id, label: code }, after: { child: k.name, kind: b.kind, severity: b.severity } });
  return { ...inc, parent_told: sent > 0 };
}

/** The family says they have read it — once; their comment is kept beside it. */
export async function acknowledgeIncident(c: PoolClient, tenantId: string, id: string, by: string, comment: string | null): Promise<any> {
  const r = await row<any>(c, `UPDATE nursery_incidents SET parent_ack_at=now(), parent_ack_label=$3, parent_comment=$4 WHERE tenant_id=$1 AND id=$2 AND parent_ack_at IS NULL RETURNING *`, [tenantId, id, by, comment]);
  if (!r) throw errors.state('Already acknowledged', 'اتأكدت قبل كده');
  return r;
}
