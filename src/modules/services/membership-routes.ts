import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, like, optText, page } from '../../platform/http';
import { auditIn } from '../../platform/audit';
import { need, needAny, needModule, staff, tenant } from '../../platform/auth';
import { num } from '../inventory/service';
import { m2 } from '../pos/service';
import { creditLeft, expireMemberships, membershipView, membershipsFor, sellMembership, sessionsLeft, useMembership } from './memberships';
import { serviceCtx } from './routes';

/**
 * Packages a shop sells and customers draw down. The plans are the shop's price list for time; a membership
 * is one customer's copy of one, frozen the day they bought it, so changing a plan tomorrow never rewrites
 * what somebody already paid for.
 */

const memCtx = (req: any) => { const c = serviceCtx(req); return { tenantId: c.tenantId, actor: c.actor, userId: c.userId, userLabel: c.userLabel }; };
const dateStr = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/);

const planIn = z.object({
  code: z.string().trim().min(2).max(24).regex(/^[A-Za-z0-9_-]+$/),
  name: z.string().trim().min(2).max(80),
  kind: z.enum(['sessions', 'credit']),
  sessions: z.coerce.number().int().min(1).max(1000).nullish(),
  credit: z.coerce.number().min(1).max(1e9).nullish(),
  price: z.coerce.number().min(0).max(1e9),
  validity_days: z.coerce.number().int().min(1).max(3650).nullish(),
  product_ids: z.array(z.string().uuid()).max(100).default([]),
  branch_ids: z.array(z.string().uuid()).max(50).default([]),
  note: optText(300),
  status: z.enum(['active', 'paused']).default('active'),
});

