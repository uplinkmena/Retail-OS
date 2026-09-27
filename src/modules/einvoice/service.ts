import { PoolClient } from 'pg';
import { createHash } from 'crypto';
import { pone, pq, row, withTenant } from '../../platform/db';
import { seal, unseal } from '../../platform/crypto';
import { notify } from '../messaging/service';
import { buildReceipt, etaMissing, etaSettings, type EtaSettings } from './builder';

/**
 * Getting the receipt to the tax authority, and remembering what it said.
 *
 * **Nothing here touches the sale.** A receipt is built after the invoice is written, behind the caller's
 * savepoint, and if it cannot be built the sale still stands — the document is marked `skipped` with the
 * reason, and the screen shows a list of exactly what to fix. The tax system must never be the thing that
 * stops a shop selling.
 *
 * **Two providers behind one seam.** `sandbox` accepts every document and mints a fake long id, so the whole
 * flow can be watched end to end before a shop has credentials. `eta` speaks the real API — an OAuth client
 * credentials login, then `POST /api/v1/receiptsubmissions` — and is chosen only when credentials exist.
 * Everything downstream (statuses, the screen, resubmission) is identical for both.
 *
 * **Credentials are sealed and never returned.** The screen is told only that they exist.
 */

export const BACKOFF_SECONDS = [60, 300, 1800, 7200, 21600];
export const MAX_ATTEMPTS = BACKOFF_SECONDS.length;
const ETA_BASE: Record<string, { id: string; api: string }> = {
  preprod: { id: 'https://id.preprod.eta.gov.eg', api: 'https://api.preprod.invoicing.eta.gov.eg' },
  prod: { id: 'https://id.eta.gov.eg', api: 'https://api.invoicing.eta.gov.eg' },
};

export function readSettings(settings: any): EtaSettings {
  const s = etaSettings(settings);
  // sealed at rest; opened only here, on the way to a request
  const open = (v: string) => { try { return v ? unseal(v) : ''; } catch { return ''; } };
  return { ...s, client_id: open(s.client_id), client_secret: open(s.client_secret) };
}

/** What a screen may see: everything but the two secrets, which are reported as present or not. */
export function publicSettings(settings: any) {
  const s = etaSettings(settings);
  const { client_id, client_secret, ...rest } = s;
  return { ...rest, has_credentials: !!(client_id && client_secret), missing: etaMissing(readSettings(settings)) };
}

export function sealSettings(input: any, current: any): any {
  const cur = current?.eta || {};
  return {
    ...input,
    client_id: input.client_id === undefined || input.client_id === null ? cur.client_id || '' : input.client_id ? seal(input.client_id) : '',
    client_secret: input.client_secret === undefined || input.client_secret === null ? cur.client_secret || '' : input.client_secret ? seal(input.client_secret) : '',
  };
}

/**
 * Called after a sale is written. Builds and queues the receipt, or writes down why it could not.
 * Returns quietly when the module is off or nothing is configured yet — the queue stays empty.
 */
export async function enqueueReceipt(c: PoolClient, tenantId: string, saleId: string): Promise<void> {
  const on = await row(c, `SELECT 1 FROM tenant_modules WHERE tenant_id=$1 AND module='e_invoice' AND enabled`, [tenantId]);
  if (!on) return;
  const t = await row<any>(c, `SELECT currency, timezone, settings FROM tenants WHERE id=$1`, [tenantId]);
  const s = readSettings(t?.settings);
  if (!s.enabled) return;
  if (await row(c, `SELECT 1 FROM eta_documents WHERE tenant_id=$1 AND sale_id=$2`, [tenantId, saleId])) return;
  const sale = await row<any>(c, `SELECT kind, branch_id FROM sales WHERE tenant_id=$1 AND id=$2`, [tenantId, saleId]);
  const built = await buildReceipt(c, tenantId, saleId, s, { currency: t.currency, timezone: t.timezone });
  if (!built.ok) {
    await c.query(`INSERT INTO eta_documents (tenant_id, sale_id, branch_id, kind, receipt_uuid, document, payload, status, error)
      VALUES ($1,$2,$3,$4,$5,'{}'::jsonb,'{}','skipped',$6) ON CONFLICT DO NOTHING`,
      [tenantId, saleId, sale?.branch_id ?? null, sale?.kind === 'return' ? 'return_receipt' : 'receipt', `skipped:${saleId}`, built.reason_ar]);
    return;
  }
  const payload = JSON.stringify(built.document);
  await c.query(`INSERT INTO eta_documents (tenant_id, sale_id, branch_id, kind, receipt_uuid, previous_uuid, document, payload)
    VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8) ON CONFLICT DO NOTHING`,
    [tenantId, saleId, sale?.branch_id ?? null, sale?.kind === 'return' ? 'return_receipt' : 'receipt', built.uuid, built.previousUuid, payload, payload]);
}

