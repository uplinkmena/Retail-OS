import { FastifyInstance, FastifyRequest } from 'fastify';
import { PoolClient } from 'pg';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, optText } from '../../platform/http';
import { branchAllowed, need, needModule, staff, tenant } from '../../platform/auth';
import { auditIn } from '../../platform/audit';
import { hit } from '../../platform/redis';
import { num } from '../inventory/service';
import { posCtx } from '../pos/routes';
import { shopperGuard } from '../orders/customer-auth';
import { notify } from '../messaging/service';
import { type ApCtx, ORIGINS, AP_DEFAULTS, apSettings, ensureSetup, findParts, alternatives, savePart, carsOf, carOut, carHistory, makeMechanic, sellParts, createRequest, moveRequest,
  customerByPhone, vehicleLabel, normNo } from './core';

/** The auto parts shop's doors: the finder, a part and its alternatives, customers' cars, mechanics, parts asked for — and the app. */

const uuid = z.string().uuid();
const method = z.enum(['cash', 'card', 'wallet', 'transfer', 'credit']);
const payments = z.array(z.object({ method, amount: z.coerce.number().positive().max(1e9), reference: optText(60) })).min(1).max(3);
const esc = (s: string) => `%${s.replace(/[%_\\]/g, (m) => '\\' + m)}%`;
const actx = (req: FastifyRequest): ApCtx => {
  const t = tenant(req); const s = staff(req);
  return { tenantId: t.id, actor: actorOf(req), userId: s?.id ?? null, userLabel: s?.name ?? 'النظام', timezone: t.timezone, country: (t as any).country || 'EG', modules: t.modules };
};
async function branchFor(c: PoolClient, req: FastifyRequest): Promise<string | null> {
  const b = staff(req).branchIds[0] ?? (await row<any>(c, `SELECT id FROM branches WHERE tenant_id=$1 ORDER BY is_main DESC LIMIT 1`, [tenant(req).id]))?.id ?? null;
  if (b && !branchAllowed(req, b)) throw errors.denied('That branch is not yours', 'الفرع ده مش من فروعك');
  return b;
}
/** The car list a screen picks from: makes, their models, each model's year ranges. */
async function vehicleTree(c: PoolClient, tenantId: string) {
  const vs = await rows<any>(c, `SELECT id, make, model, year_from, year_to, engine FROM ap_vehicles WHERE tenant_id=$1 AND status='active' ORDER BY make, model, year_from`, [tenantId]);
  const makes = new Map<string, Map<string, any[]>>();
  for (const v of vs) { const m = makes.get(v.make) || makes.set(v.make, new Map()).get(v.make)!; (m.get(v.model) || m.set(v.model, []).get(v.model)!).push({ ...v, label: vehicleLabel(v) }); }
  return [...makes].map(([make, models]) => ({ make, models: [...models].map(([model, ranges]) => ({ model, ranges })) }));
}

