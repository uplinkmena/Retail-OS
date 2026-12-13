import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, like, page } from '../../platform/http';
import { can, need, needModule, staff, tenant } from '../../platform/auth';
import { auditIn } from '../../platform/audit';
import { apiKey, apiKeyGuard, rateHeaders, RATE_PER_MINUTE } from './guard';
import { bodySha, idempotencyKey, priorAnswer, writeReceipt } from './idempotency';
import { productView, writeProduct, nextCounter, type ProductIn, type WriteCtx } from '../catalog/service';
import { productIn } from '../catalog/product-routes';
import { onCustomerCreated } from '../messaging/hooks';
import { moveOrder } from '../orders/orders';
import type { OrderStatus } from '../orders/service';
import { orderCtx } from '../orders/routes';
import { waPhone } from '../messaging/render';

/**
 * `/api/public/v1` — the contract somebody else's program is written against.
 *
 * Two rules decide what is in here.
 *
 * **It has to be able to stay still.** The store's own routes change whenever the front end does — a field
 * is added for a screen, a list learns a filter — and a third party cannot rewrite their integration every
 * time. So these are separate handlers with their own hand-written shapes, and the version is in the path.
 *
 * **It is narrow on purpose.** Reading is broad; writing is the few things a shop's own system genuinely
 * needs to do from outside. A sale cannot be created here: a sale needs an open shift, a register, a drawer
 * and the server's own arithmetic, and money recorded with no till behind it is the one thing this system
 * has refused since M4. Stock cannot be written off here either — the shop's four-eyes threshold lives on
 * the staff route, and an API that skipped it would let a key do what the shop's own cashier cannot.
 *
 * Everything below is gated by `need()` on permissions the key's scopes add up to, plus the same
 * `needModule()` the staff routes carry — a machine does not get a feature the shop has switched off.
 */

const list = z.object({ q: z.string().trim().max(120).nullish(), updated_since: z.string().datetime().nullish() });

/** The two numbers a list always answers with, so a client can page without guessing. */
const paged = <T>(items: T[], total: number, p: { limit: number; offset: number }) => ({ items, total, limit: p.limit, offset: p.offset });

const money = (v: any) => (v === null || v === undefined ? null : Number(v));

