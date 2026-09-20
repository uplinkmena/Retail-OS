import { PoolClient } from 'pg';
import { pq, row, rows, withTenant } from '../../platform/db';
import { tickDue } from './outbox';
import { invSettings } from '../inventory/service';
import { money, moneyOrBlank, notify, qty as qtyText, queueToOwners, storeInfo, StoreInfo, whenText } from './service';

/**
 * What the owner reads without opening the app: the day in one message, and the two warnings that cost money
 * when nobody notices them — the shelf that ran out and the lot that is about to expire.
 *
 * Every figure here is read back out of the same tables the screens read, in the store's own timezone, so the
 * report and the home screen can never disagree with each other.
 */

export type DayFigures = {
  date: string; sales: number; invoices: number; returns: number; credit: number; profit: number;
  collected: number; cash: number; cash_diff: number; open_shifts: number; low_stock: number;
  top: { name: string; qty: number }[];
};

/** The day's numbers for one store, `offset` days back from today in that store's own timezone. */
export async function dayFigures(c: PoolClient, tenantId: string, timezone: string, offset = 0): Promise<DayFigures> {
  const win = `(date_trunc('day', now() AT TIME ZONE $2) - ($3 || ' days')::interval)`;
  const p = [tenantId, timezone, String(offset)];
  const sales = await row<any>(c, `
    SELECT coalesce(sum(total) FILTER (WHERE kind='sale'), 0) AS sales,
           count(*) FILTER (WHERE kind='sale') AS invoices,
           coalesce(sum(total) FILTER (WHERE kind='return'), 0) AS returns,
           coalesce(sum(credit_total) FILTER (WHERE kind='sale'), 0) AS credit,
           coalesce(sum(total - tax_total - coalesce(cost_total, 0)) FILTER (WHERE kind='sale'), 0) AS profit
      FROM sales
     WHERE tenant_id=$1 AND status='completed'
       AND completed_at >= ${win} AT TIME ZONE $2 AND completed_at < (${win} + interval '1 day') AT TIME ZONE $2`, p);
  const money_in = await row<any>(c, `
    SELECT coalesce(sum(-amount) FILTER (WHERE kind='payment'), 0) AS collected
      FROM customer_ledger
     WHERE tenant_id=$1 AND at >= ${win} AT TIME ZONE $2 AND at < (${win} + interval '1 day') AT TIME ZONE $2`, p);
  // the drawer, counted the same way a shift close counts it: payments in, change and refunds out, plus cash moves
  const drawer = await row<any>(c, `
    WITH d AS (SELECT ${win} AT TIME ZONE $2 AS s, (${win} + interval '1 day') AT TIME ZONE $2 AS e)
    SELECT
      coalesce((SELECT sum(p.amount * CASE WHEN s.kind='return' THEN -1 ELSE 1 END) FROM sale_payments p JOIN sales s ON s.id=p.sale_id AND s.tenant_id=p.tenant_id, d
                 WHERE p.tenant_id=$1 AND p.method='cash' AND s.status='completed' AND s.completed_at >= d.s AND s.completed_at < d.e), 0)
      - coalesce((SELECT sum(s.change_given) FROM sales s, d WHERE s.tenant_id=$1 AND s.status='completed' AND s.kind='sale' AND s.completed_at >= d.s AND s.completed_at < d.e), 0)
      + coalesce((SELECT sum(m.amount * CASE WHEN m.kind='in' THEN 1 ELSE -1 END) FROM cash_movements m, d WHERE m.tenant_id=$1 AND m.at >= d.s AND m.at < d.e), 0) AS cash,
      coalesce((SELECT sum(sh.variance) FROM shifts sh, d WHERE sh.tenant_id=$1 AND sh.status='closed' AND sh.closed_at >= d.s AND sh.closed_at < d.e), 0) AS cash_diff,
      (SELECT count(*)::int FROM shifts WHERE tenant_id=$1 AND status='open') AS open_shifts`, p);
  const top = await rows<any>(c, `
    WITH d AS (SELECT ${win} AT TIME ZONE $2 AS s, (${win} + interval '1 day') AT TIME ZONE $2 AS e)
    SELECT l.name, sum(l.qty) AS qty FROM sale_lines l JOIN sales s ON s.id=l.sale_id AND s.tenant_id=l.tenant_id, d
     WHERE l.tenant_id=$1 AND s.status='completed' AND s.kind='sale' AND s.completed_at >= d.s AND s.completed_at < d.e
     GROUP BY l.name ORDER BY sum(l.qty) DESC LIMIT 5`, p);
  const low = await row<any>(c, `SELECT count(*)::int AS n FROM stock_levels l JOIN products pr ON pr.id=l.product_id AND pr.tenant_id=l.tenant_id
     WHERE l.tenant_id=$1 AND pr.status='active' AND l.reorder_point IS NOT NULL AND l.on_hand <= l.reorder_point`, [tenantId]);
  // its own parameter list: postgres cannot type a parameter the statement never uses
  const when = await row<any>(c, `SELECT to_char(date_trunc('day', now() AT TIME ZONE $1) - ($2 || ' days')::interval, 'YYYY-MM-DD') AS d`, [timezone, String(offset)]);
  return {
    date: when!.d,
    sales: Number(sales!.sales), invoices: Number(sales!.invoices), returns: Number(sales!.returns), credit: Number(sales!.credit), profit: Number(sales!.profit),
    collected: Number(money_in!.collected), cash: Number(drawer!.cash), cash_diff: Number(drawer!.cash_diff), open_shifts: Number(drawer!.open_shifts),
    low_stock: Number(low!.n), top: top.map((t) => ({ name: t.name, qty: Number(t.qty) })),
  };
}

