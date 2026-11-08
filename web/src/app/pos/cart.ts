import { reactive, computed } from 'vue';

/**
 * The basket on the cashier's screen. The same arithmetic the server does on submit, so the number on the
 * screen and the number on the receipt are the same one — the server still decides, and its answer wins.
 */

export type CartLine = {
  variant_id: string; product_id: string; name: string;
  unit_label: string | null; allows_decimal: boolean;
  qty: number; unit_price: number; list_price: number;
  discount_amount: number; discount_pct: number | null;
  tax_rate: number;
  serials: string[]; serial_kind: 'none' | 'serial' | 'imei'; track_expiry: boolean;
  thumb: string | null; available: number; note: string | null;
  /** Chosen menu options — a size, an extra. Their price is already in unit_price; the server adds it up again. */
  modifiers: { id: string; name: string; price: number }[];
  /** The pack this line is sold in (a tray, a carton); qty stays in base units. */
  pack_id: string | null;
};
export type TaxCfg = { enabled: boolean; rate: number; inclusive: boolean };
export const m2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const q3 = (n: number) => Math.round(n * 1000) / 1000;

export type CartTotals = {
  lines: { line: CartLine; gross: number; discount: number; tax: number; total: number }[];
  qty: number; count: number;
  subtotal: number; discount_total: number; tax_total: number; total: number;
  invoice_discount: number;
};

/** An automatic offer the shop wrote once and the basket applied on its own. */
export type PromoHit = { id: string; code: string; name: string; text: string; amount: number };

/**
 * The server's own answer for exactly this basket. The till never works out an offer or a wholesale price —
 * it posts the basket and renders what comes back — so `key` records which basket the answer belongs to and
 * the screen falls back to plain arithmetic the moment the basket moves under it.
 */
export type Quote = {
  key: string;
  lines: { variant_id: string; qty: number; unit_price: number; list_price: number; discount_amount: number; promo_discount: number; tax_amount: number; total: number; price_source: string }[];
  subtotal: number; discount_total: number; tax_total: number; total: number; qty_total: number; invoice_discount: number;
  promotions: PromoHit[]; promotions_total: number;
  price_list: { id: string; code: string; name: string } | null;
};

/** What the shop itself took off this basket: a tier, a coupon, points. The server works it out; the till shows it. */
export type Allowance = {
  total: number; text: string;
  tier: { name: string; pct: number; amount: number } | null;
  coupon: { code: string; amount: number } | null;
  points: { points: number; amount: number } | null;
};

/** Prices the basket exactly as the till's server does: line discounts, then the invoice discount spread by value. */
export function priceCart(lines: CartLine[], invoice: { amount: number; pct: number | null }, tax: TaxCfg): CartTotals {
  const base = lines.map((l) => {
    const gross = m2(l.unit_price * l.qty);
    let discount = m2(Math.max(0, l.discount_amount || 0));
    if (l.discount_pct) discount = m2(Math.max(discount, (gross * Math.min(100, Math.max(0, l.discount_pct))) / 100));
    return { line: l, gross, discount: Math.min(discount, gross), tax: 0, total: m2(gross - Math.min(discount, gross)) };
  });
  const afterLines = m2(base.reduce((n, b) => n + b.total, 0));
  let inv = m2(Math.max(0, invoice.amount || 0));
  if (invoice.pct) inv = m2(Math.max(inv, (afterLines * Math.min(100, Math.max(0, invoice.pct))) / 100));
  if (inv > afterLines) inv = afterLines;

  let spread = 0;
  base.forEach((b, i) => {
    const share = i === base.length - 1 ? m2(inv - spread) : m2((inv * b.total) / (afterLines || 1));
    spread = m2(spread + share);
    b.discount = m2(b.discount + share);
    b.total = m2(b.total - share);
    const rate = tax.enabled ? b.line.tax_rate : 0;
    if (tax.inclusive) b.tax = m2(b.total - b.total / (1 + rate / 100));
    else { b.tax = m2((b.total * rate) / 100); b.total = m2(b.total + b.tax); }
  });
  const total = m2(base.reduce((n, b) => n + b.total, 0));
  return {
    lines: base,
    invoice_discount: inv,
    qty: q3(lines.reduce((n, l) => n + l.qty, 0)),
    count: lines.length,
    subtotal: m2(base.reduce((n, b) => n + b.total - b.tax, 0)),
    discount_total: m2(base.reduce((n, b) => n + b.discount, 0)),
    tax_total: m2(base.reduce((n, b) => n + b.tax, 0)),
    total,
  };
}

