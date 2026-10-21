import { createHmac } from 'crypto';
import { PoolClient } from 'pg';
import { pone, pq, row, rows, withTenant } from '../../platform/db';
import { unseal } from '../../platform/crypto';
import { nextCounter } from '../catalog/service';
import { notify } from '../messaging/service';
import { TEST_TOPIC, isTopic } from './topics';
import { post as realPost, type Sent } from './outbound';

/**
 * The network, as one function — so a test can stand a receiver in without a socket. Nothing else may
 * call this; production never does.
 */
let transport: (url: URL, body: string, headers: Record<string, string>, timeoutMs?: number) => Promise<Sent> = realPost;
export function __setTransportForTests(fn: typeof transport | null): void { transport = fn || realPost; }

/**
 * Recording what happened, and telling every address that asked.
 *
 * **Nothing is sent from a request handler.** `emitEvent()` runs inside the caller's own transaction, behind
 * the caller's savepoint, and writes rows: an endpoint that is dead, hostile or answering in ten minutes
 * cannot slow, fail or roll back a sale — and a rolled-back sale can never tell anybody it happened.
 *
 * **The payload is frozen at emit time.** The sale may be voided next week; a redelivery that quietly
 * describes a different world is worse than no redelivery. Every attempt sends the same bytes, so only the
 * timestamp and the signature change, which is what makes a receiver's "I have seen this" check work.
 *
 * **The dispatcher drains, bounded.** It claims a batch across every store with SKIP LOCKED, sends four at
 * a time (the pool has twelve connections and the outbox already uses four), and keeps going while the
 * batch came back full — up to a ceiling per tick, so the receipts behind it never wait more than a round.
 */

export const BACKOFF_SECONDS = [30, 120, 600, 1800, 7200, 21600];
export const MAX_ATTEMPTS = BACKOFF_SECONDS.length;
/** Consecutive deliveries that ended in failure before an endpoint is declared dead and stops being sent to. */
export const DEAD_AFTER = 10;
/** A queued delivery nobody could send for this long is not news any more — a suspended month must not flood. */
export const EXPIRE_AFTER_DAYS = 3;
const BATCH = 20;
const CONCURRENCY = 4;
const MAX_ROUNDS_PER_TICK = 5;
const TIMEOUT_MS = 5000;

export type EmitInput = {
  topic: string;
  subject: { type: string; id?: string | null; label?: string | null };
  branchId?: string | null;
  payload: Record<string, any>;
};

/**
 * Writes the event and one delivery per subscribed, live endpoint. Returns the event id, or null when nobody
 * in this shop is listening — then nothing at all is written, because a table that fills for a week with
 * events nobody subscribed to is an outage with a longer fuse.
 */
export async function emitEvent(c: PoolClient, tenantId: string, e: EmitInput): Promise<string | null> {
  if (!isTopic(e.topic)) return null;
  // the module gate lives at the choke point, so switching api_access off stops the flow for endpoints made earlier
  const on = await row(c, `SELECT 1 FROM tenant_modules WHERE tenant_id=$1 AND module='api_access' AND enabled`, [tenantId]);
  if (!on) return null;
  const eps = await rows<any>(c, `SELECT id, status FROM webhook_endpoints WHERE tenant_id=$1 AND status <> 'deleted' AND $2 = ANY(topics)`, [tenantId, e.topic]);
  if (!eps.length) return null;

  const seq = await nextCounter(c, tenantId, 'webhook_event');
  const ev = await row<any>(c, `INSERT INTO webhook_events (tenant_id, seq, topic, subject_type, subject_id, subject_label, branch_id, payload)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [tenantId, seq, e.topic, e.subject.type, e.subject.id ?? null, e.subject.label ?? null, e.branchId ?? null, JSON.stringify(e.payload)]);
  // paused and dead endpoints get the event on the record and no delivery: no pause-and-buffer
  for (const ep of eps.filter((x) => x.status === 'active')) {
    await c.query(`INSERT INTO webhook_deliveries (tenant_id, endpoint_id, event_id, topic) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
      [tenantId, ep.id, ev!.id, e.topic]);
  }
  return ev!.id;
}

