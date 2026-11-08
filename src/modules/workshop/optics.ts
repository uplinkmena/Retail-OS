import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { auditIn } from '../../platform/audit';
import { num } from '../inventory/service';
import { createProfile, type TlCtx } from './tailor';

/**
 * The optics shop's side of the job engine (docs/OPTICS.md): every eye test of every person a customer brings. The newest
 * test is the one glasses are made to; what changed since the one before is said out loud («اليمين زاد ربع»).
 * Spheres and cylinders in quarter steps, axes in whole degrees 0–180, add 0.75–4, PD in millimetres.
 */

export type Rx = { od_sph?: number | null; od_cyl?: number | null; od_axis?: number | null; od_add?: number | null; os_sph?: number | null; os_cyl?: number | null; os_axis?: number | null; os_add?: number | null; pd?: number | null };
const quarter = (v: any, min: number, max: number): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(',', '.'));
  if (!Number.isFinite(n)) throw errors.validation('Not a number', 'رقم المقاس مش صحيح');
  if (n < min || n > max) throw errors.validation('Out of range', `المقاس ${n} برة المعقول (${min} لـ ${max})`);
  return Math.round(n * 4) / 4;
};
const axis = (v: any): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n < 0 || n > 180) throw errors.validation('Axis 0–180', 'المحور من 0 لـ 180');
  return n;
};
/** A prescription cleaned the way an optician writes it; a cylinder needs its axis. */
export function cleanRx(r: any): Rx {
  const out: Rx = {
    od_sph: quarter(r.od_sph, -25, 25), od_cyl: quarter(r.od_cyl, -10, 10), od_axis: axis(r.od_axis), od_add: quarter(r.od_add, 0, 4),
    os_sph: quarter(r.os_sph, -25, 25), os_cyl: quarter(r.os_cyl, -10, 10), os_axis: axis(r.os_axis), os_add: quarter(r.os_add, 0, 4),
    pd: r.pd === null || r.pd === undefined || r.pd === '' ? null : Math.round(Number(r.pd) * 2) / 2,
  };
  if (out.pd != null && (!Number.isFinite(out.pd) || out.pd < 40 || out.pd > 85)) throw errors.validation('PD 40–85', 'المسافة بين العينين من 40 لـ 85 مم');
  if (out.od_cyl && out.od_axis == null) throw errors.validation('Right axis missing', 'العين اليمين فيها انحراف (Cyl) من غير محور');
  if (out.os_cyl && out.os_axis == null) throw errors.validation('Left axis missing', 'العين الشمال فيها انحراف (Cyl) من غير محور');
  if ([out.od_sph, out.od_cyl, out.os_sph, out.os_cyl, out.od_add, out.os_add].every((x) => x == null || x === 0) && out.pd == null) throw errors.validation('Empty test', 'اكتب مقاس عين واحدة على الأقل');
  return out;
}
const N = (v: any) => (v === null || v === undefined ? null : num(v));
export const examOut = (e: any) => e && ({ id: Number(e.id), profile_id: e.profile_id, od_sph: N(e.od_sph), od_cyl: N(e.od_cyl), od_axis: e.od_axis, od_add: N(e.od_add), os_sph: N(e.os_sph), os_cyl: N(e.os_cyl), os_axis: e.os_axis, os_add: N(e.os_add),
  pd: N(e.pd), use: e.use, source: e.source, doctor: e.doctor, notes: e.notes, job_id: e.job_id, by_label: e.by_label, at: e.at });
/** What changed in each eye's sphere and cylinder since the test before: {od_sph: -0.25, os_cyl: -0.5}. */
export function rxDiff(now: any, before: any): Record<string, number> {
  const d: Record<string, number> = {};
  if (!before) return d;
  for (const k of ['od_sph', 'od_cyl', 'os_sph', 'os_cyl', 'od_add', 'os_add']) if (now[k] != null && before[k] != null && now[k] !== before[k]) d[k] = Math.round((now[k] - before[k]) * 100) / 100;
  return d;
}

export async function addExam(c: PoolClient, ctx: TlCtx, profileId: string, r: any, extra: { use?: 'distance' | 'near' | 'both'; source?: 'shop' | 'doctor'; doctor?: string | null; notes?: string | null; job_id?: string | null } = {}): Promise<any> {
  const p = await row<any>(c, `SELECT id, person FROM tl_profiles WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, profileId]);
  if (!p) throw errors.notFound('Person');
  const rx = cleanRx(r);
  const e = await row<any>(c, `INSERT INTO op_exams (tenant_id, profile_id, od_sph, od_cyl, od_axis, od_add, os_sph, os_cyl, os_axis, os_add, pd, use, source, doctor, notes, job_id, by_label)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *`,
    [ctx.tenantId, profileId, rx.od_sph, rx.od_cyl, rx.od_axis, rx.od_add, rx.os_sph, rx.os_cyl, rx.os_axis, rx.os_add, rx.pd, extra.use || 'distance', extra.source || 'shop', extra.doctor ?? null, extra.notes ?? null, extra.job_id ?? null, ctx.userLabel]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'optics.exam', target: { type: 'tl_profile', id: profileId, label: p.person } });
  return examOut(e);
}

/** A customer's people, each with the newest test, the one before it, and what changed. */
export async function peopleOf(c: PoolClient, tenantId: string, customerId: string): Promise<any[]> {
  const ps = await rows<any>(c, `SELECT id, customer_id, person, gender, notes FROM tl_profiles WHERE tenant_id=$1 AND customer_id=$2 AND status='active' ORDER BY created_at`, [tenantId, customerId]);
  const out = [];
  for (const p of ps) {
    const es = (await rows<any>(c, `SELECT * FROM op_exams WHERE tenant_id=$1 AND profile_id=$2 ORDER BY at DESC, id DESC LIMIT 2`, [tenantId, p.id])).map(examOut);
    const n = (await row<any>(c, `SELECT count(*)::int AS n FROM op_exams WHERE tenant_id=$1 AND profile_id=$2`, [tenantId, p.id]))!.n;
    out.push({ ...p, latest: es[0] ?? null, previous: es[1] ?? null, tests: n, diff: es[0] ? rxDiff(es[0], es[1]) : {} });
  }
  return out;
}
export async function examHistory(c: PoolClient, tenantId: string, profileId: string): Promise<any[]> {
  return (await rows<any>(c, `SELECT e.*, j.code AS job_code FROM op_exams e LEFT JOIN ws_jobs j ON j.id=e.job_id AND j.tenant_id=e.tenant_id WHERE e.tenant_id=$1 AND e.profile_id=$2 ORDER BY e.at DESC, e.id DESC LIMIT 40`, [tenantId, profileId]))
    .map((e) => ({ ...examOut(e), job_code: e.job_code }));
}
/** A person for this customer (found by name, or made) with a test written at once. */
export async function personWithExam(c: PoolClient, ctx: TlCtx, b: { customer_id: string; person: string; gender?: 'male' | 'female' | 'child'; rx?: any; use?: any; source?: any; doctor?: string | null; notes?: string | null }): Promise<any> {
  const p = await createProfile(c, ctx, { customer_id: b.customer_id, person: b.person, gender: b.gender });
  const exam = b.rx ? await addExam(c, ctx, p.id, b.rx, { use: b.use, source: b.source, doctor: b.doctor, notes: b.notes }) : null;
  return { profile_id: p.id, exam };
}
