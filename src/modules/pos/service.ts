import { PoolClient } from 'pg';
import { templateByCode } from '../../catalog/templates';
import { isQuickSku } from './quick';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { nextCounter } from '../catalog/service';
import { VariantInfo, itemLabel, num, q4, variantInfo } from '../inventory/service';
import { ChosenModifier, applyModifiers, modifierRules, withChoices } from '../restaurant/modifiers';
import { Buyer, NO_BUYER, buyerPrice, listPrices } from '../pricing/lists';
import { PromoLine, applyPromotions, livePromotions, promoLineInfo } from '../pricing/promotions';

/**
 * Till arithmetic. The client sends what the cashier chose — items, quantities, a discount, the payments — and
 * this file works out the money server-side. A price that arrives from the browser is never trusted: it is only
 * honoured as an override, and only by someone allowed to override it.
 */

export const m2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

/** The delivery fee rides in the basket as a service line; it is a zone's price, so no offer may touch it. */
export const DELIVERY_SKU = '__delivery__';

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
export const LAYOUT_BY_LOOK: Record<string, 'scan' | 'grid' | 'touch'> = { nashat: 'grid', pro: 'grid', wardiya: 'scan', raff: 'grid', souq: 'touch', ballour: 'grid', ghroub: 'grid', neon: 'grid', bento: 'grid', anbar: 'grid' };
export function posLayout(branding: any, settings: any, register?: { layout?: string } | null, template?: string | null): 'scan' | 'grid' | 'touch' {
  if (register?.layout && register.layout !== 'auto') return register.layout as any;
  const s = posSettings(settings);
  if (s.layout !== 'auto') return s.layout;
  // «شكل نشاطك»: the till of the look the business starts with (a supermarket scans, a boutique shows pictures, a bakery taps)
  if (branding?.look === 'nashat') return LAYOUT_BY_LOOK[templateByCode(String(template || ''))?.look || 'pro'] || 'grid';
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
  /** Modifier option ids — a size, a sauce, «من غير بصل». Priced here, never by the caller. */
  modifiers?: string[] | null;
  /** A pack this line is sold in (a tray, a carton). qty stays in base units; the pack's own price applies. */
  pack_id?: string | null;
};
export type PriceSource = 'retail' | 'list' | 'list_pct' | 'wholesale';
export type PricedLine = {
  variant_id: string; product_id: string; name: string; unit_label: string | null;
  qty: number; list_price: number; unit_price: number; discount_amount: number;
  /** The part of discount_amount an automatic offer took, so nobody mistakes it for a cashier's decision. */
  promo_discount: number;
  price_source: PriceSource;
  tax_rate: number; tax_amount: number; net: number; total: number;
  serials: string[]; note: string | null; info: VariantInfo;
  modifiers: ChosenModifier[];
  pack: { id: string; name: string; factor: number } | null;
};
export type PricedPromo = { id: string; code: string; name: string; text: string; amount: number };
export type PricedCart = {
  lines: PricedLine[];
  subtotal: number;        // lines after their own discounts, before tax and before the invoice discount
  line_discounts: number;
  promotions: PricedPromo[];
  promotions_total: number;
  price_list: { id: string; code: string; name: string } | null;
  invoice_discount: number;
  discount_total: number;
  tax_total: number;
  total: number;
  qty_total: number;
};

type PriceRow = { variant_id: string; price: number; wholesale_price: number | null; tax_rate: number | null; unit_label: string | null };

/** Catalogue prices and tax rates for the variants in a basket, straight from the database. */
export async function priceRows(c: PoolClient, tenantId: string, ids: string[]): Promise<Map<string, PriceRow>> {
  if (!ids.length) return new Map();
  const r = await rows<any>(c, `
    SELECT v.id AS variant_id, v.price, v.wholesale_price, tr.rate AS tax_rate, u.symbol AS unit_label
      FROM product_variants v
      JOIN products p ON p.id = v.product_id AND p.tenant_id = v.tenant_id
      JOIN units u ON u.id = p.base_unit_id AND u.tenant_id = p.tenant_id
      LEFT JOIN tax_rates tr ON tr.id = p.tax_rate_id AND tr.tenant_id = p.tenant_id AND tr.status = 'active'
     WHERE v.tenant_id = $1 AND v.id = ANY($2::uuid[])`, [tenantId, ids]);
  return new Map(r.map((x) => [x.variant_id, {
    variant_id: x.variant_id, price: num(x.price), wholesale_price: x.wholesale_price === null ? null : num(x.wholesale_price),
    tax_rate: x.tax_rate === null ? null : num(x.tax_rate), unit_label: x.unit_label,
  }]));
}

