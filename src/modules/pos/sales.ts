import { PoolClient } from 'pg';
import { attempt, row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor, auditIn } from '../../platform/audit';
import { InvSettings, allocateFefo, applyMove, issueSerials, itemLabel, normalizeSerials, num, q4, receiveSerials, syncReserved, variantInfo } from '../inventory/service';
import { CartLineIn, PricedCart, PricedLine, PosSettings, discountPct, m2, nextSaleCode, priceCart, posSettings, taxConfig } from './service';
import { onSaleCompleted, onSaleReturned } from '../messaging/hooks';
import { Allowance, allowanceFor, useCoupon } from '../loyalty/coupons';
import { Buyer, buyerFor } from '../pricing/lists';
import { recordPromotions, releasePromotions } from '../pricing/promotions';
import { warrantiesForSale } from '../services/warranty';
import { loyaltySettings, movePoints, pointsFor, settleReferral, tierByKey } from '../loyalty/service';
import { onReferralPaid, onTierChanged } from '../loyalty/hooks';
import { consumeRecipe, returnIngredients } from '../restaurant/recipes';

/**
 * A sale is one transaction: the money, the stock and the customer's account all move together or not at all.
 * Stock leaves through the M3 engine, so the ledger keeps explaining every balance, and a serialised piece is
 * marked sold by its own number.
 */

export type PosCtx = {
  tenantId: string;
  actor: Actor;
  userId: string;
  userLabel: string;
  /** The till this is happening at. An order handed over to a customer has no till, so it may be null. */
  register: { id: string; branch_id: string; name: string } | null;
  /** Where the goods leave from. Always known, with or without a till. */
  branchId: string;
  warehouseId: string;
  shiftId: string | null;
  settings: any;                       // the store's settings blob
  timezone: string;                    // the store's own clock, which an offer's hours are read in
  pos: PosSettings;
  inv: InvSettings;
  modules: Set<string>;
  /** False when the prices were already agreed elsewhere (an order placed last night keeps last night's deal). */
  offers?: boolean;
  /** Choices made elsewhere (offline, on an order) are not refused for a missing group. */
  lenientModifiers?: boolean;
  can: (perm: string) => boolean;
  /** A manager who typed their password at the till to allow one thing. */
  authorized: { userId: string; label: string; actions: Set<string> } | null;
};
export const allows = (ctx: PosCtx, perm: string) => ctx.can(perm) || !!ctx.authorized?.actions.has(perm);

/** 'deposit' is money already in the drawer from a booking — it pays for the job, it is not new cash. */
export type PaymentIn = { method: 'cash' | 'card' | 'wallet' | 'transfer' | 'credit' | 'deposit' | 'mall'; amount: number; reference?: string | null };
export type SaleIn = {
  lines: CartLineIn[];
  discount_amount?: number | null;
  discount_pct?: number | null;
  discount_reason?: string | null;
  customer_id?: string | null;
  note?: string | null;
  payments: PaymentIn[];
  sale_id?: string | null;             // the parked basket being finished
  order_id?: string | null;            // the order this invoice is the handover of
  coupon_code?: string | null;         // the shop's own offer, not the cashier's judgement
  redeem_points?: number | null;       // the customer spending what they earned
  appointment_id?: string | null;      // the booking this invoice closes
  repair_id?: string | null;           // the repair ticket this invoice closes
  /** A pitch or court booking this invoice settles; its deposit may be spent here. */
  booking_id?: string | null;
  /** An events-hall booking or a rental whose held money this invoice spends (M22/M23). */
  deposit_doc?: { kind: 'event' | 'rental' | 'rental_security' | 'laundry' | 'job'; id: string } | null;
  /** What a prepaid package covers of this bill — revenue taken the day it was sold, not today. */
  membership?: { id: string; amount: number } | null;
};

async function priced(c: PoolClient, ctx: PosCtx, input: { lines: CartLineIn[]; discount_amount?: number | null; discount_pct?: number | null }, buyer?: Buyer | null): Promise<PricedCart> {
  return priceCart(c, {
    tenantId: ctx.tenantId, tax: taxConfig(ctx.settings), canOverridePrice: ctx.pos.price_override && allows(ctx, 'pos.price_override'), modules: ctx.modules,
    buyer: buyer ?? null, branchId: ctx.branchId, channel: 'pos', timezone: ctx.timezone, offers: ctx.offers !== false, lenientModifiers: ctx.lenientModifiers,
  }, input);
}

/** A discount past the store's limit needs someone who may override it — or a manager standing there. */
function checkDiscount(ctx: PosCtx, cart: PricedCart, shopOwn = 0) {
  // an automatic offer, or a session already paid for on a package, is the shop's own rule and not this
  // cashier's decision, so neither is measured against them
  if (m2(cart.discount_total - cart.promotions_total - shopOwn) <= 0) return;
  if (!allows(ctx, 'pos.discount')) throw errors.forbidden('Discounts are not allowed for this user', 'pos.discount');
  const pct = discountPct(cart);
  if (pct > ctx.pos.max_discount_pct && !allows(ctx, 'pos.discount_override')) {
    throw errors.forbidden(`Discount ${pct}% is above the ${ctx.pos.max_discount_pct}% limit`, 'pos.discount_override');
  }
}

