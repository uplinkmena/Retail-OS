import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, optText, phone } from '../../platform/http';
import { branchAllowed, need, needModule, staff, tenant } from '../../platform/auth';
import { auditIn } from '../../platform/audit';
import { hit } from '../../platform/redis';
import { IMAGE_TYPES, MAX_IMAGE_BYTES, mediaUrl, storeImage } from '../../platform/media';
import { num } from '../inventory/service';
import { posCtx } from '../pos/routes';
import { nextCounter } from '../catalog/service';
import { shopperGuard } from '../orders/customer-auth';
import {
  type RentalCtx, rentalSettings, RENTAL_DEFAULTS, localDay, addDays, availability, quote, createRental, reserveRequest, takeDeposit, handOver, takeBack, cancelRental, orderView, notify, notAStay,
} from './core';

/** The rental shop's doors: items and pieces, what is free, bookings, handover and return — and the customer's own. */

const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const method = z.enum(['cash', 'card', 'wallet', 'transfer']);
const payIn = z.object({ method, amount: z.coerce.number().positive().max(1e9), reference: optText(60) });

export const rctx = (req: FastifyRequest): RentalCtx => {
  const t = tenant(req); const s = staff(req);
  return { tenantId: t.id, actor: actorOf(req), userId: s?.id ?? null, userLabel: s?.name ?? 'النظام', timezone: t.timezone, settings: rentalSettings(t.settings) };
};
const branchOf = (req: FastifyRequest) => { const s = staff(req); return s.allBranches ? null : s.branchIds[0] ?? null; };

