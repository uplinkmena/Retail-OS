import { FastifyInstance } from 'fastify';
import { ensureQuickItems, quickView } from './quick';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { auditIn, snapshot } from '../../platform/audit';
import { actorOf, idParam, like, optText, page } from '../../platform/http';
import { can, need, needAny, needModule, staff, tenant } from '../../platform/auth';
import { errors } from '../../platform/errors';
import { csvCell } from '../catalog/csv';
import { num } from '../inventory/service';
import { posSettings } from './service';
import { saleView } from './sales';
import { shiftTotals } from './shifts';
import { assertGrowthAllowed } from '../../platform/license';

/** The back office side of the till: what was sold, which drawers were counted, and the registers themselves. */

export async function salesAdminRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('pos'));

  app.get('/sales', { preHandler: needAny('report.view', 'pos.reprint') }, async (req) => {
    const t = tenant(req); const s = staff(req); const { limit, offset } = page(req.query);
    const f = z.object({
      q: z.string().trim().max(60).optional(), kind: z.enum(['sale', 'return', 'all']).default('sale'),
      status: z.enum(['completed', 'parked', 'voided', 'all']).default('completed'),
      branch_id: z.string().uuid().optional(), register_id: z.string().uuid().optional(), shift_id: z.string().uuid().optional(),
      customer_id: z.string().uuid().optional(), user_id: z.string().uuid().optional(),
      from: z.string().max(30).optional(), to: z.string().max(30).optional(),
    }).parse(req.query || {});
    const mine = !can(req, 'report.view') && !can(req, 'cash.view_all');
    const showCost = can(req, 'product.cost');
    return withTenant(t.id, async (c) => {
      const params: any[] = [t.id]; const where = ['s.tenant_id=$1'];
      const add = (sql: string, v: any) => { params.push(v); where.push(sql.replace('$?', `$${params.length}`)); };
      if (f.kind !== 'all') add('s.kind=$?', f.kind);
      if (f.status !== 'all') add('s.status=$?', f.status);
      if (f.branch_id) add('s.branch_id=$?', f.branch_id);
      if (f.register_id) add('s.register_id=$?', f.register_id);
      if (f.shift_id) add('s.shift_id=$?', f.shift_id);
      if (f.customer_id) add('s.customer_id=$?', f.customer_id);
      if (f.user_id) add('s.sold_by=$?', f.user_id);
      if (mine) add('s.sold_by=$?', s.id);
      if (!s.allBranches) { params.push(s.branchIds); where.push(`s.branch_id = ANY($${params.length}::uuid[])`); }
      if (f.from) add('coalesce(s.completed_at, s.created_at) >= $?::timestamptz', f.from);
      if (f.to) add('coalesce(s.completed_at, s.created_at) < ($?::date + 1)', f.to);
      if (f.q) { params.push(like(f.q)); where.push(`(s.code ILIKE $${params.length} OR s.customer_label ILIKE $${params.length} OR s.park_label ILIKE $${params.length})`); }
      const cond = `WHERE ${where.join(' AND ')}`;
      const total = (await row<any>(c, `SELECT count(*)::int AS n FROM sales s ${cond}`, params))!.n;
      const sums = await row<any>(c, `SELECT coalesce(sum(s.total),0) AS total, coalesce(sum(s.qty_total),0) AS qty ${showCost ? ', coalesce(sum(s.total - s.tax_total - s.cost_total),0) AS profit' : ''} FROM sales s ${cond}`, params);
      const items = await rows<any>(c, `
        SELECT s.id, s.code, s.kind, s.status, s.total, s.paid_total, s.credit_total, s.discount_total, s.lines_count, s.customer_label,
               s.created_at, s.completed_at, b.name AS branch_name, r.name AS register_name, u.name AS sold_by_name,
               (SELECT string_agg(DISTINCT p.method, ',') FROM sale_payments p WHERE p.tenant_id=s.tenant_id AND p.sale_id=s.id) AS methods
          FROM sales s
          LEFT JOIN branches b ON b.id=s.branch_id AND b.tenant_id=s.tenant_id
          LEFT JOIN registers r ON r.id=s.register_id AND r.tenant_id=s.tenant_id
          LEFT JOIN users u ON u.id=s.sold_by AND u.tenant_id=s.tenant_id
        ${cond} ORDER BY coalesce(s.completed_at, s.created_at) DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, limit, offset]);
      return { items, total, limit, offset, totals: { total: num(sums!.total), qty: num(sums!.qty), profit: showCost ? num(sums!.profit) : undefined } };
    });
  });

  app.get('/sales/:id', { preHandler: needAny('report.view', 'pos.reprint') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const v = await saleView(c, t.id, id, { cost: can(req, 'product.cost') });
      if (!staff(req).allBranches && !staff(req).branchIds.includes(v.sale.branch_id)) throw errors.notFound('Sale');
      return v;
    });
  });

  app.get('/sales/export.csv', { preHandler: need('report.export') }, async (req, reply) => {
    const t = tenant(req);
    const f = z.object({ from: z.string().max(30).optional(), to: z.string().max(30).optional(), kind: z.enum(['sale', 'return', 'all']).default('all') }).parse(req.query || {});
    const showCost = can(req, 'product.cost');
    const list = await withTenant(t.id, (c) => rows<any>(c, `
      SELECT s.code, s.kind, s.completed_at, b.name AS branch, r.name AS register, u.name AS cashier, s.customer_label,
             s.lines_count, s.qty_total, s.subtotal, s.discount_total, s.tax_total, s.total, s.credit_total, s.cost_total,
             (SELECT string_agg(p.method || ':' || p.amount, ' ') FROM sale_payments p WHERE p.tenant_id=s.tenant_id AND p.sale_id=s.id) AS payments
        FROM sales s
        LEFT JOIN branches b ON b.id=s.branch_id AND b.tenant_id=s.tenant_id
        LEFT JOIN registers r ON r.id=s.register_id AND r.tenant_id=s.tenant_id
        LEFT JOIN users u ON u.id=s.sold_by AND u.tenant_id=s.tenant_id
       WHERE s.tenant_id=$1 AND s.status='completed' AND ($2='all' OR s.kind=$2)
         AND ($3::timestamptz IS NULL OR s.completed_at >= $3) AND ($4::date IS NULL OR s.completed_at < $4::date + 1)
       ORDER BY s.completed_at DESC LIMIT 50000`, [t.id, f.kind, f.from || null, f.to || null]));
    const head = ['code', 'kind', 'at', 'branch', 'register', 'cashier', 'customer', 'lines', 'qty', 'subtotal', 'discount', 'tax', 'total', 'credit', ...(showCost ? ['cost'] : []), 'payments'];
    const body = list.map((r) => [r.code, r.kind, r.completed_at?.toISOString(), r.branch, r.register, r.cashier, r.customer_label, r.lines_count, r.qty_total, r.subtotal, r.discount_total, r.tax_total, r.total, r.credit_total, ...(showCost ? [r.cost_total] : []), r.payments].map(csvCell).join(','));
    reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="sales-${new Date().toISOString().slice(0, 10)}.csv"`);
    return '﻿' + [head.join(','), ...body].join('\r\n');
  });

  /* ---------- shifts ---------- */
  app.get('/shifts', { preHandler: needAny('cash.shift', 'report.view') }, async (req) => {
    const t = tenant(req); const s = staff(req); const { limit, offset } = page(req.query);
    const f = z.object({ status: z.enum(['open', 'closed', 'all']).default('all'), register_id: z.string().uuid().optional(), user_id: z.string().uuid().optional(), from: z.string().max(30).optional(), to: z.string().max(30).optional() }).parse(req.query || {});
    const mine = !can(req, 'cash.view_all') && !can(req, 'report.view');
    return withTenant(t.id, async (c) => {
      const params: any[] = [t.id]; const where = ['sh.tenant_id=$1'];
      const add = (sql: string, v: any) => { params.push(v); where.push(sql.replace('$?', `$${params.length}`)); };
      if (f.status !== 'all') add('sh.status=$?', f.status);
      if (f.register_id) add('sh.register_id=$?', f.register_id);
      if (f.user_id) add('sh.user_id=$?', f.user_id);
      if (mine) add('sh.user_id=$?', s.id);
      if (!s.allBranches) { params.push(s.branchIds); where.push(`sh.branch_id = ANY($${params.length}::uuid[])`); }
      if (f.from) add('sh.opened_at >= $?::timestamptz', f.from);
      if (f.to) add('sh.opened_at < ($?::date + 1)', f.to);
      const cond = `WHERE ${where.join(' AND ')}`;
      const total = (await row<any>(c, `SELECT count(*)::int AS n FROM shifts sh ${cond}`, params))!.n;
      const items = await rows<any>(c, `
        SELECT sh.id, sh.code, sh.status, sh.opened_at, sh.closed_at, sh.opening_float, sh.counted_cash, sh.expected_cash, sh.variance,
               sh.sales_count, sh.sales_total, r.name AS register_name, b.name AS branch_name, u.name AS user_name
          FROM shifts sh
          JOIN registers r ON r.id=sh.register_id AND r.tenant_id=sh.tenant_id
          JOIN branches b ON b.id=sh.branch_id AND b.tenant_id=sh.tenant_id
          LEFT JOIN users u ON u.id=sh.user_id AND u.tenant_id=sh.tenant_id
        ${cond} ORDER BY sh.opened_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, limit, offset]);
      const open = items.filter((x) => x.status === 'open');
      for (const sh of open) { try { (sh as any).live = await shiftTotals(c, t.id, sh.id); } catch { /* a shift with no sales yet */ } }
      return { items, total, limit, offset };
    });
  });

  /* ---------- registers ---------- */
  const regBody = z.object({
    branch_id: z.string().uuid(),
    warehouse_id: z.string().uuid().nullish(),
    code: z.string().trim().min(1).max(20).regex(/^[A-Za-z0-9._-]+$/),
    name: z.string().trim().min(1).max(60),
    layout: z.enum(['auto', 'scan', 'grid', 'touch']).default('auto'),
    status: z.enum(['active', 'inactive']).default('active'),
    /** Whether this till may keep selling with the line down, from its own copy of the shop. */
    offline_enabled: z.boolean().default(false),
  });

  app.get('/registers', { preHandler: need('branch.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, (c) => rows<any>(c, `
      SELECT r.*, b.name AS branch_name, w.name AS warehouse_name,
             (SELECT count(*)::int FROM shifts sh WHERE sh.tenant_id=r.tenant_id AND sh.register_id=r.id AND sh.status='open') AS open_shifts,
             (SELECT count(*)::int FROM sales s WHERE s.tenant_id=r.tenant_id AND s.register_id=r.id AND s.status='completed') AS sales_count
        FROM registers r
        JOIN branches b ON b.id=r.branch_id AND b.tenant_id=r.tenant_id
        LEFT JOIN warehouses w ON w.id=r.warehouse_id AND w.tenant_id=r.tenant_id
       WHERE r.tenant_id=$1 ORDER BY b.name, r.name`, [t.id]));
  });

  app.post('/registers', { preHandler: need('branch.manage') }, async (req, reply) => {
    const t = tenant(req); const b = regBody.parse(req.body);
    const out = await withTenant(t.id, async (c) => {
      if (!(await row(c, `SELECT 1 FROM branches WHERE tenant_id=$1 AND id=$2`, [t.id, b.branch_id]))) throw errors.notFound('Branch');
      if (await row(c, `SELECT 1 FROM registers WHERE tenant_id=$1 AND lower(code)=lower($2)`, [t.id, b.code])) throw errors.conflict('Register code exists', 'كود نقطة البيع مستخدم');
      await assertGrowthAllowed('register', t.id);
      const r = await row<any>(c, `INSERT INTO registers(tenant_id, branch_id, warehouse_id, code, name, layout, status, offline_enabled) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [t.id, b.branch_id, b.warehouse_id ?? null, b.code, b.name, b.layout, b.status, b.offline_enabled]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'register.created', branchId: b.branch_id, target: { type: 'register', id: r!.id, label: b.name }, after: snapshot(r) });
      return r;
    });
    reply.code(201); return out;
  });

  app.put('/registers/:id', { preHandler: need('branch.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = regBody.parse(req.body);
    return withTenant(t.id, async (c) => {
      const cur = await row<any>(c, `SELECT * FROM registers WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [t.id, id]);
      if (!cur) throw errors.notFound('Register');
      if (await row(c, `SELECT 1 FROM registers WHERE tenant_id=$1 AND lower(code)=lower($2) AND id <> $3`, [t.id, b.code, id])) throw errors.conflict('Register code exists', 'كود نقطة البيع مستخدم');
      if (b.status === 'inactive' && (await row(c, `SELECT 1 FROM shifts WHERE tenant_id=$1 AND register_id=$2 AND status='open'`, [t.id, id]))) throw errors.state('Close the open shift first', 'اقفل الوردية المفتوحة الأول');
      const r = await row<any>(c, `UPDATE registers SET branch_id=$3, warehouse_id=$4, code=$5, name=$6, layout=$7, status=$8, offline_enabled=$9 WHERE tenant_id=$1 AND id=$2 RETURNING *`,
        [t.id, id, b.branch_id, b.warehouse_id ?? null, b.code, b.name, b.layout, b.status, b.offline_enabled]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'register.updated', branchId: b.branch_id, target: { type: 'register', id, label: b.name }, before: snapshot(cur), after: snapshot(r) });
      return r;
    });
  });

  /* ---------- quick sale: on or off, where the till opens, the departments (src/modules/pos/quick.ts) ---------- */
  app.put('/pos/quick', { preHandler: need('settings.manage') }, async (req) => {
    const t = tenant(req);
    const b = z.object({
      enabled: z.boolean(), start: z.boolean(),
      departments: z.array(z.object({ code: z.string().regex(/^[1-9]$/), name: z.string().trim().min(1).max(40) })).min(1).max(9)
        .refine((d) => new Set(d.map((x) => x.code)).size === d.length, 'one name per number'),
    }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const r = await row<any>(c, `UPDATE tenants SET settings = jsonb_set(coalesce(settings,'{}'::jsonb), '{quick_sale}', $2::jsonb, true) WHERE id=$1 RETURNING settings`, [t.id, JSON.stringify(b)]);
      // turned off, every department's item is put away, so nothing can be sold at a typed price any more
      await ensureQuickItems(c, t.id, b.enabled ? b.departments : []);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'pos.quick_updated', target: { type: 'settings', id: t.id, label: 'quick_sale' }, after: b });
      return quickView(c, t.id, r!.settings);
    });
  });

  /* ---------- till settings ---------- */
  app.put('/pos/settings', { preHandler: need('settings.manage') }, async (req) => {
    const t = tenant(req);
    const b = z.object({
      max_discount_pct: z.coerce.number().min(0).max(100),
      price_override: z.boolean(),
      require_shift: z.boolean(),
      park_hours: z.coerce.number().int().min(1).max(168),
      receipt_footer: optText(200),
      layout: z.enum(['auto', 'scan', 'grid', 'touch']),
    }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const r = await row<any>(c, `UPDATE tenants SET settings = jsonb_set(coalesce(settings,'{}'::jsonb), '{pos}', $2::jsonb, true) WHERE id=$1 RETURNING settings`,
        [t.id, JSON.stringify({ ...b, receipt_footer: b.receipt_footer || '' })]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'pos.settings_updated', target: { type: 'settings', id: t.id, label: 'pos' }, after: b });
      return posSettings(r!.settings);
    });
  });
}