/** A test event, for one endpoint, made from the screen. Not on the topic list, so nothing else can emit it. */
export async function emitTest(c: PoolClient, tenantId: string, endpointId: string, by: string): Promise<string> {
  const seq = await nextCounter(c, tenantId, 'webhook_event');
  const ev = await row<any>(c, `INSERT INTO webhook_events (tenant_id, seq, topic, subject_type, subject_label, payload)
    VALUES ($1,$2,$3,'webhook_endpoint',$4,$5) RETURNING id`,
    [tenantId, seq, TEST_TOPIC, by, JSON.stringify({ message: 'This is a test delivery from UPLINKO Retail OS', message_ar: 'دي رسالة تجربة من UPLINKO Retail OS' })]);
  const d = await row<any>(c, `INSERT INTO webhook_deliveries (tenant_id, endpoint_id, event_id, topic) VALUES ($1,$2,$3,$4) RETURNING id`,
    [tenantId, endpointId, ev!.id, TEST_TOPIC]);
  return d!.id;
}

/* ------------------------------------------------------------------ signing */

/** `X-Uplink-Signature: sha256=<hex>` over `${timestamp}.${body}` — the dialect the inbound WA webhook already speaks. */
export function sign(secret: string, ts: number, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex')}`;
}

/** The bytes a receiver gets. Built from the frozen row, so every attempt sends the same thing. */
export function bodyOf(ev: { id: string; seq: string | number; topic: string; at: string; subject_type: string; subject_id: string | null; subject_label: string | null; branch_id: string | null; payload: any }, shop: { id: string; code: string }): string {
  return JSON.stringify({
    id: ev.id, seq: Number(ev.seq), topic: ev.topic, at: ev.at,
    shop: { id: shop.id, code: shop.code },
    subject: { type: ev.subject_type, id: ev.subject_id, label: ev.subject_label },
    branch_id: ev.branch_id,
    data: ev.payload,
  });
}

/* ------------------------------------------------------------------ the clock */

type Claimed = {
  id: string; tenant_id: string; endpoint_id: string; attempts: number; manual_retries: number;
  url: string; secret_enc: string; tenant_code: string;
  event_id: string; seq: string; topic: string; at: string; subject_type: string; subject_id: string | null; subject_label: string | null; branch_id: string | null; payload: any;
};

async function claim(): Promise<Claimed[]> {
  return pq<Claimed>(`
    WITH picked AS (
      SELECT d.id FROM webhook_deliveries d
        JOIN webhook_endpoints e ON e.id = d.endpoint_id AND e.tenant_id = d.tenant_id AND e.status = 'active'
        JOIN tenants t ON t.id = d.tenant_id AND t.status = 'active'
       WHERE d.status = 'queued' AND d.next_attempt_at <= now()
       ORDER BY d.next_attempt_at, d.created_at
       LIMIT $1 FOR UPDATE OF d SKIP LOCKED)
    UPDATE webhook_deliveries d SET status='sending', updated_at=now()
      FROM picked, webhook_endpoints e, webhook_events ev, tenants t
     WHERE d.id = picked.id AND e.id = d.endpoint_id AND ev.id = d.event_id AND t.id = d.tenant_id
    RETURNING d.id, d.tenant_id, d.endpoint_id, d.attempts, d.manual_retries,
              e.url, e.secret_enc, t.code AS tenant_code,
              ev.id AS event_id, ev.seq, ev.topic, ev.at, ev.subject_type, ev.subject_id, ev.subject_label, ev.branch_id, ev.payload`, [BATCH]);
}

