import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { nextCounter } from '../catalog/service';
import { VariantInfo, itemLabel, num, q4, variantInfo } from '../inventory/service';

/**
 * Till arithmetic. The client sends what the cashier chose — items, quantities, a discount, the payments — and
 * this file works out the money server-side. A price that arrives from the browser is never trusted: it is only
 * honoured as an override, and only by someone allowed to override it.
 */

export const m2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

export type PosSettings = {
  max_discount_pct: number;      // how far a cashier may discount before a manager has to allow it
  price_override: boolean;       // may the price be typed over at all (still needs pos.price_override)
  require_shift: boolean;        // no open drawer, no selling
  park_hours: number;            // a parked basket older than this is cleaned out of the way
  receipt_footer: string;        // the line under the total on every receipt
  layout: 'auto' | 'scan' | 'grid' | 'touch';  // auto = follow the store's look
};
export const DEFAULT_POS: PosSettings = { max_discount_pct: 10, price_override: true, require_shift: true, park_hours: 24, receipt_footer: '', layout: 'auto' };
export function posSettings(settings: any): PosSettings {
  const s = { ...DEFAULT_POS, ...(settings?.pos || {}) };
  return {
    max_discount_pct: Math.min(100, Math.max(0, Number(s.max_discount_pct) || 0)),
    price_override: s.price_override !== false,
    require_shift: s.require_shift !== false,
    park_hours: Math.min(168, Math.max(1, Number(s.park_hours) || 24)),
    receipt_footer: String(s.receipt_footer || '').slice(0, 200),
    layout: ['auto', 'scan', 'grid', 'touch'].includes(s.layout) ? s.layout : 'auto',
  };
}
/** The three tills of the design: the store's look picks one unless the register says otherwise. */
export const LAYOUT_BY_LOOK: Record<string, 'scan' | 'grid' | 'touch'> = { wardiya: 'scan', raff: 'grid', souq: 'touch' };
export function posLayout(branding: any, settings: any, register?: { layout?: string } | null): 'scan' | 'grid' | 'touch' {
  if (register?.layout && register.layout !== 'auto') return register.layout as any;
  const s = posSettings(settings);
  if (s.layout !== 'auto') return s.layout;
  return LAYOUT_BY_LOOK[branding?.look] || 'scan';
}

export type TaxConfig = { enabled: boolean; rate: number; inclusive: boolean };
export function taxConfig(settings: any): TaxConfig {
  const t = settings?.tax || {};
  return { enabled: !!t.enabled, rate: Math.max(0, Math.min(100, Number(t.rate) || 0)), inclusive: t.inclusive !== false };
}

export type CartLineIn = {
  variant_id: string;
  qty: number;
  unit_price?: number | null;     // an override; ignored unless the seller may override prices
  discount_amount?: number | null;
  discount_pct?: number | null;
  serials?: string[];
  note?: string | null;
};
export type PricedLine = {
  variant_id: string; product_id: string; name: string; unit_label: string | null;
  qty: number; list_price: number; unit_price: number; discount_amount: number;
  tax_rate: number; tax_amount: number; net: number; total: number;
  serials: string[]; note: string | null; info: VariantInfo;
};
export type PricedCart = {
  lines: PricedLine[];
  subtotal: number;        // lines after their own discounts, before tax and before the invoice discount
  line_discounts: number;
  invoice_discount: number;
  discount_total: number;
  tax_total: number;
  total: number;
  qty_total: number;
};

type PriceRow = { variant_id: string; price: number; tax_rate: number | null; unit_label: string | null };

/** Catalogue prices and tax rates for the variants in a basket, straight from the database. */
export async function priceRows(c: PoolClient, tenantId: string, ids: string[]): Promise<Map<string, PriceRow>> {
  if (!ids.length) return new Map();
  const r = await rows<any>(c, `
    SELECT v.id AS variant_id, v.price, tr.rate AS tax_rate, u.symbol AS unit_label
      FROM product_variants v
      JOIN products p ON p.id = v.product_id AND p.tenant_id = v.tenant_id
      JOIN units u ON u.id = p.base_unit_id AND u.tenant_id = p.tenant_id
      LEFT JOIN tax_rates tr ON tr.id = p.tax_rate_id AND tr.tenant_id = p.tenant_id AND tr.status = 'active'
     WHERE v.tenant_id = $1 AND v.id = ANY($2::uuid[])`, [tenantId, ids]);
  return new Map(r.map((x) => [x.variant_id, { variant_id: x.variant_id, price: num(x.price), tax_rate: x.tax_rate === null ? null : num(x.tax_rate), unit_label: x.unit_label }]));
}

export type PriceCtx = { tenantId: string; tax: TaxConfig; canOverridePrice: boolean; modules: Set<string> };

/**
 * Prices a basket. Tax follows the store: an inclusive price already contains it (the receipt shows how much),
 * an exclusive price gets it added. The invoice discount is spread over the lines by value so every line's tax
 * stays right — the total the customer pays is the sum of the lines, always.
 */
