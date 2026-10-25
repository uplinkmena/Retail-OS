import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, optText, phone } from '../../platform/http';
import { branchAllowed, need, needAny, needModule, staff, tenant } from '../../platform/auth';
import { auditIn } from '../../platform/audit';
import { hit } from '../../platform/redis';
import { num } from '../inventory/service';
import { m2 } from '../pos/service';
import { posCtx } from '../pos/routes';
import { shopperGuard } from '../orders/customer-auth';
import { notify } from '../messaging/service';
import {
  type EventsCtx, type BookingIn, eventsSettings, EVENTS_DEFAULTS, KIND_AR, localDay, quote, createBooking, updateBooking, confirm, takePayment, closeBooking, cancelBooking, bookingView, month,
} from './core';

/** The events hall's doors: setup, the calendar, bookings and their money, and the family's own. */

const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const ym = z.string().regex(/^\d{4}-\d{2}$/);
const method = z.enum(['cash', 'card', 'wallet', 'transfer']);
const KINDS = ['wedding', 'engagement', 'birthday', 'aqiqa', 'graduation', 'conference', 'other'] as const;

export const ectx = (req: FastifyRequest): EventsCtx => {
  const t = tenant(req); const s = staff(req);
  return { tenantId: t.id, actor: actorOf(req), userId: s?.id ?? null, userLabel: s?.name ?? 'النظام', timezone: t.timezone, settings: eventsSettings(t.settings) };
};
const branchOf = (req: FastifyRequest) => { const s = staff(req); return s.allBranches ? null : s.branchIds[0] ?? null; };

const bookingIn = z.object({
  space_id: uuid, day, session_key: optText(20), from: hhmm.nullish(), to: hhmm.nullish(), guests: z.coerce.number().int().min(0).max(10000),
  package_id: uuid.nullish(), extras: z.array(z.object({ id: uuid, qty: z.coerce.number().int().min(1).max(10000).optional() })).max(30).default([]),
  discount: z.coerce.number().min(0).max(1e8).default(0), customer_id: uuid.nullish(), customer_label: z.string().trim().min(2).max(80), phone,
  kind: z.enum(KINDS).default('wedding'), title: optText(120), notes: optText(1000), status: z.enum(['hold', 'confirmed']).optional(), coordinator_id: uuid.nullish(),
});

