import { PoolClient } from 'pg';
import { FastifyRequest } from 'fastify';
import { sha256 } from '../../platform/crypto';
import { errors } from '../../platform/errors';
import { row } from '../../platform/db';

/**
 * A receipt for a write that already happened.
 *
 * The rule a caller can rely on: **the same key and the same body give the same answer, and the work happens
 * once.** A different body under the same key is a conflict, not a replay — the client changed its mind and
 * we did not, and quietly doing the new thing under the old receipt would be the worst of both.
 *
 * It is read first and inserted inside the same transaction as the work, so a retry that arrives while the
 * first is still running loses the race on the unique index and its own work rolls back whole. That is the
 * `offline_actions` guarantee, unchanged.
 */

export const idempotencyKey = (req: FastifyRequest): string | null => {
  const k = (req.headers['idempotency-key'] as string | undefined)?.trim();
  if (!k) return null;
  if (k.length < 8 || k.length > 120) throw errors.validation('Idempotency-Key must be 8 to 120 characters', 'مفتاح عدم التكرار لازم يكون من 8 لـ 120 حرف');
  return k;
};

export type Receipt = { status: number; response: any };

/** The answer we already gave, or nothing. A replay with different bytes is refused here. */
export async function priorAnswer(c: PoolClient, o: { tenantId: string; keyId: string; key: string; bodySha: string }): Promise<Receipt | null> {
  const r = await row<any>(c, `SELECT request_sha, status, response FROM api_idempotency WHERE tenant_id=$1 AND api_key_id=$2 AND key=$3`,
    [o.tenantId, o.keyId, o.key]);
  if (!r) return null;
  if (r.request_sha !== o.bodySha) {
    throw errors.conflict('That Idempotency-Key was used with a different body',
      'مفتاح عدم التكرار ده اتستخدم قبل كده بمحتوى مختلف — غيّر المفتاح لو ده طلب جديد');
  }
  return { status: r.status, response: r.response };
}

export async function writeReceipt(c: PoolClient, o: { tenantId: string; keyId: string; key: string; method: string; path: string; bodySha: string; status: number; response: any }): Promise<void> {
  await c.query(`INSERT INTO api_idempotency (tenant_id, api_key_id, key, method, path, request_sha, status, response)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [o.tenantId, o.keyId, o.key, o.method, o.path, o.bodySha, o.status, JSON.stringify(o.response)]);
}

export const bodySha = (body: any) => sha256(JSON.stringify(body ?? null));

/** A receipt has a shelf life, and something has to be able to delete it — which is why it is not append-only. */
export const SWEEP_AFTER_DAYS = 7;
