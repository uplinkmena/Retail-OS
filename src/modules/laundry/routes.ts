import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, optText, phone } from '../../platform/http';
import { branchAllowed, need, needModule, staff, tenant } from '../../platform/auth';
import { auditIn } from '../../platform/audit';
import { hit } from '../../platform/redis';
import { num } from '../inventory/service';
import { m2 } from '../pos/service';
import { posCtx } from '../pos/routes';
import { shopperGuard } from '../orders/customer-auth';
import { notify } from '../messaging/service';
import { nextCounter } from '../catalog/service';
import {
  type LaundryCtx, type TicketIn, laundrySettings, LAUNDRY_DEFAULTS, SERVICES, SERVICE_AR, seedPrices, quote, activeSub, createTicket, receiveRequest, movePieces, takePayment, deliver, cancelTicket, sellSub, tell, ticketView,
} from './core';

/** The laundry's doors: the price list, the counter, the work, collection — and the customer's own. */

const uuid = z.string().uuid();
const method = z.enum(['cash', 'card', 'wallet', 'transfer']);
const service = z.enum(['wash_iron', 'iron', 'dry', 'wash']);
const payIn = z.object({ method, amount: z.coerce.number().positive().max(1e9), reference: optText(60) });
const localDay = (tz: string, plus = 0) => { const [y, m, d] = new Date().toLocaleDateString('en-CA', { timeZone: tz }).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + plus)).toISOString().slice(0, 10); };

export const lctx = (req: FastifyRequest): LaundryCtx => {
  const t = tenant(req); const s = staff(req);
  return { tenantId: t.id, actor: actorOf(req), userId: s?.id ?? null, userLabel: s?.name ?? 'النظام', timezone: t.timezone, settings: laundrySettings(t.settings) };
};
const branchOf = (req: FastifyRequest) => { const s = staff(req); return s.allBranches ? null : s.branchIds[0] ?? null; };

const pieceIn = z.object({ item_id: uuid, service, qty: z.coerce.number().positive().max(1000).optional(), color: optText(30), brand: optText(40), defects: z.array(z.string().trim().min(1).max(40)).max(10).default([]), note: optText(200) });
const ticketIn = z.object({
  customer_id: uuid.nullish(), customer_label: z.string().trim().min(2).max(80), phone, pieces: z.array(pieceIn).min(1).max(200), express: z.boolean().default(false), due_at: z.string().datetime({ offset: true }).nullish(),
  discount: z.coerce.number().min(0).max(1e8).default(0), use_sub: z.boolean().default(true), delivery: z.enum(['counter', 'home']).default('counter'), address: optText(300), rack: optText(30), notes: optText(600),
  pay: payIn.nullish(), branch_id: uuid.optional(),
});

