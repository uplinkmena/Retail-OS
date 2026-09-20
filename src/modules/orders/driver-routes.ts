import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { idParam, optText } from '../../platform/http';
import { need, needModule, staff, tenant } from '../../platform/auth';
import { num } from '../inventory/service';
import { m2 } from '../pos/service';
import { orderView } from './service';
import { completeOrder, driverBalance, handOverCash, loadOrder, moveOrder } from './orders';
import { orderCtx } from './routes';

/**
 * The driver's own screen: the runs assigned to them, the address as one readable line, and the money they are
 * holding for the shop. A driver sees only their own orders — assignment is somebody else's job — and the cash
 * they take at the door stays on their name until they hand it over to an open drawer.
 */

export async function driverRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('delivery'));

  app.get('/driver/runs', { preHandler: need('delivery.perform') }, async (req) => {
    const t = tenant(req), s = staff(req);
    return withTenant(t.id, async (c) => {
      const items = await rows<any>(c, `
        SELECT o.id, o.code, o.status, o.customer_label, o.phone, o.address, o.total, o.delivery_fee, o.payment_method, o.paid,
               o.promised_at, o.assigned_at, o.out_at, o.lines_count, b.name AS branch_name, z.name AS zone_name
          FROM orders o
          LEFT JOIN branches b ON b.id=o.branch_id AND b.tenant_id=o.tenant_id
          LEFT JOIN delivery_zones z ON z.id=o.zone_id AND z.tenant_id=o.tenant_id
         WHERE o.tenant_id=$1 AND o.driver_id=$2 AND o.status IN ('ready', 'out_for_delivery')
         ORDER BY o.promised_at NULLS LAST, o.created_at`, [t.id, s.id]);
      const done = await row<any>(c, `
        SELECT count(*)::int AS n, coalesce(sum(total), 0) AS value FROM orders
         WHERE tenant_id=$1 AND driver_id=$2 AND status='completed' AND completed_at >= date_trunc('day', now() AT TIME ZONE $3) AT TIME ZONE $3`,
        [t.id, s.id, t.timezone || 'Africa/Cairo']);
      return { items, today: { delivered: done!.n, value: num(done!.value) }, cash: await driverBalance(c, t.id, s.id) };
    });
  });

  app.get('/driver/runs/:id', { preHandler: need('delivery.perform') }, async (req) => {
    const t = tenant(req), s = staff(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const o = await loadOrder(c, t.id, id);
      if (o.driver_id !== s.id) throw errors.notFound('Order');
      const v = await orderView(c, t.id, id, { events: true });
      delete v.order.staff_note;
      return v;
    });
  });

  /** «أخذت الطلب وخرجت» — the same move the counter can make, done by the person actually leaving. */
  app.post('/driver/runs/:id/out', { preHandler: need('delivery.perform') }, async (req) => {
    const t = tenant(req), s = staff(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const o = await loadOrder(c, t.id, id);
      if (o.driver_id !== s.id) throw errors.notFound('Order');
      return moveOrder(c, orderCtx(req), id, 'out_for_delivery');
    });
  });

  /**
   * Delivered. The invoice is written here, at the door, and whatever cash was handed over lands on the
   * driver's own custody line instead of pretending to be in a drawer nobody opened.
   */
  app.post('/driver/runs/:id/deliver', { preHandler: need('delivery.perform') }, async (req) => {
    const t = tenant(req), s = staff(req); const { id } = idParam.parse(req.params);
    const b = z.object({
      collected: z.coerce.number().min(0).max(1e9).optional(),
      method: z.enum(['cash', 'card', 'wallet', 'transfer']).default('cash'),
      note: optText(200),
    }).parse(req.body || {});
    return withTenant(t.id, async (c) => {
      const o = await loadOrder(c, t.id, id);
      if (o.driver_id !== s.id) throw errors.notFound('Order');
      const due = num(o.total);
      const paid = b.collected === undefined ? due : m2(b.collected);
      if (paid + 0.004 < due) throw errors.validation('Less than the order is worth', `المطلوب ${due} والمستلم ${paid}`);
      const out = await completeOrder(c, orderCtx(req), id, { payments: [{ method: b.method, amount: paid }], note: b.note });
      return { order: out.order, sale: { code: out.sale.code, total: num(out.sale.total), change_given: num(out.sale.change_given) }, cash: await driverBalance(c, t.id, s.id) };
    });
  });

  /* ---------------- the money the driver is holding ---------------- */

  app.get('/driver/cash', { preHandler: need('delivery.perform') }, async (req) => {
    const t = tenant(req), s = staff(req);
    return withTenant(t.id, async (c) => ({
      balance: await driverBalance(c, t.id, s.id),
      entries: await rows<any>(c, `SELECT d.at, d.kind, d.amount, d.balance_after, d.note, o.code AS order_code
          FROM driver_cash d LEFT JOIN orders o ON o.id=d.order_id AND o.tenant_id=d.tenant_id
         WHERE d.tenant_id=$1 AND d.driver_id=$2 ORDER BY d.at DESC, d.id DESC LIMIT 60`, [t.id, s.id]),
    }));
  });

  /** The driver hands the day's cash to a cashier; it leaves his name and enters that open drawer. */
  app.post('/driver/cash/handover', { preHandler: need('delivery.perform') }, async (req, reply) => {
    const t = tenant(req), s = staff(req);
    const b = z.object({ amount: z.coerce.number().positive().max(1e9), register_id: z.string().uuid().nullish(), note: optText(200) }).parse(req.body);
    const out = await withTenant(t.id, async (c) => {
      let shiftId: string | null = null;
      if (b.register_id) {
        const sh = await row<any>(c, `SELECT id FROM shifts WHERE tenant_id=$1 AND register_id=$2 AND status='open'`, [t.id, b.register_id]);
        if (!sh) throw errors.state('No open drawer on that register', 'مفيش وردية مفتوحة على نقطة البيع دي');
        shiftId = sh.id;
      }
      return handOverCash(c, orderCtx(req), s.id, b.amount, shiftId, b.note);
    });
    reply.code(201); return out;
  });

  /* ---------------- what the office sees about a driver ---------------- */

  app.get('/drivers/:id/cash', { preHandler: need('delivery.assign') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => ({
      balance: await driverBalance(c, t.id, id),
      entries: await rows<any>(c, `SELECT d.at, d.kind, d.amount, d.balance_after, d.note, d.actor_label, o.code AS order_code
          FROM driver_cash d LEFT JOIN orders o ON o.id=d.order_id AND o.tenant_id=d.tenant_id
         WHERE d.tenant_id=$1 AND d.driver_id=$2 ORDER BY d.at DESC, d.id DESC LIMIT 100`, [t.id, id]),
    }));
  });

  /** A supervisor takes the cash in instead of the driver doing it from their own phone. */
  app.post('/drivers/:id/cash/collect', { preHandler: [need('delivery.assign'), need('cash.move')] }, async (req, reply) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ amount: z.coerce.number().positive().max(1e9), register_id: z.string().uuid().nullish(), note: optText(200) }).parse(req.body);
    const out = await withTenant(t.id, async (c) => {
      let shiftId: string | null = null;
      if (b.register_id) {
        const sh = await row<any>(c, `SELECT id FROM shifts WHERE tenant_id=$1 AND register_id=$2 AND status='open'`, [t.id, b.register_id]);
        if (!sh) throw errors.state('No open drawer on that register', 'مفيش وردية مفتوحة على نقطة البيع دي');
        shiftId = sh.id;
      }
      return handOverCash(c, orderCtx(req), id, b.amount, shiftId, b.note);
    });
    reply.code(201); return out;
  });
}
