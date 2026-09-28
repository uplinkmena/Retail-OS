import { PoolClient } from 'pg';
import { attempt, row, rows } from '../../platform/db';
import { money, moneyOrBlank, notify, qty as qtyText, queueMessage, queueToOwners, storeInfo, whenText } from './service';
import { emitEvent } from '../webhooks/service';
import { enqueueReceipt } from '../einvoice/service';
import { syncMallPart } from '../mall/sync';
import { kitchenOn, ticketForOrder } from '../restaurant/kitchen';

/**
 * Where the rest of the system tells the messaging module that something happened.
 *
 * Each hook runs inside the transaction of the thing it reports, behind a savepoint: a sale is never lost
 * because a message could not be built, and a message is never sent for a sale that rolled back.
 */

const line = (l: { name: string; qty: number | string; total: number | string }) =>
  `• ${l.name}${Number(l.qty) === 1 ? '' : ` ×${qtyText(l.qty)}`} — ${money(l.total)}`;

export async function branchName(c: PoolClient, tenantId: string, branchId: string | null): Promise<string> {
  if (!branchId) return '';
  const b = await row<any>(c, `SELECT name FROM branches WHERE tenant_id=$1 AND id=$2`, [tenantId, branchId]);
  return b?.name || '';
}

/** Everything a receipt template can ask about one sale. Shared by the till and by a receipt sent by hand. */
export async function saleVars(c: PoolClient, tenantId: string, sale: any, timezone: string, cashier: string) {
  const lines = await rows<any>(c, `SELECT name, qty, total FROM sale_lines WHERE tenant_id=$1 AND sale_id=$2 ORDER BY sort`, [tenantId, sale.id]);
  const cust = sale.customer_id ? await row<any>(c, `SELECT name, balance FROM customers WHERE tenant_id=$1 AND id=$2`, [tenantId, sale.customer_id]) : null;
  // the offers by name: a customer reading a receipt should see «اشترِ ٢ خُد ١», not only a smaller number
  const offers = await rows<any>(c, `
    SELECT p.name, r.amount FROM promotion_redemptions r
      JOIN promotions p ON p.id=r.promotion_id AND p.tenant_id=r.tenant_id
     WHERE r.tenant_id=$1 AND r.sale_id=$2 ORDER BY r.id`, [tenantId, sale.id]);
  return {
    offers: offers.map((o) => `• ${o.name} — ${money(o.amount)}`).join('\n'),
    branch: await branchName(c, tenantId, sale.branch_id),
    customer: cust?.name || '',
    code: sale.code,
    date: whenText(sale.completed_at || new Date(), timezone),
    items: lines.map(line).join('\n'),
    subtotal: money(sale.subtotal),
    discount: moneyOrBlank(sale.discount_total),
    tax: moneyOrBlank(sale.tax_total),
    total: money(sale.total),
    paid: money(sale.paid_total),
    change: moneyOrBlank(sale.change_given),
    credit: moneyOrBlank(sale.credit_total),
    balance: money(cust?.balance),
    cashier,
  };
}

/** The customer's copy of the receipt, and the account line when part of it went on the book. */
export async function onSaleCompleted(c: PoolClient, tenantId: string, sale: any, cashier: string): Promise<void> {
  if (sale?.id) await attempt(c, (cc) => enqueueReceipt(cc, tenantId, sale.id));
  await attempt(c, (cc) => emitEvent(cc, tenantId, {
    topic: 'sale.completed', subject: { type: 'sale', id: sale?.id, label: sale?.code }, branchId: sale?.branch_id,
    payload: { id: sale?.id, code: sale?.code, branch_id: sale?.branch_id, register_id: sale?.register_id, customer_id: sale?.customer_id ?? null, total: Number(sale?.total ?? 0), completed_at: sale?.completed_at ?? null },
  }));
  if (!sale?.customer_id) return;
  await attempt(c, async (cc) => {
    const store = await storeInfo(cc, tenantId);
    if (!store || !store.whatsapp) return;
    const vars = await saleVars(cc, tenantId, sale, store.timezone, cashier);
    await queueMessage(cc, tenantId, {
      event: 'sale_receipt', customerId: sale.customer_id, vars,
      docType: 'sale', docId: sale.id, docCode: sale.code, branchId: sale.branch_id,
      dedupeKey: `sale_receipt:${sale.id}`,
    }, store);

    if (Number(sale.credit_total) > 0) {
      await queueMessage(cc, tenantId, {
        event: 'credit_charge', customerId: sale.customer_id,
        vars: { customer: vars.customer, code: sale.code, amount: money(sale.credit_total), balance: vars.balance, limit: '', date: vars.date },
        docType: 'sale', docId: sale.id, docCode: sale.code, branchId: sale.branch_id,
        dedupeKey: `credit_charge:${sale.id}`,
      }, store);
    }
  });
}