export async function eventsRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('events_hall'));
  // a booking of a branch this person does not work in is not theirs
  app.addHook('preHandler', async (req) => {
    const id = (req.params as any)?.id;
    if (id && /^\/api\/v1\/events\/bookings\/[0-9a-f-]{36}/.test(req.url.split('?')[0])) {
      const b = await withTenant(tenant(req).id, (c) => row<any>(c, `SELECT branch_id FROM event_bookings WHERE tenant_id=$1 AND id=$2`, [tenant(req).id, id]));
      if (b && !branchAllowed(req, b.branch_id)) throw errors.forbidden('That branch is not yours', 'الحجز ده في فرع مش من فروعك');
    }
  });

  /* ---------------- setup ---------------- */
  app.get('/events/setup', { preHandler: need('events.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({
      settings: eventsSettings(t.settings), defaults: EVENTS_DEFAULTS, kinds: KIND_AR,
      branches: await rows<any>(c, `SELECT id, name FROM branches WHERE tenant_id=$1 AND status='active' ORDER BY is_main DESC, name`, [t.id]),
      spaces: (await rows<any>(c, `SELECT * FROM event_spaces WHERE tenant_id=$1 AND status='active' ORDER BY sort, name`, [t.id])).map((s) => ({ ...s, price: num(s.price) })),
      packages: (await rows<any>(c, `SELECT * FROM event_packages WHERE tenant_id=$1 AND status='active' ORDER BY sort, name`, [t.id])).map((p) => ({ ...p, per_guest: num(p.per_guest), fixed: num(p.fixed) })),
      extras: (await rows<any>(c, `SELECT * FROM event_extras WHERE tenant_id=$1 AND status='active' ORDER BY sort, name`, [t.id])).map((x) => ({ ...x, price: num(x.price) })),
      staff: await rows<any>(c, `SELECT id, name FROM users WHERE tenant_id=$1 AND deleted_at IS NULL AND status='active' ORDER BY name`, [t.id]),
    }));
  });
  app.put('/events/settings', { preHandler: need('events.manage') }, async (req) => {
    const t = tenant(req);
    const b = z.object({ hold_days: z.coerce.number().int().min(1).max(60), deposit_pct: z.coerce.number().min(0).max(100), reminders: z.boolean(), terms: z.string().max(4000) }).parse(req.body);
    await withTenant(t.id, async (c) => {
      await c.query(`UPDATE tenants SET settings = jsonb_set(coalesce(settings,'{}'::jsonb), '{events}', $2::jsonb, true) WHERE id=$1`, [t.id, JSON.stringify(b)]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'events.settings', after: b });
    });
    return { settings: b };
  });
  const session = z.object({ key: z.string().trim().min(1).max(20), name: z.string().trim().min(1).max(40), from: hhmm, to: hhmm });
  const spaceIn = z.object({ branch_id: uuid, name: z.string().trim().min(2).max(60), capacity: z.coerce.number().int().min(1).max(10000), min_guests: z.coerce.number().int().min(0).max(10000).default(0),
    sessions: z.array(session).min(1).max(6), price: z.coerce.number().min(0).max(1e8), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullish(), sort: z.coerce.number().int().default(0), status: z.enum(['active', 'archived']).default('active') });
  app.post('/events/spaces', { preHandler: need('events.manage') }, async (req, reply) => {
    const t = tenant(req); const b = spaceIn.parse(req.body); if (!branchAllowed(req, b.branch_id)) throw errors.forbidden('That branch is not yours');
    reply.code(201);
    return withTenant(t.id, (c) => row(c, `INSERT INTO event_spaces (tenant_id, branch_id, name, capacity, min_guests, sessions, price, color, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [t.id, b.branch_id, b.name, b.capacity, b.min_guests, JSON.stringify(b.sessions), b.price, b.color ?? null, b.sort]));
  });
  app.put('/events/spaces/:id', { preHandler: need('events.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = spaceIn.parse(req.body);
    const r = await withTenant(t.id, (c) => row(c, `UPDATE event_spaces SET branch_id=$3, name=$4, capacity=$5, min_guests=$6, sessions=$7, price=$8, color=$9, sort=$10, status=$11 WHERE tenant_id=$1 AND id=$2 RETURNING *`,
      [t.id, id, b.branch_id, b.name, b.capacity, b.min_guests, JSON.stringify(b.sessions), b.price, b.color ?? null, b.sort, b.status]));
    if (!r) throw errors.notFound('Hall');
    return r;
  });
  const packageIn = z.object({ name: z.string().trim().min(2).max(60), per_guest: z.coerce.number().min(0).max(1e6), fixed: z.coerce.number().min(0).max(1e8), includes: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
    min_guests: z.coerce.number().int().min(0).max(10000).default(0), sort: z.coerce.number().int().default(0), status: z.enum(['active', 'archived']).default('active') });
  app.post('/events/packages', { preHandler: need('events.manage') }, async (req, reply) => {
    const t = tenant(req); const b = packageIn.parse(req.body); reply.code(201);
    return withTenant(t.id, (c) => row(c, `INSERT INTO event_packages (tenant_id, name, per_guest, fixed, includes, min_guests, sort) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [t.id, b.name, b.per_guest, b.fixed, b.includes, b.min_guests, b.sort]));
  });
  app.put('/events/packages/:id', { preHandler: need('events.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = packageIn.parse(req.body);
    const r = await withTenant(t.id, (c) => row(c, `UPDATE event_packages SET name=$3, per_guest=$4, fixed=$5, includes=$6, min_guests=$7, sort=$8, status=$9 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [t.id, id, b.name, b.per_guest, b.fixed, b.includes, b.min_guests, b.sort, b.status]));
    if (!r) throw errors.notFound('Package');
    return r;
  });
  const extraIn = z.object({ name: z.string().trim().min(2).max(60), price: z.coerce.number().min(0).max(1e8), per_guest: z.boolean().default(false), sort: z.coerce.number().int().default(0), status: z.enum(['active', 'archived']).default('active') });
  app.post('/events/extras', { preHandler: need('events.manage') }, async (req, reply) => {
    const t = tenant(req); const b = extraIn.parse(req.body); reply.code(201);
    return withTenant(t.id, (c) => row(c, `INSERT INTO event_extras (tenant_id, name, price, per_guest, sort) VALUES ($1,$2,$3,$4,$5) RETURNING *`, [t.id, b.name, b.price, b.per_guest, b.sort]));
  });
  app.put('/events/extras/:id', { preHandler: need('events.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = extraIn.parse(req.body);
    const r = await withTenant(t.id, (c) => row(c, `UPDATE event_extras SET name=$3, price=$4, per_guest=$5, sort=$6, status=$7 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [t.id, id, b.name, b.price, b.per_guest, b.sort, b.status]));
    if (!r) throw errors.notFound('Extra');
    return r;
  });

  /* ---------------- home & calendar ---------------- */
  app.get('/events/home', { preHandler: need('events.view') }, async (req) => {
    const t = tenant(req); const br = branchOf(req);
    return withTenant(t.id, async (c) => {
      const today = localDay(t.timezone); const m = today.slice(0, 7);
      const next = await rows<any>(c, `SELECT b.id, b.code, to_char(b.day, 'YYYY-MM-DD') AS day, b.starts_at, b.status, b.customer_label, b.title, b.kind, b.guests, b.total, b.paid - b.refunded AS paid, s.name AS space, s.color
          FROM event_bookings b JOIN event_spaces s ON s.id=b.space_id AND s.tenant_id=b.tenant_id
         WHERE b.tenant_id=$1 AND b.status IN ('hold','confirmed') AND b.day >= $2::date AND ($3::uuid IS NULL OR b.branch_id=$3) ORDER BY b.starts_at LIMIT 8`, [t.id, today, br]);
      const sums = await row<any>(c, `SELECT count(*) FILTER (WHERE status IN ('hold','confirmed','done'))::int AS bookings, coalesce(sum(total) FILTER (WHERE status IN ('confirmed','done')),0) AS value,
          coalesce(sum(paid - refunded) FILTER (WHERE status IN ('hold','confirmed')),0) AS held, coalesce(sum(total - (paid - refunded)) FILTER (WHERE status='confirmed'),0) AS left
        FROM event_bookings WHERE tenant_id=$1 AND to_char(day, 'YYYY-MM')=$2 AND ($3::uuid IS NULL OR branch_id=$3)`, [t.id, m, br]);
      const requests = await row<any>(c, `SELECT count(*)::int AS n FROM event_bookings WHERE tenant_id=$1 AND status='request'`, [t.id]);
      const holds = await rows<any>(c, `SELECT id, code, customer_label, hold_until FROM event_bookings WHERE tenant_id=$1 AND status='hold' AND hold_until < now() + interval '1 day' ORDER BY hold_until LIMIT 10`, [t.id]);
      const owes = await rows<any>(c, `SELECT id, code, customer_label, to_char(day, 'YYYY-MM-DD') AS day, total - (paid - refunded) AS left FROM event_bookings WHERE tenant_id=$1 AND status='confirmed'
          AND total - (paid - refunded) > 0 AND day <= $2::date + 7 ORDER BY day LIMIT 10`, [t.id, today]);
      const spaces = await row<any>(c, `SELECT coalesce(sum(jsonb_array_length(sessions)),0)::int AS n FROM event_spaces WHERE tenant_id=$1 AND status='active'`, [t.id]);
      const [y, mo] = m.split('-').map(Number); const daysInMonth = new Date(Date.UTC(y, mo, 0)).getUTCDate();
      return { today, month: m, next: next.map((x) => ({ ...x, total: num(x.total), paid: num(x.paid) })), requests: requests!.n, holds, owes: owes.map((x) => ({ ...x, left: num(x.left) })),
        totals: { bookings: sums!.bookings, value: num(sums!.value), held: num(sums!.held), left: num(sums!.left), occupancy: spaces!.n ? Math.round((sums!.bookings / (spaces!.n * daysInMonth)) * 100) : 0 } };
    });
  });
  app.get('/events/calendar', { preHandler: need('events.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ month: ym.optional() }).parse(req.query || {});
    const m = q.month ?? localDay(t.timezone).slice(0, 7);
    return withTenant(t.id, async (c) => ({ month: m, items: (await month(c, t.id, m, branchOf(req))).map((x) => ({ ...x, total: num(x.total), paid: num(x.paid) })) }));
  });

  /* ---------------- bookings ---------------- */
  app.get('/events/bookings', { preHandler: need('events.view') }, async (req) => {
    const t = tenant(req);
    const q = z.object({ status: z.enum(['upcoming', 'request', 'hold', 'confirmed', 'done', 'cancelled', 'all']).default('upcoming'), q: optText(60) }).parse(req.query || {});
    const like = q.q ? `%${q.q.replace(/[%_\\]/g, (m) => '\\' + m)}%` : null;
    return withTenant(t.id, async (c) => ({ items: (await rows<any>(c, `SELECT b.id, b.code, to_char(b.day, 'YYYY-MM-DD') AS day, b.starts_at, b.ends_at, b.status, b.customer_label, b.phone, b.title, b.kind, b.guests, b.total, b.paid - b.refunded AS paid, b.hold_until, b.source, s.name AS space, s.color
        FROM event_bookings b JOIN event_spaces s ON s.id=b.space_id AND s.tenant_id=b.tenant_id
       WHERE b.tenant_id=$1 AND ($2='all' OR b.status=$2 OR ($2='upcoming' AND b.status IN ('request','hold','confirmed') AND b.day >= $4::date))
         AND ($3::text IS NULL OR b.customer_label ILIKE $3 OR b.code ILIKE $3 OR b.phone ILIKE $3 OR b.title ILIKE $3) AND ($5::uuid IS NULL OR b.branch_id=$5)
       ORDER BY CASE WHEN $2 IN ('upcoming','request','hold','confirmed') THEN b.starts_at END ASC, b.starts_at DESC LIMIT 300`, [t.id, q.status, like, localDay(t.timezone), branchOf(req)]))
      .map((x) => ({ ...x, total: num(x.total), paid: num(x.paid), left: m2(num(x.total) - num(x.paid)), kind_text: KIND_AR[x.kind] })) }));
  });
  app.post('/events/quote', { preHandler: need('events.book') }, async (req) => {
    const t = tenant(req); const b = bookingIn.parse(req.body);
    return withTenant(t.id, (c) => quote(c, ectx(req), b as BookingIn));
  });
  app.post('/events/bookings', { preHandler: need('events.book') }, async (req, reply) => {
    const t = tenant(req); const b = bookingIn.parse(req.body); reply.code(201);
    return withTenant(t.id, (c) => createBooking(c, ectx(req), b as BookingIn));
  });
  app.get('/events/bookings/:id', { preHandler: need('events.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, (c) => bookingView(c, t.id, id));
  });
  app.put('/events/bookings/:id', { preHandler: need('events.book') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = bookingIn.parse(req.body);
    return withTenant(t.id, (c) => updateBooking(c, ectx(req), id, b as BookingIn));
  });
  app.post('/events/bookings/:id/confirm', { preHandler: need('events.book') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, (c) => confirm(c, ectx(req), id));
  });
  app.post('/events/bookings/:id/payments', { preHandler: need('events.book') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ amount: z.coerce.number().positive().max(1e9), method, reference: optText(60) }).parse(req.body);
    return withTenant(t.id, (c) => takePayment(c, ectx(req), id, b));
  });
  app.post('/events/bookings/:id/close', { preHandler: [need('events.book'), need('pos.sell')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ register_id: uuid, rest: z.array(z.object({ method, amount: z.coerce.number().positive().max(1e9), reference: optText(60) })).max(3).default([]) }).parse(req.body);
    return withTenant(t.id, async (c) => closeBooking(c, ectx(req), await posCtx(app, c, req, b.register_id), id, b.rest));
  });
  app.post('/events/bookings/:id/cancel', { preHandler: need('events.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ reason: z.string().trim().min(2).max(300), refund: z.coerce.number().min(0).max(1e9).default(0), method: method.default('cash'), register_id: uuid.nullish() }).parse(req.body);
    return withTenant(t.id, async (c) => cancelBooking(c, ectx(req), b.register_id ? await posCtx(app, c, req, b.register_id) : null, id, b));
  });
  app.post('/events/bookings/:id/tasks', { preHandler: need('events.book') }, async (req, reply) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ title: z.string().trim().min(2).max(120), due_on: day.nullish() }).parse(req.body); reply.code(201);
    return withTenant(t.id, (c) => row(c, `INSERT INTO event_tasks (tenant_id, booking_id, title, due_on, sort) VALUES ($1,$2,$3,$4,99) RETURNING *`, [t.id, id, b.title, b.due_on ?? null]));
  });
  app.put('/events/tasks/:id', { preHandler: needAny('events.book', 'events.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ done: z.boolean() }).parse(req.body);
    const r = await withTenant(t.id, (c) => row(c, `UPDATE event_tasks SET done_at=CASE WHEN $3 THEN now() END, done_by=CASE WHEN $3 THEN $4 END WHERE tenant_id=$1 AND id=$2 RETURNING *`, [t.id, id, b.done, staff(req).name]));
    if (!r) throw errors.notFound('Task');
    return r;
  });
  app.delete('/events/tasks/:id', { preHandler: need('events.book') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    await withTenant(t.id, (c) => c.query(`DELETE FROM event_tasks WHERE tenant_id=$1 AND id=$2`, [t.id, id]));
    return { ok: true };
  });
}

