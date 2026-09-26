import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, like, optText, page } from '../../platform/http';
import { auditIn } from '../../platform/audit';
import { branchAllowed, need, needAny, needModule, staff, tenant } from '../../platform/auth';
import { invSettings, num } from '../inventory/service';
import { m2 } from '../pos/service';
import {
  AppointmentCtx, APPOINTMENT_STATUSES, bookAppointment, cancelAppointment, finishAppointment,
  moveAppointment, rescheduleAppointment, takeDeposit,
} from './appointments';
import { callNext, moveTicket, queueBoard, shopToday, takeTicket } from './queue';
import {
  APPOINTMENT_STATUS_AR, DEFAULT_SERVICES, appointmentView, freeSlots, serviceList, serviceSettings, staffForService,
} from './service';

/**
 * The shop's side of selling time: the diary, the day in front of the till, and the queue by the door.
 *
 * Nothing here decides when somebody is free — that is `freeSlots()`, which works it out from real working
 * hours every time it is asked. These routes only carry the answer, and refuse anything the diary refuses.
 */

const dateStr = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/);
const timeStr = z.string().trim().regex(/^\d{2}:\d{2}$/);

export function serviceCtx(req: FastifyRequest): AppointmentCtx {
  const t = tenant(req), s = staff(req);
  return {
    tenantId: t.id, actor: actorOf(req), userId: s.id, userLabel: s.name,
    who: { type: 'user', id: s.id, label: s.name },
    settings: t.settings, timezone: t.timezone, services: serviceSettings(t.settings),
    modules: t.modules, inv: invSettings(t.settings),
    can: (perm: string) => s.permissions.has(perm),
  };
}
const paymentIn = z.object({ method: z.enum(['cash', 'card', 'wallet', 'transfer', 'credit']), amount: z.coerce.number().positive().max(1e9), reference: optText(60) });