/** Takes the sold quantity off the shelf, piece by piece where pieces are tracked, and returns what it cost. */
async function issueStock(c: PoolClient, ctx: PosCtx, sale: { id: string; code: string }, line: PricedLine): Promise<number> {
  const v = line.info;
  // a dish made to order takes its ingredients (and those of its chosen extras) with it; a tray made this
  // morning is already on the shelf — its ingredients left when it was produced, not now
  const recipe = ctx.modules.has('recipes') && !v.track_inventory
    ? (await consumeRecipe(c, { tenantId: ctx.tenantId, actor: ctx.actor, inv: ctx.inv, warehouseId: ctx.warehouseId }, sale, { product_id: v.product_id, qty: line.qty, name: line.name, modifiers: line.modifiers })).cost
    : 0;
  // nothing leaves a shelf for a service or an item whose stock is not counted, but it still cost what the shop wrote down for it:
  // without that, «مجمل ربح النهارده» counted the whole price as profit
  if (v.kind === 'service' || !v.track_inventory) return recipe || line.qty * num(v.cost);
  const common = { warehouseId: ctx.warehouseId, variantId: v.variant_id, productId: v.product_id, reason: 'sale' as const, docType: 'sale' as const, docId: sale.id, docCode: sale.code, note: line.note };
  const moveCtx = { tenantId: ctx.tenantId, actor: ctx.actor, settings: ctx.inv };
  let cost = 0;
  const serials = normalizeSerials(line.serials);
  if (v.serial_kind !== 'none') {
    if (serials.length !== line.qty) throw errors.validation('Pick the serial numbers', `«${itemLabel(v)}»: اختَر ${line.qty} رقم تسلسلي`);
    for (const s of await issueSerials(c, ctx.tenantId, ctx.warehouseId, v, serials, 'sold')) {
      const r = await applyMove(c, moveCtx, { ...common, qty: -1, batchId: s.batch_id, serialId: s.id, note: s.serial });
      if (s.batch_id) await c.query(`UPDATE stock_batches SET qty = greatest(qty - 1, 0) WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, s.batch_id]);
      cost += num(r.unitCost);
    }
  } else if (v.track_expiry) {
    for (const a of await allocateFefo(c, ctx.tenantId, ctx.warehouseId, v, line.qty)) {
      const r = await applyMove(c, moveCtx, { ...common, qty: -a.qty, batchId: a.batchId });
      cost += a.qty * num(r.unitCost);
    }
  } else {
    const r = await applyMove(c, moveCtx, { ...common, qty: -line.qty });
    cost = line.qty * num(r.unitCost);
  }
  await syncReserved(c, ctx.tenantId, ctx.warehouseId, v.variant_id);
  return cost + recipe;
}

/** Money check: everything must be covered, and only cash may hand change back. */
function settle(payments: PaymentIn[], total: number) {
  if (!payments.length) throw errors.validation('Add a payment', 'اختار طريقة الدفع');
  const clean = payments.map((p) => ({ ...p, amount: m2(p.amount) })).filter((p) => p.amount > 0);
  if (!clean.length) throw errors.validation('Add a payment', 'اختار طريقة الدفع');
  const paid = m2(clean.reduce((n, p) => n + p.amount, 0));
  const cash = m2(clean.filter((p) => p.method === 'cash').reduce((n, p) => n + p.amount, 0));
  const credit = m2(clean.filter((p) => p.method === 'credit').reduce((n, p) => n + p.amount, 0));
  const deposit = m2(clean.filter((p) => p.method === 'deposit').reduce((n, p) => n + p.amount, 0));
  if (paid + 0.004 < total) throw errors.validation('Payment is short', `ناقص ${m2(total - paid)}`);
  const change = m2(paid - total);
  if (change > cash + 0.004) throw errors.validation('Only cash can give change', 'الباقي بيترد كاش بس — راجع المبالغ');
  return { clean, paid, cash, credit, deposit, change };
}

/**
 * A deposit can only be spent once, and only on the booking that took it. Without this, "already paid" would
 * be a word a browser could type.
 */
async function checkDeposit(c: PoolClient, ctx: PosCtx, input: SaleIn, amount: number): Promise<void> {
  // an events-hall booking or a rental: what is held, less what went back, spent once by its own invoice
  if (input.deposit_doc) {
    const d = input.deposit_doc;
    const q = d.kind === 'event'
      ? `SELECT code, paid - refunded AS held, sale_id AS done FROM event_bookings WHERE tenant_id=$1 AND id=$2 FOR UPDATE`
      : d.kind === 'rental'
        ? `SELECT code, paid AS held, sale_id AS done FROM rental_orders WHERE tenant_id=$1 AND id=$2 FOR UPDATE`
        : d.kind === 'laundry'
          ? `SELECT code, paid - refunded AS held, sale_id AS done FROM laundry_orders WHERE tenant_id=$1 AND id=$2 FOR UPDATE`
        : d.kind === 'job'
          ? `SELECT code, paid - refunded AS held, sale_id AS done FROM ws_jobs WHERE tenant_id=$1 AND id=$2 FOR UPDATE`
          : `SELECT code, security_held - security_returned - security_kept AS held, charges_sale_id AS done FROM rental_orders WHERE tenant_id=$1 AND id=$2 FOR UPDATE`;
    const b = await row<any>(c, q, [ctx.tenantId, d.id]);
    if (!b) throw errors.notFound('Booking');
    if (b.done) throw errors.state('Already invoiced', 'الحجز ده اتحاسب خلاص');
    if (amount > num(b.held) + 0.004) throw errors.validation('More than what is held', `المدفوع ${num(b.held)} بس`);
    return;
  }
  // a pitch booking's deposit, taken when it was booked, spent once on the invoice that settles it
  if (input.booking_id) {
    const b = await row<any>(c, `SELECT code, deposit_paid, sale_id FROM facility_bookings WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, input.booking_id]);
    if (!b) throw errors.notFound('Booking');
    if (b.sale_id) throw errors.state('That booking is already invoiced', 'الحجز ده اتحاسب خلاص');
    if (amount > num(b.deposit_paid) + 0.004) throw errors.validation('More than the deposit that was taken', `العربون المدفوع ${num(b.deposit_paid)} بس`);
    return;
  }
  // a special order's deposit, taken at the counter days ago, spent once on the invoice that closes it
  if (input.order_id && !input.appointment_id) {
    const o = await row<any>(c, `SELECT code, deposit_paid, sale_id FROM orders WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, input.order_id]);
    if (!o) throw errors.notFound('Order');
    if (o.sale_id) throw errors.state('That order is already invoiced', 'الطلب ده اتحاسب خلاص');
    if (amount > num(o.deposit_paid) + 0.004) throw errors.validation('More than the deposit that was taken', `العربون المدفوع ${num(o.deposit_paid)} بس`);
    return;
  }
  if (!input.appointment_id) throw errors.validation('A deposit belongs to a booking', 'العربون لازم يكون على حجز');
  const a = await row<any>(c, `SELECT code, deposit_paid, sale_id FROM appointments WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, input.appointment_id]);
  if (!a) throw errors.notFound('Appointment');
  if (a.sale_id) throw errors.state('That booking is already invoiced', 'الحجز ده اتحاسب خلاص');
  if (amount > num(a.deposit_paid) + 0.004) throw errors.validation('More than the deposit that was taken', `العربون المدفوع ${num(a.deposit_paid)} بس`);
}