export async function publicApiRoutes(app: FastifyInstance) {
  app.addHook('preHandler', apiKeyGuard);
  app.addHook('onSend', async (req, reply, payload) => { await rateHeaders(req, reply); return payload; });

  /* ---------------- who am I ---------------- */

  /** The 'does my key work' route, and the only discovery on this door. */
  app.get('/whoami', async (req) => {
    const t = tenant(req); const k = apiKey(req);
    return {
      tenant: { id: t.id, code: t.code, name: t.name, currency: t.currency, timezone: t.timezone, country: t.country },
      key: { id: k.id, name: k.name, hint: k.hint, scopes: k.scopes, branch_id: k.branchId, expires_at: k.expiresAt },
      rate: { limit: RATE_PER_MINUTE, window_seconds: 60 },
    };
  });

  /* ---------------- products ---------------- */

  app.get('/products', { preHandler: [need('product.view'), needModule('catalog')] }, async (req) => {
    const t = tenant(req); const p = page(req.query); const f = list.extend({
      status: z.enum(['active', 'archived']).nullish(), kind: z.enum(['product', 'service']).nullish(), category_id: z.string().uuid().nullish(),
    }).parse(req.query || {});
    const cost = can(req, 'product.cost');
    return withTenant(t.id, async (c) => {
      const where: string[] = ['p.tenant_id = $1']; const args: any[] = [t.id];
      if (f.status) { args.push(f.status); where.push(`p.status = $${args.length}`); }
      if (f.kind) { args.push(f.kind); where.push(`p.kind = $${args.length}`); }
      if (f.category_id) { args.push(f.category_id); where.push(`p.category_id = $${args.length}`); }
      if (f.updated_since) { args.push(f.updated_since); where.push(`p.updated_at >= $${args.length}`); }
      if (f.q) { args.push(like(f.q)); where.push(`(p.name ILIKE $${args.length} OR p.sku ILIKE $${args.length})`); }
      const w = where.join(' AND ');
      const total = Number((await row<any>(c, `SELECT count(*)::int AS n FROM products p WHERE ${w}`, args))!.n);
      args.push(p.limit, p.offset);
      const items = await rows<any>(c, `
        SELECT p.id, p.sku, p.name, p.name_en, p.kind, p.status, p.category_id, p.brand_id, p.updated_at,
               v.id AS variant_id, v.price, ${cost ? 'v.avg_cost' : 'NULL::numeric AS avg_cost'}
          FROM products p
          LEFT JOIN LATERAL (SELECT id, price, avg_cost FROM product_variants WHERE product_id = p.id AND tenant_id = p.tenant_id ORDER BY created_at LIMIT 1) v ON true
         WHERE ${w} ORDER BY p.updated_at DESC, p.id LIMIT $${args.length - 1} OFFSET $${args.length}`, args);
      return paged(items.map((r) => ({ ...r, price: money(r.price), avg_cost: money(r.avg_cost) })), total, p);
    });
  });

  app.get('/products/:id', { preHandler: [need('product.view'), needModule('catalog')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const v = await withTenant(t.id, (c) => productView(c, t.id, id, can(req, 'product.cost')));
    if (!v) throw errors.notFound('Product');
    return v;
  });

  /**
   * Creating a product goes through the same service and the same schema the store's own screen uses, so
   * there is one definition of what a product is. Updating is not in v1: the staff route's update archives
   * every variant left out of the payload, and a third party's incomplete PUT would quietly delete
   * packaging a shop depends on.
   */
  app.post('/products', { preHandler: [need('product.manage'), needModule('catalog')] }, async (req, reply) => {
    const b = productIn.parse(req.body) as ProductIn;
    return write(req, reply, async (c) => {
      const t = tenant(req); const s = staff(req);
      const ctx: WriteCtx = { tenantId: t.id, userId: s.id, modules: t.modules, canPrice: can(req, 'product.price'), canCost: can(req, 'product.cost'), settings: t.settings, actor: actorOf(req) };
      const id = await writeProduct(c, ctx, b);
      return { status: 201, body: await productView(c, t.id, id, can(req, 'product.cost')) };
    });
  });

  /**
   * Updating a product is a MERGE, never a replace. The store's own update archives every variant and
   * deletes every packaging unit left out of the payload — right for a screen that always sends the whole
   * form, ruinous for a program that sends the two fields it knows about. So the current product is read,
   * only what the caller named is changed (variants and units matched by id), and the result goes through
   * the same writeProduct the screen uses. A variant the caller did not mention stays exactly as it was.
   */
  app.put('/products/:id', { preHandler: [need('product.manage'), needModule('catalog')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const patch = productPatch.parse(req.body);
    const t = tenant(req); const s = staff(req);
    return withTenant(t.id, async (c) => {
      const cur = await productView(c, t.id, id, true);
      if (!cur) throw errors.notFound('Product');
      const merged = mergeProduct(cur, patch);
      const ctx: WriteCtx = { tenantId: t.id, userId: s.id, modules: t.modules, canPrice: can(req, 'product.price'), canCost: can(req, 'product.cost'), settings: t.settings, actor: actorOf(req) };
      await writeProduct(c, ctx, merged, id);
      return productView(c, t.id, id, can(req, 'product.cost'));
    });
  });

  /* ---------------- stock ---------------- */

  app.get('/stock', { preHandler: [need('inventory.view'), needModule('inventory')] }, async (req) => {
    const t = tenant(req); const p = page(req.query);
    const f = z.object({ warehouse_id: z.string().uuid().nullish(), variant_id: z.string().uuid().nullish(), low_only: z.coerce.boolean().nullish() }).parse(req.query || {});
    const k = apiKey(req);
    return withTenant(t.id, async (c) => {
      const where: string[] = ['s.tenant_id = $1']; const args: any[] = [t.id];
      // a key bound to one branch sees that branch's warehouses and no others — bound at the query, not the UI
      if (k.branchId) { args.push(k.branchId); where.push(`w.branch_id = $${args.length}`); }
      if (f.warehouse_id) { args.push(f.warehouse_id); where.push(`s.warehouse_id = $${args.length}`); }
      if (f.variant_id) { args.push(f.variant_id); where.push(`s.variant_id = $${args.length}`); }
      if (f.low_only) where.push(`s.reorder_point IS NOT NULL AND s.on_hand <= s.reorder_point`);
      const w = where.join(' AND ');
      const from = `FROM stock_levels s JOIN warehouses w ON w.id = s.warehouse_id AND w.tenant_id = s.tenant_id`;
      const total = Number((await row<any>(c, `SELECT count(*)::int AS n ${from} WHERE ${w}`, args))!.n);
      args.push(p.limit, p.offset);
      const items = await rows<any>(c, `
        SELECT s.warehouse_id, w.name AS warehouse_name, w.branch_id, s.variant_id, v.product_id, pr.name AS product_name,
               s.on_hand, s.reserved, s.reorder_point, s.updated_at
          ${from}
          JOIN product_variants v ON v.id = s.variant_id AND v.tenant_id = s.tenant_id
          JOIN products pr ON pr.id = v.product_id AND pr.tenant_id = v.tenant_id
         WHERE ${w} ORDER BY s.updated_at DESC, s.variant_id LIMIT $${args.length - 1} OFFSET $${args.length}`, args);
      return paged(items.map((r) => ({ ...r, on_hand: Number(r.on_hand), reserved: Number(r.reserved), available: Number(r.on_hand) - Number(r.reserved) })), total, p);
    });
  });

  /* ---------------- customers ---------------- */

  const customerIn = z.object({
    name: z.string().trim().min(1).max(120),
    phone: z.string().trim().max(24).nullish(),
    email: z.string().trim().email().max(160).nullish(),
    address: z.string().trim().max(300).nullish(),
    note: z.string().trim().max(500).nullish(),
    tags: z.array(z.string().trim().max(40)).max(20).default([]),
  });

  app.get('/customers', { preHandler: [need('customer.view'), needModule('crm')] }, async (req) => {
    const t = tenant(req); const p = page(req.query);
    const f = list.extend({ phone: z.string().trim().max(24).nullish(), status: z.enum(['active', 'blocked']).nullish() }).parse(req.query || {});
    return withTenant(t.id, async (c) => {
      const where: string[] = ['tenant_id = $1']; const args: any[] = [t.id];
      if (f.status) { args.push(f.status); where.push(`status = $${args.length}`); }
      if (f.phone) { args.push(waPhone(f.phone, t.country) || f.phone); where.push(`phone = $${args.length}`); }
      if (f.updated_since) { args.push(f.updated_since); where.push(`updated_at >= $${args.length}`); }
      if (f.q) { args.push(like(f.q)); where.push(`(name ILIKE $${args.length} OR phone ILIKE $${args.length} OR code ILIKE $${args.length})`); }
      const w = where.join(' AND ');
      const total = Number((await row<any>(c, `SELECT count(*)::int AS n FROM customers WHERE ${w}`, args))!.n);
      args.push(p.limit, p.offset);
      // no balance and no credit limit, at any scope: a key handed to a third party must not read the book
      const items = await rows<any>(c, `SELECT id, code, name, phone, email, address, tags, status, kind, created_at, updated_at
        FROM customers WHERE ${w} ORDER BY updated_at DESC, id LIMIT $${args.length - 1} OFFSET $${args.length}`, args);
      return paged(items, total, p);
    });
  });

  app.get('/customers/:id', { preHandler: [need('customer.view'), needModule('crm')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const out = await withTenant(t.id, (c) => row<any>(c, `SELECT id, code, name, phone, email, address, note, tags, status, kind, created_at, updated_at FROM customers WHERE id=$1 AND tenant_id=$2`, [id, t.id]));
    if (!out) throw errors.notFound('Customer');
    return out;
  });

  app.post('/customers', { preHandler: [need('customer.manage'), needModule('crm')] }, async (req, reply) => {
    const raw = customerIn.parse(req.body);
    const t = tenant(req);
    // one spelling for one number, so the till, the shop and whatsapp all find the same person
    const b = { ...raw, phone: raw.phone ? waPhone(raw.phone, t.country) || raw.phone : null };
    return write(req, reply, async (c) => {
      if (b.phone && (await row(c, `SELECT 1 FROM customers WHERE tenant_id=$1 AND phone=$2`, [t.id, b.phone]))) {
        throw errors.conflict('This phone already belongs to a customer', 'الرقم ده مسجّل لعميل تاني');
      }
      const code = `CUS-${String(await nextCounter(c, t.id, 'customer')).padStart(6, '0')}`;
      const r = await row<any>(c, `INSERT INTO customers(tenant_id, code, name, phone, email, address, note, tags, status, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'active',$9) RETURNING id, code, name, phone, email, address, note, tags, status, kind, created_at, updated_at`,
        [t.id, code, b.name, b.phone, b.email ?? null, b.address ?? null, b.note ?? null, b.tags, staff(req).id]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'customer.created', target: { type: 'customer', id: r!.id, label: b.name } });
      // the same hook the store's own screen runs, so a welcome message is not something the API skips
      await onCustomerCreated(c, t.id, { id: r!.id, name: r!.name, phone: r!.phone });
      return { status: 201, body: r };
    });
  });

  app.put('/customers/:id', { preHandler: [need('customer.manage'), needModule('crm')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = customerIn.partial().parse(req.body);
    const phone = b.phone === undefined ? undefined : b.phone ? waPhone(b.phone, t.country) || b.phone : null;
    return withTenant(t.id, async (c) => {
      const before = await row<any>(c, `SELECT * FROM customers WHERE id=$1 AND tenant_id=$2 FOR UPDATE`, [id, t.id]);
      if (!before) throw errors.notFound('Customer');
      if (phone && phone !== before.phone && (await row(c, `SELECT 1 FROM customers WHERE tenant_id=$1 AND phone=$2`, [t.id, phone]))) {
        throw errors.conflict('This phone already belongs to a customer', 'الرقم ده مسجّل لعميل تاني');
      }
      const r = await row<any>(c, `UPDATE customers SET
          name = coalesce($3, name), phone = coalesce($4, phone), email = coalesce($5, email),
          address = coalesce($6, address), note = coalesce($7, note), tags = coalesce($8, tags), updated_at = now()
        WHERE id=$1 AND tenant_id=$2 RETURNING id, code, name, phone, email, address, note, tags, status, kind, created_at, updated_at`,
        [id, t.id, b.name ?? null, phone ?? null, b.email ?? null, b.address ?? null, b.note ?? null, b.tags ?? null]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'customer.updated', target: { type: 'customer', id, label: r!.name } });
      return r;
    });
  });

  /* ---------------- orders ---------------- */

  app.get('/orders', { preHandler: [need('order.view'), needModule('online_store')] }, async (req) => {
    const t = tenant(req); const p = page(req.query);
    const f = z.object({ status: z.string().trim().max(30).nullish(), type: z.string().trim().max(20).nullish(), branch_id: z.string().uuid().nullish(), customer_id: z.string().uuid().nullish(), updated_since: z.string().datetime().nullish() }).parse(req.query || {});
    const k = apiKey(req);
    return withTenant(t.id, async (c) => {
      const where: string[] = ['o.tenant_id = $1']; const args: any[] = [t.id];
      if (k.branchId) { args.push(k.branchId); where.push(`o.branch_id = $${args.length}`); }
      if (f.status) { args.push(f.status); where.push(`o.status = $${args.length}`); }
      if (f.type) { args.push(f.type); where.push(`o.type = $${args.length}`); }
      if (f.branch_id) { args.push(f.branch_id); where.push(`o.branch_id = $${args.length}`); }
      if (f.customer_id) { args.push(f.customer_id); where.push(`o.customer_id = $${args.length}`); }
      if (f.updated_since) { args.push(f.updated_since); where.push(`o.updated_at >= $${args.length}`); }
      const w = where.join(' AND ');
      const total = Number((await row<any>(c, `SELECT count(*)::int AS n FROM orders o WHERE ${w}`, args))!.n);
      args.push(p.limit, p.offset);
      const items = await rows<any>(c, `SELECT o.id, o.code, o.status, o.type, o.branch_id, o.customer_id, o.customer_name, o.customer_phone,
          o.total, o.paid, o.created_at, o.updated_at, o.routed_reason
        FROM orders o WHERE ${w} ORDER BY o.updated_at DESC, o.id LIMIT $${args.length - 1} OFFSET $${args.length}`, args);
      return paged(items.map((r) => ({ ...r, total: money(r.total), paid: money(r.paid) })), total, p);
    });
  });

  app.get('/orders/:id', { preHandler: [need('order.view'), needModule('online_store')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const o = await row<any>(c, `SELECT * FROM orders WHERE id=$1 AND tenant_id=$2`, [id, t.id]);
      if (!o) throw errors.notFound('Order');
      const lines = await rows<any>(c, `SELECT id, variant_id, name, qty, unit_price, total FROM order_lines WHERE order_id=$1 AND tenant_id=$2 ORDER BY sort`, [id, t.id]);
      const events = await rows<any>(c, `SELECT at, status, note, actor_label FROM order_events WHERE order_id=$1 AND tenant_id=$2 ORDER BY at`, [id, t.id]);
      return {
        id: o.id, code: o.code, status: o.status, type: o.type, branch_id: o.branch_id,
        customer_id: o.customer_id, customer_name: o.customer_name, customer_phone: o.customer_phone,
        total: money(o.total), paid: money(o.paid), created_at: o.created_at, updated_at: o.updated_at,
        lines: lines.map((l) => ({ ...l, qty: Number(l.qty), unit_price: money(l.unit_price), total: money(l.total) })),
        events,
      };
    });
  });

  /**
   * Moving an order along. `moveOrder()`'s own state machine decides, so an illegal step is refused rather
   * than written — and the two steps it reserves for their own routes (completing and cancelling) are not
   * reachable here, because each of them settles money.
   */
  app.post('/orders/:id/status', { preHandler: [need('order.manage'), needModule('online_store')] }, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({ to: z.string().trim().max(30), note: z.string().trim().max(300).nullish() }).parse(req.body);
    if (b.to === 'completed' || b.to === 'cancelled') {
      throw errors.state('Completing or cancelling an order settles money, so it is done at the till',
        'إنهاء الطلب أو إلغاؤه بيحرّك فلوس، فبيتعمل من النظام نفسه مش من الـ API');
    }
    return write(req, reply, async (c) => {
      const o = await moveOrder(c, orderCtx(req), id, b.to as OrderStatus, { note: b.note ?? null });
      return { status: 200, body: { id: o.id, code: o.code, status: o.status } };
    });
  });

  /* ---------------- invoices ---------------- */

  app.get('/sales', { preHandler: [need('report.view'), needModule('pos')] }, async (req) => {
    const t = tenant(req); const p = page(req.query);
    const f = z.object({ from: z.string().trim().max(30).nullish(), to: z.string().trim().max(30).nullish(), branch_id: z.string().uuid().nullish(), status: z.string().trim().max(20).nullish() }).parse(req.query || {});
    const k = apiKey(req); const cost = can(req, 'product.cost');
    return withTenant(t.id, async (c) => {
      const where: string[] = ['s.tenant_id = $1']; const args: any[] = [t.id];
      if (k.branchId) { args.push(k.branchId); where.push(`s.branch_id = $${args.length}`); }
      if (f.branch_id) { args.push(f.branch_id); where.push(`s.branch_id = $${args.length}`); }
      if (f.status) { args.push(f.status); where.push(`s.status = $${args.length}`); }
      if (f.from) { args.push(f.from); where.push(`s.completed_at >= $${args.length}::timestamptz`); }
      if (f.to) { args.push(f.to); where.push(`s.completed_at < ($${args.length}::timestamptz + interval '1 day')`); }
      const w = where.join(' AND ');
      const total = Number((await row<any>(c, `SELECT count(*)::int AS n FROM sales s WHERE ${w}`, args))!.n);
      args.push(p.limit, p.offset);
      const items = await rows<any>(c, `SELECT s.id, s.code AS number, s.status, s.branch_id, s.register_id, s.customer_id,
          s.total, s.tax_total, s.discount_total, ${cost ? 's.cost_total' : 'NULL::numeric AS cost_total'}, s.completed_at
        FROM sales s WHERE ${w} ORDER BY s.completed_at DESC NULLS LAST, s.id LIMIT $${args.length - 1} OFFSET $${args.length}`, args);
      return paged(items.map((r) => ({ ...r, total: money(r.total), tax_total: money(r.tax_total), discount_total: money(r.discount_total), cost_total: money(r.cost_total) })), total, p);
    });
  });

  app.get('/sales/:id', { preHandler: [need('report.view'), needModule('pos')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const cost = can(req, 'product.cost');
    return withTenant(t.id, async (c) => {
      const s = await row<any>(c, `SELECT * FROM sales WHERE id=$1 AND tenant_id=$2`, [id, t.id]);
      if (!s) throw errors.notFound('Sale');
      const lines = await rows<any>(c, `SELECT id, variant_id, name, qty, unit_price, discount_amount AS discount, total${cost ? ', unit_cost' : ''} FROM sale_lines WHERE sale_id=$1 AND tenant_id=$2 ORDER BY sort`, [id, t.id]);
      const payments = await rows<any>(c, `SELECT method, amount, at FROM sale_payments WHERE sale_id=$1 AND tenant_id=$2 ORDER BY at`, [id, t.id]);
      return {
        id: s.id, number: s.code, status: s.status, branch_id: s.branch_id, register_id: s.register_id,
        customer_id: s.customer_id, total: money(s.total), tax_total: money(s.tax_total), discount_total: money(s.discount_total),
        cost_total: cost ? money(s.cost_total) : null, completed_at: s.completed_at,
        lines: lines.map((l) => ({ ...l, qty: Number(l.qty), unit_price: money(l.unit_price), discount: money(l.discount), total: money(l.total), unit_cost: cost ? money(l.unit_cost) : undefined })),
        payments: payments.map((pm) => ({ ...pm, amount: money(pm.amount) })),
      };
    });
  });
}

/**
 * Every write goes through here: the receipt is read before the work and written in the same transaction,
 * so a retry gets the first answer and the work happens once. A write with no `Idempotency-Key` is refused
 * — a program that cannot promise to retry safely should not be making one.
 */
async function write(req: FastifyRequest, reply: any, fn: (c: any) => Promise<{ status: number; body: any }>): Promise<any> {
  const t = tenant(req); const k = apiKey(req);
  const key = idempotencyKey(req);
  if (!key) throw errors.validation('This call needs an Idempotency-Key header', 'الطلب ده محتاج ترويسة Idempotency-Key');
  const sha = bodySha(req.body);
  const path = req.url.split('?')[0];

  return withTenant(t.id, async (c) => {
    const prior = await priorAnswer(c, { tenantId: t.id, keyId: k.id, key, bodySha: sha });
    if (prior) { reply.code(prior.status); reply.header('Idempotent-Replay', 'true'); return prior.response; }
    const out = await fn(c);
    await writeReceipt(c, { tenantId: t.id, keyId: k.id, key, method: req.method, path, bodySha: sha, status: out.status, response: out.body });
    reply.code(out.status);
    return out.body;
  });
}


/** What a program may change on a product. Everything optional; a variant or a unit is addressed by id. */
const productPatch = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  name_en: z.string().trim().max(160).nullish(),
  description: z.string().trim().max(2000).nullish(),
  sku: z.string().trim().max(40).nullish(),
  category_id: z.string().uuid().nullish(),
  brand_id: z.string().uuid().nullish(),
  status: z.enum(['active', 'draft', 'archived']).optional(),
  attributes: z.record(z.string(), z.any()).optional(),
  variants: z.array(z.object({
    id: z.string().uuid().optional(),
    name: z.string().trim().max(160).nullish(),
    sku: z.string().trim().max(40).nullish(),
    price: z.coerce.number().min(0).optional(),
    cost: z.coerce.number().min(0).optional(),
    wholesale_price: z.coerce.number().min(0).nullish(),
    barcodes: z.array(z.string().trim().min(3).max(40)).max(10).optional(),
    options: z.record(z.string(), z.string()).optional(),
  })).max(50).optional(),
  units: z.array(z.object({
    unit_id: z.string().uuid(),
    factor: z.coerce.number().positive().optional(),
    price: z.coerce.number().min(0).nullish(),
    for_sale: z.boolean().optional(),
    for_purchase: z.boolean().optional(),
    barcode: z.string().trim().max(40).nullish(),
  })).max(20).optional(),
});
type ProductPatch = z.infer<typeof productPatch>;

