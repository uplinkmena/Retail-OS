import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant, pq } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam } from '../../platform/http';
import { need, needModule, staff, tenant } from '../../platform/auth';
import { auditIn } from '../../platform/audit';
import { API_SCOPES } from '../../catalog/api-scopes';
import { assertActsAs, assertScopes, keyView, listKeys, mint } from './keys';
import { RATE_PER_MINUTE } from './guard';
import { SWEEP_AFTER_DAYS } from './idempotency';

/**
 * The shop's own screen for the keys it hands out. Minting one is an owner-level decision — a key outlives
 * the person who made it — so `api.manage` is out of every role preset but the owner's.
 */
export async function apiKeyRoutes(app: FastifyInstance) {
  app.get('/api-keys', { preHandler: [need('api.view'), needModule('api_access')] }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const keys = await listKeys(c, t.id);
      const staffRows = await rows<any>(c, `SELECT id, name, username FROM users WHERE tenant_id=$1 AND status='active' AND deleted_at IS NULL ORDER BY name`, [t.id]);
      const branches = await rows<any>(c, `SELECT id, name FROM branches WHERE tenant_id=$1 ORDER BY name`, [t.id]);
      return {
        keys: keys.map(keyView),
        scopes: API_SCOPES.map((s) => ({ key: s.key, ar: s.ar, en: s.en, module: s.module ?? null, available: !s.module || t.modules.has(s.module) })),
        staff: staffRows, branches,
        rate: { limit: RATE_PER_MINUTE, window_seconds: 60 },
        receipts_kept_days: SWEEP_AFTER_DAYS,
      };
    });
  });

  const keyIn = z.object({
    name: z.string().trim().min(2).max(60),
    scopes: z.array(z.string().trim().max(40)).min(1).max(20),
    branch_id: z.string().uuid().nullish(),
    acts_as_user_id: z.string().uuid().nullish(),
    expires_in_days: z.coerce.number().int().min(1).max(3650).nullish(),
  });

  /** The one moment the key exists outside the caller's hands. */
  app.post('/api-keys', { preHandler: [need('api.manage'), needModule('api_access')] }, async (req, reply) => {
    const b = keyIn.parse(req.body); const t = tenant(req); const me = staff(req);
    const scopes = assertScopes(b.scopes);
    for (const s of scopes) {
      const def = API_SCOPES.find((x) => x.key === s)!;
      if (def.module && !t.modules.has(def.module)) throw errors.moduleOff(def.module);
    }
    const actsAs = b.acts_as_user_id || me.id;
    const { key, hash, hint } = mint();
    const out = await withTenant(t.id, async (c) => {
      await assertActsAs(c, t.id, actsAs);
      if (b.branch_id && !(await row(c, `SELECT 1 FROM branches WHERE id=$1 AND tenant_id=$2`, [b.branch_id, t.id]))) throw errors.notFound('Branch');
      const r = await row<any>(c, `INSERT INTO api_keys (tenant_id, name, key_hash, key_hint, scopes, acts_as_user_id, branch_id, expires_at, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7, CASE WHEN $8::int IS NULL THEN NULL ELSE now() + make_interval(days => $8::int) END, $9) RETURNING *`,
        [t.id, b.name, hash, hint, scopes, actsAs, b.branch_id ?? null, b.expires_in_days ?? null, me.id]);
      await auditIn(c, {
        tenantId: t.id, actor: actorOf(req), action: 'api_key.created',
        target: { type: 'api_key', id: r!.id, label: b.name },
        // built by hand from named fields: snapshot()'s redaction does not know the word "key"
        after: { name: b.name, hint, scopes, branch_id: b.branch_id ?? null, acts_as_user_id: actsAs, expires_at: r!.expires_at },
      });
      return r;
    });
    reply.code(201);
    return { key: keyView(out), secret: key };
  });

  /**
   * Only the harmless half of a key may be edited. Widening a live key's scopes in place is the escalation
   * everything else here is careful about — a wider key is a new key, and making one is a decision somebody
   * takes on purpose.
   */
  app.put('/api-keys/:id', { preHandler: [need('api.manage'), needModule('api_access')] }, async (req) => {
    const { id } = idParam.parse(req.params); const t = tenant(req);
    const b = z.object({ name: z.string().trim().min(2).max(60).nullish(), expires_in_days: z.coerce.number().int().min(1).max(3650).nullish() }).parse(req.body || {});
    return withTenant(t.id, async (c) => {
      const before = await row<any>(c, `SELECT * FROM api_keys WHERE id=$1 AND tenant_id=$2`, [id, t.id]);
      if (!before) throw errors.notFound('API key');
      if (before.status !== 'active') throw errors.state('That key is revoked', 'المفتاح ده ملغي');
      const r = await row<any>(c, `UPDATE api_keys SET name = coalesce($3, name),
          expires_at = CASE WHEN $4::int IS NULL THEN expires_at ELSE now() + make_interval(days => $4::int) END
        WHERE id=$1 AND tenant_id=$2 RETURNING *`, [id, t.id, b.name ?? null, b.expires_in_days ?? null]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'api_key.updated', target: { type: 'api_key', id, label: r!.name }, after: { name: r!.name, expires_at: r!.expires_at } });
      return keyView(r);
    });
  });

  /** Dead on the very next request, because the guard caches nothing. */
  app.post('/api-keys/:id/revoke', { preHandler: [need('api.manage'), needModule('api_access')] }, async (req) => {
    const { id } = idParam.parse(req.params); const t = tenant(req);
    const b = z.object({ reason: z.string().trim().min(3).max(200) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const r = await row<any>(c, `UPDATE api_keys SET status='revoked', revoked_at=now(), revoked_by=$3, revoke_reason=$4
        WHERE id=$1 AND tenant_id=$2 AND status='active' RETURNING *`, [id, t.id, staff(req).id, b.reason]);
      if (!r) throw errors.notFound('Active API key');
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'api_key.revoked', target: { type: 'api_key', id, label: r.name }, after: { reason: b.reason } });
      return keyView(r);
    });
  });
}

/**
 * Receipts have a shelf life, and this is what makes it true. It throttles itself like every other tick:
 * the dispatcher calls it every five seconds, and it does something once a day.
 */
let lastSweep = 0;
export async function apiSweepTick(): Promise<void> {
  if (Date.now() - lastSweep < 20 * 3600 * 1000) return;
  lastSweep = Date.now();
  try { await pq(`DELETE FROM api_idempotency WHERE at < now() - make_interval(days => $1::int)`, [SWEEP_AFTER_DAYS]); }
  catch { /* the sweep tries again tomorrow */ }
}
