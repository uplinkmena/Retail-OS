import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor, auditIn } from '../../platform/audit';
import { InvSettings, num, q4, syncReserved, variantInfo } from '../inventory/service';
import { PaymentIn, PosCtx, completeSale } from '../pos/sales';
import { m2 } from '../pos/service';
import { buyerFor } from '../pricing/lists';
import { recordPromotions, releasePromotions } from '../pricing/promotions';
import { onOrderMoved, onOrderPlaced } from '../messaging/hooks';
import { OrderStatus, canMove, lineText, nextOrderCode, orderSettings, pickupCode, priceOrder, promiseMinutes, STATUS_AR } from './service';

/**
 * Moving an order through its life.
 *
 * Two rules hold the whole file together. Stock is *held* from the moment the shop confirms an order until it
 * is handed over or cancelled — a promise nobody can sell twice — and the handover itself is a sale written by
 * the till's own engine, so an order that reached a customer is money and stock in exactly the same places a
 * counter sale would have put them.
 */

export type Who = { type: 'customer' | 'user' | 'system'; id: string | null; label: string };
export type OrderCtx = {
  tenantId: string;
  actor: Actor;
  who: Who;
  userId: string | null;
  userLabel: string;
  settings: any;
  timezone: string;
  modules: Set<string>;
  inv: InvSettings;
  can: (perm: string) => boolean;
};