/* ================================================================ the family's side, in the store's app */

const shop = (req: FastifyRequest): any => (req as any).shop;
const shopper = (req: FastifyRequest): any => (req as any).shopper;

export async function eventsShopRoutes(app: FastifyInstance) {
  const needHall = (req: FastifyRequest) => { if (!shop(req).modules.has('events_hall')) throw errors.notFound('Events'); };
  /** The halls, the packages, and which sessions are taken in a month — never who took them. */
  app.get('/:slug/events', async (req) => {
    needHall(req); const t = shop(req); const q = z.object({ month: ym.optional() }).parse(req.query || {});
    const m = q.month ?? localDay(t.timezone).slice(0, 7);
    return withTenant(t.id, async (c) => ({
      month: m, today: localDay(t.timezone),
      spaces: (await rows<any>(c, `SELECT id, name, capacity, sessions, price FROM event_spaces WHERE tenant_id=$1 AND status='active' ORDER BY sort, name`, [t.id])).map((s) => ({ ...s, price: num(s.price) })),
      packages: (await rows<any>(c, `SELECT id, name, per_guest, fixed, includes, min_guests FROM event_packages WHERE tenant_id=$1 AND status='active' ORDER BY sort, name`, [t.id])).map((p) => ({ ...p, per_guest: num(p.per_guest), fixed: num(p.fixed) })),
      busy: await rows<any>(c, `SELECT space_id, to_char(day, 'YYYY-MM-DD') AS day, session_key FROM event_bookings WHERE tenant_id=$1 AND to_char(day, 'YYYY-MM')=$2 AND status IN ('hold','confirmed','done')`, [t.id, m]),
      kinds: KIND_AR,
    }));
  });
  app.get('/:slug/events/mine', { preHandler: shopperGuard(app) }, async (req) => {
    needHall(req); const t = shop(req); const s = shopper(req);
    return withTenant(t.id, async (c) => ({ items: (await rows<any>(c, `SELECT b.id, b.code, to_char(b.day, 'YYYY-MM-DD') AS day, b.starts_at, b.status, b.title, b.kind, b.guests, b.total, b.paid - b.refunded AS paid, b.hold_until, s.name AS space
        FROM event_bookings b JOIN event_spaces s ON s.id=b.space_id AND s.tenant_id=b.tenant_id WHERE b.tenant_id=$1 AND b.customer_id=$2 ORDER BY b.starts_at DESC LIMIT 20`, [t.id, s.id]))
      .map((x) => ({ ...x, total: num(x.total), paid: num(x.paid), kind_text: KIND_AR[x.kind] })) }));
  });
  /** «اطلب حجز»: a request that keeps no date — the hall calls back and holds or confirms it. */
  app.post('/:slug/events/request', { preHandler: shopperGuard(app) }, async (req, reply) => {
    needHall(req); const t = shop(req); const s = shopper(req);
    if (!(await hit(`rl:evreq:${s.id}`, 5, 3600))) throw errors.rateLimited();
    const b = z.object({ space_id: uuid, day, session_key: z.string().trim().min(1).max(20), guests: z.coerce.number().int().min(1).max(10000), package_id: uuid.nullish(), kind: z.enum(KINDS).default('wedding'), notes: optText(600) }).parse(req.body);
    if (b.day < localDay(t.timezone)) throw errors.validation('That day has passed', 'اليوم ده عدّى');
    reply.code(201);
    return withTenant(t.id, async (c) => {
      const ctx: EventsCtx = { tenantId: t.id, actor: { type: 'customer', id: s.id, label: s.name }, userId: null, userLabel: s.name, timezone: t.timezone, settings: eventsSettings(t.settings) };
      const bk = await createBooking(c, ctx, { ...b, customer_id: s.id, customer_label: s.name, phone: s.phone, status: 'request', source: 'online' });
      await notify(c, t.id, { kind: 'event_request', severity: 'info', title: `طلب حجز جديد: ${KIND_AR[b.kind]}`, body: `${s.name} — ${b.day} — ${b.guests} ضيف`, link: `/events/${bk.id}`, permission: 'events.view', dedupeKey: `evreq:${bk.id}` });
      return { ok: true, code: bk.code };
    });
  });
}
