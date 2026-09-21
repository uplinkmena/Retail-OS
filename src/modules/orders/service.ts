import { PoolClient } from 'pg';
import { randomInt } from 'node:crypto';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { nextCounter } from '../catalog/service';
import { num, q4 } from '../inventory/service';
import { CartLineIn, DELIVERY_SKU, PricedCart, m2, priceCart, taxConfig } from '../pos/service';
import { Buyer } from '../pricing/lists';

/**
 * What an order costs and where it is going.
 *
 * The basket is priced by the same engine the till uses — the customer's phone never decides a price — and the
 * delivery fee is the store's own zone table, not a number the browser sent. Everything here is arithmetic and
 * lookups; moving an order from one state to the next lives in orders.ts.
 */

export type OrderSettings = {
  /** Orders are taken only while the shop is set to accept them. */
  accepting: boolean;
  /** Minimum basket before anyone may check out, whatever the zone says. */
  min_order: number;
  /** How long the shop tells the customer to expect, when a zone has nothing more specific. */
  pickup_minutes: number;
  delivery_minutes: number;
  /** A confirmed order holds its stock; an unconfirmed one does not. */
  auto_confirm: boolean;
};
export const DEFAULT_ORDERS: OrderSettings = { accepting: true, min_order: 0, pickup_minutes: 30, delivery_minutes: 60, auto_confirm: false };
export function orderSettings(settings: any): OrderSettings {
  const s = { ...DEFAULT_ORDERS, ...(settings?.orders || {}) };
  return {
    accepting: s.accepting !== false,
    min_order: Math.max(0, Number(s.min_order) || 0),
    pickup_minutes: Math.min(1440, Math.max(5, Number(s.pickup_minutes) || 30)),
    delivery_minutes: Math.min(1440, Math.max(5, Number(s.delivery_minutes) || 60)),
    auto_confirm: !!s.auto_confirm,
  };
}