/** A skipped document, tried again after the shop fixed what it was told about. */
export async function rebuild(c: PoolClient, tenantId: string, id: string): Promise<any> {
  const d = await row<any>(c, `SELECT * FROM eta_documents WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenantId, id]);
  if (!d) return null;
  if (d.status !== 'skipped' && d.status !== 'rejected' && d.status !== 'failed') return d;
  const t = await row<any>(c, `SELECT currency, timezone, settings FROM tenants WHERE id=$1`, [tenantId]);
  const built = await buildReceipt(c, tenantId, d.sale_id, readSettings(t.settings), { currency: t.currency, timezone: t.timezone });
  if (!built.ok) return row<any>(c, `UPDATE eta_documents SET status='skipped', error=$3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [tenantId, id, built.reason_ar]);
  return row<any>(c, `UPDATE eta_documents SET status='queued', receipt_uuid=$3, previous_uuid=$4, document=$5::jsonb, payload=$6, attempts=0, next_attempt_at=now(), error=NULL, submission_id=NULL, long_id=NULL, built_at=now()
    WHERE tenant_id=$1 AND id=$2 RETURNING *`, [tenantId, id, built.uuid, built.previousUuid, JSON.stringify(built.document), JSON.stringify(built.document)]);
}

/* ------------------------------------------------------------------ providers */

export type Provider = {
  name: 'sandbox' | 'eta';
  submit(s: EtaSettings, docs: any[]): Promise<{ ok: boolean; status: number; submissionId?: string | null; accepted: { uuid: string; longId: string }[]; rejected: { uuid: string; error: string }[]; error?: string }>;
};

const sandbox: Provider = {
  name: 'sandbox',
  async submit(_s, docs) {
    return { ok: true, status: 200, submissionId: `SBX-${Date.now()}`, accepted: docs.map((d) => ({ uuid: d.header.uuid, longId: `SBX${createHash('sha1').update(d.header.uuid).digest('hex').slice(0, 20).toUpperCase()}` })), rejected: [] };
  },
};

