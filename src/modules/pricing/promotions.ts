import { PoolClient } from 'pg';
import { rows } from '../../platform/db';
import { num, q4 } from '../inventory/service';

/**
 * Offers the shop wrote once and the basket applies on its own.
 *
 * Four shapes cover what a shop actually promises out loud: a percentage off something, an amount off a
 * basket, "buy two get one", and "any three for a hundred". Each one carries its own window — dates, days of
 * the week, hours, branches, channels, loyalty tiers — because an offer nobody can switch off at the right
 * time is a promise the shop cannot keep.
 *
 * Nothing here is decided by the client. The till posts a basket and renders what comes back, exactly as it
 * does with points and coupons, so the screen, the receipt and the ledger cannot disagree.
 */

export const PROMO_KINDS = ['percent', 'amount', 'buy_x_get_y', 'bundle'] as const;
export type PromoKind = (typeof PROMO_KINDS)[number];
export type PromoScope = 'all' | 'category' | 'brand' | 'product' | 'variant';

export type Promotion = {
  id: string; code: string; name: string; kind: PromoKind; scope: PromoScope; scope_ids: string[];
  value: number | null; buy_qty: number | null; get_qty: number | null; get_discount_pct: number | null;
  bundle_qty: number | null; bundle_price: number | null;
  min_qty: number | null; min_amount: number | null;
  days: number[]; time_from: string | null; time_to: string | null;
  branch_ids: string[]; channels: string[]; tiers: string[];
  priority: number; exclusive: boolean; usage_limit: number | null; used_count: number;
};

/** One line as the engine sees it: what it costs now, and what it is, so a scope can match it. */
export type PromoLine = {
  variant_id: string; product_id: string;
  category_id: string | null; parent_category_id: string | null; brand_id: string | null;
  qty: number;
  /** Money on this line after its own discount and before any offer — what an offer may still take from. */
  amount: number;
  /** Excluded from every offer (the delivery fee is a zone's price, not goods on a shelf). */
  excluded?: boolean;
};

export type PromoHit = { promotion: Promotion; amount: number; text: string; lines: Map<number, number> };
export type PromoResult = { total: number; hits: PromoHit[]; perLine: Map<number, number> };

const m2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * The offers that could apply here and now. The date window, the branch, the channel, the tier and the
 * overall usage limit are all decided in SQL; the day of the week and the hour are decided in the store's own
 * timezone, which SQL alone cannot know from a row.
 */
export async function livePromotions(
  c: PoolClient,
  tenantId: string,
  ctx: { branchId?: string | null; channel: 'pos' | 'online'; tier?: string | null; timezone: string },
): Promise<Promotion[]> {
  const r = await rows<any>(c, `
    SELECT id, code, name, kind, scope, scope_ids, value, buy_qty, get_qty, get_discount_pct, bundle_qty, bundle_price,
           min_qty, min_amount, days, time_from, time_to, branch_ids, channels, tiers, priority, exclusive, usage_limit, used_count,
           extract(dow FROM (now() AT TIME ZONE $4))::int AS dow,
           (now() AT TIME ZONE $4)::time AS local_time
      FROM promotions
     WHERE tenant_id=$1 AND status='active'
       AND (starts_at IS NULL OR starts_at <= now())
       AND (ends_at IS NULL OR ends_at > now())
       AND (usage_limit IS NULL OR used_count < usage_limit)
       AND $2 = ANY(channels)
       AND (cardinality(branch_ids) = 0 OR $3::uuid IS NULL OR $3::uuid = ANY(branch_ids))
       AND (cardinality(tiers) = 0 OR ($5::text IS NOT NULL AND $5::text = ANY(tiers)))
     ORDER BY priority, created_at, id`,
    [tenantId, ctx.channel, ctx.branchId ?? null, ctx.timezone, ctx.tier ?? null]);

  return r.filter((p) => inWindow(p)).map((p) => ({
    id: p.id, code: p.code, name: p.name, kind: p.kind, scope: p.scope, scope_ids: p.scope_ids || [],
    value: p.value === null ? null : num(p.value),
    buy_qty: p.buy_qty, get_qty: p.get_qty, get_discount_pct: p.get_discount_pct === null ? null : num(p.get_discount_pct),
    bundle_qty: p.bundle_qty, bundle_price: p.bundle_price === null ? null : num(p.bundle_price),
    min_qty: p.min_qty === null ? null : num(p.min_qty), min_amount: p.min_amount === null ? null : num(p.min_amount),
    days: p.days || [], time_from: p.time_from, time_to: p.time_to,
    branch_ids: p.branch_ids || [], channels: p.channels || [], tiers: p.tiers || [],
    priority: p.priority, exclusive: p.exclusive, usage_limit: p.usage_limit, used_count: p.used_count,
  }));
}