async function deliver(d: Claimed): Promise<void> {
  const attempt = d.attempts + 1;
  const body = bodyOf(d, { id: d.tenant_id, code: d.tenant_code });
  const ts = Math.floor(Date.now() / 1000);
  let secret = '';
  try { secret = unseal(d.secret_enc); } catch { /* an endpoint whose secret cannot be opened is one we cannot sign for */ }
  const url = (() => { try { return new URL(d.url); } catch { return null; } })();

  const r = !secret || !url
    ? { status: 0, ms: 0, error: !secret ? 'secret_unreadable' : 'bad_url' }
    : await transport(url, body, {
      'x-uplink-signature': sign(secret, ts, body),
      'x-uplink-timestamp': String(ts),
      'x-uplink-event-id': d.event_id,
      'x-uplink-topic': d.topic,
      'x-uplink-delivery-id': d.id,
      'x-uplink-attempt': String(attempt),
    }, TIMEOUT_MS);

  const ok = r.status >= 200 && r.status < 300;
  if (ok) {
    await pq(`UPDATE webhook_deliveries SET status='sent', attempts=$2, response_status=$3, response_ms=$4, error=NULL, sent_at=now() WHERE id=$1`, [d.id, attempt, r.status, r.ms]);
    await pq(`UPDATE webhook_endpoints SET consecutive_failures=0, last_delivery_at=now(), last_status=$2, last_error=NULL WHERE id=$1`, [d.endpoint_id, r.status]);
    return;
  }

  const error = (r.error || `HTTP ${r.status}`).slice(0, 120);
  if (attempt >= MAX_ATTEMPTS) {
    await pq(`UPDATE webhook_deliveries SET status='failed', attempts=$2, response_status=$3, response_ms=$4, error=$5, failed_at=now() WHERE id=$1`, [d.id, attempt, r.status || null, r.ms, error]);
    const ep = await pone<any>(`UPDATE webhook_endpoints SET consecutive_failures=consecutive_failures+1, last_delivery_at=now(), last_status=$2, last_error=$3
                                WHERE id=$1 RETURNING consecutive_failures, url`, [d.endpoint_id, r.status || null, error]);
    if (ep && ep.consecutive_failures >= DEAD_AFTER) await declareDead(d.tenant_id, d.endpoint_id, ep.url);
    return;
  }
  const wait = BACKOFF_SECONDS[attempt - 1];
  await pq(`UPDATE webhook_deliveries SET status='queued', attempts=$2, response_status=$3, response_ms=$4, error=$5, next_attempt_at=now() + make_interval(secs => $6)
            WHERE id=$1`, [d.id, attempt, r.status || null, r.ms, error, wait]);
  await pq(`UPDATE webhook_endpoints SET last_delivery_at=now(), last_status=$2, last_error=$3 WHERE id=$1`, [d.endpoint_id, r.status || null, error]);
}

/**
 * Ten deliveries in a row that ran the whole ladder and still failed is a receiver that is gone, not one
 * that is busy. It stops being sent to, its queue is cancelled, and the shop is told — events keep being
 * recorded while it exists, so switching it back on starts from the next one rather than from silence.
 */
async function declareDead(tenantId: string, endpointId: string, url: string): Promise<void> {
  await pq(`UPDATE webhook_endpoints SET status='dead' WHERE id=$1 AND status='active'`, [endpointId]);
  await pq(`UPDATE webhook_deliveries SET status='cancelled', error='endpoint dead' WHERE endpoint_id=$1 AND status='queued'`, [endpointId]);
  await withTenant(tenantId, (c) => notify(c, tenantId, {
    kind: 'webhook_dead', severity: 'warn',
    title: 'عنوان webhook بطّل يرد', body: `${url} فشل ${DEAD_AFTER} مرات ورا بعض، فوقّفناه. صلّحه وشغّله تاني من «الـ Webhooks».`,
    link: '/webhooks', permission: 'api.view', dedupeKey: `webhook_dead:${endpointId}`,
  })).catch(() => { /* the shop not being told is bad; the dispatcher stopping is worse */ });
}

let stuckAt = 0;
export async function webhookTick(): Promise<void> {
  // a 'sending' row older than two minutes was claimed by a process that died mid-send: back in the queue
  if (Date.now() - stuckAt > 60_000) {
    stuckAt = Date.now();
    await pq(`UPDATE webhook_deliveries SET status='queued', next_attempt_at=now() WHERE status='sending' AND updated_at < now() - interval '2 minutes'`).catch(() => undefined);
    await pq(`UPDATE webhook_deliveries SET status='cancelled', error='expired' WHERE status='queued' AND created_at < now() - make_interval(days => $1)`, [EXPIRE_AFTER_DAYS]).catch(() => undefined);
  }
  for (let round = 0; round < MAX_ROUNDS_PER_TICK; round++) {
    let batch: Claimed[];
    try { batch = await claim(); } catch { return; }
    if (!batch.length) return;
    for (let i = 0; i < batch.length; i += CONCURRENCY) {
      await Promise.all(batch.slice(i, i + CONCURRENCY).map((d) => deliver(d).catch(() => undefined)));
    }
    if (batch.length < BATCH) return;
  }
}
