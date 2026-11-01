import { pq, pone, withTenant } from '../../platform/db';
import { redis } from '../../platform/redis';
import { audit } from '../../platform/audit';
import { openConnection, notify, PROVIDER_AR } from './service';
import { eventDef } from './events';
import { providerFor, SendError } from './provider';

/**
 * The dispatcher: the only thing in the system that actually sends.
 *
 * It reads rows every store wrote inside its own transaction, so it runs with platform rights and carries the
 * store id on every row instead of trusting the session. One instance sends at a time (a short Redis lease),
 * a claimed row is marked `sending` before the network call so a crash cannot double-send it silently, and a
 * failure either waits (back-off) or stops for good with the provider's own reason written next to it.
 */

/** Waiting time before attempt 2, 3, 4… A receipt that could not go out in three hours is not a receipt any more. */
const BACKOFF_SECONDS = [30, 120, 600, 2700, 10800];
export const MAX_ATTEMPTS = BACKOFF_SECONDS.length;
const BATCH = 20;
const CONCURRENCY = 4;
const LOCK_KEY = 'ros:outbox:lock';
const LOCK_MS = 30_000;
const STUCK_MINUTES = 5;

export type OutboxRow = { id: string; tenant_id: string; event: string; to_phone: string; to_label: string | null; body: string; doc_code: string | null; attempts: number; customer_id: string | null };

/** Whoever sets the key first does this round's work; everybody else skips it. Shared by every timed job. */
export async function tickDue(key: string, seconds: number): Promise<boolean> {
  try { return (await redis.set(`ros:tick:${key}`, '1', 'EX', seconds, 'NX')) === 'OK'; } catch { return false; }
}

/** Takes rows nobody else is holding and marks them as being sent, in one statement. */
async function claim(limit = BATCH): Promise<OutboxRow[]> {
  return pq<OutboxRow>(`
    UPDATE message_outbox SET status='sending', updated_at=now()
     WHERE id IN (
       SELECT id FROM message_outbox WHERE status='queued' AND next_attempt_at <= now()
        ORDER BY next_attempt_at, created_at LIMIT $1 FOR UPDATE SKIP LOCKED)
    RETURNING id, tenant_id, event, to_phone, to_label, body, doc_code, attempts, customer_id`, [limit]);
}

/** A process that died mid-send leaves rows in `sending`; they go back in the queue, not into limbo. */
async function requeueStuck(): Promise<number> {
  const r = await pq<any>(`
    UPDATE message_outbox SET status='queued', next_attempt_at=now()
     WHERE status='sending' AND updated_at < now() - ($1 || ' minutes')::interval RETURNING id`, [String(STUCK_MINUTES)]);
  return r.length;
}

async function markSent(id: string, providerMessageId: string | null) {
  await pq(`UPDATE message_outbox SET status='sent', sent_at=now(), provider_message_id=$2, error=NULL, error_code=NULL WHERE id=$1`, [id, providerMessageId]);
}

async function markRetry(r: OutboxRow, code: string, message: string) {
  const attempts = r.attempts + 1;
  if (attempts >= MAX_ATTEMPTS) return markFailed(r, code, message, attempts);
  const wait = BACKOFF_SECONDS[Math.min(attempts, BACKOFF_SECONDS.length) - 1];
  await pq(`UPDATE message_outbox SET status='queued', attempts=$2, next_attempt_at = now() + ($3 || ' seconds')::interval, error=$4, error_code=$5 WHERE id=$1`,
    [r.id, attempts, String(wait), message.slice(0, 500), code]);
}

async function markFailed(r: OutboxRow, code: string, message: string, attempts = r.attempts + 1) {
  await pq(`UPDATE message_outbox SET status='failed', attempts=$2, failed_at=now(), error=$3, error_code=$4 WHERE id=$1`, [r.id, attempts, message.slice(0, 500), code]);
  const def = eventDef(r.event);
  const why = PROVIDER_AR[code] || message;
  await withTenant(r.tenant_id, (c) => notify(c, r.tenant_id, {
    kind: 'message_failed', severity: 'warn',
    title: `رسالة «${def?.ar || r.event}» ماوصلتش`,
    body: `${r.to_label ? `${r.to_label} · ` : ''}${r.to_phone} — ${why}`.slice(0, 500),
    link: '/whatsapp/messages', permission: 'whatsapp.manage', dedupeKey: `msg_failed:${r.id}`,
    data: { outbox_id: r.id, event: r.event, code },
  })).catch(() => undefined);
}