export async function rentalRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('rental'));
  app.addContentTypeParser(IMAGE_TYPES, { parseAs: 'buffer', bodyLimit: MAX_IMAGE_BYTES }, (_req, body, done) => done(null, body));
  app.addHook('preHandler', async (req) => {
    const id = (req.params as any)?.id;
    if (id && /^\/api\/v1\/rental\/orders\/[0-9a-f-]{36}/.test(req.url.split('?')[0])) {
      const o = await withTenant(tenant(req).id, (c) => row<any>(c, `SELECT branch_id FROM rental_orders WHERE tenant_id=$1 AND id=$2`, [tenant(req).id, id]));
      if (o && !branchAllowed(req, o.branch_id)) throw errors.denied('That branch is not yours', 'التأجير ده في فرع مش من فروعك');
    }
  });

  /* ---------------- setup: items and pieces ---------------- */
  app.get('/rental/setup', { preHandler: need('rental.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({
      settings: rentalSettings(t.settings), defaults: RENTAL_DEFAULTS,
      branches: await rows<any>(c, `SELECT id, name FROM branches WHERE tenant_id=$1 AND status='active' ORDER BY is_main DESC, name`, [t.id]),
      items: (await rows<any>(c, `SELECT i.*, (SELECT count(*)::int FROM rental_units u WHERE u.tenant_id=i.tenant_id AND u.item_id=i.id AND u.status<>'retired') AS pieces,
          (SELECT coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'code', u.code, 'size', u.size, 'color', u.color, 'status', u.status, 'condition', u.condition, 'notes', u.notes) ORDER BY u.size NULLS LAST, u.code), '[]')
             FROM rental_units u WHERE u.tenant_id=i.tenant_id AND u.item_id=i.id AND u.status<>'retired') AS units
        FROM rental_items i WHERE i.tenant_id=$1 AND i.status='active' ORDER BY i.category NULLS LAST, i.sort, i.name`, [t.id]))
        .map((i) => ({ ...i, price: num(i.price), security: num(i.security), late_fee: num(i.late_fee), photo_url: mediaUrl(i.photo_media_id, 'md') })),
      categories: (await rows<any>(c, `SELECT DISTINCT category FROM rental_items WHERE tenant_id=$1 AND status='active' AND category IS NOT NULL ORDER BY 1`, [t.id])).map((x) => x.category),
    }));
  });
  app.put('/rental/settings', { preHandler: need('rental.manage') }, async (req) => {
    const t = tenant(req); const b = z.object({ deposit_pct: z.coerce.number().min(0).max(100), reminders: z.boolean(), terms: z.string().max(4000) }).parse(req.body);
    await withTenant(t.id, async (c) => {
      await c.query(`UPDATE tenants SET settings = jsonb_set(coalesce(settings,'{}'::jsonb), '{rental}', $2::jsonb, true) WHERE id=$1`, [t.id, JSON.stringify(b)]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'rental.settings', after: b });
    });
    return { settings: b };
  });
  const itemIn = z.object({ name: z.string().trim().min(2).max(80), category: optText(60), description: optText(600), pricing: z.enum(['per_rental', 'per_day', 'per_night']).default('per_rental'), price: z.coerce.number().min(0).max(1e8),
    security: z.coerce.number().min(0).max(1e8).default(0), late_fee: z.coerce.number().min(0).max(1e7).default(0), rental_days: z.coerce.number().int().min(1).max(60).default(2), buffer_days: z.coerce.number().int().min(0).max(30).default(1),
    online: z.boolean().default(true), sort: z.coerce.number().int().default(0), status: z.enum(['active', 'archived']).default('active') });
  app.post('/rental/items', { preHandler: need('rental.manage') }, async (req, reply) => {
    const t = tenant(req); const b = itemIn.extend({ units: z.array(z.object({ size: optText(20), color: optText(30) })).max(200).default([]) }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, async (c) => {
      const i = await row<any>(c, `INSERT INTO rental_items (tenant_id, name, category, description, pricing, price, security, late_fee, rental_days, buffer_days, online, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
        [t.id, b.name, b.category, b.description, b.pricing, b.price, b.security, b.late_fee, b.rental_days, b.buffer_days, b.online, b.sort]);
      for (const u of b.units) await addUnit(c, t.id, i!.id, u);
      return i;
    });
  });
  app.put('/rental/items/:id', { preHandler: need('rental.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = itemIn.parse(req.body);
    const r = await withTenant(t.id, (c) => row(c, `UPDATE rental_items SET name=$3, category=$4, description=$5, pricing=$6, price=$7, security=$8, late_fee=$9, rental_days=$10, buffer_days=$11, online=$12, sort=$13, status=$14 WHERE tenant_id=$1 AND id=$2 RETURNING *`,
      [t.id, id, b.name, b.category, b.description, b.pricing, b.price, b.security, b.late_fee, b.rental_days, b.buffer_days, b.online, b.sort, b.status]));
    if (!r) throw errors.notFound('Item');
    return r;
  });
  app.post('/rental/items/:id/photo', { preHandler: need('rental.manage'), bodyLimit: MAX_IMAGE_BYTES }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const mime = String(req.headers['content-type'] || '').split(';')[0].trim();
    if (!Buffer.isBuffer(req.body)) throw errors.badMedia();
    const img = await storeImage(req.body as Buffer, mime, 'product');
    return withTenant(t.id, async (c) => {
      const m = await row<any>(c, `INSERT INTO media_assets(tenant_id, kind, sha256, mime, bytes, width, height, storage_key, variants, is_public, created_by) VALUES ($1,'product',$2,$3,$4,$5,$6,$7,$8,true,$9) RETURNING id`,
        [t.id, img.sha256, img.mime, img.bytes, img.width, img.height, img.storageKey, JSON.stringify(img.variants), staff(req).id]);
      const r = await row(c, `UPDATE rental_items SET photo_media_id=$3 WHERE tenant_id=$1 AND id=$2 RETURNING id`, [t.id, id, m!.id]);
      if (!r) throw errors.notFound('Item');
      return { photo_url: mediaUrl(m!.id, 'md') };
    });
  });
  async function addUnit(c: any, tenantId: string, itemId: string, u: { size?: string | null; color?: string | null; notes?: string | null }) {
    const code = `R-${String(await nextCounter(c, tenantId, 'rental_unit')).padStart(6, '0')}`;
    return row(c, `INSERT INTO rental_units (tenant_id, item_id, code, size, color, notes) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [tenantId, itemId, code, u.size ?? null, u.color ?? null, u.notes ?? null]);
  }
  app.post('/rental/items/:id/units', { preHandler: need('rental.manage') }, async (req, reply) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ units: z.array(z.object({ size: optText(20), color: optText(30), notes: optText(200) })).min(1).max(200) }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, async (c) => {
      if (!(await row(c, `SELECT 1 FROM rental_items WHERE tenant_id=$1 AND id=$2`, [t.id, id]))) throw errors.notFound('Item');
      const out = []; for (const u of b.units) out.push(await addUnit(c, t.id, id, u));
      return { units: out };
    });
  });
  app.put('/rental/units/:id', { preHandler: need('rental.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ size: optText(20), color: optText(30), notes: optText(200), condition: optText(300), status: z.enum(['available', 'maintenance', 'retired']) }).parse(req.body);
    const r = await withTenant(t.id, (c) => row(c, `UPDATE rental_units SET size=$3, color=$4, notes=$5, condition=$6, status=$7 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [t.id, id, b.size, b.color, b.notes, b.condition, b.status]));
    if (!r) throw errors.notFound('Piece');
    return r;
  });

  /* ---------------- home, what is free ---------------- */
  app.get('/rental/home', { preHandler: need('rental.view') }, async (req) => {
    const t = tenant(req); const br = branchOf(req);
    return withTenant(t.id, async (c) => {
      const today = localDay(t.timezone);
      const list = async (where: string) => (await rows<any>(c, `SELECT id, code, customer_label, phone, status, to_char(starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ends_on, 'YYYY-MM-DD') AS ends_on,
          to_char(fitting_on, 'YYYY-MM-DD') AS fitting_on, lines, total, paid FROM rental_orders WHERE tenant_id=$1 AND ($3::uuid IS NULL OR branch_id=$3) AND ${where} ORDER BY starts_on LIMIT 30`, [t.id, today, br]))
        .map((o) => ({ ...o, total: num(o.total), paid: num(o.paid), items: (o.lines || []).map((l: any) => `${l.name}${l.size ? ` (${l.size})` : ''}`).join('، ') }));
      const sums = await row<any>(c, `SELECT coalesce(sum(total) FILTER (WHERE status IN ('out','returned') AND to_char(starts_on,'YYYY-MM')=$2),0) AS month_value,
          coalesce(sum(security_held - security_kept - security_returned) FILTER (WHERE status='out'),0) AS security_now,
          count(*) FILTER (WHERE status='out')::int AS out_now, count(*) FILTER (WHERE status='request')::int AS requests
        FROM rental_orders WHERE tenant_id=$1`, [t.id, today.slice(0, 7)]);
      const pieces = await row<any>(c, `SELECT count(*)::int AS total, count(*) FILTER (WHERE status='maintenance')::int AS maintenance FROM rental_units WHERE tenant_id=$1 AND status<>'retired'`, [t.id]);
      return { today, pickups: await list(`status='reserved' AND starts_on <= $2::date`), returns: await list(`status='out' AND ends_on = $2::date`), late: await list(`status='out' AND ends_on < $2::date`),
        fittings: await list(`status IN ('reserved','request') AND fitting_on = $2::date`), soon: await list(`status='reserved' AND starts_on BETWEEN $2::date + 1 AND $2::date + 3`),
        totals: { month_value: num(sums!.month_value), security_now: num(sums!.security_now), out_now: sums!.out_now, requests: sums!.requests, pieces: pieces!.total, maintenance: pieces!.maintenance } };
    });
  });
  app.get('/rental/free', { preHandler: need('rental.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ from: day, to: day, item_id: uuid.optional(), order_id: uuid.optional() }).parse(req.query || {});
    if (q.to < q.from) throw errors.validation('Back before out', 'يوم الرجوع قبل يوم الاستلام');
    return withTenant(t.id, async (c) => ({ items: (await availability(c, t.id, { from: q.from, to: q.to, item_id: q.item_id ?? null, exclude_order: q.order_id ?? null }))
      .map((u) => ({ ...u, price: num(u.price), security: num(u.security), photo_url: mediaUrl(u.photo_media_id, 'sm') })) }));
  });
  app.get('/rental/calendar', { preHandler: need('rental.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ from: day, days: z.coerce.number().int().min(7).max(62).default(14) }).parse(req.query || {});
    const to = addDays(q.from, q.days - 1);
    return withTenant(t.id, async (c) => ({ from: q.from, to, units: await rows<any>(c, `SELECT u.id, u.code, u.size, u.status, i.name AS item FROM rental_units u JOIN rental_items i ON i.id=u.item_id AND i.tenant_id=u.tenant_id
          WHERE u.tenant_id=$1 AND u.status<>'retired' AND i.status='active' ORDER BY i.name, u.size NULLS LAST, u.code`, [t.id]),
      blocks: await rows<any>(c, `SELECT r.unit_id, to_char(r.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(r.blocked_until, 'YYYY-MM-DD') AS blocked_until, to_char(o.ends_on, 'YYYY-MM-DD') AS ends_on, o.id AS order_id, o.code, o.status, o.customer_label
          FROM rental_order_units r JOIN rental_orders o ON o.id=r.order_id AND o.tenant_id=r.tenant_id WHERE r.tenant_id=$1 AND r.active AND (daterange(r.starts_on, r.blocked_until, '[]') && daterange($2::date, $3::date, '[]') OR (o.status='out' AND r.starts_on <= $3::date))`, [t.id, q.from, to]) }));
  });

  /* ---------------- rentals ---------------- */
  const rentalIn = z.object({ unit_ids: z.array(uuid).min(1).max(30), starts_on: day, ends_on: day, fitting_on: day.nullish(), discount: z.coerce.number().min(0).max(1e8).default(0),
    customer_id: uuid.nullish(), customer_label: z.string().trim().min(2).max(80), phone, notes: optText(1000), branch_id: uuid.optional() });
  app.post('/rental/quote', { preHandler: need('rental.book') }, async (req) => {
    const t = tenant(req); const b = rentalIn.partial({ customer_label: true }).parse(req.body);
    return withTenant(t.id, (c) => quote(c, rctx(req), b as any));
  });
  app.get('/rental/orders', { preHandler: need('rental.view') }, async (req) => {
    const t = tenant(req);
    const q = z.object({ status: z.enum(['open', 'request', 'reserved', 'out', 'late', 'returned', 'cancelled', 'all']).default('open'), q: optText(60) }).parse(req.query || {});
    const like = q.q ? `%${q.q.replace(/[%_\\]/g, (m) => '\\' + m)}%` : null;
    return withTenant(t.id, async (c) => ({ items: (await rows<any>(c, `SELECT id, code, customer_label, phone, status, to_char(starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ends_on, 'YYYY-MM-DD') AS ends_on, lines, total, paid, security_held - security_kept - security_returned AS security, source
        FROM rental_orders WHERE tenant_id=$1 AND ($5::uuid IS NULL OR branch_id=$5)
         AND ($2='all' OR status=$2 OR ($2='open' AND status IN ('request','reserved','out')) OR ($2='late' AND status='out' AND ends_on < $4::date))
         AND ($3::text IS NULL OR customer_label ILIKE $3 OR code ILIKE $3 OR phone ILIKE $3 OR lines::text ILIKE $3)
       ORDER BY CASE WHEN status IN ('request','reserved','out') THEN starts_on END ASC, starts_on DESC LIMIT 300`, [t.id, q.status, like, localDay(t.timezone), branchOf(req)]))
      .map((o) => ({ ...o, total: num(o.total), paid: num(o.paid), security: num(o.security), items: (o.lines || []).map((l: any) => `${l.name}${l.size ? ` (${l.size})` : ''}`).join('، '), late: o.status === 'out' && o.ends_on < localDay(t.timezone) })) }));
  });
  app.post('/rental/orders', { preHandler: need('rental.book') }, async (req, reply) => {
    const t = tenant(req); const b = rentalIn.parse(req.body); reply.code(201);
    const branch = b.branch_id ?? staff(req).branchIds[0] ?? (await withTenant(t.id, (c) => row<any>(c, `SELECT id FROM branches WHERE tenant_id=$1 ORDER BY is_main DESC LIMIT 1`, [t.id])))?.id;
    if (!branchAllowed(req, branch)) throw errors.forbidden('That branch is not yours');
    return withTenant(t.id, (c) => createRental(c, rctx(req), { ...b, branch_id: branch }));
  });
  app.get('/rental/orders/:id', { preHandler: need('rental.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, (c) => orderView(c, t.id, id));
  });
  app.post('/rental/orders/:id/reserve', { preHandler: need('rental.book') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ unit_ids: z.array(uuid).min(1).max(30) }).parse(req.body);
    return withTenant(t.id, (c) => reserveRequest(c, rctx(req), id, b.unit_ids));
  });
  app.post('/rental/orders/:id/deposit', { preHandler: need('rental.book') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = payIn.parse(req.body);
    return withTenant(t.id, (c) => takeDeposit(c, rctx(req), id, b));
  });
  app.post('/rental/orders/:id/handover', { preHandler: [need('rental.handover'), need('pos.sell')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ register_id: uuid, rest: z.array(payIn).max(3).default([]), security: z.coerce.number().min(0).max(1e9), security_method: method.default('cash') }).parse(req.body);
    return withTenant(t.id, async (c) => { await notAStay(c, t.id, id); return handOver(c, rctx(req), await posCtx(app, c, req, b.register_id), id, b); });
  });
  app.post('/rental/orders/:id/return', { preHandler: need('rental.handover') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ register_id: uuid.nullish(), damage: z.coerce.number().min(0).max(1e9).default(0), damage_note: optText(300), waive_late: z.boolean().default(false), rest: z.array(payIn).max(3).default([]),
      back_method: method.optional(), conditions: z.record(z.string().uuid(), z.string().max(300)).default({}) }).parse(req.body);
    return withTenant(t.id, async (c) => { await notAStay(c, t.id, id); return takeBack(c, rctx(req), b.register_id ? await posCtx(app, c, req, b.register_id) : null, id, b); });
  });
  app.post('/rental/orders/:id/cancel', { preHandler: need('rental.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ reason: z.string().trim().min(2).max(300), refund: z.coerce.number().min(0).max(1e9).default(0), method: method.default('cash'), register_id: uuid.nullish() }).parse(req.body);
    return withTenant(t.id, async (c) => cancelRental(c, rctx(req), b.register_id ? await posCtx(app, c, req, b.register_id) : null, id, b));
  });
}

/* ================================================================ the customer's side */

const shop = (req: FastifyRequest): any => (req as any).shop;
const shopper = (req: FastifyRequest): any => (req as any).shopper;

export async function rentalShopRoutes(app: FastifyInstance) {
  const needRental = (req: FastifyRequest) => { if (!shop(req).modules.has('rental')) throw errors.notFound('Rental'); };
  /** The catalogue for days: each item with its photo, price, and the sizes that are free then. */
  app.get('/:slug/rental', async (req) => {
    needRental(req); const t = shop(req);
    const today = localDay(t.timezone);
    const q = z.object({ from: day.optional(), to: day.optional() }).parse(req.query || {});
    const from = q.from && q.from >= today ? q.from : addDays(today, 1); const to = q.to && q.to >= from ? q.to : addDays(from, 2);
    return withTenant(t.id, async (c) => {
      const units = await availability(c, t.id, { from, to });
      const items = await rows<any>(c, `SELECT id, name, category, description, pricing, price, security, photo_media_id FROM rental_items WHERE tenant_id=$1 AND status='active' AND online ORDER BY category NULLS LAST, sort, name`, [t.id]);
      return { from, to, items: items.map((i) => {
        const mine = units.filter((u) => u.item_id === i.id);
        return { id: i.id, name: i.name, category: i.category, description: i.description, pricing: i.pricing, price: num(i.price), security: num(i.security), photo_url: mediaUrl(i.photo_media_id, 'md'),
          free: mine.filter((u) => u.free).length, sizes: [...new Set(mine.filter((u) => u.free).map((u) => u.size).filter(Boolean))] };
      }) };
    });
  });
  /** «اطلب تأجير»: the shop picks the actual piece and confirms; the request itself keeps nothing. */
  app.post('/:slug/rental/request', { preHandler: shopperGuard(app) }, async (req, reply) => {
    needRental(req); const t = shop(req); const s = shopper(req);
    if (!(await hit(`rl:rntreq:${s.id}`, 8, 3600))) throw errors.rateLimited();
    const b = z.object({ item_id: uuid, size: optText(20), starts_on: day, ends_on: day, notes: optText(600) }).parse(req.body);
    if (b.starts_on < localDay(t.timezone) || b.ends_on < b.starts_on) throw errors.validation('Check the days', 'راجع الأيام');
    reply.code(201);
    return withTenant(t.id, async (c) => {
      const units = (await availability(c, t.id, { from: b.starts_on, to: b.ends_on, item_id: b.item_id })).filter((u) => u.free && (!b.size || u.size === b.size));
      if (!units.length) throw errors.conflict('Nothing free then', 'مفيش قطعة فاضية في الأيام دي — جرّب أيام تانية');
      const branch = (await row<any>(c, `SELECT id FROM branches WHERE tenant_id=$1 ORDER BY is_main DESC LIMIT 1`, [t.id]))!.id;
      const ctx: RentalCtx = { tenantId: t.id, actor: { type: 'customer', id: s.id, label: s.name }, userId: null, userLabel: s.name, timezone: t.timezone, settings: rentalSettings(t.settings) };
      const o = await createRental(c, ctx, { unit_ids: [units[0].id], starts_on: b.starts_on, ends_on: b.ends_on, customer_id: s.id, customer_label: s.name, phone: s.phone, notes: b.notes, status: 'request', source: 'online', branch_id: branch });
      await notify(c, t.id, { kind: 'rental_request', severity: 'info', title: `طلب تأجير: ${units[0].item}`, body: `${s.name} — من ${b.starts_on} لـ ${b.ends_on}`, link: `/rentals/${o.id}`, permission: 'rental.view', dedupeKey: `rntreq:${o.id}` });
      return { ok: true, code: o.code };
    });
  });
  app.get('/:slug/rental/mine', { preHandler: shopperGuard(app) }, async (req) => {
    needRental(req); const t = shop(req); const s = shopper(req);
    return withTenant(t.id, async (c) => ({ items: (await rows<any>(c, `SELECT id, code, status, to_char(starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ends_on, 'YYYY-MM-DD') AS ends_on, lines, total, paid FROM rental_orders WHERE tenant_id=$1 AND customer_id=$2 ORDER BY starts_on DESC LIMIT 20`, [t.id, s.id]))
      .map((o) => ({ ...o, total: num(o.total), paid: num(o.paid), items: (o.lines || []).map((l: any) => `${l.name}${l.size ? ` (${l.size})` : ''}`).join('، ') })) }));
  });
}