async function event(c: PoolClient, ctx: OrderCtx, orderId: string, status: string, note?: string | null, data?: any) {
  await c.query(`INSERT INTO order_events(tenant_id, order_id, status, actor_type, actor_id, actor_label, note, data) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [ctx.tenantId, orderId, status, ctx.who.type, ctx.who.id, ctx.who.label, note ?? null, JSON.stringify(data || {})]);
}

export async function loadOrder(c: PoolClient, tenantId: string, id: string, lock = false): Promise<any> {
  const o = await row<any>(c, `SELECT * FROM orders WHERE tenant_id=$1 AND id=$2 ${lock ? 'FOR UPDATE' : ''}`, [tenantId, id]);
  if (!o) throw errors.notFound('Order');
  return o;
}

/* ------------------------------------------------------------------ stock held against an order */

/** Holds what the order promised. Refuses when the shelf cannot cover it, unless the store allows negatives. */
async function holdStock(c: PoolClient, ctx: OrderCtx, order: any): Promise<void> {
  const lines = await rows<any>(c, `SELECT variant_id, product_id, sum(qty) AS qty FROM order_lines WHERE tenant_id=$1 AND order_id=$2 GROUP BY variant_id, product_id`, [ctx.tenantId, order.id]);
  const info = await variantInfo(c, ctx.tenantId, lines.map((l) => l.variant_id));
  for (const l of lines) {
    const v = info.get(l.variant_id);
    if (!v || v.kind === 'service' || !v.track_inventory) continue;
    const qty = q4(num(l.qty));
    const level = await row<any>(c, `SELECT on_hand, reserved FROM stock_levels WHERE tenant_id=$1 AND warehouse_id=$2 AND variant_id=$3 FOR UPDATE`, [ctx.tenantId, order.warehouse_id, l.variant_id]);
    const available = q4(num(level?.on_hand) - num(level?.reserved));
    if (!ctx.inv.allow_negative && available + 0.0001 < qty) {
      throw errors.state('Not enough stock to promise this', `«${v.name}»: المتاح ${available} والمطلوب ${qty} — عدّل الطلب أو استلم بضاعة الأول`);
    }
    await c.query(`INSERT INTO stock_reservations(tenant_id, warehouse_id, variant_id, product_id, qty, ref_type, ref_id, customer_label, created_by)
      VALUES ($1,$2,$3,$4,$5,'order',$6,$7,$8)`,
      [ctx.tenantId, order.warehouse_id, l.variant_id, l.product_id, qty, order.id, order.customer_label, ctx.userId]);
    await syncReserved(c, ctx.tenantId, order.warehouse_id, l.variant_id);
  }
}

/** Lets the hold go: 'fulfilled' when the goods left on this order, 'released' when the order died. */
async function freeStock(c: PoolClient, ctx: OrderCtx, order: any, how: 'released' | 'fulfilled'): Promise<void> {
  const held = await rows<any>(c, `SELECT id, variant_id FROM stock_reservations WHERE tenant_id=$1 AND ref_type='order' AND ref_id=$2 AND status='held' FOR UPDATE`, [ctx.tenantId, order.id]);
  if (!held.length) return;
  await c.query(`UPDATE stock_reservations SET status=$3, released_by=$4, released_at=now() WHERE tenant_id=$1 AND ref_type='order' AND ref_id=$2 AND status='held'`,
    [ctx.tenantId, order.id, how, ctx.userId]);
  for (const v of new Set(held.map((h) => h.variant_id))) await syncReserved(c, ctx.tenantId, order.warehouse_id, v as string);
}

/* ------------------------------------------------------------------ placing one */

export type OrderIn = {
  type: 'delivery' | 'pickup';
  branch_id: string;
  lines: { variant_id: string; qty: number; note?: string | null; modifiers?: string[] | null; pack_id?: string | null }[];
  customer_id?: string | null;
  customer_label?: string | null;
  phone?: string | null;
  address_id?: string | null;
  zone_id?: string | null;
  payment_method?: 'cash' | 'card' | 'wallet' | 'transfer' | 'credit' | 'mall';
  note?: string | null;
  channel?: 'online' | 'phone' | 'chat' | 'pos' | 'rep' | 'kiosk' | 'mall';
  reorder_of?: string | null;
  /** The field rep who wrote this order down at the customer's counter. */
  rep_id?: string | null;
  /** A special order taken days ahead: when it is due, and what exactly was asked for. */
  kind?: 'standard' | 'custom';
  due_at?: string | null;
  details?: { writing?: string | null; servings?: number | null; flavor?: string | null; colors?: string | null; notes?: string | null; photos?: string[] } | null;
};

/** What a special order asks for, trimmed to what the screens know how to show. */
function cleanDetails(d: OrderIn['details']) {
  const s = (v: any, n: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
  return {
    writing: s(d?.writing, 120), flavor: s(d?.flavor, 80), colors: s(d?.colors, 80), notes: s(d?.notes, 500),
    servings: d?.servings && Number(d.servings) > 0 ? Math.min(1000, Math.round(Number(d.servings))) : null,
    photos: Array.isArray(d?.photos) ? d!.photos!.filter((x) => /^[0-9a-f-]{36}$/i.test(String(x))).slice(0, 4) : [],
  };
}

/** The warehouse a branch sells from — the same rule the till follows, so both take from one shelf. */
async function branchWarehouse(c: PoolClient, tenantId: string, branchId: string): Promise<string> {
  const w = await row<any>(c, `
    SELECT id FROM warehouses WHERE tenant_id=$1 AND status='active' AND (branch_id=$2 OR branch_id IS NULL)
     ORDER BY coalesce(branch_id = $2, false) DESC, is_default DESC, created_at LIMIT 1`, [tenantId, branchId]);
  if (!w) throw errors.state('This branch has no warehouse', 'الفرع ده مالوش مخزن');
  return w.id as string;
}

export async function placeOrder(c: PoolClient, ctx: OrderCtx, input: OrderIn): Promise<any> {
  const cfg = orderSettings(ctx.settings);
  if (!cfg.accepting && ctx.who.type === 'customer') throw errors.state('Orders are closed right now', 'المحل مش بيستقبل طلبات دلوقتي');
  if (input.type === 'pickup' && !ctx.modules.has('pickup')) throw errors.moduleOff('pickup');
  if (input.type === 'delivery' && !ctx.modules.has('delivery')) throw errors.moduleOff('delivery');

  const branch = await row<any>(c, `SELECT id, name, status FROM branches WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, input.branch_id]);
  if (!branch || branch.status !== 'active') throw errors.notFound('Branch');
  const warehouseId = await branchWarehouse(c, ctx.tenantId, branch.id);

  let address: any = null;
  let zoneId = input.zone_id ?? null;
  if (input.type === 'delivery') {
    if (!input.address_id) throw errors.validation('Pick an address', 'اختار العنوان');
    const a = await row<any>(c, `SELECT * FROM customer_addresses WHERE tenant_id=$1 AND id=$2 AND deleted_at IS NULL`, [ctx.tenantId, input.address_id]);
    if (!a) throw errors.notFound('Address');
    if (input.customer_id && a.customer_id !== input.customer_id) throw errors.forbidden('That address belongs to someone else');
    zoneId = a.zone_id;
    // a snapshot: editing the address tomorrow must not re-route a driver who is already on the road
    address = { id: a.id, label: a.label, street: a.street, building: a.building, floor: a.floor, flat: a.flat, landmark: a.landmark, phone: a.phone, location: a.location, zone_id: a.zone_id };
  }

  const buyer = await buyerFor(c, ctx.tenantId, input.customer_id, ctx.modules);
  const priced = await priceOrder(c, { tenantId: ctx.tenantId, settings: ctx.settings, modules: ctx.modules, timezone: ctx.timezone, buyer, branchId: branch.id },
    { lines: input.lines, type: input.type, zone_id: zoneId });

  let label = input.customer_label ?? null;
  let phone = input.phone ?? null;
  if (input.customer_id) {
    const cust = await row<any>(c, `SELECT name, phone, status FROM customers WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, input.customer_id]);
    if (!cust) throw errors.notFound('Customer');
    if (cust.status !== 'active') throw errors.state('This account is blocked', 'الحساب ده موقوف');
    label = label || cust.name; phone = phone || cust.phone;
  }
  if (!label) throw errors.validation('Who is this order for?', 'اكتب اسم العميل');
  if (!phone) throw errors.validation('A phone number is needed', 'لازم رقم تليفون');

  const code = await nextOrderCode(c, ctx.tenantId);
  const minutes = promiseMinutes(ctx.settings, input.type, priced.zone);
  const custom = input.kind === 'custom';
  if (custom) {
    if (!input.due_at) throw errors.validation('When is it due?', 'حدّد ميعاد تسليم الطلبية');
    if (new Date(input.due_at).getTime() < Date.now() - 5 * 60_000) throw errors.validation('That time has passed', 'ميعاد التسليم فات');
  }
  const o = await row<any>(c, `
    INSERT INTO orders(tenant_id, code, branch_id, warehouse_id, customer_id, customer_label, phone, channel, type, payment_method,
                       zone_id, address, lines_count, qty_total, subtotal, discount_total, tax_total, delivery_fee, total, note,
                       promised_at, reorder_of, created_by, rep_id, kind, due_at, details)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,
            coalesce($25::timestamptz, now() + ($21 || ' minutes')::interval), $22, $23, $24, $26, $25::timestamptz, $27)
    RETURNING *`,
    [ctx.tenantId, code, branch.id, warehouseId, input.customer_id ?? null, label, phone, input.channel || 'online', input.type, input.payment_method || 'cash',
     zoneId, address ? JSON.stringify(address) : null, priced.cart.lines.length, priced.cart.qty_total, priced.cart.subtotal, priced.cart.discount_total,
     priced.cart.tax_total, priced.delivery_fee, priced.total, input.note ?? null, String(minutes), input.reorder_of ?? null, ctx.userId, input.rep_id ?? null,
     custom ? input.due_at : null, custom ? 'custom' : 'standard', JSON.stringify(custom ? cleanDetails(input.details) : {})]);

  let i = 0;
  for (const l of priced.cart.lines) {
    await c.query(`INSERT INTO order_lines(tenant_id, order_id, variant_id, product_id, name, unit_label, qty, unit_price, list_price, discount_amount, tax_rate, tax_amount, total, note, sort, modifiers, pack_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
      [ctx.tenantId, o!.id, l.variant_id, l.product_id, l.name, l.unit_label, l.qty, l.unit_price, l.list_price, l.discount_amount, l.tax_rate, l.tax_amount, l.total, l.note, i++, JSON.stringify(l.modifiers || []), l.pack?.id ?? null]);
  }
  if (priced.cart.promotions.length) {
    await recordPromotions(c, ctx.tenantId, priced.cart.promotions.map((x) => ({ promotion: { id: x.id }, amount: x.amount })), { customerId: input.customer_id ?? null, orderId: o!.id });
  }
  await event(c, ctx, o!.id, 'placed', input.note ?? null, { total: priced.total, type: input.type, channel: input.channel || 'online' });
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'order.placed', branchId: branch.id, target: { type: 'order', id: o!.id, label: code }, after: { total: priced.total, type: input.type, lines: priced.cart.lines.length } });
  await onOrderPlaced(c, ctx.tenantId, o);

  if (cfg.auto_confirm) return moveOrder(c, ctx, o!.id, 'confirmed', { note: 'تأكيد تلقائي' });
  return loadOrder(c, ctx.tenantId, o!.id);
}