export type PriceCtx = {
  tenantId: string; tax: TaxConfig; canOverridePrice: boolean; modules: Set<string>;
  /** Who is buying: the price list they are on and the tier a tier-only offer asks about. */
  buyer?: Buyer | null;
  /** Where and through what, so an offer tied to a branch, a channel or an hour knows where it stands. */
  branchId?: string | null;
  channel?: 'pos' | 'online';
  timezone?: string;
  /** Automatic offers run unless a caller turns them off — an order priced last night keeps last night's deal. */
  offers?: boolean;
  /** A choice already made elsewhere (offline, an order agreed earlier) is not refused for a missing group. */
  lenientModifiers?: boolean;
};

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
  const buyer: Buyer = ctx.buyer ?? NO_BUYER;
  const steps = buyer.list ? await listPrices(c, ctx.tenantId, buyer.list.id, ids) : new Map();
  const mods = ctx.modules.has('modifiers') ? await modifierRules(c, ctx.tenantId, [...new Set([...info.values()].map((v) => v.product_id))]) : new Map();
  const packIds = [...new Set(input.lines.map((l) => l.pack_id).filter(Boolean))] as string[];
  const packs = new Map((packIds.length ? await rows<any>(c, `SELECT pu.id, pu.product_id, pu.factor, pu.price, pu.for_sale, u.name FROM product_units pu JOIN units u ON u.id=pu.unit_id AND u.tenant_id=pu.tenant_id
     WHERE pu.tenant_id=$1 AND pu.id = ANY($2::uuid[])`, [ctx.tenantId, packIds]) : []).map((x) => [x.id, x]));
  const lines: PricedLine[] = [];

  for (const l of input.lines) {
    const v = info.get(l.variant_id);
    const p = prices.get(l.variant_id);
    if (!v || !p) throw errors.notFound('Item');
    if (v.status !== 'active') throw errors.validation('Item is archived', `«${v.name}» مؤرشف`);
    const qty = q4(l.qty);
    if (qty <= 0) throw errors.validation('Quantity must be positive', `«${itemLabel(v)}»: الكمية لازم تكون أكبر من صفر`);
    if (!v.allows_decimal && !Number.isInteger(qty)) throw errors.validation('Whole numbers only', `«${itemLabel(v)}» بيتباع بالقطعة، الكمية لازم تكون رقم صحيح`);

    // the shelf price, then what this particular buyer is entitled to pay for this quantity
    const list = m2(p.price);
    // a tray or a carton has its own price: the shop set it, so nobody is overriding anything by selling it
    const pk = l.pack_id ? packs.get(l.pack_id) : null;
    if (l.pack_id && (!pk || pk.product_id !== v.product_id || !pk.for_sale)) throw errors.validation('That pack is not sold for this item', `«${itemLabel(v)}»: العبوة دي مش للبيع مع الصنف ده`);
    const own = pk && pk.price !== null ? { price: num(pk.price) / num(pk.factor), source: 'retail' as PriceSource } : buyerPrice(buyer, list, p.wholesale_price, qty, steps.get(l.variant_id));
    const choice = ctx.modules.has('modifiers') ? applyModifiers(mods.get(v.product_id), l.modifiers || [], itemLabel(v), !ctx.lenientModifiers) : { delta: 0, chosen: [] };
    // a pack price divided into base units keeps four places, so the pack itself adds up to its own price
    let unit = pk ? Math.round((own.price + choice.delta) * 10000) / 10000 : m2(own.price + choice.delta);
    // a quick-sale department has no price of its own: the cashier types the amount, which the owner allowed by turning it on
    const quick = isQuickSku(v.sku);
    if (l.unit_price !== undefined && l.unit_price !== null && m2(l.unit_price) !== unit) {
      if (!ctx.canOverridePrice && !quick) throw errors.forbidden('Price override not allowed', 'pos.price_override');
      unit = m2(Math.max(0, l.unit_price));
    }
    if (quick && unit <= 0) throw errors.validation('A quick sale needs an amount', `«${itemLabel(v)}»: اكتب المبلغ`);
    const gross = m2(unit * qty);
    let discount = m2(Math.max(0, l.discount_amount ?? 0));
    if (l.discount_pct) discount = m2(Math.max(discount, (gross * Math.min(100, Math.max(0, l.discount_pct))) / 100));
    if (discount > gross) discount = gross;
    const rate = ctx.tax.enabled ? (p.tax_rate ?? ctx.tax.rate) : 0;
    lines.push({
      variant_id: v.variant_id, product_id: v.product_id, name: withChoices(pk ? `${itemLabel(v)} — ${pk.name}` : itemLabel(v), choice.chosen), unit_label: p.unit_label,
      qty, list_price: list, unit_price: unit, discount_amount: discount, promo_discount: 0, price_source: own.source,
      tax_rate: rate, tax_amount: 0, net: 0, total: m2(gross - discount),
      serials: l.serials || [], note: l.note ?? null, info: v, modifiers: choice.chosen,
      pack: pk ? { id: pk.id, name: pk.name, factor: num(pk.factor) } : null,
    });
  }

  const promotions = await runOffers(c, ctx, lines, buyer, ids);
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
  const discountTotal = m2(lines.reduce((n, l) => n + l.discount_amount, 0));
  const promoTotal = m2(lines.reduce((n, l) => n + l.promo_discount, 0));
  return {
    lines, subtotal,
    line_discounts: m2(discountTotal - invoiceDiscount - promoTotal),
    promotions, promotions_total: promoTotal,
    price_list: buyer.list ? { id: buyer.list.id, code: buyer.list.code, name: buyer.list.name } : null,
    invoice_discount: invoiceDiscount,
    discount_total: discountTotal,
    tax_total: taxTotal, total,
    qty_total: q4(lines.reduce((n, l) => n + l.qty, 0)),
  };
}

