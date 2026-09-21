import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, like, optText, page } from '../../platform/http';
import { auditIn } from '../../platform/audit';
import { need, needAny, needModule, staff, tenant } from '../../platform/auth';
import { invSettings, num } from '../inventory/service';
import { placeOrder } from '../orders/orders';
import { orderView } from '../orders/service';

/**
 * The rep's day on the street.
 *
 * A rep is one of the shop's own people carrying its price list to other people's counters. Everything they
 * do here runs through the engines the shop already trusts — an order they write is the same order engine the
 * customer's app uses, and money they collect goes on the same credit book the till writes to — so nothing
 * that happens on the road is a second set of books.
 */

const visitIn = z.object({
  customer_id: z.string().uuid(),
  outcome: z.enum(['visit', 'order', 'collection', 'no_order']).default('visit'),
  amount: z.coerce.number().min(0).max(1e9).default(0),
  note: optText(300),
  order_id: z.string().uuid().nullish(),
  location: z.object({ lat: z.coerce.number().min(-90).max(90), lng: z.coerce.number().min(-180).max(180) }).nullish(),
});

export async function repRoutes(app: FastifyInstance) {
  /** The rep's own board: who is on the round, what today has brought in, what is still owed. */
  app.get('/rep/day', { preHandler: [need('customer.view'), needModule('representatives')] }, async (req) => {
    const t = tenant(req); const s = staff(req);
    return withTenant(t.id, async (c) => {
      const tz = t.timezone || 'Africa/Cairo';
      const mine = await row<any>(c, `
        SELECT count(*)::int AS customers, coalesce(sum(balance), 0) AS owed
          FROM customers WHERE tenant_id=$1 AND rep_id=$2 AND status='active'`, [t.id, s.id]);
      const today = await row<any>(c, `
        SELECT count(*) FILTER (WHERE outcome='order')::int AS orders,
               count(*)::int AS visits,
               coalesce(sum(amount) FILTER (WHERE outcome='order'), 0) AS ordered,
               coalesce(sum(amount) FILTER (WHERE outcome='collection'), 0) AS collected
          FROM rep_visits WHERE tenant_id=$1 AND rep_id=$2 AND (at AT TIME ZONE $3)::date = (now() AT TIME ZONE $3)::date`, [t.id, s.id, tz]);
      const visits = await rows<any>(c, `
        SELECT v.*, cu.name AS customer_name, cu.phone, o.code AS order_code
          FROM rep_visits v
          JOIN customers cu ON cu.id=v.customer_id AND cu.tenant_id=v.tenant_id
          LEFT JOIN orders o ON o.id=v.order_id AND o.tenant_id=v.tenant_id
         WHERE v.tenant_id=$1 AND v.rep_id=$2 ORDER BY v.at DESC LIMIT 30`, [t.id, s.id]);
      const orders = await rows<any>(c, `
        SELECT id, code, status, total, customer_label, created_at FROM orders
         WHERE tenant_id=$1 AND rep_id=$2 ORDER BY created_at DESC LIMIT 20`, [t.id, s.id]);
      return {
        rep: { id: s.id, name: s.name },
        mine: { customers: mine!.customers, owed: num(mine!.owed) },
        today: { visits: today!.visits, orders: today!.orders, ordered: num(today!.ordered), collected: num(today!.collected) },
        visits, orders,
      };
    });
  });

  /** The round: the customers this rep carries, newest debt first so a visit has a reason. */
  app.get('/rep/customers', { preHandler: [need('customer.view'), needModule('representatives')] }, async (req) => {
    const t = tenant(req); const s = staff(req);
    const q = z.object({ q: optText(80), all: z.coerce.boolean().default(false) }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    const everyone = q.all && s.permissions.has('customer.manage');
    return withTenant(t.id, async (c) => {
      const items = await rows<any>(c, `
        SELECT cu.id, cu.code, cu.name, cu.phone, cu.address, cu.kind, cu.balance, cu.credit_limit, cu.orders_count, cu.last_order_at,
               pl.name AS price_list_name, u.name AS rep_name,
               (SELECT max(at) FROM rep_visits rv WHERE rv.tenant_id=cu.tenant_id AND rv.customer_id=cu.id) AS last_visit_at
          FROM customers cu
          LEFT JOIN price_lists pl ON pl.id=cu.price_list_id AND pl.tenant_id=cu.tenant_id
          LEFT JOIN users u ON u.id=cu.rep_id AND u.tenant_id=cu.tenant_id
         WHERE cu.tenant_id=$1 AND cu.status='active' AND ($2::bool IS TRUE OR cu.rep_id=$3)
           AND ($4::text IS NULL OR lower(cu.name) LIKE lower($4) OR cu.phone LIKE $4 OR cu.code ILIKE $4)
         ORDER BY cu.balance DESC, cu.name LIMIT $5 OFFSET $6`, [t.id, everyone, s.id, like(q.q), limit, offset]);
      return { items, limit, offset };
    });
  });

  /** A visit, whether it ended in an order or in "come back next week". */
  app.post('/rep/visits', { preHandler: [need('customer.view'), needModule('representatives')] }, async (req, reply) => {
    const b = visitIn.parse(req.body);
    const t = tenant(req); const s = staff(req);
    const out = await withTenant(t.id, async (c) => {
      const cust = await row<any>(c, `SELECT id, name FROM customers WHERE tenant_id=$1 AND id=$2`, [t.id, b.customer_id]);
      if (!cust) throw errors.notFound('Customer');
      const branch = s.branchIds[0] ?? null;
      return row<any>(c, `
        INSERT INTO rep_visits(tenant_id, rep_id, customer_id, branch_id, outcome, order_id, amount, note, location)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [t.id, s.id, b.customer_id, branch, b.outcome, b.order_id ?? null, b.amount, b.note, b.location ? JSON.stringify(b.location) : null]);
    });
    reply.code(201);
    return out;
  });

  /**
   * An order written at the customer's counter. It is placed by the order engine, so the stock is held, the
   * customer's own price list is honoured and the shop sees it on the same board as everything else.
   */
  app.post('/rep/orders', { preHandler: [need('order.manage'), needModule('representatives')] }, async (req, reply) => {
    const b = z.object({
      customer_id: z.string().uuid(),
      branch_id: z.string().uuid(),
      type: z.enum(['delivery', 'pickup']).default('delivery'),
      address_id: z.string().uuid().nullish(),
      zone_id: z.string().uuid().nullish(),
      payment_method: z.enum(['cash', 'card', 'wallet', 'transfer', 'credit']).default('cash'),
      note: optText(300),
      visit_note: optText(300),
      lines: z.array(z.object({ variant_id: z.string().uuid(), qty: z.coerce.number().positive().max(1e6), note: optText(200) })).min(1).max(300),
    }).parse(req.body);
    const t = tenant(req); const s = staff(req);
    if (!s.allBranches && !s.branchIds.includes(b.branch_id)) throw errors.forbidden('Branch is outside your branches');

    const out = await withTenant(t.id, async (c) => {
      const order = await placeOrder(c, {
        tenantId: t.id, actor: actorOf(req), who: { type: 'user', id: s.id, label: s.name },
        userId: s.id, userLabel: s.name, settings: t.settings, timezone: t.timezone, modules: t.modules, inv: invSettings(t.settings),
        can: (perm: string) => s.permissions.has(perm),
      }, { ...b, channel: 'rep', rep_id: s.id });
      await c.query(`INSERT INTO rep_visits(tenant_id, rep_id, customer_id, branch_id, outcome, order_id, amount, note) VALUES ($1,$2,$3,$4,'order',$5,$6,$7)`,
        [t.id, s.id, b.customer_id, b.branch_id, order.id, num(order.total), b.visit_note]);
      return orderView(c, t.id, order.id);
    });
    reply.code(201);
    return out;
  });

  /* ---------------- what the shop sees of its reps ---------------- */

  app.get('/reps', { preHandler: [needAny('user.view', 'report.view'), needModule('representatives')] }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const tz = t.timezone || 'Africa/Cairo';
      const items = await rows<any>(c, `
        SELECT u.id, u.name, u.username,
               count(DISTINCT cu.id)::int AS customers,
               coalesce(sum(cu.balance), 0) AS owed,
               (SELECT count(*)::int FROM rep_visits v WHERE v.tenant_id=u.tenant_id AND v.rep_id=u.id
                  AND (v.at AT TIME ZONE $2)::date = (now() AT TIME ZONE $2)::date) AS visits_today,
               (SELECT coalesce(sum(o.total), 0) FROM orders o WHERE o.tenant_id=u.tenant_id AND o.rep_id=u.id
                  AND o.status <> 'cancelled' AND (o.created_at AT TIME ZONE $2)::date = (now() AT TIME ZONE $2)::date) AS sold_today
          FROM users u
          LEFT JOIN customers cu ON cu.rep_id=u.id AND cu.tenant_id=u.tenant_id AND cu.status='active'
         WHERE u.tenant_id=$1 AND u.deleted_at IS NULL AND u.status='active'
           AND (EXISTS (SELECT 1 FROM customers x WHERE x.tenant_id=u.tenant_id AND x.rep_id=u.id)
             OR EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id AND r.tenant_id=ur.tenant_id
                         WHERE ur.tenant_id=u.tenant_id AND ur.user_id=u.id AND r.code='representative'))
         GROUP BY u.id, u.name, u.username, u.tenant_id ORDER BY u.name`, [t.id, tz]);
      return { items: items.map((x) => ({ ...x, owed: num(x.owed), sold_today: num(x.sold_today) })) };
    });
  });

  /** Handing a round from one rep to another, all at once, with a line in the audit log to show for it. */
  app.post('/reps/assign', { preHandler: [need('customer.manage'), needModule('representatives')] }, async (req) => {
    const b = z.object({ rep_id: z.string().uuid().nullish(), customer_ids: z.array(z.string().uuid()).min(1).max(500) }).parse(req.body);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      if (b.rep_id) {
        const u = await row<any>(c, `SELECT id, name FROM users WHERE tenant_id=$1 AND id=$2 AND status='active' AND deleted_at IS NULL`, [t.id, b.rep_id]);
        if (!u) throw errors.notFound('Rep');
      }
      const r = await c.query(`UPDATE customers SET rep_id=$3 WHERE tenant_id=$1 AND id = ANY($2::uuid[])`, [t.id, b.customer_ids, b.rep_id ?? null]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'rep.assigned', target: { type: 'user', id: b.rep_id ?? null }, after: { customers: r.rowCount } });
      return { assigned: r.rowCount };
    });
  });
}