/* ------------------------------------------------------------------ moving it along */

export async function moveOrder(c: PoolClient, ctx: OrderCtx, id: string, to: OrderStatus, opts: { note?: string | null; driverId?: string | null } = {}): Promise<any> {
  const o = await loadOrder(c, ctx.tenantId, id, true);
  const from = o.status as OrderStatus;
  if (from === to) return o;
  if (!canMove(from, to)) throw errors.state(`Cannot go from ${from} to ${to}`, `مينفعش تنقل الطلب من «${STATUS_AR[from]}» لـ«${STATUS_AR[to]}»`);
  if (to === 'completed' || to === 'cancelled') throw errors.state('Use the proper action', 'استخدم تسليم الطلب أو إلغاءه');

  if (to === 'confirmed') await holdStock(c, ctx, o);
  if (to === 'out_for_delivery') {
    if (o.type !== 'delivery') throw errors.state('Only a delivery goes out', 'ده طلب استلام من الفرع');
    if (!o.driver_id) throw errors.state('Assign a driver first', 'حدّد المندوب الأول');
  }

  const sets: string[] = ['status=$3'];
  const params: any[] = [ctx.tenantId, id, to];
  const stamp = (col: string) => sets.push(`${col}=now()`);
  if (to === 'confirmed') stamp('confirmed_at');
  if (to === 'out_for_delivery') stamp('out_at');
  if (to === 'ready') {
    stamp('ready_at');
    if (o.type === 'pickup' && !o.pickup_code) { params.push(pickupCode()); sets.push(`pickup_code=$${params.length}`); }
  }
  const next = await row<any>(c, `UPDATE orders SET ${sets.join(', ')} WHERE tenant_id=$1 AND id=$2 RETURNING *`, params);
  await event(c, ctx, id, to, opts.note ?? null);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: `order.${to}`, branchId: o.branch_id, target: { type: 'order', id, label: o.code }, before: { status: from }, after: { status: to } });
  await onOrderMoved(c, ctx.tenantId, next, to);
  return next;
}