export async function membershipRoutes(app: FastifyInstance) {
  /* ---------------- the plans on the wall ---------------- */

  app.get('/membership-plans', { preHandler: [needAny('membership.manage', 'pos.sell', 'customer.view'), needModule('memberships')] }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({
      items: await rows<any>(c, `
        SELECT p.*, (SELECT count(*)::int FROM memberships m WHERE m.tenant_id=p.tenant_id AND m.plan_id=p.id) AS sold,
               (SELECT count(*)::int FROM memberships m WHERE m.tenant_id=p.tenant_id AND m.plan_id=p.id AND m.status='active') AS live
          FROM membership_plans p WHERE p.tenant_id=$1 ORDER BY p.status, p.name`, [t.id]),
      services: await rows<any>(c, `SELECT id, name FROM products WHERE tenant_id=$1 AND kind='service' AND status='active' AND coalesce(left(sku, 2), '') <> '__' ORDER BY name`, [t.id]),
    }));
  });

  app.post('/membership-plans', { preHandler: [need('membership.manage'), needModule('memberships')] }, async (req, reply) => {
    const b = planIn.parse(req.body);
    if (b.kind === 'sessions' && !b.sessions) throw errors.validation('How many sessions?', 'الباقة دي كام جلسة؟');
    if (b.kind === 'credit' && !b.credit) throw errors.validation('How much is it worth?', 'الباقة دي بكام رصيد؟');
    const t = tenant(req);
    const out = await withTenant(t.id, async (c) => {
      const r = await row<any>(c, `
        INSERT INTO membership_plans(tenant_id, code, name, kind, sessions, credit, price, validity_days, product_ids, branch_ids, note, status, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
        [t.id, b.code, b.name, b.kind, b.kind === 'sessions' ? b.sessions : null, b.kind === 'credit' ? b.credit : null,
         b.price, b.validity_days ?? null, b.product_ids, b.branch_ids, b.note, b.status, staff(req).id]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'membership_plan.created', target: { type: 'membership_plan', id: r!.id, label: b.code }, after: { name: b.name, kind: b.kind, price: b.price } });
      return r;
    });
    reply.code(201);
    return out;
  });

  app.patch('/membership-plans/:id', { preHandler: [need('membership.manage'), needModule('memberships')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = planIn.parse(req.body);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const cur = await row<any>(c, `SELECT * FROM membership_plans WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!cur) throw errors.notFound('Plan');
      const next = await row<any>(c, `
        UPDATE membership_plans SET name=$3, kind=$4, sessions=$5, credit=$6, price=$7, validity_days=$8, product_ids=$9, branch_ids=$10, note=$11, status=$12
         WHERE tenant_id=$1 AND id=$2 RETURNING *`,
        [t.id, id, b.name, b.kind, b.kind === 'sessions' ? b.sessions : null, b.kind === 'credit' ? b.credit : null,
         b.price, b.validity_days ?? null, b.product_ids, b.branch_ids, b.note, b.status]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'membership_plan.updated', target: { type: 'membership_plan', id, label: cur.code }, before: { name: cur.name, price: num(cur.price), status: cur.status }, after: { name: b.name, price: b.price, status: b.status } });
      return next;
    });
  });

  /* ---------------- what customers hold ---------------- */

  app.get('/memberships', { preHandler: [needAny('membership.manage', 'customer.view'), needModule('memberships')] }, async (req) => {
    const q = z.object({ status: z.enum(['active', 'paused', 'expired', 'used_up', 'cancelled']).nullish(), customer_id: z.string().uuid().nullish(), q: optText(60) }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const where = `m.tenant_id=$1 AND ($2::text IS NULL OR m.status=$2) AND ($3::uuid IS NULL OR m.customer_id=$3)
        AND ($4::text IS NULL OR m.code ILIKE $4 OR m.name ILIKE $4 OR cu.name ILIKE $4 OR cu.phone LIKE $4)`;
      const args = [t.id, q.status ?? null, q.customer_id ?? null, like(q.q)];
      const items = await rows<any>(c, `
        SELECT m.*, cu.name AS customer_name, cu.phone AS customer_phone,
               (m.sessions_total - m.sessions_used) AS sessions_left, (m.credit_total - m.credit_used) AS credit_left
          FROM memberships m JOIN customers cu ON cu.id=m.customer_id AND cu.tenant_id=m.tenant_id
         WHERE ${where} ORDER BY (m.status='active') DESC, m.created_at DESC LIMIT $5 OFFSET $6`, [...args, limit, offset]);
      const n = await row<any>(c, `SELECT count(*)::int AS n FROM memberships m JOIN customers cu ON cu.id=m.customer_id AND cu.tenant_id=m.tenant_id WHERE ${where}`, args);
      return { items: items.map((x) => ({ ...x, sessions_left: Number(x.sessions_left), credit_left: num(x.credit_left) })), total: n!.n, limit, offset };
    });
  });

  /** Selling one. The money is taken at the till like anything else; this records what was bought. */
  app.post('/memberships', { preHandler: [need('membership.manage'), needModule('memberships')] }, async (req, reply) => {
    const b = z.object({
      customer_id: z.string().uuid(), plan_id: z.string().uuid().nullish(), sale_id: z.string().uuid().nullish(),
      starts_on: dateStr.nullish(), note: optText(300),
      name: z.string().trim().min(2).max(80).nullish(), kind: z.enum(['sessions', 'credit']).nullish(),
      sessions: z.coerce.number().int().min(1).max(1000).nullish(), credit: z.coerce.number().min(1).max(1e9).nullish(),
      price: z.coerce.number().min(0).max(1e9).nullish(), validity_days: z.coerce.number().int().min(1).max(3650).nullish(),
      product_ids: z.array(z.string().uuid()).max(100).nullish(), branch_ids: z.array(z.string().uuid()).max(50).nullish(),
    }).parse(req.body);
    if (!b.plan_id && !b.kind) throw errors.validation('Pick a package', 'اختار الباقة');
    const t = tenant(req);
    const out = await withTenant(t.id, async (c) => {
      const m = await sellMembership(c, memCtx(req), {
        ...b, name: b.name ?? undefined, kind: b.kind ?? undefined, sessions: b.sessions ?? undefined,
        credit: b.credit ?? undefined, price: b.price ?? undefined,
        product_ids: b.product_ids ?? undefined, branch_ids: b.branch_ids ?? undefined,
      });
      return membershipView(c, t.id, m.id);
    });
    reply.code(201);
    return out;
  });

  app.get('/memberships/:id', { preHandler: [needAny('membership.manage', 'customer.view'), needModule('memberships')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const t = tenant(req);
    return withTenant(t.id, (c) => membershipView(c, t.id, id));
  });

  /**
   * Taking a session by hand — a visit that was not booked, or one somebody forgot to close.
   *
   * The body says how many to take, as a plain positive number, and `kind` says which way it goes: a use
   * comes off what is left, a refund goes back on, and an adjustment is the one place a signed number is
   * meant. The book underneath stores the change to what is left, which is why the sign is decided here and
   * never by whoever is typing.
   */
  app.post('/memberships/:id/use', { preHandler: [need('membership.manage'), needModule('memberships')] }, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({
      sessions: z.coerce.number().int().min(-100).max(100).default(0),
      amount: z.coerce.number().min(-1e9).max(1e9).default(0),
      kind: z.enum(['use', 'refund', 'adjust']).default('use'),
      note: z.string().trim().min(2).max(200),
    }).parse(req.body);
    const t = tenant(req);
    const dir = b.kind === 'use' ? -1 : 1;
    const signed = (n: number) => (b.kind === 'adjust' ? n : dir * Math.abs(n));
    const out = await withTenant(t.id, async (c) => {
      await useMembership(c, memCtx(req), id, { sessions: signed(b.sessions), amount: signed(b.amount), kind: b.kind, note: b.note });
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'membership.used', target: { type: 'membership', id }, after: { sessions: b.sessions, amount: b.amount, note: b.note } });
      return membershipView(c, t.id, id);
    });
    reply.code(201);
    return out;
  });

  app.post('/memberships/:id/status', { preHandler: [need('membership.manage'), needModule('memberships')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({ status: z.enum(['active', 'paused', 'cancelled']), note: optText(200) }).parse(req.body);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const cur = await row<any>(c, `SELECT code, status FROM memberships WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!cur) throw errors.notFound('Membership');
      await c.query(`UPDATE memberships SET status=$3, note=coalesce($4, note) WHERE tenant_id=$1 AND id=$2`, [t.id, id, b.status, b.note]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'membership.status', target: { type: 'membership', id, label: cur.code }, before: { status: cur.status }, after: { status: b.status } });
      return membershipView(c, t.id, id);
    });
  });

  /** What this customer could pay with today — the question the till asks before it charges anybody. */
  app.get('/customers/:id/memberships', { preHandler: [needAny('membership.manage', 'customer.view', 'pos.sell'), needModule('memberships')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const all = await membershipsFor(c, t.id, id);
      return { items: all.map((m) => ({ ...m, sessions_left: sessionsLeft(m), credit_left: creditLeft(m) })) };
    });
  });

  app.post('/memberships/sweep', { preHandler: [need('membership.manage'), needModule('memberships')] }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({ expired: await expireMemberships(c, memCtx(req)) }));
  });
}