/** A package must belong to this customer, be alive, and really have what the caller says it covers. */
async function checkMembership(c: PoolClient, ctx: PosCtx, input: SaleIn): Promise<number> {
  if (!input.membership?.id) return 0;
  const amount = m2(input.membership.amount);
  if (amount <= 0) return 0;
  if (!input.customer_id) throw errors.validation('A package needs a customer', 'الباقة لازم تكون على عميل');
  const m = await row<any>(c, `SELECT id, name, status, customer_id FROM memberships WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, input.membership.id]);
  if (!m || m.customer_id !== input.customer_id) throw errors.notFound('Membership');
  if (m.status !== 'active') throw errors.state('This package is not active', `الباقة «${m.name}» مش شغالة`);
  return amount;
}

/** The customer's credit book: a sale on account adds to the balance and never passes the limit. */
async function chargeCredit(c: PoolClient, ctx: PosCtx, customerId: string, amount: number, saleId: string, code: string) {
  if (!allows(ctx, 'customer.credit')) throw errors.forbidden('Credit sales are not allowed for this user', 'customer.credit');
  const cust = await row<any>(c, `SELECT id, name, balance, credit_limit, status FROM customers WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, customerId]);
  if (!cust) throw errors.notFound('Customer');
  if (cust.status !== 'active') throw errors.state('Customer is blocked', `حساب «${cust.name}» موقوف`);
  const limit = num(cust.credit_limit);
  const balance = num(cust.balance);
  if (limit <= 0) throw errors.state('No credit limit set', `«${cust.name}» مفيش له حد ائتماني — حدده الأول من صفحة العميل`);
  if (m2(balance + amount) > limit) throw errors.state('Over the credit limit', `الحد الائتماني ${limit} والمستحق عليه ${balance} — الفاتورة دي هتعدّي الحد`);
  const after = m2(balance + amount);
  await c.query(`UPDATE customers SET balance=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, customerId, after]);
  await c.query(`INSERT INTO customer_ledger(tenant_id, customer_id, kind, amount, balance_after, sale_id, note, actor_id, actor_label) VALUES ($1,$2,'sale',$3,$4,$5,$6,$7,$8)`,
    [ctx.tenantId, customerId, amount, after, saleId, code, ctx.userId, ctx.userLabel]);
}

/* ================= parking ================= */

/** Saves a basket for later without touching stock or money. */
export async function parkSale(c: PoolClient, ctx: PosCtx, input: { lines: CartLineIn[]; label?: string | null; customer_id?: string | null; note?: string | null; discount_amount?: number | null; discount_pct?: number | null; sale_id?: string | null }): Promise<any> {
  const cart = await priced(c, ctx, input, await buyerFor(c, ctx.tenantId, input.customer_id, ctx.modules));
  let id = input.sale_id || null;
  let code: string;
  if (id) {
    const cur = await row<any>(c, `SELECT code, status FROM sales WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, id]);
    if (!cur) throw errors.notFound('Sale');
    if (cur.status !== 'parked') throw errors.state('This sale is closed', 'الفاتورة دي اتقفلت');
    code = cur.code;
    await c.query(`DELETE FROM sale_lines WHERE tenant_id=$1 AND sale_id=$2`, [ctx.tenantId, id]);
  } else {
    code = await nextSaleCode(c, ctx.tenantId, 'sale');
    const r = await row<any>(c, `INSERT INTO sales(tenant_id, code, branch_id, warehouse_id, register_id, shift_id, sold_by, status) VALUES ($1,$2,$3,$4,$5,$6,$7,'parked') RETURNING id`,
      [ctx.tenantId, code, ctx.branchId, ctx.warehouseId, ctx.register?.id ?? null, ctx.shiftId, ctx.userId]);
    id = r!.id as string;
  }
  await writeLines(c, ctx, id!, cart);
  const cust = input.customer_id ? await row<any>(c, `SELECT name, phone FROM customers WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, input.customer_id]) : null;
  await c.query(`UPDATE sales SET park_label=$3, customer_id=$4, customer_label=$5, note=$6, lines_count=$7, qty_total=$8, subtotal=$9, discount_total=$10, discount_reason=$11, tax_total=$12, total=$13
                  WHERE tenant_id=$1 AND id=$2`,
    [ctx.tenantId, id, input.label ?? null, input.customer_id ?? null, cust ? `${cust.name}${cust.phone ? ` · ${cust.phone}` : ''}` : null, input.note ?? null,
     cart.lines.length, cart.qty_total, cart.subtotal, cart.discount_total, null, cart.tax_total, cart.total]);
  return { id, code, total: cart.total, lines: cart.lines.length };
}

const lineKey = (l: PricedLine) => `${l.variant_id}|${l.pack?.id || ''}|${(l.modifiers || []).map((m) => m.id).sort().join(',')}`;

async function writeLines(c: PoolClient, ctx: PosCtx, saleId: string, cart: PricedCart, costs?: Map<string, number>) {
  let i = 0;
  for (const l of cart.lines) {
    await c.query(`INSERT INTO sale_lines(tenant_id, sale_id, variant_id, product_id, name, unit_label, qty, unit_price, list_price, discount_amount, tax_rate, tax_amount, total, unit_cost, serials, note, sort, modifiers, pack_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
      [ctx.tenantId, saleId, l.variant_id, l.product_id, l.name, l.unit_label, l.qty, l.unit_price, l.list_price, l.discount_amount, l.tax_rate, l.tax_amount, l.total,
       costs ? m2((costs.get(lineKey(l)) || 0) / (l.qty || 1)) : null, l.serials, l.note, i++, JSON.stringify(l.modifiers || []), l.pack?.id ?? null]);
  }
}

