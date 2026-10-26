import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { hit } from '../../platform/redis';
import { optText } from '../../platform/http';
import { invSettings, num } from '../inventory/service';
import { basketItems, saveBasket } from '../orders/recurring';
import { AppointmentCtx, bookAppointment, cancelAppointment } from './appointments';
import { appointmentView, freeSlots, serviceList, serviceSettings, staffForService } from './service';

/**
 * Booking from the customer's own phone.
 *
 * The same diary the shop uses, with two extra fences a stranger's phone needs: the shop must have said
 * online booking is open, and nothing may be booked closer than the notice the shop asked for or further
 * ahead than the calendar it opened. A customer may look at the free times without an account, but only a
 * proved number may actually take one.
 */

const shop = (req: FastifyRequest): any => (req as any).shop;
const me = (req: FastifyRequest): any => (req as any).shopper;
const dateStr = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/);

function ctxFor(req: FastifyRequest): AppointmentCtx {
  const t = shop(req); const s = me(req);
  return {
    tenantId: t.id, actor: { type: 'customer', id: s?.id ?? null, label: s?.name || 'customer' },
    userId: null, userLabel: s?.name || 'العميل',
    who: { type: 'customer', id: s?.id ?? null, label: s?.name || 'العميل' },
    settings: t.settings, timezone: t.timezone, services: serviceSettings(t.settings),
    modules: t.modules, inv: invSettings(t.settings),
    // a phone holds no staff permission at all
    can: () => false,
  };
}
function bookingOpen(t: any) {
  if (!t.modules.has('appointments')) throw errors.moduleOff('appointments');
  if (!serviceSettings(t.settings).online_booking) throw errors.state('Online booking is closed', 'الحجز أونلاين مقفول دلوقتي — كلّم {place}');
}

/** Public: what can be booked, and when. No account needed to look. */
export async function shopBookingPublicRoutes(app: FastifyInstance) {
  app.get('/:slug/services', async (req) => {
    const t = shop(req);
    bookingOpen(t);
    return withTenant(t.id, async (c) => ({
      services: (await serviceList(c, t.id)).map((s) => ({ product_id: s.product_id, name: s.name, price: s.price, duration_minutes: s.duration_minutes })),
      settings: { lead_minutes: serviceSettings(t.settings).lead_minutes, horizon_days: serviceSettings(t.settings).horizon_days },
    }));
  });

  app.get('/:slug/slots', async (req) => {
    const t = shop(req);
    bookingOpen(t);
    const q = z.object({ branch_id: z.string().uuid(), date: dateStr, product_ids: z.string().trim().min(1), staff_id: z.string().uuid().nullish() }).parse(req.query || {});
    if (!(await hit(`rl:slots:${req.ip}`, 120, 60))) throw errors.rateLimited();
    const ids = q.product_ids.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 8);
    return withTenant(t.id, async (c) => {
      const services = await serviceList(c, t.id, ids);
      if (services.length !== ids.length) throw errors.notFound('Service');
      const duration = services.reduce((n, s) => n + s.duration_minutes, 0);
      const able = await staffForService(c, t.id, services[0].product_id, q.branch_id);
      const slots = await freeSlots(c, t.id, {
        branchId: q.branch_id, date: q.date, durationMinutes: duration, timezone: t.timezone,
        staffIds: q.staff_id ? [q.staff_id] : able.map((s) => s.id), settings: serviceSettings(t.settings),
      });
      // the customer is shown times, never the diary behind them
      return { date: q.date, duration_minutes: duration, staff: able.map((s) => ({ id: s.id, name: s.name })), slots: slots.map((s) => ({ at: s.at })) };
    });
  });
}

