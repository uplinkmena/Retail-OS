import { PoolClient } from 'pg';
import { pq, row, rows, withTenant } from '../../platform/db';
import { num } from '../inventory/service';
import { notify } from '../messaging/service';
import { cover } from './analytics';

/**
 * The things a shop would have noticed if anybody had been looking.
 *
 * M5 already warns about what has *already* happened — a shelf that is short, a drawer that did not
 * balance. These are the ones that need arithmetic over time: something that **will** run out on Thursday
 * at the rate it is selling, a supplier who has not answered in four days, an order nobody has touched
 * since the morning. Each one is written once a day at most (the dedupe key carries the store's own date),
 * because an alert that arrives every five minutes is an alert nobody reads.
 */

const dayKey = (tz: string) => new Date().toLocaleDateString('en-CA', { timeZone: tz });

export type AlertSettings = { cover_days: number; po_silent_days: number; order_stuck_hours: number };
export const DEFAULT_ALERTS: AlertSettings = { cover_days: 7, po_silent_days: 3, order_stuck_hours: 6 };
export function alertSettings(raw: any): AlertSettings {
  const s = raw?.alerts || {};
  return {
    cover_days: Math.min(60, Math.max(1, Number(s.cover_days) || DEFAULT_ALERTS.cover_days)),
    po_silent_days: Math.min(30, Math.max(1, Number(s.po_silent_days) || DEFAULT_ALERTS.po_silent_days)),
    order_stuck_hours: Math.min(72, Math.max(1, Number(s.order_stuck_hours) || DEFAULT_ALERTS.order_stuck_hours)),
  };
}

/** What will run out, and when — the alert that lets somebody actually do something about it. */
export async function runningOut(c: PoolClient, tenantId: string, tz: string, s: AlertSettings): Promise<number> {
  const soon = await cover(c, tenantId, { days: 30, within: s.cover_days, limit: 12 });
  if (!soon.length) return 0;
  const worst = soon.slice(0, 5).map((x) => `• ${x.name} — ${x.days_left} يوم (${x.warehouse})`).join('\n');
  const id = await notify(c, tenantId, {
    kind: 'stock_cover', severity: 'warn', permission: 'inventory.view',
    title: `${soon.length} صنف هيخلص خلال ${s.cover_days} يوم`,
    body: `على معدل البيع الحالي:\n${worst}${soon.length > 5 ? `\n… و${soon.length - 5} غيرهم` : ''}`,
    link: '/stock', dedupeKey: `cover:${dayKey(tz)}`,
    data: { items: soon.slice(0, 12).map((x) => ({ variant_id: x.variant_id, name: x.name, days_left: x.days_left })) },
  });
  return id ? 1 : 0;
}

/** A purchase order that went out and came back to nothing. */
export async function silentSuppliers(c: PoolClient, tenantId: string, tz: string, s: AlertSettings): Promise<number> {
  const late = await rows<any>(c, `
    SELECT p.id, p.code, p.sent_at, su.name AS supplier
      FROM purchase_orders p JOIN suppliers su ON su.id=p.supplier_id AND su.tenant_id=p.tenant_id
     WHERE p.tenant_id=$1 AND p.status='sent' AND p.sent_at < now() - ($2 || ' days')::interval
     ORDER BY p.sent_at LIMIT 10`, [tenantId, s.po_silent_days]);
  let n = 0;
  for (const p of late) {
    const id = await notify(c, tenantId, {
      kind: 'po_silent', severity: 'warn', permission: 'supplier.view',
      title: `${p.supplier} مارّدش على طلب ${p.code}`,
      body: `الطلب اتبعت من ${s.po_silent_days} يوم أو أكتر ولسه مفيش رد. اتصل بيه أو سجّل رده بنفسك.`,
      link: `/purchases/${p.id}`, dedupeKey: `po_silent:${p.id}:${dayKey(tz)}`,
    });
    if (id) n++;
  }
  return n;
}

