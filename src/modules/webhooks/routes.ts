import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, like, page } from '../../platform/http';
import { can, need, needModule, staff, tenant } from '../../platform/auth';
import { auditIn } from '../../platform/audit';
import { randomToken, seal } from '../../platform/crypto';
import { hit } from '../../platform/redis';
import { TOPICS, TEST_TOPIC, topicDef } from './topics';
import { vetUrl } from './outbound';
import { emitTest, BACKOFF_SECONDS, DEAD_AFTER, MAX_ATTEMPTS } from './service';

/**
 * The shop's own screen for where its events go. The secret is written once and never returned: sealed
 * into the row, shown at creation and at rotation, afterwards only `whsec_…a91f`. Subscribing to a topic
 * needs the permission that topic names — on creation, on every edit, and when reading a delivery's
 * payload — so a role that may not see the takings cannot point them at a URL or read them out of the log.
 */

const endpointView = (r: any) => ({
  id: r.id, url: r.url, description: r.description, topics: r.topics || [], status: r.status,
  secret_hint: r.secret_hint, consecutive_failures: r.consecutive_failures,
  last_delivery_at: r.last_delivery_at, last_status: r.last_status, last_error: r.last_error,
  created_at: r.created_at, updated_at: r.updated_at,
  sent_7d: Number(r.sent_7d || 0), failed_7d: Number(r.failed_7d || 0),
});

const mintSecret = () => { const s = `whsec_${randomToken(24)}`; return { secret: s, enc: seal(s), hint: `whsec_…${s.slice(-4)}` }; };

function assertTopics(req: any, topics: string[]): string[] {
  const t = tenant(req);
  const clean = [...new Set(topics.map((x) => x.trim()).filter(Boolean))];
  if (!clean.length) throw errors.validation('Pick at least one topic', 'اختار حدث واحد على الأقل');
  for (const k of clean) {
    const def = topicDef(k);
    if (!def) throw errors.validation(`Unknown topic ${k}`, 'فيه حدث مش معروف');
    if (!t.modules.has(def.module)) throw errors.moduleOff(def.module);
    if (!can(req, def.permission)) throw errors.forbidden(`Subscribing to ${k} needs ${def.permission}`, def.permission);
  }
  return clean;
}