/** The customer's copy of a return. */
export async function onSaleReturned(c: PoolClient, tenantId: string, ret: any, originalCode: string): Promise<void> {
  if (ret?.id) await attempt(c, (cc) => enqueueReceipt(cc, tenantId, ret.id));
  await attempt(c, (cc) => emitEvent(cc, tenantId, {
    topic: 'sale.returned', subject: { type: 'sale', id: ret?.id, label: ret?.code }, branchId: ret?.branch_id,
    payload: { id: ret?.id, code: ret?.code, original_code: originalCode, branch_id: ret?.branch_id, total: Number(ret?.total ?? 0) },
  }));
  if (!ret?.customer_id) return;
  await attempt(c, async (cc) => {
    const store = await storeInfo(cc, tenantId);
    if (!store || !store.whatsapp) return;
    const lines = await rows<any>(cc, `SELECT name, qty, total FROM sale_lines WHERE tenant_id=$1 AND sale_id=$2 ORDER BY sort`, [tenantId, ret.id]);
    const cust = await row<any>(cc, `SELECT name FROM customers WHERE tenant_id=$1 AND id=$2`, [tenantId, ret.customer_id]);
    await queueMessage(cc, tenantId, {
      event: 'sale_return', customerId: ret.customer_id,
      vars: { customer: cust?.name || '', code: ret.code, original: originalCode, items: lines.map(line).join('\n'), total: money(ret.total), date: whenText(ret.completed_at || new Date(), store.timezone) },
      docType: 'sale', docId: ret.id, docCode: ret.code, branchId: ret.branch_id,
      dedupeKey: `sale_return:${ret.id}`,
    }, store);
  });
}

/** A receipt for money taken off the credit book. */
export async function onCreditPayment(c: PoolClient, tenantId: string, p: { customerId: string; customerName: string; amount: number; balance: number; method: string; entryId: string | number }): Promise<void> {
  await attempt(c, async (cc) => {
    const store = await storeInfo(cc, tenantId);
    if (!store || !store.whatsapp) return;
    const METHOD_AR: Record<string, string> = { cash: 'كاش', card: 'كارت', wallet: 'محفظة', transfer: 'تحويل' };
    await queueMessage(cc, tenantId, {
      event: 'credit_payment', customerId: p.customerId,
      vars: { customer: p.customerName, amount: money(p.amount), balance: money(p.balance), method: METHOD_AR[p.method] || p.method },
      docType: 'customer_ledger', docCode: String(p.entryId),
      dedupeKey: `credit_payment:${p.entryId}`,
    }, store);
  });
}

/** Hello, and a note that we have their number now. */
export async function onCustomerCreated(c: PoolClient, tenantId: string, customer: { id: string; name: string; phone: string | null }): Promise<void> {
  // no phone in the payload, and no name either when the name IS a phone — a shopper who signed in from the
  // PWA without typing one is named by their number, and a "name" with seven digits in it is a number
  const nameless = !customer.name || (customer.name.replace(/\D/g, '').length >= 7);
  await attempt(c, (cc) => emitEvent(cc, tenantId, {
    topic: 'customer.created', subject: { type: 'customer', id: customer.id, label: nameless ? null : customer.name },
    payload: { id: customer.id, name: nameless ? null : customer.name },
  }));
  if (!customer.phone) return;
  await attempt(c, async (cc) => {
    const store = await storeInfo(cc, tenantId);
    if (!store || !store.whatsapp) return;
    await queueMessage(cc, tenantId, {
      event: 'customer_welcome', customerId: customer.id, vars: { customer: customer.name },
      dedupeKey: `welcome:${customer.id}`,
    }, store);
  });
}

