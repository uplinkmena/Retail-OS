import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, optText } from '../../platform/http';
import { need, needAny, needModule, staff, tenant } from '../../platform/auth';
import { auditIn } from '../../platform/audit';
import { num } from '../inventory/service';
import { posCtx } from '../pos/routes';
import { nextCounter } from '../catalog/service';
import { type CtCtx, STARTER, convertQuote, createTrip, cutListQuote, cutOut, cutPrice, layoutSheets, moveTrip, quoteOut, saveCutList, saveQuote, saveSite, starter, statement, tripOut, volumeM3 } from './core';

/** Contractors' doors: the day, contractors and their sites, quotes, trips to the site — and the timber yard's cutting lists. */

const uuid = z.string().uuid();
const cctx = (req: FastifyRequest): CtCtx => {
  const t = tenant(req); const s = staff(req);
  return { tenantId: t.id, actor: actorOf(req), userId: s?.id ?? null, userLabel: s?.name ?? 'النظام', timezone: t.timezone, settings: t.settings, modules: t.modules };
};
const method = z.enum(['cash', 'card', 'wallet', 'transfer', 'credit']);
const payments = z.array(z.object({ method, amount: z.coerce.number().positive().max(1e9), reference: optText(60) })).min(1).max(3);
const quoteLine = z.object({ variant_id: uuid, pack_id: uuid.nullish(), qty: z.coerce.number().positive().max(1e7), unit_price: z.coerce.number().min(0).max(1e9).nullish(), spec: z.any().optional() });
const quoteIn = z.object({
  branch_id: uuid.nullish(), customer_id: uuid.nullish(), customer_label: z.string().trim().min(2).max(120), phone: optText(30), site_id: uuid.nullish(),
  lines: z.array(quoteLine).min(1).max(200), discount: z.coerce.number().min(0).max(1e9).default(0), delivery_fee: z.coerce.number().min(0).max(1e7).default(0),
  valid_days: z.coerce.number().int().min(1).max(90).default(7), notes: optText(500),
});
const tripIn = z.object({ scheduled_at: z.string().datetime({ offset: true }).nullish(), vehicle: optText(80), driver: optText(80), driver_phone: optText(30) });

