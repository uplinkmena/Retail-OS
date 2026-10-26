import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, optText, phone } from '../../platform/http';
import { branchAllowed, need, needModule, staff, tenant } from '../../platform/auth';
import { auditIn } from '../../platform/audit';
import { num } from '../inventory/service';
import { m2 } from '../pos/service';
import { posCtx } from '../pos/routes';
import { nextCounter } from '../catalog/service';
import { type SupplyCtx, dayRuns, editRun, deliverRun, skipRun, takeReturns, statement } from './supply';

/** The bakery's doors: the supply accounts and their standing orders, each morning's sheets, the month's statement. */

const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const localDay = (tz: string, plus = 0) => { const [y, m, d] = new Date().toLocaleDateString('en-CA', { timeZone: tz }).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + plus)).toISOString().slice(0, 10); };
const sctx = (req: FastifyRequest): SupplyCtx => { const t = tenant(req); const s = staff(req); return { tenantId: t.id, actor: actorOf(req), userId: s?.id ?? null, userLabel: s?.name ?? 'النظام', timezone: t.timezone }; };
const branchOf = (req: FastifyRequest) => { const s = staff(req); return s.allBranches ? null : s.branchIds[0] ?? null; };
const weekQty = z.record(z.enum(['0', '1', '2', '3', '4', '5', '6']), z.coerce.number().min(0).max(100000));