/**
 * Something is wrong with the whole link, not with one message, so every message after this one will fail
 * the same way. The store hears it once, in its own notifications, in words that name the fix — and a key
 * that was refused is not the same complaint as an account that is simply not set up to send yet.
 */
async function connectionBroke(tenantId: string, code: string, message: string, kind: 'key' | 'account') {
  const why = PROVIDER_AR[code] || message;
  await pq(`UPDATE wa_connections SET status='error', last_error=$2, last_checked_at=now() WHERE tenant_id=$1 AND status<>'disabled'`, [tenantId, why.slice(0, 500)]);
  await withTenant(tenantId, (c) => notify(c, tenantId, {
    kind: kind === 'key' ? 'whatsapp_down' : 'whatsapp_setup', severity: 'danger',
    title: kind === 'key' ? 'الواتساب اتقطع' : 'الواتساب محتاج إعداد في UPLINKO WA',
    body: why.slice(0, 500),
    link: '/settings/whatsapp', permission: 'whatsapp.manage', dedupeKey: `wa_${kind}:${code}:${new Date().toISOString().slice(0, 10)}`,
    data: { code },
  })).catch(() => undefined);
  await audit({ tenantId, actor: { type: 'system', label: 'dispatcher' }, action: kind === 'key' ? 'whatsapp.disconnected' : 'whatsapp.not_ready', result: 'failed', reason: `${code}: ${message}`.slice(0, 300) });
}

/** The key itself is refused: nothing this store sends will work until a new one is pasted in. */
const AUTH_CODES = new Set(['unauthorized', 'forbidden', 'client_suspended', 'client_pending']);
/** The key is fine; the account behind it is not allowed to send yet, and only UPLINK WA can change that. */
const SETUP_CODES = new Set(['service_not_enabled', 'subscription_expired', 'insufficient_credits']);

/** Sends one claimed row and records whatever happened to it. Never throws. */
export async function deliverOne(r: OutboxRow): Promise<'sent' | 'retry' | 'failed' | 'cancelled'> {
  try {
    const conn = await withTenant(r.tenant_id, (c) => openConnection(c, r.tenant_id));
    if (!conn) {
      await pq(`UPDATE message_outbox SET status='cancelled', error='WhatsApp is not connected for this store', error_code='not_connected' WHERE id=$1`, [r.id]);
      return 'cancelled';
    }
    const res = await providerFor(conn).send({
      to: r.to_phone, text: r.body, name: r.to_label, reference: r.doc_code || r.event,
      idempotencyKey: `ros-${r.id}`,          // a retry after a timeout can never produce a second WhatsApp message
    });
    await markSent(r.id, res.providerMessageId);
    return 'sent';
  } catch (e: any) {
    const err: SendError = e instanceof SendError ? e : new SendError('internal_error', String(e?.message || e), true);
    if (AUTH_CODES.has(err.code)) await connectionBroke(r.tenant_id, err.code, err.message, 'key').catch(() => undefined);
    else if (SETUP_CODES.has(err.code)) await connectionBroke(r.tenant_id, err.code, err.message, 'account').catch(() => undefined);
    if (err.retryable) { await markRetry(r, err.code, err.message).catch(() => undefined); return 'retry'; }
    await markFailed(r, err.code, err.message).catch(() => undefined);
    return 'failed';
  }
}

/** One pass over the queue. Returns how many rows it handled, so a test can drive it without a timer. */
export async function dispatchOnce(limit = BATCH): Promise<number> {
  await requeueStuck().catch(() => 0);
  const batch = await claim(limit);
  if (!batch.length) return 0;
  for (let i = 0; i < batch.length; i += CONCURRENCY) {
    await Promise.all(batch.slice(i, i + CONCURRENCY).map((r) => deliverOne(r)));
  }
  return batch.length;
}

/* ------------------------------------------------------------------ delivery receipts */

export type Receipt = { providerMessageId: string; state: 'delivered' | 'read' | 'failed' | 'sent'; error?: string | null; code?: string | null };

/**
 * What UPLINK WA tells us later about a message we sent. Never moves a message backwards — a "delivered"
 * arriving after "read" is late, not new — and never touches a row belonging to another store.
 */
