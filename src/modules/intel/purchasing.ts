import { PoolClient } from 'pg';
import { pq, row, rows, withTenant } from '../../platform/db';
import { num, q4 } from '../inventory/service';
import { notify } from '../messaging/service';
import { cover } from './analytics';

/**
 * The purchase order that writes itself.
 *
 * M8 already answers "what is short" from the reorder points. This adds the part that makes it useful
 * without a person watching: it looks at how fast things are actually leaving, works out what will run
 * out before the supplier could possibly deliver, and puts a **draft** in front of the buyer with the
 * quantities already worked out.
 *
 * It stops at a draft on purpose. Sending an order commits the shop's money to somebody outside it, and
 * the difference between a system that helps and a system that frightens people is whether it does that
 * on its own. A shop that wants it fully automatic can say so — per supplier, with a ceiling on the value —
 * and even then the order is written down as having been sent by a rule and not by a person.
 */

export type AutoPurchaseSettings = { enabled: boolean; horizon_days: number; send: boolean; max_value: number };
export const DEFAULT_AUTO_PURCHASE: AutoPurchaseSettings = { enabled: false, horizon_days: 7, send: false, max_value: 0 };
export function autoPurchaseSettings(raw: any): AutoPurchaseSettings {
  const s = raw?.auto_purchase || {};
  return {
    enabled: !!s.enabled,
    horizon_days: Math.min(60, Math.max(1, Number(s.horizon_days) || DEFAULT_AUTO_PURCHASE.horizon_days)),
    send: !!s.send,
    max_value: Math.max(0, Number(s.max_value) || 0),
  };
}

/**
 * What to order, grouped by the supplier who actually sells it. The quantity is what covers the horizon
 * plus the supplier's own lead time, rounded up to the pack they sell in — ordering seven of something
 * that comes in boxes of twelve is how a buyer learns to ignore suggestions.
 */
export async function plan(c: PoolClient, tenantId: string, s: AutoPurchaseSettings): Promise<any[]> {
  const soon = await cover(c, tenantId, { days: 30, within: s.horizon_days, limit: 500 });
  if (!soon.length) return [];
  const withSupplier = soon.filter((x) => x.supplier_id);
  if (!withSupplier.length) return [];
  const sup = await rows<any>(c, `
    SELECT sp.supplier_id, sp.variant_id, sp.cost, sp.last_cost, sp.pack_size, sp.lead_time_days, su.name AS supplier, su.lead_time_days AS supplier_lead
      FROM supplier_products sp JOIN suppliers su ON su.id=sp.supplier_id AND su.tenant_id=sp.tenant_id
     WHERE sp.tenant_id=$1 AND sp.variant_id = ANY($2::uuid[]) AND sp.is_preferred AND su.status='active'`,
    [tenantId, withSupplier.map((x) => x.variant_id)]);
  const by = new Map<string, any>();
  for (const item of withSupplier) {
    const link = sup.find((x) => x.variant_id === item.variant_id && x.supplier_id === item.supplier_id);
    if (!link) continue;
    const lead = Math.max(1, Number(link.lead_time_days ?? link.supplier_lead ?? 2));
    // enough to get through the wait and the horizon after it, less what is already on the shelf
    const need = Math.max(0, item.rate * (lead + s.horizon_days) - item.available);
    if (need <= 0) continue;
    const pack = Math.max(1, Number(link.pack_size) || 1);
    const qty = Math.ceil(need / pack) * pack;
    const cost = num(link.last_cost ?? link.cost ?? 0);
    const g = by.get(item.supplier_id) || { supplier_id: item.supplier_id, supplier: link.supplier, warehouse_id: item.warehouse_id, lines: [], total: 0 };
    g.lines.push({ variant_id: item.variant_id, name: item.name, qty: q4(qty), unit_cost: cost, days_left: item.days_left, rate: item.rate, pack_size: pack });
    g.total = Math.round((g.total + qty * cost) * 100) / 100;
    by.set(item.supplier_id, g);
  }
  return [...by.values()].filter((g) => g.lines.length);
}

/** Turns the plan into real drafts, skipping any supplier who already has one waiting to be looked at. */
export async function draftFromPlan(c: PoolClient, tenantId: string, s: AutoPurchaseSettings, userId: string | null): Promise<{ created: any[]; skipped: any[] }> {
  const groups = await plan(c, tenantId, s);
  const created: any[] = []; const skipped: any[] = [];
  const { createPo } = await import('../supply/purchasing');
  for (const g of groups) {
    const open = await row<any>(c, `SELECT code FROM purchase_orders WHERE tenant_id=$1 AND supplier_id=$2 AND status='draft'`, [tenantId, g.supplier_id]);
    if (open) { skipped.push({ supplier: g.supplier, why: `فيه مسودة مفتوحة بالفعل (${open.code})` }); continue; }
    if (s.max_value && g.total > s.max_value) { skipped.push({ supplier: g.supplier, why: `قيمته ${g.total} أكبر من الحد اللي حطيته` }); continue; }
    const po = await createPo(c, {
      tenantId, actor: { type: 'system', id: null, label: 'auto purchasing' }, userId, userLabel: 'الطلب التلقائي',
    } as any, {
      supplier_id: g.supplier_id, warehouse_id: g.warehouse_id,
      note: `اتجهّز لوحده: أصناف هتخلص خلال ${s.horizon_days} يوم`,
      lines: g.lines.map((l: any) => ({ variant_id: l.variant_id, qty: l.qty, unit_cost: l.unit_cost })),
    });
    created.push({ supplier: g.supplier, code: po.order?.code || po.code, total: g.total, lines: g.lines.length });
  }
  return { created, skipped };
}

/** Once a day, for every shop that asked for it. */
let lastDay = '';
export async function autoPurchaseTick(): Promise<void> {
  const day = new Date().toISOString().slice(0, 10);
  if (lastDay === day) return;
  const shops = await pq<any>(`
    SELECT t.id, t.settings FROM tenants t
     WHERE t.status='active'
       AND EXISTS (SELECT 1 FROM tenant_modules m WHERE m.tenant_id=t.id AND m.module='auto_purchase' AND m.enabled)`);
  lastDay = day;
  for (const t of shops) {
    const s = autoPurchaseSettings(t.settings);
    if (!s.enabled) continue;
    await withTenant(t.id, async (c) => {
      const out = await draftFromPlan(c, t.id, s, null);
      if (!out.created.length) return;
      await notify(c, t.id, {
        kind: 'auto_purchase', severity: 'info', permission: 'purchase.request',
        title: `${out.created.length} طلب شراء اتجهّز لوحده`,
        body: out.created.map((x) => `• ${x.supplier} — ${x.lines} صنف بـ${x.total}`).join('\n') + '\n\nراجعهم وابعتهم لما تشوفهم مظبوطين.',
        link: '/purchases', dedupeKey: `auto_purchase:${day}`,
      });
    }).catch(() => undefined);
  }
}