/* ================= completing a sale ================= */

export async function completeSale(c: PoolClient, ctx: PosCtx, input: SaleIn): Promise<any> {
  // the cashier's own discount is judged first, on its own, so an offer can never hide one behind it
  const buyer = await buyerFor(c, ctx.tenantId, input.customer_id, ctx.modules);
  const manual = await priced(c, ctx, input, buyer);
  // a package pays for whole services; the caller works out which, and here we only check it is really theirs
  const cover = await checkMembership(c, ctx, input);
  checkDiscount(ctx, manual, cover);

  const allowance: Allowance = await allowanceFor(c, ctx.tenantId, ctx.settings, {
    goods: manual.total, customerId: input.customer_id ?? null, branchId: ctx.branchId, channel: 'pos',
    couponCode: input.coupon_code ?? null, redeemPoints: input.redeem_points ?? null,
  });
  const cart = allowance.total > 0
    ? await priced(c, ctx, { ...input, discount_amount: m2(manual.invoice_discount + allowance.total), discount_pct: null }, buyer)
    : manual;
  // a deposit is checked as a deposit first: "you never left one" is the truthful answer, not "you are short"
  const claimed = m2(input.payments.filter((p) => p.method === 'deposit').reduce((n, p) => n + Number(p.amount || 0), 0));
  if (claimed > 0) await checkDeposit(c, ctx, input, claimed);
  // a bill a package paid for in full has nothing left to settle; asking for a payment method would be noise
  const money = cart.total <= 0.004 && !input.payments.length
    ? { clean: [] as PaymentIn[], paid: 0, cash: 0, credit: 0, deposit: 0, change: 0 }
    : settle(input.payments, cart.total);
  if (money.credit > 0 && !input.customer_id) throw errors.validation('A credit sale needs a customer', 'البيع الآجل لازم يكون على عميل');

  let id = input.sale_id || null;
  let code: string;
  if (id) {
    const cur = await row<any>(c, `SELECT code, status FROM sales WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, id]);
    if (!cur) throw errors.notFound('Sale');
    if (cur.status !== 'parked') throw errors.state('This sale is closed', 'الفاتورة دي اتقفلت خلاص');
    code = cur.code;
    await c.query(`DELETE FROM sale_lines WHERE tenant_id=$1 AND sale_id=$2`, [ctx.tenantId, id]);
  } else {
    code = await nextSaleCode(c, ctx.tenantId, 'sale');
    const r = await row<any>(c, `INSERT INTO sales(tenant_id, code, branch_id, warehouse_id, register_id, shift_id, sold_by, status) VALUES ($1,$2,$3,$4,$5,$6,$7,'parked') RETURNING id`,
      [ctx.tenantId, code, ctx.branchId, ctx.warehouseId, ctx.register?.id ?? null, ctx.shiftId, ctx.userId]);
    id = r!.id as string;
  }

  // cost is kept per line (a variant and its choices), so a burger with extra cheese costs what it really did
  const costs = new Map<string, number>();
  for (const l of cart.lines) costs.set(lineKey(l), (costs.get(lineKey(l)) || 0) + (await issueStock(c, ctx, { id: id!, code }, l)));
  await writeLines(c, ctx, id!, cart, costs);

  for (const p of money.clean) {
    await c.query(`INSERT INTO sale_payments(tenant_id, sale_id, shift_id, method, amount, reference, actor_id) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [ctx.tenantId, id, ctx.shiftId, p.method, p.amount, p.reference ?? null, ctx.userId]);
  }

  const cust = input.customer_id ? await row<any>(c, `SELECT name, phone FROM customers WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, input.customer_id]) : null;
  if (input.customer_id && !cust) throw errors.notFound('Customer');
  if (money.credit > 0) await chargeCredit(c, ctx, input.customer_id!, money.credit, id!, code);

  const costTotal = q4([...costs.values()].reduce((n, x) => n + x, 0));
  const sale = await row<any>(c, `
    UPDATE sales SET status='completed', completed_at=now(), shift_id=$3, customer_id=$4, customer_label=$5, note=$6,
      lines_count=$7, qty_total=$8, subtotal=$9, discount_total=$10, discount_reason=$11, tax_total=$12, total=$13,
      paid_total=$14, change_given=$15, credit_total=$16, cost_total=$17, authorized_by=$18, order_id=$19,
      points_spent=$20, coupon_id=$21, allowance_total=$22, promotions_total=$23, price_list_id=$24,
      appointment_id=$25, repair_id=$26, deposit_total=$27, membership_id=$28, membership_discount=$29, park_label=NULL
     WHERE tenant_id=$1 AND id=$2 RETURNING *`,
    [ctx.tenantId, id, ctx.shiftId, input.customer_id ?? null, cust ? `${cust.name}${cust.phone ? ` · ${cust.phone}` : ''}` : null, input.note ?? null,
     cart.lines.length, cart.qty_total, cart.subtotal, cart.discount_total, input.discount_reason ?? null, cart.tax_total, cart.total,
     money.paid, money.change, money.credit, costTotal, ctx.authorized?.userId ?? null, input.order_id ?? null,
     allowance.points?.points ?? 0, allowance.coupon?.coupon.id ?? null, allowance.total, cart.promotions_total, buyer.list?.id ?? null,
     input.appointment_id ?? null, input.repair_id ?? null, money.deposit, input.membership?.id ?? null, cover]);
  if (cart.promotions.length) {
    await recordPromotions(c, ctx.tenantId, cart.promotions.map((p) => ({ promotion: { id: p.id }, amount: p.amount })), { customerId: input.customer_id ?? null, saleId: id! });
  }

  if (input.customer_id) {
    await c.query(`UPDATE customers SET orders_count = orders_count + 1, total_spent = total_spent + $3, last_order_at = now() WHERE tenant_id=$1 AND id=$2`,
      [ctx.tenantId, input.customer_id, cart.total]);
  }
  await applyLoyalty(c, ctx, sale, input, allowance, cart);
  // a product that carries a warranty issues one the moment it is sold, with the piece's own serial on it
  if (ctx.modules.has('warranty')) {
    await attempt(c, (cc) => warrantiesForSale(cc, { tenantId: ctx.tenantId, actor: ctx.actor, userId: ctx.userId || null, modules: ctx.modules }, sale));
  }
  if (ctx.shiftId) await c.query(`UPDATE shifts SET sales_count = sales_count + 1, sales_total = sales_total + $3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, ctx.shiftId, cart.total]);
  await auditIn(c, {
    tenantId: ctx.tenantId, actor: ctx.actor, action: 'sale.completed', branchId: ctx.branchId,
    target: { type: 'sale', id: id!, label: code },
    after: { total: cart.total, lines: cart.lines.length, discount: cart.discount_total, credit: money.credit, authorized_by: ctx.authorized?.label || null },
  });
  await onSaleCompleted(c, ctx.tenantId, sale, ctx.userLabel);
  return sale;
}

