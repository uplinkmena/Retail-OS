import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, like, optText, page } from '../../platform/http';
import { auditIn } from '../../platform/audit';
import { need, needAny, needModule, tenant, staff } from '../../platform/auth';
import { num } from '../inventory/service';
import { m2 } from '../pos/service';
import { PROMO_KINDS, promoLabel } from './promotions';

/**
 * The two tables a shop edits to change what a basket costs without touching a single price tag:
 * the wholesale price lists, and the offers that come off on their own.
 */

const listIn = z.object({
  code: z.string().trim().min(2).max(24).regex(/^[A-Za-z0-9_-]+$/),
  name: z.string().trim().min(2).max(80),
  kind: z.enum(['wholesale', 'special']).default('wholesale'),
  discount_pct: z.coerce.number().min(0).max(100).nullish(),
  min_order: z.coerce.number().min(0).max(1e9).default(0),
  note: optText(300),
  status: z.enum(['active', 'paused']).default('active'),
});

const timeStr = z.string().trim().regex(/^\d{2}:\d{2}$/);
const promoIn = z.object({
  code: z.string().trim().min(2).max(24).regex(/^[A-Za-z0-9_-]+$/),
  name: z.string().trim().min(2).max(80),
  kind: z.enum(PROMO_KINDS),
  scope: z.enum(['all', 'category', 'brand', 'product', 'variant']).default('all'),
  scope_ids: z.array(z.string().uuid()).max(200).default([]),
  value: z.coerce.number().min(0).max(1e9).nullish(),
  buy_qty: z.coerce.number().int().min(1).max(1000).nullish(),
  get_qty: z.coerce.number().int().min(1).max(1000).nullish(),
  get_discount_pct: z.coerce.number().min(1).max(100).nullish(),
  bundle_qty: z.coerce.number().int().min(2).max(1000).nullish(),
  bundle_price: z.coerce.number().min(0).max(1e9).nullish(),
  min_qty: z.coerce.number().min(0).max(1e6).nullish(),
  min_amount: z.coerce.number().min(0).max(1e9).nullish(),
  starts_at: z.string().datetime({ offset: true }).nullish(),
  ends_at: z.string().datetime({ offset: true }).nullish(),
  days: z.array(z.coerce.number().int().min(0).max(6)).max(7).default([]),
  time_from: timeStr.nullish(),
  time_to: timeStr.nullish(),
  branch_ids: z.array(z.string().uuid()).max(50).default([]),
  channels: z.array(z.enum(['pos', 'online'])).min(1).default(['pos', 'online']),
  tiers: z.array(z.string().trim().min(1).max(20)).max(8).default([]),
  priority: z.coerce.number().int().min(0).max(1000).default(100),
  exclusive: z.boolean().default(false),
  usage_limit: z.coerce.number().int().min(1).max(1e7).nullish(),
  status: z.enum(['active', 'paused']).default('active'),
  note: optText(300),
});

/** Everything a kind needs before it is allowed to reach a basket, said in words the shop can act on. */
function checkPromo(b: z.infer<typeof promoIn>) {
  if (b.kind === 'percent' && !(b.value && b.value > 0 && b.value <= 100)) throw errors.validation('Percentage must be 1–100', 'النسبة لازم تكون بين 1 و 100');
  if (b.kind === 'amount' && !(b.value && b.value > 0)) throw errors.validation('Amount must be positive', 'المبلغ لازم يكون أكبر من صفر');
  if (b.kind === 'buy_x_get_y' && !(b.buy_qty && b.get_qty)) throw errors.validation('Buy and get quantities are required', 'اكتب «اشترِ كام» و«خُد كام»');
  if (b.kind === 'bundle' && !(b.bundle_qty && b.bundle_price !== null && b.bundle_price !== undefined)) throw errors.validation('Bundle size and price are required', 'اكتب عدد الباقة وسعرها');
  if (b.scope !== 'all' && !b.scope_ids.length) throw errors.validation('Pick what the offer applies to', 'اختار العرض ده على إيه');
  if (b.starts_at && b.ends_at && new Date(b.starts_at) >= new Date(b.ends_at)) throw errors.validation('The end must come after the start', 'تاريخ الانتهاء لازم يكون بعد البداية');
}