/** "لبن جهينة — 1 لتر" the way every other screen writes it. */
const label = (r: { name: string; variant_name: string | null }) => (r.variant_name ? `${r.name} — ${r.variant_name}` : r.name);

const signed = (n: number) => (Math.abs(n) < 0.005 ? '' : `${n < 0 ? '−' : '+'}${money(Math.abs(n))}`);

/** Turns the day's numbers into the variables the owner's template asks for. */
export function reportVars(f: DayFigures, store: StoreInfo): Record<string, string> {
  return {
    date: whenText(`${f.date}T12:00:00Z`, store.timezone, false),
    sales: money(f.sales),
    invoices: String(f.invoices),
    average: money(f.invoices ? f.sales / f.invoices : 0),
    profit: money(f.profit),
    returns: moneyOrBlank(f.returns),
    credit: moneyOrBlank(f.credit),
    collected: moneyOrBlank(f.collected),
    cash: money(f.cash),
    cash_diff: signed(f.cash_diff),
    open_shifts: f.open_shifts ? String(f.open_shifts) : '',
    low_stock: String(f.low_stock),
    top_items: f.top.length ? f.top.map((t) => `• ${t.name} — ${qtyText(t.qty)}`).join('\n') : 'مفيش مبيعات النهاردة',
  };
}

/** Builds and queues one store's report for a given local day. Returns how many owner numbers it went to. */
export async function queueDailyReport(c: PoolClient, store: StoreInfo, offset = 0): Promise<{ queued: number; figures: DayFigures }> {
  const f = await dayFigures(c, store.id, store.timezone, offset);
  const queued = await queueToOwners(c, store.id, {
    event: 'owner_daily_report', vars: reportVars(f, store), dedupeKey: `daily:${f.date}`, force: false,
  }, store);
  return { queued, figures: f };
}

/* ------------------------------------------------------------------ the clock */

type TenantRow = { id: string; timezone: string };

async function activeStores(module: string): Promise<TenantRow[]> {
  return pq<TenantRow>(`SELECT t.id, coalesce(t.timezone, 'Africa/Cairo') AS timezone FROM tenants t
     WHERE t.status='active' AND EXISTS (SELECT 1 FROM tenant_modules m WHERE m.tenant_id=t.id AND m.module=$1 AND m.enabled)`, [module]);
}

/** Once a minute: any store whose report hour has arrived and whose report has not gone out for that day. */
export async function dailyReportTick(force = false): Promise<number> {
  if (!force && !(await tickDue('daily', 55))) return 0;
  let sent = 0;
  for (const t of await activeStores('owner_daily_report')) {
    try {
      await withTenant(t.id, async (c) => {
        const store = await storeInfo(c, t.id);
        if (!store) return;
        const cfg = store.messaging.daily_report;
        if (!cfg.enabled || !store.messaging.owner_phones.length) return;
        const when = await row<any>(c, `SELECT (now() AT TIME ZONE $1)::time >= $2::time AS due`, [store.timezone, cfg.time]);
        if (!when?.due) return;
        const r = await queueDailyReport(c, store, 0);
        sent += r.queued;
      });
    } catch { /* one store's report never stops another's */ }
  }
  return sent;
}

