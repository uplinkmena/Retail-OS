import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { nextCounter } from '../catalog/service';
import { num } from '../inventory/service';

// kept apart from the floor service so the order hook reaches it without pulling the till's engine into a cycle

type TicketItem = { variant_id: string; name: string; qty: number; note?: string | null; seat?: number | null; void?: boolean; item_id?: string };

/**
 * Splits items across the stations that cook them (by category; a station with no categories takes what
 * nobody else claims) and writes one ticket per station. With no stations set up, one ticket for the kitchen.
 */
export async function createTicket(c: PoolClient, tenantId: string, t: { branchId: string; source: 'table' | 'takeaway' | 'order'; sourceId: string | null; label: string; note?: string | null; items: TicketItem[] }): Promise<string[]> {
  if (!t.items.length) return [];
  const stations = await rows<any>(c, `SELECT id, category_ids FROM kitchen_stations WHERE tenant_id=$1 AND branch_id=$2 AND status='active' ORDER BY sort, name`, [tenantId, t.branchId]);
  const cats = await rows<any>(c, `SELECT v.id, p.category_id FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id WHERE v.tenant_id=$1 AND v.id = ANY($2::uuid[])`,
    [tenantId, [...new Set(t.items.map((i) => i.variant_id))]]);
  const catOf = new Map(cats.map((x) => [x.id, x.category_id]));
  const catchAll = stations.find((s) => !(s.category_ids || []).length);
  const groups = new Map<string, TicketItem[]>();
  for (const it of t.items) {
    const cat = catOf.get(it.variant_id);
    const st = stations.find((s) => cat && (s.category_ids || []).includes(cat)) || catchAll;
    // with stations set up, an item no station cooks (a bottle of water) does not go to the kitchen at all
    if (stations.length && !st) continue;
    const key = st?.id || '';
    groups.set(key, [...(groups.get(key) || []), it]);
  }
  const ids: string[] = [];
  for (const [stationId, items] of groups) {
    const n = await nextCounter(c, tenantId, 'kitchen_ticket');
    const r = await row<any>(c, `INSERT INTO kitchen_tickets (tenant_id, branch_id, station_id, code, source, source_id, label, items, note) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [tenantId, t.branchId, stationId || null, String(n), t.source, t.sourceId, t.label, JSON.stringify(items.map((i) => ({ name: i.name, qty: i.qty, note: i.note ?? null, seat: i.seat ?? null, void: !!i.void }))), t.note ?? null]);
    ids.push(r!.id);
  }
  return ids;
}

const NEXT: Record<string, string[]> = { new: ['preparing', 'ready', 'void'], preparing: ['ready', 'new', 'void'], ready: ['served', 'preparing'], served: ['ready'], void: [] };

/** The kitchen bumps a ticket along; a mistaken bump can be taken back one step. */
export async function bumpTicket(c: PoolClient, tenantId: string, id: string, to: string): Promise<any> {
  const t = await row<any>(c, `SELECT * FROM kitchen_tickets WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenantId, id]);
  if (!t) throw errors.notFound('Ticket');
  if (!NEXT[t.status]?.includes(to)) throw errors.state(`Cannot go from ${t.status} to ${to}`, 'مينفعش تنقل التذكرة للحالة دي');
  const stamp = to === 'preparing' ? ', started_at=coalesce(started_at, now())' : to === 'ready' ? ', ready_at=now()' : to === 'served' ? ', served_at=now()' : '';
  return row<any>(c, `UPDATE kitchen_tickets SET status=$3 ${stamp} WHERE tenant_id=$1 AND id=$2 RETURNING *`, [tenantId, id, to]);
}

/** A takeaway sale at the till goes to the kitchen as it is paid. */
export async function ticketForSale(c: PoolClient, tenantId: string, sale: { id: string; code: string; branch_id: string }): Promise<string[]> {
  const lines = await rows<any>(c, `SELECT l.variant_id, l.name, l.qty, l.note FROM sale_lines l JOIN products p ON p.id=l.product_id AND p.tenant_id=l.tenant_id
     WHERE l.tenant_id=$1 AND l.sale_id=$2 AND (p.sku IS NULL OR left(p.sku, 2) <> '__') ORDER BY l.sort`, [tenantId, sale.id]);
  return createTicket(c, tenantId, { branchId: sale.branch_id, source: 'takeaway', sourceId: sale.id, label: `تيك أواي ${sale.code}`, items: lines.map((l) => ({ variant_id: l.variant_id, name: l.name, qty: num(l.qty), note: l.note })) });
}

/** An online or phone order goes to the kitchen when the shop confirms it, once. */
export async function ticketForOrder(c: PoolClient, tenantId: string, order: { id: string; code: string; branch_id: string; type: string }): Promise<string[]> {
  if (await row(c, `SELECT 1 FROM kitchen_tickets WHERE tenant_id=$1 AND source='order' AND source_id=$2`, [tenantId, order.id])) return [];
  const lines = await rows<any>(c, `SELECT l.variant_id, l.name, l.qty, l.note FROM order_lines l JOIN products p ON p.id=l.product_id AND p.tenant_id=l.tenant_id
     WHERE l.tenant_id=$1 AND l.order_id=$2 AND (p.sku IS NULL OR left(p.sku, 2) <> '__') ORDER BY l.sort`, [tenantId, order.id]);
  return createTicket(c, tenantId, { branchId: order.branch_id, source: 'order', sourceId: order.id, label: `${order.code} · ${order.type === 'delivery' ? 'توصيل' : 'استلام'}`, items: lines.map((l) => ({ variant_id: l.variant_id, name: l.name, qty: num(l.qty), note: l.note })) });
}

/** Whether this store runs a kitchen screen. */
export async function kitchenOn(c: PoolClient, tenantId: string): Promise<boolean> {
  return !!(await row(c, `SELECT 1 FROM tenant_modules WHERE tenant_id=$1 AND module='kitchen' AND enabled`, [tenantId]));
}