/** An order that has been sitting in the same state since the morning. */
export async function stuckOrders(c: PoolClient, tenantId: string, tz: string, s: AlertSettings): Promise<number> {
  const stuck = await rows<any>(c, `
    SELECT o.id, o.code, o.status, o.updated_at, o.customer_label
      FROM orders o
     WHERE o.tenant_id=$1 AND o.status IN ('placed', 'confirmed', 'preparing', 'ready', 'out_for_delivery')
       AND o.updated_at < now() - ($2 || ' hours')::interval
     ORDER BY o.updated_at LIMIT 10`, [tenantId, s.order_stuck_hours]);
  if (!stuck.length) return 0;
  const id = await notify(c, tenantId, {
    kind: 'orders_stuck', severity: 'warn', permission: 'order.view',
    title: `${stuck.length} طلب واقف من أكتر من ${s.order_stuck_hours} ساعة`,
    body: stuck.slice(0, 5).map((o) => `• ${o.code} — ${o.customer_label || ''}`).join('\n'),
    link: '/orders', dedupeKey: `orders_stuck:${dayKey(tz)}`,
  });
  return id ? 1 : 0;
}

/** Money sitting on the shelf doing nothing — the quietest way a shop runs out of cash. */
export async function tiedUpCash(c: PoolClient, tenantId: string, tz: string): Promise<number> {
  const r = await row<any>(c, `
    SELECT count(*)::int AS items, coalesce(sum(l.on_hand * coalesce(l.avg_cost, 0)), 0) AS value
      FROM stock_levels l
      JOIN product_variants v ON v.id=l.variant_id AND v.tenant_id=l.tenant_id
      JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
     WHERE l.tenant_id=$1 AND l.on_hand > 0 AND p.status='active'
       -- an item added this week has not «not sold for three months»: only goods on the shelf that long are counted
       AND p.created_at < now() - interval '90 days'
       AND NOT EXISTS (SELECT 1 FROM stock_moves m WHERE m.tenant_id=l.tenant_id AND m.variant_id=l.variant_id
                        AND m.reason='sale' AND m.at > now() - interval '90 days')`, [tenantId]);
  if (!r || Number(r.items) < 5 || num(r.value) <= 0) return 0;
  const id = await notify(c, tenantId, {
    kind: 'dead_stock', severity: 'info', permission: 'report.view',
    title: `${r.items} صنف مامشيش من 3 شهور`,
    body: `فلوس واقفة على الرف قيمتها ${num(r.value)}. شوفها في التحليلات وقرر: عرض، تحويل لفرع تاني، ولا إعدام.`,
    link: '/analytics', dedupeKey: `dead_stock:${dayKey(tz)}`,
  });
  return id ? 1 : 0;
}

/** Runs the whole set for every store that switched smart alerts on. Woken by the dispatcher's clock. */
export async function smartAlertTick(): Promise<void> {
  const shops = await pq<any>(`
    SELECT t.id, t.timezone, t.settings FROM tenants t
     WHERE t.status='active'
       AND EXISTS (SELECT 1 FROM tenant_modules m WHERE m.tenant_id=t.id AND m.module='smart_alerts' AND m.enabled)`);
  for (const t of shops) {
    const tz = t.timezone || 'Africa/Cairo';
    const s = alertSettings(t.settings);
    await withTenant(t.id, async (c) => {
      const mods = new Set((await rows<any>(c, `SELECT module FROM tenant_modules WHERE tenant_id=$1 AND enabled`, [t.id])).map((r) => r.module));
      if (mods.has('inventory')) await runningOut(c, t.id, tz, s).catch(() => 0);
      if (mods.has('purchasing')) await silentSuppliers(c, t.id, tz, s).catch(() => 0);
      if (mods.has('online_store')) await stuckOrders(c, t.id, tz, s).catch(() => 0);
      if (mods.has('inventory')) await tiedUpCash(c, t.id, tz).catch(() => 0);
    }).catch(() => undefined);
  }
}