export async function serviceRoutes(app: FastifyInstance) {
  /* ================= how the shop works ================= */

  app.get('/services/meta', { preHandler: [needAny('appointment.view', 'product.view'), needModule('appointments')] }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({
      settings: serviceSettings(t.settings),
      services: await serviceList(c, t.id),
      branches: (await rows<any>(c, `SELECT id, name, city FROM branches WHERE tenant_id=$1 AND status='active' ORDER BY is_main DESC, name`, [t.id])).filter((b) => branchAllowed(req, b.id)),
      staff: await rows<any>(c, `SELECT id, name, username FROM users WHERE tenant_id=$1 AND status='active' AND deleted_at IS NULL ORDER BY name`, [t.id]),
      hours: await rows<any>(c, `SELECT * FROM work_hours WHERE tenant_id=$1 ORDER BY branch_id, user_id NULLS FIRST, weekday, from_time`, [t.id]),
      assignments: await rows<any>(c, `SELECT * FROM service_staff WHERE tenant_id=$1`, [t.id]),
    }));
  });

  app.put('/settings/services', { preHandler: [need('settings.manage'), needModule('appointments')] }, async (req) => {
    const b = z.object({
      slot_minutes: z.coerce.number().int(),
      lead_minutes: z.coerce.number().int().min(0).max(20160),
      horizon_days: z.coerce.number().int().min(1).max(365),
      buffer_minutes: z.coerce.number().int().min(0).max(240),
      reminder_hours: z.coerce.number().int().min(0).max(168),
      online_booking: z.boolean(),
      deposit_pct: z.coerce.number().min(0).max(100),
      queue_notify_ahead: z.coerce.number().int().min(0).max(10),
    }).parse(req.body);
    const t = tenant(req);
    await withTenant(t.id, async (c) => {
      const cur = await row<any>(c, `SELECT settings FROM tenants WHERE id=$1 FOR UPDATE`, [t.id]);
      await c.query(`UPDATE tenants SET settings=$2 WHERE id=$1`, [t.id, JSON.stringify({ ...(cur!.settings || {}), services: b })]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'services.settings_updated', target: { type: 'store', id: t.id, label: t.name }, before: serviceSettings(cur!.settings), after: b });
    });
    return { settings: serviceSettings({ services: b }) };
  });

  /** The timetable, written as whole days: the shop's own, and anybody whose hours differ from it. */
  app.put('/work-hours', { preHandler: [need('user.manage'), needModule('appointments')] }, async (req) => {
    const b = z.object({
      branch_id: z.string().uuid(),
      user_id: z.string().uuid().nullish(),
      days: z.array(z.object({ weekday: z.coerce.number().int().min(0).max(6), from_time: timeStr, to_time: timeStr })).max(40),
    }).parse(req.body);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      for (const d of b.days) if (d.to_time <= d.from_time) throw errors.validation('The end must come after the start', 'وقت القفل لازم يكون بعد وقت الفتح');
      await c.query(`DELETE FROM work_hours WHERE tenant_id=$1 AND branch_id=$2 AND user_id IS NOT DISTINCT FROM $3::uuid`, [t.id, b.branch_id, b.user_id ?? null]);
      for (const d of b.days) {
        await c.query(`INSERT INTO work_hours(tenant_id, branch_id, user_id, weekday, from_time, to_time) VALUES ($1,$2,$3,$4,$5,$6)`,
          [t.id, b.branch_id, b.user_id ?? null, d.weekday, d.from_time, d.to_time]);
      }
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'work_hours.updated', branchId: b.branch_id, target: { type: b.user_id ? 'user' : 'branch', id: b.user_id ?? b.branch_id }, after: { days: b.days.length } });
      return { days: b.days.length };
    });
  });

  app.get('/time-off', { preHandler: [needAny('appointment.view', 'user.view'), needModule('appointments')] }, async (req) => {
    const q = z.object({ from: dateStr.nullish(), to: dateStr.nullish(), user_id: z.string().uuid().nullish() }).parse(req.query || {});
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({
      items: await rows<any>(c, `
        SELECT o.*, u.name AS user_name, b.name AS branch_name FROM time_off o
          LEFT JOIN users u ON u.id=o.user_id AND u.tenant_id=o.tenant_id
          LEFT JOIN branches b ON b.id=o.branch_id AND b.tenant_id=o.tenant_id
         WHERE o.tenant_id=$1 AND ($2::date IS NULL OR o.ends_at >= $2::date) AND ($3::date IS NULL OR o.starts_at < ($3::date + 1))
           AND ($4::uuid IS NULL OR o.user_id=$4::uuid) ORDER BY o.starts_at DESC LIMIT 200`,
        [t.id, q.from ?? null, q.to ?? null, q.user_id ?? null]),
    }));
  });

  app.post('/time-off', { preHandler: [need('user.manage'), needModule('appointments')] }, async (req, reply) => {
    const b = z.object({
      user_id: z.string().uuid().nullish(), branch_id: z.string().uuid().nullish(),
      starts_at: z.string().datetime({ offset: true }), ends_at: z.string().datetime({ offset: true }), reason: optText(200),
    }).parse(req.body);
    if (new Date(b.ends_at) <= new Date(b.starts_at)) throw errors.validation('The end must come after the start', 'وقت النهاية لازم يكون بعد البداية');
    const t = tenant(req);
    const out = await withTenant(t.id, async (c) => {
      const r = await row<any>(c, `INSERT INTO time_off(tenant_id, user_id, branch_id, starts_at, ends_at, reason, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [t.id, b.user_id ?? null, b.branch_id ?? null, b.starts_at, b.ends_at, b.reason, staff(req).id]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'time_off.added', target: { type: 'time_off', id: r!.id }, after: { from: b.starts_at, to: b.ends_at, reason: b.reason } });
      return r;
    });
    reply.code(201);
    return out;
  });

  app.delete('/time-off/:id', { preHandler: [need('user.manage'), needModule('appointments')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const gone = await row<any>(c, `DELETE FROM time_off WHERE tenant_id=$1 AND id=$2 RETURNING starts_at`, [t.id, id]);
      if (!gone) throw errors.notFound('Time off');
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'time_off.removed', target: { type: 'time_off', id } });
      return { ok: true };
    });
  });

  /** Who does what. Naming nobody for a service means anybody on the floor may do it. */
  app.put('/service-staff', { preHandler: [need('user.manage'), needModule('appointments')] }, async (req) => {
    const b = z.object({
      product_id: z.string().uuid(),
      staff: z.array(z.object({ user_id: z.string().uuid(), duration_minutes: z.coerce.number().int().min(1).max(1440).nullish(), commission_pct: z.coerce.number().min(0).max(100).nullish() })).max(100),
    }).parse(req.body);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const p = await row<any>(c, `SELECT id, name, kind FROM products WHERE tenant_id=$1 AND id=$2`, [t.id, b.product_id]);
      if (!p) throw errors.notFound('Service');
      if (p.kind !== 'service') throw errors.validation('That is not a service', `«${p.name}» مش خدمة`);
      await c.query(`DELETE FROM service_staff WHERE tenant_id=$1 AND product_id=$2 AND NOT (user_id = ANY($3::uuid[]))`, [t.id, b.product_id, b.staff.map((x) => x.user_id)]);
      for (const x of b.staff) {
        await c.query(`INSERT INTO service_staff(tenant_id, user_id, product_id, duration_minutes, commission_pct) VALUES ($1,$2,$3,$4,$5)
          ON CONFLICT (tenant_id, user_id, product_id) DO UPDATE SET duration_minutes=EXCLUDED.duration_minutes, commission_pct=EXCLUDED.commission_pct`,
          [t.id, x.user_id, b.product_id, x.duration_minutes ?? null, x.commission_pct ?? null]);
      }
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'service_staff.updated', target: { type: 'product', id: b.product_id, label: p.name }, after: { staff: b.staff.length } });
      return { staff: b.staff.length };
    });
  });

  /* ================= the diary ================= */

  /** The times somebody can actually be given, each with a person free to keep the promise. */
  app.get('/appointments/slots', { preHandler: [need('appointment.view'), needModule('appointments')] }, async (req) => {
    const q = z.object({
      branch_id: z.string().uuid(), date: dateStr,
      product_ids: z.string().trim().min(1), staff_id: z.string().uuid().nullish(),
      ignore: z.string().uuid().nullish(),
    }).parse(req.query || {});
    const t = tenant(req);
    const ids = q.product_ids.split(',').map((x) => x.trim()).filter(Boolean);
    return withTenant(t.id, async (c) => {
      const services = await serviceList(c, t.id, ids);
      if (services.length !== ids.length) throw errors.notFound('Service');
      const duration = services.reduce((n, s) => n + s.duration_minutes, 0);
      const able = await staffForService(c, t.id, services[0].product_id, q.branch_id);
      const staffIds = q.staff_id ? [q.staff_id] : able.map((s) => s.id);
      const slots = await freeSlots(c, t.id, {
        branchId: q.branch_id, date: q.date, durationMinutes: duration, timezone: t.timezone,
        staffIds, settings: serviceSettings(t.settings), ignoreAppointmentId: q.ignore ?? null,
      });
      return { date: q.date, duration_minutes: duration, staff: able, slots };
    });
  });

  app.get('/appointments', { preHandler: [need('appointment.view'), needModule('appointments')] }, async (req) => {
    const q = z.object({
      from: dateStr.nullish(), to: dateStr.nullish(), branch_id: z.string().uuid().nullish(),
      staff_id: z.string().uuid().nullish(), customer_id: z.string().uuid().nullish(),
      status: z.enum(APPOINTMENT_STATUSES).nullish(), q: optText(60),
    }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const where = `a.tenant_id=$1
        AND ($2::date IS NULL OR (a.starts_at AT TIME ZONE $9)::date >= $2::date)
        AND ($3::date IS NULL OR (a.starts_at AT TIME ZONE $9)::date <= $3::date)
        AND ($4::uuid IS NULL OR a.branch_id=$4) AND ($5::uuid IS NULL OR a.staff_id=$5)
        AND ($6::uuid IS NULL OR a.customer_id=$6) AND ($7::text IS NULL OR a.status=$7)
        AND ($8::text IS NULL OR a.customer_label ILIKE $8 OR a.phone LIKE $8 OR a.code ILIKE $8)`;
      const args = [t.id, q.from ?? null, q.to ?? null, q.branch_id ?? null, q.staff_id ?? null, q.customer_id ?? null, q.status ?? null, like(q.q), t.timezone];
      const items = await rows<any>(c, `
        SELECT a.*, u.name AS staff_name, b.name AS branch_name,
               (SELECT string_agg(l.name, '، ' ORDER BY l.sort) FROM appointment_lines l WHERE l.tenant_id=a.tenant_id AND l.appointment_id=a.id) AS services
          FROM appointments a
          LEFT JOIN users u ON u.id=a.staff_id AND u.tenant_id=a.tenant_id
          LEFT JOIN branches b ON b.id=a.branch_id AND b.tenant_id=a.tenant_id
         WHERE ${where} ORDER BY a.starts_at LIMIT $10 OFFSET $11`, [...args, limit, offset]);
      const n = await row<any>(c, `SELECT count(*)::int AS n FROM appointments a WHERE ${where}`, args);
      return { items, total: n!.n, limit, offset };
    });
  });

  app.post('/appointments', { preHandler: [need('appointment.manage'), needModule('appointments')] }, async (req, reply) => {
    const b = z.object({
      branch_id: z.string().uuid(),
      starts_at: z.string().datetime({ offset: true }),
      product_ids: z.array(z.string().uuid()).min(1).max(8),
      staff_id: z.string().uuid().nullish(),
      customer_id: z.string().uuid().nullish(),
      customer_label: optText(80),
      phone: optText(30),
      note: optText(300),
    }).parse(req.body);
    const t = tenant(req);
    const out = await withTenant(t.id, async (c) => {
      const a = await bookAppointment(c, serviceCtx(req), { ...b, source: 'staff' });
      return appointmentView(c, t.id, a.id, { events: true });
    });
    reply.code(201);
    return out;
  });

  app.get('/appointments/:id', { preHandler: [need('appointment.view'), needModule('appointments')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const t = tenant(req);
    return withTenant(t.id, (c) => appointmentView(c, t.id, id, { events: true }));
  });

  app.post('/appointments/:id/status', { preHandler: [need('appointment.manage'), needModule('appointments')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({ status: z.enum(APPOINTMENT_STATUSES), note: optText(200) }).parse(req.body);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      await moveAppointment(c, serviceCtx(req), id, b.status, { note: b.note });
      return appointmentView(c, t.id, id, { events: true });
    });
  });

  app.post('/appointments/:id/reschedule', { preHandler: [need('appointment.manage'), needModule('appointments')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({ starts_at: z.string().datetime({ offset: true }), staff_id: z.string().uuid().nullish() }).parse(req.body);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      await rescheduleAppointment(c, serviceCtx(req), id, b);
      return appointmentView(c, t.id, id, { events: true });
    });
  });

  app.post('/appointments/:id/cancel', { preHandler: [need('appointment.manage'), needModule('appointments')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({ reason: z.string().trim().min(2).max(200) }).parse(req.body);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      await cancelAppointment(c, serviceCtx(req), id, b.reason);
      return appointmentView(c, t.id, id, { events: true });
    });
  });

  /** The deposit that holds an hour: cash into the drawer against this booking, not a sale. */
  app.post('/appointments/:id/deposit', { preHandler: [need('appointment.manage'), needModule('appointments')] }, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({ amount: z.coerce.number().positive().max(1e9), from_drawer: z.boolean().default(true) }).parse(req.body);
    const t = tenant(req); const s = staff(req);
    const out = await withTenant(t.id, async (c) => {
      const sh = b.from_drawer ? await row<any>(c, `SELECT id FROM shifts WHERE tenant_id=$1 AND user_id=$2 AND status='open'`, [t.id, s.id]) : null;
      if (b.from_drawer && !sh) throw errors.state('No open drawer', 'مفيش وردية مفتوحة باسمك عشان الفلوس تتحط فيها');
      await takeDeposit(c, serviceCtx(req), id, { amount: b.amount, shift_id: sh?.id ?? null });
      return appointmentView(c, t.id, id, { events: true });
    });
    reply.code(201);
    return out;
  });

  /** Done and paid for: the invoice, what a package covered, and the deposit already in the drawer. */
  app.post('/appointments/:id/finish', { preHandler: [need('appointment.manage'), needModule('appointments')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({
      payments: z.array(paymentIn).max(6).default([]),
      register_id: z.string().uuid().nullish(),
      membership_id: z.string().uuid().nullish(),
      discount_amount: z.coerce.number().min(0).max(1e9).nullish(),
      discount_reason: optText(120),
      note: optText(200),
    }).parse(req.body);
    const t = tenant(req); const s = staff(req);
    return withTenant(t.id, async (c) => {
      const reg = b.register_id ? await row<any>(c, `SELECT id, branch_id, name FROM registers WHERE tenant_id=$1 AND id=$2`, [t.id, b.register_id]) : null;
      const sh = await row<any>(c, `SELECT id FROM shifts WHERE tenant_id=$1 AND user_id=$2 AND status='open'`, [t.id, s.id]);
      const out = await finishAppointment(c, serviceCtx(req), id, {
        payments: b.payments, register: reg ? { id: reg.id, branch_id: reg.branch_id, name: reg.name } : null,
        shiftId: sh?.id ?? null, membership_id: b.membership_id ?? null,
        discount_amount: b.discount_amount ?? null, discount_reason: b.discount_reason ?? null, note: b.note ?? null,
      });
      return { ...(await appointmentView(c, t.id, id, { events: true })), sale: { id: out.sale.id, code: out.sale.code, total: num(out.sale.total) } };
    });
  });

  /* ================= the day in front of the till ================= */

  /** Everything happening today in one place: the diary, the queue, and what the day has taken so far. */
  app.get('/day', { preHandler: [need('appointment.view'), needModule('appointments')] }, async (req) => {
    const q = z.object({ branch_id: z.string().uuid(), date: dateStr.nullish(), staff_id: z.string().uuid().nullish() }).parse(req.query || {});
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const date = q.date || (await shopToday(c, t.timezone));
      const appointments = await rows<any>(c, `
        SELECT a.*, u.name AS staff_name,
               (SELECT string_agg(l.name, '، ' ORDER BY l.sort) FROM appointment_lines l WHERE l.tenant_id=a.tenant_id AND l.appointment_id=a.id) AS services
          FROM appointments a LEFT JOIN users u ON u.id=a.staff_id AND u.tenant_id=a.tenant_id
         WHERE a.tenant_id=$1 AND a.branch_id=$2 AND (a.starts_at AT TIME ZONE $3)::date = $4::date
           AND ($5::uuid IS NULL OR a.staff_id=$5) ORDER BY a.starts_at`, [t.id, q.branch_id, t.timezone, date, q.staff_id ?? null]);
      const queue = t.modules.has('queue') ? await queueBoard(c, t.id, q.branch_id, date) : null;
      const money = await row<any>(c, `
        SELECT coalesce(sum(total), 0) AS taken, count(*)::int AS invoices FROM sales
         WHERE tenant_id=$1 AND branch_id=$2 AND status='completed' AND kind='sale' AND (completed_at AT TIME ZONE $3)::date = $4::date`,
        [t.id, q.branch_id, t.timezone, date]);
      const people = await rows<any>(c, `
        SELECT u.id, u.name,
               -- the same three words the cards above use, counted the same way, or the screen
               -- would show one person two different numbers under one label
               count(a.id) FILTER (WHERE a.status IN ('booked','confirmed'))::int AS booked,
               count(a.id) FILTER (WHERE a.status IN ('arrived','in_progress'))::int AS here,
               count(a.id) FILTER (WHERE a.status='done')::int AS done,
               coalesce(sum(a.total) FILTER (WHERE a.status='done'), 0) AS taken
          FROM users u
          LEFT JOIN appointments a ON a.staff_id=u.id AND a.tenant_id=u.tenant_id AND a.branch_id=$2 AND (a.starts_at AT TIME ZONE $3)::date = $4::date
         WHERE u.tenant_id=$1 AND u.status='active' AND u.deleted_at IS NULL
           AND EXISTS (SELECT 1 FROM appointments x WHERE x.tenant_id=u.tenant_id AND x.staff_id=u.id)
         GROUP BY u.id, u.name ORDER BY u.name`, [t.id, q.branch_id, t.timezone, date]);
      return {
        date,
        appointments,
        queue,
        totals: {
          booked: appointments.filter((a) => ['booked', 'confirmed'].includes(a.status)).length,
          here: appointments.filter((a) => ['arrived', 'in_progress'].includes(a.status)).length,
          done: appointments.filter((a) => a.status === 'done').length,
          no_show: appointments.filter((a) => a.status === 'no_show').length,
          expected: m2(appointments.filter((a) => a.status !== 'cancelled' && a.status !== 'no_show').reduce((n, a) => n + num(a.total), 0)),
          taken: num(money!.taken), invoices: money!.invoices,
        },
        staff: people.map((p) => ({ ...p, taken: num(p.taken) })),
      };
    });
  });

  /* ================= the queue ================= */

  app.get('/queue', { preHandler: [need('appointment.view'), needModule('queue')] }, async (req) => {
    const q = z.object({ branch_id: z.string().uuid(), date: dateStr.nullish() }).parse(req.query || {});
    const t = tenant(req);
    return withTenant(t.id, async (c) => queueBoard(c, t.id, q.branch_id, q.date || (await shopToday(c, t.timezone))));
  });

  app.post('/queue', { preHandler: [need('appointment.manage'), needModule('queue')] }, async (req, reply) => {
    const b = z.object({
      branch_id: z.string().uuid(), customer_id: z.string().uuid().nullish(), customer_label: optText(80),
      phone: optText(30), product_id: z.string().uuid().nullish(), staff_id: z.string().uuid().nullish(), note: optText(200),
    }).parse(req.body);
    const t = tenant(req);
    const out = await withTenant(t.id, (c) => takeTicket(c, serviceCtx(req), b));
    reply.code(201);
    return out;
  });

  app.post('/queue/call', { preHandler: [need('appointment.manage'), needModule('queue')] }, async (req) => {
    const b = z.object({ branch_id: z.string().uuid(), staff_id: z.string().uuid().nullish() }).parse(req.body);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const t2 = await callNext(c, serviceCtx(req), b.branch_id, b.staff_id ?? null);
      if (!t2) throw errors.notFound('Nobody is waiting');
      return t2;
    });
  });

  app.post('/queue/:id/status', { preHandler: [need('appointment.manage'), needModule('queue')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({ status: z.enum(['called', 'serving', 'done', 'left']), note: optText(200) }).parse(req.body);
    const t = tenant(req);
    return withTenant(t.id, (c) => moveTicket(c, serviceCtx(req), id, b.status, b.note));
  });

  /** A ticket that turned into a real booking — the walk-in who agreed to come back at four. */
  app.post('/queue/:id/book', { preHandler: [need('appointment.manage'), needModule('queue')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({ starts_at: z.string().datetime({ offset: true }), product_ids: z.array(z.string().uuid()).min(1).max(8), staff_id: z.string().uuid().nullish() }).parse(req.body);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const ticket = await row<any>(c, `SELECT * FROM queue_tickets WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [t.id, id]);
      if (!ticket) throw errors.notFound('Ticket');
      const a = await bookAppointment(c, serviceCtx(req), {
        branch_id: ticket.branch_id, starts_at: b.starts_at, product_ids: b.product_ids, staff_id: b.staff_id ?? ticket.staff_id,
        customer_id: ticket.customer_id, customer_label: ticket.customer_label, phone: ticket.phone, source: 'queue',
      });
      await c.query(`UPDATE queue_tickets SET status='done', done_at=now(), appointment_id=$3 WHERE tenant_id=$1 AND id=$2`, [t.id, id, a.id]);
      return appointmentView(c, t.id, a.id, { events: true });
    });
  });
}

export { APPOINTMENT_STATUS_AR, DEFAULT_SERVICES };
