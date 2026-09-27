import { PoolClient } from 'pg';
import { attempt, row, rows } from '../../platform/db';
import { money, moneyOrBlank, notify, queueMessage, storeInfo, whenText } from '../messaging/service';
import { num } from '../inventory/service';
import { APPOINTMENT_STATUS_AR, REPAIR_STATUS_AR, ymd } from './service';
import { emitEvent } from '../webhooks/service';

/**
 * What the outside world hears about time that was promised.
 *
 * Each hook runs behind a savepoint inside the transaction of the thing it reports, so a booking is never
 * lost because a message could not be built, and no message is ever sent for a booking that rolled back.
 * Everything a customer receives here is something they are waiting on: their hour, their turn, their
 * device — never a shop talking to itself.
 */

const when = (at: any, tz: string) => whenText(at, tz);

/** The hour is yours: the code, the time, and who it is with. */
export async function onAppointmentBooked(c: PoolClient, tenantId: string, a: any): Promise<void> {
  await attempt(c, (cc) => emitEvent(cc, tenantId, {
    topic: 'appointment.booked', subject: { type: 'appointment', id: a?.id, label: a?.code }, branchId: a?.branch_id,
    payload: { id: a?.id, code: a?.code, status: a?.status, branch_id: a?.branch_id, starts_at: a?.starts_at ?? null, service_id: a?.service_id ?? null, staff_id: a?.staff_id ?? null },
  }));
  await attempt(c, async (cc) => {
    const store = await storeInfo(cc, tenantId);
    if (!store || !store.whatsapp || !a.phone) return;
    const vars = await appointmentVars(cc, tenantId, a, store.timezone);
    await queueMessage(cc, tenantId, {
      event: 'appointment_booked', phone: a.phone, customerId: a.customer_id, label: a.customer_label, vars,
      docType: 'appointment', docId: a.id, docCode: a.code, branchId: a.branch_id,
      dedupeKey: `appointment_booked:${a.id}`,
    }, store);
  });
}

/** Moved, cancelled or missed — the customer hears the ones that change their day. */
export async function onAppointmentMoved(c: PoolClient, tenantId: string, a: any, to: string): Promise<void> {
  await attempt(c, (cc) => emitEvent(cc, tenantId, {
    topic: 'appointment.status_changed', subject: { type: 'appointment', id: a?.id, label: a?.code }, branchId: a?.branch_id,
    payload: { id: a?.id, code: a?.code, status: to, branch_id: a?.branch_id, starts_at: a?.starts_at ?? null },
  }));
  const tell: Record<string, string> = { cancelled: 'appointment_cancelled', rescheduled: 'appointment_moved' };
  const event = tell[to];
  if (!event) return;
  await attempt(c, async (cc) => {
    const store = await storeInfo(cc, tenantId);
    if (!store || !store.whatsapp || !a.phone) return;
    const vars = await appointmentVars(cc, tenantId, a, store.timezone);
    await queueMessage(cc, tenantId, {
      event, phone: a.phone, customerId: a.customer_id, label: a.customer_label,
      vars: { ...vars, reason: a.cancel_reason || '' },
      docType: 'appointment', docId: a.id, docCode: a.code, branchId: a.branch_id,
      dedupeKey: `${event}:${a.id}:${a.updated_at || ''}`,
    }, store);
  });
}

async function appointmentVars(c: PoolClient, tenantId: string, a: any, tz: string) {
  const lines = await rows<any>(c, `SELECT name FROM appointment_lines WHERE tenant_id=$1 AND appointment_id=$2 ORDER BY sort`, [tenantId, a.id]);
  const staff = a.staff_id ? await row<any>(c, `SELECT name FROM users WHERE tenant_id=$1 AND id=$2`, [tenantId, a.staff_id]) : null;
  const branch = a.branch_id ? await row<any>(c, `SELECT name, address FROM branches WHERE tenant_id=$1 AND id=$2`, [tenantId, a.branch_id]) : null;
  return {
    customer: a.customer_label, code: a.code, date: when(a.starts_at, tz),
    services: lines.map((l) => `• ${l.name}`).join('\n'),
    staff: staff?.name || '', branch: branch?.name || '', address: branch?.address || '',
    total: money(a.total), deposit: moneyOrBlank(a.deposit_paid), minutes: String(a.duration_minutes),
  };
}