/**
 * A drawer that did not balance is the one thing an owner wants to hear about the same evening.
 * It always lands in the notification centre; WhatsApp too when the store asked for it.
 */
export async function onShiftClosed(c: PoolClient, tenantId: string, shift: any, totals: { expected_cash: number }, who: string): Promise<void> {
  const variance = Number(shift.variance || 0);
  if (Math.abs(variance) < 0.005) return;
  await attempt(c, async (cc) => {
    const store = await storeInfo(cc, tenantId);
    if (!store) return;
    const reg = await row<any>(cc, `SELECT name FROM registers WHERE tenant_id=$1 AND id=$2`, [tenantId, shift.register_id]);
    const sign = variance < 0 ? '−' : '+';
    const text = `${sign}${money(Math.abs(variance))}`;
    await notify(cc, tenantId, {
      kind: 'shift_variance', severity: Math.abs(variance) > 0 ? 'warn' : 'info',
      title: `فرق في وردية ${shift.code}: ${text}`,
      body: `${who} قفل «${reg?.name || ''}» — المتوقع ${money(totals.expected_cash)} والمعدود ${money(shift.counted_cash)}`,
      link: `/shifts?id=${shift.id}`, permission: 'cash.view_all', branchId: shift.branch_id,
      dedupeKey: `shift_variance:${shift.id}`, data: { variance, shift_id: shift.id },
    });
    if (!store.whatsapp || !store.messaging.alerts.shift_variance) return;
    await queueToOwners(cc, tenantId, {
      event: 'shift_closed',
      vars: { branch: await branchName(cc, tenantId, shift.branch_id), register: reg?.name || '', cashier: who, expected: money(totals.expected_cash), counted: money(shift.counted_cash), difference: text },
      docType: 'shift', docId: shift.id, docCode: shift.code, branchId: shift.branch_id,
      dedupeKey: `shift_closed:${shift.id}`,
    }, store);
  });
}

/* ------------------------------------------------------------------ orders (M6) */

const KIND_AR: Record<string, string> = { delivery: 'توصيل', pickup: 'استلام من الفرع' };

/** One address on one line, the way a driver reads it out loud. */
function addressText(a: any): string {
  if (!a) return '';
  return [a.street, a.building ? `عمارة ${a.building}` : null, a.floor ? `الدور ${a.floor}` : null, a.flat ? `شقة ${a.flat}` : null, a.landmark].filter(Boolean).join('، ');
}

async function orderVars(c: PoolClient, tenantId: string, order: any, timezone: string) {
  const lines = await rows<any>(c, `SELECT name, qty, total FROM order_lines WHERE tenant_id=$1 AND order_id=$2 ORDER BY sort`, [tenantId, order.id]);
  const branch = await branchName(c, tenantId, order.branch_id);
  const driver = order.driver_id ? await row<any>(c, `SELECT name FROM users WHERE tenant_id=$1 AND id=$2`, [tenantId, order.driver_id]) : null;
  return {
    customer: order.customer_label,
    code: order.code,
    branch,
    items: lines.map(line).join('\n'),
    total: money(order.total),
    delivery_fee: moneyOrBlank(order.delivery_fee),
    kind: KIND_AR[order.type] || order.type,
    eta: order.promised_at ? whenText(order.promised_at, timezone) : '',
    address: order.type === 'delivery' ? addressText(order.address) : '',
    pickup_code: order.pickup_code || '',
    driver: driver?.name || '',
    reason: order.cancel_reason || '',
  };
}