/**
 * Every quarter of an hour: what is short and what is about to expire. Both land in the notification centre,
 * and go out on WhatsApp too when the store switched that alert on and gave us an owner number.
 */
export async function stockSweepTick(force = false): Promise<number> {
  if (!force && !(await tickDue('sweep', 890))) return 0;
  let n = 0;
  for (const t of await activeStores('inventory')) {
    try {
      await withTenant(t.id, async (c) => {
        const store = await storeInfo(c, t.id);
        if (!store) return;
        const today = (await row<any>(c, `SELECT to_char(now() AT TIME ZONE $1, 'YYYY-MM-DD') AS d`, [store.timezone]))!.d;
        const inv = invSettings(store.settings);

        if (store.messaging.alerts.low_stock) {
          const low = await rows<any>(c, `
            SELECT p.name, v.name AS variant_name, l.on_hand, l.reorder_point, w.name AS warehouse
              FROM stock_levels l
              JOIN products p ON p.id=l.product_id AND p.tenant_id=l.tenant_id
              JOIN product_variants v ON v.id=l.variant_id AND v.tenant_id=l.tenant_id
              JOIN warehouses w ON w.id=l.warehouse_id AND w.tenant_id=l.tenant_id
             WHERE l.tenant_id=$1 AND p.status='active' AND v.status='active' AND l.reorder_point IS NOT NULL AND l.on_hand <= l.reorder_point
             ORDER BY (l.reorder_point - l.on_hand) DESC LIMIT 20`, [t.id]);
          if (low.length) {
            const lines = low.map((r) => `• ${label(r)} — باقي ${qtyText(r.on_hand)} (الحد ${qtyText(r.reorder_point)})`);
            await notify(c, t.id, {
              kind: 'low_stock', severity: 'warn', title: `${low.length} صنف وصل حد إعادة الطلب`,
              body: lines.slice(0, 5).join('\n'), link: '/stock?filter=low', permission: 'inventory.view',
              dedupeKey: `low_stock:${today}`, data: { count: low.length },
            });
            n += await queueToOwners(c, t.id, { event: 'low_stock', vars: { items: lines.join('\n'), count: String(low.length) }, dedupeKey: `low_stock:${today}` }, store);
          }
        }

        if (store.messaging.alerts.expiry) {
          const soon = await rows<any>(c, `
            SELECT p.name, v.name AS variant_name, b.batch_no, b.qty, b.expires_on,
                   (b.expires_on - (now() AT TIME ZONE $2)::date) AS days
              FROM stock_batches b
              JOIN products p ON p.id=b.product_id AND p.tenant_id=b.tenant_id
              JOIN product_variants v ON v.id=b.variant_id AND v.tenant_id=b.tenant_id
             WHERE b.tenant_id=$1 AND b.qty > 0 AND b.expires_on IS NOT NULL
               AND b.expires_on >= (now() AT TIME ZONE $2)::date
               AND b.expires_on <= (now() AT TIME ZONE $2)::date + ($3 || ' days')::interval
             ORDER BY b.expires_on LIMIT 20`, [t.id, store.timezone, String(inv.near_expiry_days)]);
          if (soon.length) {
            const lines = soon.map((r) => `• ${label(r)} — ${qtyText(r.qty)} تنتهي بعد ${Number(r.days)} يوم`);
            await notify(c, t.id, {
              kind: 'expiry_soon', severity: 'warn', title: `${soon.length} تشغيلة قربت تنتهي`,
              body: lines.slice(0, 5).join('\n'), link: '/stock/expiry', permission: 'inventory.view',
              dedupeKey: `expiry:${today}`, data: { count: soon.length },
            });
            n += await queueToOwners(c, t.id, { event: 'expiry_soon', vars: { items: lines.join('\n'), count: String(soon.length) }, dedupeKey: `expiry:${today}` }, store);
          }
        }
      });
    } catch { /* keep sweeping the other stores */ }
  }
  return n;
}