/**
 * The loyalty half of a sale: spend what was offered, then earn on what was actually paid for goods.
 *
 * Earning is on the goods a customer paid for, not on the tax and not on a delivery fee, because those are
 * not the shop's margin — and a referral is only ever settled by a purchase that really happened.
 */
async function applyLoyalty(c: PoolClient, ctx: PosCtx, sale: any, input: SaleIn, allowance: Allowance, cart: PricedCart): Promise<void> {
  const loy = { tenantId: ctx.tenantId, actor: ctx.actor, userId: ctx.userId, userLabel: ctx.userLabel, settings: ctx.settings };
  if (allowance.coupon) {
    await useCoupon(c, ctx.tenantId, allowance.coupon.coupon, { amount: allowance.coupon.amount, customerId: input.customer_id ?? null, saleId: sale.id });
  }
  if (!input.customer_id) return;
  if (allowance.points) {
    await movePoints(c, loy, input.customer_id, { kind: 'redeem', points: -allowance.points.points, saleId: sale.id, note: sale.code });
  }
  const s = loyaltySettings(ctx.settings);
  if (!s.enabled) return;
  const cust = await row<any>(c, `SELECT tier, total_spent FROM customers WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, input.customer_id]);
  const spend = m2(num(cart.total) - num(cart.tax_total));
  const earned = pointsFor(s, spend, tierByKey(s, cust?.tier));
  if (earned > 0) {
    const moved = await movePoints(c, loy, input.customer_id, { kind: 'earn', points: earned, saleId: sale.id, note: sale.code });
    await c.query(`UPDATE sales SET points_earned=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, sale.id, earned]);
    sale.points_earned = earned;
    if (moved.tierChanged) await onTierChanged(c, ctx.tenantId, input.customer_id, moved.tier?.key ?? null);
  }
  const paid = await settleReferral(c, loy, input.customer_id, spend, sale.id);
  if (paid) await onReferralPaid(c, ctx.tenantId, paid.referrer.id, paid.referee.name, loyaltySettings(ctx.settings).referral.referrer_points);
}

