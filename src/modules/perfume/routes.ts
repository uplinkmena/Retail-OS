import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, optText, phone } from '../../platform/http';
import { need, needModule, staff, tenant } from '../../platform/auth';
import { auditIn } from '../../platform/audit';
import { hit } from '../../platform/redis';
import { num, invSettings } from '../inventory/service';
import { m2 } from '../pos/service';
import { posCtx } from '../pos/routes';
import { nextCounter } from '../catalog/service';
import { shopperGuard } from '../orders/customer-auth';
import { notify } from '../messaging/service';
import { type PerfumeCtx, perfumeSettings, PERFUME_DEFAULTS, FAMILIES, ensureSetup, stockItem, quoteMix, sellMixes, history } from './core';

/** The perfume shop's doors: scents, sizes and strengths, the mixing counter, a customer's mixes — and the app. */

const uuid = z.string().uuid();
const method = z.enum(['cash', 'card', 'wallet', 'transfer', 'credit']);
const mixIn = z.object({ scent_id: uuid, size_id: uuid, level_id: uuid, refill: z.boolean().default(false), request_id: uuid.nullish(), notes: optText(200) });
const pctx = (req: FastifyRequest, settings = perfumeSettings(tenant(req).settings)): PerfumeCtx => {
  const t = tenant(req); const s = staff(req);
  return { tenantId: t.id, actor: actorOf(req), userId: s?.id ?? null, userLabel: s?.name ?? 'النظام', timezone: t.timezone, settings, inv: invSettings(t.settings) };
};
const localDay = (tz: string) => new Date().toLocaleDateString('en-CA', { timeZone: tz });

