import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { hit } from '../../platform/redis';
import { optText, page } from '../../platform/http';
import { mediaUrl } from '../../platform/media';
import { nextCounter } from '../catalog/service';
import { m2 } from '../pos/service';
import { attachReferrer, ensureReferralCode, loyaltySettings, tierByKey, tierFor } from './service';

/**
 * The customer's own side of loyalty: what they have earned, who they invited, what they think, what they
 * want the shop to get, and what they are waiting for.
 *
 * Everything here is scoped to the signed-in customer. A review is written once per order, a request is a
 * message with a code they can refer to, and nothing a customer writes is published until somebody in the
 * shop has read it.
 */

const shop = (req: FastifyRequest): any => (req as any).shop;
const me = (req: FastifyRequest): any => (req as any).shopper;

export async function shopLoyaltyRoutes(app: FastifyInstance) {
  /* ---------------- points, tier, invite code ---------------- */

  app.get('/:slug/loyalty', async (req) => {
    const t = shop(req), s = me(req);
    if (!t.modules.has('loyalty')) throw errors.moduleOff('loyalty');
    const cfg = loyaltySettings(t.settings);
    if (!cfg.enabled) return { enabled: false };
    return withTenant(t.id, async (c) => {
      const cust = await row<any>(c, `SELECT points, lifetime_points, tier FROM customers WHERE tenant_id=$1 AND id=$2`, [t.id, s.id]);
      const tier = tierByKey(cfg, cust?.tier);
      const next = cfg.tiers.find((x) => x.min_points > (cust?.lifetime_points ?? 0)) ?? null;
      const entries = await rows<any>(c, `SELECT at, kind, points, balance_after, note FROM loyalty_ledger
         WHERE tenant_id=$1 AND customer_id=$2 ORDER BY at DESC, id DESC LIMIT 20`, [t.id, s.id]);
      return {
        enabled: true,
        points: cust?.points ?? 0,
        value: m2((cust?.points ?? 0) * cfg.point_value),
        tier: tier ? { name: tier.name, discount_pct: tier.discount_pct } : null,
        next_tier: next ? { name: next.name, points_away: Math.max(0, next.min_points - (cust?.lifetime_points ?? 0)) } : null,
        min_redeem: cfg.min_redeem,
        // spending points happens at the counter today; the app shows what they are worth
        redeem_at: 'pos',
        entries,
      };
    });
  });

  app.get('/:slug/coupons', async (req) => {
    const t = shop(req), s = me(req);
    if (!t.modules.has('promotions')) return { items: [] };
    return withTenant(t.id, async (c) => ({
      items: await rows<any>(c, `
        SELECT code, name, kind, value, min_order, ends_at FROM coupons
         WHERE tenant_id=$1 AND customer_id=$2 AND status='active'
           AND (ends_at IS NULL OR ends_at > now())
           AND NOT EXISTS (SELECT 1 FROM coupon_redemptions r WHERE r.tenant_id=coupons.tenant_id AND r.coupon_id=coupons.id AND r.customer_id=$2)
         ORDER BY ends_at NULLS LAST`, [t.id, s.id]),
    }));
  });

  app.get('/:slug/referral', async (req) => {
    const t = shop(req), s = me(req);
    if (!t.modules.has('referrals')) throw errors.moduleOff('referrals');
    const cfg = loyaltySettings(t.settings);
    if (!cfg.referral.enabled) return { enabled: false };
    return withTenant(t.id, async (c) => {
      const code = await ensureReferralCode(c, t.id, s.id);
      const invited = await row<any>(c, `
        SELECT count(*)::int AS n, count(*) FILTER (WHERE referral_rewarded_at IS NOT NULL)::int AS rewarded
          FROM customers WHERE tenant_id=$1 AND referred_by=$2`, [t.id, s.id]);
      return {
        enabled: true, code,
        invited: invited!.n, rewarded: invited!.rewarded,
        referrer_points: cfg.referral.referrer_points, referee_points: cfg.referral.referee_points,
        share: `اطلب من ${t.name} واستخدم كودي ${code} وهتاخد ${cfg.referral.referee_points} نقطة هدية 🌟`,
      };
    });
  });

  /** Somebody joined on a friend's code. Nobody is paid until a real first purchase happens. */
  app.post('/:slug/referral/use', async (req) => {
    const t = shop(req), s = me(req);
    if (!t.modules.has('referrals')) throw errors.moduleOff('referrals');
    const b = z.object({ code: z.string().trim().min(3).max(20) }).parse(req.body);
    if (!(await hit(`rl:ref:${t.id}:${s.id}`, 5, 3600))) throw errors.rateLimited();
    const REASONS: Record<string, string> = {
      referrals_off: 'برنامج الإحالة مش شغال دلوقتي',
      already_referred: 'إنت مستخدم كود دعوة قبل كده',
      unknown_code: 'الكود ده مش صحيح',
      self: 'مينفعش تستخدم كودك إنت',
      not_new: 'كود الدعوة بيتستخدم قبل أول شراء بس',
    };
    const r = await withTenant(t.id, (c) => attachReferrer(c, { tenantId: t.id, actor: { type: 'customer', id: s.id, label: s.name }, userId: null, userLabel: s.name, settings: t.settings }, s.id, b.code));
    if (!r.ok) throw errors.validation(r.reason || 'refused', REASONS[r.reason || ''] || 'الكود مش مقبول');
    return { ok: true };
  });

  /* ---------------- reviews ---------------- */

  app.post('/:slug/reviews', async (req, reply) => {
    const t = shop(req), s = me(req);
    if (!t.modules.has('reviews')) throw errors.moduleOff('reviews');
    const b = z.object({
      subject: z.enum(['store', 'order', 'product', 'delivery']).default('store'),
      order_id: z.string().uuid().nullish(),
      product_id: z.string().uuid().nullish(),
      rating: z.coerce.number().int().min(1).max(5),
      comment: optText(1000),
    }).parse(req.body);
    if (!(await hit(`rl:review:${t.id}:${s.id}`, 10, 3600))) throw errors.rateLimited();
    const out = await withTenant(t.id, async (c) => {
      if (b.order_id) {
        // you may only rate an order that was yours and that actually arrived
        const o = await row<any>(c, `SELECT id, status, customer_id FROM orders WHERE tenant_id=$1 AND id=$2`, [t.id, b.order_id]);
        if (!o || o.customer_id !== s.id) throw errors.notFound('Order');
        if (o.status !== 'completed') throw errors.state('That order has not been handed over yet', 'الطلب ده لسه ماوصلش');
      }
      if (b.product_id) {
        const bought = await row<any>(c, `
          SELECT 1 FROM sale_lines l JOIN sales sa ON sa.id=l.sale_id AND sa.tenant_id=l.tenant_id
           WHERE l.tenant_id=$1 AND l.product_id=$2 AND sa.customer_id=$3 AND sa.status='completed' LIMIT 1`, [t.id, b.product_id, s.id]);
        if (!bought) throw errors.state('You have not bought this yet', 'التقييم للحاجات اللي اشتريتها بس');
      }
      try {
        return await row<any>(c, `
          INSERT INTO reviews(tenant_id, customer_id, subject, order_id, product_id, rating, comment)
          VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, rating, status`,
          [t.id, s.id, b.subject, b.order_id ?? null, b.product_id ?? null, b.rating, b.comment]);
      } catch (e: any) {
        if (e?.code === '23505') throw errors.conflict('You already rated this', 'إنت قيّمت ده قبل كده');
        throw e;
      }
    });
    reply.code(201);
    return { ...out, message: 'شكرًا — رأيك هيتراجع قبل ما ينشر.' };
  });

  /* ---------------- asking the shop for something ---------------- */

  app.post('/:slug/requests', async (req, reply) => {
    const t = shop(req), s = me(req);
    if (!t.modules.has('customer_requests')) throw errors.moduleOff('customer_requests');
    const b = z.object({
      kind: z.enum(['suggestion', 'complaint', 'product', 'other']).default('suggestion'),
      subject: z.string().trim().min(3).max(120),
      body: optText(2000),
    }).parse(req.body);
    if (!(await hit(`rl:request:${t.id}:${s.id}`, 5, 3600))) throw errors.rateLimited('Too many requests', );
    const out = await withTenant(t.id, async (c) => {
      const code = `REQ-${String(await nextCounter(c, t.id, 'request')).padStart(6, '0')}`;
      return row<any>(c, `INSERT INTO customer_requests(tenant_id, code, customer_id, kind, subject, body) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, code, status, created_at`,
        [t.id, code, s.id, b.kind, b.subject, b.body]);
    });
    reply.code(201); return out;
  });

  app.get('/:slug/requests', async (req) => {
    const t = shop(req), s = me(req);
    if (!t.modules.has('customer_requests')) return { items: [] };
    return withTenant(t.id, async (c) => ({
      items: await rows<any>(c, `SELECT id, code, kind, subject, body, status, reply, replied_at, created_at FROM customer_requests
         WHERE tenant_id=$1 AND customer_id=$2 ORDER BY created_at DESC LIMIT 30`, [t.id, s.id]),
    }));
  });

  /* ---------------- tell me when it is back ---------------- */

  app.post('/:slug/stock-alerts', async (req, reply) => {
    const t = shop(req), s = me(req);
    if (!t.modules.has('back_in_stock')) throw errors.moduleOff('back_in_stock');
    const b = z.object({ variant_id: z.string().uuid() }).parse(req.body);
    const out = await withTenant(t.id, async (c) => {
      const v = await row<any>(c, `SELECT v.id, v.product_id, p.name FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
         WHERE v.tenant_id=$1 AND v.id=$2 AND v.status='active' AND p.status='active'`, [t.id, b.variant_id]);
      if (!v) throw errors.notFound('Item');
      const waiting = await row<any>(c, `SELECT count(*)::int AS n FROM stock_alerts WHERE tenant_id=$1 AND customer_id=$2 AND status='waiting'`, [t.id, s.id]);
      if (waiting!.n >= 30) throw errors.state('Too many things on your list', 'وصلت أقصى عدد أصناف في قائمة الانتظار');
      await c.query(`INSERT INTO stock_alerts(tenant_id, customer_id, variant_id, product_id) VALUES ($1,$2,$3,$4)
        ON CONFLICT (tenant_id, customer_id, variant_id) WHERE status='waiting' DO NOTHING`, [t.id, s.id, v.id, v.product_id]);
      return { name: v.name };
    });
    reply.code(201);
    return { ok: true, message: `هنبعتلك أول ما «${out.name}» يرجع.` };
  });

  app.get('/:slug/stock-alerts', async (req) => {
    const t = shop(req), s = me(req);
    if (!t.modules.has('back_in_stock')) return { items: [] };
    return withTenant(t.id, async (c) => {
      const items = await rows<any>(c, `
        SELECT a.id, a.variant_id, a.status, a.created_at, p.name, v.name AS variant_name, v.price, p.image_media_id
          FROM stock_alerts a
          JOIN product_variants v ON v.id=a.variant_id AND v.tenant_id=a.tenant_id
          JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
         WHERE a.tenant_id=$1 AND a.customer_id=$2 AND a.status='waiting' ORDER BY a.created_at DESC`, [t.id, s.id]);
      return { items: items.map((x) => ({ ...x, image_url: mediaUrl(x.image_media_id, 'sm') })) };
    });
  });

  app.delete('/:slug/stock-alerts/:id', async (req) => {
    const t = shop(req), s = me(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const done = await withTenant(t.id, async (c) => (await c.query(
      `UPDATE stock_alerts SET status='cancelled' WHERE tenant_id=$1 AND id=$2 AND customer_id=$3 AND status='waiting' RETURNING id`, [t.id, id, s.id])).rows.length);
    if (!done) throw errors.notFound('Alert');
    return { ok: true };
  });
}

/** What other customers said, once the shop published it. A shop front is public, and so is its reputation. */
export async function shopReviewRoutes(app: FastifyInstance) {
  app.get('/:slug/reviews', async (req) => {
    const t = shop(req);
    if (!t.modules.has('reviews')) return { items: [], average: null, count: 0 };
    const qs = z.object({ product_id: z.string().uuid().optional() }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    return withTenant(t.id, async (c) => {
      const where = [`r.tenant_id=$1`, `r.status='published'`]; const p: any[] = [t.id];
      if (qs.product_id) { p.push(qs.product_id); where.push(`r.product_id=$${p.length}`); }
      const items = await rows<any>(c, `
        SELECT r.rating, r.comment, r.created_at, r.reply, r.replied_at, cu.name AS customer_name
          FROM reviews r JOIN customers cu ON cu.id=r.customer_id AND cu.tenant_id=r.tenant_id
         WHERE ${where.join(' AND ')} ORDER BY r.created_at DESC LIMIT $${p.length + 1} OFFSET $${p.length + 2}`, [...p, limit, offset]);
      const sum = await row<any>(c, `SELECT count(*)::int AS n, round(avg(rating), 2) AS avg FROM reviews r WHERE ${where.join(' AND ')}`, p);
      // a first name is enough: a review is a voice, not a phone book
      return { items: items.map((x) => ({ ...x, customer_name: String(x.customer_name || '').split(/\s+/)[0] })), count: sum!.n, average: sum!.avg === null ? null : Number(sum!.avg), limit, offset };
    });
  });

}