export async function assignDriver(c: PoolClient, ctx: OrderCtx, id: string, driverId: string | null): Promise<any> {
  const o = await loadOrder(c, ctx.tenantId, id, true);
  if (o.type !== 'delivery') throw errors.state('Only a delivery needs a driver', 'ده طلب استلام من الفرع');
  if (o.status === 'completed' || o.status === 'cancelled') throw errors.state('This order is closed', 'الطلب ده اتقفل');
  let label = 'مفيش';
  if (driverId) {
    const d = await row<any>(c, `SELECT id, name, status FROM users WHERE tenant_id=$1 AND id=$2 AND deleted_at IS NULL`, [ctx.tenantId, driverId]);
    if (!d || d.status !== 'active') throw errors.notFound('Driver');
    label = d.name;
  }
  const next = await row<any>(c, // postgres cannot type a parameter it only ever sees inside IS NULL
    `UPDATE orders SET driver_id=$3::uuid, assigned_at=CASE WHEN $3::uuid IS NULL THEN NULL ELSE now() END WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, driverId]);
  await event(c, ctx, id, o.status, driverId ? `المندوب: ${label}` : 'اتشال المندوب', { driver_id: driverId });
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'order.assigned', branchId: o.branch_id, target: { type: 'order', id, label: o.code }, after: { driver: label } });
  return next;
}

/** «أنا وصلت» — the customer is outside. It changes no state; it puts a flag on the counter's screen. */
export async function markArrived(c: PoolClient, ctx: OrderCtx, id: string): Promise<any> {
  const o = await loadOrder(c, ctx.tenantId, id, true);
  if (o.type !== 'pickup') throw errors.state('Only a pickup can arrive', 'ده طلب توصيل');
  if (!['confirmed', 'preparing', 'ready'].includes(o.status)) throw errors.state('Not waiting for collection', 'الطلب مش في انتظار الاستلام');
  if (o.arrived_at) return o;
  const next = await row<any>(c, `UPDATE orders SET arrived_at=now() WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id]);
  await event(c, ctx, id, o.status, 'العميل وصل للفرع', { arrived: true });
  return next;
}

/* ------------------------------------------------------------------ the handover */

export type HandoverIn = {
  payments: PaymentIn[];
  /** The till this is being closed at, when it is a pickup at the counter. */
  register?: { id: string; branch_id: string; name: string } | null;
  shiftId?: string | null;
  pickup_code?: string | null;
  note?: string | null;
};

/**
 * The goods change hands. This is the only place an order turns into money: the hold is let go, the till's own
 * engine writes the invoice — stock, payments, the customer's account and the shift all in the one transaction
 * it already knows how to do — and cash a driver took is written into his custody until he hands it over.
 */