/** The current product with only the named fields changed. Unmentioned variants and units survive untouched. */
function mergeProduct(cur: any, patch: ProductPatch): ProductIn {
  const variants = (cur.variants || []).map((v: any) => ({
    id: v.id, name: v.name, options: v.options || {}, sku: v.sku, price: Number(v.price), cost: v.cost === null || v.cost === undefined ? undefined : Number(v.cost),
    wholesale_price: v.wholesale_price === null || v.wholesale_price === undefined ? null : Number(v.wholesale_price), barcodes: v.barcodes || [], is_default: !!v.is_default,
  }));
  for (const pv of patch.variants || []) {
    const hit = pv.id ? variants.find((v: any) => v.id === pv.id) : null;
    if (pv.id && !hit) throw errors.notFound('Variant');
    if (hit) Object.assign(hit, Object.fromEntries(Object.entries(pv).filter(([k, val]) => k !== 'id' && val !== undefined)));
    else variants.push({ name: pv.name ?? null, options: pv.options || {}, sku: pv.sku ?? null, price: pv.price ?? 0, cost: pv.cost, wholesale_price: pv.wholesale_price ?? null, barcodes: pv.barcodes || [], is_default: false });
  }
  const units = (cur.units || []).map((u: any) => ({ unit_id: u.unit_id, factor: Number(u.factor), price: u.price === null || u.price === undefined ? null : Number(u.price), for_sale: !!u.for_sale, for_purchase: !!u.for_purchase, barcode: u.barcode ?? null }));
  for (const pu of patch.units || []) {
    const hit = units.find((u: any) => u.unit_id === pu.unit_id);
    if (hit) Object.assign(hit, Object.fromEntries(Object.entries(pu).filter(([k, val]) => k !== 'unit_id' && val !== undefined)));
    else units.push({ unit_id: pu.unit_id, factor: pu.factor ?? 1, price: pu.price ?? null, for_sale: pu.for_sale ?? true, for_purchase: pu.for_purchase ?? true, barcode: pu.barcode ?? null });
  }
  const top: Record<string, any> = {};
  for (const k of ['name', 'name_en', 'description', 'sku', 'category_id', 'brand_id', 'status', 'attributes'] as const) if ((patch as any)[k] !== undefined) top[k] = (patch as any)[k];
  return {
    kind: cur.kind, name: cur.name, name_en: cur.name_en, description: cur.description, sku: cur.sku, category_id: cur.category_id, brand_id: cur.brand_id,
    base_unit_id: cur.base_unit_id, tax_rate_id: cur.tax_rate_id, track_inventory: !!cur.track_inventory, sold_by_weight: !!cur.sold_by_weight, scale_plu: cur.scale_plu,
    track_expiry: !!cur.track_expiry, serial_kind: cur.serial_kind || 'none', warranty_months: cur.warranty_months, duration_minutes: cur.duration_minutes, status: cur.status,
    attributes: cur.attributes || {}, variant_options: cur.variant_options || [],
    ...top, variants, units,
  } as ProductIn;
}

/** The merge, reachable by a test without an HTTP request. Production never calls this name. */
export const mergeProductForTests = mergeProduct;