/**
 * Runs the store's own offers over the priced lines and writes what they took onto those lines, so an offer
 * behaves exactly like a discount on the item it applies to — right down to the tax on that item.
 */
async function runOffers(c: PoolClient, ctx: PriceCtx, lines: PricedLine[], buyer: Buyer, ids: string[]): Promise<PricedPromo[]> {
  if (ctx.offers === false || !ctx.modules.has('promotions')) return [];
  const promos = await livePromotions(c, ctx.tenantId, {
    branchId: ctx.branchId ?? null, channel: ctx.channel || 'pos', tier: buyer.tier, timezone: ctx.timezone || 'UTC',
  });
  if (!promos.length) return [];
  const meta = await promoLineInfo(c, ctx.tenantId, ids);
  const pl: PromoLine[] = lines.map((l) => {
    const m = meta.get(l.variant_id);
    return {
      variant_id: l.variant_id, product_id: l.product_id,
      category_id: m?.category_id ?? null, parent_category_id: m?.parent_category_id ?? null, brand_id: m?.brand_id ?? null,
      qty: l.qty, amount: l.total, excluded: m?.sku === DELIVERY_SKU,
    };
  });
  const res = applyPromotions(pl, promos);
  if (res.total <= 0) return [];
  for (const [idx, cut] of res.perLine) {
    lines[idx].promo_discount = m2(lines[idx].promo_discount + cut);
    lines[idx].discount_amount = m2(lines[idx].discount_amount + cut);
    lines[idx].total = m2(lines[idx].total - cut);
  }
  return res.hits.map((h) => ({ id: h.promotion.id, code: h.promotion.code, name: h.promotion.name, text: h.text, amount: h.amount }));
}

/**
 * The share of the basket a *person* chose to discount — which is what a cashier's limit is measured against.
 * The store's own offers are not anybody's judgement, so they are taken out before the sum is made.
 */
export function discountPct(cart: PricedCart): number {
  const chosen = m2(cart.discount_total - cart.promotions_total);
  const before = m2(cart.total + cart.discount_total);
  return before > 0 ? Math.round((chosen / before) * 10000) / 100 : 0;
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
     -- a branchless central warehouse compares NULL, and NULLs sort first under DESC: coalesce keeps the
     -- branch's own shelf ahead of it, which is the whole point of the ordering
     ORDER BY coalesce(branch_id = $2, false) DESC, is_default DESC, created_at LIMIT 1`, [tenantId, reg.branch_id]);
  if (!w) throw errors.state('This branch has no warehouse', 'الفرع ده مالوش مخزن — ضيف مخزن من صفحة الفروع');
  return w.id;
}