export async function autopartsRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('auto_parts'));

  /* ---------------- setup */
  app.get('/parts/setup', { preHandler: need('parts.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const settings = await ensureSetup(c, t.id, t.settings);
      const list = await row<any>(c, `SELECT discount_pct FROM price_lists WHERE tenant_id=$1 AND id=$2`, [t.id, settings.mechanic_list_id]);
      const mechanics = (await row<any>(c, `SELECT count(*)::int AS n FROM customers WHERE tenant_id=$1 AND price_list_id=$2`, [t.id, settings.mechanic_list_id]))!.n;
      const vehicles = await rows<any>(c, `SELECT ve.*, (SELECT count(*)::int FROM ap_fitments f WHERE f.tenant_id=ve.tenant_id AND f.vehicle_id=ve.id) AS parts FROM ap_vehicles ve WHERE ve.tenant_id=$1 AND ve.status='active' ORDER BY make, model, year_from`, [t.id]);
      return { settings: { ...settings, mechanic_pct: list?.discount_pct == null ? settings.mechanic_pct : num(list.discount_pct) }, defaults: AP_DEFAULTS, origins: ORIGINS, mechanics,
        vehicles: vehicles.map((v) => ({ ...v, label: vehicleLabel(v) })), tree: await vehicleTree(c, t.id) };
    });
  });
  app.put('/parts/settings', { preHandler: need('parts.manage') }, async (req) => {
    const t = tenant(req); const b = z.object({ mechanic_pct: z.coerce.number().min(0).max(60) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const s = await ensureSetup(c, t.id, t.settings);
      await c.query(`UPDATE price_lists SET discount_pct=$3 WHERE tenant_id=$1 AND id=$2`, [t.id, s.mechanic_list_id, b.mechanic_pct]);
      const out = { ...s, mechanic_pct: b.mechanic_pct };
      await c.query(`UPDATE tenants SET settings = jsonb_set(coalesce(settings,'{}'::jsonb), '{autoparts}', $2::jsonb, true) WHERE id=$1`, [t.id, JSON.stringify(out)]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'autoparts.settings', after: b });
      return { settings: out };
    });
  });
  const vehicleIn = z.object({ make: z.string().trim().min(1).max(40), model: z.string().trim().min(1).max(60), year_from: z.coerce.number().int().min(1950).max(2100),
    year_to: z.coerce.number().int().min(1950).max(2100), engine: optText(20), status: z.enum(['active', 'archived']).default('active') }).refine((v) => v.year_to >= v.year_from, 'year_to before year_from');
  app.post('/parts/vehicles', { preHandler: need('parts.manage') }, async (req, reply) => {
    const t = tenant(req); const b = vehicleIn.parse(req.body); reply.code(201);
    return withTenant(t.id, (c) => row(c, `INSERT INTO ap_vehicles (tenant_id, make, model, year_from, year_to, engine, sort) VALUES ($1,$2,$3,$4,$5,$6,999) RETURNING *`, [t.id, b.make, b.model, b.year_from, b.year_to, b.engine]));
  });
  app.put('/parts/vehicles/:id', { preHandler: need('parts.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = vehicleIn.parse(req.body);
    const r = await withTenant(t.id, (c) => row(c, `UPDATE ap_vehicles SET make=$3, model=$4, year_from=$5, year_to=$6, engine=$7, status=$8 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [t.id, id, b.make, b.model, b.year_from, b.year_to, b.engine, b.status]));
    if (!r) throw errors.notFound('Car');
    return r;
  });

  /* ---------------- the finder, and one part */
  app.get('/parts/find', { preHandler: need('parts.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ vehicle_id: uuid.optional(), q: z.string().trim().max(60).default(''), customer_id: uuid.optional() }).parse(req.query || {});
    return withTenant(t.id, async (c) => { await ensureSetup(c, t.id, t.settings); return { items: await findParts(c, actx(req), q) }; });
  });
  app.get('/parts/catalog', { preHandler: need('parts.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ q: z.string().trim().max(60).default(''), missing: z.enum(['numbers', 'fit']).optional() }).parse(req.query || {});
    return withTenant(t.id, async (c) => ({ items: (await rows<any>(c, `SELECT v.id AS variant_id, p.name, v.price, k.name AS category, ap.brand, coalesce(ap.origin,'other') AS origin, coalesce(ap.universal,false) AS universal,
          (SELECT count(*)::int FROM ap_part_numbers pn WHERE pn.tenant_id=v.tenant_id AND pn.variant_id=v.id) AS numbers,
          (SELECT count(*)::int FROM ap_fitments f WHERE f.tenant_id=v.tenant_id AND f.variant_id=v.id) AS fits
        FROM products p JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id LEFT JOIN categories k ON k.id=p.category_id AND k.tenant_id=p.tenant_id
        LEFT JOIN ap_parts ap ON ap.variant_id=v.id AND ap.tenant_id=v.tenant_id
       WHERE p.tenant_id=$1 AND p.status='active' AND p.kind='product' AND ($2 = '' OR p.name ILIKE $3 OR EXISTS (SELECT 1 FROM ap_part_numbers pn WHERE pn.tenant_id=v.tenant_id AND pn.variant_id=v.id AND pn.norm LIKE $4 || '%'))
       ORDER BY k.name NULLS LAST, p.name LIMIT 400`, [t.id, q.q, esc(q.q), normNo(q.q) || '~']))
      .map((x) => ({ ...x, price: num(x.price) })).filter((x) => !q.missing || (q.missing === 'numbers' ? !x.numbers : !x.fits && !x.universal)) }));
  });
  app.get('/parts/item/:id', { preHandler: need('parts.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const q = z.object({ customer_id: uuid.optional() }).parse(req.query || {});
    return withTenant(t.id, async (c) => {
      const out = await alternatives(c, actx(req), id, q.customer_id);
      const meta = await row<any>(c, `SELECT brand, origin, position, universal, notes FROM ap_parts WHERE tenant_id=$1 AND variant_id=$2`, [t.id, id]);
      const numbers = await rows<any>(c, `SELECT number, kind FROM ap_part_numbers WHERE tenant_id=$1 AND variant_id=$2 ORDER BY kind, number`, [t.id, id]);
      const fit = (await rows<any>(c, `SELECT vehicle_id FROM ap_fitments WHERE tenant_id=$1 AND variant_id=$2`, [t.id, id])).map((r) => r.vehicle_id);
      return { ...out, meta: meta || { brand: null, origin: 'other', position: null, universal: false, notes: null }, numbers, vehicle_ids: fit };
    });
  });
  app.put('/parts/item/:id', { preHandler: need('parts.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ brand: optText(60), origin: z.enum(ORIGINS), position: optText(40), universal: z.boolean().default(false), notes: optText(300),
      numbers: z.array(z.object({ number: z.string().trim().min(3).max(40), kind: z.enum(['oem', 'brand']).default('oem') })).max(30), vehicle_ids: z.array(uuid).max(300) }).parse(req.body);
    await withTenant(t.id, async (c) => {
      await savePart(c, actx(req), id, b);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'autoparts.part_saved', target: { type: 'variant', id, label: b.brand || '' }, after: { numbers: b.numbers.length, cars: b.vehicle_ids.length } });
    });
    return { ok: true };
  });

  /* ---------------- customers, mechanics, cars */
  app.get('/parts/customers', { preHandler: need('parts.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ q: z.string().trim().min(2).max(60) }).parse(req.query || {});
    const digits = q.q.replace(/\D/g, ''); const plate = q.q.replace(/\s/g, '');
    return withTenant(t.id, async (c) => {
      const s = await ensureSetup(c, t.id, t.settings);
      const list = await rows<any>(c, `SELECT DISTINCT cu.id, cu.name, cu.phone, cu.balance, cu.credit_limit, cu.price_list_id FROM customers cu LEFT JOIN ap_cars ca ON ca.customer_id=cu.id AND ca.tenant_id=cu.tenant_id AND ca.status='active'
          WHERE cu.tenant_id=$1 AND (cu.name ILIKE $2 OR ($3 <> '' AND length($3) >= 4 AND regexp_replace(coalesce(cu.phone,''),'\\D','','g') LIKE '%' || $3 || '%')
            OR replace(coalesce(ca.plate_letters,'') || coalesce(ca.plate_numbers,''),' ','') LIKE '%' || $4 || '%' OR upper(coalesce(ca.chassis,'')) LIKE '%' || upper($4) || '%')
          ORDER BY cu.name LIMIT 10`, [t.id, esc(q.q), digits, plate]);
      const out = [];
      for (const cu of list) out.push({ ...cu, balance: num(cu.balance), credit_limit: num(cu.credit_limit), mechanic: cu.price_list_id === s.mechanic_list_id, cars: await carsOf(c, t.id, cu.id) });
      return { items: out };
    });
  });
  app.get('/parts/customers/:id', { preHandler: need('parts.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const s = await ensureSetup(c, t.id, t.settings);
      const cu = await row<any>(c, `SELECT id, name, phone, balance, credit_limit, price_list_id FROM customers WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!cu) throw errors.notFound('Customer');
      return { ...cu, balance: num(cu.balance), credit_limit: num(cu.credit_limit), mechanic: cu.price_list_id === s.mechanic_list_id, cars: await carsOf(c, t.id, id) };
    });
  });
  app.post('/parts/customers', { preHandler: need('parts.sell') }, async (req, reply) => {
    const t = tenant(req); const b = z.object({ name: z.string().trim().min(2).max(80), phone: z.string().trim().min(6).max(30) }).parse(req.body); reply.code(201);
    return withTenant(t.id, async (c) => ({ id: await customerByPhone(c, actx(req), b.name, b.phone) }));
  });
  app.post('/parts/customers/:id/mechanic', { preHandler: [need('parts.manage'), need('customer.credit')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ on: z.boolean(), credit_limit: z.coerce.number().min(0).max(1e7).nullish() }).parse(req.body);
    return withTenant(t.id, async (c) => makeMechanic(c, actx(req), id, b.on, b.credit_limit ?? null, await ensureSetup(c, t.id, t.settings)));
  });
  const carIn = z.object({ customer_id: uuid, vehicle_id: uuid.nullish(), year: z.coerce.number().int().min(1950).max(2100).nullish(), plate_letters: optText(12), plate_numbers: optText(8),
    chassis: optText(30), color: optText(30), notes: optText(300) });
  app.post('/parts/cars', { preHandler: need('parts.sell') }, async (req, reply) => {
    const t = tenant(req); const b = carIn.parse(req.body); reply.code(201);
    return withTenant(t.id, async (c) => {
      if (!(await row(c, `SELECT 1 FROM customers WHERE tenant_id=$1 AND id=$2`, [t.id, b.customer_id]))) throw errors.notFound('Customer');
      const r = await row<any>(c, `INSERT INTO ap_cars (tenant_id, customer_id, vehicle_id, year, plate_letters, plate_numbers, chassis, color, notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [t.id, b.customer_id, b.vehicle_id ?? null, b.year ?? null, b.plate_letters, b.plate_numbers, b.chassis ? b.chassis.toUpperCase() : null, b.color, b.notes]);
      return (await carsOf(c, t.id, b.customer_id)).find((x) => x.id === r!.id);
    });
  });
  app.put('/parts/cars/:id', { preHandler: need('parts.sell') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = carIn.omit({ customer_id: true }).extend({ status: z.enum(['active', 'archived']).default('active') }).parse(req.body);
    const r = await withTenant(t.id, (c) => row(c, `UPDATE ap_cars SET vehicle_id=$3, year=$4, plate_letters=$5, plate_numbers=$6, chassis=$7, color=$8, notes=$9, status=$10 WHERE tenant_id=$1 AND id=$2 RETURNING id`,
      [t.id, id, b.vehicle_id ?? null, b.year ?? null, b.plate_letters, b.plate_numbers, b.chassis ? b.chassis.toUpperCase() : null, b.color, b.notes, b.status]));
    if (!r) throw errors.notFound('Car');
    return { ok: true };
  });
  app.get('/parts/cars', { preHandler: need('parts.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ q: z.string().trim().max(60).default('') }).parse(req.query || {});
    const plate = q.q.replace(/\s/g, ''); const digits = q.q.replace(/\D/g, '');
    return withTenant(t.id, async (c) => ({ items: (await rows<any>(c, `SELECT ca.*, ve.make, ve.model, ve.engine, cu.name AS customer_name, cu.phone AS customer_phone,
          (SELECT max(s.created_at) FROM ap_sale_cars sc JOIN sales s ON s.id=sc.sale_id AND s.tenant_id=sc.tenant_id WHERE sc.tenant_id=ca.tenant_id AND sc.car_id=ca.id) AS last_at
        FROM ap_cars ca JOIN customers cu ON cu.id=ca.customer_id AND cu.tenant_id=ca.tenant_id LEFT JOIN ap_vehicles ve ON ve.id=ca.vehicle_id AND ve.tenant_id=ca.tenant_id
       WHERE ca.tenant_id=$1 AND ca.status='active' AND ($2 = '' OR cu.name ILIKE $3 OR replace(coalesce(ca.plate_letters,'') || coalesce(ca.plate_numbers,''),' ','') LIKE '%' || $4 || '%'
          OR upper(coalesce(ca.chassis,'')) LIKE '%' || upper($4) || '%' OR ve.model ILIKE $3 OR ve.make ILIKE $3 OR ($5 <> '' AND length($5) >= 4 AND regexp_replace(coalesce(cu.phone,''),'\\D','','g') LIKE '%' || $5 || '%'))
       ORDER BY last_at DESC NULLS LAST, ca.created_at DESC LIMIT 100`, [t.id, q.q, esc(q.q), plate, digits]))
      .map((x) => ({ ...carOut(x), customer_name: x.customer_name, customer_phone: x.customer_phone, last_at: x.last_at })) }));
  });
  app.get('/parts/cars/:id', { preHandler: need('parts.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const car = await row<any>(c, `SELECT ca.*, ve.make, ve.model, ve.engine FROM ap_cars ca LEFT JOIN ap_vehicles ve ON ve.id=ca.vehicle_id AND ve.tenant_id=ca.tenant_id WHERE ca.tenant_id=$1 AND ca.id=$2`, [t.id, id]);
      if (!car) throw errors.notFound('Car');
      const s = await ensureSetup(c, t.id, t.settings);
      const cu = await row<any>(c, `SELECT id, name, phone, balance, credit_limit, price_list_id FROM customers WHERE tenant_id=$1 AND id=$2`, [t.id, car.customer_id]);
      return { car: carOut(car), customer: { ...cu, balance: num(cu.balance), credit_limit: num(cu.credit_limit), mechanic: cu.price_list_id === s.mechanic_list_id },
        history: await carHistory(c, t.id, id), requests: await rows<any>(c, `SELECT id, code, part_text, status, created_at FROM ap_requests WHERE tenant_id=$1 AND car_id=$2 ORDER BY created_at DESC LIMIT 20`, [t.id, id]) };
    });
  });

  /* ---------------- the counter's invoice */
  app.post('/parts/sell', { preHandler: [need('parts.sell'), need('pos.sell')] }, async (req) => {
    const t = tenant(req);
    const b = z.object({ register_id: uuid, lines: z.array(z.object({ variant_id: uuid, qty: z.coerce.number().positive().max(10000) })).min(1).max(100), customer_id: uuid.nullish(), car_id: uuid.nullish(), request_id: uuid.nullish(), payments }).parse(req.body);
    return withTenant(t.id, async (c) => ({ sale: await sellParts(c, actx(req), await posCtx(app, c, req, b.register_id), b) }));
  });

  /* ---------------- parts asked for */
  app.get('/parts/requests', { preHandler: need('parts.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ tab: z.enum(['open', 'done', 'cancelled']).default('open') }).parse(req.query || {});
    const where = q.tab === 'open' ? `r.status IN ('open','ordered','arrived')` : `r.status=$2`;
    return withTenant(t.id, async (c) => ({ items: (await rows<any>(c, `SELECT r.*, v.price, p.name AS item_name FROM ap_requests r LEFT JOIN product_variants v ON v.id=r.variant_id AND v.tenant_id=r.tenant_id LEFT JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
        WHERE r.tenant_id=$1 AND ${where} ORDER BY ${q.tab === 'open' ? `CASE r.status WHEN 'arrived' THEN 0 WHEN 'open' THEN 1 ELSE 2 END, r.created_at` : 'r.created_at DESC'} LIMIT 150`, q.tab === 'open' ? [t.id] : [t.id, q.tab]))
      .map((r) => ({ ...r, qty: num(r.qty), price: r.price == null ? null : num(r.price) })) }));
  });
  app.post('/parts/requests', { preHandler: need('parts.sell') }, async (req, reply) => {
    const t = tenant(req);
    const b = z.object({ customer_id: uuid.nullish(), customer_label: z.string().trim().min(2).max(80), phone: z.string().trim().max(30).nullish(), car_id: uuid.nullish(), vehicle_id: uuid.nullish(), vehicle_label: optText(80),
      part_text: z.string().trim().min(2).max(160), number: optText(40), variant_id: uuid.nullish(), qty: z.coerce.number().positive().max(1000).default(1), notes: optText(300) }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, async (c) => {
      const ctx = actx(req);
      const cid = b.customer_id ?? (b.phone ? await customerByPhone(c, ctx, b.customer_label, b.phone) : null);
      return createRequest(c, ctx, { ...b, customer_id: cid, source: 'counter', branch_id: await branchFor(c, req) });
    });
  });
  for (const to of ['ordered', 'arrived', 'cancelled'] as const) {
    app.post(`/parts/requests/:id/${to === 'cancelled' ? 'cancel' : to}`, { preHandler: need('parts.sell') }, async (req) => {
      const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ variant_id: uuid.nullish() }).parse(req.body || {});
      return withTenant(t.id, (c) => moveRequest(c, actx(req), id, to, b.variant_id ?? null));
    });
  }

  /* ---------------- the shop's day */
  app.get('/parts/home', { preHandler: need('parts.view') }, async (req) => {
    const t = tenant(req); const today = new Date().toLocaleDateString('en-CA', { timeZone: t.timezone });
    return withTenant(t.id, async (c) => {
      await ensureSetup(c, t.id, t.settings);
      const reqs = (await rows<any>(c, `SELECT id, code, customer_label, phone, vehicle_label, part_text, status, created_at, arrived_at FROM ap_requests WHERE tenant_id=$1 AND status IN ('open','ordered','arrived') ORDER BY CASE status WHEN 'arrived' THEN 0 WHEN 'open' THEN 1 ELSE 2 END, created_at LIMIT 40`, [t.id]));
      const asked = await rows<any>(c, `SELECT coalesce(vehicle_label,'—') AS label, count(*)::int AS n FROM ap_requests WHERE tenant_id=$1 AND created_at > now() - interval '30 days' GROUP BY 1 ORDER BY 2 DESC LIMIT 8`, [t.id]);
      // what sells and is about to run out: last 30 days' quantity against what is free now
      const fast = await rows<any>(c, `SELECT v.id AS variant_id, p.name, sum(sl.qty) AS sold, (SELECT coalesce(sum(s.on_hand - s.reserved),0) FROM stock_levels s WHERE s.tenant_id=v.tenant_id AND s.variant_id=v.id) AS free
          FROM sale_lines sl JOIN sales sa ON sa.id=sl.sale_id AND sa.tenant_id=sl.tenant_id JOIN product_variants v ON v.id=sl.variant_id AND v.tenant_id=sl.tenant_id JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
         WHERE sl.tenant_id=$1 AND sa.created_at > now() - interval '30 days' AND p.track_inventory GROUP BY v.id, p.name HAVING sum(sl.qty) > 0 ORDER BY sum(sl.qty) DESC LIMIT 40`, [t.id]);
      const low = fast.map((x) => ({ ...x, sold: num(x.sold), free: num(x.free) })).filter((x) => x.free < Math.max(2, x.sold / 4)).slice(0, 8);
      const day = await row<any>(c, `SELECT count(*)::int AS n, coalesce(sum(s.total),0) AS total FROM sales s WHERE s.tenant_id=$1 AND (s.created_at AT TIME ZONE $3)::date=$2::date AND s.status='completed'`, [t.id, today, t.timezone]).catch(() => ({ n: 0, total: 0 }));
      const cars = (await row<any>(c, `SELECT count(*)::int AS n FROM ap_sale_cars sc JOIN sales s ON s.id=sc.sale_id AND s.tenant_id=sc.tenant_id WHERE sc.tenant_id=$1 AND (s.created_at AT TIME ZONE $3)::date=$2::date`, [t.id, today, t.timezone]))?.n ?? 0;
      return { today, requests: reqs, asked, low, counts: { arrived: reqs.filter((r) => r.status === 'arrived').length, open: reqs.filter((r) => r.status === 'open').length,
        ordered: reqs.filter((r) => r.status === 'ordered').length, sales: day?.n ?? 0, total: num(day?.total), cars } };
    });
  });
}

/* ================================================================ the customer's side */

const shop = (req: FastifyRequest): any => (req as any).shop;
const shopper = (req: FastifyRequest): any => (req as any).shopper;

export async function autopartsShopRoutes(app: FastifyInstance) {
  const needParts = (req: FastifyRequest) => { if (!shop(req).modules.has('auto_parts')) throw errors.notFound('Parts'); };
  const sctx = (t: any): ApCtx => ({ tenantId: t.id, actor: { type: 'customer', id: null, label: 'app' } as any, userId: null, userLabel: 'التطبيق', timezone: t.timezone, country: t.country || 'EG', modules: t.modules });
  app.get('/:slug/parts/cars', async (req) => {
    needParts(req); const t = shop(req);
    return withTenant(t.id, async (c) => { await ensureSetup(c, t.id, t.settings); return { tree: await vehicleTree(c, t.id) }; });
  });
  /** What fits the car the customer picked, with its price and whether it is on the shelf now — not how many. */
  app.get('/:slug/parts', async (req) => {
    needParts(req); const t = shop(req); const q = z.object({ vehicle_id: uuid.optional(), q: z.string().trim().max(60).default('') }).parse(req.query || {});
    if (!(await hit(`rl:parts:${req.ip}`, 120, 60))) throw errors.rateLimited();
    return withTenant(t.id, async (c) => ({ items: (await findParts(c, sctx(t), { ...q, limit: 80 })).filter((x) => !q.vehicle_id || x.fits !== 'no')
      .map((x) => ({ variant_id: x.variant_id, name: x.name, category: x.category, brand: x.brand, origin: x.origin, position: x.position, price: x.price, available: x.free === null || x.free > 0, fits: x.fits })) }));
  });
  app.post('/:slug/parts/request', { preHandler: shopperGuard(app) }, async (req, reply) => {
    needParts(req); const t = shop(req); const s = shopper(req);
    if (!(await hit(`rl:partreq:${s.id}`, 10, 3600))) throw errors.rateLimited();
    const b = z.object({ vehicle_id: uuid.nullish(), year: z.coerce.number().int().min(1950).max(2100).nullish(), variant_id: uuid.nullish(), part_text: z.string().trim().min(2).max(160), notes: optText(300) }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, async (c) => {
      const ve = b.vehicle_id ? await row<any>(c, `SELECT * FROM ap_vehicles WHERE tenant_id=$1 AND id=$2`, [t.id, b.vehicle_id]) : null;
      const r = await createRequest(c, sctx(t), { customer_id: s.id, customer_label: s.name, phone: s.phone, vehicle_id: ve?.id ?? null, vehicle_label: ve ? vehicleLabel(ve, b.year ?? null) : null,
        part_text: b.part_text, variant_id: b.variant_id ?? null, source: 'online', notes: b.notes });
      await notify(c, t.id, { kind: 'part_request', severity: 'info', title: `طلب قطعة: ${b.part_text}`, body: `${s.name}${ve ? ` — ${vehicleLabel(ve, b.year ?? null)}` : ''}`, link: '/parts/requests', permission: 'parts.view', dedupeKey: `apreq:${r.id}` });
      return { ok: true, code: r.code };
    });
  });
  app.get('/:slug/parts/mine', { preHandler: shopperGuard(app) }, async (req) => {
    needParts(req); const t = shop(req); const s = shopper(req);
    return withTenant(t.id, async (c) => ({ items: await rows<any>(c, `SELECT code, part_text, vehicle_label, status, created_at, arrived_at FROM ap_requests WHERE tenant_id=$1 AND customer_id=$2 ORDER BY created_at DESC LIMIT 30`, [t.id, s.id]),
      cars: (await carsOf(c, t.id, s.id)) }));
  });
}
