import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor, auditIn } from '../../platform/audit';
import { num } from '../inventory/service';
import { nextCounter, writeProduct } from '../catalog/service';
import { completeSale, type PosCtx } from '../pos/sales';

/**
 * The florist (docs/FLORIST.md): an order taken and paid now, delivered on its day in its slot to someone else with a card;
 * the board of the day's deliveries; customers' occasions coming back every year. A bouquet's flowers leave the shelf
 * through its recipe when the order's invoice is made, like a dish's ingredients.
 */

export type FlCtx = { tenantId: string; actor: Actor; userId: string | null; userLabel: string; timezone: string; settings: any; modules: Set<string> };
export const SLOTS = ['9 – 12', '12 – 3', '3 – 6', '6 – 9'];
export const DELIVERY_NAME = 'توصيل ورد';
const r2 = (n: number) => Math.round(n * 100) / 100;

async function deliveryVariant(c: PoolClient, ctx: FlCtx): Promise<string> {
  const v = await row<any>(c, `SELECT v.id FROM products p JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id AND v.is_default WHERE p.tenant_id=$1 AND p.name=$2 AND p.status<>'archived'`, [ctx.tenantId, DELIVERY_NAME]);
  if (v) return v.id;
  const unit = (await row<any>(c, `SELECT id FROM units WHERE tenant_id=$1 AND lower(code)='piece'`, [ctx.tenantId]))!.id;
  const pid = await writeProduct(c, { tenantId: ctx.tenantId, userId: ctx.userId || '', modules: ctx.modules, canPrice: true, canCost: true, settings: ctx.settings, actor: ctx.actor },
    { kind: 'product', name: DELIVERY_NAME, base_unit_id: unit, track_inventory: false, sold_by_weight: false, track_expiry: false, serial_kind: 'none', status: 'active', variants: [{ price: 0 }] });
  return (await row<any>(c, `SELECT id FROM product_variants WHERE tenant_id=$1 AND product_id=$2 AND is_default`, [ctx.tenantId, pid]))!.id;
}

export type OrderIn = {
  customer_id?: string | null; customer_label: string; phone?: string | null; recipient_name: string; recipient_phone?: string | null; address?: string | null; map_url?: string | null;
  pickup?: boolean; deliver_on: string; slot?: string | null; card_message?: string | null; card_from?: string | null; anonymous?: boolean;
  items: { variant_id: string; qty: number; unit_price?: number | null; note?: string | null }[]; delivery_fee?: number; notes?: string | null;
  payments: { method: string; amount: number; reference?: string | null }[];
};
/** The order and its invoice in one go: the bouquets and gifts, the delivery as its own line, paid now (or on account). */
export async function createOrder(c: PoolClient, ctx: FlCtx, pos: PosCtx, b: OrderIn): Promise<any> {
  if (!b.items.length) throw errors.validation('Add a bouquet', 'ضيف بوكيه أو هدية واحدة على الأقل');
  if (!b.pickup && !b.address) throw errors.validation('Where to', 'اكتب عنوان التوصيل، أو خليه استلام من المحل');
  const today = new Date().toLocaleDateString('en-CA', { timeZone: ctx.timezone });
  if (b.deliver_on < today) throw errors.validation('A day gone', 'ميعاد التوصيل فات');
  if (b.card_message && b.card_message.length > 400) throw errors.validation('Card too long', 'رسالة الكارت طويلة');
  const fee = r2(b.pickup ? 0 : b.delivery_fee || 0);
  const code = `FL-${String(await nextCounter(c, ctx.tenantId, 'fl_order')).padStart(5, '0')}`;
  // the bouquets at their own prices (the delivery is the one line priced here)
  const lines: any[] = b.items.map((i) => ({ variant_id: i.variant_id, qty: i.qty, note: i.note ?? null }));
  if (fee > 0) lines.push({ variant_id: await deliveryVariant(c, ctx), qty: 1, unit_price: fee });
  const priced: PosCtx = fee > 0 ? { ...pos, authorized: { userId: ctx.userId || '', label: ctx.userLabel, actions: new Set(['pos.price_override']) }, pos: { ...pos.pos, price_override: true } } : pos;
  const sale = await completeSale(c, priced, { lines, customer_id: b.customer_id ?? null, payments: b.payments as any, note: `${code} — ${b.recipient_name}، ${b.deliver_on}` } as any);
  const sl = await rows<any>(c, `SELECT variant_id, name, qty, total FROM sale_lines WHERE tenant_id=$1 AND sale_id=$2 ORDER BY sort`, [ctx.tenantId, sale.id]);
  const items = sl.filter((l, i) => !(fee > 0 && i === sl.length - 1)).map((l) => ({ variant_id: l.variant_id, name: l.name, qty: num(l.qty), amount: num(l.total) }));
  const o = await row<any>(c, `INSERT INTO fl_orders (tenant_id, code, branch_id, customer_id, customer_label, phone, recipient_name, recipient_phone, address, map_url, pickup, deliver_on, slot, card_message, card_from, anonymous, items, delivery_fee, total, sale_id, notes, created_by, by_label)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23) RETURNING *`,
    [ctx.tenantId, code, pos.branchId, b.customer_id ?? null, b.customer_label, b.phone ?? null, b.recipient_name, b.recipient_phone ?? null, b.pickup ? null : b.address ?? null, b.map_url ?? null, !!b.pickup, b.deliver_on, b.slot ?? null,
      b.card_message ?? null, b.anonymous ? null : b.card_from ?? null, !!b.anonymous, JSON.stringify(items), fee, num(sale.total), sale.id, b.notes ?? null, ctx.userId, ctx.userLabel]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'florist.order', target: { type: 'fl_order', id: o!.id, label: code }, after: { total: num(sale.total), deliver_on: b.deliver_on } });
  return { order: orderOut(o), sale: { id: sale.id, code: sale.code, total: num(sale.total) } };
}