export async function applyReceipt(tenantId: string, r: Receipt): Promise<boolean> {
  const rank: Record<string, number> = { queued: 0, sending: 1, sent: 2, delivered: 3, read: 4 };
  const row = await pone<any>(`SELECT id, status FROM message_outbox WHERE tenant_id=$1 AND provider_message_id=$2`, [tenantId, r.providerMessageId]);
  if (!row) return false;
  if (r.state === 'failed') {
    if (row.status === 'failed') return false;
    await pq(`UPDATE message_outbox SET status='failed', failed_at=now(), error=$2, error_code=$3 WHERE id=$1`, [row.id, (r.error || 'the provider could not deliver it').slice(0, 500), r.code || 'undelivered']);
    return true;
  }
  if ((rank[r.state] ?? 0) <= (rank[row.status] ?? 0)) return false;
  const col = r.state === 'read' ? 'read_at' : r.state === 'delivered' ? 'delivered_at' : 'sent_at';
  await pq(`UPDATE message_outbox SET status=$2, ${col}=coalesce(${col}, now()) WHERE id=$1`, [row.id, r.state]);
  return true;
}

/**
 * UPLINK WA learns that WhatsApp delivered (or that the customer read) a message minutes after it took it,
 * and tells its clients only about sending and failing. So we ask: every recently sent message is looked up
 * once in a while until it reaches its final state, which is how "وصلت" and "اتقرت" appear on the screen.
 */
export async function pollReceiptsTick(limit = 60, force = false): Promise<number> {
  if (!force && !(await tickDue('receipts', 115))) return 0;
  const due = await pq<any>(`
    SELECT id, tenant_id, provider_message_id, status FROM message_outbox
     WHERE status IN ('sent', 'delivered') AND provider_message_id IS NOT NULL AND sent_at > now() - interval '6 hours'
     ORDER BY sent_at DESC LIMIT $1`, [limit]);
  if (!due.length) return 0;
  const byTenant = new Map<string, any[]>();
  for (const r of due) byTenant.set(r.tenant_id, [...(byTenant.get(r.tenant_id) || []), r]);
  let changed = 0;
  for (const [tenantId, list] of byTenant) {
    const conn = await withTenant(tenantId, (c) => openConnection(c, tenantId)).catch(() => null);
    if (!conn) continue;
    const provider = providerFor(conn);
    for (const r of list) {
      const s = await provider.state(r.provider_message_id);
      if (s.state === 'unknown' || s.state === 'queued' || s.state === 'sent') continue;
      if (await applyReceipt(tenantId, { providerMessageId: r.provider_message_id, state: s.state, error: s.error, code: 'undelivered' })) changed++;
    }
  }
  return changed;
}

/* ------------------------------------------------------------------ the loop */

let timer: NodeJS.Timeout | null = null;
let running = false;

/** Only one process sends at a time; the lease expires by itself if that process dies holding it. */
async function withLease(fn: () => Promise<void>) {
  const token = `${process.pid}-${Date.now()}`;
  const got = await redis.set(LOCK_KEY, token, 'PX', LOCK_MS, 'NX');
  if (got !== 'OK') return;
  try { await fn(); } finally {
    const cur = await redis.get(LOCK_KEY).catch(() => null);
    if (cur === token) await redis.del(LOCK_KEY).catch(() => undefined);
  }
}

export type Tick = () => Promise<void>;

/** Starts the send loop plus whatever else has to happen on a clock (the daily report, the stock sweep). */
export function startDispatcher(log: { error: (o: any, m?: string) => void }, extra: Tick[] = [], everyMs = 5000) {
  if (timer) return;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await withLease(async () => {
        let n = 0;
        do { n = await dispatchOnce(); } while (n >= BATCH);
        for (const e of extra) await e().catch((err) => log.error(err, 'messaging tick failed'));
      });
    } catch (e) { log.error(e, 'dispatcher tick failed'); }
    finally { running = false; }
  };
  timer = setInterval(tick, everyMs);
  timer.unref();
  setTimeout(tick, 2000).unref();
}
export function stopDispatcher() { if (timer) { clearInterval(timer); timer = null; } }

/** Puts a failed or cancelled message back in the queue, by hand, from the messages screen. */
export async function retryMessage(tenantId: string, id: string): Promise<boolean> {
  return withTenant(tenantId, async (c) => (await c.query(
    `UPDATE message_outbox SET status='queued', attempts=0, next_attempt_at=now(), error=NULL, error_code=NULL
      WHERE tenant_id=$1 AND id=$2 AND status IN ('failed', 'cancelled') RETURNING id`, [tenantId, id])).rows.length > 0);
}
