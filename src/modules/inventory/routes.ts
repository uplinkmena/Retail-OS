import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { PoolClient } from 'pg';
import { row, rows, withTenant } from '../../platform/db';
import { auditIn } from '../../platform/audit';
import { actorOf, like, page, optText } from '../../platform/http';
import { can, need, needModule, staff, tenant } from '../../platform/auth';
import { errors } from '../../platform/errors';
import { codeVariants, normalizeCode } from '../catalog/codes';
import { csvCell } from '../catalog/csv';
import { mediaUrl } from '../../platform/media';
import { invSettings, num, syncReserved, warehouseOf } from './service';

/** Rows that carry a product photo get the same thumbnail URL the catalogue uses. */
const thumbs = <T extends { image_media_id?: string | null }>(list: T[]) => list.map((x) => ({ ...x, thumb: mediaUrl(x.image_media_id as any, 'sm') }));

/**
 * Reading stock: balances per warehouse, the ledger behind every number, shortage/expiry/slow-mover alerts,
 * reorder points and manual reservations. Everything that *changes* stock lives in doc-routes.ts.
 */

/** Warehouses this staff member may see: their branches' ones, plus store-wide (central) warehouses. */
export async function visibleWarehouses(c: PoolClient, req: FastifyRequest): Promise<{ id: string; code: string; name: string; branch_id: string | null; kind: string; branch_name: string | null }[]> {
  const t = tenant(req), s = staff(req);
  return rows(c, `SELECT w.id, w.code, w.name, w.branch_id, w.kind, b.name AS branch_name
                    FROM warehouses w LEFT JOIN branches b ON b.id=w.branch_id AND b.tenant_id=w.tenant_id
                   WHERE w.tenant_id=$1 AND w.status='active' AND ($2::boolean OR w.branch_id IS NULL OR w.branch_id = ANY($3::uuid[]))
                   ORDER BY (w.branch_id IS NULL), b.name, w.name`, [t.id, s.allBranches, s.branchIds]);
}
/** Moving stock in a branch you are not assigned to (or in a central warehouse) needs all-branch access. */
export function assertCanWrite(req: FastifyRequest, w: { branch_id: string | null; name: string }) {
  const s = staff(req);
  if (s.allBranches) return;
  if (!w.branch_id || !s.branchIds.includes(w.branch_id)) throw errors.forbidden(`Warehouse ${w.name} is outside your branches`);
}
async function warehouseIds(c: PoolClient, req: FastifyRequest, only?: string | null): Promise<string[]> {
  const list = await visibleWarehouses(c, req);
  if (only) {
    if (!list.some((w) => w.id === only)) throw errors.notFound('Warehouse');
    return [only];
  }
  return list.map((w) => w.id);
}

const stockFilter = z.object({
  warehouse_id: z.string().uuid().optional(),
  q: z.string().trim().max(80).optional(),
  category_id: z.string().uuid().optional(),
  brand_id: z.string().uuid().optional(),
  state: z.enum(['all', 'in', 'low', 'out', 'negative', 'dead', 'reserved']).default('all'),
  sort: z.enum(['name', '-name', 'qty', '-qty', 'value', '-value', 'moved', '-moved']).default('name'),
});
const SORTS: Record<string, string> = { name: 'p.name ASC', '-name': 'p.name DESC', qty: 'coalesce(s.on_hand,0) ASC', '-qty': 'coalesce(s.on_hand,0) DESC', value: 'coalesce(s.value,0) ASC', '-value': 'coalesce(s.value,0) DESC', moved: 's.last_out_at ASC NULLS FIRST', '-moved': 's.last_out_at DESC NULLS LAST' };

