import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, optText } from '../../platform/http';
import { branchAllowed, can, need, needAny, needModule, staff, tenant } from '../../platform/auth';
import { auditIn } from '../../platform/audit';
import { num } from '../inventory/service';
import { type BtCtx, KINDS, STARTER, PREP, breakdownOut, createBreakdown, mainWarehouse, plansOut, priceList, recordWaste, setPrices, starter, voidBreakdown } from './core';

/** The butcher's doors: the day, the prices of the day and the shop's price board, breakdowns, tonight's waste, and setup. */

const uuid = z.string().uuid();
const bctx = (req: FastifyRequest): BtCtx => {
  const t = tenant(req); const s = staff(req);
  return { tenantId: t.id, actor: actorOf(req), userId: s?.id ?? null, userLabel: s?.name ?? 'النظام', timezone: t.timezone, settings: t.settings, modules: t.modules };
};
function branchOf(req: FastifyRequest, wanted?: string | null): string | null {
  const s = staff(req);
  const id = wanted || s.branchIds[0] || null;
  if (id && !s.allBranches && !branchAllowed(req, id)) throw errors.denied('That branch is not yours', 'الفرع ده مش من فروعك');
  return id;
}

export async function butcheryRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('butchery'));

  /** The shop's day: what sold by the kilo, today's breakdowns and waste, prices changed today, cuts running low. */
  app.get('/butchery/today', { preHandler: need('butcher.view') }, async (req) => {
    const t = tenant(req); const today = new Date().toLocaleDateString('en-CA', { timeZone: t.timezone });
    return withTenant(t.id, async (c) => {
      const day = await row<any>(c, `SELECT count(*)::int AS n, coalesce(sum(s.total),0) AS total FROM sales s WHERE s.tenant_id=$1 AND (s.created_at AT TIME ZONE $3)::date=$2::date AND s.status='completed'`, [t.id, today, t.timezone]);
      const sold = await rows<any>(c, `SELECT p.name, cat.name AS category, round(sum(sl.qty), 3) AS kg, round(sum(sl.total), 2) AS total
          FROM sale_lines sl JOIN sales s ON s.id=sl.sale_id AND s.tenant_id=sl.tenant_id JOIN product_variants v ON v.id=sl.variant_id AND v.tenant_id=sl.tenant_id
          JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id LEFT JOIN categories cat ON cat.id=p.category_id AND cat.tenant_id=p.tenant_id
         WHERE sl.tenant_id=$1 AND s.status='completed' AND (s.created_at AT TIME ZONE $3)::date=$2::date AND (p.sold_by_weight OR u.kind='weight')
         GROUP BY p.name, cat.name ORDER BY sum(sl.qty) DESC LIMIT 12`, [t.id, today, t.timezone]).catch(() => []);
      const bds = await rows<any>(c, `SELECT * FROM bt_breakdowns WHERE tenant_id=$1 AND status='posted' AND (created_at AT TIME ZONE $3)::date=$2::date ORDER BY created_at DESC`, [t.id, today, t.timezone]);
      const waste = await row<any>(c, `SELECT coalesce(round(sum(-m.qty), 3), 0) AS kg, coalesce(round(sum(-m.qty * coalesce(m.unit_cost, 0)), 2), 0) AS cost
          FROM stock_moves m
         WHERE m.tenant_id=$1 AND m.reason='expired' AND m.doc_type='adjustment' AND (m.at AT TIME ZONE $3)::date=$2::date`, [t.id, today, t.timezone]).catch(() => ({ kg: 0, cost: 0 }));
      const changed = (await row<any>(c, `SELECT count(DISTINCT variant_id)::int AS n FROM bt_prices WHERE tenant_id=$1 AND (at AT TIME ZONE $3)::date=$2::date`, [t.id, today, t.timezone]))!.n;
      const prices = await priceList(c, t.id);
      const canCost = can(req, 'product.cost');
      const low = prices.filter((p) => p.on_hand < 3).slice(0, 8).map((p) => ({ variant_id: p.variant_id, name: p.name, on_hand: p.on_hand }));
      return { today, counts: { sales: day?.n ?? 0, total: num(day?.total), kg: Math.round(sold.reduce((s, x) => s + num(x.kg), 0) * 1000) / 1000, breakdowns: bds.length, prices_changed: changed, waste_kg: num(waste?.kg), waste_cost: canCost ? num(waste?.cost) : null },
        sold: sold.map((x) => ({ ...x, kg: num(x.kg), total: num(x.total) })), breakdowns: bds.map(breakdownOut).map((b) => (canCost ? b : { ...b, cost: null, cost_kg: null, margin: null, outputs: b.outputs.map((o: any) => ({ ...o, cost: null, cost_kg: null, margin_pct: null })) })),
        prices: prices.slice(0, 40).map((p) => ({ variant_id: p.variant_id, name: p.name, category: p.category, price: p.price, unit: p.unit, last: p.last })), low, priced: prices.filter((p) => p.price > 0).length, products: prices.length };
    });
  });

  /* ---------------- the prices of the day */
  app.get('/butchery/prices', { preHandler: needAny('butcher.view', 'butcher.price') }, async (req) => {
    const t = tenant(req); const q = z.object({ all: z.coerce.boolean().default(false) }).parse(req.query || {});
    const canCost = can(req, 'product.cost');
    return withTenant(t.id, async (c) => ({ items: (await priceList(c, t.id, q)).map((p) => (canCost ? p : { ...p, cost_kg: null, margin_pct: null })) }));
  });
  app.put('/butchery/prices', { preHandler: need('butcher.price') }, async (req) => {
    const t = tenant(req);
    const b = z.object({ items: z.array(z.object({ variant_id: uuid, price: z.coerce.number().min(0).max(1e6) })).min(1).max(500) }).parse(req.body);
    return withTenant(t.id, (c) => setPrices(c, bctx(req), b.items));
  });
  /** The price book: every change, newest first. */
  app.get('/butchery/prices/history', { preHandler: need('butcher.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ variant_id: uuid.optional() }).parse(req.query || {});
    return withTenant(t.id, async (c) => ({ items: (await rows<any>(c, `SELECT bp.id, bp.variant_id, bp.old_price, bp.new_price, bp.by_label, bp.at, p.name
        FROM bt_prices bp JOIN product_variants v ON v.id=bp.variant_id AND v.tenant_id=bp.tenant_id JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
       WHERE bp.tenant_id=$1 AND ($2::uuid IS NULL OR bp.variant_id=$2) ORDER BY bp.at DESC, bp.id DESC LIMIT 200`, [t.id, q.variant_id ?? null])).map((x) => ({ ...x, old_price: x.old_price == null ? null : num(x.old_price), new_price: num(x.new_price) })) }));
  });

  /* ---------------- breakdowns */
  app.get('/butchery/breakdowns', { preHandler: need('butcher.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ days: z.coerce.number().int().min(1).max(366).default(30) }).parse(req.query || {});
    const canCost = can(req, 'product.cost');
    return withTenant(t.id, async (c) => {
      const list = (await rows<any>(c, `SELECT * FROM bt_breakdowns WHERE tenant_id=$1 AND created_at > now() - make_interval(days => $2) ORDER BY created_at DESC LIMIT 300`, [t.id, q.days])).map(breakdownOut);
      return { items: canCost ? list : list.map((b) => ({ ...b, cost: null, cost_kg: null, margin: null, outputs: b.outputs.map((o: any) => ({ ...o, cost: null, cost_kg: null, margin_pct: null })) })) };
    });
  });
  app.get('/butchery/breakdowns/:id', { preHandler: need('butcher.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const b = await row<any>(c, `SELECT * FROM bt_breakdowns WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!b) throw errors.notFound('Breakdown');
      return breakdownOut(b);
    });
  });
  app.post('/butchery/breakdowns', { preHandler: need('butcher.work') }, async (req, reply) => {
    const t = tenant(req);
    const b = z.object({
      branch_id: uuid.nullish(), plan_id: uuid.nullish(), source: z.string().trim().min(2).max(120), supplier_id: uuid.nullish(), input_variant_id: uuid.nullish(),
      heads: z.coerce.number().int().min(1).max(10000).default(1), weight: z.coerce.number().positive().max(100000), cost: z.coerce.number().min(0).max(1e9).nullish(),
      // a cut with no price today can be priced right here (it becomes today's price, like «أسعار النهارده»)
      outputs: z.array(z.object({ variant_id: uuid, weight: z.coerce.number().min(0).max(100000), price: z.coerce.number().positive().max(1e6).nullish() })).min(1).max(60), notes: optText(300),
    }).parse(req.body);
    const priced = b.outputs.filter((o) => o.price && o.weight > 0).map((o) => ({ variant_id: o.variant_id, price: o.price! }));
    if (priced.length && !can(req, 'butcher.price')) throw errors.denied('Pricing needs butcher.price', 'كتابة الأسعار محتاجة صلاحية الأسعار. سيب السعر فاضي أو اطلب من المالك');
    reply.code(201);
    return withTenant(t.id, async (c) => {
      if (priced.length) await setPrices(c, bctx(req), priced);
      return createBreakdown(c, bctx(req), { ...b, outputs: b.outputs.map((o) => ({ variant_id: o.variant_id, weight: o.weight })), branch_id: branchOf(req, b.branch_id) });
    });
  });
  app.post('/butchery/breakdowns/:id/void', { preHandler: need('butcher.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ reason: z.string().trim().min(3).max(200) }).parse(req.body);
    return withTenant(t.id, (c) => voidBreakdown(c, bctx(req), id, b.reason));
  });

  /* ---------------- tonight's waste */
  /** What could be written off: every cut in stock at the branch, with its stock and cost. */
  app.get('/butchery/waste', { preHandler: need('butcher.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const wh = await mainWarehouse(c, t.id, branchOf(req, null));
      return { items: (await rows<any>(c, `SELECT v.id AS variant_id, p.name || coalesce(' — ' || nullif(v.name, ''), '') AS name, sl.on_hand, u.symbol AS unit
          FROM stock_levels sl JOIN product_variants v ON v.id=sl.variant_id AND v.tenant_id=sl.tenant_id JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id
         WHERE sl.tenant_id=$1 AND sl.warehouse_id=$2 AND sl.on_hand > 0 AND (p.sold_by_weight OR u.kind='weight') ORDER BY p.name`, [t.id, wh])).map((x) => ({ ...x, on_hand: num(x.on_hand) })) };
    });
  });
  app.post('/butchery/waste', { preHandler: need('butcher.work') }, async (req) => {
    const t = tenant(req);
    const b = z.object({ branch_id: uuid.nullish(), items: z.array(z.object({ variant_id: uuid, qty: z.coerce.number().positive().max(100000) })).min(1).max(200), reason: optText(200) }).parse(req.body);
    return withTenant(t.id, (c) => recordWaste(c, bctx(req), { ...b, branch_id: branchOf(req, b.branch_id) }));
  });

  /* ---------------- setup */
  app.get('/butchery/setup', { preHandler: need('butcher.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const groups = t.modules.has('modifiers') ? await rows<any>(c, `SELECT g.id, g.name, (SELECT json_agg(json_build_object('id', o.id, 'name', o.name, 'price_delta', o.price_delta, 'is_default', o.is_default) ORDER BY o.sort) FROM modifier_options o WHERE o.tenant_id=g.tenant_id AND o.group_id=g.id AND o.status='active') AS options,
          (SELECT count(*)::int FROM product_modifier_groups pg WHERE pg.tenant_id=g.tenant_id AND pg.group_id=g.id) AS products
        FROM modifier_groups g WHERE g.tenant_id=$1 AND g.status='active' ORDER BY g.sort, g.created_at`, [t.id]) : [];
      const present = new Set((await rows<any>(c, `SELECT name FROM products WHERE tenant_id=$1 AND status<>'archived'`, [t.id])).map((x) => x.name));
      return { kinds: KINDS, plans: await plansOut(c, t.id), groups: groups.map((g) => ({ ...g, options: (g.options || []).map((o: any) => ({ ...o, price_delta: num(o.price_delta) })) })),
        starter: Object.entries(STARTER).map(([k, s]) => ({ kind: k, category: s.category, cuts: s.cuts.map(([n]) => n), have: s.cuts.filter(([n]) => present.has(n)).length, prep: s.prep, prep_options: PREP[s.prep] })) };
    });
  });
  app.post('/butchery/starter', { preHandler: need('butcher.manage') }, async (req) => {
    const t = tenant(req); const b = z.object({ kinds: z.array(z.enum(['beef', 'lamb', 'poultry', 'fish'])).min(1).max(4) }).parse(req.body);
    return withTenant(t.id, (c) => starter(c, bctx(req), [...new Set(b.kinds)]));
  });
  const planIn = z.object({ name: z.string().trim().min(2).max(60), kind: z.enum(['beef', 'lamb', 'poultry', 'fish', 'other']).default('other'),
    lines: z.array(z.object({ variant_id: uuid, pct: z.coerce.number().min(0).max(100) })).min(1).max(40) });
  app.post('/butchery/plans', { preHandler: need('butcher.manage') }, async (req, reply) => {
    const t = tenant(req); const b = planIn.parse(req.body); reply.code(201);
    return withTenant(t.id, async (c) => {
      const p = await row<any>(c, `INSERT INTO bt_plans (tenant_id, name, kind, lines) VALUES ($1,$2,$3,$4) RETURNING id`, [t.id, b.name, b.kind, JSON.stringify(b.lines)]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'butchery.plan_created', target: { type: 'bt_plan', id: p!.id, label: b.name } });
      return { id: p!.id };
    });
  });
  app.put('/butchery/plans/:id', { preHandler: need('butcher.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = planIn.extend({ status: z.enum(['active', 'archived']).default('active') }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const p = await row<any>(c, `UPDATE bt_plans SET name=$3, kind=$4, lines=$5, status=$6 WHERE tenant_id=$1 AND id=$2 RETURNING id`, [t.id, id, b.name, b.kind, JSON.stringify(b.lines), b.status]);
      if (!p) throw errors.notFound('Plan');
      return { id };
    });
  });
}