export async function webhookRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('api_access'));

  app.get('/webhooks', { preHandler: need('api.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const eps = await rows<any>(c, `
        SELECT e.*,
               (SELECT count(*) FROM webhook_deliveries d WHERE d.endpoint_id = e.id AND d.status='sent' AND d.created_at > now() - interval '7 days') AS sent_7d,
               (SELECT count(*) FROM webhook_deliveries d WHERE d.endpoint_id = e.id AND d.status IN ('failed','cancelled') AND d.created_at > now() - interval '7 days') AS failed_7d
          FROM webhook_endpoints e WHERE e.tenant_id=$1 AND e.status <> 'deleted' ORDER BY e.created_at DESC`, [t.id]);
      const counts = await row<any>(c, `SELECT
          count(*) FILTER (WHERE status='queued')::int AS queued,
          count(*) FILTER (WHERE status='sent' AND created_at > now() - interval '7 days')::int AS sent_7d,
          count(*) FILTER (WHERE status='failed' AND created_at > now() - interval '7 days')::int AS failed_7d
        FROM webhook_deliveries WHERE tenant_id=$1`, [t.id]);
      return {
        endpoints: eps.map(endpointView),
        topics: TOPICS.map((x) => ({ key: x.key, ar: x.ar, en: x.en, module: x.module, module_on: t.modules.has(x.module), allowed: can(req, x.permission) })),
        counts,
        rules: { max_attempts: MAX_ATTEMPTS, backoff_seconds: BACKOFF_SECONDS, dead_after: DEAD_AFTER, timeout_seconds: 5, signature_window_seconds: 300 },
      };
    });
  });

  const endpointIn = z.object({
    url: z.string().trim().min(8).max(300),
    description: z.string().trim().max(200).nullish(),
    topics: z.array(z.string().trim().max(60)).min(1).max(20),
  });

  /** The one moment the secret exists outside the caller's hands. */
  app.post('/webhooks/endpoints', { preHandler: need('api.manage') }, async (req, reply) => {
    const b = endpointIn.parse(req.body); const t = tenant(req);
    const topics = assertTopics(req, b.topics);
    const u = await vetUrl(b.url);
    const { secret, enc, hint } = mintSecret();
    const out = await withTenant(t.id, async (c) => {
      const n = (await row<any>(c, `SELECT count(*)::int AS n FROM webhook_endpoints WHERE tenant_id=$1 AND status <> 'deleted'`, [t.id]))!.n;
      if (n >= 10) throw errors.state('Ten endpoints is the ceiling for one store', 'عشر عناوين هو الحد للحساب الواحد');
      if (await row(c, `SELECT 1 FROM webhook_endpoints WHERE tenant_id=$1 AND url=$2 AND status <> 'deleted'`, [t.id, u.toString()])) {
        throw errors.conflict('That URL is already registered', 'العنوان ده مسجّل بالفعل');
      }
      const r = await row<any>(c, `INSERT INTO webhook_endpoints (tenant_id, url, description, topics, secret_enc, secret_hint, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [t.id, u.toString(), b.description ?? null, topics, enc, hint, staff(req).id]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'webhook.created', target: { type: 'webhook_endpoint', id: r!.id, label: u.hostname }, after: { url: u.toString(), topics, hint } });
      return r;
    });
    reply.code(201);
    return { endpoint: endpointView(out), secret };
  });

  app.put('/webhooks/endpoints/:id', { preHandler: need('api.manage') }, async (req) => {
    const { id } = idParam.parse(req.params); const t = tenant(req);
    const b = endpointIn.partial().extend({ status: z.enum(['active', 'paused']).nullish() }).parse(req.body || {});
    const topics = b.topics ? assertTopics(req, b.topics) : null;
    const u = b.url ? await vetUrl(b.url) : null;
    return withTenant(t.id, async (c) => {
      const before = await row<any>(c, `SELECT * FROM webhook_endpoints WHERE id=$1 AND tenant_id=$2 AND status <> 'deleted' FOR UPDATE`, [id, t.id]);
      if (!before) throw errors.notFound('Endpoint');
      // topics already on the row are re-checked too: a role narrowed since the endpoint was made must not keep them by inertia
      if (!topics) assertTopics(req, before.topics || []);
      // bringing a dead endpoint back is a decision, and it starts from a clean count
      const status = b.status ?? (before.status === 'dead' ? 'dead' : before.status);
      const r = await row<any>(c, `UPDATE webhook_endpoints SET
          url = coalesce($3, url), description = coalesce($4, description), topics = coalesce($5, topics),
          status = $6, consecutive_failures = CASE WHEN $6 = 'active' AND status <> 'active' THEN 0 ELSE consecutive_failures END
        WHERE id=$1 AND tenant_id=$2 RETURNING *`,
        [id, t.id, u ? u.toString() : null, b.description === undefined ? null : b.description, topics, status]);
      if (status === 'paused' || (before.status === 'active' && status !== 'active')) {
        await c.query(`UPDATE webhook_deliveries SET status='cancelled', error='endpoint paused' WHERE endpoint_id=$1 AND tenant_id=$2 AND status='queued'`, [id, t.id]);
      }
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'webhook.updated', target: { type: 'webhook_endpoint', id, label: r!.url }, before: { url: before.url, topics: before.topics, status: before.status }, after: { url: r!.url, topics: r!.topics, status: r!.status } });
      return endpointView(r);
    });
  });

  /** A new secret, shown once. The old one stops signing at that moment — a secret rotated because it leaked must not keep forging valid deliveries. */
  app.post('/webhooks/endpoints/:id/rotate-secret', { preHandler: need('api.manage') }, async (req) => {
    const { id } = idParam.parse(req.params); const t = tenant(req);
    const { secret, enc, hint } = mintSecret();
    return withTenant(t.id, async (c) => {
      const r = await row<any>(c, `UPDATE webhook_endpoints SET secret_enc=$3, secret_hint=$4 WHERE id=$1 AND tenant_id=$2 AND status <> 'deleted' RETURNING *`, [id, t.id, enc, hint]);
      if (!r) throw errors.notFound('Endpoint');
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'webhook.secret_rotated', target: { type: 'webhook_endpoint', id, label: r.url }, after: { hint } });
      return { endpoint: endpointView(r), secret };
    });
  });

  /** Writes a test delivery; the clock sends it like anything else, so what the screen shows is the real path. */
  app.post('/webhooks/endpoints/:id/test', { preHandler: need('api.manage') }, async (req) => {
    const { id } = idParam.parse(req.params); const t = tenant(req);
    if (!(await hit(`rl:wh_test:${t.id}`, 10, 3600))) throw errors.rateLimited();
    return withTenant(t.id, async (c) => {
      const ep = await row<any>(c, `SELECT status FROM webhook_endpoints WHERE id=$1 AND tenant_id=$2 AND status <> 'deleted'`, [id, t.id]);
      if (!ep) throw errors.notFound('Endpoint');
      if (ep.status !== 'active') throw errors.state('Only an active endpoint can be tested', 'العنوان لازم يكون شغّال عشان يتجرّب');
      return { delivery_id: await emitTest(c, t.id, id, staff(req).username) };
    });
  });

  /** The row and its history stay: the log has to be able to say where the shop's data went and for how long. */
  app.delete('/webhooks/endpoints/:id', { preHandler: need('api.manage') }, async (req) => {
    const { id } = idParam.parse(req.params); const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const r = await row<any>(c, `UPDATE webhook_endpoints SET status='deleted' WHERE id=$1 AND tenant_id=$2 AND status <> 'deleted' RETURNING url`, [id, t.id]);
      if (!r) throw errors.notFound('Endpoint');
      await c.query(`UPDATE webhook_deliveries SET status='cancelled', error='endpoint deleted' WHERE endpoint_id=$1 AND tenant_id=$2 AND status='queued'`, [id, t.id]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'webhook.deleted', target: { type: 'webhook_endpoint', id, label: r.url } });
      return { ok: true };
    });
  });

  app.get('/webhooks/deliveries', { preHandler: need('api.view') }, async (req) => {
    const t = tenant(req); const p = page(req.query);
    const f = z.object({ endpoint_id: z.string().uuid().nullish(), topic: z.string().trim().max(60).nullish(), status: z.enum(['queued', 'sending', 'sent', 'failed', 'cancelled']).nullish(), q: z.string().trim().max(120).nullish() }).parse(req.query || {});
    return withTenant(t.id, async (c) => {
      const where: string[] = ['d.tenant_id = $1']; const args: any[] = [t.id];
      if (f.endpoint_id) { args.push(f.endpoint_id); where.push(`d.endpoint_id = $${args.length}`); }
      if (f.topic) { args.push(f.topic); where.push(`d.topic = $${args.length}`); }
      if (f.status) { args.push(f.status); where.push(`d.status = $${args.length}`); }
      if (f.q) { args.push(like(f.q)); where.push(`(e.url ILIKE $${args.length} OR d.error ILIKE $${args.length} OR ev.subject_label ILIKE $${args.length})`); }
      const w = where.join(' AND ');
      const from = `FROM webhook_deliveries d JOIN webhook_endpoints e ON e.id = d.endpoint_id JOIN webhook_events ev ON ev.id = d.event_id`;
      const total = Number((await row<any>(c, `SELECT count(*)::int AS n ${from} WHERE ${w}`, args))!.n);
      args.push(p.limit, p.offset);
      const items = await rows<any>(c, `SELECT d.id, d.endpoint_id, e.url, d.topic, d.status, d.attempts, d.manual_retries, d.next_attempt_at, d.response_status, d.response_ms, d.error,
          d.sent_at, d.failed_at, d.created_at, ev.seq, ev.subject_type, ev.subject_label
        ${from} WHERE ${w} ORDER BY d.created_at DESC LIMIT $${args.length - 1} OFFSET $${args.length}`, args);
      return { items: items.map((r) => ({ ...r, seq: Number(r.seq) })), total, limit: p.limit, offset: p.offset };
    });
  });

  /** The frozen payload is shown only to somebody who may see the thing it describes. */
  app.get('/webhooks/deliveries/:id', { preHandler: need('api.view') }, async (req) => {
    const { id } = idParam.parse(req.params); const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const d = await row<any>(c, `SELECT d.*, e.url, ev.seq, ev.at AS event_at, ev.subject_type, ev.subject_id, ev.subject_label, ev.branch_id, ev.payload
        FROM webhook_deliveries d JOIN webhook_endpoints e ON e.id = d.endpoint_id JOIN webhook_events ev ON ev.id = d.event_id
        WHERE d.id=$1 AND d.tenant_id=$2`, [id, t.id]);
      if (!d) throw errors.notFound('Delivery');
      const def = topicDef(d.topic);
      const mayRead = d.topic === TEST_TOPIC || (def ? can(req, def.permission) : false);
      return {
        id: d.id, endpoint_id: d.endpoint_id, url: d.url, topic: d.topic, status: d.status, attempts: d.attempts, manual_retries: d.manual_retries,
        next_attempt_at: d.next_attempt_at, response_status: d.response_status, response_ms: d.response_ms, error: d.error,
        sent_at: d.sent_at, failed_at: d.failed_at, created_at: d.created_at,
        event: { id: d.event_id, seq: Number(d.seq), at: d.event_at, subject: { type: d.subject_type, id: d.subject_id, label: d.subject_label }, branch_id: d.branch_id, payload: mayRead ? d.payload : null },
        payload_hidden: !mayRead,
        headers: ['X-Uplink-Signature', 'X-Uplink-Timestamp', 'X-Uplink-Event-Id', 'X-Uplink-Topic', 'X-Uplink-Delivery-Id', 'X-Uplink-Attempt'],
      };
    });
  });

  /** A failed or cancelled row goes back to the queue with the same event, and the row remembers it was asked to. */
  app.post('/webhooks/deliveries/:id/retry', { preHandler: need('api.manage') }, async (req) => {
    const { id } = idParam.parse(req.params); const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const d = await row<any>(c, `SELECT d.status, e.status AS ep_status FROM webhook_deliveries d JOIN webhook_endpoints e ON e.id = d.endpoint_id WHERE d.id=$1 AND d.tenant_id=$2`, [id, t.id]);
      if (!d) throw errors.notFound('Delivery');
      if (d.ep_status !== 'active') throw errors.state('The endpoint is not active', 'العنوان مش شغّال — شغّله الأول');
      if (d.status !== 'failed' && d.status !== 'cancelled') throw errors.state('Only a failed delivery can be retried', 'اللي بيتعاد هو اللي فشل بس');
      const r = await row<any>(c, `UPDATE webhook_deliveries SET status='queued', attempts=0, manual_retries=manual_retries+1, next_attempt_at=now(), error=NULL, failed_at=NULL
        WHERE id=$1 AND tenant_id=$2 RETURNING id, status, manual_retries`, [id, t.id]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'webhook.retried', target: { type: 'webhook_delivery', id } });
      return r;
    });
  });
}