export async function laundryRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('laundry'));
  app.addHook('preHandler', async (req) => {
    const id = (req.params as any)?.id;
    if (id && /^\/api\/v1\/laundry\/orders\/[0-9a-f-]{36}/.test(req.url.split('?')[0])) {
      const o = await withTenant(tenant(req).id, (c) => row<any>(c, `SELECT branch_id FROM laundry_orders WHERE tenant_id=$1 AND id=$2`, [tenant(req).id, id]));
      if (o && !branchAllowed(req, o.branch_id)) throw errors.denied('That branch is not yours', 'التذكرة دي في فرع مش من فروعك');
    }
  });

  /* ---------------- setup ---------------- */
  app.get('/laundry/setup', { preHandler: need('laundry.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      await seedPrices(c, t.id);
      return {
        settings: laundrySettings(t.settings), defaults: LAUNDRY_DEFAULTS, services: SERVICES.map((k) => ({ key: k, ar: SERVICE_AR[k] })),
        items: (await rows<any>(c, `SELECT id, name, category, unit, prices, sort FROM laundry_items WHERE tenant_id=$1 AND status='active' ORDER BY sort, name`, [t.id])),
        plans: (await rows<any>(c, `SELECT * FROM laundry_plans WHERE tenant_id=$1 AND status='active' ORDER BY price`, [t.id])).map((p) => ({ ...p, price: num(p.price) })),
      };
    });
  });
  app.put('/laundry/settings', { preHandler: need('laundry.manage') }, async (req) => {
    const t = tenant(req);
    const b = z.object({ normal_hours: z.coerce.number().int().min(1).max(720), express_hours: z.coerce.number().int().min(1).max(240), express_pct: z.coerce.number().min(0).max(300),
      remind_days: z.coerce.number().int().min(0).max(60), home_pickup: z.boolean(), default_service: service,
      defects: z.array(z.string().trim().min(1).max(30)).max(20), colors: z.array(z.string().trim().min(1).max(20)).max(20) }).parse(req.body);
    await withTenant(t.id, async (c) => {
      await c.query(`UPDATE tenants SET settings = jsonb_set(coalesce(settings,'{}'::jsonb), '{laundry}', $2::jsonb, true) WHERE id=$1`, [t.id, JSON.stringify(b)]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'laundry.settings', after: b });
    });
    return { settings: b };
  });
  const prices = z.object({ wash_iron: z.coerce.number().min(0).max(1e6).nullish(), iron: z.coerce.number().min(0).max(1e6).nullish(), dry: z.coerce.number().min(0).max(1e6).nullish(), wash: z.coerce.number().min(0).max(1e6).nullish() })
    .transform((p) => Object.fromEntries(Object.entries(p).filter(([, v]) => v !== null && v !== undefined)));
  const itemIn = z.object({ name: z.string().trim().min(2).max(60), category: optText(40), unit: z.enum(['piece', 'sqm', 'kg']).default('piece'), prices, sort: z.coerce.number().int().default(0), status: z.enum(['active', 'archived']).default('active') });
  app.post('/laundry/items', { preHandler: need('laundry.manage') }, async (req, reply) => {
    const t = tenant(req); const b = itemIn.parse(req.body);
    if (!Object.keys(b.prices).length) throw errors.validation('Give at least one price', 'حط سعر لخدمة واحدة على الأقل');
    reply.code(201);
    return withTenant(t.id, (c) => row(c, `INSERT INTO laundry_items (tenant_id, name, category, unit, prices, sort) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [t.id, b.name, b.category, b.unit, JSON.stringify(b.prices), b.sort]));
  });
  app.put('/laundry/items/:id', { preHandler: need('laundry.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = itemIn.parse(req.body);
    const r = await withTenant(t.id, (c) => row(c, `UPDATE laundry_items SET name=$3, category=$4, unit=$5, prices=$6, sort=$7, status=$8 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [t.id, id, b.name, b.category, b.unit, JSON.stringify(b.prices), b.sort, b.status]));
    if (!r) throw errors.notFound('Item');
    return r;
  });
  const planIn = z.object({ name: z.string().trim().min(2).max(60), pieces: z.coerce.number().int().min(1).max(10000), price: z.coerce.number().min(0).max(1e8), days: z.coerce.number().int().min(1).max(366).default(30), status: z.enum(['active', 'archived']).default('active') });
  app.post('/laundry/plans', { preHandler: need('laundry.manage') }, async (req, reply) => {
    const t = tenant(req); const b = planIn.parse(req.body); reply.code(201);
    return withTenant(t.id, (c) => row(c, `INSERT INTO laundry_plans (tenant_id, name, pieces, price, days) VALUES ($1,$2,$3,$4,$5) RETURNING *`, [t.id, b.name, b.pieces, b.price, b.days]));
  });
  app.put('/laundry/plans/:id', { preHandler: need('laundry.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = planIn.parse(req.body);
    const r = await withTenant(t.id, (c) => row(c, `UPDATE laundry_plans SET name=$3, pieces=$4, price=$5, days=$6, status=$7 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [t.id, id, b.name, b.pieces, b.price, b.days, b.status]));
    if (!r) throw errors.notFound('Plan');
    return r;
  });

  /* ---------------- home ---------------- */
  app.get('/laundry/home', { preHandler: need('laundry.view') }, async (req) => {
    const t = tenant(req); const br = branchOf(req);
    return withTenant(t.id, async (c) => {
      const today = localDay(t.timezone);
      const list = (where: string, order = 'o.due_at') => rows<any>(c, `SELECT o.id, o.code, o.customer_label, o.phone, o.status, o.pieces, o.total, o.paid - o.refunded AS paid, o.due_at, o.ready_at, o.rack, o.express, o.delivery, o.address, o.pickup_at, o.source
          FROM laundry_orders o WHERE o.tenant_id=$1 AND ($3::uuid IS NULL OR o.branch_id=$3) AND $2::date IS NOT NULL AND $4::text IS NOT NULL AND ${where} ORDER BY ${order} LIMIT 30`, [t.id, today, br, t.timezone]);
      const counts = await row<any>(c, `SELECT
          count(*) FILTER (WHERE (created_at AT TIME ZONE $4)::date = $2::date AND status <> 'request')::int AS received_today,
          count(*) FILTER (WHERE status='received')::int AS in_work,
          count(*) FILTER (WHERE status='ready')::int AS ready,
          count(*) FILTER (WHERE status='received' AND due_at < now())::int AS late,
          coalesce(sum(total) FILTER (WHERE status='delivered' AND (delivered_at AT TIME ZONE $4)::date = $2::date),0) AS collected_today
        FROM laundry_orders WHERE tenant_id=$1 AND ($3::uuid IS NULL OR branch_id=$3)`, [t.id, today, br, t.timezone]);
      const stages = await rows<any>(c, `SELECT p.stage, count(*)::int AS n FROM laundry_pieces p JOIN laundry_orders o ON o.id=p.order_id AND o.tenant_id=p.tenant_id
          WHERE p.tenant_id=$1 AND o.status IN ('received','ready') AND ($2::uuid IS NULL OR o.branch_id=$2) GROUP BY p.stage`, [t.id, br]);
      const n = (x: any[]) => x.map((o) => ({ ...o, total: num(o.total), paid: num(o.paid) }));
      return {
        today, totals: { ...counts, collected_today: num(counts!.collected_today) }, stages: Object.fromEntries(stages.map((s) => [s.stage, s.n])),
        due_today: n(await list(`o.status='received' AND (o.due_at AT TIME ZONE $4)::date = $2::date AND o.due_at >= now()`)),
        late: n(await list(`o.status='received' AND o.due_at < now()`)),
        waiting: n(await list(`o.status='ready'`, 'o.ready_at')),
        requests: n(await list(`o.status='request'`, 'o.pickup_at NULLS LAST')),
        deliveries: n(await list(`o.status='ready' AND o.delivery='home'`, 'o.ready_at')),
      };
    });
  });

  /* ---------------- tickets ---------------- */
  app.get('/laundry/orders', { preHandler: need('laundry.view') }, async (req) => {
    const t = tenant(req);
    const q = z.object({ status: z.enum(['open', 'request', 'received', 'ready', 'late', 'delivered', 'cancelled', 'all']).default('open'), q: optText(60) }).parse(req.query || {});
    const like = q.q ? `%${q.q.replace(/[%_\\]/g, (m) => '\\' + m)}%` : null;
    const tag = q.q ? q.q.trim().toUpperCase() : null;
    return withTenant(t.id, async (c) => ({ items: (await rows<any>(c, `SELECT o.id, o.code, o.customer_label, o.phone, o.status, o.pieces, o.total, o.paid - o.refunded AS paid, o.due_at, o.ready_at, o.delivered_at, o.rack, o.express, o.delivery, o.source, o.created_at
        FROM laundry_orders o WHERE o.tenant_id=$1 AND ($5::uuid IS NULL OR o.branch_id=$5)
         AND ($2='all' OR o.status=$2 OR ($2='open' AND o.status IN ('request','received','ready')) OR ($2='late' AND o.status='received' AND o.due_at < now()))
         AND ($3::text IS NULL OR o.customer_label ILIKE $3 OR o.code ILIKE $3 OR o.phone ILIKE $3 OR o.rack ILIKE $3 OR EXISTS (SELECT 1 FROM laundry_pieces p WHERE p.tenant_id=o.tenant_id AND p.order_id=o.id AND p.tag=$4))
       ORDER BY CASE WHEN o.status IN ('request','received','ready') THEN o.due_at END ASC NULLS LAST, o.created_at DESC LIMIT 300`, [t.id, q.status, like, tag, branchOf(req)]))
      .map((o) => ({ ...o, total: num(o.total), paid: num(o.paid), left: m2(num(o.total) - num(o.paid)), late: o.status === 'received' && o.due_at && new Date(o.due_at) < new Date() })) }));
  });
  app.post('/laundry/quote', { preHandler: need('laundry.counter') }, async (req) => {
    const t = tenant(req); const b = ticketIn.partial({ customer_label: true }).parse(req.body);
    return withTenant(t.id, (c) => quote(c, lctx(req), b as any));
  });
  app.get('/laundry/customers/:id/sub', { preHandler: need('laundry.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => ({ sub: await activeSub(c, { tenantId: t.id, timezone: t.timezone }, id) }));
  });
  app.post('/laundry/orders', { preHandler: need('laundry.counter') }, async (req, reply) => {
    const t = tenant(req); const b = ticketIn.parse(req.body); reply.code(201);
    const branch = b.branch_id ?? staff(req).branchIds[0] ?? (await withTenant(t.id, (c) => row<any>(c, `SELECT id FROM branches WHERE tenant_id=$1 ORDER BY is_main DESC LIMIT 1`, [t.id])))?.id;
    if (!branchAllowed(req, branch)) throw errors.denied('That branch is not yours', 'الفرع ده مش من فروعك');
    return withTenant(t.id, (c) => createTicket(c, lctx(req), branch, b as TicketIn, b.pay ?? null));
  });
  app.get('/laundry/orders/:id', { preHandler: need('laundry.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, (c) => ticketView(c, t.id, id));
  });
  app.post('/laundry/orders/:id/receive', { preHandler: need('laundry.counter') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = ticketIn.partial({ customer_label: true }).parse(req.body);
    return withTenant(t.id, (c) => receiveRequest(c, lctx(req), id, b as TicketIn));
  });
  app.put('/laundry/orders/:id', { preHandler: need('laundry.counter') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ rack: optText(30), notes: optText(600), due_at: z.string().datetime({ offset: true }).nullish(), delivery: z.enum(['counter', 'home']).optional(), address: optText(300) }).parse(req.body);
    const r = await withTenant(t.id, (c) => row(c, `UPDATE laundry_orders SET rack=$3, notes=$4, due_at=coalesce($5::timestamptz, due_at), delivery=coalesce($6, delivery), address=coalesce($7, address)
        WHERE tenant_id=$1 AND id=$2 AND status IN ('request','received','ready') RETURNING id`, [t.id, id, b.rack, b.notes, b.due_at ?? null, b.delivery ?? null, b.address]));
    if (!r) throw errors.state('Closed', 'التذكرة مقفولة');
    return { ok: true };
  });
  app.post('/laundry/orders/:id/payments', { preHandler: need('laundry.counter') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = payIn.parse(req.body);
    return withTenant(t.id, (c) => takePayment(c, lctx(req), id, b));
  });
  app.post('/laundry/orders/:id/ready', { preHandler: need('laundry.work') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const ids = (await rows<any>(c, `SELECT id FROM laundry_pieces WHERE tenant_id=$1 AND order_id=$2 AND stage IN ('received','washing','ironing')`, [t.id, id])).map((p) => p.id);
      if (!ids.length) return { moved: [], ready: [] };
      return movePieces(c, lctx(req), { ids, stage: 'ready' });
    });
  });
  app.post('/laundry/orders/:id/deliver', { preHandler: [need('laundry.counter'), need('pos.sell')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ register_id: uuid.nullish(), rest: z.array(payIn).max(3).default([]), force: z.boolean().default(false) }).parse(req.body);
    return withTenant(t.id, async (c) => deliver(c, lctx(req), b.register_id ? await posCtx(app, c, req, b.register_id) : null, id, b.rest, b.force));
  });
  app.post('/laundry/orders/:id/cancel', { preHandler: need('laundry.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ reason: z.string().trim().min(2).max(300), method: method.default('cash') }).parse(req.body);
    return withTenant(t.id, (c) => cancelTicket(c, lctx(req), id, b));
  });
  app.post('/laundry/orders/:id/remind', { preHandler: need('laundry.counter') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const o = await row<any>(c, `SELECT * FROM laundry_orders WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!o) throw errors.notFound('Ticket');
      const event = o.status === 'ready' ? 'laundry_ready' : 'laundry_received';
      const sent = await tell(c, { tenantId: t.id, timezone: t.timezone }, { ...o, id: o.id }, event, { key: String(Date.now()) });
      return { sent };
    });
  });

  /* ---------------- the work ---------------- */
  app.get('/laundry/work', { preHandler: need('laundry.view') }, async (req) => {
    const t = tenant(req); const br = branchOf(req);
    return withTenant(t.id, async (c) => ({ pieces: (await rows<any>(c, `SELECT p.id, p.tag, p.item_name, p.service, p.color, p.defects, p.stage, p.stage_at, o.code, o.id AS order_id, o.customer_label, o.due_at, o.express
        FROM laundry_pieces p JOIN laundry_orders o ON o.id=p.order_id AND o.tenant_id=p.tenant_id
       WHERE p.tenant_id=$1 AND o.status='received' AND p.stage IN ('received','washing','ironing','ready') AND ($2::uuid IS NULL OR o.branch_id=$2)
       ORDER BY o.express DESC, o.due_at, p.sort LIMIT 600`, [t.id, br])) }));
  });
  app.post('/laundry/pieces/move', { preHandler: need('laundry.work') }, async (req) => {
    const t = tenant(req);
    const b = z.object({ tags: z.array(z.string().trim().max(30)).max(200).default([]), ids: z.array(uuid).max(200).default([]), stage: z.enum(['received', 'washing', 'ironing', 'ready']).nullish() }).parse(req.body);
    if (!b.tags.length && !b.ids.length) throw errors.validation('Nothing to move', 'اختار قطعة');
    return withTenant(t.id, (c) => movePieces(c, lctx(req), b));
  });

  /* ---------------- subscriptions ---------------- */
  app.post('/laundry/subs', { preHandler: [need('laundry.counter'), need('pos.sell')] }, async (req, reply) => {
    const t = tenant(req); const b = z.object({ customer_id: uuid, plan_id: uuid, register_id: uuid, payments: z.array(payIn).max(3).default([]) }).parse(req.body); reply.code(201);
    return withTenant(t.id, async (c) => sellSub(c, lctx(req), await posCtx(app, c, req, b.register_id), b));
  });
  app.get('/laundry/subs', { preHandler: need('laundry.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({ items: (await rows<any>(c, `SELECT s.id, s.name, s.pieces_total, s.pieces_left, to_char(s.starts_on,'YYYY-MM-DD') AS starts_on, to_char(s.ends_on,'YYYY-MM-DD') AS ends_on, s.price, cu.id AS customer_id, cu.name AS customer, cu.phone
        FROM laundry_subs s JOIN customers cu ON cu.id=s.customer_id AND cu.tenant_id=s.tenant_id WHERE s.tenant_id=$1 AND s.ends_on >= (now() AT TIME ZONE $2)::date - 30 ORDER BY s.ends_on DESC LIMIT 300`, [t.id, t.timezone]))
      .map((s) => ({ ...s, price: num(s.price) })) }));
  });
}

/* ================================================================ the customer's side */

const shop = (req: FastifyRequest): any => (req as any).shop;
const shopper = (req: FastifyRequest): any => (req as any).shopper;

export async function laundryShopRoutes(app: FastifyInstance) {
  const needLaundry = (req: FastifyRequest) => { if (!shop(req).modules.has('laundry')) throw errors.notFound('Laundry'); };
  /** The price list and how long things take — what a customer asks before anything else. */
  app.get('/:slug/laundry', async (req) => {
    needLaundry(req); const t = shop(req); const s = laundrySettings(t.settings);
    return withTenant(t.id, async (c) => {
      await seedPrices(c, t.id);
      return { settings: { normal_hours: s.normal_hours, express_hours: s.express_hours, express_pct: s.express_pct, home_pickup: s.home_pickup },
        services: SERVICES.map((k) => ({ key: k, ar: SERVICE_AR[k] })),
        items: await rows<any>(c, `SELECT id, name, category, unit, prices FROM laundry_items WHERE tenant_id=$1 AND status='active' ORDER BY sort, name`, [t.id]),
        plans: (await rows<any>(c, `SELECT id, name, pieces, price, days FROM laundry_plans WHERE tenant_id=$1 AND status='active' ORDER BY price`, [t.id])).map((p) => ({ ...p, price: num(p.price) })) };
    });
  });
  app.get('/:slug/laundry/mine', { preHandler: shopperGuard(app) }, async (req) => {
    needLaundry(req); const t = shop(req); const s = shopper(req);
    return withTenant(t.id, async (c) => ({
      items: (await rows<any>(c, `SELECT id, code, status, pieces, total, paid - refunded AS paid, due_at, ready_at, delivered_at, delivery, pickup_at, created_at FROM laundry_orders
          WHERE tenant_id=$1 AND customer_id=$2 ORDER BY created_at DESC LIMIT 20`, [t.id, s.id])).map((o) => ({ ...o, total: num(o.total), paid: num(o.paid) })),
      sub: await activeSub(c, { tenantId: t.id, timezone: t.timezone }, s.id),
    }));
  });
  /** «تعالوا خدوا الهدوم»: a home pickup request; the pieces are counted and priced at the shop. */
  app.post('/:slug/laundry/pickup', { preHandler: shopperGuard(app) }, async (req, reply) => {
    needLaundry(req); const t = shop(req); const s = shopper(req);
    if (!laundrySettings(t.settings).home_pickup) throw errors.state('No home pickup', 'الاستلام من البيت مش متاح دلوقتي');
    if (!(await hit(`rl:lpick:${s.id}`, 5, 3600))) throw errors.rateLimited();
    const b = z.object({ address: z.string().trim().min(5).max(300), pickup_at: z.string().datetime({ offset: true }), express: z.boolean().default(false), notes: optText(600) }).parse(req.body);
    if (new Date(b.pickup_at).getTime() < Date.now() - 3600000) throw errors.validation('That time has passed', 'الميعاد ده عدّى');
    reply.code(201);
    return withTenant(t.id, async (c) => {
      const branch = (await row<any>(c, `SELECT id FROM branches WHERE tenant_id=$1 AND status='active' ORDER BY is_main DESC LIMIT 1`, [t.id]))!.id;
      const code = `L-${String(await nextCounter(c, t.id, 'laundry_order')).padStart(5, '0')}`;
      const o = await row<any>(c, `INSERT INTO laundry_orders (tenant_id, code, branch_id, customer_id, customer_label, phone, status, source, express, pickup, delivery, address, pickup_at, notes)
          VALUES ($1,$2,$3,$4,$5,$6,'request','online',$7,'home','home',$8,$9,$10) RETURNING *`, [t.id, code, branch, s.id, s.name, s.phone, b.express, b.address, b.pickup_at, b.notes]);
      await notify(c, t.id, { kind: 'laundry_pickup', severity: 'info', title: `طلب استلام من البيت: ${s.name}`, body: b.address, link: `/laundry/${o!.id}`, permission: 'laundry.view', dedupeKey: `lpick:${o!.id}` });
      return { ok: true, code };
    });
  });
}
