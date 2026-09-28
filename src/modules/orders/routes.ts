import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, like, optText, page } from '../../platform/http';
import { auditIn } from '../../platform/audit';
import { can, need, needAny, needModule, staff, tenant } from '../../platform/auth';
import { invSettings, num } from '../inventory/service';
import { OPEN_STATUSES, ORDER_STATUSES, orderSettings, orderView, priceOrder, zonesFor } from './service';
import { OrderCtx, assignDriver, cancelOrder, completeOrder, loadOrder, moveOrder, placeOrder } from './orders';
import { buyerFor } from '../pricing/lists';
import { takeOrderDeposit } from '../sweets/service';

/**
 * The shop's side of the orders: the board the counter works from, the phone order somebody dictates, the
 * driver they go out with, and the handover that turns each one into an invoice.
 */

const paymentIn = z.object({ method: z.enum(['cash', 'card', 'wallet', 'transfer', 'credit']), amount: z.coerce.number().positive().max(1e9), reference: optText(60) });

export function orderCtx(req: FastifyRequest): OrderCtx {
  const t = tenant(req), s = staff(req);
  return {
    tenantId: t.id, actor: actorOf(req), who: { type: 'user', id: s.id, label: s.name },
    userId: s.id, userLabel: s.name, settings: t.settings, timezone: t.timezone, modules: t.modules, inv: invSettings(t.settings),
    can: (perm: string) => s.permissions.has(perm),
  };
}