export async function completeOrder(c: PoolClient, ctx: OrderCtx, id: string, input: HandoverIn): Promise<any> {
  const o = await loadOrder(c, ctx.tenantId, id, true);
  if (o.status === 'completed') throw errors.state('Already handed over', 'الطلب ده اتسلّم خلاص');
  if (!canMove(o.status as OrderStatus, 'completed')) throw errors.state(`Cannot hand over from ${o.status}`, `الطلب لسه «${STATUS_AR[o.status as OrderStatus]}»`);
  // a mall's order is paid to the mall at the customer's door, never at the shop's counter
  if (o.channel === 'mall' && !(input.payments.length && input.payments.every((p) => p.method === 'mall'))) {
    throw errors.state('A mall order closes when the mall delivers it', 'طلب المول بيتقفل لوحده لما مندوب المول يسلّمه للعميل');
  }
  if (o.type === 'pickup' && o.pickup_code && input.pickup_code && input.pickup_code.trim() !== o.pickup_code) {
    throw errors.validation('Wrong pickup code', 'كود الاستلام غلط');
  }

  const lines = await rows<any>(c, `SELECT variant_id, qty, unit_price, discount_amount, note, modifiers, pack_id FROM order_lines WHERE tenant_id=$1 AND order_id=$2 ORDER BY sort`, [ctx.tenantId, id]);
  await freeStock(c, ctx, o, 'fulfilled');
  // money that arrived before the goods did: a confirmed transfer settles into the invoice as a transfer
  // payment, named after the payment request, so the drawer never sees it and the customer is not asked twice
  const prepaid = Number(o.prepaid_amount || 0);
  if (prepaid > 0 && !input.payments.some((p) => p.method === 'transfer' && p.reference?.startsWith('PAY-'))) {
    const intent = o.payment_intent_id ? await row<any>(c, `SELECT code FROM payment_intents WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, o.payment_intent_id]) : null;
    input = { ...input, payments: [{ method: 'transfer', amount: prepaid, reference: intent?.code || 'PAY-prepaid' }, ...input.payments] };
  }

  // a deposit left at the counter went into the drawer the day it was taken: the invoice spends it, the drawer
  // does not count it twice
  const deposit = Number(o.deposit_paid || 0);
  if (deposit > 0 && !input.payments.some((p) => p.method === 'deposit')) {
    input = { ...input, payments: [{ method: 'deposit', amount: deposit, reference: `عربون ${o.code}` }, ...input.payments] };
  }

  const posCtx: PosCtx = {
    // no person behind a system handover (a mall courier at the door): the sale is written by nobody rather than
    // by an empty string the database would refuse as a uuid
    tenantId: ctx.tenantId, actor: ctx.actor, userId: (ctx.userId || null) as any, userLabel: ctx.userLabel,
    register: input.register ?? null, branchId: o.branch_id, warehouseId: o.warehouse_id, shiftId: input.shiftId ?? null,
    settings: ctx.settings, timezone: ctx.timezone, pos: { max_discount_pct: 100, price_override: true, require_shift: false, park_hours: 24, receipt_footer: '', layout: 'auto' },
    inv: ctx.inv, modules: ctx.modules, authorized: null,
    // the offers were already worked out the night this order was placed; running them again would pay twice
    offers: false, lenientModifiers: true,
    /**
     * The prices on an order — and the offers that came off them — were agreed with the customer and written
     * down by this server when it was placed. Honouring them at the door is not a person typing over a price or
     * choosing a discount, so it needs neither permission; the driver handing over a bag with an offer on it
     * must not be refused, and a price the shop changed this morning must not change what was ordered last night.
     */
    can: (perm: string) => (perm === 'pos.price_override' || perm === 'pos.discount' ? true : ctx.can(perm)),
  };
  const sale = await completeSale(c, posCtx, {
    lines: lines.map((l) => ({ variant_id: l.variant_id, qty: num(l.qty), unit_price: num(l.unit_price), discount_amount: num(l.discount_amount), note: l.note, modifiers: (l.modifiers || []).map((m: any) => m.id), pack_id: l.pack_id ?? null })),
    customer_id: o.customer_id,
    note: [o.note, input.note].filter(Boolean).join(' · ') || null,
    payments: input.payments,
    order_id: o.id,
  });

  const cash = m2(input.payments.filter((p) => p.method === 'cash').reduce((n, p) => n + Number(p.amount || 0), 0));
  const next = await row<any>(c, `UPDATE orders SET status='completed', completed_at=now(), paid=true, sale_id=$3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, sale.id]);

  // cash a driver took at the door is his until he brings it back
  if (o.type === 'delivery' && o.driver_id && !input.register && cash > 0) {
    await addDriverCash(c, ctx, o.driver_id, { kind: 'collected', amount: m2(cash - num(sale.change_given)), orderId: o.id, note: o.code });
  }
  await event(c, ctx, id, 'completed', input.note ?? null, { sale: sale.code, total: num(sale.total) });
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'order.completed', branchId: o.branch_id, target: { type: 'order', id, label: o.code }, after: { sale: sale.code, total: num(sale.total) } });
  await onOrderMoved(c, ctx.tenantId, next, 'completed');
  return { order: next, sale };
}