/** The day and the hour, read in the store's own clock. An offer that ends at midnight ends at its midnight. */
function inWindow(p: any): boolean {
  const days: number[] = p.days || [];
  if (days.length && !days.includes(Number(p.dow))) return false;
  if (!p.time_from || !p.time_to || p.time_from === p.time_to) return true;
  const now = String(p.local_time).slice(0, 8);
  const from = String(p.time_from).slice(0, 8);
  const to = String(p.time_to).slice(0, 8);
  return from < to ? now >= from && now < to : now >= from || now < to;
}

/** What the offer's rows in the catalogue need to be matched against the basket. */
export async function promoLineInfo(c: PoolClient, tenantId: string, variantIds: string[]): Promise<Map<string, { product_id: string; category_id: string | null; parent_category_id: string | null; brand_id: string | null; sku: string | null }>> {
  if (!variantIds.length) return new Map();
  const r = await rows<any>(c, `
    SELECT v.id AS variant_id, p.id AS product_id, p.category_id, cat.parent_id AS parent_category_id, p.brand_id,
           coalesce(v.sku, p.sku) AS sku
      FROM product_variants v
      JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
      LEFT JOIN categories cat ON cat.id=p.category_id AND cat.tenant_id=p.tenant_id
     WHERE v.tenant_id=$1 AND v.id = ANY($2::uuid[])`, [tenantId, variantIds]);
  return new Map(r.map((x) => [x.variant_id, { product_id: x.product_id, category_id: x.category_id, parent_category_id: x.parent_category_id, brand_id: x.brand_id, sku: x.sku }]));
}

function matches(p: Promotion, l: PromoLine): boolean {
  if (l.excluded) return false;
  switch (p.scope) {
    case 'all': return true;
    case 'variant': return p.scope_ids.includes(l.variant_id);
    case 'product': return p.scope_ids.includes(l.product_id);
    case 'brand': return !!l.brand_id && p.scope_ids.includes(l.brand_id);
    case 'category': return (!!l.category_id && p.scope_ids.includes(l.category_id)) || (!!l.parent_category_id && p.scope_ids.includes(l.parent_category_id));
    default: return false;
  }
}

/** One entry per piece, valued at what that piece is costing now. Weighed goods have no "pieces" to give away. */
function pieces(eligible: { idx: number; line: PromoLine; left: number }[]): { idx: number; value: number }[] {
  const out: { idx: number; value: number }[] = [];
  for (const e of eligible) {
    if (!Number.isInteger(e.line.qty) || e.line.qty <= 0 || e.left <= 0) continue;
    const per = e.left / e.line.qty;
    for (let i = 0; i < e.line.qty; i++) out.push({ idx: e.idx, value: per });
  }
  return out;
}