/** The reminder, sent once, the number of hours before the shop chose. */
export async function remindAppointment(c: PoolClient, tenantId: string, a: any): Promise<boolean> {
  const r = await attempt(c, async (cc) => {
    const store = await storeInfo(cc, tenantId);
    if (!store || !store.whatsapp || !a.phone) return false;
    const res = await queueMessage(cc, tenantId, {
      event: 'appointment_reminder', phone: a.phone, customerId: a.customer_id, label: a.customer_label,
      vars: await appointmentVars(cc, tenantId, a, store.timezone),
      docType: 'appointment', docId: a.id, docCode: a.code, branchId: a.branch_id,
      dedupeKey: `appointment_reminder:${a.id}`,
    }, store);
    return res.ok;
  });
  return !!r;
}

/* ---------------- the queue ---------------- */

export async function onQueueCalled(c: PoolClient, tenantId: string, t: any): Promise<void> {
  await attempt(c, async (cc) => {
    await notify(cc, tenantId, {
      kind: 'queue_called', severity: 'info', title: `دور رقم ${t.number} — ${t.customer_label}`,
      link: '/queue', permission: 'appointment.view', branchId: t.branch_id, dedupeKey: `queue_called:${t.id}`,
    });
  });
}

/** «دورك قرّب» — the only message the queue sends, and only once per ticket. */
export async function onQueueNearlyUp(c: PoolClient, tenantId: string, t: any): Promise<void> {
  await attempt(c, async (cc) => {
    const store = await storeInfo(cc, tenantId);
    if (!store || !store.whatsapp || !t.phone) return;
    const ahead = await row<any>(c, `SELECT count(*)::int AS n FROM queue_tickets WHERE tenant_id=$1 AND branch_id=$2 AND day=$3 AND status='waiting' AND number < $4`,
      [tenantId, t.branch_id, t.day, t.number]);
    await queueMessage(cc, tenantId, {
      event: 'queue_nearly_up', phone: t.phone, customerId: t.customer_id, label: t.customer_label,
      vars: { customer: t.customer_label, number: String(t.number), ahead: String(ahead?.n ?? 0) },
      docType: 'queue', docId: t.id, docCode: `#${t.number}`, branchId: t.branch_id,
      dedupeKey: `queue_nearly_up:${t.id}`,
    }, store);
  });
}

/* ---------------- the bench ---------------- */

/** The quote goes to the customer, because nobody may open a device on a price they never heard. */
export async function onRepairQuote(c: PoolClient, tenantId: string, r: any): Promise<void> {
  await attempt(c, async (cc) => {
    const store = await storeInfo(cc, tenantId);
    if (!store || !store.whatsapp || !r.phone) return;
    await queueMessage(cc, tenantId, {
      event: 'repair_quote', phone: r.phone, customerId: r.customer_id, label: r.customer_label,
      vars: {
        customer: r.customer_label, code: r.code, device: r.device, diagnosis: r.diagnosis || '',
        amount: money(r.quote_amount), note: r.quote_note || '', store_phone: store.phone || '',
      },
      docType: 'repair', docId: r.id, docCode: r.code, branchId: r.branch_id,
      dedupeKey: `repair_quote:${r.id}:${r.quote_amount}`,
    }, store);
  });
}