export async function perfumeRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('perfume_bar'));

  /* ---------------- setup ---------------- */
  app.get('/perfume/setup', { preHandler: need('perfume.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const settings = await ensureSetup(c, t.id, t.settings);
      const onHand = `(SELECT coalesce(sum(sl.on_hand),0) FROM stock_levels sl WHERE sl.tenant_id=$1 AND sl.variant_id=%s)`;
      return {
        settings, defaults: PERFUME_DEFAULTS, families: FAMILIES,
        levels: (await rows<any>(c, `SELECT id, name, oil_pct, sort FROM perfume_levels WHERE tenant_id=$1 AND status='active' ORDER BY sort`, [t.id])).map((l) => ({ ...l, oil_pct: num(l.oil_pct) })),
        sizes: (await rows<any>(c, `SELECT s.id, s.ml, s.name, s.prices, s.sort, s.bottle_variant_id, ${onHand.replace('%s', 's.bottle_variant_id')} AS bottles FROM perfume_sizes s WHERE s.tenant_id=$1 AND s.status='active' ORDER BY s.ml`, [t.id]))
          .map((s) => ({ ...s, ml: num(s.ml), bottles: num(s.bottles) })),
        scents: (await rows<any>(c, `SELECT sc.*, ${onHand.replace('%s', 'sc.oil_variant_id')} AS oil_ml, v.cost AS oil_cost FROM perfume_scents sc LEFT JOIN product_variants v ON v.id=sc.oil_variant_id AND v.tenant_id=sc.tenant_id
            WHERE sc.tenant_id=$1 AND sc.status='active' ORDER BY sc.popular DESC, sc.sort, sc.name`, [t.id])).map((s) => ({ ...s, premium_pct: num(s.premium_pct), oil_ml: num(s.oil_ml), oil_cost: num(s.oil_cost) })),
        alcohol_ml: num((await row<any>(c, `SELECT ${onHand.replace('%s', '$2')} AS n`, [t.id, settings.alcohol_variant_id]))?.n),
      };
    });
  });
  app.put('/perfume/settings', { preHandler: need('perfume.manage') }, async (req) => {
    const t = tenant(req);
    const b = z.object({ fixative_per_100: z.coerce.number().min(0).max(20), refill_discount_pct: z.coerce.number().min(0).max(90), round_to: z.coerce.number().min(0).max(100) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const s = { ...perfumeSettings(t.settings), ...b };
      await c.query(`UPDATE tenants SET settings = jsonb_set(coalesce(settings,'{}'::jsonb), '{perfume}', $2::jsonb, true) WHERE id=$1`, [t.id, JSON.stringify(s)]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'perfume.settings', after: b });
      return { settings: s };
    });
  });
  const scentIn = z.object({ name: z.string().trim().min(2).max(60), inspired_by: optText(80), family: optText(30), gender: z.enum(['men', 'women', 'unisex']).default('unisex'), premium_pct: z.coerce.number().min(0).max(500).default(0),
    popular: z.boolean().default(false), notes: optText(400), online: z.boolean().default(true), oil_cost_per_ml: z.coerce.number().min(0).max(10000).nullish(), status: z.enum(['active', 'archived']).default('active') });
  app.post('/perfume/scents', { preHandler: need('perfume.manage') }, async (req, reply) => {
    const t = tenant(req); const b = scentIn.parse(req.body); reply.code(201);
    return withTenant(t.id, async (c) => {
      // every scent has its oil as a stock item, by the millilitre
      const oil = await stockItem(c, t.id, `زيت ${b.name}`, 'ml', 'زيوت عطرية', b.oil_cost_per_ml ?? 0);
      return row(c, `INSERT INTO perfume_scents (tenant_id, name, inspired_by, family, gender, oil_variant_id, premium_pct, popular, notes, online) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [t.id, b.name, b.inspired_by, b.family, b.gender, oil, b.premium_pct, b.popular, b.notes, b.online]);
    });
  });
  app.put('/perfume/scents/:id', { preHandler: need('perfume.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = scentIn.parse(req.body);
    return withTenant(t.id, async (c) => {
      const r = await row<any>(c, `UPDATE perfume_scents SET name=$3, inspired_by=$4, family=$5, gender=$6, premium_pct=$7, popular=$8, notes=$9, online=$10, status=$11 WHERE tenant_id=$1 AND id=$2 RETURNING *`,
        [t.id, id, b.name, b.inspired_by, b.family, b.gender, b.premium_pct, b.popular, b.notes, b.online, b.status]);
      if (!r) throw errors.notFound('Scent');
      if (b.oil_cost_per_ml != null && r.oil_variant_id) await c.query(`UPDATE product_variants SET cost=$3 WHERE tenant_id=$1 AND id=$2`, [t.id, r.oil_variant_id, b.oil_cost_per_ml]);
      return r;
    });
  });
  const levelIn = z.object({ name: z.string().trim().min(2).max(30), oil_pct: z.coerce.number().min(1).max(100), sort: z.coerce.number().int().default(0), status: z.enum(['active', 'archived']).default('active') });
  app.post('/perfume/levels', { preHandler: need('perfume.manage') }, async (req, reply) => {
    const t = tenant(req); const b = levelIn.parse(req.body); reply.code(201);
    return withTenant(t.id, (c) => row(c, `INSERT INTO perfume_levels (tenant_id, name, oil_pct, sort) VALUES ($1,$2,$3,$4) RETURNING *`, [t.id, b.name, b.oil_pct, b.sort]));
  });
  app.put('/perfume/levels/:id', { preHandler: need('perfume.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = levelIn.parse(req.body);
    const r = await withTenant(t.id, (c) => row(c, `UPDATE perfume_levels SET name=$3, oil_pct=$4, sort=$5, status=$6 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [t.id, id, b.name, b.oil_pct, b.sort, b.status]));
    if (!r) throw errors.notFound('Strength');
    return r;
  });
  const sizeIn = z.object({ ml: z.coerce.number().positive().max(5000), name: z.string().trim().min(1).max(40), prices: z.record(uuid, z.coerce.number().min(0).max(1e6)), bottle_cost: z.coerce.number().min(0).max(1e5).nullish(), status: z.enum(['active', 'archived']).default('active') });
  app.post('/perfume/sizes', { preHandler: need('perfume.manage') }, async (req, reply) => {
    const t = tenant(req); const b = sizeIn.parse(req.body); reply.code(201);
    return withTenant(t.id, async (c) => {
      const bottle = await stockItem(c, t.id, `إزازة ${b.ml} مل`, 'piece', 'إزايز وعلب', b.bottle_cost ?? 0);
      return row(c, `INSERT INTO perfume_sizes (tenant_id, ml, name, bottle_variant_id, prices, sort) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [t.id, b.ml, b.name, bottle, JSON.stringify(b.prices), Math.round(b.ml)]);
    });
  });
  app.put('/perfume/sizes/:id', { preHandler: need('perfume.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = sizeIn.parse(req.body);
    return withTenant(t.id, async (c) => {
      const r = await row<any>(c, `UPDATE perfume_sizes SET ml=$3, name=$4, prices=$5, status=$6 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [t.id, id, b.ml, b.name, JSON.stringify(b.prices), b.status]);
      if (!r) throw errors.notFound('Size');
      if (b.bottle_cost != null && r.bottle_variant_id) await c.query(`UPDATE product_variants SET cost=$3 WHERE tenant_id=$1 AND id=$2`, [t.id, r.bottle_variant_id, b.bottle_cost]);
      return r;
    });
  });

  /* ---------------- the counter ---------------- */
  app.post('/perfume/quote', { preHandler: need('perfume.mix') }, async (req) => {
    const t = tenant(req); const b = z.object({ items: z.array(mixIn).min(1).max(20) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const ctx = pctx(req, await ensureSetup(c, t.id, t.settings));
      const items = []; for (const it of b.items) items.push(await quoteMix(c, ctx, it));
      return { items, total: m2(items.reduce((n, q) => n + q.price, 0)) };
    });
  });
  app.post('/perfume/sell', { preHandler: [need('perfume.mix'), need('pos.sell')] }, async (req) => {
    const t = tenant(req);
    const b = z.object({ register_id: uuid, items: z.array(mixIn).min(1).max(20), customer_id: uuid.nullish(), customer_label: optText(80), phone,
      payments: z.array(z.object({ method, amount: z.coerce.number().positive().max(1e9), reference: optText(60) })).min(1).max(3) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const ctx = pctx(req, await ensureSetup(c, t.id, t.settings));
      return sellMixes(c, ctx, await posCtx(app, c, req, b.register_id), b);
    });
  });
  app.get('/perfume/customers/:id/history', { preHandler: need('perfume.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => ({ items: await history(c, t.id, id) }));
  });
  app.get('/perfume/requests', { preHandler: need('perfume.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({ items: (await rows<any>(c, `SELECT m.*, cu.phone AS customer_phone FROM perfume_mixes m LEFT JOIN customers cu ON cu.id=m.customer_id AND cu.tenant_id=m.tenant_id
        WHERE m.tenant_id=$1 AND m.status='request' ORDER BY m.created_at`, [t.id])).map((m) => ({ ...m, price: num(m.price), size_ml: num(m.size_ml) })) }));
  });
  app.post('/perfume/requests/:id/cancel', { preHandler: need('perfume.mix') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const r = await withTenant(t.id, (c) => row(c, `UPDATE perfume_mixes SET status='cancelled' WHERE tenant_id=$1 AND id=$2 AND status='request' RETURNING id`, [t.id, id]));
    if (!r) throw errors.state('Not waiting', 'الطلب ده مش مستني');
    return { ok: true };
  });

  /* ---------------- the shop's day ---------------- */
  app.get('/perfume/home', { preHandler: need('perfume.view') }, async (req) => {
    const t = tenant(req); const today = localDay(t.timezone);
    return withTenant(t.id, async (c) => {
      await ensureSetup(c, t.id, t.settings);
      const day = await row<any>(c, `SELECT count(*)::int AS n, coalesce(sum(price),0) AS revenue, coalesce(sum(cost),0) AS cost FROM perfume_mixes WHERE tenant_id=$1 AND status='made' AND (created_at AT TIME ZONE $3)::date = $2::date`, [t.id, today, t.timezone]);
      const top = await rows<any>(c, `SELECT scent_name AS name, count(*)::int AS n, coalesce(sum(price),0) AS revenue FROM perfume_mixes WHERE tenant_id=$1 AND status='made' AND created_at > now() - interval '30 days' GROUP BY 1 ORDER BY 2 DESC LIMIT 8`, [t.id]);
      const low = await rows<any>(c, `SELECT sc.id, sc.name, coalesce((SELECT sum(sl.on_hand) FROM stock_levels sl WHERE sl.tenant_id=sc.tenant_id AND sl.variant_id=sc.oil_variant_id),0) AS oil_ml
          FROM perfume_scents sc WHERE sc.tenant_id=$1 AND sc.status='active' ORDER BY 3 LIMIT 6`, [t.id]);
      const requests = await row<any>(c, `SELECT count(*)::int AS n FROM perfume_mixes WHERE tenant_id=$1 AND status='request'`, [t.id]);
      const recent = await rows<any>(c, `SELECT id, code, customer_label, scent_name, size_ml, level_name, refill, price, created_at FROM perfume_mixes WHERE tenant_id=$1 AND status='made' ORDER BY created_at DESC LIMIT 8`, [t.id]);
      return { today, mixes: day!.n, revenue: num(day!.revenue), profit: m2(num(day!.revenue) - num(day!.cost)), requests: requests!.n,
        top: top.map((x) => ({ ...x, revenue: num(x.revenue) })), low: low.filter((x) => num(x.oil_ml) < 100).map((x) => ({ ...x, oil_ml: num(x.oil_ml) })),
        recent: recent.map((x) => ({ ...x, price: num(x.price), size_ml: num(x.size_ml) })) };
    });
  });
}

/* ================================================================ the customer's side */

const shop = (req: FastifyRequest): any => (req as any).shop;
const shopper = (req: FastifyRequest): any => (req as any).shopper;

export async function perfumeShopRoutes(app: FastifyInstance) {
  const needPerfume = (req: FastifyRequest) => { if (!shop(req).modules.has('perfume_bar')) throw errors.notFound('Perfumes'); };
  /** The scents the shop shows, with their families, and the price of every size and strength. */
  app.get('/:slug/perfumes', async (req) => {
    needPerfume(req); const t = shop(req);
    return withTenant(t.id, async (c) => {
      const s = await ensureSetup(c, t.id, t.settings);
      const levels = (await rows<any>(c, `SELECT id, name, oil_pct FROM perfume_levels WHERE tenant_id=$1 AND status='active' ORDER BY sort`, [t.id])).map((l) => ({ ...l, oil_pct: num(l.oil_pct) }));
      const sizes = (await rows<any>(c, `SELECT id, ml, name, prices FROM perfume_sizes WHERE tenant_id=$1 AND status='active' ORDER BY ml`, [t.id])).map((x) => ({ ...x, ml: num(x.ml) }));
      const scents = (await rows<any>(c, `SELECT id, name, inspired_by, family, gender, premium_pct, popular, notes FROM perfume_scents WHERE tenant_id=$1 AND status='active' AND online ORDER BY popular DESC, sort, name`, [t.id]))
        .map((x) => ({ ...x, premium_pct: num(x.premium_pct) }));
      return { levels, sizes, scents, families: FAMILIES, refill_discount_pct: s.refill_discount_pct, round_to: s.round_to };
    });
  });
  app.get('/:slug/perfumes/mine', { preHandler: shopperGuard(app) }, async (req) => {
    needPerfume(req); const t = shop(req); const s = shopper(req);
    return withTenant(t.id, async (c) => ({ items: await history(c, t.id, s.id) }));
  });
  /** «جهّزوهالي»: the shop makes it and calls; nothing is charged until it is picked up. */
  app.post('/:slug/perfumes/request', { preHandler: shopperGuard(app) }, async (req, reply) => {
    needPerfume(req); const t = shop(req); const s = shopper(req);
    if (!(await hit(`rl:pfreq:${s.id}`, 10, 3600))) throw errors.rateLimited();
    const b = z.object({ scent_id: uuid, size_id: uuid, level_id: uuid, refill: z.boolean().default(false), notes: optText(200) }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, async (c) => {
      const settings = await ensureSetup(c, t.id, t.settings);
      const q = await quoteMix(c, { tenantId: t.id, settings }, b);
      const code = `P-${String(await nextCounter(c, t.id, 'perfume_mix')).padStart(5, '0')}`;
      const m = await row<any>(c, `INSERT INTO perfume_mixes (tenant_id, code, customer_id, customer_label, phone, status, source, scent_id, scent_name, size_id, size_ml, level_id, level_name, refill, price, notes)
          VALUES ($1,$2,$3,$4,$5,'request','online',$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`, [t.id, code, s.id, s.name, s.phone, q.scent.id, q.scent.name, q.size.id, q.size.ml, q.level.id, q.level.name, q.refill, q.price, b.notes]);
      await notify(c, t.id, { kind: 'perfume_request', severity: 'info', title: `طلب تركيبة: ${q.label}`, body: s.name, link: '/perfume', permission: 'perfume.view', dedupeKey: `pfreq:${m!.id}` });
      return { ok: true, code, price: q.price };
    });
  });
}
