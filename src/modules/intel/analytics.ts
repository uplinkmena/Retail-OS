import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { num } from '../inventory/service';

/**
 * The shop's own numbers.
 *
 * Two rules. **Every figure is computed from the rows that already exist** — no counter is kept up to date
 * by hand anywhere, because a counter and a ledger always disagree eventually and the ledger is the one
 * that is right. And **the day belongs to the shop, not to the server**: every bucket is cut in the store's
 * own timezone, so "yesterday" means the day the shop had, not the twenty-four hours before midnight UTC.
 *
 * Profit appears only where the caller may see cost. It is `total − tax − cost`, the same arithmetic the
 * till records at the moment of sale, so it never drifts with today's purchase price.
 */

export type Span = { from: string; to: string; branchId?: string | null; timezone: string };

/** The where-clause every query here shares, so a figure on one card cannot mean something else on another. */
const SALES_WHERE = `s.tenant_id=$1 AND s.status='completed'
  AND (s.completed_at AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date
  AND ($5::uuid IS NULL OR s.branch_id=$5)`;
const args = (t: string, q: Span) => [t, q.from, q.to, q.timezone, q.branchId ?? null];

export type Totals = {
  revenue: number; invoices: number; items: number; returns: number; returns_count: number;
  discounts: number; tax: number; credit: number; basket: number; profit?: number; margin?: number;
};

/** The headline: what came in, what went back out, and — for whoever may see it — what was left over. */
export async function totals(c: PoolClient, tenantId: string, q: Span, withCost: boolean): Promise<Totals> {
  const r = await row<any>(c, `
    SELECT coalesce(sum(s.total) FILTER (WHERE s.kind='sale'), 0) AS revenue,
           count(*) FILTER (WHERE s.kind='sale')::int AS invoices,
           coalesce(sum(s.qty_total) FILTER (WHERE s.kind='sale'), 0) AS items,
           coalesce(sum(s.total) FILTER (WHERE s.kind='return'), 0) AS returns,
           count(*) FILTER (WHERE s.kind='return')::int AS returns_count,
           coalesce(sum(s.discount_total), 0) AS discounts,
           coalesce(sum(s.tax_total) FILTER (WHERE s.kind='sale'), 0) AS tax,
           coalesce(sum(s.credit_total) FILTER (WHERE s.kind='sale'), 0) AS credit,
           coalesce(sum(s.total - s.tax_total - s.cost_total), 0) AS profit
      FROM sales s WHERE ${SALES_WHERE}`, args(tenantId, q));
  const revenue = num(r!.revenue);
  const invoices = Number(r!.invoices);
  const out: Totals = {
    revenue, invoices, items: num(r!.items), returns: num(r!.returns), returns_count: Number(r!.returns_count),
    discounts: num(r!.discounts), tax: num(r!.tax), credit: num(r!.credit),
    basket: invoices ? Math.round((revenue / invoices) * 100) / 100 : 0,
  };
  if (withCost) {
    out.profit = num(r!.profit);
    out.margin = revenue ? Math.round((out.profit / revenue) * 1000) / 10 : 0;
  }
  return out;
}

/** One row per day the shop was open, so a chart is a chart and not a guess about the gaps. */
export async function series(c: PoolClient, tenantId: string, q: Span, withCost: boolean): Promise<any[]> {
  return rows<any>(c, `
    WITH days AS (SELECT generate_series($2::date, $3::date, interval '1 day')::date AS d)
    SELECT to_char(days.d, 'YYYY-MM-DD') AS day,
           coalesce(sum(s.total) FILTER (WHERE s.kind='sale'), 0) AS revenue,
           count(s.id) FILTER (WHERE s.kind='sale')::int AS invoices,
           coalesce(sum(s.total) FILTER (WHERE s.kind='return'), 0) AS returns
           ${withCost ? `, coalesce(sum(s.total - s.tax_total - s.cost_total), 0) AS profit` : ''}
      FROM days
      LEFT JOIN sales s ON s.tenant_id=$1 AND s.status='completed'
        AND (s.completed_at AT TIME ZONE $4)::date = days.d
        AND ($5::uuid IS NULL OR s.branch_id=$5)
     GROUP BY days.d ORDER BY days.d`, args(tenantId, q));
}

