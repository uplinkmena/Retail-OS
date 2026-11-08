import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { rows, withTenant } from '../../platform/db';
import { idParam, optText } from '../../platform/http';
import { need, needModule, tenant } from '../../platform/auth';
import { posCtx } from '../pos/routes';
import { rctx } from '../rental/routes';
import { addDays, localDay } from '../rental/core';
import { addUnits, board, checkIn, checkOut, register, setClean } from './core';

/** The stays' doors on the rental engine: the day's board, check-in with the guests' IDs, check-out, cleaning, the register. */

const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const method = z.enum(['cash', 'card', 'wallet', 'transfer']);
const payments = z.array(z.object({ method: z.enum(['cash', 'card', 'wallet', 'transfer', 'credit']), amount: z.coerce.number().positive().max(1e9), reference: optText(60) })).max(3).default([]);

export async function staysRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('stays'));

  app.get('/stays/board', { preHandler: need('rental.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, (c) => board(c, t.id, t.timezone));
  });
  /** The next days unit by unit: which nights each one is taken, and by whom. */
  app.get('/stays/calendar', { preHandler: need('rental.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ from: day.optional(), days: z.coerce.number().int().min(7).max(31).default(14) }).parse(req.query || {});
    const from = q.from || localDay(t.timezone); const to = addDays(from, q.days - 1);
    return withTenant(t.id, async (c) => ({ from, to, days: q.days,
      units: await rows<any>(c, `SELECT u.id, u.code, i.name AS item_name FROM rental_units u JOIN rental_items i ON i.id=u.item_id AND i.tenant_id=u.tenant_id WHERE u.tenant_id=$1 AND u.status<>'retired' AND i.status='active' ORDER BY i.sort, i.name, u.code`, [t.id]),
      stays: await rows<any>(c, `SELECT ou.unit_id, to_char(ou.starts_on,'YYYY-MM-DD') AS s_on, to_char(ou.blocked_until,'YYYY-MM-DD') AS last_night, o.id AS order_id, o.code, o.customer_label, o.status
          FROM rental_order_units ou JOIN rental_orders o ON o.id=ou.order_id AND o.tenant_id=ou.tenant_id WHERE ou.tenant_id=$1 AND ou.active AND ou.starts_on <= $3::date AND ou.blocked_until >= $2::date`, [t.id, from, to]) }));
  });
  const guest = z.object({ name: z.string().trim().min(2).max(80), id_kind: z.enum(['national', 'passport']).default('national'), id_number: z.string().trim().min(5).max(30), nationality: optText(40), phone: optText(30), relation: optText(40) });
  app.post('/stays/:id/check-in', { preHandler: [need('stay.desk'), need('pos.sell')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ register_id: uuid, guests: z.array(guest).min(1).max(20), rest: payments, security: z.coerce.number().min(0).max(1e8).default(0), security_method: method.default('cash') }).parse(req.body);
    return withTenant(t.id, async (c) => checkIn(c, rctx(req), await posCtx(app, c, req, b.register_id), id, b));
  });
  app.post('/stays/:id/check-out', { preHandler: need('stay.desk') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ register_id: uuid.nullish(), damage: z.coerce.number().min(0).max(1e8).default(0), damage_note: optText(300), waive_late: z.boolean().default(false), rest: payments }).parse(req.body);
    return withTenant(t.id, async (c) => checkOut(c, rctx(req), b.register_id ? await posCtx(app, c, req, b.register_id) : null, id, b));
  });
  app.post('/stays/units/:id/clean', { preHandler: need('stay.clean') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ state: z.enum(['clean', 'dirty', 'cleaning']) }).parse(req.body);
    return withTenant(t.id, (c) => setClean(c, rctx(req), id, b.state));
  });
  app.get('/stays/register', { preHandler: need('stay.desk') }, async (req) => {
    const t = tenant(req); const q = z.object({ date: day.optional() }).parse(req.query || {});
    const d = q.date || localDay(t.timezone);
    return withTenant(t.id, async (c) => ({ date: d, items: await register(c, t.id, d) }));
  });
  app.post('/stays/units', { preHandler: need('rental.manage') }, async (req, reply) => {
    const t = tenant(req);
    const b = z.object({ name: z.string().trim().min(2).max(80), price: z.coerce.number().min(0).max(1e7), security: z.coerce.number().min(0).max(1e7).default(0), count: z.coerce.number().int().min(1).max(200), first_code: z.string().trim().min(1).max(20), size: optText(40) }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, (c) => addUnits(c, rctx(req), b));
  });
}