/* ================= voiding ================= */

/** Cancels a completed sale: the goods go back on the shelf, the money comes back out of the drawer. */
export async function voidSale(c: PoolClient, ctx: PosCtx, id: string, reason: string): Promise<any> {
  const sale = await row<any>(c, `SELECT * FROM sales WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, id]);
  if (!sale) throw errors.notFound('Sale');
  if (sale.status !== 'completed') throw errors.state(`Sale is ${sale.status}`, 'الفاتورة مش مكتملة');
  if (sale.kind !== 'sale') throw errors.state('Only a sale can be voided', 'ده مستند مرتجع');
  if (num(sale.returned_total) > 0) throw errors.state('This sale already has returns', 'الفاتورة دي عليها مرتجع — كمّل بالمرتجع مش بالإلغاء');

  const lines = await rows<any>(c, `SELECT * FROM sale_lines WHERE tenant_id=$1 AND sale_id=$2 ORDER BY sort`, [ctx.tenantId, id]);
  const info = await variantInfo(c, ctx.tenantId, lines.map((l) => l.variant_id));
  for (const l of lines) {
    const v = info.get(l.variant_id);
    if (!v || v.kind === 'service' || !v.track_inventory) continue;
    await restock(c, ctx, { id: sale.id, code: sale.code }, v, num(l.qty), l.serials || [], `إلغاء ${sale.code}`);
  }
  await returnIngredients(c, { tenantId: ctx.tenantId, actor: ctx.actor, inv: ctx.inv }, { id: sale.id, code: sale.code });
  if (num(sale.credit_total) > 0 && sale.customer_id) await releaseCredit(c, ctx, sale.customer_id, num(sale.credit_total), sale.id, `إلغاء ${sale.code}`);
  if (sale.customer_id) await c.query(`UPDATE customers SET orders_count = greatest(orders_count - 1, 0), total_spent = greatest(total_spent - $3, 0) WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, sale.customer_id, num(sale.total)]);
  if (sale.shift_id) await c.query(`UPDATE shifts SET sales_count = greatest(sales_count - 1, 0), sales_total = sales_total - $3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, sale.shift_id, num(sale.total)]);
  await reverseLoyalty(c, ctx, sale);
  await releasePromotions(c, ctx.tenantId, { saleId: sale.id });
  const out = await row<any>(c, `UPDATE sales SET status='voided', voided_by=$3, voided_at=now(), void_reason=$4 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, ctx.userId, reason]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'sale.voided', branchId: sale.branch_id, target: { type: 'sale', id, label: sale.code }, after: { total: num(sale.total), reason } });
  return out;
}

/**
 * Cancelling a sale cancels what it earned and gives back what it spent, and hands the coupon back so it can
 * be used again. Points already spent elsewhere cannot be clawed back below zero — the shop takes back what
 * is still there and no more, which is the only honest answer.
 */
async function reverseLoyalty(c: PoolClient, ctx: PosCtx, sale: any): Promise<void> {
  const loy = { tenantId: ctx.tenantId, actor: ctx.actor, userId: ctx.userId, userLabel: ctx.userLabel, settings: ctx.settings };
  if (sale.coupon_id) {
    await c.query(`DELETE FROM coupon_redemptions WHERE tenant_id=$1 AND sale_id=$2`, [ctx.tenantId, sale.id]);
    await c.query(`UPDATE coupons SET used_count = greatest(used_count - 1, 0) WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, sale.coupon_id]);
  }
  if (!sale.customer_id) return;
  const cust = await row<any>(c, `SELECT points FROM customers WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, sale.customer_id]);
  const earned = Number(sale.points_earned || 0);
  if (earned > 0) {
    const take = Math.min(earned, Number(cust?.points || 0));
    if (take > 0) await movePoints(c, loy, sale.customer_id, { kind: 'reverse', points: -take, saleId: sale.id, note: `إلغاء ${sale.code}` });
  }
  const spent = Number(sale.points_spent || 0);
  if (spent > 0) await movePoints(c, loy, sale.customer_id, { kind: 'reverse', points: spent, saleId: sale.id, note: `إلغاء ${sale.code}` });
}

async function restock(c: PoolClient, ctx: PosCtx, doc: { id: string; code: string }, v: any, qty: number, serials: string[], note: string) {
  const moveCtx = { tenantId: ctx.tenantId, actor: ctx.actor, settings: ctx.inv };
  const common = { warehouseId: ctx.warehouseId, variantId: v.variant_id, productId: v.product_id, reason: 'sale_return' as const, docType: 'sale' as const, docId: doc.id, docCode: doc.code, note };
  const list = normalizeSerials(serials);
  if (v.serial_kind !== 'none' && list.length) {
    const ids = await receiveSerials(c, ctx.tenantId, { warehouseId: ctx.warehouseId, variantId: v.variant_id, productId: v.product_id }, v, list, null, null);
    for (const sid of ids) await applyMove(c, moveCtx, { ...common, qty: 1, serialId: sid });
  } else {
    await applyMove(c, moveCtx, { ...common, qty });
  }
  await syncReserved(c, ctx.tenantId, ctx.warehouseId, v.variant_id);
}