export async function priceCart(c: PoolClient, ctx: PriceCtx, input: { lines: CartLineIn[]; discount_amount?: number | null; discount_pct?: number | null }): Promise<PricedCart> {
  if (!input.lines.length) throw errors.validation('The basket is empty', 'السلة فاضية');
  const ids = [...new Set(input.lines.map((l) => l.variant_id))];
  const info = await variantInfo(c, ctx.tenantId, ids);
  const prices = await priceRows(c, ctx.tenantId, ids);
  const lines: PricedLine[] = [];

  for (const l of input.lines) {
    const v = info.get(l.variant_id);
    const p = prices.get(l.variant_id);
    if (!v || !p) throw errors.notFound('Item');
    if (v.status !== 'active') throw errors.validation('Item is archived', `«${v.name}» مؤرشف`);
    const qty = q4(l.qty);
    if (qty <= 0) throw errors.validation('Quantity must be positive', `«${itemLabel(v)}»: الكمية لازم تكون أكبر من صفر`);
    if (!v.allows_decimal && !Number.isInteger(qty)) throw errors.validation('Whole numbers only', `«${itemLabel(v)}» بيتباع بالقطعة، الكمية لازم تكون رقم صحيح`);

    const list = m2(p.price);
    let unit = list;
    if (l.unit_price !== undefined && l.unit_price !== null && m2(l.unit_price) !== list) {
      if (!ctx.canOverridePrice) throw errors.forbidden('Price override not allowed', 'pos.price_override');
      unit = m2(Math.max(0, l.unit_price));
    }
    const gross = m2(unit * qty);
    let discount = m2(Math.max(0, l.discount_amount ?? 0));
    if (l.discount_pct) discount = m2(Math.max(discount, (gross * Math.min(100, Math.max(0, l.discount_pct))) / 100));
    if (discount > gross) discount = gross;
    const rate = ctx.tax.enabled ? (p.tax_rate ?? ctx.tax.rate) : 0;
    lines.push({
      variant_id: v.variant_id, product_id: v.product_id, name: itemLabel(v), unit_label: p.unit_label,
      qty, list_price: list, unit_price: unit, discount_amount: discount,
      tax_rate: rate, tax_amount: 0, net: 0, total: m2(gross - discount),
      serials: l.serials || [], note: l.note ?? null, info: v,
    });
  }

  const afterLineDiscounts = m2(lines.reduce((n, l) => n + l.total, 0));
  let invoiceDiscount = m2(Math.max(0, input.discount_amount ?? 0));
  if (input.discount_pct) invoiceDiscount = m2(Math.max(invoiceDiscount, (afterLineDiscounts * Math.min(100, Math.max(0, input.discount_pct))) / 100));
  if (invoiceDiscount > afterLineDiscounts) invoiceDiscount = afterLineDiscounts;

  // spread the invoice discount across the lines by value, giving the last line the rounding remainder
  let spread = 0;
  lines.forEach((l, i) => {
    const share = i === lines.length - 1 ? m2(invoiceDiscount - spread) : m2((invoiceDiscount * l.total) / (afterLineDiscounts || 1));
    spread = m2(spread + share);
    l.discount_amount = m2(l.discount_amount + share);
    l.total = m2(l.total - share);
    if (ctx.tax.inclusive) {
      l.tax_amount = m2(l.total - l.total / (1 + l.tax_rate / 100));
      l.net = m2(l.total - l.tax_amount);
    } else {
      l.net = l.total;
      l.tax_amount = m2((l.total * l.tax_rate) / 100);
      l.total = m2(l.net + l.tax_amount);
    }
  });

  const subtotal = m2(lines.reduce((n, l) => n + l.net, 0));
  const taxTotal = m2(lines.reduce((n, l) => n + l.tax_amount, 0));
  const total = m2(lines.reduce((n, l) => n + l.total, 0));
  return {
    lines, subtotal,
    line_discounts: m2(lines.reduce((n, l) => n + l.discount_amount, 0) - invoiceDiscount),
    invoice_discount: invoiceDiscount,
    discount_total: m2(lines.reduce((n, l) => n + l.discount_amount, 0)),
    tax_total: taxTotal, total,
    qty_total: q4(lines.reduce((n, l) => n + l.qty, 0)),
  };
}

/** The share of the basket that was discounted, which is what a discount limit is measured against. */
export function discountPct(cart: PricedCart): number {
  const before = m2(cart.total + cart.discount_total);
  return before > 0 ? Math.round((cart.discount_total / before) * 10000) / 100 : 0;
}

export async function nextSaleCode(c: PoolClient, tenantId: string, kind: 'sale' | 'return'): Promise<string> {
  const key = kind === 'return' ? 'sale_return' : 'sale';
  const prefix = kind === 'return' ? 'RET' : 'INV';
  return `${prefix}-${String(await nextCounter(c, tenantId, key)).padStart(6, '0')}`;
}

/** The warehouse a register sells from: its own, else the branch's default, else the store's only one. */
export async function registerWarehouse(c: PoolClient, tenantId: string, reg: { id: string; branch_id: string; warehouse_id: string | null }): Promise<string> {
  if (reg.warehouse_id) return reg.warehouse_id;
  const w = await row<any>(c, `
    SELECT id FROM warehouses WHERE tenant_id=$1 AND status='active' AND (branch_id=$2 OR branch_id IS NULL)
     ORDER BY (branch_id = $2) DESC, is_default DESC, created_at LIMIT 1`, [tenantId, reg.branch_id]);
  if (!w) throw errors.state('This branch has no warehouse', 'الفرع ده مالوش مخزن — ضيف مخزن من صفحة الفروع');
  return w.id;
}