export const ORDER_STATUSES = ['placed', 'confirmed', 'preparing', 'ready', 'out_for_delivery', 'completed', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** What may follow what. A state machine on paper is a state machine in the database. */
const NEXT: Record<OrderStatus, OrderStatus[]> = {
  placed: ['confirmed', 'cancelled'],
  confirmed: ['preparing', 'ready', 'cancelled'],
  preparing: ['ready', 'cancelled'],
  ready: ['out_for_delivery', 'completed', 'cancelled'],
  out_for_delivery: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
};
export function canMove(from: OrderStatus, to: OrderStatus): boolean { return NEXT[from]?.includes(to) ?? false; }
export const OPEN_STATUSES = ORDER_STATUSES.filter((s) => s !== 'completed' && s !== 'cancelled');

export const STATUS_AR: Record<OrderStatus, string> = {
  placed: 'طلب جديد', confirmed: 'اتأكد', preparing: 'بيتجهز', ready: 'جاهز',
  out_for_delivery: 'في الطريق', completed: 'اتسلّم', cancelled: 'اتلغى',
};

export async function nextOrderCode(c: PoolClient, tenantId: string): Promise<string> {
  return `ORD-${String(await nextCounter(c, tenantId, 'order')).padStart(6, '0')}`;
}
/** Four digits the customer reads out at the counter. Short on purpose: it is said out loud, not typed. */
export const pickupCode = () => String(randomInt(1000, 10000));

/* ------------------------------------------------------------------ zones */

export type Zone = { id: string; name: string; fee: number; min_order: number; free_over: number | null; eta_minutes: number | null; branch_id: string | null; status: string };

export async function zoneById(c: PoolClient, tenantId: string, id: string): Promise<Zone> {
  const z = await row<Zone>(c, `SELECT id, name, fee, min_order, free_over, eta_minutes, branch_id, status FROM delivery_zones WHERE tenant_id=$1 AND id=$2`, [tenantId, id]);
  if (!z) throw errors.notFound('Zone');
  if (z.status !== 'active') throw errors.state('This area is not being delivered to', `«${z.name}» مش بنوصّلها دلوقتي`);
  return z;
}
export async function zonesFor(c: PoolClient, tenantId: string, branchId?: string | null): Promise<Zone[]> {
  return rows<Zone>(c, `SELECT id, name, fee, min_order, free_over, eta_minutes, branch_id, status FROM delivery_zones
     WHERE tenant_id=$1 AND status='active' AND ($2::uuid IS NULL OR branch_id IS NULL OR branch_id=$2)
     ORDER BY sort, lower(name)`, [tenantId, branchId ?? null]);
}

/** The fee this basket pays to reach this zone — free over a threshold, and refused below the minimum. */
export function deliveryFee(zone: Zone, goods: number): number {
  const free = zone.free_over === null || zone.free_over === undefined ? null : num(zone.free_over);
  if (free !== null && goods + 0.004 >= free) return 0;
  return m2(num(zone.fee));
}

/* ------------------------------------------------------------------ the trip is a thing the shop sells */

/**
 * The delivery fee is a line on the bill, not a number bolted onto a total.
 *
 * Making it a service the store sells means one price engine handles it: it is taxed like anything else, it
 * appears on the receipt where the customer can read it, it survives a return, and the order's total and the
 * invoice's total are the same number by construction instead of by hope.
 */
export { DELIVERY_SKU };

export async function deliveryFeeVariant(c: PoolClient, tenantId: string): Promise<string> {
  const found = await row<any>(c, `SELECT v.id FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
     WHERE v.tenant_id=$1 AND p.sku=$2 AND v.is_default LIMIT 1`, [tenantId, DELIVERY_SKU]);
  if (found) return found.id as string;
  const unit = await row<any>(c, `SELECT id FROM units WHERE tenant_id=$1 ORDER BY (code='piece') DESC, sort LIMIT 1`, [tenantId]);
  if (!unit) throw errors.state('The store has no units yet', 'المتجر لسه مافيهوش وحدات');
  const p = await row<any>(c, `INSERT INTO products(tenant_id, kind, name, name_en, sku, base_unit_id, track_inventory, status)
     VALUES ($1,'service','رسوم التوصيل','Delivery fee',$2,$3,false,'active') RETURNING id`, [tenantId, DELIVERY_SKU, unit.id]);
  const v = await row<any>(c, `INSERT INTO product_variants(tenant_id, product_id, sku, price, cost, is_default) VALUES ($1,$2,$3,0,0,true) RETURNING id`,
    [tenantId, p!.id, DELIVERY_SKU]);
  return v!.id as string;
}

/* ------------------------------------------------------------------ pricing an order */

export type PricedOrder = { cart: PricedCart; goods: number; delivery_fee: number; total: number; zone: Zone | null };

export type OrderPriceCtx = {
  tenantId: string; settings: any; modules: Set<string>; timezone: string;
  /** Who is buying and where from, so a wholesale price or a branch offer lands on the right basket. */
  buyer?: Buyer | null; branchId?: string | null;
};

/**
 * The whole bill: goods priced like any basket, plus the zone's fee. Refuses a basket the shop said is too
 * small to be worth a trip, because the customer should hear that here and not at the door.
 */
export async function priceOrder(c: PoolClient, ctx: OrderPriceCtx, input: { lines: CartLineIn[]; type: 'delivery' | 'pickup'; zone_id?: string | null }): Promise<PricedOrder> {
  const base = {
    tenantId: ctx.tenantId, tax: taxConfig(ctx.settings), canOverridePrice: false, modules: ctx.modules,
    buyer: ctx.buyer ?? null, branchId: ctx.branchId ?? null, channel: 'online' as const, timezone: ctx.timezone,
  };
  const goodsCart = await priceCart(c, base, { lines: input.lines });
  const goods = goodsCart.total;
  const cfg = orderSettings(ctx.settings);
  if (goods + 0.004 < cfg.min_order) throw errors.validation('Below the minimum order', `أقل طلب ${cfg.min_order}`);

  if (input.type === 'pickup') return { cart: goodsCart, goods, delivery_fee: 0, total: goods, zone: null };
  if (!input.zone_id) throw errors.validation('Pick the area', 'اختار المنطقة');
  const zone = await zoneById(c, ctx.tenantId, input.zone_id);
  if (goods + 0.004 < num(zone.min_order)) throw errors.validation('Below this area’s minimum', `أقل طلب لمنطقة «${zone.name}» هو ${num(zone.min_order)}`);
  const fee = deliveryFee(zone, goods);
  if (fee <= 0) return { cart: goodsCart, goods, delivery_fee: 0, total: goods, zone };

  // the fee joins the basket as its own line: the store's zone table sets the price, never the browser
  const feeVariant = await deliveryFeeVariant(c, ctx.tenantId);
  const cart = await priceCart(c, { ...base, canOverridePrice: true }, { lines: [...input.lines, { variant_id: feeVariant, qty: 1, unit_price: fee }] });
  return { cart, goods, delivery_fee: fee, total: cart.total, zone };
}

/** The minutes the shop promised, from the zone when it has its own, else from the settings. */
export function promiseMinutes(settings: any, type: 'delivery' | 'pickup', zone: Zone | null): number {
  const cfg = orderSettings(settings);
  if (type === 'pickup') return cfg.pickup_minutes;
  return zone?.eta_minutes ? Number(zone.eta_minutes) : cfg.delivery_minutes;
}

/* ------------------------------------------------------------------ reading an order back */

export async function orderView(c: PoolClient, tenantId: string, id: string, opts: { events?: boolean } = {}): Promise<any> {
  const o = await row<any>(c, `
    SELECT o.*, b.name AS branch_name, b.address AS branch_address, b.phone AS branch_phone,
           z.name AS zone_name, d.name AS driver_name, u.name AS created_by_name, s.code AS sale_code
      FROM orders o
      LEFT JOIN branches b ON b.id=o.branch_id AND b.tenant_id=o.tenant_id
      LEFT JOIN delivery_zones z ON z.id=o.zone_id AND z.tenant_id=o.tenant_id
      LEFT JOIN users d ON d.id=o.driver_id AND d.tenant_id=o.tenant_id
      LEFT JOIN users u ON u.id=o.created_by AND u.tenant_id=o.tenant_id
      LEFT JOIN sales s ON s.id=o.sale_id AND s.tenant_id=o.tenant_id
     WHERE o.tenant_id=$1 AND o.id=$2`, [tenantId, id]);
  if (!o) throw errors.notFound('Order');
  const lines = await rows<any>(c, `
    SELECT l.id, l.variant_id, l.product_id, l.name, l.unit_label, l.qty, l.unit_price, l.discount_amount, l.tax_amount, l.total, l.note, p.image_media_id
      FROM order_lines l JOIN products p ON p.id=l.product_id AND p.tenant_id=l.tenant_id
     WHERE l.tenant_id=$1 AND l.order_id=$2 ORDER BY l.sort`, [tenantId, id]);
  const events = opts.events
    ? await rows<any>(c, `SELECT at, status, actor_type, actor_label, note, data FROM order_events WHERE tenant_id=$1 AND order_id=$2 ORDER BY at, id`, [tenantId, id])
    : [];
  return { order: o, lines, events };
}

/** The one line a kitchen ticket or a WhatsApp message needs: «٢ × عيش بلدي». */
export const lineText = (l: { name: string; qty: number | string }) => `${Number(l.qty) === 1 ? '' : `${q4(Number(l.qty))} × `}${l.name}`;