async function releaseCredit(c: PoolClient, ctx: PosCtx, customerId: string, amount: number, saleId: string, note: string) {
  const cust = await row<any>(c, `SELECT balance FROM customers WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, customerId]);
  if (!cust) return;
  const after = m2(num(cust.balance) - amount);
  await c.query(`UPDATE customers SET balance=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, customerId, after]);
  await c.query(`INSERT INTO customer_ledger(tenant_id, customer_id, kind, amount, balance_after, sale_id, note, actor_id, actor_label) VALUES ($1,$2,'refund',$3,$4,$5,$6,$7,$8)`,
    [ctx.tenantId, customerId, -amount, after, saleId, note, ctx.userId, ctx.userLabel]);
}

/* ================= returns ================= */

export type ReturnIn = {
  original_sale_id: string;
  lines: { line_id: string; qty: number; restock?: boolean }[];
  refunds: PaymentIn[];
  reason?: string | null;
};

/** Takes part of a sale back: the goods return to the shelf (unless they are damaged) and the money goes back. */
export async function returnSale(c: PoolClient, ctx: PosCtx, input: ReturnIn): Promise<any> {
  const orig = await row<any>(c, `SELECT * FROM sales WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, input.original_sale_id]);
  if (!orig) throw errors.notFound('Sale');
  if (orig.status !== 'completed' || orig.kind !== 'sale') throw errors.state('Only a completed sale can be returned', 'مينفعش مرتجع على الفاتورة دي');
  if (!input.lines.length) throw errors.validation('Pick what is coming back', 'اختار اللي راجع');

  const lines = await rows<any>(c, `SELECT * FROM sale_lines WHERE tenant_id=$1 AND sale_id=$2 ORDER BY sort`, [ctx.tenantId, orig.id]);
  const byId = new Map(lines.map((l) => [l.id, l]));
  const info = await variantInfo(c, ctx.tenantId, lines.map((l) => l.variant_id));
  const code = await nextSaleCode(c, ctx.tenantId, 'return');
  const ret = await row<any>(c, `INSERT INTO sales(tenant_id, code, kind, original_sale_id, branch_id, warehouse_id, register_id, shift_id, customer_id, customer_label, sold_by, status, note)
    VALUES ($1,$2,'return',$3,$4,$5,$6,$7,$8,$9,$10,'parked',$11) RETURNING *`,
    [ctx.tenantId, code, orig.id, ctx.branchId, ctx.warehouseId, ctx.register?.id ?? null, ctx.shiftId, orig.customer_id, orig.customer_label, ctx.userId, input.reason ?? null]);

  let total = 0, qtyTotal = 0, taxTotal = 0, subtotal = 0, cost = 0, i = 0;
  for (const r of input.lines) {
    const l = byId.get(r.line_id);
    if (!l) throw errors.notFound('Sale line');
    const qty = q4(r.qty);
    const left = q4(num(l.qty) - num(l.returned_qty));
    if (qty <= 0 || qty > left) throw errors.validation('Return quantity is out of range', `«${l.name}»: المتاح للمرتجع ${left}`);
    const unit = m2(num(l.total) / num(l.qty));           // what the customer actually paid per unit, discount included
    const lineTotal = m2(unit * qty);
    const lineTax = m2((num(l.tax_amount) / num(l.qty)) * qty);
    const v = info.get(l.variant_id);
    const serials = qty === num(l.qty) ? (l.serials || []) : [];   // partial returns of serialised items are picked by number at the till
    await c.query(`INSERT INTO sale_lines(tenant_id, sale_id, variant_id, product_id, name, unit_label, qty, unit_price, list_price, discount_amount, tax_rate, tax_amount, total, unit_cost, serials, note, sort)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,0,$10,$11,$12,$13,$14,$15,$16)`,
      [ctx.tenantId, ret!.id, l.variant_id, l.product_id, l.name, l.unit_label, qty, unit, num(l.list_price), num(l.tax_rate), lineTax, lineTotal, l.unit_cost, serials, r.restock === false ? 'تالف — مش راجع للرف' : null, i++]);
    if (v && v.kind !== 'service' && v.track_inventory && r.restock !== false) {
      await restock(c, ctx, { id: ret!.id, code }, v, qty, serials, `مرتجع ${orig.code}`);
      cost += num(l.unit_cost) * qty;
    } else if (v && (v.kind === 'service' || (!v.track_inventory && r.restock !== false))) {
      // no shelf to go back to, but the cost the sale counted comes off with it, so a returned sale nets to no profit
      cost += num(l.unit_cost) * qty;
    }
    await c.query(`UPDATE sale_lines SET returned_qty = returned_qty + $3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, l.id, qty]);
    total = m2(total + lineTotal); qtyTotal = q4(qtyTotal + qty); taxTotal = m2(taxTotal + lineTax); subtotal = m2(subtotal + lineTotal - lineTax);
  }

  const refunds = input.refunds.map((p) => ({ ...p, amount: m2(p.amount) })).filter((p) => p.amount > 0);
  const refunded = m2(refunds.reduce((n, p) => n + p.amount, 0));
  if (Math.abs(refunded - total) > 0.004) throw errors.validation('Refund must equal the returned value', `المبلغ المرتجع لازم يساوي ${total}`);
  for (const p of refunds) {
    await c.query(`INSERT INTO sale_payments(tenant_id, sale_id, shift_id, method, amount, reference, actor_id) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [ctx.tenantId, ret!.id, ctx.shiftId, p.method, p.amount, p.reference ?? null, ctx.userId]);
  }
  const credit = m2(refunds.filter((p) => p.method === 'credit').reduce((n, p) => n + p.amount, 0));
  if (credit > 0) {
    if (!orig.customer_id) throw errors.validation('There is no customer account to credit', 'الفاتورة مش على عميل، فمفيش حساب يترد عليه');
    await releaseCredit(c, ctx, orig.customer_id, credit, ret!.id, `مرتجع ${code}`);
  }

  const out = await row<any>(c, `UPDATE sales SET status='completed', completed_at=now(), lines_count=$3, qty_total=$4, subtotal=$5, tax_total=$6, total=$7, paid_total=$8, credit_total=$9, cost_total=$10
     WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, ret!.id, input.lines.length, qtyTotal, subtotal, taxTotal, total, refunded, credit, q4(cost)]);
  await c.query(`UPDATE sales SET returned_total = returned_total + $3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, orig.id, total]);
  // points follow the goods: what came back stops counting towards what was earned
  if (orig.customer_id && Number(orig.points_earned || 0) > 0 && num(orig.total) > 0) {
    const share = Math.floor((Number(orig.points_earned) * total) / num(orig.total));
    const cust = await row<any>(c, `SELECT points FROM customers WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, orig.customer_id]);
    const take = Math.min(share, Number(cust?.points || 0));
    if (take > 0) {
      await movePoints(c, { tenantId: ctx.tenantId, actor: ctx.actor, userId: ctx.userId, userLabel: ctx.userLabel, settings: ctx.settings },
        orig.customer_id, { kind: 'reverse', points: -take, saleId: ret!.id, note: `مرتجع ${orig.code}` });
    }
  }
  if (orig.customer_id) await c.query(`UPDATE customers SET total_spent = greatest(total_spent - $3, 0) WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, orig.customer_id, total]);
  if (ctx.shiftId) await c.query(`UPDATE shifts SET sales_total = sales_total - $3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, ctx.shiftId, total]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'sale.returned', branchId: ctx.branchId, target: { type: 'sale', id: ret!.id, label: code }, after: { original: orig.code, total, lines: input.lines.length } });
  await onSaleReturned(c, ctx.tenantId, out, orig.code);
  return out;
}