export async function pricingRoutes(app: FastifyInstance) {
  /* ================= wholesale price lists ================= */

  app.get('/price-lists', { preHandler: [needAny('product.view', 'customer.view'), needModule('wholesale')] }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const items = await rows<any>(c, `
        SELECT l.*, (SELECT count(*)::int FROM price_list_items i WHERE i.tenant_id=l.tenant_id AND i.price_list_id=l.id) AS items,
               (SELECT count(*)::int FROM customers cu WHERE cu.tenant_id=l.tenant_id AND cu.price_list_id=l.id) AS customers
          FROM price_lists l WHERE l.tenant_id=$1 ORDER BY l.name`, [t.id]);
      return { items };
    });
  });

  app.post('/price-lists', { preHandler: [need('product.price'), needModule('wholesale')] }, async (req, reply) => {
    const b = listIn.parse(req.body);
    const t = tenant(req);
    const out = await withTenant(t.id, async (c) => {
      const r = await row<any>(c, `INSERT INTO price_lists(tenant_id, code, name, kind, discount_pct, min_order, note, status, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [t.id, b.code, b.name, b.kind, b.discount_pct ?? null, b.min_order, b.note, b.status, staff(req).id]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'price_list.created', target: { type: 'price_list', id: r!.id, label: b.code }, after: { name: b.name, kind: b.kind } });
      return r;
    });
    reply.code(201);
    return out;
  });

  app.get('/price-lists/:id', { preHandler: [needAny('product.view', 'customer.view'), needModule('wholesale')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const q = z.object({ q: optText(80) }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const list = await row<any>(c, `SELECT * FROM price_lists WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!list) throw errors.notFound('Price list');
      const items = await rows<any>(c, `
        SELECT i.*, p.name AS product_name, v.name AS variant_name, coalesce(v.sku, p.sku) AS sku, v.price AS retail_price, v.wholesale_price
          FROM price_list_items i
          JOIN product_variants v ON v.id=i.variant_id AND v.tenant_id=i.tenant_id
          JOIN products p ON p.id=i.product_id AND p.tenant_id=i.tenant_id
         WHERE i.tenant_id=$1 AND i.price_list_id=$2 AND ($3::text IS NULL OR lower(p.name) LIKE lower($3) OR coalesce(v.sku, p.sku) ILIKE $3)
         ORDER BY p.name, i.min_qty LIMIT $4 OFFSET $5`, [t.id, id, like(q.q), limit, offset]);
      const customers = await rows<any>(c, `SELECT id, code, name, phone FROM customers WHERE tenant_id=$1 AND price_list_id=$2 ORDER BY name LIMIT 100`, [t.id, id]);
      return { list, items: items.map((x) => ({ ...x, price: num(x.price), retail_price: num(x.retail_price), min_qty: num(x.min_qty) })), customers };
    });
  });

  app.patch('/price-lists/:id', { preHandler: [need('product.price'), needModule('wholesale')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = listIn.partial().parse(req.body);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const cur = await row<any>(c, `SELECT * FROM price_lists WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!cur) throw errors.notFound('Price list');
      const next = await row<any>(c, `
        UPDATE price_lists SET name=coalesce($3,name), kind=coalesce($4,kind), discount_pct=$5, min_order=coalesce($6,min_order), note=$7, status=coalesce($8,status)
         WHERE tenant_id=$1 AND id=$2 RETURNING *`,
        [t.id, id, b.name ?? null, b.kind ?? null, b.discount_pct !== undefined ? b.discount_pct : cur.discount_pct, b.min_order ?? null,
         b.note !== undefined ? b.note : cur.note, b.status ?? null]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'price_list.updated', target: { type: 'price_list', id, label: cur.code }, before: { name: cur.name, status: cur.status, discount_pct: cur.discount_pct }, after: { name: next!.name, status: next!.status, discount_pct: next!.discount_pct } });
      return next;
    });
  });

  /** Sets the prices on a list. A row with no price is a row removed — the list says only what it means. */
  app.put('/price-lists/:id/items', { preHandler: [need('product.price'), needModule('wholesale')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({
      items: z.array(z.object({
        variant_id: z.string().uuid(),
        min_qty: z.coerce.number().positive().max(1e6).default(1),
        price: z.coerce.number().min(0).max(1e9).nullish(),
      })).max(500),
      replace: z.boolean().default(false),
    }).parse(req.body);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const list = await row<any>(c, `SELECT id, code FROM price_lists WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!list) throw errors.notFound('Price list');
      if (b.replace) await c.query(`DELETE FROM price_list_items WHERE tenant_id=$1 AND price_list_id=$2`, [t.id, id]);
      let set = 0, gone = 0;
      for (const x of b.items) {
        if (x.price === null || x.price === undefined) {
          const r = await c.query(`DELETE FROM price_list_items WHERE tenant_id=$1 AND price_list_id=$2 AND variant_id=$3 AND min_qty=$4`, [t.id, id, x.variant_id, x.min_qty]);
          gone += r.rowCount || 0;
          continue;
        }
        const v = await row<any>(c, `SELECT id, product_id FROM product_variants WHERE tenant_id=$1 AND id=$2 AND status='active'`, [t.id, x.variant_id]);
        if (!v) throw errors.notFound('Item');
        await c.query(`
          INSERT INTO price_list_items(tenant_id, price_list_id, variant_id, product_id, min_qty, price) VALUES ($1,$2,$3,$4,$5,$6)
          ON CONFLICT (tenant_id, price_list_id, variant_id, min_qty) DO UPDATE SET price=EXCLUDED.price, updated_at=now()`,
          [t.id, id, x.variant_id, v.product_id, x.min_qty, m2(x.price)]);
        set++;
      }
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'price_list.priced', target: { type: 'price_list', id, label: list.code }, after: { set, removed: gone, replaced: b.replace } });
      return { set, removed: gone };
    });
  });

  app.delete('/price-lists/:id', { preHandler: [need('product.price'), needModule('wholesale')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const cur = await row<any>(c, `SELECT code, name FROM price_lists WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!cur) throw errors.notFound('Price list');
      const used = await row<any>(c, `SELECT count(*)::int AS n FROM customers WHERE tenant_id=$1 AND price_list_id=$2`, [t.id, id]);
      if (used!.n > 0) throw errors.state('Customers are on this list', `في ${used!.n} عميل على القائمة دي — انقلهم الأول`);
      await c.query(`DELETE FROM price_lists WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'price_list.deleted', target: { type: 'price_list', id, label: cur.code }, before: { name: cur.name } });
      return { ok: true };
    });
  });

  /* ================= offers ================= */

  app.get('/promotions', { preHandler: [needAny('promotion.manage', 'pos.sell'), needModule('promotions')] }, async (req) => {
    const q = z.object({ status: z.enum(['active', 'paused']).nullish(), live: z.coerce.boolean().nullish() }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const where = `p.tenant_id=$1 AND ($2::text IS NULL OR p.status=$2)
           AND ($3::bool IS NOT TRUE OR (p.status='active' AND (p.starts_at IS NULL OR p.starts_at <= now()) AND (p.ends_at IS NULL OR p.ends_at > now())))`;
      const args = [t.id, q.status ?? null, q.live ?? null];
      const items = await rows<any>(c, `
        SELECT p.*, (now() >= coalesce(p.starts_at, now()) AND now() < coalesce(p.ends_at, now() + interval '1 second')) AS running,
               (SELECT coalesce(sum(r.amount), 0) FROM promotion_redemptions r WHERE r.tenant_id=p.tenant_id AND r.promotion_id=p.id) AS given
          FROM promotions p WHERE ${where}
         ORDER BY p.status, p.priority, p.created_at DESC LIMIT $4 OFFSET $5`, [...args, limit, offset]);
      const n = await row<any>(c, `SELECT count(*)::int AS n FROM promotions p WHERE ${where}`, args);
      return { items: items.map((x) => ({ ...x, given: num(x.given), label: promoLabel(x) })), total: n!.n, limit, offset };
    });
  });

  app.post('/promotions', { preHandler: [need('promotion.manage'), needModule('promotions')] }, async (req, reply) => {
    const b = promoIn.parse(req.body);
    checkPromo(b);
    const t = tenant(req);
    const out = await withTenant(t.id, async (c) => {
      const r = await row<any>(c, `
        INSERT INTO promotions(tenant_id, code, name, kind, scope, scope_ids, value, buy_qty, get_qty, get_discount_pct, bundle_qty, bundle_price,
                               min_qty, min_amount, starts_at, ends_at, days, time_from, time_to, branch_ids, channels, tiers, priority, exclusive,
                               usage_limit, status, note, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28) RETURNING *`,
        [t.id, b.code, b.name, b.kind, b.scope, b.scope_ids, b.value ?? null, b.buy_qty ?? null, b.get_qty ?? null, b.get_discount_pct ?? null,
         b.bundle_qty ?? null, b.bundle_price ?? null, b.min_qty ?? null, b.min_amount ?? null, b.starts_at ?? null, b.ends_at ?? null,
         b.days, b.time_from ?? null, b.time_to ?? null, b.branch_ids, b.channels, b.tiers, b.priority, b.exclusive, b.usage_limit ?? null, b.status, b.note, staff(req).id]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'promotion.created', target: { type: 'promotion', id: r!.id, label: b.code }, after: { name: b.name, kind: b.kind, scope: b.scope } });
      return r;
    });
    reply.code(201);
    return { ...out, label: promoLabel(out) };
  });

  app.get('/promotions/:id', { preHandler: [needAny('promotion.manage', 'pos.sell'), needModule('promotions')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const p = await row<any>(c, `SELECT * FROM promotions WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!p) throw errors.notFound('Promotion');
      const uses = await rows<any>(c, `
        SELECT r.at, r.amount, s.code AS sale_code, o.code AS order_code, cu.name AS customer_name
          FROM promotion_redemptions r
          LEFT JOIN sales s ON s.id=r.sale_id AND s.tenant_id=r.tenant_id
          LEFT JOIN orders o ON o.id=r.order_id AND o.tenant_id=r.tenant_id
          LEFT JOIN customers cu ON cu.id=r.customer_id AND cu.tenant_id=r.tenant_id
         WHERE r.tenant_id=$1 AND r.promotion_id=$2 ORDER BY r.at DESC LIMIT 50`, [t.id, id]);
      return { promotion: { ...p, label: promoLabel(p) }, uses: uses.map((u) => ({ ...u, amount: num(u.amount) })) };
    });
  });

  app.patch('/promotions/:id', { preHandler: [need('promotion.manage'), needModule('promotions')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const cur = await row<any>(c, `SELECT * FROM promotions WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!cur) throw errors.notFound('Promotion');
      // the edit screen always sends the whole offer, so nothing half-merged can reach a basket
      const b = promoIn.parse(req.body);
      checkPromo(b);
      const next = await row<any>(c, `
        UPDATE promotions SET name=$3, kind=$4, scope=$5, scope_ids=$6, value=$7, buy_qty=$8, get_qty=$9, get_discount_pct=$10,
          bundle_qty=$11, bundle_price=$12, min_qty=$13, min_amount=$14, starts_at=$15, ends_at=$16, days=$17, time_from=$18, time_to=$19,
          branch_ids=$20, channels=$21, tiers=$22, priority=$23, exclusive=$24, usage_limit=$25, status=$26, note=$27
         WHERE tenant_id=$1 AND id=$2 RETURNING *`,
        [t.id, id, b.name, b.kind, b.scope, b.scope_ids, b.value ?? null, b.buy_qty ?? null, b.get_qty ?? null, b.get_discount_pct ?? null,
         b.bundle_qty ?? null, b.bundle_price ?? null, b.min_qty ?? null, b.min_amount ?? null, b.starts_at ?? null, b.ends_at ?? null,
         b.days, b.time_from ?? null, b.time_to ?? null, b.branch_ids, b.channels, b.tiers, b.priority, b.exclusive, b.usage_limit ?? null, b.status, b.note]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'promotion.updated', target: { type: 'promotion', id, label: cur.code }, before: { name: cur.name, status: cur.status }, after: { name: next!.name, status: next!.status } });
      return { ...next, label: promoLabel(next) };
    });
  });

  app.delete('/promotions/:id', { preHandler: [need('promotion.manage'), needModule('promotions')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const cur = await row<any>(c, `SELECT code, name, used_count FROM promotions WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!cur) throw errors.notFound('Promotion');
      // an offer somebody already received is history, and history is paused, never deleted
      if (cur.used_count > 0) {
        await c.query(`UPDATE promotions SET status='paused' WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
        await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'promotion.paused', target: { type: 'promotion', id, label: cur.code }, after: { used_count: cur.used_count } });
        return { ok: true, paused: true };
      }
      await c.query(`DELETE FROM promotions WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'promotion.deleted', target: { type: 'promotion', id, label: cur.code }, before: { name: cur.name } });
      return { ok: true, paused: false };
    });
  });
}
