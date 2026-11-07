import { FastifyInstance, FastifyRequest } from 'fastify';
import { customerLook } from '../../catalog/templates';
import { brandView } from '../platform/brand';
import { z } from 'zod';
import { wordsFor } from '../../catalog/words';
import { pone, row, rows, withTenant } from '../../platform/db';
import { errors, ApiError } from '../../platform/errors';
import { hit } from '../../platform/redis';
import { mediaUrl } from '../../platform/media';
import { like, optText, page } from '../../platform/http';
import { invSettings, num } from '../inventory/service';
import { taxConfig } from '../pos/service';
import { serviceSettings } from '../services/service';
import { DELIVERY_SKU, orderSettings, orderView, priceOrder, zonesFor } from './service';
import { OrderCtx, cancelOrder, markArrived, placeOrder } from './orders';
import { issue, shopperAuthRoutes, shopperGuard, shopper } from './customer-auth';
import { claimCart, lockCartForOrder, markOrdered } from '../chat/service';
import { buyerFor } from '../pricing/lists';
import { shopLoyaltyRoutes, shopReviewRoutes } from '../loyalty/shop-routes';
import { shopBookingPublicRoutes, shopBookingRoutes } from '../services/shop-routes';
import { sportsShopPublicRoutes, sportsShopRoutes } from '../sports/routes';
import { nurseryShopPublicRoutes, nurseryShopRoutes } from '../nursery/parent-routes';
import { eventsShopRoutes } from '../events/routes';
import { rentalShopRoutes } from '../rental/routes';
import { laundryShopRoutes } from '../laundry/routes';
import { perfumeShopRoutes } from '../perfume/routes';
import { vetShopRoutes } from '../vet/routes';
import { trialLock } from '../trials/core';
import { bookshopShopRoutes } from '../bookshop/routes';
import { autopartsShopRoutes } from '../autoparts/routes';
import { workshopShopRoutes } from '../workshop/routes';
import { shopPaymentRoutes } from '../payments/shop-routes';
import { paymentSettings } from '../payments/service';
import { modifierRules } from '../restaurant/modifiers';

/**
 * The shop as the customer sees it: one store, by its own link, in its own colours.
 *
 * Everything here is scoped to the store in the path and to nothing else — a basket is priced by the same
 * engine the till uses, an order is placed by the same engine the counter uses, and a customer can only ever
 * see their own orders. Browsing needs no account; ordering needs a phone this person proved is theirs.
 */

export type ShopCtx = {
  id: string; slug: string; name: string; currency: string; country: string; timezone: string; business_template: string;
  branding: any; settings: any; modules: Set<string>;
};
const shop = (req: FastifyRequest): ShopCtx => (req as any).shop;

function publicStore(t: ShopCtx, branches: any[], zones: any[]) {
  const cfg = orderSettings(t.settings);
  const tax = taxConfig(t.settings);
  return {
    slug: t.slug, name: t.name, currency: t.currency, timezone: t.timezone,
    // the words this business speaks: «الحضانة» and «أولياء الأمور», not «المحل» and «العملاء»
    template: t.business_template, words: wordsFor(t.business_template),
    branding: { look: customerLook(t.branding?.look, t.business_template), mode: t.branding?.mode, brand: t.branding?.brand, logo_url: mediaUrl(t.branding?.logo_media_id, 'md') },
    accepting: cfg.accepting, min_order: cfg.min_order,
    pickup: t.modules.has('pickup'), delivery: t.modules.has('delivery'),
    // what the customer's own app may show them: points, coupons, an invite code, a voice
    loyalty: t.modules.has('loyalty'), promotions: t.modules.has('promotions'), referrals: t.modules.has('referrals'),
    reviews: t.modules.has('reviews'), requests: t.modules.has('customer_requests'), back_in_stock: t.modules.has('back_in_stock'),
    // what else the customer's own app may offer: booking an hour, and a basket that repeats
    appointments: t.modules.has('appointments') && serviceSettings(t.settings).online_booking,
    recurring: t.modules.has('recurring_orders'),
    // a sports complex: pitches to book, classes to join, and the member's card
    sports: t.modules.has('sports_club'),
    nursery: t.modules.has('nursery'),
    events: t.modules.has('events_hall'),
    rental: t.modules.has('rental'),
    laundry: t.modules.has('laundry'),
    perfume: t.modules.has('perfume_bar'),
    vet: t.modules.has('vet_clinic'),
    books: t.modules.has('bookshop'),
    parts: t.modules.has('auto_parts'),
    workshop: t.modules.has('workshop'),
    tailor: t.modules.has('tailoring'),
    press: t.modules.has('print_shop'),
    payments: t.modules.has('online_payments') && paymentSettings(t.settings).enabled,
    tax_inclusive: tax.enabled ? tax.inclusive : true,
    branches: branches.map((b) => ({ id: b.id, name: b.name, city: b.city, address: b.address, phone: b.phone, location: b.location, opening_hours: b.opening_hours })),
    zones: zones.map((z) => ({ id: z.id, name: z.name, fee: num(z.fee), min_order: num(z.min_order), free_over: z.free_over === null ? null : num(z.free_over), eta_minutes: z.eta_minutes })),
  };
}