/** When the shop is actually busy — the number a rota is written from. */
export async function byHour(c: PoolClient, tenantId: string, q: Span): Promise<any[]> {
  return rows<any>(c, `
    SELECT extract(hour FROM (s.completed_at AT TIME ZONE $4))::int AS hour,
           count(*)::int AS invoices, coalesce(sum(s.total), 0) AS revenue
      FROM sales s WHERE ${SALES_WHERE} AND s.kind='sale'
     GROUP BY 1 ORDER BY 1`, args(tenantId, q));
}

export async function byBranch(c: PoolClient, tenantId: string, q: Span, withCost: boolean): Promise<any[]> {
  return rows<any>(c, `
    SELECT b.id, b.name,
           coalesce(sum(s.total) FILTER (WHERE s.kind='sale'), 0) AS revenue,
           count(s.id) FILTER (WHERE s.kind='sale')::int AS invoices
           ${withCost ? `, coalesce(sum(s.total - s.tax_total - s.cost_total), 0) AS profit` : ''}
      FROM branches b
      LEFT JOIN sales s ON s.tenant_id=b.tenant_id AND s.branch_id=b.id AND s.status='completed'
        AND (s.completed_at AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date
     WHERE b.tenant_id=$1 AND ($5::uuid IS NULL OR b.id=$5)
     GROUP BY b.id, b.name ORDER BY revenue DESC`, args(tenantId, q));
}

export async function byStaff(c: PoolClient, tenantId: string, q: Span): Promise<any[]> {
  return rows<any>(c, `
    SELECT u.id, u.name,
           count(s.id) FILTER (WHERE s.kind='sale')::int AS invoices,
           coalesce(sum(s.total) FILTER (WHERE s.kind='sale'), 0) AS revenue,
           coalesce(sum(s.discount_total) FILTER (WHERE s.kind='sale'), 0) AS discounts,
           count(s.id) FILTER (WHERE s.kind='return')::int AS returns
      FROM users u
      JOIN sales s ON s.tenant_id=u.tenant_id AND s.sold_by=u.id AND s.status='completed'
        AND (s.completed_at AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date
        AND ($5::uuid IS NULL OR s.branch_id=$5)
     WHERE u.tenant_id=$1
     GROUP BY u.id, u.name ORDER BY revenue DESC LIMIT 50`, args(tenantId, q));
}

/** What actually sells. Ranked by money, because a shop lives on money and not on units. */
export async function topItems(c: PoolClient, tenantId: string, q: Span, withCost: boolean, limit = 20): Promise<any[]> {
  return rows<any>(c, `
    SELECT l.variant_id, l.name,
           sum(l.qty * CASE WHEN s.kind='return' THEN -1 ELSE 1 END) AS qty,
           sum(l.total * CASE WHEN s.kind='return' THEN -1 ELSE 1 END) AS revenue
           ${withCost ? `, sum((l.total - l.tax_amount - (l.qty * coalesce(l.unit_cost, 0))) * CASE WHEN s.kind='return' THEN -1 ELSE 1 END) AS profit` : ''}
      FROM sale_lines l
      JOIN sales s ON s.id=l.sale_id AND s.tenant_id=l.tenant_id
     WHERE ${SALES_WHERE}
     GROUP BY l.variant_id, l.name
     HAVING sum(l.qty * CASE WHEN s.kind='return' THEN -1 ELSE 1 END) <> 0
     ORDER BY revenue DESC LIMIT ${Math.min(100, Math.max(1, limit))}`, args(tenantId, q));
}