/* ================= reading a sale back ================= */

export async function saleView(c: PoolClient, tenantId: string, id: string, opts: { cost?: boolean } = {}): Promise<any> {
  const sale = await row<any>(c, `
    SELECT s.*, b.name AS branch_name, r.name AS register_name, u.name AS sold_by_name, vu.name AS voided_by_name,
           au.name AS authorized_by_name, os.code AS original_code
      FROM sales s
      LEFT JOIN branches b ON b.id=s.branch_id AND b.tenant_id=s.tenant_id
      LEFT JOIN registers r ON r.id=s.register_id AND r.tenant_id=s.tenant_id
      LEFT JOIN users u ON u.id=s.sold_by AND u.tenant_id=s.tenant_id
      LEFT JOIN users vu ON vu.id=s.voided_by AND vu.tenant_id=s.tenant_id
      LEFT JOIN users au ON au.id=s.authorized_by AND au.tenant_id=s.tenant_id
      LEFT JOIN sales os ON os.id=s.original_sale_id AND os.tenant_id=s.tenant_id
     WHERE s.tenant_id=$1 AND s.id=$2`, [tenantId, id]);
  if (!sale) throw errors.notFound('Sale');
  const lines = await rows<any>(c, `
    SELECT l.id, l.variant_id, l.product_id, l.name, l.unit_label, l.qty, l.unit_price, l.list_price, l.discount_amount,
           l.tax_rate, l.tax_amount, l.total, l.serials, l.note, l.returned_qty, p.image_media_id ${opts.cost ? ', l.unit_cost' : ''}
      FROM sale_lines l JOIN products p ON p.id=l.product_id AND p.tenant_id=l.tenant_id
     WHERE l.tenant_id=$1 AND l.sale_id=$2 ORDER BY l.sort`, [tenantId, id]);
  const payments = await rows<any>(c, `SELECT method, amount, reference, at FROM sale_payments WHERE tenant_id=$1 AND sale_id=$2 ORDER BY at`, [tenantId, id]);
  const returns = await rows<any>(c, `SELECT id, code, total, completed_at FROM sales WHERE tenant_id=$1 AND original_sale_id=$2 AND status='completed' ORDER BY completed_at`, [tenantId, id]);
  // the offers by name, so a receipt can say "buy two get one" and not just a number
  const promotions = await rows<any>(c, `
    SELECT pr.name, pr.code, r.amount FROM promotion_redemptions r
      JOIN promotions pr ON pr.id=r.promotion_id AND pr.tenant_id=r.tenant_id
     WHERE r.tenant_id=$1 AND r.sale_id=$2 ORDER BY r.id`, [tenantId, id]);
  if (!opts.cost) { delete sale.cost_total; }
  return { sale, lines, payments, returns, promotions };
}