export type PaymentRow = { method: 'cash' | 'card' | 'wallet' | 'transfer' | 'credit'; amount: number; reference: string | null };

/** One basket, its customer, its discount and its payments — everything the till screen holds between customers. */
export function useCart(tax: () => TaxCfg) {
  const state = reactive({
    lines: [] as CartLine[],
    selected: -1,
    customer: null as any,
    discount: { amount: 0, pct: null as number | null, reason: '' },
    payments: [] as PaymentRow[],
    saleId: null as string | null,     // set while a parked basket is being finished
    /** this basket's own name, made when it is first sent: the same basket sent again (or kept on the PC and sent later) is one sale */
    clientId: '' as string,
    parkLabel: '' as string,
    note: '' as string,
    authorization: null as { token: string; by: string; actions: string[] } | null,
    offer: { coupon_code: '' as string, redeem_points: 0, allowance: null as Allowance | null },
    quote: null as Quote | null,
    pricing: false,
  });

  /** Everything the server needs to price this basket; when it changes, any quote on screen is stale. */
  function quoteKey() {
    return JSON.stringify([
      state.lines.map((l) => [l.variant_id, l.qty, l.unit_price, l.discount_amount, l.discount_pct, (l.modifiers || []).map((m) => m.id), l.pack_id]),
      state.discount.amount, state.discount.pct,
      state.customer?.id ?? null, state.offer.coupon_code, state.offer.redeem_points,
    ]);
  }

  // The cashier's own discount first — that is the one their limit governs — then the shop's allowance on top,
  // exactly the order the server uses, so the screen and the receipt never disagree.
  const manual = computed(() => priceCart(state.lines, state.discount, tax()));
  const fresh = computed(() => !!state.quote && state.quote.key === quoteKey());
  const totals = computed<CartTotals>(() => {
    if (fresh.value) return fromQuote(state.quote!, state.lines);
    const a = state.offer.allowance?.total ?? 0;
    if (a <= 0) return manual.value;
    return priceCart(state.lines, { amount: m2(manual.value.invoice_discount + a), pct: null }, tax());
  });
  /** What the shop's own rules took off, as opposed to what this cashier chose. */
  const shopDiscount = computed(() => m2((state.offer.allowance?.total ?? 0) + (fresh.value ? state.quote!.promotions_total : 0)));
  const paid = computed(() => m2(state.payments.reduce((n, p) => n + (Number(p.amount) || 0), 0)));
  const remaining = computed(() => m2(totals.value.total - paid.value));
  const change = computed(() => m2(Math.max(0, paid.value - totals.value.total)));

  function add(item: any, qty = 1) {
    // the same dish with different choices is a different line: a large one and a small one are two plates
    const sig = (m: { id: string }[] | undefined) => (m || []).map((x) => x.id).sort().join(',');
    const i = state.lines.findIndex((l) => l.variant_id === item.variant_id && l.serial_kind === 'none' && !l.discount_amount && sig(l.modifiers) === sig(item.modifiers) && (l.pack_id || null) === (item.pack_id || null));
    // a weighed label and a quick-sale amount are each their own line: two amounts of «مشتريات» are never one line of two
    if (i >= 0 && item.match !== 'scale' && item.match !== 'quick') {
      state.lines[i].qty = q3(state.lines[i].qty + qty);
      state.selected = i;
      return state.lines[i];
    }
    const line: CartLine = {
      variant_id: item.variant_id, product_id: item.product_id, name: item.name,
      unit_label: item.unit_label ?? null, allows_decimal: !!item.allows_decimal,
      qty: q3(qty), unit_price: Number(item.unit_price ?? item.price ?? 0), list_price: Number(item.list_price ?? item.unit_price ?? item.price ?? 0),
      discount_amount: 0, discount_pct: null, tax_rate: Number(item.tax_rate ?? 0),
      serials: [], serial_kind: item.serial_kind || 'none', track_expiry: !!item.track_expiry,
      thumb: item.thumb ?? null, available: Number(item.available ?? 0), note: item.note ?? null,
      modifiers: item.modifiers || [],
      pack_id: item.pack_id || null,
    };
    state.lines.push(line);
    state.selected = state.lines.length - 1;
    return line;
  }
  function remove(i: number) {
    state.lines.splice(i, 1);
    state.selected = Math.min(state.selected, state.lines.length - 1);
  }
  function setQty(i: number, qty: number) {
    const l = state.lines[i];
    if (!l) return;
    const next = l.allows_decimal ? q3(qty) : Math.round(qty);
    if (next <= 0) remove(i); else l.qty = next;
  }
  function clear() {
    state.lines = []; state.selected = -1; state.customer = null;
    state.discount = { amount: 0, pct: null, reason: '' };
    state.payments = []; state.saleId = null; state.clientId = ''; state.parkLabel = ''; state.note = ''; state.authorization = null;
    state.offer = { coupon_code: '', redeem_points: 0, allowance: null };
    state.quote = null; state.pricing = false;
  }
  /** Drop the coupon and the points — used when the customer changes, because both hang off that person. */
  function clearOffer() {
    state.offer = { coupon_code: '', redeem_points: 0, allowance: null };
    state.quote = null;
  }
  /** One payment of everything still owed — what the F-keys and the big buttons do. */
  function payAll(method: PaymentRow['method']) {
    const left = remaining.value;
    state.payments = [{ method, amount: left > 0 ? left : totals.value.total, reference: null }];
  }
  function payload(registerId: string) {
    return {
      register_id: registerId,
      sale_id: state.saleId,
      client_id: state.clientId || null,
      customer_id: state.customer?.id ?? null,
      discount_amount: state.discount.amount || null,
      discount_pct: state.discount.pct || null,
      discount_reason: state.discount.reason || null,
      note: state.note || null,
      authorization: state.authorization?.token ?? null,
      coupon_code: state.offer.coupon_code || null,
      redeem_points: state.offer.redeem_points || null,
      lines: state.lines.map((l) => ({
        variant_id: l.variant_id, qty: l.qty,
        unit_price: l.unit_price !== l.list_price ? l.unit_price : null,
        discount_amount: l.discount_amount || null,
        serials: l.serials.length ? l.serials : undefined,
        note: l.note,
        modifiers: l.modifiers?.length ? l.modifiers.map((m) => m.id) : undefined,
        pack_id: l.pack_id || undefined,
      })),
      payments: state.payments.filter((p) => Number(p.amount) > 0).map((p) => ({ method: p.method, amount: Number(p.amount), reference: p.reference || null })),
    };
  }
  return { state, totals, manual, fresh, shopDiscount, quoteKey, paid, remaining, change, add, remove, setQty, clear, clearOffer, payAll, payload };
}

/** Turns the server's answer into the shape the till screens already render. */
function fromQuote(q: Quote, lines: CartLine[]): CartTotals {
  const rows = q.lines
    .map((ql, i) => ({ ql, line: lines[i]?.variant_id === ql.variant_id ? lines[i] : lines.find((l) => l.variant_id === ql.variant_id) }))
    .filter((r) => r.line)
    .map((r) => ({ line: r.line!, gross: m2(r.ql.unit_price * r.ql.qty), discount: r.ql.discount_amount, tax: r.ql.tax_amount, total: r.ql.total }));
  return {
    lines: rows, invoice_discount: q.invoice_discount, qty: q3(q.qty_total), count: rows.length,
    subtotal: q.subtotal, discount_total: q.discount_total, tax_total: q.tax_total, total: q.total,
  };
}