/** The other end of the same list: what sits on the shelf costing money and selling nothing. */
export async function deadStock(c: PoolClient, tenantId: string, q: { days: number; limit: number }): Promise<any[]> {
  return rows<any>(c, `
    SELECT v.id AS variant_id, coalesce(v.name, p.name) AS name, p.name AS product,
           sum(l.on_hand) AS on_hand, sum(l.on_hand * coalesce(l.avg_cost, 0)) AS tied_up,
           max(m.at) AS last_sold
      FROM stock_levels l
      JOIN product_variants v ON v.id=l.variant_id AND v.tenant_id=l.tenant_id
      JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
      LEFT JOIN stock_moves m ON m.tenant_id=l.tenant_id AND m.variant_id=l.variant_id AND m.reason='sale'
     WHERE l.tenant_id=$1 AND l.on_hand > 0 AND p.status='active'
     GROUP BY v.id, v.name, p.name
     HAVING max(m.at) IS NULL OR max(m.at) < now() - ($2 || ' days')::interval
     ORDER BY tied_up DESC LIMIT $3`, [tenantId, q.days, q.limit]);
}

export async function byPayment(c: PoolClient, tenantId: string, q: Span): Promise<any[]> {
  return rows<any>(c, `
    SELECT p.method, count(*)::int AS count, coalesce(sum(p.amount), 0) AS amount
      FROM sale_payments p JOIN sales s ON s.id=p.sale_id AND s.tenant_id=p.tenant_id
     WHERE ${SALES_WHERE} AND s.kind='sale'
     GROUP BY p.method ORDER BY amount DESC`, args(tenantId, q));
}

/**
 * How fast one thing leaves the shelf, in units a day, over a window that ignores the days the shop was
 * shut — selling nothing on a Friday the shop is closed is not a slow week.
 */
export async function velocity(c: PoolClient, tenantId: string, variantIds: string[], days = 30): Promise<Map<string, number>> {
  if (!variantIds.length) return new Map();
  const r = await rows<any>(c, `
    SELECT l.variant_id,
           sum(l.qty * CASE WHEN s.kind='return' THEN -1 ELSE 1 END) AS qty,
           count(DISTINCT (s.completed_at)::date)::int AS open_days
      FROM sale_lines l JOIN sales s ON s.id=l.sale_id AND s.tenant_id=l.tenant_id
     WHERE l.tenant_id=$1 AND s.status='completed' AND s.completed_at >= now() - ($3 || ' days')::interval
       AND l.variant_id = ANY($2::uuid[])
     GROUP BY l.variant_id`, [tenantId, variantIds, days]);
  const out = new Map<string, number>();
  for (const x of r) {
    const sold = num(x.qty);
    const open = Math.max(1, Number(x.open_days));
    out.set(x.variant_id, sold > 0 ? Math.round((sold / open) * 1000) / 1000 : 0);
  }
  return out;
}

/**
 * What is about to run out, and how long there is to do something about it. "Cover" is the honest number:
 * how many days the shelf lasts at the rate the thing has actually been selling.
 */
export async function cover(c: PoolClient, tenantId: string, q: { days: number; within: number; limit: number }): Promise<any[]> {
  const live = await rows<any>(c, `
    SELECT l.variant_id, l.warehouse_id, w.name AS warehouse, coalesce(v.name, p.name) AS name, p.name AS product,
           sum(l.on_hand - l.reserved) AS available, max(l.reorder_point) AS reorder_point,
           (SELECT sp.supplier_id FROM supplier_products sp WHERE sp.tenant_id=$1 AND sp.variant_id=l.variant_id AND sp.is_preferred LIMIT 1) AS supplier_id
      FROM stock_levels l
      JOIN product_variants v ON v.id=l.variant_id AND v.tenant_id=l.tenant_id
      JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
      JOIN warehouses w ON w.id=l.warehouse_id AND w.tenant_id=l.tenant_id
     WHERE l.tenant_id=$1 AND p.status='active' AND p.track_inventory
     GROUP BY l.variant_id, l.warehouse_id, w.name, v.name, p.name`, [tenantId]);
  if (!live.length) return [];
  const speed = await velocity(c, tenantId, [...new Set(live.map((x) => x.variant_id))], q.days);
  return live
    .map((x) => {
      const rate = speed.get(x.variant_id) || 0;
      const available = num(x.available);
      const days = rate > 0 ? Math.round((available / rate) * 10) / 10 : null;
      return { ...x, available, rate, days_left: days };
    })
    .filter((x) => x.rate > 0 && x.days_left !== null && x.days_left <= q.within)
    .sort((a, b) => (a.days_left! - b.days_left!))
    .slice(0, q.limit);
}