export async function bakeryRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('bakery_supply'));

  /* ---------------- the bakery's morning ---------------- */
  app.get('/bakery/home', { preHandler: need('supply.view') }, async (req) => {
    const t = tenant(req); const br = branchOf(req); const today = localDay(t.timezone);
    return withTenant(t.id, async (c) => {
      const runs = await dayRuns(c, sctx(req), today, br);
      const supply = { accounts: runs.length, planned: runs.filter((r) => r.status === 'planned').length, delivered: runs.filter((r) => r.status === 'delivered').length,
        value: m2(runs.filter((r) => r.status !== 'skipped').reduce((n, r) => n + num(r.total), 0)) };
      const sales = await row<any>(c, `SELECT coalesce(sum(total),0) AS total, count(*)::int AS n FROM sales s WHERE tenant_id=$1 AND status='completed' AND kind='sale' AND ($3::uuid IS NULL OR branch_id=$3)
          AND (completed_at AT TIME ZONE $4)::date = $2::date AND NOT EXISTS (SELECT 1 FROM supply_runs r WHERE r.tenant_id=s.tenant_id AND r.sale_id=s.id)`, [t.id, today, br, t.timezone]);
      const orders = await row<any>(c, `SELECT count(*)::int AS n FROM orders WHERE tenant_id=$1 AND kind='custom' AND status NOT IN ('completed','cancelled') AND (due_at AT TIME ZONE $3)::date = $2::date`, [t.id, today, t.timezone]).catch(() => ({ n: 0 }));
      const owed = await row<any>(c, `SELECT coalesce(sum(cu.balance),0) AS owed, count(*) FILTER (WHERE cu.balance > 0)::int AS n FROM supply_accounts a JOIN customers cu ON cu.id=a.customer_id AND cu.tenant_id=a.tenant_id WHERE a.tenant_id=$1`, [t.id]);
      const routes = new Map<string, { route: string; count: number; value: number; delivered: number }>();
      for (const r of runs) { const k = r.route || 'بدون خط'; const x = routes.get(k) || { route: k, count: 0, value: 0, delivered: 0 }; x.count++; x.value = m2(x.value + num(r.total)); if (r.status === 'delivered') x.delivered++; routes.set(k, x); }
      return { today, supply, routes: [...routes.values()], sales: { total: num(sales!.total), count: sales!.n }, orders_today: orders?.n ?? 0, owed: { total: num(owed!.owed), accounts: owed!.n } };
    });
  });

  /* ---------------- accounts and standing orders ---------------- */
  app.get('/supply/accounts', { preHandler: need('supply.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({ items: (await rows<any>(c, `SELECT a.*, cu.name AS customer, cu.phone, cu.address, cu.balance, cu.credit_limit,
        (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'variant_id', l.variant_id, 'qty', l.qty, 'price', l.price, 'name', p.name || coalesce(' — ' || nullif(v.name, ''), ''), 'list_price', v.price) ORDER BY l.sort), '[]')
           FROM supply_lines l JOIN product_variants v ON v.id=l.variant_id AND v.tenant_id=l.tenant_id JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id WHERE l.tenant_id=a.tenant_id AND l.account_id=a.id) AS lines
        FROM supply_accounts a JOIN customers cu ON cu.id=a.customer_id AND cu.tenant_id=a.tenant_id WHERE a.tenant_id=$1 ORDER BY a.status, a.route NULLS LAST, a.sort, cu.name`, [t.id]))
      .map((a) => ({ ...a, balance: num(a.balance), credit_limit: num(a.credit_limit), discount_pct: num(a.discount_pct), lines: (a.lines || []).map((l: any) => ({ ...l, price: l.price == null ? null : num(l.price), list_price: num(l.list_price) })) })) }));
  });
  /** What can be supplied: the bakery's own sellable items. */
  app.get('/supply/products', { preHandler: need('supply.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({ items: (await rows<any>(c, `SELECT v.id AS variant_id, p.name || coalesce(' — ' || nullif(v.name, ''), '') AS name, v.price, u.symbol AS unit, c.name AS category
        FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id LEFT JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id LEFT JOIN categories c ON c.id=p.category_id AND c.tenant_id=p.tenant_id
       WHERE v.tenant_id=$1 AND v.status='active' AND p.status='active' AND p.kind='product' AND coalesce(p.sku, '') NOT LIKE '\\_\\_%' ORDER BY c.sort NULLS LAST, p.name LIMIT 500`, [t.id])).map((x) => ({ ...x, price: num(x.price) })) }));
  });
  const accountIn = z.object({
    customer_id: uuid.nullish(), name: z.string().trim().min(2).max(80).optional(), phone, address: optText(300), branch_id: uuid.optional(),
    route: optText(60), sort: z.coerce.number().int().default(0), deliver_at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullish(), discount_pct: z.coerce.number().min(0).max(100).default(0),
    takes_returns: z.boolean().default(true), credit_limit: z.coerce.number().min(0).max(1e9), notes: optText(600), status: z.enum(['active', 'paused']).default('active'),
  });
  app.post('/supply/accounts', { preHandler: need('supply.manage') }, async (req, reply) => {
    const t = tenant(req); const b = accountIn.parse(req.body); reply.code(201);
    const branch = b.branch_id ?? staff(req).branchIds[0] ?? (await withTenant(t.id, (c) => row<any>(c, `SELECT id FROM branches WHERE tenant_id=$1 ORDER BY is_main DESC LIMIT 1`, [t.id])))?.id;
    if (!branchAllowed(req, branch)) throw errors.denied('That branch is not yours', 'الفرع ده مش من فروعك');
    return withTenant(t.id, async (c) => {
      let customerId = b.customer_id ?? null;
      if (!customerId) {
        if (!b.name) throw errors.validation('Name the account', 'اكتب اسم المكان');
        const had = b.phone ? await row<any>(c, `SELECT id FROM customers WHERE tenant_id=$1 AND phone=$2`, [t.id, b.phone]) : null;
        customerId = had?.id ?? (await row<any>(c, `INSERT INTO customers (tenant_id, code, name, phone, address, kind, tags) VALUES ($1,$2,$3,$4,$5,'wholesale',$6) RETURNING id`,
          [t.id, `CUS-${String(await nextCounter(c, t.id, 'customer')).padStart(6, '0')}`, b.name, b.phone ?? null, b.address ?? null, ['توريد']]))!.id;
      }
      await c.query(`UPDATE customers SET credit_limit=$3, address=coalesce($4, address) WHERE tenant_id=$1 AND id=$2`, [t.id, customerId, b.credit_limit, b.address ?? null]);
      const a = await row<any>(c, `INSERT INTO supply_accounts (tenant_id, branch_id, customer_id, route, sort, deliver_at, discount_pct, takes_returns, notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
          ON CONFLICT (tenant_id, customer_id) DO NOTHING RETURNING *`, [t.id, branch, customerId, b.route, b.sort, b.deliver_at ?? null, b.discount_pct, b.takes_returns, b.notes]);
      if (!a) throw errors.conflict('Already a supply account', 'المكان ده عليه توريد بالفعل');
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'supply.account_created', target: { type: 'supply_account', id: a.id, label: b.name || '' } });
      return a;
    });
  });
  app.put('/supply/accounts/:id', { preHandler: need('supply.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = accountIn.parse(req.body);
    return withTenant(t.id, async (c) => {
      const a = await row<any>(c, `UPDATE supply_accounts SET route=$3, sort=$4, deliver_at=$5, discount_pct=$6, takes_returns=$7, notes=$8, status=$9 WHERE tenant_id=$1 AND id=$2 RETURNING *`,
        [t.id, id, b.route, b.sort, b.deliver_at ?? null, b.discount_pct, b.takes_returns, b.notes, b.status]);
      if (!a) throw errors.notFound('Account');
      await c.query(`UPDATE customers SET credit_limit=$3, address=coalesce($4, address), name=coalesce($5, name), phone=coalesce($6, phone) WHERE tenant_id=$1 AND id=$2`, [t.id, a.customer_id, b.credit_limit, b.address ?? null, b.name ?? null, b.phone ?? null]);
      return a;
    });
  });
  /** The standing order, replaced as a whole: per item, a quantity for each weekday, and maybe a contract price. */
  app.put('/supply/accounts/:id/lines', { preHandler: need('supply.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ lines: z.array(z.object({ variant_id: uuid, qty: weekQty, price: z.coerce.number().min(0).max(1e7).nullish() })).max(100) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      if (!(await row(c, `SELECT 1 FROM supply_accounts WHERE tenant_id=$1 AND id=$2`, [t.id, id]))) throw errors.notFound('Account');
      await c.query(`DELETE FROM supply_lines WHERE tenant_id=$1 AND account_id=$2`, [t.id, id]);
      for (const [i, l] of b.lines.entries())
        await c.query(`INSERT INTO supply_lines (tenant_id, account_id, variant_id, qty, price, sort) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (tenant_id, account_id, variant_id) DO UPDATE SET qty=$4, price=$5`,
          [t.id, id, l.variant_id, JSON.stringify(l.qty), l.price ?? null, i]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'supply.standing_changed', target: { type: 'supply_account', id }, after: { lines: b.lines.length } });
      return { ok: true };
    });
  });
  app.get('/supply/accounts/:id/statement', { preHandler: need('supply.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const q = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/).optional() }).parse(req.query || {});
    return withTenant(t.id, (c) => statement(c, t.id, id, q.month ?? localDay(t.timezone).slice(0, 7)));
  });

  /* ---------------- the morning's sheets ---------------- */
  app.get('/supply/day', { preHandler: need('supply.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ day: day.optional() }).parse(req.query || {});
    const d = q.day ?? localDay(t.timezone);
    return withTenant(t.id, async (c) => {
      const runs = (await dayRuns(c, sctx(req), d, branchOf(req))).map((r) => ({ ...r, total: num(r.total), returned_total: num(r.returned_total), balance: num(r.balance), credit_limit: num(r.credit_limit) }));
      // what to bake for the supply alone, item by item
      const bake = new Map<string, { variant_id: string; name: string; qty: number }>();
      for (const r of runs.filter((x) => x.status !== 'skipped')) for (const l of r.lines || []) { const x = bake.get(l.variant_id) || { variant_id: l.variant_id, name: l.name, qty: 0 }; x.qty += num(l.qty); bake.set(l.variant_id, x); }
      // yesterday's sheets that can still take returns
      const back = await rows<any>(c, `SELECT r.id, cu.name AS customer, a.route, r.lines, r.total FROM supply_runs r JOIN supply_accounts a ON a.id=r.account_id AND a.tenant_id=r.tenant_id JOIN customers cu ON cu.id=a.customer_id AND cu.tenant_id=a.tenant_id
          WHERE r.tenant_id=$1 AND r.day=$2::date - 1 AND r.status='delivered' AND r.return_sale_id IS NULL AND a.takes_returns ORDER BY a.route NULLS LAST, a.sort`, [t.id, d]);
      return { day: d, runs, bake: [...bake.values()].sort((x, y) => y.qty - x.qty), yesterday: back.map((r) => ({ ...r, total: num(r.total) })) };
    });
  });
  app.put('/supply/runs/:id', { preHandler: need('supply.deliver') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ lines: z.array(z.object({ variant_id: uuid, qty: z.coerce.number().min(0).max(100000) })).max(100) }).parse(req.body);
    return withTenant(t.id, (c) => editRun(c, sctx(req), id, b.lines));
  });
  app.post('/supply/runs/:id/deliver', { preHandler: [need('supply.deliver'), need('pos.sell')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ register_id: uuid }).parse(req.body);
    return withTenant(t.id, async (c) => deliverRun(c, sctx(req), await posCtx(app, c, req, b.register_id), id));
  });
  app.post('/supply/runs/:id/skip', { preHandler: need('supply.deliver') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ reason: z.string().trim().min(2).max(200) }).parse(req.body);
    return withTenant(t.id, (c) => skipRun(c, sctx(req), id, b.reason));
  });
  app.post('/supply/runs/:id/returns', { preHandler: [need('supply.deliver'), need('pos.sell')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ register_id: uuid, lines: z.array(z.object({ variant_id: uuid, qty: z.coerce.number().min(0).max(100000) })).max(100) }).parse(req.body);
    return withTenant(t.id, async (c) => takeReturns(c, sctx(req), await posCtx(app, c, req, b.register_id), id, b.lines));
  });
}
