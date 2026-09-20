import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, like, optText, page } from '../../platform/http';
import { auditIn } from '../../platform/audit';
import { need, needAny, needModule, staff, tenant } from '../../platform/auth';
import { nextCounter } from '../catalog/service';
import { num } from '../inventory/service';
import { m2 } from '../pos/service';
import { LoyaltyCtx, ensureReferralCode, expireDuePoints, loyaltySettings, movePoints, tierByKey, tierFor } from './service';
import { checkCoupon } from './coupons';
import { onRequestAnswered, onRewardGranted, onTierChanged } from './hooks';

/**
 * The shop's side of loyalty: the rules, the points it gives by hand, its coupons, and the two inboxes a
 * customer can write into — reviews somebody publishes on purpose, and requests somebody answers.
 */

export function loyaltyCtx(req: any): LoyaltyCtx {
  const t = tenant(req), s = staff(req);
  return { tenantId: t.id, actor: actorOf(req), userId: s.id, userLabel: s.name, settings: t.settings };
}

export async function loyaltyRoutes(app: FastifyInstance) {
  /* ---------------- the programme ---------------- */

  app.get('/loyalty', { preHandler: [needAny('loyalty.manage', 'customer.view'), needModule('loyalty')] }, async (req) => {
    const t = tenant(req);
    const s = loyaltySettings(t.settings);
    return withTenant(t.id, async (c) => {
      const stats = await row<any>(c, `
        SELECT count(*) FILTER (WHERE points > 0)::int AS members,
               coalesce(sum(points), 0)::int AS outstanding,
               coalesce(sum(lifetime_points), 0)::int AS lifetime
          FROM customers WHERE tenant_id=$1`, [t.id]);
      const byTier = await rows<any>(c, `SELECT tier, count(*)::int AS n FROM customers WHERE tenant_id=$1 AND tier IS NOT NULL GROUP BY tier`, [t.id]);
      const top = await rows<any>(c, `SELECT id, name, phone, points, lifetime_points, tier FROM customers WHERE tenant_id=$1 AND points > 0 ORDER BY points DESC LIMIT 10`, [t.id]);
      return {
        settings: s,
        stats: { ...stats, value: m2(Number(stats!.outstanding) * s.point_value) },
        tiers: s.tiers.map((x) => ({ ...x, customers: byTier.find((b) => b.tier === x.key)?.n ?? 0 })),
        top,
      };
    });
  });

  app.put('/settings/loyalty', { preHandler: [need('loyalty.manage'), needModule('loyalty')] }, async (req) => {
    const b = z.object({
      enabled: z.boolean(),
      earn_per_currency: z.coerce.number().min(0).max(1000),
      point_value: z.coerce.number().min(0).max(1000),
      min_redeem: z.coerce.number().int().min(0).max(1e6),
      max_redeem_pct: z.coerce.number().min(0).max(100),
      expiry_months: z.coerce.number().int().min(0).max(120),
      tiers: z.array(z.object({
        key: z.string().trim().min(1).max(20).regex(/^[a-z0-9_-]+$/),
        name: z.string().trim().min(1).max(40),
        min_points: z.coerce.number().int().min(0).max(1e7),
        earn_multiplier: z.coerce.number().min(0).max(10),
        discount_pct: z.coerce.number().min(0).max(100),
      })).min(1).max(8),
      referral: z.object({
        enabled: z.boolean(),
        referrer_points: z.coerce.number().int().min(0).max(1e6),
        referee_points: z.coerce.number().int().min(0).max(1e6),
        min_first_order: z.coerce.number().min(0).max(1e7),
      }),
    }).parse(req.body);
    if (new Set(b.tiers.map((x) => x.key)).size !== b.tiers.length) throw errors.validation('Tier keys must differ', 'كل مستوى لازم يكون ليه كود مختلف');
    const t = tenant(req);
    await withTenant(t.id, async (c) => {
      const cur = await row<any>(c, `SELECT settings FROM tenants WHERE id=$1 FOR UPDATE`, [t.id]);
      await c.query(`UPDATE tenants SET settings=$2 WHERE id=$1`, [t.id, JSON.stringify({ ...(cur!.settings || {}), loyalty: b })]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'loyalty.settings_updated', target: { type: 'store', id: t.id, label: t.name }, before: loyaltySettings(cur!.settings), after: b });
    });
    return { settings: loyaltySettings({ loyalty: b }) };
  });

  /** Moving a customer's tier when the rules change is deliberate work, not a surprise on the next sale. */
  app.post('/loyalty/retier', { preHandler: [need('loyalty.manage'), needModule('loyalty')] }, async (req) => {
    const t = tenant(req);
    const s = loyaltySettings(t.settings);
    return withTenant(t.id, async (c) => {
      const all = await rows<any>(c, `SELECT id, lifetime_points, tier FROM customers WHERE tenant_id=$1 AND lifetime_points > 0`, [t.id]);
      let moved = 0;
      for (const cu of all) {
        const next = tierFor(s, cu.lifetime_points)?.key ?? null;
        if (next === cu.tier) continue;
        await c.query(`UPDATE customers SET tier=$3 WHERE tenant_id=$1 AND id=$2`, [t.id, cu.id, next]);
        moved++;
      }
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'loyalty.retiered', target: { type: 'store', id: t.id, label: t.name }, after: { moved } });
      return { moved };
    });
  });

  app.post('/loyalty/expire', { preHandler: [need('loyalty.manage'), needModule('loyalty')] }, async (req) => {
    const t = tenant(req);
    const n = await withTenant(t.id, (c) => expireDuePoints(c, loyaltyCtx(req)));
    return { customers: n };
  });

  /* ---------------- points and gifts by hand ---------------- */

  app.get('/customers/:id/points', { preHandler: [need('customer.view'), needModule('loyalty')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const { limit, offset } = page(req.query);
    return withTenant(t.id, async (c) => {
      const cust = await row<any>(c, `SELECT id, name, points, lifetime_points, tier, referral_code FROM customers WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!cust) throw errors.notFound('Customer');
      const s = loyaltySettings(t.settings);
      const entries = await rows<any>(c, `SELECT id, at, kind, points, balance_after, expires_on, note, actor_label, sale_id FROM loyalty_ledger
         WHERE tenant_id=$1 AND customer_id=$2 ORDER BY at DESC, id DESC LIMIT $3 OFFSET $4`, [t.id, id, limit, offset]);
      return { customer: { ...cust, tier_name: tierByKey(s, cust.tier)?.name ?? null }, value: m2(cust.points * s.point_value), entries, limit, offset };
    });
  });

  app.post('/customers/:id/points', { preHandler: [need('rewards.send'), needModule('loyalty')] }, async (req, reply) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ points: z.coerce.number().int().refine((n) => n !== 0, 'not zero'), reason: z.string().trim().min(2).max(200), notify: z.boolean().default(true) }).parse(req.body);
    const out = await withTenant(t.id, async (c) => {
      const moved = await movePoints(c, loyaltyCtx(req), id, { kind: b.points > 0 ? 'reward' : 'adjust', points: b.points, note: b.reason });
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: b.points > 0 ? 'loyalty.reward' : 'loyalty.adjust', target: { type: 'customer', id }, after: { points: b.points, reason: b.reason, balance: moved.balance } });
      if (moved.tierChanged) await onTierChanged(c, t.id, id, moved.tier?.key ?? null);
      if (b.points > 0 && b.notify) await onRewardGranted(c, t.id, id, { gift: `${b.points} نقطة`, reason: b.reason, key: `points:${moved.entryId}` });
      return moved;
    });
    reply.code(201);
    return { balance: out.balance, tier: out.tier?.name ?? null };
  });

  /* ---------------- coupons ---------------- */

  const couponIn = z.object({
    code: z.string().trim().min(3).max(24).regex(/^[A-Za-z0-9_-]+$/, 'letters, digits, dash, underscore'),
    name: optText(60),
    kind: z.enum(['percent', 'amount']),
    value: z.coerce.number().positive().max(1e7),
    max_discount: z.coerce.number().positive().max(1e7).nullish(),
    min_order: z.coerce.number().min(0).max(1e7).default(0),
    starts_at: z.string().datetime().nullish(),
    ends_at: z.string().datetime().nullish(),
    usage_limit: z.coerce.number().int().positive().max(1e6).nullish(),
    per_customer_limit: z.coerce.number().int().positive().max(1000).default(1),
    customer_id: z.string().uuid().nullish(),
    branch_id: z.string().uuid().nullish(),
    channels: z.array(z.enum(['pos', 'online'])).min(1).default(['pos', 'online']),
    status: z.enum(['active', 'paused', 'expired']).default('active'),
    note: optText(200),
  }).refine((b) => b.kind !== 'percent' || b.value <= 100, { message: 'a percentage cannot exceed 100' });

  app.get('/coupons', { preHandler: [needAny('promotion.manage', 'pos.sell'), needModule('promotions')] }, async (req) => {
    const t = tenant(req);
    const qs = z.object({ status: z.enum(['active', 'paused', 'expired']).optional(), q: optText(40) }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    const where = ['c.tenant_id=$1']; const p: any[] = [t.id];
    if (qs.status) { p.push(qs.status); where.push(`c.status=$${p.length}`); }
    if (qs.q) { p.push(like(qs.q)); where.push(`(c.code ILIKE $${p.length} OR c.name ILIKE $${p.length})`); }
    return withTenant(t.id, async (c) => {
      const items = await rows<any>(c, `
        SELECT c.*, cu.name AS customer_name, b.name AS branch_name,
               coalesce((SELECT sum(amount) FROM coupon_redemptions r WHERE r.tenant_id=c.tenant_id AND r.coupon_id=c.id), 0) AS given
          FROM coupons c
          LEFT JOIN customers cu ON cu.id=c.customer_id AND cu.tenant_id=c.tenant_id
          LEFT JOIN branches b ON b.id=c.branch_id AND b.tenant_id=c.tenant_id
         WHERE ${where.join(' AND ')} ORDER BY c.created_at DESC LIMIT $${p.length + 1} OFFSET $${p.length + 2}`, [...p, limit, offset]);
      const total = await row<any>(c, `SELECT count(*)::int AS n FROM coupons c WHERE ${where.join(' AND ')}`, p);
      return { items, total: total!.n, limit, offset };
    });
  });

  app.post('/coupons', { preHandler: [need('promotion.manage'), needModule('promotions')] }, async (req, reply) => {
    const t = tenant(req); const b = couponIn.parse(req.body);
    const out = await withTenant(t.id, async (c) => {
      const r = await row<any>(c, `
        INSERT INTO coupons(tenant_id, code, name, kind, value, max_discount, min_order, starts_at, ends_at, usage_limit, per_customer_limit, customer_id, branch_id, channels, status, note, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *`,
        [t.id, b.code.toUpperCase(), b.name, b.kind, b.value, b.max_discount ?? null, b.min_order, b.starts_at ?? null, b.ends_at ?? null,
         b.usage_limit ?? null, b.per_customer_limit, b.customer_id ?? null, b.branch_id ?? null, b.channels, b.status, b.note, staff(req).id]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'coupon.created', target: { type: 'coupon', id: r!.id, label: r!.code }, after: { kind: b.kind, value: b.value } });
      return r;
    });
    reply.code(201); return out;
  });

  app.put('/coupons/:id', { preHandler: [need('promotion.manage'), needModule('promotions')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = couponIn.parse(req.body);
    return withTenant(t.id, async (c) => {
      const before = await row<any>(c, `SELECT code, kind, value, status FROM coupons WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!before) throw errors.notFound('Coupon');
      const r = await row<any>(c, `
        UPDATE coupons SET code=$3, name=$4, kind=$5, value=$6, max_discount=$7, min_order=$8, starts_at=$9, ends_at=$10,
          usage_limit=$11, per_customer_limit=$12, customer_id=$13, branch_id=$14, channels=$15, status=$16, note=$17
         WHERE tenant_id=$1 AND id=$2 RETURNING *`,
        [t.id, id, b.code.toUpperCase(), b.name, b.kind, b.value, b.max_discount ?? null, b.min_order, b.starts_at ?? null, b.ends_at ?? null,
         b.usage_limit ?? null, b.per_customer_limit, b.customer_id ?? null, b.branch_id ?? null, b.channels, b.status, b.note]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'coupon.updated', target: { type: 'coupon', id, label: r!.code }, before, after: { kind: b.kind, value: b.value, status: b.status } });
      return r;
    });
  });

  app.get('/coupons/:id', { preHandler: [need('promotion.manage'), needModule('promotions')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const coupon = await row<any>(c, `SELECT * FROM coupons WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!coupon) throw errors.notFound('Coupon');
      const uses = await rows<any>(c, `
        SELECT r.at, r.amount, cu.name AS customer_name, s.code AS sale_code, o.code AS order_code
          FROM coupon_redemptions r
          LEFT JOIN customers cu ON cu.id=r.customer_id AND cu.tenant_id=r.tenant_id
          LEFT JOIN sales s ON s.id=r.sale_id AND s.tenant_id=r.tenant_id
          LEFT JOIN orders o ON o.id=r.order_id AND o.tenant_id=r.tenant_id
         WHERE r.tenant_id=$1 AND r.coupon_id=$2 ORDER BY r.at DESC LIMIT 100`, [t.id, id]);
      return { coupon, uses };
    });
  });

  app.delete('/coupons/:id', { preHandler: [need('promotion.manage'), needModule('promotions')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const used = await row<any>(c, `SELECT count(*)::int AS n FROM coupon_redemptions WHERE tenant_id=$1 AND coupon_id=$2`, [t.id, id]);
      // a coupon people have used is paused, never erased: the invoices that used it must keep pointing at it
      if (used!.n) {
        await c.query(`UPDATE coupons SET status='paused' WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
        return { ok: true, paused: true };
      }
      await c.query(`DELETE FROM coupons WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      return { ok: true, paused: false };
    });
  });

  /** The till and the phone order ask this before they trust a code somebody typed. */
  app.post('/coupons/check', { preHandler: [needAny('pos.sell', 'order.manage'), needModule('promotions')] }, async (req) => {
    const b = z.object({ code: z.string().trim().min(1).max(24), goods: z.coerce.number().min(0).max(1e9), customer_id: z.string().uuid().nullish(), branch_id: z.string().uuid().nullish() }).parse(req.body);
    const t = tenant(req);
    const r = await withTenant(t.id, (c) => checkCoupon(c, t.id, b.code, { goods: b.goods, customerId: b.customer_id, branchId: b.branch_id, channel: 'pos' }));
    return { code: r.coupon.code, name: r.coupon.name, discount: r.discount };
  });

  /** A gift with a code: one coupon made for one person, and they are told about it. */
  app.post('/customers/:id/coupon', { preHandler: [need('rewards.send'), needModule('promotions')] }, async (req, reply) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({
      kind: z.enum(['percent', 'amount']), value: z.coerce.number().positive().max(1e7),
      min_order: z.coerce.number().min(0).max(1e7).default(0), days: z.coerce.number().int().min(1).max(365).default(30),
      reason: z.string().trim().min(2).max(200), notify: z.boolean().default(true),
    }).parse(req.body);
    const out = await withTenant(t.id, async (c) => {
      const cust = await row<any>(c, `SELECT id, name FROM customers WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!cust) throw errors.notFound('Customer');
      const n = await nextCounter(c, t.id, 'coupon');
      const code = `HADEYA${String(n).padStart(4, '0')}`;
      const r = await row<any>(c, `
        INSERT INTO coupons(tenant_id, code, name, kind, value, min_order, ends_at, usage_limit, per_customer_limit, customer_id, channels, note, created_by)
        VALUES ($1,$2,$3,$4,$5,$6, now() + ($7 || ' days')::interval, 1, 1, $8, '{pos,online}', $9, $10) RETURNING *`,
        [t.id, code, b.reason.slice(0, 60), b.kind, b.value, b.min_order, String(b.days), id, b.reason, staff(req).id]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'coupon.issued', target: { type: 'customer', id, label: cust.name }, after: { code, kind: b.kind, value: b.value } });
      if (b.notify) {
        const gift = b.kind === 'percent' ? `خصم ${b.value}٪` : `قسيمة بـ${b.value}`;
        await onRewardGranted(c, t.id, id, { gift, code, reason: b.reason, expires: r!.ends_at, key: `coupon:${r!.id}` });
      }
      return r;
    });
    reply.code(201); return out;
  });

  /* ---------------- reviews ---------------- */

  app.get('/reviews', { preHandler: [needAny('review.moderate', 'customer.view'), needModule('reviews')] }, async (req) => {
    const t = tenant(req);
    const qs = z.object({ status: z.enum(['pending', 'published', 'rejected']).optional(), subject: z.enum(['store', 'order', 'product', 'delivery']).optional() }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    const where = ['r.tenant_id=$1']; const p: any[] = [t.id];
    if (qs.status) { p.push(qs.status); where.push(`r.status=$${p.length}`); }
    if (qs.subject) { p.push(qs.subject); where.push(`r.subject=$${p.length}`); }
    return withTenant(t.id, async (c) => {
      const items = await rows<any>(c, `
        SELECT r.*, cu.name AS customer_name, cu.phone, p.name AS product_name, o.code AS order_code
          FROM reviews r
          JOIN customers cu ON cu.id=r.customer_id AND cu.tenant_id=r.tenant_id
          LEFT JOIN products p ON p.id=r.product_id AND p.tenant_id=r.tenant_id
          LEFT JOIN orders o ON o.id=r.order_id AND o.tenant_id=r.tenant_id
         WHERE ${where.join(' AND ')} ORDER BY r.created_at DESC LIMIT $${p.length + 1} OFFSET $${p.length + 2}`, [...p, limit, offset]);
      const total = await row<any>(c, `SELECT count(*)::int AS n FROM reviews r WHERE ${where.join(' AND ')}`, p);
      const summary = await row<any>(c, `
        SELECT count(*) FILTER (WHERE status='pending')::int AS pending,
               count(*) FILTER (WHERE status='published')::int AS published,
               round(avg(rating) FILTER (WHERE status='published'), 2) AS average
          FROM reviews WHERE tenant_id=$1`, [t.id]);
      return { items, total: total!.n, summary, limit, offset };
    });
  });

  app.post('/reviews/:id/moderate', { preHandler: [need('review.moderate'), needModule('reviews')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ status: z.enum(['published', 'rejected', 'pending']) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const r = await row<any>(c, `UPDATE reviews SET status=$3, moderated_by=$4, moderated_at=now() WHERE tenant_id=$1 AND id=$2 RETURNING *`, [t.id, id, b.status, staff(req).id]);
      if (!r) throw errors.notFound('Review');
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'review.moderated', target: { type: 'review', id }, after: { status: b.status, rating: r.rating } });
      return r;
    });
  });

  app.post('/reviews/:id/reply', { preHandler: [need('review.moderate'), needModule('reviews')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ reply: z.string().trim().min(2).max(1000) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const r = await row<any>(c, `UPDATE reviews SET reply=$3, replied_by=$4, replied_at=now() WHERE tenant_id=$1 AND id=$2 RETURNING *`, [t.id, id, b.reply, staff(req).id]);
      if (!r) throw errors.notFound('Review');
      return r;
    });
  });

  /* ---------------- what customers ask for ---------------- */

  app.get('/customer-requests', { preHandler: [needAny('request.manage', 'customer.view'), needModule('customer_requests')] }, async (req) => {
    const t = tenant(req);
    const qs = z.object({ status: z.enum(['new', 'in_progress', 'answered', 'closed']).optional(), kind: z.enum(['suggestion', 'complaint', 'product', 'other']).optional() }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    const where = ['q.tenant_id=$1']; const p: any[] = [t.id];
    if (qs.status) { p.push(qs.status); where.push(`q.status=$${p.length}`); }
    if (qs.kind) { p.push(qs.kind); where.push(`q.kind=$${p.length}`); }
    return withTenant(t.id, async (c) => {
      const items = await rows<any>(c, `
        SELECT q.*, cu.name AS customer_name, cu.phone FROM customer_requests q
          JOIN customers cu ON cu.id=q.customer_id AND cu.tenant_id=q.tenant_id
         WHERE ${where.join(' AND ')} ORDER BY (q.status='new') DESC, q.created_at DESC LIMIT $${p.length + 1} OFFSET $${p.length + 2}`, [...p, limit, offset]);
      const total = await row<any>(c, `SELECT count(*)::int AS n FROM customer_requests q WHERE ${where.join(' AND ')}`, p);
      const open = await row<any>(c, `SELECT count(*)::int AS n FROM customer_requests WHERE tenant_id=$1 AND status IN ('new','in_progress')`, [t.id]);
      return { items, total: total!.n, open: open!.n, limit, offset };
    });
  });

  app.post('/customer-requests/:id/reply', { preHandler: [need('request.manage'), needModule('customer_requests')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ reply: z.string().trim().min(2).max(2000), status: z.enum(['in_progress', 'answered', 'closed']).default('answered'), notify: z.boolean().default(true) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const r = await row<any>(c, `UPDATE customer_requests SET reply=$3, status=$4, replied_by=$5, replied_at=now() WHERE tenant_id=$1 AND id=$2 RETURNING *`,
        [t.id, id, b.reply, b.status, staff(req).id]);
      if (!r) throw errors.notFound('Request');
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'request.answered', target: { type: 'request', id, label: r.code }, after: { status: b.status } });
      if (b.notify && b.status === 'answered') await onRequestAnswered(c, t.id, r);
      return r;
    });
  });

  app.post('/customer-requests/:id/status', { preHandler: [need('request.manage'), needModule('customer_requests')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ status: z.enum(['new', 'in_progress', 'answered', 'closed']) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const r = await row<any>(c, `UPDATE customer_requests SET status=$3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [t.id, id, b.status]);
      if (!r) throw errors.notFound('Request');
      return r;
    });
  });

  /* ---------------- who is waiting for what ---------------- */

  app.get('/stock-alerts', { preHandler: [needAny('inventory.view', 'customer.view'), needModule('back_in_stock')] }, async (req) => {
    const t = tenant(req);
    const { limit, offset } = page(req.query);
    return withTenant(t.id, async (c) => {
      const items = await rows<any>(c, `
        SELECT p.id AS product_id, a.variant_id, p.name, v.name AS variant_name, count(*)::int AS waiting,
               min(a.created_at) AS since,
               coalesce((SELECT sum(sl.on_hand - sl.reserved) FROM stock_levels sl WHERE sl.tenant_id=a.tenant_id AND sl.variant_id=a.variant_id), 0) AS available
          FROM stock_alerts a
          JOIN product_variants v ON v.id=a.variant_id AND v.tenant_id=a.tenant_id
          JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
         WHERE a.tenant_id=$1 AND a.status='waiting'
         GROUP BY p.id, a.variant_id, p.name, v.name, a.tenant_id
         ORDER BY count(*) DESC LIMIT $2 OFFSET $3`, [t.id, limit, offset]);
      return { items, limit, offset };
    });
  });

  /** A customer's own invite code, made the first time anybody looks for it. */
  app.post('/customers/:id/referral-code', { preHandler: [need('referral.manage'), needModule('referrals')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const code = await withTenant(t.id, (c) => ensureReferralCode(c, t.id, id));
    return { code };
  });
}