export async function cancelOrder(c: PoolClient, ctx: OrderCtx, id: string, reason: string): Promise<any> {
  const o = await loadOrder(c, ctx.tenantId, id, true);
  if (o.status === 'completed') throw errors.state('It has already been handed over', 'الطلب اتسلّم خلاص — اعمل مرتجع من الفاتورة');
  if (o.status === 'cancelled') return o;
  await freeStock(c, ctx, o, 'released');
  await releasePromotions(c, ctx.tenantId, { orderId: id });
  const next = await row<any>(c, `UPDATE orders SET status='cancelled', cancelled_at=now(), cancelled_by=$3, cancel_reason=$4 WHERE tenant_id=$1 AND id=$2 RETURNING *`,
    [ctx.tenantId, id, ctx.userId, reason]);
  await event(c, ctx, id, 'cancelled', reason);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'order.cancelled', branchId: o.branch_id, target: { type: 'order', id, label: o.code }, before: { status: o.status }, after: { reason } });
  await onOrderMoved(c, ctx.tenantId, next, 'cancelled');
  return next;
}

/* ------------------------------------------------------------------ the driver's custody */

export async function driverBalance(c: PoolClient, tenantId: string, driverId: string): Promise<number> {
  const r = await row<any>(c, `SELECT coalesce(sum(amount), 0) AS n FROM driver_cash WHERE tenant_id=$1 AND driver_id=$2`, [tenantId, driverId]);
  return num(r?.n);
}

export async function addDriverCash(c: PoolClient, ctx: OrderCtx, driverId: string, m: { kind: 'collected' | 'handed_over' | 'adjustment'; amount: number; orderId?: string | null; shiftId?: string | null; note?: string | null }): Promise<any> {
  const amount = m2(m.kind === 'handed_over' ? -Math.abs(m.amount) : m.amount);
  if (amount === 0) throw errors.validation('Amount must not be zero', 'المبلغ لازم يكون أكبر من صفر');
  const balance = m2((await driverBalance(c, ctx.tenantId, driverId)) + amount);
  if (balance < -0.004) throw errors.state('More than the driver is holding', `المندوب ماعندوش المبلغ ده — معاه ${m2(balance - amount)}`);
  return row<any>(c, `INSERT INTO driver_cash(tenant_id, driver_id, kind, amount, balance_after, order_id, shift_id, note, actor_id, actor_label)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [ctx.tenantId, driverId, m.kind, amount, balance, m.orderId ?? null, m.shiftId ?? null, m.note ?? null, ctx.userId, ctx.userLabel]);
}

/** The driver brings the day's cash back: it leaves his custody and, if a drawer is open, it enters that drawer. */
export async function handOverCash(c: PoolClient, ctx: OrderCtx, driverId: string, amount: number, shiftId: string | null, note?: string | null): Promise<any> {
  const entry = await addDriverCash(c, ctx, driverId, { kind: 'handed_over', amount, shiftId, note });
  if (shiftId) {
    const sh = await row<any>(c, `SELECT id, status FROM shifts WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, shiftId]);
    if (!sh || sh.status !== 'open') throw errors.state('That drawer is closed', 'الوردية دي مقفولة');
    const d = await row<any>(c, `SELECT name FROM users WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, driverId]);
    await c.query(`INSERT INTO cash_movements(tenant_id, shift_id, kind, amount, reason, actor_id, actor_label) VALUES ($1,$2,'in',$3,$4,$5,$6)`,
      [ctx.tenantId, shiftId, m2(Math.abs(amount)), `توريد من المندوب ${d?.name || ''}`.trim(), ctx.userId, ctx.userLabel]);
  }
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'driver.cash_handover', target: { type: 'user', id: driverId }, after: { amount: m2(Math.abs(amount)), shift: shiftId } });
  return entry;
}

export { lineText };