/** Signed in: their own bookings, and their own weekly basket. */
export async function shopBookingRoutes(app: FastifyInstance) {
  app.get('/:slug/appointments', async (req) => {
    const t = shop(req), s = me(req);
    if (!t.modules.has('appointments')) throw errors.moduleOff('appointments');
    return withTenant(t.id, async (c) => ({
      items: await rows<any>(c, `
        SELECT a.id, a.code, a.starts_at, a.ends_at, a.status, a.total, a.duration_minutes, a.deposit_paid, a.deposit_required,
               u.name AS staff_name, b.name AS branch_name, b.address AS branch_address,
               (SELECT string_agg(l.name, '، ' ORDER BY l.sort) FROM appointment_lines l WHERE l.tenant_id=a.tenant_id AND l.appointment_id=a.id) AS services
          FROM appointments a
          LEFT JOIN users u ON u.id=a.staff_id AND u.tenant_id=a.tenant_id
          LEFT JOIN branches b ON b.id=a.branch_id AND b.tenant_id=a.tenant_id
         WHERE a.tenant_id=$1 AND a.customer_id=$2 ORDER BY a.starts_at DESC LIMIT 40`, [t.id, s.id]),
    }));
  });

  app.post('/:slug/appointments', async (req, reply) => {
    const t = shop(req), s = me(req);
    bookingOpen(t);
    const b = z.object({
      branch_id: z.string().uuid(), starts_at: z.string().datetime({ offset: true }),
      product_ids: z.array(z.string().uuid()).min(1).max(4), staff_id: z.string().uuid().nullish(), note: optText(200),
    }).parse(req.body);
    if (!(await hit(`rl:book:${t.id}:${s.id}`, 6, 3600))) throw errors.rateLimited('Too many bookings');
    const out = await withTenant(t.id, async (c) => {
      const a = await bookAppointment(c, ctxFor(req), { ...b, customer_id: s.id, source: 'online' });
      return appointmentView(c, t.id, a.id);
    });
    reply.code(201);
    return { appointment: out.appointment, lines: out.lines };
  });

  app.post('/:slug/appointments/:id/cancel', async (req) => {
    const t = shop(req), s = me(req);
    if (!t.modules.has('appointments')) throw errors.moduleOff('appointments');
    const p = z.object({ id: z.string().uuid() }).parse(req.params);
    const b = z.object({ reason: optText(200) }).parse(req.body || {});
    return withTenant(t.id, async (c) => {
      const a = await row<any>(c, `SELECT id, customer_id, starts_at FROM appointments WHERE tenant_id=$1 AND id=$2`, [t.id, p.id]);
      if (!a || a.customer_id !== s.id) throw errors.notFound('Appointment');
      await cancelAppointment(c, ctxFor(req), p.id, b.reason || 'العميل ألغى الحجز');
      return { ok: true };
    });
  });

  /* ---------------- the weekly basket ---------------- */

  app.get('/:slug/baskets', async (req) => {
    const t = shop(req), s = me(req);
    if (!t.modules.has('recurring_orders')) throw errors.moduleOff('recurring_orders');
    return withTenant(t.id, async (c) => {
      const items = await rows<any>(c, `SELECT * FROM recurring_baskets WHERE tenant_id=$1 AND customer_id=$2 ORDER BY created_at`, [t.id, s.id]);
      return { items: await Promise.all(items.map(async (b) => ({ ...b, items: await basketItems(c, t.id, b) }))) };
    });
  });

  /** What the link in the weekly message opens: this basket, so the app can fill a cart with it. */
  app.get('/:slug/baskets/:id', async (req) => {
    const t = shop(req), s = me(req);
    if (!t.modules.has('recurring_orders')) throw errors.moduleOff('recurring_orders');
    const p = z.object({ id: z.string().uuid() }).parse(req.params);
    return withTenant(t.id, async (c) => {
      const b = await row<any>(c, `SELECT * FROM recurring_baskets WHERE tenant_id=$1 AND id=$2 AND customer_id=$3`, [t.id, p.id, s.id]);
      if (!b) throw errors.notFound('Basket');
      return { basket: b, items: await basketItems(c, t.id, b) };
    });
  });

  app.put('/:slug/baskets', async (req) => {
    const t = shop(req), s = me(req);
    if (!t.modules.has('recurring_orders')) throw errors.moduleOff('recurring_orders');
    const b = z.object({
      id: z.string().uuid().nullish(), branch_id: z.string().uuid(), name: optText(60),
      type: z.enum(['delivery', 'pickup']).default('delivery'), address_id: z.string().uuid().nullish(),
      weekday: z.coerce.number().int().min(0).max(6), at_time: z.string().trim().regex(/^\d{2}:\d{2}$/).default('10:00'),
      lines: z.array(z.object({ variant_id: z.string().uuid(), qty: z.coerce.number().positive().max(1e4) })).min(1).max(60),
    }).parse(req.body);
    return withTenant(t.id, async (c) => {
      if (b.id) {
        const mine = await row<any>(c, `SELECT id FROM recurring_baskets WHERE tenant_id=$1 AND id=$2 AND customer_id=$3`, [t.id, b.id, s.id]);
        if (!mine) throw errors.notFound('Basket');
      }
      const saved = await saveBasket(c, {
        tenantId: t.id, actor: { type: 'customer', id: s.id, label: s.name }, userId: null, userLabel: s.name,
        timezone: t.timezone, slug: t.slug,
      }, { ...b, customer_id: s.id }, b.id ?? null);
      return { basket: saved, items: await basketItems(c, t.id, saved) };
    });
  });

  app.post('/:slug/baskets/:id/status', async (req) => {
    const t = shop(req), s = me(req);
    if (!t.modules.has('recurring_orders')) throw errors.moduleOff('recurring_orders');
    const p = z.object({ id: z.string().uuid() }).parse(req.params);
    const b = z.object({ status: z.enum(['active', 'paused']) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const r = await row<any>(c, `UPDATE recurring_baskets SET status=$4 WHERE tenant_id=$1 AND id=$2 AND customer_id=$3 RETURNING *`, [t.id, p.id, s.id, b.status]);
      if (!r) throw errors.notFound('Basket');
      return { basket: r };
    });
  });

  app.delete('/:slug/baskets/:id', async (req) => {
    const t = shop(req), s = me(req);
    if (!t.modules.has('recurring_orders')) throw errors.moduleOff('recurring_orders');
    const p = z.object({ id: z.string().uuid() }).parse(req.params);
    return withTenant(t.id, async (c) => {
      const gone = await row<any>(c, `DELETE FROM recurring_baskets WHERE tenant_id=$1 AND id=$2 AND customer_id=$3 RETURNING id`, [t.id, p.id, s.id]);
      if (!gone) throw errors.notFound('Basket');
      return { ok: true };
    });
  });
}