export async function inventoryRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('inventory'));

  app.get('/inventory/meta', { preHandler: need('inventory.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const wh = await visibleWarehouses(c, req);
      const open = await row<any>(c, `SELECT
          (SELECT count(*)::int FROM stock_adjustments WHERE tenant_id=$1 AND status='pending') AS pending_adjustments,
          (SELECT count(*)::int FROM stock_adjustments WHERE tenant_id=$1 AND status='draft') AS draft_adjustments,
          (SELECT count(*)::int FROM stock_transfers WHERE tenant_id=$1 AND status='sent') AS in_transit,
          (SELECT count(*)::int FROM stock_transfers WHERE tenant_id=$1 AND status='draft') AS draft_transfers,
          (SELECT count(*)::int FROM stock_counts WHERE tenant_id=$1 AND status='open') AS open_counts`, [t.id]);
      return {
        warehouses: wh,
        settings: invSettings(t.settings),
        modules: ['warehouses', 'batches_expiry', 'serials', 'labels'].filter((m) => t.modules.has(m)),
        currency: t.currency,
        open,
        can: { adjust: can(req, 'inventory.adjust'), transfer: can(req, 'inventory.transfer'), count: can(req, 'inventory.count'), approve: can(req, 'approval.decide'), cost: can(req, 'product.cost') },
      };
    });
  });

  /** Stock levels, one row per variant, either in one warehouse or added up across the ones you can see. */
  app.get('/inventory/stock', { preHandler: need('inventory.view') }, async (req) => {
    const t = tenant(req); const f = stockFilter.parse(req.query || {}); const { limit, offset } = page(req.query);
    const showCost = can(req, 'product.cost'); const inv = invSettings(t.settings);
    return withTenant(t.id, async (c) => {
      const ws = await warehouseIds(c, req, f.warehouse_id);
      const params: any[] = [t.id, ws];
      const where = [`v.tenant_id=$1`, `v.status='active'`, `p.status <> 'archived'`, `p.kind='product'`, `p.track_inventory`];
      const add = (sql: string, v: any) => { params.push(v); where.push(sql.replace('$?', `$${params.length}`)); };
      if (f.category_id) { params.push(f.category_id); where.push(`(p.category_id=$${params.length} OR p.category_id IN (SELECT id FROM categories WHERE parent_id=$${params.length} AND tenant_id=p.tenant_id))`); }
      if (f.brand_id) add('p.brand_id=$?', f.brand_id);
      if (f.q) {
        params.push(like(f.q), codeVariants(normalizeCode(f.q)));
        const n = params.length;
        where.push(`(p.name ILIKE $${n - 1} OR p.name_en ILIKE $${n - 1} OR p.sku ILIKE $${n - 1} OR v.sku ILIKE $${n - 1} OR EXISTS (SELECT 1 FROM barcodes bc WHERE bc.variant_id=v.id AND bc.tenant_id=v.tenant_id AND bc.code = ANY($${n}::text[])))`);
      }
      const state: Record<string, string> = {
        all: '', in: 'coalesce(s.on_hand,0) > 0', out: 'coalesce(s.on_hand,0) <= 0', negative: 'coalesce(s.on_hand,0) < 0',
        low: 's.reorder_point IS NOT NULL AND coalesce(s.on_hand,0) <= s.reorder_point',
        reserved: 'coalesce(s.reserved,0) > 0',
      };
      // slow moving = nothing has gone out for a long time; stock that only just arrived does not count
      if (f.state === 'dead') { params.push(inv.dead_stock_days); where.push(`coalesce(s.on_hand,0) > 0 AND coalesce(s.last_out_at, s.last_in_at, now()) < now() - ($${params.length} || ' days')::interval`); }
      else if (state[f.state]) where.push(state[f.state]);
      const from = `FROM product_variants v
        JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
        JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id
        LEFT JOIN LATERAL (
          SELECT sum(l.on_hand) AS on_hand, sum(l.reserved) AS reserved, sum(l.incoming) AS incoming,
                 sum(l.reorder_point) AS reorder_point, sum(l.on_hand * coalesce(l.avg_cost,0)) AS value,
                 max(l.last_out_at) AS last_out_at, max(l.last_in_at) AS last_in_at, max(l.last_counted_at) AS last_counted_at
            FROM stock_levels l WHERE l.tenant_id=v.tenant_id AND l.variant_id=v.id AND l.warehouse_id = ANY($2::uuid[])
        ) s ON true
        WHERE ${where.join(' AND ')}`;
      const total = (await row<any>(c, `SELECT count(*)::int AS n ${from}`, params))!.n;
      const items = await rows<any>(c, `
        SELECT v.id AS variant_id, v.name AS variant_name, v.sku AS variant_sku, p.id AS product_id, p.name, p.name_en, p.sku, p.image_media_id,
               p.track_expiry, p.serial_kind, p.sold_by_weight, u.symbol AS unit_symbol, u.allows_decimal,
               coalesce(s.on_hand,0) AS on_hand, coalesce(s.reserved,0) AS reserved, coalesce(s.incoming,0) AS incoming,
               coalesce(s.on_hand,0) - coalesce(s.reserved,0) AS available, s.reorder_point, s.last_out_at, s.last_counted_at
               ${showCost ? ', coalesce(s.value,0) AS value' : ''}
          ${from} ORDER BY ${SORTS[f.sort]}, p.name LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, limit, offset]);
      const totals = await row<any>(c, `SELECT coalesce(sum(coalesce(s.on_hand,0)),0) AS qty ${showCost ? ', coalesce(sum(coalesce(s.value,0)),0) AS value' : ''} ${from}`, params);
      return { items: thumbs(items), total, limit, offset, totals, warehouse_ids: ws };
    });
  });

  /** One item, everywhere: per-warehouse balances, its lots, its serials, who reserved it and the last moves. */
  app.get('/inventory/stock/:variantId', { preHandler: need('inventory.view') }, async (req) => {
    const t = tenant(req); const { variantId } = z.object({ variantId: z.string().uuid() }).parse(req.params);
    const showCost = can(req, 'product.cost');
    return withTenant(t.id, async (c) => {
      const ws = await warehouseIds(c, req, null);
      const item = await row<any>(c, `
        SELECT v.id AS variant_id, v.name AS variant_name, v.sku AS variant_sku, v.price, p.id AS product_id, p.name, p.sku, p.image_media_id,
               p.track_expiry, p.serial_kind, p.track_inventory, p.kind, u.symbol AS unit_symbol, u.allows_decimal ${showCost ? ', v.cost' : ''}
          FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
          JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id
         WHERE v.tenant_id=$1 AND v.id=$2`, [t.id, variantId]);
      if (!item) throw errors.notFound('Item');
      const levels = await rows<any>(c, `
        SELECT w.id AS warehouse_id, w.name AS warehouse_name, w.code AS warehouse_code, w.branch_id, b.name AS branch_name,
               coalesce(l.on_hand,0) AS on_hand, coalesce(l.reserved,0) AS reserved, coalesce(l.incoming,0) AS incoming,
               l.reorder_point, l.reorder_qty, l.last_in_at, l.last_out_at, l.last_counted_at ${showCost ? ', l.avg_cost' : ''}
          FROM warehouses w LEFT JOIN branches b ON b.id=w.branch_id AND b.tenant_id=w.tenant_id
          LEFT JOIN stock_levels l ON l.warehouse_id=w.id AND l.tenant_id=w.tenant_id AND l.variant_id=$2
         WHERE w.tenant_id=$1 AND w.id = ANY($3::uuid[]) ORDER BY (w.branch_id IS NULL), b.name, w.name`, [t.id, variantId, ws]);
      const batches = t.modules.has('batches_expiry') ? await rows<any>(c, `
        SELECT bt.id, bt.batch_no, bt.produced_on, bt.expires_on, bt.qty, w.name AS warehouse_name, bt.warehouse_id ${showCost ? ', bt.unit_cost' : ''}
          FROM stock_batches bt JOIN warehouses w ON w.id=bt.warehouse_id AND w.tenant_id=bt.tenant_id
         WHERE bt.tenant_id=$1 AND bt.variant_id=$2 AND bt.qty > 0 AND bt.warehouse_id = ANY($3::uuid[])
         ORDER BY bt.expires_on ASC NULLS LAST LIMIT 50`, [t.id, variantId, ws]) : [];
      const serials = t.modules.has('serials') && item.serial_kind !== 'none' ? await rows<any>(c, `
        SELECT sr.id, sr.serial, sr.kind, sr.status, sr.warehouse_id, w.name AS warehouse_name, sr.received_at, sr.sold_at
          FROM stock_serials sr LEFT JOIN warehouses w ON w.id=sr.warehouse_id AND w.tenant_id=sr.tenant_id
         WHERE sr.tenant_id=$1 AND sr.variant_id=$2 AND sr.status IN ('in_stock','reserved','in_transit')
         ORDER BY sr.received_at DESC LIMIT 200`, [t.id, variantId]) : [];
      const reservations = await rows<any>(c, `
        SELECT r.id, r.qty, r.ref_type, r.customer_label, r.note, r.expires_at, r.created_at, w.name AS warehouse_name
          FROM stock_reservations r JOIN warehouses w ON w.id=r.warehouse_id AND w.tenant_id=r.tenant_id
         WHERE r.tenant_id=$1 AND r.variant_id=$2 AND r.status='held' ORDER BY r.created_at DESC LIMIT 50`, [t.id, variantId]);
      const moves = await rows<any>(c, `
        SELECT m.id, m.at, m.qty, m.balance_after, m.reason, m.doc_type, m.doc_id, m.doc_code, m.note, m.actor_label, w.name AS warehouse_name ${showCost ? ', m.unit_cost, m.value' : ''}
          FROM stock_moves m JOIN warehouses w ON w.id=m.warehouse_id AND w.tenant_id=m.tenant_id
         WHERE m.tenant_id=$1 AND m.variant_id=$2 AND m.warehouse_id = ANY($3::uuid[]) ORDER BY m.at DESC, m.id DESC LIMIT 30`, [t.id, variantId, ws]);
      return { item: { ...item, image_url: mediaUrl(item.image_media_id, 'md'), thumb: mediaUrl(item.image_media_id, 'sm') }, levels, batches, serials, reservations, moves };
    });
  });

  /** Reorder point and suggested quantity, per warehouse. */
  app.put('/inventory/stock/:variantId/reorder', { preHandler: need('inventory.adjust') }, async (req) => {
    const t = tenant(req); const { variantId } = z.object({ variantId: z.string().uuid() }).parse(req.params);
    const b = z.object({ warehouse_id: z.string().uuid(), reorder_point: z.coerce.number().min(0).max(1e9).nullish(), reorder_qty: z.coerce.number().positive().max(1e9).nullish() }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const w = await warehouseOf(c, t.id, b.warehouse_id);
      assertCanWrite(req, w);
      const v = await row<any>(c, `SELECT v.id, v.product_id, p.name FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id WHERE v.tenant_id=$1 AND v.id=$2`, [t.id, variantId]);
      if (!v) throw errors.notFound('Item');
      await c.query(`INSERT INTO stock_levels(tenant_id, warehouse_id, variant_id, product_id) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [t.id, b.warehouse_id, variantId, v.product_id]);
      const r = await row<any>(c, `UPDATE stock_levels SET reorder_point=$4, reorder_qty=$5 WHERE tenant_id=$1 AND warehouse_id=$2 AND variant_id=$3 RETURNING reorder_point, reorder_qty`, [t.id, b.warehouse_id, variantId, b.reorder_point ?? null, b.reorder_qty ?? null]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'stock.reorder_set', target: { type: 'variant', id: variantId, label: v.name }, after: { warehouse: w.name, ...r } });
      return r;
    });
  });

  /** The ledger. Every row here was written by the engine and can never be edited. */
  app.get('/inventory/moves', { preHandler: need('inventory.view') }, async (req) => {
    const t = tenant(req); const { limit, offset } = page(req.query);
    const f = z.object({ warehouse_id: z.string().uuid().optional(), variant_id: z.string().uuid().optional(), product_id: z.string().uuid().optional(), reason: z.string().max(20).optional(), doc_type: z.string().max(20).optional(), doc_id: z.string().uuid().optional(), from: z.string().max(30).optional(), to: z.string().max(30).optional(), q: z.string().trim().max(80).optional() }).parse(req.query || {});
    const showCost = can(req, 'product.cost');
    return withTenant(t.id, async (c) => {
      const ws = await warehouseIds(c, req, f.warehouse_id);
      const params: any[] = [t.id, ws];
      const where = ['m.tenant_id=$1', 'm.warehouse_id = ANY($2::uuid[])'];
      const add = (sql: string, v: any) => { params.push(v); where.push(sql.replace('$?', `$${params.length}`)); };
      if (f.variant_id) add('m.variant_id=$?', f.variant_id);
      if (f.product_id) add('m.product_id=$?', f.product_id);
      if (f.reason) add('m.reason=$?', f.reason);
      if (f.doc_type) add('m.doc_type=$?', f.doc_type);
      if (f.doc_id) add('m.doc_id=$?', f.doc_id);
      if (f.from) add('m.at >= $?::timestamptz', f.from);
      if (f.to) add('m.at < ($?::date + 1)', f.to);
      if (f.q) { params.push(like(f.q)); where.push(`(p.name ILIKE $${params.length} OR p.sku ILIKE $${params.length} OR m.doc_code ILIKE $${params.length})`); }
      const base = `FROM stock_moves m JOIN products p ON p.id=m.product_id AND p.tenant_id=m.tenant_id`;
      const joins = `JOIN product_variants v ON v.id=m.variant_id AND v.tenant_id=m.tenant_id
             JOIN warehouses w ON w.id=m.warehouse_id AND w.tenant_id=m.tenant_id
             JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id`;
      const cond = `WHERE ${where.join(' AND ')}`;
      const total = (await row<any>(c, `SELECT count(*)::int AS n ${base} ${cond}`, params))!.n;
      const items = await rows<any>(c, `
        SELECT m.id, m.at, m.qty, m.balance_after, m.reason, m.doc_type, m.doc_id, m.doc_code, m.note, m.actor_label,
               m.variant_id, p.name, p.sku, v.name AS variant_name, w.name AS warehouse_name, u.symbol AS unit_symbol
               ${showCost ? ', m.unit_cost, m.value' : ''}
          ${base} ${joins} ${cond}
         ORDER BY m.at DESC, m.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, limit, offset]);
      return { items, total, limit, offset };
    });
  });

  app.get('/inventory/moves.csv', { preHandler: need('inventory.view', 'report.export') }, async (req, reply) => {
    const t = tenant(req);
    const f = z.object({ warehouse_id: z.string().uuid().optional(), from: z.string().max(30).optional(), to: z.string().max(30).optional() }).parse(req.query || {});
    const showCost = can(req, 'product.cost');
    const list = await withTenant(t.id, async (c) => {
      const ws = await warehouseIds(c, req, f.warehouse_id);
      return rows<any>(c, `
        SELECT m.at, w.name AS warehouse, p.sku, p.name, v.name AS variant, m.qty, m.balance_after, m.reason, m.doc_code, m.unit_cost, m.value, m.note, m.actor_label
          FROM stock_moves m JOIN products p ON p.id=m.product_id AND p.tenant_id=m.tenant_id
          JOIN product_variants v ON v.id=m.variant_id AND v.tenant_id=m.tenant_id
          JOIN warehouses w ON w.id=m.warehouse_id AND w.tenant_id=m.tenant_id
         WHERE m.tenant_id=$1 AND m.warehouse_id = ANY($2::uuid[]) AND ($3::timestamptz IS NULL OR m.at >= $3) AND ($4::date IS NULL OR m.at < $4::date + 1)
         ORDER BY m.at DESC, m.id DESC LIMIT 50000`, [t.id, ws, f.from || null, f.to || null]);
    });
    const head = ['at', 'warehouse', 'sku', 'name', 'variant', 'qty', 'balance_after', 'reason', 'doc', ...(showCost ? ['unit_cost', 'value'] : []), 'note', 'by'];
    const body = list.map((r) => [r.at.toISOString(), r.warehouse, r.sku, r.name, r.variant, r.qty, r.balance_after, r.reason, r.doc_code, ...(showCost ? [r.unit_cost, r.value] : []), r.note, r.actor_label].map(csvCell).join(','));
    reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="stock-moves-${new Date().toISOString().slice(0, 10)}.csv"`);
    return '﻿' + [head.join(','), ...body].join('\r\n');
  });

  /** What needs attention today: shortages, negatives, expiry and stock that has not moved. */
  app.get('/inventory/alerts', { preHandler: need('inventory.view') }, async (req) => {
    const t = tenant(req); const inv = invSettings(t.settings);
    const showCost = can(req, 'product.cost');
    return withTenant(t.id, async (c) => {
      const ws = await warehouseIds(c, req, z.object({ warehouse_id: z.string().uuid().optional() }).parse(req.query || {}).warehouse_id);
      const p = [t.id, ws, inv.dead_stock_days, inv.near_expiry_days];
      const counts = await row<any>(c, `
        SELECT
          (SELECT count(*)::int FROM stock_levels l JOIN products pr ON pr.id=l.product_id AND pr.tenant_id=l.tenant_id WHERE l.tenant_id=$1 AND l.warehouse_id=ANY($2::uuid[]) AND pr.status='active' AND l.reorder_point IS NOT NULL AND l.on_hand <= l.reorder_point AND l.on_hand > 0) AS low,
          (SELECT count(*)::int FROM stock_levels l JOIN products pr ON pr.id=l.product_id AND pr.tenant_id=l.tenant_id WHERE l.tenant_id=$1 AND l.warehouse_id=ANY($2::uuid[]) AND pr.status='active' AND l.on_hand = 0 AND (l.reorder_point IS NOT NULL OR l.last_out_at IS NOT NULL)) AS out,
          (SELECT count(*)::int FROM stock_levels l WHERE l.tenant_id=$1 AND l.warehouse_id=ANY($2::uuid[]) AND l.on_hand < 0) AS negative,
          (SELECT count(*)::int FROM stock_levels l WHERE l.tenant_id=$1 AND l.warehouse_id=ANY($2::uuid[]) AND l.on_hand > 0 AND coalesce(l.last_out_at, l.last_in_at, now()) < now() - ($3 || ' days')::interval) AS dead,
          (SELECT count(*)::int FROM stock_batches b WHERE b.tenant_id=$1 AND b.warehouse_id=ANY($2::uuid[]) AND b.qty > 0 AND b.expires_on IS NOT NULL AND b.expires_on >= current_date AND b.expires_on <= current_date + ($4 || ' days')::interval) AS near_expiry,
          (SELECT count(*)::int FROM stock_batches b WHERE b.tenant_id=$1 AND b.warehouse_id=ANY($2::uuid[]) AND b.qty > 0 AND b.expires_on IS NOT NULL AND b.expires_on < current_date) AS expired`, p);
      const short = await rows<any>(c, `
        SELECT l.variant_id, l.on_hand, l.reorder_point, l.reorder_qty, p.name, p.sku, p.image_media_id, v.name AS variant_name, w.name AS warehouse_name, l.warehouse_id, u.symbol AS unit_symbol
          FROM stock_levels l
          JOIN products p ON p.id=l.product_id AND p.tenant_id=l.tenant_id
          JOIN product_variants v ON v.id=l.variant_id AND v.tenant_id=l.tenant_id
          JOIN warehouses w ON w.id=l.warehouse_id AND w.tenant_id=l.tenant_id
          JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id
         WHERE l.tenant_id=$1 AND l.warehouse_id=ANY($2::uuid[]) AND p.status='active' AND v.status='active'
           AND l.reorder_point IS NOT NULL AND l.on_hand <= l.reorder_point
         ORDER BY (l.on_hand - l.reorder_point) ASC LIMIT 100`, [t.id, ws]);
      const expiring = t.modules.has('batches_expiry') ? await rows<any>(c, `
        SELECT b.id, b.batch_no, b.expires_on, b.qty, b.variant_id, b.warehouse_id, (b.expires_on - current_date) AS days_left,
               p.name, p.sku, v.name AS variant_name, w.name AS warehouse_name ${showCost ? ', b.unit_cost' : ''}
          FROM stock_batches b
          JOIN products p ON p.id=b.product_id AND p.tenant_id=b.tenant_id
          JOIN product_variants v ON v.id=b.variant_id AND v.tenant_id=b.tenant_id
          JOIN warehouses w ON w.id=b.warehouse_id AND w.tenant_id=b.tenant_id
         WHERE b.tenant_id=$1 AND b.warehouse_id=ANY($2::uuid[]) AND b.qty > 0 AND b.expires_on IS NOT NULL
           AND b.expires_on <= current_date + ($3 || ' days')::interval
         ORDER BY b.expires_on ASC LIMIT 100`, [t.id, ws, inv.near_expiry_days]) : [];
      return { counts, short: thumbs(short), expiring, settings: inv };
    });
  });

  /* ---------- reservations: hold goods for a customer without selling them yet ---------- */
  app.post('/inventory/reservations', { preHandler: need('inventory.adjust') }, async (req, reply) => {
    const t = tenant(req);
    const b = z.object({ warehouse_id: z.string().uuid(), variant_id: z.string().uuid(), qty: z.coerce.number().positive().max(1e6), customer_label: optText(80), note: optText(200), expires_at: z.string().datetime().nullish() }).parse(req.body);
    const r = await withTenant(t.id, async (c) => {
      const w = await warehouseOf(c, t.id, b.warehouse_id); assertCanWrite(req, w);
      const v = await row<any>(c, `SELECT v.id, v.product_id, p.name, p.track_inventory FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id WHERE v.tenant_id=$1 AND v.id=$2`, [t.id, b.variant_id]);
      if (!v) throw errors.notFound('Item');
      const lvl = await row<any>(c, `SELECT on_hand, reserved FROM stock_levels WHERE tenant_id=$1 AND warehouse_id=$2 AND variant_id=$3 FOR UPDATE`, [t.id, b.warehouse_id, b.variant_id]);
      const free = num(lvl?.on_hand) - num(lvl?.reserved);
      if (b.qty > free) throw errors.state('Not enough free stock to reserve', `المتاح للحجز ${free} بس`);
      const res = await row<any>(c, `INSERT INTO stock_reservations(tenant_id, warehouse_id, variant_id, product_id, qty, customer_label, note, expires_at, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [t.id, b.warehouse_id, b.variant_id, v.product_id, b.qty, b.customer_label, b.note, b.expires_at ?? null, staff(req).id]);
      await syncReserved(c, t.id, b.warehouse_id, b.variant_id);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'stock.reserved', target: { type: 'variant', id: b.variant_id, label: v.name }, after: { qty: b.qty, warehouse: w.name, for: b.customer_label } });
      return res;
    });
    reply.code(201); return r;
  });

  app.delete('/inventory/reservations/:id', { preHandler: need('inventory.adjust') }, async (req) => {
    const t = tenant(req); const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return withTenant(t.id, async (c) => {
      const r = await row<any>(c, `SELECT * FROM stock_reservations WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [t.id, id]);
      if (!r) throw errors.notFound('Reservation');
      if (r.status !== 'held') throw errors.state('Reservation is already closed', 'الحجز مقفول بالفعل');
      await c.query(`UPDATE stock_reservations SET status='released', released_by=$3, released_at=now() WHERE tenant_id=$1 AND id=$2`, [t.id, id, staff(req).id]);
      await syncReserved(c, t.id, r.warehouse_id, r.variant_id);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'stock.reservation_released', target: { type: 'reservation', id, label: r.customer_label || String(r.qty) } });
      return { ok: true };
    });
  });

  /* ---------- store-wide inventory settings ---------- */
  app.put('/inventory/settings', { preHandler: need('settings.manage') }, async (req) => {
    const t = tenant(req);
    const b = z.object({ allow_negative: z.boolean(), approval_value: z.coerce.number().min(0).max(1e9), near_expiry_days: z.coerce.number().int().min(1).max(365), dead_stock_days: z.coerce.number().int().min(7).max(730) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const r = await row<any>(c, `UPDATE tenants SET settings = jsonb_set(coalesce(settings,'{}'::jsonb), '{inventory}', $2::jsonb, true) WHERE id=$1 RETURNING settings`, [t.id, JSON.stringify(b)]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'inventory.settings_updated', target: { type: 'settings', id: t.id, label: 'inventory' }, after: b });
      return invSettings(r!.settings);
    });
  });
}
