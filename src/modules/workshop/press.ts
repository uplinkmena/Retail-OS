import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor, auditIn } from '../../platform/audit';

/**
 * The print shop's side of the job engine: proofs. A proof is a picture of the artwork — sent to the customer,
 * then approved, or sent back with what to change. A job's NEWEST proof is the one that counts, and the stage
 * after «بروفة» cannot start until it is approved (core.ts asks assertProofApproved). Every decision is kept with
 * who made it and when, so «ماوافقتش» has an answer. No import from core.ts — core imports this.
 */

/** The print trade's gate: leaving this stage forward needs an approved proof. A shop that renames it opens its own gate. */
export const PROOF_STAGE = 'بروفة';
export type PrCtx = { tenantId: string; actor: Actor; userId: string | null; userLabel: string };
export type Decision = 'approved' | 'changes';

export const proofOut = (p: any) => p && ({ id: p.id, job_id: p.job_id, version: p.version, media_id: p.media_id, note: p.note, status: p.status, sent_at: p.sent_at, decided_at: p.decided_at, decided_by: p.decided_by, decision_note: p.decision_note, created_at: p.created_at });

async function openJob(c: PoolClient, tenantId: string, jobId: string): Promise<any> {
  const j = await row<any>(c, `SELECT id, code, status, trade, customer_id, customer_label, phone, title, quote_version, total, paid, refunded, deposit_required, due_on FROM ws_jobs WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenantId, jobId]);
  if (!j) throw errors.notFound('Job');
  if (j.status === 'done' || j.status === 'cancelled') throw errors.state('Closed', 'الطلب مقفول');
  return j;
}

export async function listProofs(c: PoolClient, tenantId: string, jobId: string): Promise<any[]> {
  return (await rows<any>(c, `SELECT * FROM pr_proofs WHERE tenant_id=$1 AND job_id=$2 ORDER BY version DESC`, [tenantId, jobId])).map(proofOut);
}

/** A new version of the proof, as a draft. Whatever was still open before it is replaced; an approved one stays in the record. */
export async function addProof(c: PoolClient, ctx: PrCtx, jobId: string, input: { media_id: string; note?: string | null }): Promise<any> {
  await openJob(c, ctx.tenantId, jobId);
  const v = (await row<any>(c, `SELECT coalesce(max(version),0)+1 AS v FROM pr_proofs WHERE tenant_id=$1 AND job_id=$2`, [ctx.tenantId, jobId]))!.v;
  await c.query(`UPDATE pr_proofs SET status='replaced' WHERE tenant_id=$1 AND job_id=$2 AND status IN ('draft','sent','changes')`, [ctx.tenantId, jobId]);
  const p = await row<any>(c, `INSERT INTO pr_proofs (tenant_id, job_id, version, media_id, note, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [ctx.tenantId, jobId, v, input.media_id, input.note ?? null, ctx.userId]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'press.proof_added', target: { type: 'ws_job', id: jobId, label: `v${v}` } });
  return proofOut(p);
}