const NEXT: Record<string, string[]> = { preparing: ['new'], ready: ['new', 'preparing'], out: ['ready', 'preparing', 'new'], delivered: ['ready', 'out'], cancelled: ['new', 'preparing', 'ready'] };
export async function moveOrder(c: PoolClient, ctx: FlCtx, id: string, to: 'preparing' | 'ready' | 'out' | 'delivered' | 'cancelled', b: { driver?: string | null; received_by?: string | null } = {}): Promise<any> {
  if (to === 'out' && (await row<any>(c, `SELECT pickup FROM fl_orders WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id]))?.pickup) throw errors.state('Picked up at the shop', 'الطلب ده استلام من المحل');
  const o = await row<any>(c, `UPDATE fl_orders SET status=$3, driver = CASE WHEN $3='out' THEN coalesce($5, driver) ELSE driver END,
        delivered_at = CASE WHEN $3='delivered' THEN now() ELSE delivered_at END, received_by = CASE WHEN $3='delivered' THEN $6 ELSE received_by END
      WHERE tenant_id=$1 AND id=$2 AND status = ANY($4::text[]) RETURNING *`, [ctx.tenantId, id, to, NEXT[to], b.driver ?? null, b.received_by ?? null]);
  if (!o) throw errors.state('Not in that state', 'الطلب مش في الحالة دي');
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: `florist.${to}`, target: { type: 'fl_order', id, label: o.code } });
  return orderOut(o);
}
export const orderOut = (o: any) => o && ({ ...o, delivery_fee: num(o.delivery_fee), total: num(o.total), deliver_on: o.deliver_on ? String(o.deliver_on instanceof Date ? o.deliver_on.toISOString() : o.deliver_on).slice(0, 10) : null });

/* ---------------------------------------------------------------- occasions */

/** The occasions in the next `days` days (the year wraps), soonest first, with how many days are left. */
export async function upcoming(c: PoolClient, tenantId: string, timezone: string, days = 14): Promise<any[]> {
  const list = await rows<any>(c, `SELECT o.*, cu.name AS customer_name, cu.phone AS customer_phone FROM fl_occasions o JOIN customers cu ON cu.id=o.customer_id AND cu.tenant_id=o.tenant_id WHERE o.tenant_id=$1 AND o.status='active'`, [tenantId]);
  const [y, m, d] = new Date().toLocaleDateString('en-CA', { timeZone: timezone }).split('-').map(Number);
  const today = Date.UTC(y, m - 1, d);
  return list.map((o) => {
    let next = Date.UTC(y, o.month - 1, Math.min(o.day, new Date(Date.UTC(y, o.month, 0)).getUTCDate()));
    if (next < today) next = Date.UTC(y + 1, o.month - 1, Math.min(o.day, new Date(Date.UTC(y + 1, o.month, 0)).getUTCDate()));
    return { ...o, next_on: new Date(next).toISOString().slice(0, 10), days_left: Math.round((next - today) / 86400000) };
  }).filter((o) => o.days_left <= days).sort((a, b) => a.days_left - b.days_left);
}
export async function saveOccasion(c: PoolClient, ctx: FlCtx, b: { id?: string | null; customer_id: string; title: string; month: number; day: number; notes?: string | null; status?: 'active' | 'archived' }): Promise<any> {
  if (b.day > new Date(Date.UTC(2024, b.month, 0)).getUTCDate()) throw errors.validation('No such day', 'اليوم ده مش موجود في الشهر ده');
  if (!(await row(c, `SELECT 1 FROM customers WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, b.customer_id]))) throw errors.notFound('Customer');
  if (b.id) {
    const o = await row<any>(c, `UPDATE fl_occasions SET title=$3, month=$4, day=$5, notes=$6, status=coalesce($7, status) WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, b.id, b.title, b.month, b.day, b.notes ?? null, b.status ?? null]);
    if (!o) throw errors.notFound('Occasion');
    return o;
  }
  return row<any>(c, `INSERT INTO fl_occasions (tenant_id, customer_id, title, month, day, notes) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [ctx.tenantId, b.customer_id, b.title, b.month, b.day, b.notes ?? null]);
}
/** Marks this year's reminder as done, so the board stops asking. */
export async function reminded(c: PoolClient, ctx: FlCtx, id: string): Promise<void> {
  const y = Number(new Date().toLocaleDateString('en-CA', { timeZone: ctx.timezone }).slice(0, 4));
  const r = await c.query(`UPDATE fl_occasions SET last_reminded_year=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id, y]);
  if (!r.rowCount) throw errors.notFound('Occasion');
}
