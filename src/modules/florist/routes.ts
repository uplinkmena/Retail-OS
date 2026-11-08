import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, optText } from '../../platform/http';
import { need, needModule, staff, tenant } from '../../platform/auth';
import { posCtx } from '../pos/routes';
import { type FlCtx, SLOTS, createOrder, moveOrder, orderOut, reminded, saveOccasion, upcoming } from './core';

/** The florist's doors: the day's deliveries by slot, orders, the card, and customers' occasions. */

const uuid = z.string().uuid();
const fctx = (req: FastifyRequest): FlCtx => {
  const t = tenant(req); const s = staff(req);
  return { tenantId: t.id, actor: actorOf(req), userId: s?.id ?? null, userLabel: s?.name ?? 'النظام', timezone: t.timezone, settings: t.settings, modules: t.modules };
};
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export async function floristRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('florist'));

  /** A day's deliveries by slot (today by default), what is late from before, sales and occasions coming up. */
  app.get('/florist/day', { preHandler: need('florist.view') }, async (req) => {
    const t = tenant(req); const today = new Date().toLocaleDateString('en-CA', { timeZone: t.timezone });
    const q = z.object({ day: day.optional() }).parse(req.query || {}); const d = q.day || today;
    return withTenant(t.id, async (c) => {
      const orders = (await rows<any>(c, `SELECT * FROM fl_orders WHERE tenant_id=$1 AND status<>'cancelled' AND (deliver_on=$2::date OR ($2::date=$3::date AND deliver_on < $3::date AND status NOT IN ('delivered')))
          ORDER BY deliver_on, slot NULLS LAST, created_at`, [t.id, d, today])).map(orderOut);
      const sales = await row<any>(c, `SELECT count(*)::int AS n, coalesce(sum(s.total),0) AS total FROM sales s WHERE s.tenant_id=$1 AND (s.created_at AT TIME ZONE $3)::date=$2::date AND s.status='completed'`, [t.id, today, t.timezone]);
      const ahead = (await row<any>(c, `SELECT count(*)::int AS n FROM fl_orders WHERE tenant_id=$1 AND status NOT IN ('delivered','cancelled') AND deliver_on > $2::date`, [t.id, today]))!.n;
      return { day: d, today, slots: SLOTS, orders, occasions: (await upcoming(c, t.id, t.timezone, 10)).filter((o) => o.last_reminded_year !== Number(today.slice(0, 4)) || o.days_left === 0),
        counts: { orders: orders.filter((o) => o.deliver_on === d).length, late: orders.filter((o) => o.deliver_on < d).length, delivered: orders.filter((o) => o.status === 'delivered').length, ahead, sales: sales?.n ?? 0, total: Number(sales?.total || 0) } };
    });
  });
  app.get('/florist/orders', { preHandler: need('florist.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ status: z.enum(['open', 'delivered', 'cancelled']).default('open') }).parse(req.query || {});
    const st = q.status === 'open' ? ['new', 'preparing', 'ready', 'out'] : [q.status];
    return withTenant(t.id, async (c) => ({ items: (await rows<any>(c, `SELECT * FROM fl_orders WHERE tenant_id=$1 AND status = ANY($2::text[]) ORDER BY ${q.status === 'open' ? 'deliver_on, slot NULLS LAST' : 'created_at DESC'} LIMIT 300`, [t.id, st])).map(orderOut) }));
  });
  app.get('/florist/orders/:id', { preHandler: need('florist.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => { const o = await row<any>(c, `SELECT o.*, s.code AS sale_code FROM fl_orders o LEFT JOIN sales s ON s.id=o.sale_id AND s.tenant_id=o.tenant_id WHERE o.tenant_id=$1 AND o.id=$2`, [t.id, id]); if (!o) throw errors.notFound('Order'); return orderOut(o); });
  });
  app.post('/florist/orders', { preHandler: [need('florist.order'), need('pos.sell')] }, async (req, reply) => {
    const t = tenant(req);
    const b = z.object({
      register_id: uuid, customer_id: uuid.nullish(), customer_label: z.string().trim().min(2).max(80), phone: optText(30), recipient_name: z.string().trim().min(2).max(80), recipient_phone: optText(30),
      address: optText(300), map_url: optText(500), pickup: z.boolean().default(false), deliver_on: day, slot: optText(20), card_message: optText(400), card_from: optText(80), anonymous: z.boolean().default(false),
      items: z.array(z.object({ variant_id: uuid, qty: z.coerce.number().positive().max(1000), note: optText(120) })).min(1).max(40), delivery_fee: z.coerce.number().min(0).max(1e6).default(0), notes: optText(300),
      payments: z.array(z.object({ method: z.enum(['cash', 'card', 'wallet', 'transfer', 'credit']), amount: z.coerce.number().positive().max(1e9), reference: optText(60) })).min(1).max(3),
    }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, async (c) => createOrder(c, fctx(req), await posCtx(app, c, req, b.register_id), b));
  });
  app.post('/florist/orders/:id/:to', { preHandler: need('florist.deliver') }, async (req) => {
    const t = tenant(req); const p = z.object({ id: uuid, to: z.enum(['preparing', 'ready', 'out', 'delivered', 'cancelled']) }).parse(req.params);
    const b = z.object({ driver: optText(80), received_by: optText(80) }).parse(req.body || {});
    return withTenant(t.id, (c) => moveOrder(c, fctx(req), p.id, p.to, b));
  });

  /* ---------------- occasions */
  app.get('/florist/occasions', { preHandler: need('florist.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({ upcoming: await upcoming(c, t.id, t.timezone, 45),
      all: await rows<any>(c, `SELECT o.*, cu.name AS customer_name, cu.phone AS customer_phone FROM fl_occasions o JOIN customers cu ON cu.id=o.customer_id AND cu.tenant_id=o.tenant_id WHERE o.tenant_id=$1 AND o.status='active' ORDER BY o.month, o.day`, [t.id]) }));
  });
  const occIn = z.object({ customer_id: uuid, title: z.string().trim().min(2).max(80), month: z.coerce.number().int().min(1).max(12), day: z.coerce.number().int().min(1).max(31), notes: optText(200) });
  app.post('/florist/occasions', { preHandler: need('florist.order') }, async (req, reply) => {
    const t = tenant(req); const b = occIn.parse(req.body); reply.code(201);
    return withTenant(t.id, (c) => saveOccasion(c, fctx(req), b));
  });
  app.put('/florist/occasions/:id', { preHandler: need('florist.order') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = occIn.extend({ status: z.enum(['active', 'archived']).optional() }).parse(req.body);
    return withTenant(t.id, (c) => saveOccasion(c, fctx(req), { ...b, id }));
  });
  app.post('/florist/occasions/:id/reminded', { preHandler: need('florist.order') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    await withTenant(t.id, (c) => reminded(c, fctx(req), id));
    return { ok: true };
  });
}