export async function onRepairMoved(c: PoolClient, tenantId: string, r: any, to: string): Promise<void> {
  if (to !== 'ready') {
    await attempt(c, async (cc) => {
      await notify(cc, tenantId, {
        kind: 'repair_moved', severity: to === 'declined' || to === 'irreparable' ? 'warn' : 'info',
        title: `${r.code} — ${REPAIR_STATUS_AR[to] || to}`, body: `${r.device} · ${r.customer_label}`,
        link: `/repairs/${r.id}`, permission: 'repair.view', branchId: r.branch_id,
        dedupeKey: `repair_moved:${r.id}:${to}`,
      });
    });
    return;
  }
  await attempt(c, async (cc) => {
    const store = await storeInfo(cc, tenantId);
    if (!store || !store.whatsapp || !r.phone) return;
    await queueMessage(cc, tenantId, {
      event: 'repair_ready', phone: r.phone, customerId: r.customer_id, label: r.customer_label,
      vars: {
        customer: r.customer_label, code: r.code, device: r.device,
        amount: moneyOrBlank(num(r.parts_total) + num(r.labour_amount)), store_phone: store.phone || '',
      },
      docType: 'repair', docId: r.id, docCode: r.code, branchId: r.branch_id,
      dedupeKey: `repair_ready:${r.id}`,
    }, store);
  });
}

/* ---------------- promises with a date on them ---------------- */

export async function tellWarrantyEnding(c: PoolClient, tenantId: string, w: any, days: number): Promise<boolean> {
  const r = await attempt(c, async (cc) => {
    const store = await storeInfo(cc, tenantId);
    if (!store || !store.whatsapp || !w.phone) return false;
    const res = await queueMessage(cc, tenantId, {
      event: 'warranty_ending', phone: w.phone, customerId: w.customer_id, label: w.customer_label,
      vars: { customer: w.customer_label || '', item: w.item_label, code: w.code, days: String(days), ends: ymd(w.ends_on) || '', store_phone: store.phone || '' },
      docType: 'warranty', docId: w.id, docCode: w.code,
      dedupeKey: `warranty_ending:${w.id}`,
    }, store);
    return res.ok;
  });
  return !!r;
}

export async function tellInstalmentDue(c: PoolClient, tenantId: string, plan: any, due: any, days: number): Promise<boolean> {
  const r = await attempt(c, async (cc) => {
    const store = await storeInfo(cc, tenantId);
    if (!store || !store.whatsapp) return false;
    const cust = await row<any>(cc, `SELECT name, phone FROM customers WHERE tenant_id=$1 AND id=$2`, [tenantId, plan.customer_id]);
    if (!cust?.phone) return false;
    const res = await queueMessage(cc, tenantId, {
      event: 'installment_due', phone: cust.phone, customerId: plan.customer_id, label: cust.name,
      vars: {
        customer: cust.name, code: plan.code, no: String(due.no), months: String(plan.months),
        amount: money(due.amount), due: ymd(due.due_on) || '', days: String(days),
        remaining: money(num(plan.total) - num(plan.paid_total || 0)), store_phone: store.phone || '',
      },
      docType: 'installment', docId: plan.id, docCode: plan.code,
      dedupeKey: `installment_due:${due.id}`,
    }, store);
    return res.ok;
  });
  return !!r;
}

/** The weekly basket: a message with a link that opens the customer's own app with it already filled in. */
export async function askRecurringBasket(c: PoolClient, tenantId: string, b: any, link: string, itemsText: string): Promise<boolean> {
  const r = await attempt(c, async (cc) => {
    const store = await storeInfo(cc, tenantId);
    if (!store || !store.whatsapp) return false;
    const cust = await row<any>(cc, `SELECT name, phone FROM customers WHERE tenant_id=$1 AND id=$2`, [tenantId, b.customer_id]);
    if (!cust?.phone) return false;
    const res = await queueMessage(cc, tenantId, {
      event: 'recurring_basket', phone: cust.phone, customerId: b.customer_id, label: cust.name,
      vars: { customer: cust.name, items: itemsText, link, name: b.name || '' },
      docType: 'recurring', docId: b.id, docCode: null,
      dedupeKey: `recurring_basket:${b.id}:${new Date().toISOString().slice(0, 10)}`,
    }, store);
    return res.ok;
  });
  return !!r;
}

export { APPOINTMENT_STATUS_AR };