const pct = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2).replace(/\.?0+$/, '')}٪`;

/** What the offer actually does, whatever it was named — the line an editing screen shows underneath it. */
export function promoLabel(p: { kind: string; value?: any; buy_qty?: number | null; get_qty?: number | null; get_discount_pct?: any; bundle_qty?: number | null; bundle_price?: any }): string {
  switch (p.kind) {
    case 'percent': return `خصم ${pct(num(p.value))}`;
    case 'amount': return `خصم ${num(p.value)} على السلة`;
    case 'buy_x_get_y': {
      const off = p.get_discount_pct === null || p.get_discount_pct === undefined ? 100 : num(p.get_discount_pct);
      return off >= 100 ? `اشترِ ${p.buy_qty} خُد ${p.get_qty} ببلاش` : `اشترِ ${p.buy_qty} خُد ${p.get_qty} بخصم ${pct(off)}`;
    }
    case 'bundle': return `${p.bundle_qty} بـ ${num(p.bundle_price)}`;
    default: return '';
  }
}

/** The sentence a screen puts under the total, in the shop's own words where it has them. */
export function promoText(p: Promotion): string {
  switch (p.kind) {
    case 'percent': return p.name || `خصم ${pct(p.value || 0)}`;
    case 'amount': return p.name || `خصم ${p.value} على السلة`;
    case 'buy_x_get_y': return p.name || `اشترِ ${p.buy_qty} خُد ${p.get_qty}`;
    case 'bundle': return p.name || `${p.bundle_qty} بـ ${p.bundle_price}`;
    default: return p.name || p.code;
  }
}

/**
 * Runs the offers over a basket, cheapest promise first, and returns what each one took.
 *
 * An offer only ever takes from what is still on the line, so two offers can never take the same money twice,
 * and an offer marked exclusive closes the lines it touched to everything after it.
 */
export function applyPromotions(lines: PromoLine[], promos: Promotion[]): PromoResult {
  const left = lines.map((l) => m2(Math.max(0, l.amount)));
  const locked = lines.map(() => false);
  const perLine = new Map<number, number>();
  const hits: PromoHit[] = [];

  for (const p of promos) {
    const eligible = lines
      .map((line, idx) => ({ idx, line, left: left[idx] }))
      .filter((e) => !locked[e.idx] && e.left > 0 && matches(p, e.line));
    if (!eligible.length) continue;

    const total = m2(eligible.reduce((n, e) => n + e.left, 0));
    const qty = q4(eligible.reduce((n, e) => n + e.line.qty, 0));
    if (p.min_qty !== null && qty + 1e-6 < p.min_qty) continue;
    if (p.min_amount !== null && total + 0.004 < p.min_amount) continue;

    const taken = new Map<number, number>();
    let amount = 0;

    if (p.kind === 'percent') {
      amount = m2((total * (p.value || 0)) / 100);
      share(eligible, amount, total, taken);
    } else if (p.kind === 'amount') {
      amount = m2(Math.min(p.value || 0, total));
      share(eligible, amount, total, taken);
    } else if (p.kind === 'buy_x_get_y') {
      const buy = Math.max(1, p.buy_qty || 1);
      const get = Math.max(1, p.get_qty || 1);
      const off = (p.get_discount_pct ?? 100) / 100;
      const u = pieces(eligible).sort((a, b) => a.value - b.value);
      const free = Math.floor(u.length / (buy + get)) * get;
      for (let i = 0; i < free; i++) {
        const cut = m2(u[i].value * off);
        taken.set(u[i].idx, m2((taken.get(u[i].idx) || 0) + cut));
        amount = m2(amount + cut);
      }
    } else if (p.kind === 'bundle') {
      const n = Math.max(2, p.bundle_qty || 2);
      const price = p.bundle_price ?? 0;
      const u = pieces(eligible).sort((a, b) => b.value - a.value);
      const groups = Math.floor(u.length / n);
      for (let g = 0; g < groups; g++) {
        const group = u.slice(g * n, g * n + n);
        const sum = m2(group.reduce((s, x) => s + x.value, 0));
        let cut = m2(sum - price);
        if (cut <= 0) continue;
        // spread the group's saving over the pieces that made it, so every line keeps its own share
        let spread = 0;
        group.forEach((x, i) => {
          const part = i === group.length - 1 ? m2(cut - spread) : m2((cut * x.value) / (sum || 1));
          spread = m2(spread + part);
          taken.set(x.idx, m2((taken.get(x.idx) || 0) + part));
        });
        amount = m2(amount + cut);
      }
    }

    // never take more than a line still has, whatever the arithmetic says
    let real = 0;
    for (const [idx, want] of taken) {
      const cut = m2(Math.min(want, left[idx]));
      if (cut <= 0) { taken.delete(idx); continue; }
      taken.set(idx, cut);
      left[idx] = m2(left[idx] - cut);
      perLine.set(idx, m2((perLine.get(idx) || 0) + cut));
      real = m2(real + cut);
    }
    if (real < 0.005) continue;

    hits.push({ promotion: p, amount: real, text: promoText(p), lines: taken });
    if (p.exclusive) for (const e of eligible) locked[e.idx] = true;
  }

  return { total: m2(hits.reduce((n, h) => n + h.amount, 0)), hits, perLine };
}

/** Splits a basket-wide amount over the lines that earned it, by value, remainder on the last line. */
function share(eligible: { idx: number; left: number }[], amount: number, total: number, taken: Map<number, number>) {
  let spread = 0;
  eligible.forEach((e, i) => {
    const part = i === eligible.length - 1 ? m2(amount - spread) : m2((amount * e.left) / (total || 1));
    spread = m2(spread + part);
    if (part > 0) taken.set(e.idx, m2((taken.get(e.idx) || 0) + part));
  });
}

/**
 * A sale that was cancelled, or an order that never arrived, did not use an offer: the entry goes and the
 * counter comes back down. This is a usage log, not a money ledger — an offer nobody received must not sit in
 * the way of the next customer who should.
 */
export async function releasePromotions(c: PoolClient, tenantId: string, ref: { saleId?: string | null; orderId?: string | null }): Promise<void> {
  const id = ref.saleId || ref.orderId;
  if (!id) return;
  const col = ref.saleId ? 'sale_id' : 'order_id';
  const gone = await rows<any>(c, `DELETE FROM promotion_redemptions WHERE tenant_id=$1 AND ${col}=$2 RETURNING promotion_id`, [tenantId, id]);
  for (const g of gone) await c.query(`UPDATE promotions SET used_count = greatest(used_count - 1, 0) WHERE tenant_id=$1 AND id=$2`, [tenantId, g.promotion_id]);
}

/** Writes down that these offers were used, inside the transaction that sold the goods. */
export async function recordPromotions(
  c: PoolClient,
  tenantId: string,
  hits: { promotion: { id: string }; amount: number }[],
  use: { customerId?: string | null; saleId?: string | null; orderId?: string | null },
): Promise<void> {
  for (const h of hits) {
    await c.query(`INSERT INTO promotion_redemptions(tenant_id, promotion_id, customer_id, sale_id, order_id, amount) VALUES ($1,$2,$3,$4,$5,$6)`,
      [tenantId, h.promotion.id, use.customerId ?? null, use.saleId ?? null, use.orderId ?? null, m2(h.amount)]);
    await c.query(`UPDATE promotions SET used_count = used_count + 1 WHERE tenant_id=$1 AND id=$2`, [tenantId, h.promotion.id]);
  }
}