export async function contractorsRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('contractors'));

  /** The day: quotes waiting for an answer, trips for today and tomorrow, contractors who owe the most. */
  app.get('/contractors/today', { preHandler: need('contractor.view') }, async (req) => {
    const t = tenant(req); const today = new Date().toLocaleDateString('en-CA', { timeZone: t.timezone });
    return withTenant(t.id, async (c) => {
      const quotes = (await rows<any>(c, `SELECT * FROM ct_quotes WHERE tenant_id=$1 AND status IN ('draft','sent') ORDER BY created_at DESC LIMIT 20`, [t.id])).map(quoteOut);
      const trips = (await rows<any>(c, `SELECT tr.*, st.name AS site_name FROM ct_trips tr LEFT JOIN ct_sites st ON st.id=tr.site_id AND st.tenant_id=tr.tenant_id
          WHERE tr.tenant_id=$1 AND tr.status IN ('scheduled','on_way') ORDER BY tr.scheduled_at NULLS LAST, tr.created_at LIMIT 30`, [t.id])).map(tripOut);
      const owing = await rows<any>(c, `SELECT cu.id, cu.name, cu.phone, x.balance FROM (SELECT customer_id, sum(amount) AS balance FROM customer_ledger WHERE tenant_id=$1 GROUP BY customer_id HAVING sum(amount) > 0) x
          JOIN customers cu ON cu.id=x.customer_id AND cu.tenant_id=$1 ORDER BY x.balance DESC LIMIT 8`, [t.id]).catch(() => []);
      const day = await row<any>(c, `SELECT count(*)::int AS n, coalesce(sum(s.total),0) AS total FROM sales s WHERE s.tenant_id=$1 AND (s.created_at AT TIME ZONE $3)::date=$2::date AND s.status='completed'`, [t.id, today, t.timezone]);
      const sites = (await row<any>(c, `SELECT count(*)::int AS n FROM ct_sites WHERE tenant_id=$1 AND status='active'`, [t.id]))!.n;
      const products = (await row<any>(c, `SELECT count(*)::int AS n FROM products WHERE tenant_id=$1 AND status='active'`, [t.id]))!.n;
      return { today, quotes, trips, owing: owing.map((o) => ({ ...o, balance: num(o.balance) })), counts: { sales: day?.n ?? 0, total: num(day?.total), open_quotes: quotes.length, quotes_value: quotes.reduce((s, q) => s + q.total, 0),
        trips_today: trips.filter((x) => x.scheduled_at && new Date(x.scheduled_at).toLocaleDateString('en-CA', { timeZone: t.timezone }) <= today).length, owing: owing.reduce((s, o) => s + num(o.balance), 0), sites }, products };
    });
  });

  /* ---------------- contractors and sites */
  /** Contractors: customers who buy on account or have a site; their balance and active sites. */
  app.get('/contractors', { preHandler: need('contractor.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ q: z.string().trim().max(60).default('') }).parse(req.query || {});
    const like = `%${q.q.replace(/[%_\\]/g, (m) => '\\' + m)}%`;
    return withTenant(t.id, async (c) => ({ items: (await rows<any>(c, `SELECT cu.id, cu.name, cu.phone, cu.credit_limit,
          (SELECT coalesce(sum(l.amount),0) FROM customer_ledger l WHERE l.tenant_id=cu.tenant_id AND l.customer_id=cu.id) AS balance,
          (SELECT count(*)::int FROM ct_sites st WHERE st.tenant_id=cu.tenant_id AND st.customer_id=cu.id AND st.status='active') AS sites,
          (SELECT max(s.created_at) FROM sales s WHERE s.tenant_id=cu.tenant_id AND s.customer_id=cu.id) AS last_at
        FROM customers cu WHERE cu.tenant_id=$1 AND ($2 = '' OR cu.name ILIKE $3 OR cu.phone ILIKE $3)
          AND (cu.credit_limit > 0 OR EXISTS (SELECT 1 FROM ct_sites st WHERE st.tenant_id=cu.tenant_id AND st.customer_id=cu.id) OR EXISTS (SELECT 1 FROM customer_ledger l WHERE l.tenant_id=cu.tenant_id AND l.customer_id=cu.id))
        ORDER BY last_at DESC NULLS LAST, cu.name LIMIT 100`, [t.id, q.q, like])).map((x) => ({ ...x, balance: num(x.balance), credit_limit: num(x.credit_limit) })) }));
  });
  app.get('/contractors/:id', { preHandler: need('contractor.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, (c) => statement(c, t.id, id));
  });
  /** A new contractor: a customer on account, with a credit limit. */
  app.post('/contractors', { preHandler: need('contractor.manage') }, async (req, reply) => {
    const t = tenant(req); const b = z.object({ name: z.string().trim().min(2).max(120), phone: optText(30), credit_limit: z.coerce.number().min(0).max(1e9).default(0) }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, async (c) => {
      const code = `CUS-${String(await nextCounter(c, t.id, 'customer')).padStart(6, '0')}`;
      const cu = await row<any>(c, `INSERT INTO customers (tenant_id, code, name, phone, credit_limit, status, created_by) VALUES ($1,$2,$3,$4,$5,'active',$6) RETURNING id`, [t.id, code, b.name, b.phone ?? null, b.credit_limit, staff(req).id]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'contractors.created', target: { type: 'customer', id: cu!.id, label: b.name } });
      return { id: cu!.id };
    });
  });
  const siteIn = z.object({ customer_id: uuid, name: z.string().trim().min(2).max(120), address: optText(300), map_url: optText(500), contact_name: optText(80), contact_phone: optText(30), notes: optText(300) });
  app.post('/contractors/sites', { preHandler: need('contractor.manage') }, async (req, reply) => {
    const t = tenant(req); const b = siteIn.parse(req.body); reply.code(201);
    return withTenant(t.id, (c) => saveSite(c, cctx(req), b));
  });
  app.put('/contractors/sites/:id', { preHandler: need('contractor.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = siteIn.extend({ status: z.enum(['active', 'closed']).optional() }).parse(req.body);
    return withTenant(t.id, (c) => saveSite(c, cctx(req), { ...b, id }));
  });

  /* ---------------- quotes */
  app.get('/contractors/quotes/list', { preHandler: need('contractor.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ status: z.enum(['open', 'converted', 'cancelled', 'all']).default('open') }).parse(req.query || {});
    const st = q.status === 'open' ? ['draft', 'sent'] : q.status === 'all' ? ['draft', 'sent', 'converted', 'cancelled'] : [q.status];
    return withTenant(t.id, async (c) => ({ items: (await rows<any>(c, `SELECT q.*, st.name AS site_name FROM ct_quotes q LEFT JOIN ct_sites st ON st.id=q.site_id AND st.tenant_id=q.tenant_id
        WHERE q.tenant_id=$1 AND q.status = ANY($2::text[]) ORDER BY q.created_at DESC LIMIT 200`, [t.id, st])).map(quoteOut) }));
  });
  app.get('/contractors/quotes/:id', { preHandler: need('contractor.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const q = await row<any>(c, `SELECT q.*, st.name AS site_name, st.address AS site_address, s.code AS sale_code FROM ct_quotes q LEFT JOIN ct_sites st ON st.id=q.site_id AND st.tenant_id=q.tenant_id
          LEFT JOIN sales s ON s.id=q.sale_id AND s.tenant_id=q.tenant_id WHERE q.tenant_id=$1 AND q.id=$2`, [t.id, id]);
      if (!q) throw errors.notFound('Quote');
      return quoteOut(q);
    });
  });
  /** What the quote would come to, without saving — the screen shows it while the lines are typed. */
  app.post('/contractors/quotes/price', { preHandler: need('quote.manage') }, async (req) => {
    const t = tenant(req); const b = quoteIn.partial({ customer_label: true }).parse(req.body);
    const { priceQuote } = await import('./core');
    return withTenant(t.id, async (c) => { const p = await priceQuote(c, cctx(req), b as any); return { ...p, total: Math.round((p.total + (b.delivery_fee || 0)) * 100) / 100 }; });
  });
  app.post('/contractors/quotes', { preHandler: need('quote.manage') }, async (req, reply) => {
    const t = tenant(req); const b = quoteIn.parse(req.body); reply.code(201);
    return withTenant(t.id, (c) => saveQuote(c, cctx(req), b));
  });
  app.put('/contractors/quotes/:id', { preHandler: need('quote.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = quoteIn.parse(req.body);
    return withTenant(t.id, (c) => saveQuote(c, cctx(req), { ...b, id }));
  });
  app.post('/contractors/quotes/:id/sent', { preHandler: need('quote.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => quoteOut(await row<any>(c, `UPDATE ct_quotes SET status='sent', sent_at=now() WHERE tenant_id=$1 AND id=$2 AND status IN ('draft','sent') RETURNING *`, [t.id, id])) || (() => { throw errors.state('Not open', 'العرض مش مفتوح'); })());
  });
  app.post('/contractors/quotes/:id/cancel', { preHandler: need('quote.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => quoteOut(await row<any>(c, `UPDATE ct_quotes SET status='cancelled' WHERE tenant_id=$1 AND id=$2 AND status IN ('draft','sent') RETURNING *`, [t.id, id])) || (() => { throw errors.state('Not open', 'العرض مش مفتوح'); })());
  });
  app.post('/contractors/quotes/:id/convert', { preHandler: [need('quote.manage'), needAny('pos.sell')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ register_id: uuid, payments, trip: tripIn.nullish() }).parse(req.body);
    return withTenant(t.id, async (c) => convertQuote(c, cctx(req), await posCtx(app, c, req, b.register_id), id, b));
  });

  /* ---------------- trips */
  app.get('/contractors/trips/list', { preHandler: need('contractor.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ status: z.enum(['open', 'delivered', 'cancelled']).default('open') }).parse(req.query || {});
    const st = q.status === 'open' ? ['scheduled', 'on_way'] : [q.status];
    return withTenant(t.id, async (c) => ({ items: (await rows<any>(c, `SELECT tr.*, st.name AS site_name, st.contact_name, st.contact_phone, st.map_url, s.code AS sale_code FROM ct_trips tr
        LEFT JOIN ct_sites st ON st.id=tr.site_id AND st.tenant_id=tr.tenant_id LEFT JOIN sales s ON s.id=tr.sale_id AND s.tenant_id=tr.tenant_id
       WHERE tr.tenant_id=$1 AND tr.status = ANY($2::text[]) ORDER BY ${q.status === 'open' ? 'tr.scheduled_at NULLS LAST, tr.created_at' : 'tr.created_at DESC'} LIMIT 200`, [t.id, st])).map(tripOut) }));
  });
  app.post('/contractors/trips', { preHandler: need('trip.manage') }, async (req, reply) => {
    const t = tenant(req);
    const b = tripIn.extend({ customer_id: uuid.nullish(), customer_label: optText(120), site_id: uuid.nullish(), address: optText(300), sale_id: uuid.nullish(),
      items: z.array(z.object({ name: z.string().trim().min(1).max(120), qty: z.coerce.number().min(0).max(1e7), unit: optText(30) })).max(60).default([]), fee: z.coerce.number().min(0).max(1e7).default(0), notes: optText(300) }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, (c) => createTrip(c, cctx(req), b));
  });
  app.post('/contractors/trips/:id/:to', { preHandler: need('trip.manage') }, async (req) => {
    const t = tenant(req); const p = z.object({ id: uuid, to: z.enum(['on_way', 'delivered', 'cancelled']) }).parse(req.params);
    const b = z.object({ received_by: optText(80) }).parse(req.body || {});
    return withTenant(t.id, (c) => moveTrip(c, cctx(req), p.id, p.to, b));
  });

  /* ---------------- setup */
  app.get('/contractors/setup', { preHandler: need('contractor.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const have = new Set((await rows<any>(c, `SELECT name FROM products WHERE tenant_id=$1 AND status<>'archived'`, [t.id])).map((x) => x.name));
      const kind = t.modules.has('timber') ? 'timber' : 'materials';
      return { kind, starter: STARTER[kind].map(([name, cat, unit, pack]) => ({ name, category: cat, unit, pack: pack ? { unit: pack[0], factor: pack[1] } : null, have: have.has(name) })) };
    });
  });
  app.post('/contractors/starter', { preHandler: need('contractor.manage') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, (c) => starter(c, cctx(req), t.modules.has('timber') ? 'timber' : 'materials'));
  });
}

/** The timber yard: the volume of sawn timber and cutting lists for sheets. */
export async function timberRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('timber'));
  /** What the yard sells by the sheet (cut lists) and by the cubic metre (the calculator), with their prices. */
  app.get('/timber/goods', { preHandler: need('timber.cut') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const list = await rows<any>(c, `SELECT v.id AS variant_id, p.id AS product_id, p.name, v.price, lower(u.code) AS unit, u.symbol AS unit_symbol
          FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id
         WHERE v.tenant_id=$1 AND p.status='active' AND lower(u.code) IN ('sheet','m3') ORDER BY p.name`, [t.id]);
      const all = list.map((x) => ({ ...x, price: num(x.price) }));
      return { sheets: all.filter((x) => x.unit === 'sheet'), woods: all.filter((x) => x.unit === 'm3') };
    });
  });
  app.post('/timber/volume', { preHandler: need('timber.cut') }, async (req) => {
    const b = z.object({ pieces: z.array(z.object({ l: z.coerce.number().min(0).max(10000), w: z.coerce.number().min(0).max(1000), t: z.coerce.number().min(0).max(1000), n: z.coerce.number().min(0).max(100000) })).min(1).max(100) }).parse(req.body);
    return { m3: volumeM3(b.pieces) };
  });
  const pieces = z.array(z.object({ label: z.string().trim().min(1).max(40), w: z.coerce.number().positive().max(1000), h: z.coerce.number().positive().max(1000), qty: z.coerce.number().int().min(1).max(500) })).min(1).max(100);
  /** The layout without saving, to draw while the pieces are typed. */
  app.post('/timber/layout', { preHandler: need('timber.cut') }, async (req) => {
    const t = tenant(req);
    const b = z.object({ sheet_w: z.coerce.number().positive().max(1000), sheet_h: z.coerce.number().positive().max(1000), kerf: z.coerce.number().min(0).max(2).default(0.4), pieces }).parse(req.body);
    const lay = layoutSheets(b.pieces, b.sheet_w, b.sheet_h, b.kerf);
    const price = await withTenant(t.id, async (c) => (await cutPrice(c, cctx(req))).price);
    return { ...lay, sheets_count: lay.sheets.length, cut_price: price, cut_total: Math.round(price * lay.cuts * 100) / 100 };
  });
  app.get('/timber/cut-lists', { preHandler: need('timber.cut') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({ items: (await rows<any>(c, `SELECT * FROM tm_cut_lists WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 100`, [t.id])).map(cutOut) }));
  });
  app.get('/timber/cut-lists/:id', { preHandler: need('timber.cut') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => { const x = await row<any>(c, `SELECT * FROM tm_cut_lists WHERE tenant_id=$1 AND id=$2`, [t.id, id]); if (!x) throw errors.notFound('Cutting list'); return cutOut(x); });
  });
  app.post('/timber/cut-lists', { preHandler: need('timber.cut') }, async (req, reply) => {
    const t = tenant(req);
    const b = z.object({ customer_id: uuid.nullish(), customer_label: z.string().trim().min(2).max(120), phone: optText(30), sheet_variant_id: uuid.nullish(), sheet_name: optText(80),
      sheet_w: z.coerce.number().positive().max(1000), sheet_h: z.coerce.number().positive().max(1000), kerf: z.coerce.number().min(0).max(2).default(0.4), pieces, notes: optText(300) }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, (c) => saveCutList(c, cctx(req), b));
  });
  app.post('/timber/cut-lists/:id/quote', { preHandler: [need('timber.cut'), need('quote.manage')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, (c) => cutListQuote(c, cctx(req), id));
  });
  app.post('/timber/cut-lists/:id/done', { preHandler: need('timber.cut') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => cutOut(await row<any>(c, `UPDATE tm_cut_lists SET status='cut' WHERE tenant_id=$1 AND id=$2 AND status='open' RETURNING *`, [t.id, id])) || (() => { throw errors.state('Not open', 'القايمة مش مفتوحة'); })());
  });
}