/** Marks the proof as sent (or sent again). Telling the customer is the caller's job. */
export async function markSent(c: PoolClient, ctx: PrCtx, proofId: string): Promise<{ proof: any; job: any }> {
  const p0 = await row<any>(c, `SELECT job_id FROM pr_proofs WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, proofId]);
  if (!p0) throw errors.notFound('Proof');
  const job = await openJob(c, ctx.tenantId, p0.job_id);
  const p = await row<any>(c, `UPDATE pr_proofs SET status='sent', sent_at=now() WHERE tenant_id=$1 AND id=$2 AND status IN ('draft','sent') AND media_id IS NOT NULL RETURNING *`, [ctx.tenantId, proofId]);
  if (!p) throw errors.state('Only the newest proof can be sent', 'البروفة دي اتبدّلت بنسخة أحدث، أو اتقرر فيها خلاص');
  return { proof: proofOut(p), job };
}

/**
 * The decision. The customer decides a proof that was SENT to them; staff may also record one (a customer who
 * agreed on the phone) — which then needs the words, so it can be read back later.
 */
export async function decide(c: PoolClient, ctx: PrCtx | null, tenantId: string, proofId: string, input: { decision: Decision; note?: string | null; by: 'customer' | 'staff'; customer_id?: string | null }): Promise<{ proof: any; job: any }> {
  const p0 = await row<any>(c, `SELECT job_id FROM pr_proofs WHERE tenant_id=$1 AND id=$2`, [tenantId, proofId]);
  if (!p0) throw errors.notFound('Proof');
  const job = await openJob(c, tenantId, p0.job_id);
  if (input.by === 'customer' && (!input.customer_id || job.customer_id !== input.customer_id)) throw errors.notFound('Proof');
  const note = (input.note || '').trim();
  if (input.decision === 'changes' && note.length < 2) throw errors.validation('Say what to change', 'اكتب إيه اللي عايز يتعدّل');
  if (input.by === 'staff' && note.length < 2) throw errors.validation('Say how it was agreed', 'اكتب اتوافق عليها إزاي (واتساب، تليفون…)');
  const allowed = input.by === 'customer' ? ['sent'] : ['sent', 'draft'];
  const who = input.by === 'customer' ? 'العميل' : (ctx?.userLabel || 'الموظف');
  const p = await row<any>(c, `UPDATE pr_proofs SET status=$3, decided_at=now(), decided_by=$4, decision_note=$5 WHERE tenant_id=$1 AND id=$2 AND status = ANY($6::text[]) RETURNING *`,
    [tenantId, proofId, input.decision, who, note || null, allowed]);
  if (!p) throw errors.state('That proof is not waiting for a decision', 'البروفة دي مش مستنية قرار');
  return { proof: proofOut(p), job };
}

/** An approval by hand with no picture: the customer agreed, and somebody wrote down how. */
export async function recordApproval(c: PoolClient, ctx: PrCtx, jobId: string, note: string): Promise<any> {
  await openJob(c, ctx.tenantId, jobId);
  if (note.trim().length < 2) throw errors.validation('Say how it was agreed', 'اكتب اتوافق عليها إزاي (واتساب، تليفون…)');
  const v = (await row<any>(c, `SELECT coalesce(max(version),0)+1 AS v FROM pr_proofs WHERE tenant_id=$1 AND job_id=$2`, [ctx.tenantId, jobId]))!.v;
  await c.query(`UPDATE pr_proofs SET status='replaced' WHERE tenant_id=$1 AND job_id=$2 AND status IN ('draft','sent','changes')`, [ctx.tenantId, jobId]);
  const p = await row<any>(c, `INSERT INTO pr_proofs (tenant_id, job_id, version, media_id, status, decided_at, decided_by, decision_note, created_by) VALUES ($1,$2,$3,NULL,'approved',now(),$4,$5,$6) RETURNING *`,
    [ctx.tenantId, jobId, v, ctx.userLabel, note.trim(), ctx.userId]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'press.approval_recorded', target: { type: 'ws_job', id: jobId, label: `v${v}` }, reason: note.trim() });
  return proofOut(p);
}

/** The gate: printing starts only on the newest proof, and only if it was approved. */
export async function assertProofApproved(c: PoolClient, tenantId: string, jobId: string): Promise<void> {
  const p = await row<any>(c, `SELECT status FROM pr_proofs WHERE tenant_id=$1 AND job_id=$2 AND status <> 'replaced' ORDER BY version DESC LIMIT 1`, [tenantId, jobId]);
  if (!p || p.status !== 'approved') throw errors.state('No approved proof', 'مفيش بروفة موافق عليها — ابعتها للعميل أو سجّل موافقته الأول');
}

/** What the day screen needs: jobs whose newest proof is waiting on the customer, and those sent back for changes. */
export async function waiting(c: PoolClient, tenantId: string): Promise<{ sent: any[]; changes: any[] }> {
  const r = await rows<any>(c, `SELECT j.id, j.code, j.customer_label, j.phone, j.title, p.id AS proof_id, p.version, p.status, p.sent_at, p.decided_at, p.decision_note
      FROM ws_jobs j JOIN LATERAL (SELECT * FROM pr_proofs q WHERE q.tenant_id=j.tenant_id AND q.job_id=j.id AND q.status <> 'replaced' ORDER BY q.version DESC LIMIT 1) p ON true
     WHERE j.tenant_id=$1 AND j.status IN ('quoted','approved','in_progress','ready') AND p.status IN ('sent','changes') ORDER BY coalesce(p.sent_at, p.decided_at) LIMIT 30`, [tenantId]);
  return { sent: r.filter((x) => x.status === 'sent'), changes: r.filter((x) => x.status === 'changes') };
}