const eta: Provider = {
  name: 'eta',
  async submit(s, docs) {
    const base = ETA_BASE[s.environment];
    const form = new URLSearchParams({ grant_type: 'client_credentials', client_id: s.client_id, client_secret: s.client_secret, scope: 'InvoicingAPI' });
    const login = await fetch(`${base.id}/connect/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', posserial: s.pos_serial, pososversion: s.pos_os_version }, body: form, signal: AbortSignal.timeout(20000) });
    if (!login.ok) return { ok: false, status: login.status, accepted: [], rejected: [], error: `login ${login.status}` };
    const token = (await login.json() as any).access_token;
    const res = await fetch(`${base.api}/api/v1/receiptsubmissions`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ receipts: docs }), signal: AbortSignal.timeout(30000) });
    const text = await res.text(); let json: any = {}; try { json = JSON.parse(text); } catch { /* an html error page */ }
    if (!res.ok && res.status !== 202) return { ok: false, status: res.status, accepted: [], rejected: [], error: (json?.error || text).slice(0, 300) };
    return {
      ok: true, status: res.status, submissionId: json?.submissionId || null,
      accepted: (json?.acceptedDocuments || []).map((a: any) => ({ uuid: a.uuid, longId: a.longId })),
      rejected: (json?.rejectedDocuments || []).map((r: any) => ({ uuid: r.uuid, error: JSON.stringify(r.error || r).slice(0, 300) })),
    };
  },
};

let override: Provider | null = null;
/** Only a test may swap the network out; production never calls this. */
export function __setProviderForTests(p: Provider | null): void { override = p; }
const providerFor = (s: EtaSettings): Provider => override || (s.client_id && s.client_secret ? eta : sandbox);

/* ------------------------------------------------------------------ the clock */

async function log(tenantId: string, docId: string, p: Provider, env: string, sha: string | null, http: number | null, outcome: string, detail: any) {
  await pq(`INSERT INTO eta_submissions (tenant_id, document_id, provider, environment, request_sha, http_status, outcome, detail) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [tenantId, docId, p.name, env, sha, http, outcome, JSON.stringify(detail || {})]).catch(() => undefined);
}

/** Submits what is due, one shop at a time, a few receipts per call. A tax system that is down changes nothing but the next attempt. */
export async function etaTick(): Promise<void> {
  const due = await pq<any>(`SELECT DISTINCT tenant_id FROM eta_documents WHERE status='queued' AND next_attempt_at <= now() LIMIT 20`).catch(() => [] as any[]);
  for (const { tenant_id } of due) {
    try { await submitFor(tenant_id); } catch { /* the next tick tries again */ }
  }
}

export async function submitFor(tenantId: string): Promise<number> {
  const t = await pone<any>(`SELECT settings FROM tenants WHERE id=$1 AND status='active'`, [tenantId]);
  if (!t) return 0;
  const s = readSettings(t.settings);
  if (!s.enabled) return 0;
  const p = providerFor(s);
  const docs = await pq<any>(`UPDATE eta_documents SET status='submitted', attempts=attempts+1, submitted_at=now()
    WHERE id IN (SELECT id FROM eta_documents WHERE tenant_id=$1 AND status='queued' AND next_attempt_at <= now() ORDER BY built_at LIMIT 20 FOR UPDATE SKIP LOCKED)
    RETURNING id, receipt_uuid, payload, attempts`, [tenantId]);
  if (!docs.length) return 0;
  const parsed = docs.map((d) => JSON.parse(d.payload));
  const bodySha = createHash('sha256').update(JSON.stringify(parsed)).digest('hex');
  let r: Awaited<ReturnType<Provider['submit']>>;
  try { r = await p.submit(s, parsed); }
  catch (e: any) { r = { ok: false, status: 0, accepted: [], rejected: [], error: String(e?.message || e).slice(0, 200) }; }

  if (!r.ok) {
    for (const d of docs) {
      const dead = d.attempts >= MAX_ATTEMPTS;
      await pq(`UPDATE eta_documents SET status=$2, error=$3, next_attempt_at=now() + make_interval(secs => $4) WHERE id=$1`,
        [d.id, dead ? 'failed' : 'queued', r.error || `HTTP ${r.status}`, dead ? 0 : BACKOFF_SECONDS[Math.min(d.attempts, MAX_ATTEMPTS) - 1]]);
      await log(tenantId, d.id, p, s.environment, bodySha, r.status || null, 'error', { error: r.error });
    }
    return docs.length;
  }
  const acc = new Map(r.accepted.map((a) => [a.uuid, a.longId]));
  const rej = new Map(r.rejected.map((x) => [x.uuid, x.error]));
  for (const d of docs) {
    if (acc.has(d.receipt_uuid)) {
      await pq(`UPDATE eta_documents SET status='accepted', long_id=$2, submission_id=$3, decided_at=now(), error=NULL WHERE id=$1`, [d.id, acc.get(d.receipt_uuid), r.submissionId ?? null]);
      await log(tenantId, d.id, p, s.environment, bodySha, r.status, 'accepted', { long_id: acc.get(d.receipt_uuid) });
    } else if (rej.has(d.receipt_uuid)) {
      await pq(`UPDATE eta_documents SET status='rejected', submission_id=$3, decided_at=now(), error=$2 WHERE id=$1`, [d.id, rej.get(d.receipt_uuid), r.submissionId ?? null]);
      await log(tenantId, d.id, p, s.environment, bodySha, r.status, 'rejected', { error: rej.get(d.receipt_uuid) });
      await withTenant(tenantId, (c) => notify(c, tenantId, { kind: 'eta_rejected', severity: 'warn', title: 'مصلحة الضرائب رفضت إيصال', body: String(rej.get(d.receipt_uuid)).slice(0, 200), link: '/einvoice', permission: 'report.financial', dedupeKey: `eta_rejected:${d.id}` })).catch(() => undefined);
    } else {
      // accepted for processing but not yet decided: ETA answers 202 and decides later; we ask again
      await pq(`UPDATE eta_documents SET status='submitted', submission_id=$2, next_attempt_at=now() + interval '10 minutes' WHERE id=$1`, [d.id, r.submissionId ?? null]);
      await log(tenantId, d.id, p, s.environment, bodySha, r.status, 'sent', {});
    }
  }
  return docs.length;
}