/** The customer hears that the shop has their order, with what is in it and what it costs. */
export async function onOrderPlaced(c: PoolClient, tenantId: string, order: any): Promise<void> {
  await attempt(c, (cc) => emitEvent(cc, tenantId, {
    topic: 'order.created', subject: { type: 'order', id: order?.id, label: order?.code }, branchId: order?.branch_id,
    payload: { id: order?.id, code: order?.code, type: order?.type, status: order?.status, branch_id: order?.branch_id, customer_id: order?.customer_id ?? null, total: Number(order?.total ?? 0) },
  }));
  // a mall's customer follows one tracking link — not a message from every shop in the basket, and never
  // "come and collect it" for a bag the mall's courier is collecting
  if (order?.channel === 'mall') return;
  await attempt(c, async (cc) => {
    const store = await storeInfo(cc, tenantId);
    if (!store || !store.whatsapp) return;
    await queueMessage(cc, tenantId, {
      event: 'order_placed', customerId: order.customer_id, phone: order.customer_id ? null : order.phone, label: order.customer_label,
      vars: await orderVars(cc, tenantId, order, store.timezone),
      docType: 'order', docId: order.id, docCode: order.code, branchId: order.branch_id,
      dedupeKey: `order_placed:${order.id}`,
    }, store);
  });
}

/**
 * Every step that is worth a message to the customer. Handover is deliberately silent here: the invoice the
 * handover writes sends the receipt, and nobody wants two messages for one moment.
 */
const EVENT_BY_STATUS: Record<string, string> = {
  confirmed: 'order_confirmed',
  ready: 'order_ready',
  out_for_delivery: 'order_out_for_delivery',
  cancelled: 'order_cancelled',
};

export async function onOrderMoved(c: PoolClient, tenantId: string, order: any, status: string): Promise<void> {
  // an order a mall placed tells the mall how its part is going; a failure here must never stop the shop
  if (order?.channel === 'mall') await attempt(c, (cc) => syncMallPart(cc, tenantId, order));
  // a restaurant cooks an order once the shop has accepted it
  // a special order due on Thursday goes to the kitchen when they start it, not the day it was taken
  const cookNow = order?.kind === 'custom' ? status === 'preparing' : status === 'confirmed';
  if (cookNow) await attempt(c, async (cc) => { if (await kitchenOn(cc, tenantId)) await ticketForOrder(cc, tenantId, order); });
  await attempt(c, (cc) => emitEvent(cc, tenantId, {
    topic: 'order.status_changed', subject: { type: 'order', id: order?.id, label: order?.code }, branchId: order?.branch_id,
    payload: { id: order?.id, code: order?.code, status, branch_id: order?.branch_id, customer_id: order?.customer_id ?? null },
  }));
  if (order?.channel === 'mall') return;
  const event = EVENT_BY_STATUS[status];
  if (!event) return;
  await attempt(c, async (cc) => {
    const store = await storeInfo(cc, tenantId);
    if (!store || !store.whatsapp) return;
    await queueMessage(cc, tenantId, {
      event, customerId: order.customer_id, phone: order.customer_id ? null : order.phone, label: order.customer_label,
      vars: await orderVars(cc, tenantId, order, store.timezone),
      docType: 'order', docId: order.id, docCode: order.code, branchId: order.branch_id,
      dedupeKey: `${event}:${order.id}`,
    }, store);
  });
}

/** The shop's word on a transfer, told to the customer who sent it. */
export async function onPaymentDecided(c: PoolClient, tenantId: string, p: { customerId: string | null; amount: number; currency: string; kind: string; refCode: string | null; reference: string | null; decision: 'confirmed' | 'rejected'; reason?: string | null; intentId: string }): Promise<void> {
  if (!p.customerId) return;
  await attempt(c, async (cc) => {
    const store = await storeInfo(cc, tenantId);
    if (!store || !store.whatsapp) return;
    const KIND_AR: Record<string, string> = { order: 'طلب', appointment_deposit: 'عربون حجز', installment: 'قسط' };
    const what = `${KIND_AR[p.kind] || p.kind} ${p.refCode || ''}`.trim();
    const cust = await row<any>(cc, `SELECT name FROM customers WHERE tenant_id=$1 AND id=$2`, [tenantId, p.customerId]);
    await queueMessage(cc, tenantId, {
      event: p.decision === 'confirmed' ? 'payment_confirmed' : 'payment_rejected', customerId: p.customerId,
      vars: { customer: cust?.name || '', amount: money(p.amount), currency: p.currency, what, reference: p.reference || '', reason: p.reason || '', date: whenText(new Date(), store.timezone) },
      docType: 'payment', docId: p.intentId, docCode: p.refCode, dedupeKey: `payment_${p.decision}:${p.intentId}:${p.reference || ''}`,
    }, store);
  });
}
