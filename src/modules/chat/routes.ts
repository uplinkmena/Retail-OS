import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, optText, page } from '../../platform/http';
import { need, needModule, staff, tenant } from '../../platform/auth';
import { auditIn } from '../../platform/audit';
import { score } from './parse';
import { cartTotal, sellable, sendCart, setLines } from './service';

/** The shop's «طلبات الشات»: carts waiting for a person, carts sent, carts that became orders. */
const view = (r: any) => ({
  id: r.id, code: r.code, phone: r.phone, customer_id: r.customer_id, customer_label: r.customer_label, raw_text: r.raw_text, status: r.status,
  lines: r.lines, unresolved: r.unresolved, parser: r.parser, review_reason: r.review_reason, total: cartTotal(r.lines || []),
  sent_at: r.sent_at, sent_by: r.sent_by, opened_at: r.opened_at, order_id: r.order_id, order_code: r.order_code ?? null, dismissed_reason: r.dismissed_reason,
  created_at: r.created_at, updated_at: r.updated_at,
});

export async function chatAdminRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('chat_ordering'));

  app.get('/chat-carts', { preHandler: need('order.view') }, async (req) => {
    const t = tenant(req);
    const q = z.object({ status: z.enum(['open', 'review', 'sent', 'opened', 'ordered', 'dismissed', 'all']).default('open') }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    return withTenant(t.id, async (c) => {
      const where = ['k.tenant_id=$1']; const params: any[] = [t.id];
      if (q.status === 'open') where.push(`k.status IN ('review','sent','opened')`);
      else if (q.status !== 'all') { params.push(q.status); where.push(`k.status=$${params.length}`); }
      const items = await rows<any>(c, `SELECT k.*, o.code AS order_code FROM chat_carts k LEFT JOIN orders o ON o.id=k.order_id AND o.tenant_id=k.tenant_id
        WHERE ${where.join(' AND ')} ORDER BY (k.status='review') DESC, k.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, limit, offset]);
      const counts = await rows<any>(c, `SELECT status, count(*)::int AS n FROM chat_carts WHERE tenant_id=$1 AND created_at > now() - interval '30 days' GROUP BY status`, [t.id]);
      return { items: items.map(view), counts: Object.fromEntries(counts.map((x) => [x.status, x.n])), limit, offset };
    });
  });

  app.get('/chat-carts/:id', { preHandler: need('order.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const k = await row<any>(c, `SELECT k.*, o.code AS order_code FROM chat_carts k LEFT JOIN orders o ON o.id=k.order_id AND o.tenant_id=k.tenant_id WHERE k.tenant_id=$1 AND k.id=$2`, [t.id, id]);
      if (!k) throw errors.notFound('Chat order');
      // what else this number wrote lately, so the person fixing it reads the whole conversation
      const messages = await rows<any>(c, `SELECT id, text, outcome, at FROM chat_messages WHERE tenant_id=$1 AND phone=$2 AND text IS NOT NULL ORDER BY at DESC LIMIT 10`, [t.id, k.phone]);
      return { cart: view(k), messages };
    });
  });

  /** A product finder that reads Arabic the way the parser does. */
  app.get('/chat-carts/products', { preHandler: need('order.view') }, async (req) => {
    const t = tenant(req);
    const q = z.object({ q: z.string().trim().min(1).max(60) }).parse(req.query || {});
    const all = await withTenant(t.id, (c) => sellable(c, t.id));
    return { items: all.map((it) => ({ ...it, score: score(q.q, it.name) })).filter((x) => x.score >= 0.4).sort((a, b) => b.score - a.score).slice(0, 12) };
  });

  app.put('/chat-carts/:id/lines', { preHandler: need('order.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ lines: z.array(z.object({ variant_id: z.string().uuid(), qty: z.coerce.number().positive().max(9999) })).max(100), keep_unresolved: z.boolean().default(false) }).parse(req.body);
    return withTenant(t.id, async (c) => ({ cart: view(await setLines(c, t.id, id, b.lines, b.keep_unresolved)) }));
  });

  app.post('/chat-carts/:id/send', { preHandler: need('order.manage') }, async (req) => {
    const t = tenant(req); const s = staff(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const k = await row<any>(c, `SELECT * FROM chat_carts WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [t.id, id]);
      if (!k) throw errors.notFound('Chat order');
      if (!['review', 'sent', 'opened'].includes(k.status)) throw errors.state('This one is closed', 'الطلب ده اتقفل');
      const out = await sendCart(c, t.id, k, s.username);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'chat_cart.sent', target: { type: 'chat_cart', id, label: k.code }, after: { lines: (k.lines || []).length, total: cartTotal(k.lines || []) } });
      return { cart: view(out) };
    });
  });

  app.post('/chat-carts/:id/dismiss', { preHandler: need('order.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ reason: optText(200) }).parse(req.body || {});
    return withTenant(t.id, async (c) => {
      const k = await row<any>(c, `UPDATE chat_carts SET status='dismissed', dismissed_reason=$3, token_hash=NULL WHERE tenant_id=$1 AND id=$2 AND status IN ('review','sent','opened') RETURNING *`, [t.id, id, b.reason]);
      if (!k) throw errors.state('This one is closed', 'الطلب ده اتقفل');
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'chat_cart.dismissed', target: { type: 'chat_cart', id, label: k.code }, reason: b.reason ?? undefined });
      return { cart: view(k) };
    });
  });
}