export async function orderRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('online_store'));

  /* ---------------- the board ---------------- */

  app.get('/orders/meta', { preHandler: need('order.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({
      // each branch also says which shelf its orders come out of, the same rule the engine follows
      branches: await rows<any>(c, `
        SELECT b.id, b.name,
               (SELECT w.id FROM warehouses w WHERE w.tenant_id=b.tenant_id AND w.status='active' AND (w.branch_id=b.id OR w.branch_id IS NULL)
                 ORDER BY coalesce(w.branch_id = b.id, false) DESC, w.is_default DESC, w.created_at LIMIT 1) AS warehouse_id,
               (SELECT w.name FROM warehouses w WHERE w.tenant_id=b.tenant_id AND w.status='active' AND (w.branch_id=b.id OR w.branch_id IS NULL)
                 ORDER BY coalesce(w.branch_id = b.id, false) DESC, w.is_default DESC, w.created_at LIMIT 1) AS warehouse_name
          FROM branches b WHERE b.tenant_id=$1 AND b.status='active' ORDER BY b.is_main DESC, b.name`, [t.id]),
      zones: await zonesFor(c, t.id),
      drivers: await rows<any>(c, `
        SELECT u.id, u.name, coalesce((SELECT sum(amount) FROM driver_cash d WHERE d.tenant_id=u.tenant_id AND d.driver_id=u.id), 0) AS cash,
               (SELECT count(*)::int FROM orders o WHERE o.tenant_id=u.tenant_id AND o.driver_id=u.id AND o.status='out_for_delivery') AS on_road
          FROM users u
         WHERE u.tenant_id=$1 AND u.status='active' AND u.deleted_at IS NULL
           AND EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id AND r.tenant_id=ur.tenant_id
                        WHERE ur.user_id=u.id AND ur.tenant_id=u.tenant_id AND 'delivery.perform' = ANY(r.permissions))
         ORDER BY u.name`, [t.id]),
      settings: orderSettings(t.settings),
    }));
  });

  app.get('/orders', { preHandler: need('order.view') }, async (req) => {
    const t = tenant(req), s = staff(req);
    const qs = z.object({
      status: z.enum(['open', ...ORDER_STATUSES]).optional(),
      type: z.enum(['delivery', 'pickup']).optional(),
      branch_id: z.string().uuid().optional(),
      driver_id: z.string().uuid().optional(),
      q: optText(60),
    }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    const where = ['o.tenant_id=$1'];
    const p: any[] = [t.id];
    if (!s.allBranches) { p.push(s.branchIds); where.push(`o.branch_id = ANY($${p.length}::uuid[])`); }
    if (qs.status === 'open') where.push(`o.status NOT IN ('completed','cancelled')`);
    else if (qs.status) { p.push(qs.status); where.push(`o.status=$${p.length}`); }
    if (qs.type) { p.push(qs.type); where.push(`o.type=$${p.length}`); }
    if (qs.branch_id) { p.push(qs.branch_id); where.push(`o.branch_id=$${p.length}`); }
    if (qs.driver_id) { p.push(qs.driver_id); where.push(`o.driver_id=$${p.length}`); }
    if (qs.q) { p.push(like(qs.q)); where.push(`(o.code ILIKE $${p.length} OR o.customer_label ILIKE $${p.length} OR o.phone ILIKE $${p.length})`); }

    return withTenant(t.id, async (c) => {
      const items = await rows<any>(c, `
        SELECT o.id, o.code, o.status, o.type, o.channel, o.customer_label, o.phone, o.lines_count, o.total, o.delivery_fee,
               o.created_at, o.promised_at, o.arrived_at, o.pickup_code, o.driver_id, d.name AS driver_name, b.name AS branch_name, z.name AS zone_name
          FROM orders o
          LEFT JOIN users d ON d.id=o.driver_id AND d.tenant_id=o.tenant_id
          LEFT JOIN branches b ON b.id=o.branch_id AND b.tenant_id=o.tenant_id
          LEFT JOIN delivery_zones z ON z.id=o.zone_id AND z.tenant_id=o.tenant_id
         WHERE ${where.join(' AND ')}
         ORDER BY (o.status NOT IN ('completed','cancelled')) DESC, o.created_at DESC
         LIMIT $${p.length + 1} OFFSET $${p.length + 2}`, [...p, limit, offset]);
      const total = await row<any>(c, `SELECT count(*)::int AS n FROM orders o WHERE ${where.join(' AND ')}`, p);
      const counts = await rows<any>(c, `SELECT o.status, count(*)::int AS n FROM orders o WHERE ${where.join(' AND ')} AND o.status NOT IN ('completed','cancelled') GROUP BY o.status`, p);
      return { items, total: total!.n, counts: Object.fromEntries(counts.map((x) => [x.status, x.n])), open_statuses: OPEN_STATUSES, limit, offset };
    });
  });

  app.get('/orders/:id', { preHandler: need('order.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, (c) => orderView(c, t.id, id, { events: true }));
  });

  /* ---------------- taking one over the phone ---------------- */

  app.post('/orders', { preHandler: need('order.manage') }, async (req, reply) => {
    const t = tenant(req);
    const b = z.object({
      type: z.enum(['delivery', 'pickup']),
      branch_id: z.string().uuid(),
      customer_id: z.string().uuid().nullish(),
      customer_label: optText(120),
      phone: optText(30),
      address_id: z.string().uuid().nullish(),
      note: optText(300),
      payment_method: z.enum(['cash', 'card', 'wallet', 'transfer', 'credit']).default('cash'),
      lines: z.array(z.object({ variant_id: z.string().uuid(), qty: z.coerce.number().positive().max(1e4), note: optText(120), modifiers: z.array(z.string().uuid()).max(30).nullish(), pack_id: z.string().uuid().nullish() })).min(1).max(200),
      // a special order: due days ahead, with what exactly was asked for and a deposit taken now
      kind: z.enum(['standard', 'custom']).default('standard'),
      due_at: z.string().datetime({ offset: true }).nullish(),
      details: z.object({ writing: optText(120), servings: z.coerce.number().int().min(1).max(1000).nullish(), flavor: optText(80), colors: optText(80), notes: optText(500), photos: z.array(z.string().uuid()).max(4).default([]) }).nullish(),
      deposit: z.object({ amount: z.coerce.number().positive().max(1e7), shift_id: z.string().uuid().nullish() }).nullish(),
    }).parse(req.body);
    if (b.payment_method === 'credit' && !can(req, 'customer.credit')) throw errors.forbidden('Credit orders are not allowed for this user', 'customer.credit');
    if (b.kind === 'custom' && !t.modules.has('custom_orders')) throw errors.moduleOff('custom_orders');
    const { deposit, ...input } = b;
    const out = await withTenant(t.id, async (c) => {
      const o = await placeOrder(c, orderCtx(req), { ...input, channel: 'phone' });
      if (deposit && b.kind === 'custom') {
        const s = staff(req);
        await takeOrderDeposit(c, { tenantId: t.id, actor: actorOf(req), userId: s.id, userLabel: s.name, inv: invSettings(t.settings), modules: t.modules, timezone: t.timezone }, o.id, deposit);
      }
      return o;
    });
    reply.code(201);
    return withTenant(t.id, (c) => orderView(c, t.id, out.id, { events: true }));
  });

  /** What a basket costs before the order exists — the phone-order screen shows it while typing. */
  app.post('/orders/price', { preHandler: need('order.view') }, async (req) => {
    const t = tenant(req);
    const b = z.object({
      type: z.enum(['delivery', 'pickup']),
      zone_id: z.string().uuid().nullish(),
      branch_id: z.string().uuid().nullish(),
      customer_id: z.string().uuid().nullish(),
      lines: z.array(z.object({ variant_id: z.string().uuid(), qty: z.coerce.number().positive().max(1e4), modifiers: z.array(z.string().uuid()).max(30).nullish(), pack_id: z.string().uuid().nullish() })).min(1).max(200),
    }).parse(req.body);
    const p = await withTenant(t.id, async (c) => priceOrder(c, {
      tenantId: t.id, settings: t.settings, modules: t.modules, timezone: t.timezone,
      buyer: await buyerFor(c, t.id, b.customer_id, t.modules), branchId: b.branch_id ?? null,
    }, b));
    return {
      goods: p.goods, delivery_fee: p.delivery_fee, total: p.total, tax_total: p.cart.tax_total,
      promotions: p.cart.promotions, promotions_total: p.cart.promotions_total, price_list: p.cart.price_list,
      lines: p.cart.lines.map((l) => ({ variant_id: l.variant_id, name: l.name, qty: l.qty, unit_price: l.unit_price, list_price: l.list_price, discount_amount: l.discount_amount, total: l.total })),
    };
  });

  /* ---------------- moving it ---------------- */

  app.post('/orders/:id/status', { preHandler: need('order.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ status: z.enum(['confirmed', 'preparing', 'ready', 'out_for_delivery']), note: optText(200) }).parse(req.body);
    return withTenant(t.id, (c) => moveOrder(c, orderCtx(req), id, b.status, { note: b.note }));
  });

  app.post('/orders/:id/assign', { preHandler: [need('delivery.assign'), needModule('delivery')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ driver_id: z.string().uuid().nullable() }).parse(req.body);
    return withTenant(t.id, (c) => assignDriver(c, orderCtx(req), id, b.driver_id));
  });

  app.put('/orders/:id/note', { preHandler: need('order.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ staff_note: optText(500) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const r = await row<any>(c, `UPDATE orders SET staff_note=$3 WHERE tenant_id=$1 AND id=$2 RETURNING id, staff_note`, [t.id, id, b.staff_note]);
      if (!r) throw errors.notFound('Order');
      return r;
    });
  });

  /** The handover at the counter: the money goes into this cashier's own drawer. */
  app.post('/orders/:id/complete', { preHandler: need('order.manage') }, async (req) => {
    const t = tenant(req), s = staff(req); const { id } = idParam.parse(req.params);
    const b = z.object({
      payments: z.array(paymentIn).min(1).max(5),
      register_id: z.string().uuid().nullish(),
      pickup_code: optText(10),
      note: optText(200),
    }).parse(req.body);
    if (b.payments.some((p) => p.method === 'credit') && !can(req, 'customer.credit')) throw errors.forbidden('Credit is not allowed for this user', 'customer.credit');
    return withTenant(t.id, async (c) => {
      let register = null; let shiftId: string | null = null;
      if (b.register_id) {
        const reg = await row<any>(c, `SELECT id, branch_id, name, status FROM registers WHERE tenant_id=$1 AND id=$2`, [t.id, b.register_id]);
        if (!reg || reg.status !== 'active') throw errors.notFound('Register');
        register = { id: reg.id, branch_id: reg.branch_id, name: reg.name };
        const sh = await row<any>(c, `SELECT id FROM shifts WHERE tenant_id=$1 AND register_id=$2 AND user_id=$3 AND status='open'`, [t.id, reg.id, s.id]);
        shiftId = sh?.id ?? null;
      }
      const out = await completeOrder(c, orderCtx(req), id, { payments: b.payments, register, shiftId, pickup_code: b.pickup_code, note: b.note });
      return { order: out.order, sale: { id: out.sale.id, code: out.sale.code, total: num(out.sale.total), change_given: num(out.sale.change_given) } };
    });
  });

  app.post('/orders/:id/cancel', { preHandler: need('order.cancel') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ reason: z.string().trim().min(3).max(200) }).parse(req.body);
    return withTenant(t.id, (c) => cancelOrder(c, orderCtx(req), id, b.reason));
  });

  /* ---------------- a customer's addresses, from the shop's side (a phone order needs one) ---------------- */

  app.get('/customers/:id/addresses', { preHandler: need('customer.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => ({
      items: await rows<any>(c, `SELECT a.id, a.label, a.street, a.building, a.floor, a.flat, a.landmark, a.phone, a.is_default, a.zone_id, z.name AS zone_name, z.fee
          FROM customer_addresses a LEFT JOIN delivery_zones z ON z.id=a.zone_id AND z.tenant_id=a.tenant_id
         WHERE a.tenant_id=$1 AND a.customer_id=$2 AND a.deleted_at IS NULL ORDER BY a.is_default DESC, a.created_at`, [t.id, id]),
    }));
  });

  app.post('/customers/:id/addresses', { preHandler: [need('customer.manage'), needModule('delivery')] }, async (req, reply) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({
      label: optText(40), street: z.string().trim().min(3).max(200), building: optText(40), floor: optText(20), flat: optText(20),
      landmark: optText(200), phone: optText(30), zone_id: z.string().uuid().nullish(), is_default: z.boolean().optional(),
    }).parse(req.body);
    const out = await withTenant(t.id, async (c) => {
      const cust = await row<any>(c, `SELECT id FROM customers WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!cust) throw errors.notFound('Customer');
      const n = await row<any>(c, `SELECT count(*)::int AS n FROM customer_addresses WHERE tenant_id=$1 AND customer_id=$2 AND deleted_at IS NULL`, [t.id, id]);
      const first = n!.n === 0;
      if (b.is_default || first) await c.query(`UPDATE customer_addresses SET is_default=false WHERE tenant_id=$1 AND customer_id=$2`, [t.id, id]);
      return row<any>(c, `INSERT INTO customer_addresses(tenant_id, customer_id, zone_id, label, street, building, floor, flat, landmark, phone, is_default)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
        [t.id, id, b.zone_id ?? null, b.label, b.street, b.building, b.floor, b.flat, b.landmark, b.phone, !!b.is_default || first]);
    });
    reply.code(201); return out;
  });

  /* ---------------- where the shop delivers ---------------- */

  const zoneIn = z.object({
    name: z.string().trim().min(2).max(60),
    branch_id: z.string().uuid().nullish(),
    fee: z.coerce.number().min(0).max(1e6),
    min_order: z.coerce.number().min(0).max(1e7).default(0),
    free_over: z.coerce.number().min(0).max(1e7).nullish(),
    eta_minutes: z.coerce.number().int().min(5).max(1440).nullish(),
    sort: z.coerce.number().int().min(0).max(999).default(0),
    status: z.enum(['active', 'inactive']).default('active'),
  });

  app.get('/delivery-zones', { preHandler: needAny('order.view', 'settings.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({
      items: await rows<any>(c, `SELECT z.*, b.name AS branch_name,
          (SELECT count(*)::int FROM orders o WHERE o.tenant_id=z.tenant_id AND o.zone_id=z.id) AS orders
        FROM delivery_zones z LEFT JOIN branches b ON b.id=z.branch_id AND b.tenant_id=z.tenant_id
        WHERE z.tenant_id=$1 ORDER BY z.sort, lower(z.name)`, [t.id]),
    }));
  });

  app.post('/delivery-zones', { preHandler: [need('settings.manage'), needModule('delivery')] }, async (req, reply) => {
    const t = tenant(req); const b = zoneIn.parse(req.body);
    const out = await withTenant(t.id, async (c) => {
      const r = await row<any>(c, `INSERT INTO delivery_zones(tenant_id, branch_id, name, fee, min_order, free_over, eta_minutes, sort, status)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`, [t.id, b.branch_id ?? null, b.name, b.fee, b.min_order, b.free_over ?? null, b.eta_minutes ?? null, b.sort, b.status]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'zone.created', target: { type: 'zone', id: r!.id, label: b.name }, after: { fee: b.fee, min_order: b.min_order } });
      return r;
    });
    reply.code(201); return out;
  });

  app.put('/delivery-zones/:id', { preHandler: [need('settings.manage'), needModule('delivery')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = zoneIn.parse(req.body);
    return withTenant(t.id, async (c) => {
      const before = await row<any>(c, `SELECT name, fee, min_order, status FROM delivery_zones WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!before) throw errors.notFound('Zone');
      const r = await row<any>(c, `UPDATE delivery_zones SET branch_id=$3, name=$4, fee=$5, min_order=$6, free_over=$7, eta_minutes=$8, sort=$9, status=$10
         WHERE tenant_id=$1 AND id=$2 RETURNING *`, [t.id, id, b.branch_id ?? null, b.name, b.fee, b.min_order, b.free_over ?? null, b.eta_minutes ?? null, b.sort, b.status]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'zone.updated', target: { type: 'zone', id, label: b.name }, before, after: { fee: b.fee, min_order: b.min_order, status: b.status } });
      return r;
    });
  });

  app.delete('/delivery-zones/:id', { preHandler: [need('settings.manage'), needModule('delivery')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const used = await row<any>(c, `SELECT count(*)::int AS n FROM orders WHERE tenant_id=$1 AND zone_id=$2`, [t.id, id]);
      // a zone with history is switched off, never deleted: old orders must keep saying where they went
      if (used!.n) {
        await c.query(`UPDATE delivery_zones SET status='inactive' WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
        return { ok: true, deactivated: true };
      }
      await c.query(`DELETE FROM delivery_zones WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      return { ok: true, deactivated: false };
    });
  });

  app.put('/settings/orders', { preHandler: need('settings.manage') }, async (req) => {
    const b = z.object({
      accepting: z.boolean(),
      min_order: z.coerce.number().min(0).max(1e7),
      pickup_minutes: z.coerce.number().int().min(5).max(1440),
      delivery_minutes: z.coerce.number().int().min(5).max(1440),
      auto_confirm: z.boolean(),
    }).parse(req.body);
    const t = tenant(req);
    await withTenant(t.id, async (c) => {
      const cur = await row<any>(c, `SELECT settings FROM tenants WHERE id=$1 FOR UPDATE`, [t.id]);
      await c.query(`UPDATE tenants SET settings=$2 WHERE id=$1`, [t.id, JSON.stringify({ ...(cur!.settings || {}), orders: b })]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'store.orders_updated', target: { type: 'store', id: t.id, label: t.name }, before: orderSettings(cur!.settings), after: b });
    });
    return { settings: b };
  });
}
