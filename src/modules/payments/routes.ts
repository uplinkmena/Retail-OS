import fs from 'fs';
import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { row, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, page } from '../../platform/http';
import { need, needModule, staff, tenant } from '../../platform/auth';
import { auditIn } from '../../platform/audit';
import { variantPath } from '../../platform/media';
import { serviceCtx } from '../services/routes';
import { confirmIntent, expireIntents, intentView, listIntents, paymentSettings, rejectIntent, type SettleCtx } from './service';

/** The shop's side: what is waiting, who paid what, and the one button that turns a promise into money. */
export async function paymentRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('online_payments'));

  app.get('/payments', { preHandler: need('payment.view') }, async (req) => {
    const t = tenant(req); const p = page(req.query);
    const f = z.object({ status: z.string().trim().max(20).nullish(), kind: z.string().trim().max(30).nullish(), customer_id: z.string().uuid().nullish() }).parse(req.query || {});
    return withTenant(t.id, async (c) => {
      await expireIntents(c, t.id);
      const list = await listIntents(c, t.id, { ...f, limit: p.limit, offset: p.offset });
      const waiting = await row<any>(c, `SELECT count(*)::int AS n, coalesce(sum(amount),0) AS amount FROM payment_intents WHERE tenant_id=$1 AND status='submitted'`, [t.id]);
      return { ...list, limit: p.limit, offset: p.offset, waiting: { count: waiting!.n, amount: Number(waiting!.amount) }, settings: paymentSettings(t.settings) };
    });
  });

  app.get('/payments/:id', { preHandler: need('payment.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const i = await row<any>(c, `SELECT i.*, cu.name AS customer_name, cu.phone AS customer_phone FROM payment_intents i LEFT JOIN customers cu ON cu.id = i.customer_id AND cu.tenant_id = i.tenant_id WHERE i.tenant_id=$1 AND i.id=$2`, [t.id, id]);
      if (!i) throw errors.notFound('Payment');
      const events = await (await import('../../platform/db')).rows<any>(c, `SELECT at, kind, actor_type, actor_label, data FROM payment_events WHERE tenant_id=$1 AND intent_id=$2 ORDER BY at`, [t.id, id]);
      return { ...intentView(i), customer_phone: i.customer_phone, events };
    });
  });

  /** The receipt the customer attached. Never public: it is served here, to somebody who may confirm, and nowhere else. */
  app.get('/payments/:id/proof', { preHandler: need('payment.view') }, async (req, reply) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const m = await withTenant(t.id, (c) => row<any>(c, `SELECT m.storage_key FROM payment_intents i JOIN media_assets m ON m.id = i.proof_media_id WHERE i.tenant_id=$1 AND i.id=$2`, [t.id, id]));
    const file = m ? variantPath(m.storage_key, 'md') : null;
    if (!file) return reply.code(404).send({ error: 'not_found' });
    reply.header('Content-Type', 'image/webp').header('Cache-Control', 'private, no-store').header('X-Content-Type-Options', 'nosniff');
    return reply.send(fs.createReadStream(file));
  });

  const settle = (req: FastifyRequest): SettleCtx => {
    const t = tenant(req); const s = staff(req);
    return { actor: actorOf(req), userId: s.id, userLabel: s.name, appointment: serviceCtx(req), instalment: { tenantId: t.id, actor: actorOf(req), userId: s.id, userLabel: s.name } };
  };

  app.post('/payments/:id/confirm', { preHandler: need('payment.confirm') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ note: z.string().trim().max(300).nullish() }).parse(req.body || {});
    return withTenant(t.id, async (c) => intentView(await confirmIntent(c, t.id, id, settle(req), b.note ?? null)));
  });

  app.post('/payments/:id/reject', { preHandler: need('payment.confirm') }, async (req) => {
    const t = tenant(req); const s = staff(req); const { id } = idParam.parse(req.params);
    const b = z.object({ reason: z.string().trim().min(3).max(300) }).parse(req.body);
    return withTenant(t.id, async (c) => intentView(await rejectIntent(c, t.id, id, { actor: actorOf(req), userId: s.id, userLabel: s.name }, b.reason)));
  });

  /** The accounts a customer is told to pay into. Written by the owner, shown frozen on every request made after. */
  app.put('/payments/settings', { preHandler: need('settings.manage') }, async (req) => {
    const t = tenant(req);
    const b = z.object({
      enabled: z.boolean(),
      expire_hours: z.coerce.number().int().min(1).max(168).default(24),
      allow_orders: z.boolean().default(true), allow_deposits: z.boolean().default(true), allow_installments: z.boolean().default(false),
      methods: z.array(z.object({
        key: z.string().trim().regex(/^[a-z0-9_-]{2,30}$/), label: z.string().trim().min(2).max(60), account: z.string().trim().min(3).max(120),
        instructions: z.string().trim().max(400).nullish(), enabled: z.boolean().default(true),
      })).max(6),
    }).parse(req.body);
    if (b.enabled && !b.methods.some((m) => m.enabled)) throw errors.validation('Add at least one way to pay', 'ضيف طريقة دفع واحدة على الأقل قبل ما تشغّله');
    return withTenant(t.id, async (c) => {
      const cur = await row<any>(c, `SELECT settings FROM tenants WHERE id=$1 FOR UPDATE`, [t.id]);
      const next = { ...(cur!.settings || {}), payments: b };
      await c.query(`UPDATE tenants SET settings=$2 WHERE id=$1`, [t.id, JSON.stringify(next)]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'store.payments_updated', before: { payments: cur!.settings?.payments ?? null }, after: { payments: b } });
      return { settings: paymentSettings(next) };
    });
  });
}