export async function shopRoutes(app: FastifyInstance) {
  /** Every route under /shop/:slug belongs to exactly one store, resolved once, before anything else runs. */
  app.addHook('preHandler', async (req: FastifyRequest) => {
    const p = z.object({ slug: z.string().trim().min(1).max(60) }).safeParse(req.params);
    if (!p.success) throw errors.notFound('Store');
    if (!(await hit(`rl:shop:${req.ip}`, 300, 60))) throw errors.rateLimited();
    const t = await pone<any>(`SELECT id, slug, name, status, currency, country, timezone, branding, settings, business_template FROM tenants WHERE lower(slug)=lower($1)`, [p.data.slug]);
    if (!t || t.status !== 'active') throw errors.notFound('Store');
    const mods = await pone<any>(`SELECT array_agg(module) AS m FROM tenant_modules WHERE tenant_id=$1 AND enabled`, [t.id]);
    const modules = new Set<string>(mods?.m || []);
    if (!modules.has('online_store')) throw errors.notFound('Store');
    if ((await trialLock(t.id)).locked) throw new ApiError(403, 'store_closed', 'This store is closed for now', 'المحل ده مقفول مؤقتًا');
    (req as any).shop = { ...t, branding: t.branding || {}, settings: t.settings || {}, modules };
  });

  /* ---------------- the shop front ---------------- */

  app.get('/:slug', async (req, reply) => {
    const t = shop(req);
    const { branches, zones } = await withTenant(t.id, async (c) => ({
      branches: await rows<any>(c, `SELECT id, name, city, address, phone, location, opening_hours FROM branches WHERE tenant_id=$1 AND status='active' ORDER BY is_main DESC, name`, [t.id]),
      zones: t.modules.has('delivery') ? await zonesFor(c, t.id) : [],
    }));
    reply.header('Cache-Control', 'public, max-age=30');
    return publicStore(t, branches, zones);
  });

  /**
   * What "add to home screen" reads: the shop's own name, colours and logo, so the icon on the customer's
   * phone is the shop's and not ours.
   */
  app.get('/:slug/manifest.webmanifest', async (req, reply) => {
    const t = shop(req);
    const logo = mediaUrl(t.branding?.logo_media_id, 'md');
    const platform = await brandView();
    reply.header('Content-Type', 'application/manifest+json').header('Cache-Control', 'public, max-age=300');
    return {
      name: t.name,
      short_name: t.name.slice(0, 20),
      lang: 'ar',
      dir: 'rtl',
      start_url: `/s/${t.slug}`,
      scope: `/s/${t.slug}`,
      display: 'standalone',
      theme_color: t.branding?.brand || '#0E1013',
      background_color: t.branding?.mode === 'light' ? '#FFFFFF' : '#0E1013',
      icons: [
        ...(logo ? [{ src: logo, sizes: 'any', type: 'image/webp', purpose: 'any' }] : []),
        // no logo of its own: the platform's, then the built-in icon
        ...(!logo && platform.logo_url ? [{ src: platform.icon_large_url, sizes: '512x512', type: 'image/webp', purpose: 'any' }] : []),
        { src: '/icons/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
      ],
    };
  });

  app.get('/:slug/catalog', async (req) => {
    const t = shop(req);
    const qs = z.object({ q: optText(60), category: z.string().uuid().optional(), branch: z.string().uuid().optional() }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    return withTenant(t.id, async (c) => {
      const categories = await rows<any>(c, `
        SELECT k.id, k.name, k.parent_id, count(p.id)::int AS products
          FROM categories k LEFT JOIN products p ON p.category_id=k.id AND p.tenant_id=k.tenant_id AND p.status='active'
         WHERE k.tenant_id=$1 GROUP BY k.id, k.name, k.parent_id HAVING count(p.id) > 0 ORDER BY k.sort, k.name`, [t.id]);
      // the delivery fee is a service the shop sells, but nobody browses for it
      const where = ['p.tenant_id=$1', `p.status='active'`, `v.is_default`, `v.status='active'`, `(p.sku IS NULL OR (p.sku <> $2 AND left(p.sku, 2) <> '__')) AND p.menu_hidden IS NOT TRUE`];
      const params: any[] = [t.id, DELIVERY_SKU];
      if (qs.q) { params.push(like(qs.q)); where.push(`(p.name ILIKE $${params.length} OR p.name_en ILIKE $${params.length})`); }
      if (qs.category) { params.push(qs.category); where.push(`p.category_id=$${params.length}`); }
      const items = await rows<any>(c, `
        SELECT p.id, p.name, p.kind, p.category_id, p.image_media_id, p.track_inventory, v.id AS variant_id, v.price, u.symbol AS unit_label,
               EXISTS (SELECT 1 FROM product_modifier_groups g WHERE g.tenant_id=p.tenant_id AND g.product_id=p.id) AS has_choices,
               coalesce((SELECT sum(sl.on_hand - sl.reserved) FROM stock_levels sl
                          JOIN warehouses w ON w.id=sl.warehouse_id AND w.tenant_id=sl.tenant_id AND w.status='active'
                         WHERE sl.tenant_id=p.tenant_id AND sl.variant_id=v.id), 0) AS available
          FROM products p
          JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id
          JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id
         WHERE ${where.join(' AND ')}
         ORDER BY p.name LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, limit, offset]);
      return {
        categories,
        items: items.map((p) => ({
          id: p.id, variant_id: p.variant_id, name: p.name, kind: p.kind, category_id: p.category_id,
          price: num(p.price), unit_label: p.unit_label, image_url: mediaUrl(p.image_media_id, 'sm'),
          // a shop that does not track stock is always in stock; one that does tells the truth
          in_stock: !p.track_inventory || num(p.available) > 0,
          has_choices: t.modules.has('modifiers') && !!p.has_choices,
          available: p.track_inventory ? num(p.available) : null,
        })),
        limit, offset,
      };
    });
  });

  /** What this basket really costs, worked out on the server before anyone commits to it. */
  /** The questions a dish asks (a size, extras) — the customer picks, the server prices. */
  app.get('/:slug/products/:id/modifiers', async (req) => {
    const t = shop(req);
    if (!t.modules.has('modifiers')) return { groups: [] };
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return withTenant(t.id, async (c) => ({ groups: (await modifierRules(c, t.id, [id])).get(id) || [] }));
  });

  app.post('/:slug/price', { preHandler: shopperGuard(app, false) }, async (req) => {
    const t = shop(req);
    const b = z.object({
      type: z.enum(['delivery', 'pickup']),
      zone_id: z.string().uuid().nullish(),
      branch_id: z.string().uuid().nullish(),
      lines: z.array(z.object({ variant_id: z.string().uuid(), qty: z.coerce.number().positive().max(1e4), modifiers: z.array(z.string().uuid()).max(30).nullish(), pack_id: z.string().uuid().nullish() })).min(1).max(100),
    }).parse(req.body);
    const priced = await withTenant(t.id, async (c) => priceOrder(c, {
      tenantId: t.id, settings: t.settings, modules: t.modules, timezone: t.timezone,
      buyer: await buyerFor(c, t.id, (req as any).shopper?.id ?? null, t.modules), branchId: b.branch_id ?? null,
    }, b));
    return {
      lines: priced.cart.lines.map((l) => ({ variant_id: l.variant_id, name: l.name, qty: l.qty, unit_price: l.unit_price, total: l.total })),
      subtotal: priced.cart.subtotal, tax_total: priced.cart.tax_total, goods: priced.goods,
      promotions: priced.cart.promotions, promotions_total: priced.cart.promotions_total, price_list: priced.cart.price_list,
      delivery_fee: priced.delivery_fee, total: priced.total, zone: priced.zone ? { id: priced.zone.id, name: priced.zone.name } : null,
    };
  });

  /**
   * Who is looking, if anyone. A shop front is a public page, so asking "am I signed in?" must answer calmly
   * with "no" instead of with an error the whole app has to catch.
   */
  await app.register(async (peek) => {
    peek.addHook('preHandler', shopperGuard(app, false));
    peek.get('/:slug/session', async (req) => {
      const s = (req as any).shopper;
      return { customer: s ? { id: s.id, name: s.name, phone: s.phone } : null };
    });
  });

  /**
   * The link a chat basket was sent with. It came to this phone's WhatsApp, which is the same proof a code
   * sent there would be: opening it signs the customer in as that number and hands back the basket.
   */
  app.post('/:slug/chat/:token', async (req, reply) => {
    const t = shop(req);
    if (!t.modules.has('chat_ordering')) throw errors.notFound('Basket');
    const { token } = z.object({ token: z.string().trim().min(16).max(64) }).parse(req.params);
    if (!(await hit(`rl:chatlink:${req.ip}`, 30, 600))) throw errors.rateLimited();
    const out = await withTenant(t.id, (c) => claimCart(c, t.id, token));
    await issue(reply, { id: out.customer.id, tenantId: t.id, sv: out.customer.session_version });
    return { chat_id: out.cart.id, code: out.cart.code, customer: { id: out.customer.id, name: out.customer.name, phone: out.customer.phone }, lines: out.lines };
  });

  await app.register(shopReviewRoutes);
  await app.register(shopBookingPublicRoutes);
  await app.register(sportsShopPublicRoutes);
  await app.register(nurseryShopPublicRoutes);
  await app.register(eventsShopRoutes);
  await app.register(rentalShopRoutes);
  await app.register(laundryShopRoutes);
  await app.register(perfumeShopRoutes);
  await app.register(vetShopRoutes);
  await app.register(bookshopShopRoutes);
  await app.register(autopartsShopRoutes);
  await app.register(workshopShopRoutes);
  await app.register(shopperAuthRoutes);

  /* ---------------- signed in ---------------- */

  await app.register(async (mine) => {
    mine.addHook('preHandler', shopperGuard(app));
    await mine.register(shopLoyaltyRoutes);
    await mine.register(shopBookingRoutes);
    await mine.register(sportsShopRoutes);
    await mine.register(nurseryShopRoutes);
    await mine.register(shopPaymentRoutes);

    mine.get('/:slug/me', async (req) => {
      const t = shop(req), s = shopper(req);
      return withTenant(t.id, async (c) => {
        const cust = await row<any>(c, `SELECT id, code, name, phone, balance, credit_limit FROM customers WHERE tenant_id=$1 AND id=$2`, [t.id, s.id]);
        const addresses = await rows<any>(c, `SELECT a.id, a.label, a.street, a.building, a.floor, a.flat, a.landmark, a.phone, a.location, a.is_default, a.zone_id, z.name AS zone_name, z.fee
            FROM customer_addresses a LEFT JOIN delivery_zones z ON z.id=a.zone_id AND z.tenant_id=a.tenant_id
           WHERE a.tenant_id=$1 AND a.customer_id=$2 AND a.deleted_at IS NULL ORDER BY a.is_default DESC, a.created_at`, [t.id, s.id]);
        const open = await rows<any>(c, `SELECT id, code, status, type, total, promised_at FROM orders WHERE tenant_id=$1 AND customer_id=$2 AND status NOT IN ('completed','cancelled') ORDER BY created_at DESC`, [t.id, s.id]);
        return { customer: { id: cust.id, name: cust.name, phone: cust.phone, balance: num(cust.balance), credit_limit: num(cust.credit_limit) }, addresses, open_orders: open };
      });
    });

    const addressIn = z.object({
      label: optText(40), street: z.string().trim().min(3).max(200), building: optText(40), floor: optText(20), flat: optText(20),
      landmark: optText(200), phone: optText(30), zone_id: z.string().uuid().nullish(), is_default: z.boolean().optional(),
      location: z.object({ lat: z.number(), lng: z.number() }).nullish(),
    });

    mine.post('/:slug/addresses', async (req, reply) => {
      const t = shop(req), s = shopper(req);
      const b = addressIn.parse(req.body);
      const out = await withTenant(t.id, async (c) => {
        const n = await row<any>(c, `SELECT count(*)::int AS n FROM customer_addresses WHERE tenant_id=$1 AND customer_id=$2 AND deleted_at IS NULL`, [t.id, s.id]);
        if (n!.n >= 10) throw errors.state('Too many addresses saved', 'وصلت أقصى عدد عناوين — امسح واحد الأول');
        const first = n!.n === 0;
        if (b.is_default || first) await c.query(`UPDATE customer_addresses SET is_default=false WHERE tenant_id=$1 AND customer_id=$2`, [t.id, s.id]);
        return row<any>(c, `INSERT INTO customer_addresses(tenant_id, customer_id, zone_id, label, street, building, floor, flat, landmark, phone, location, is_default)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
          [t.id, s.id, b.zone_id ?? null, b.label, b.street, b.building, b.floor, b.flat, b.landmark, b.phone, b.location ? JSON.stringify(b.location) : null, !!b.is_default || first]);
      });
      reply.code(201); return out;
    });

    mine.put('/:slug/addresses/:id', async (req) => {
      const t = shop(req), s = shopper(req);
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      const b = addressIn.parse(req.body);
      return withTenant(t.id, async (c) => {
        if (b.is_default) await c.query(`UPDATE customer_addresses SET is_default=false WHERE tenant_id=$1 AND customer_id=$2`, [t.id, s.id]);
        const r = await row<any>(c, `UPDATE customer_addresses SET zone_id=$4, label=$5, street=$6, building=$7, floor=$8, flat=$9, landmark=$10, phone=$11, location=$12, is_default=$13
           WHERE tenant_id=$1 AND id=$2 AND customer_id=$3 AND deleted_at IS NULL RETURNING *`,
          [t.id, id, s.id, b.zone_id ?? null, b.label, b.street, b.building, b.floor, b.flat, b.landmark, b.phone, b.location ? JSON.stringify(b.location) : null, !!b.is_default]);
        if (!r) throw errors.notFound('Address');
        return r;
      });
    });

    mine.delete('/:slug/addresses/:id', async (req) => {
      const t = shop(req), s = shopper(req);
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      // kept, not erased: an order already on the road points at this address
      const done = await withTenant(t.id, async (c) => (await c.query(`UPDATE customer_addresses SET deleted_at=now(), is_default=false WHERE tenant_id=$1 AND id=$2 AND customer_id=$3 AND deleted_at IS NULL RETURNING id`, [t.id, id, s.id])).rows.length);
      if (!done) throw errors.notFound('Address');
      return { ok: true };
    });

    /* ---------------- ordering ---------------- */

    function shopperCtx(req: FastifyRequest): OrderCtx {
      const t = shop(req), s = shopper(req);
      return {
        tenantId: t.id,
        actor: { type: 'customer', id: s.id, label: s.name, ip: req.ip, ua: req.headers['user-agent'] as string, requestId: req.id as string },
        who: { type: 'customer', id: s.id, label: s.name },
        userId: null, userLabel: s.name, settings: t.settings, timezone: t.timezone, modules: t.modules, inv: invSettings(t.settings),
        // a customer holds no staff permission: no credit sales, no overrides, ever
        can: () => false,
      };
    }

    mine.post('/:slug/orders', async (req, reply) => {
      const t = shop(req), s = shopper(req);
      const b = z.object({
        type: z.enum(['delivery', 'pickup']),
        branch_id: z.string().uuid(),
        address_id: z.string().uuid().nullish(),
        note: optText(300),
        payment_method: z.enum(['cash', 'card']).default('cash'),
        lines: z.array(z.object({ variant_id: z.string().uuid(), qty: z.coerce.number().positive().max(1e4), note: optText(120), modifiers: z.array(z.string().uuid()).max(30).nullish(), pack_id: z.string().uuid().nullish() })).min(1).max(100),
        // the chat basket this came from, when it did: the order is then a chat order, tied back to its chat
        chat_id: z.string().uuid().nullish(),
      }).parse(req.body);
      if (!(await hit(`rl:order:${t.id}:${s.id}`, 6, 600))) throw errors.rateLimited('Too many orders in a row', );
      const { chat_id, ...input } = b;
      const out = await withTenant(t.id, async (c) => {
        const fromChat = !!chat_id && t.modules.has('chat_ordering') && (await lockCartForOrder(c, t.id, chat_id, s.id));
        const o = await placeOrder(c, shopperCtx(req), { ...input, customer_id: s.id, channel: fromChat ? 'chat' : 'online' });
        if (fromChat) await markOrdered(c, t.id, chat_id!, o.id);
        return o;
      });
      reply.code(201);
      return withTenant(t.id, (c) => orderView(c, t.id, out.id, { events: true }));
    });

    mine.get('/:slug/orders', async (req) => {
      const t = shop(req), s = shopper(req);
      const { limit, offset } = page(req.query);
      return withTenant(t.id, async (c) => {
        const items = await rows<any>(c, `SELECT id, code, status, type, total, lines_count, created_at, promised_at, completed_at FROM orders
           WHERE tenant_id=$1 AND customer_id=$2 ORDER BY created_at DESC LIMIT $3 OFFSET $4`, [t.id, s.id, limit, offset]);
        const total = await row<any>(c, `SELECT count(*)::int AS n FROM orders WHERE tenant_id=$1 AND customer_id=$2`, [t.id, s.id]);
        return { items, total: total!.n, limit, offset };
      });
    });

    mine.get('/:slug/orders/:id', async (req) => {
      const t = shop(req), s = shopper(req);
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      const v = await withTenant(t.id, (c) => orderView(c, t.id, id, { events: true }));
      if (v.order.customer_id !== s.id) throw errors.notFound('Order');
      // the customer's copy: no costs, no staff notes
      delete v.order.staff_note;
      // what they already said about it, so the page thanks them instead of offering a form that would be refused
      const mine = t.modules.has('reviews')
        ? await withTenant(t.id, (c) => row<any>(c, `SELECT rating, comment, status, reply FROM reviews WHERE tenant_id=$1 AND order_id=$2 AND customer_id=$3`, [t.id, id, s.id]))
        : null;
      return { ...v, review: mine };
    });

    mine.post('/:slug/orders/:id/arrived', async (req) => {
      const t = shop(req), s = shopper(req);
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      return withTenant(t.id, async (c) => {
        const o = await row<any>(c, `SELECT customer_id FROM orders WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
        if (!o || o.customer_id !== s.id) throw errors.notFound('Order');
        return markArrived(c, shopperCtx(req), id);
      });
    });

    mine.post('/:slug/orders/:id/cancel', async (req) => {
      const t = shop(req), s = shopper(req);
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      const b = z.object({ reason: optText(200) }).parse(req.body || {});
      return withTenant(t.id, async (c) => {
        const o = await row<any>(c, `SELECT customer_id, status FROM orders WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
        if (!o || o.customer_id !== s.id) throw errors.notFound('Order');
        // once the shop has started cooking or packing it, cancelling is a conversation, not a button
        if (!['placed', 'confirmed'].includes(o.status)) throw errors.state('Too late to cancel here', 'الطلب بدأ يتجهز — كلّم {place} عشان يتلغي');
        return cancelOrder(c, shopperCtx(req), id, b.reason || 'العميل ألغى الطلب');
      });
    });

    /** The same basket as last time, priced today. */
    mine.post('/:slug/orders/:id/reorder', async (req) => {
      const t = shop(req), s = shopper(req);
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      return withTenant(t.id, async (c) => {
        const o = await row<any>(c, `SELECT customer_id FROM orders WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
        if (!o || o.customer_id !== s.id) throw errors.notFound('Order');
        const lines = await rows<any>(c, `
          SELECT l.variant_id, l.qty, p.name, v.price, p.status AS product_status, v.status AS variant_status
            FROM order_lines l
            JOIN product_variants v ON v.id=l.variant_id AND v.tenant_id=l.tenant_id
            JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
           WHERE l.tenant_id=$1 AND l.order_id=$2 ORDER BY l.sort`, [t.id, id]);
        return {
          lines: lines.filter((l) => l.product_status === 'active' && l.variant_status === 'active')
            .map((l) => ({ variant_id: l.variant_id, qty: num(l.qty), name: l.name, price: num(l.price) })),
          dropped: lines.filter((l) => l.product_status !== 'active' || l.variant_status !== 'active').map((l) => l.name),
        };
      });
    });
  });
}
