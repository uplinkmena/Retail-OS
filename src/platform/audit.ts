import { PoolClient } from 'pg';
import { asPlatform, withTenant } from './db';
import { sha256 } from './crypto';
import { canonical, ChainRow } from './audit-chain';
export { snapshot, stableStringify } from './audit-chain';

export type Actor = { type: 'user' | 'platform' | 'system' | 'customer' | 'api'; id?: string | null; label: string; ip?: string | null; ua?: string | null; requestId?: string | null };
export type AuditEntry = {
  tenantId: string;
  actor: Actor;
  action: string;
  target?: { type: string; id?: string | null; label?: string | null } | null;
  branchId?: string | null;
  before?: any;
  after?: any;
  result?: 'ok' | 'denied' | 'failed';
  reason?: string | null;
};

/** Appends one store audit row inside an existing store transaction (atomic with the change it records). */
export async function auditIn(c: PoolClient, e: AuditEntry): Promise<void> {
  // one chain per store; the advisory lock serialises writers of the same store only
  await c.query('SELECT pg_advisory_xact_lock(7101, hashtext($1))', [e.tenantId]);
  const prev = (await c.query('SELECT hash FROM audit_log WHERE tenant_id=$1 ORDER BY id DESC LIMIT 1', [e.tenantId])).rows[0]?.hash ?? null;
  const row: ChainRow = { at: new Date().toISOString(), tenant_id: e.tenantId, actor_type: e.actor.type, actor_id: e.actor.id ?? null, actor_label: e.actor.label, action: e.action, target_type: e.target?.type ?? null, target_id: e.target?.id ?? null, before: e.before ?? null, after: e.after ?? null, result: e.result ?? 'ok', reason: e.reason ?? null };
  const hash = sha256(canonical(prev, row));
  await c.query(
    `INSERT INTO audit_log(at, tenant_id, actor_type, actor_id, actor_label, action, target_type, target_id, target_label, branch_id, before, after, result, reason, ip, user_agent, request_id, prev_hash, hash)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
    [row.at, row.tenant_id, row.actor_type, row.actor_id, row.actor_label, row.action, row.target_type, row.target_id, e.target?.label ?? null, e.branchId ?? null,
      row.before === null ? null : JSON.stringify(row.before), row.after === null ? null : JSON.stringify(row.after), row.result, row.reason, e.actor.ip ?? null, e.actor.ua ?? null, e.actor.requestId ?? null, prev, hash],
  );
}

/** Stand-alone store audit (its own transaction). Never throws: a failed audit write must not break the request. */
export async function audit(e: AuditEntry): Promise<void> {
  try { await withTenant(e.tenantId, (c) => auditIn(c, e)); } catch (err) { console.error('audit failed', err); }
}

export type PlatformAuditEntry = Omit<AuditEntry, 'tenantId' | 'branchId'> & { tenantId?: string | null };
export async function platformAuditIn(c: PoolClient, e: PlatformAuditEntry): Promise<void> {
  await c.query('SELECT pg_advisory_xact_lock(7102)');
  const prev = (await c.query('SELECT hash FROM platform_audit_log ORDER BY id DESC LIMIT 1')).rows[0]?.hash ?? null;
  const row: ChainRow = { at: new Date().toISOString(), tenant_id: e.tenantId ?? null, actor_type: e.actor.type, actor_id: e.actor.id ?? null, actor_label: e.actor.label, action: e.action, target_type: e.target?.type ?? null, target_id: e.target?.id ?? null, before: e.before ?? null, after: e.after ?? null, result: e.result ?? 'ok', reason: e.reason ?? null };
  const hash = sha256(canonical(prev, row));
  await c.query(
    `INSERT INTO platform_audit_log(at, actor_id, actor_label, action, tenant_id, target_type, target_id, target_label, before, after, result, reason, ip, user_agent, request_id, prev_hash, hash)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
    [row.at, row.actor_id, row.actor_label, row.action, row.tenant_id, row.target_type, row.target_id, e.target?.label ?? null,
      row.before === null ? null : JSON.stringify(row.before), row.after === null ? null : JSON.stringify(row.after), row.result, row.reason, e.actor.ip ?? null, e.actor.ua ?? null, e.actor.requestId ?? null, prev, hash],
  );
}
export async function platformAudit(e: PlatformAuditEntry): Promise<void> {
  try { await asPlatform((c) => platformAuditIn(c, e)); } catch (err) { console.error('platform audit failed', err); }
}

/** Re-computes a store's chain; returns the first broken row id or null when intact. */
export async function verifyChain(c: PoolClient, tenantId: string): Promise<{ ok: boolean; checked: number; brokenAt: number | null }> {
  const r = await c.query(`SELECT id, at, tenant_id, actor_type, actor_id, actor_label, action, target_type, target_id, before, after, result, reason, prev_hash, hash FROM audit_log WHERE tenant_id=$1 ORDER BY id`, [tenantId]);
  let prev: string | null = null;
  for (const x of r.rows) {
    const expect = sha256(canonical(prev, { ...x, at: new Date(x.at).toISOString() }));
    if (x.prev_hash !== prev || x.hash !== expect) return { ok: false, checked: r.rows.length, brokenAt: Number(x.id) };
    prev = x.hash;
  }
  return { ok: true, checked: r.rows.length, brokenAt: null };
}
