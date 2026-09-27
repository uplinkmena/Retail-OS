import { PoolClient } from 'pg';
import { row, rows, attempt } from '../../platform/db';
import { errors } from '../../platform/errors';
import { auditIn, type Actor } from '../../platform/audit';
import { nextCounter } from '../catalog/service';
import { notify } from '../messaging/service';
import { emitEvent } from '../webhooks/service';
import { onPaymentDecided } from '../messaging/hooks';
import { takeDeposit, type AppointmentCtx } from '../services/appointments';
import { payDue, type InstalmentCtx } from '../finance/installments';

/**
 * Money that arrives before the goods do.
 *
 * An intent is a promise the shop is waiting on, never money. Money is what the shop's own ledgers already
 * record — the invoice at handover, the deposit on the booking, the instalment line — and a confirmed
 * intent is settled INTO those, so a pound is counted in exactly one place.
 *
 * The first provider is `manual`: the customer transfers to an account the shop wrote down, types the
 * transaction reference, attaches the receipt, and a person at the shop confirms it against their own
 * bank. That person is the whole security model, on purpose: a shop with no gateway has nobody else who
 * can say the money arrived. A gateway is a second provider on the same row later, not a second concept.
 *
 * Nothing here moves stock or opens a drawer. A transfer is not cash; it never touches a shift.
 */

export type PayMethod = { key: string; label: string; account: string; instructions?: string | null; enabled: boolean };
export type PaymentSettings = { enabled: boolean; methods: PayMethod[]; expire_hours: number; allow_orders: boolean; allow_deposits: boolean; allow_installments: boolean };

export function paymentSettings(settings: any): PaymentSettings {
  const p = settings?.payments || {};
  const methods: PayMethod[] = Array.isArray(p.methods) ? p.methods.filter((m: any) => m && m.key && m.label && m.account).map((m: any) => ({
    key: String(m.key).slice(0, 30), label: String(m.label).slice(0, 60), account: String(m.account).slice(0, 120),
    instructions: m.instructions ? String(m.instructions).slice(0, 400) : null, enabled: m.enabled !== false,
  })) : [];
  return {
    enabled: !!p.enabled, methods,
    expire_hours: Math.max(1, Math.min(168, Number(p.expire_hours) || 24)),
    allow_orders: p.allow_orders !== false, allow_deposits: p.allow_deposits !== false, allow_installments: !!p.allow_installments,
  };
}

const m2 = (n: number) => Math.round(n * 100) / 100;

export type IntentKind = 'order' | 'appointment_deposit' | 'installment';
export type Who = { type: 'customer' | 'user' | 'system' | 'api'; id?: string | null; label: string };

async function event(c: PoolClient, tenantId: string, intentId: string, kind: string, who: Who, data: any = {}) {
  await c.query(`INSERT INTO payment_events (tenant_id, intent_id, kind, actor_type, actor_label, data) VALUES ($1,$2,$3,$4,$5,$6)`,
    [tenantId, intentId, kind, who.type, who.label, JSON.stringify(data)]);
}

export const intentView = (r: any) => ({
  id: r.id, code: r.code, kind: r.kind, ref_id: r.ref_id, ref_code: r.ref_code, customer_id: r.customer_id, customer_name: r.customer_name ?? null,
  branch_id: r.branch_id, amount: Number(r.amount), currency: r.currency, provider: r.provider, method_key: r.method_key,
  instructions: r.instructions || {}, status: r.status, reference: r.reference, has_proof: !!r.proof_media_id, note: r.note,
  submitted_at: r.submitted_at, decided_at: r.decided_at, decision_note: r.decision_note, expires_at: r.expires_at, created_at: r.created_at,
});

/** What is owed, and whether this kind of thing may be paid this way in this shop. */
async function subject(c: PoolClient, tenantId: string, ps: PaymentSettings, kind: IntentKind, refId: string, customerId: string | null) {
  if (kind === 'order') {
    if (!ps.allow_orders) throw errors.state('Online payment for orders is off', 'الدفع الإلكتروني للطلبات مقفول في المحل ده');
    const o = await row<any>(c, `SELECT id, code, status, total, paid, prepaid_amount, customer_id, branch_id FROM orders WHERE tenant_id=$1 AND id=$2`, [tenantId, refId]);
    if (!o) throw errors.notFound('Order');
    if (customerId && o.customer_id !== customerId) throw errors.notFound('Order');
    if (o.status === 'completed' || o.status === 'cancelled') throw errors.state(`Order is ${o.status}`, 'الطلب ده اتقفل خلاص');
    const due = m2(Number(o.total) - Number(o.prepaid_amount || 0));
    if (due <= 0) throw errors.state('Nothing left to pay', 'الطلب ده مدفوع خلاص');
    return { amount: due, code: o.code, customerId: o.customer_id, branchId: o.branch_id };
  }
  if (kind === 'appointment_deposit') {
    if (!ps.allow_deposits) throw errors.state('Online deposits are off', 'دفع العربون إلكترونيًا مقفول في المحل ده');
    const a = await row<any>(c, `SELECT id, code, status, total, deposit_required, deposit_paid, customer_id, branch_id FROM appointments WHERE tenant_id=$1 AND id=$2`, [tenantId, refId]);
    if (!a) throw errors.notFound('Appointment');
    if (customerId && a.customer_id !== customerId) throw errors.notFound('Appointment');
    if (!['booked', 'confirmed'].includes(a.status)) throw errors.state(`Appointment is ${a.status}`, 'الحجز ده مش مستني عربون');
    const due = m2(Math.max(Number(a.deposit_required || 0), 0) - Number(a.deposit_paid || 0));
    if (due <= 0) throw errors.state('No deposit is owed', 'مفيش عربون مطلوب على الحجز ده');
    return { amount: due, code: a.code, customerId: a.customer_id, branchId: a.branch_id };
  }
  if (!ps.allow_installments) throw errors.state('Online instalments are off', 'دفع الأقساط إلكترونيًا مقفول في المحل ده');
  const p = await row<any>(c, `SELECT id, code, status, customer_id, branch_id,
      (SELECT coalesce(sum(d.amount - d.paid_amount), 0) FROM installment_dues d WHERE d.plan_id = installment_plans.id AND d.tenant_id = installment_plans.tenant_id AND d.status IN ('due','partial') AND d.due_on <= current_date + 7) AS due_now
    FROM installment_plans WHERE tenant_id=$1 AND id=$2`, [tenantId, refId]);
  if (!p) throw errors.notFound('Plan');
  if (customerId && p.customer_id !== customerId) throw errors.notFound('Plan');
  if (p.status !== 'active') throw errors.state('Plan is not active', 'الخطة دي مش شغّالة');
  const due = m2(Number(p.due_now || 0));
  if (due <= 0) throw errors.state('Nothing is due', 'مفيش قسط مستحق دلوقتي');
  return { amount: due, code: p.code, customerId: p.customer_id, branchId: p.branch_id };
}

/**
 * Opens the promise. One open intent per thing at a time: a second attempt reuses the first, so a customer
 * who taps twice does not end up with two references to pay.
 */
export async function createIntent(c: PoolClient, o: { tenantId: string; settings: any; currency: string; kind: IntentKind; refId: string; methodKey: string; customerId: string | null; who: Who }): Promise<any> {
  const ps = paymentSettings(o.settings);
  if (!ps.enabled) throw errors.state('Online payment is off', 'الدفع الإلكتروني مقفول في المحل ده');
  const method = ps.methods.find((m) => m.key === o.methodKey && m.enabled);
  if (!method) throw errors.validation('Unknown payment method', 'طريقة الدفع دي مش موجودة');
  const open = await row<any>(c, `SELECT * FROM payment_intents WHERE tenant_id=$1 AND kind=$2 AND ref_id=$3 AND status IN ('pending','submitted') AND expires_at > now() FOR UPDATE`, [o.tenantId, o.kind, o.refId]);
  if (open) return open;
  const s = await subject(c, o.tenantId, ps, o.kind, o.refId, o.customerId);
  const code = `PAY-${String(await nextCounter(c, o.tenantId, 'payment')).padStart(6, '0')}`;
  const r = await row<any>(c, `INSERT INTO payment_intents (tenant_id, code, kind, ref_id, ref_code, customer_id, branch_id, amount, currency, provider, method_key, instructions, expires_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'manual',$10,$11, now() + make_interval(hours => $12)) RETURNING *`,
    [o.tenantId, code, o.kind, o.refId, s.code, s.customerId, s.branchId, s.amount, o.currency, method.key,
      JSON.stringify({ label: method.label, account: method.account, instructions: method.instructions || null }), ps.expire_hours]);
  await event(c, o.tenantId, r!.id, 'created', o.who, { amount: s.amount, method: method.key });
  return r;
}

/** The customer says "I paid": a reference, optionally a receipt. The shop still has to agree. */
export async function submitIntent(c: PoolClient, o: { tenantId: string; id: string; customerId: string | null; reference: string; proofMediaId?: string | null; note?: string | null; who: Who }): Promise<any> {
  const i = await row<any>(c, `SELECT * FROM payment_intents WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [o.tenantId, o.id]);
  if (!i || (o.customerId && i.customer_id !== o.customerId)) throw errors.notFound('Payment');
  if (i.status === 'confirmed') throw errors.state('Already confirmed', 'الدفعة دي اتأكدت خلاص');
  if (!['pending', 'submitted', 'rejected'].includes(i.status)) throw errors.state(`Payment is ${i.status}`, 'الدفعة دي اتقفلت');
  if (new Date(i.expires_at) < new Date()) throw errors.state('This payment request has expired', 'طلب الدفع ده انتهى — اطلب واحد جديد');
  const r = await row<any>(c, `UPDATE payment_intents SET status='submitted', reference=$3, proof_media_id=coalesce($4, proof_media_id), note=$5, submitted_at=now(), decided_at=NULL, decided_by=NULL, decision_note=NULL
    WHERE tenant_id=$1 AND id=$2 RETURNING *`, [o.tenantId, o.id, o.reference.trim(), o.proofMediaId ?? null, o.note?.trim() || null]);
  await event(c, o.tenantId, o.id, i.status === 'rejected' ? 'resubmitted' : 'submitted', o.who, { reference: o.reference.trim(), proof: !!(o.proofMediaId || i.proof_media_id) });
  // the people who can confirm are told; one line per intent, not one per tap
  await attempt(c, (cc) => notify(cc, o.tenantId, {
    kind: 'payment_submitted', severity: 'info', title: 'تحويل مستني تأكيد',
    body: `${r!.code} · ${Number(r!.amount)} ${r!.currency} · ${r!.ref_code || ''} — مرجع ${o.reference.trim()}`,
    link: '/payments', permission: 'payment.confirm', branchId: r!.branch_id, dedupeKey: `payment_submitted:${o.id}`,
  }));
  return r;
}

export type SettleCtx = { actor: Actor; userId: string; userLabel: string; appointment: AppointmentCtx; instalment: InstalmentCtx };

/**
 * A person says the money arrived. This is the only place an intent becomes money, and it becomes money
 * in the ledger that already owns that kind of thing: the order is marked prepaid and settles into a
 * transfer payment at handover; the booking's deposit is taken as a transfer, never into a drawer; the
 * instalment is paid through the same function the counter uses.
 */
export async function confirmIntent(c: PoolClient, tenantId: string, id: string, ctx: SettleCtx, note?: string | null): Promise<any> {
  const i = await row<any>(c, `SELECT * FROM payment_intents WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenantId, id]);
  if (!i) throw errors.notFound('Payment');
  if (i.status === 'confirmed') return i;
  if (i.status !== 'submitted' && i.status !== 'pending') throw errors.state(`Payment is ${i.status}`, 'الدفعة دي اتقفلت');
  const amount = Number(i.amount);

  if (i.kind === 'order') {
    const o = await row<any>(c, `SELECT status, total, prepaid_amount FROM orders WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenantId, i.ref_id]);
    if (!o || o.status === 'cancelled') throw errors.state('The order is no longer open', 'الطلب اتلغى — ارفض الدفعة ورجّع الفلوس للعميل');
    await c.query(`UPDATE orders SET prepaid_amount = prepaid_amount + $3, payment_intent_id = $4, paid = (prepaid_amount + $3 >= total) WHERE tenant_id=$1 AND id=$2`, [tenantId, i.ref_id, amount, id]);
    await c.query(`INSERT INTO order_events(tenant_id, order_id, status, actor_type, actor_id, actor_label, note, data) VALUES ($1,$2,'paid','user',$3,$4,$5,$6)`,
      [tenantId, i.ref_id, ctx.userId, ctx.userLabel, note ?? null, JSON.stringify({ amount, intent: i.code, reference: i.reference })]);
  } else if (i.kind === 'appointment_deposit') {
    await takeDeposit(c, ctx.appointment, i.ref_id, { amount, shift_id: null });
  } else {
    await payDue(c, ctx.instalment, { plan_id: i.ref_id, amount, method: 'transfer', note: `${i.code} · ${i.reference || ''}`.trim() });
  }

  const r = await row<any>(c, `UPDATE payment_intents SET status='confirmed', decided_at=now(), decided_by=$3, decision_note=$4 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [tenantId, id, ctx.userId, note ?? null]);
  await event(c, tenantId, id, 'confirmed', { type: 'user', id: ctx.userId, label: ctx.userLabel }, { note: note ?? null });
  await auditIn(c, { tenantId, actor: ctx.actor, action: 'payment.confirmed', branchId: i.branch_id, target: { type: 'payment', id, label: i.code }, after: { amount, kind: i.kind, ref: i.ref_code, reference: i.reference } });
  await onPaymentDecided(c, tenantId, { customerId: i.customer_id, amount, currency: i.currency, kind: i.kind, refCode: i.ref_code, reference: i.reference, decision: 'confirmed', intentId: id });
  await attempt(c, (cc) => emitEvent(cc, tenantId, {
    topic: 'payment.confirmed', subject: { type: 'payment', id, label: i.code }, branchId: i.branch_id,
    payload: { id, code: i.code, kind: i.kind, ref_id: i.ref_id, ref_code: i.ref_code, amount, currency: i.currency, method: i.method_key },
  }));
  return r;
}

export async function rejectIntent(c: PoolClient, tenantId: string, id: string, ctx: { actor: Actor; userId: string; userLabel: string }, reason: string): Promise<any> {
  const i = await row<any>(c, `SELECT * FROM payment_intents WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenantId, id]);
  if (!i) throw errors.notFound('Payment');
  if (i.status !== 'submitted' && i.status !== 'pending') throw errors.state(`Payment is ${i.status}`, 'الدفعة دي اتقفلت');
  const r = await row<any>(c, `UPDATE payment_intents SET status='rejected', decided_at=now(), decided_by=$3, decision_note=$4 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [tenantId, id, ctx.userId, reason]);
  await event(c, tenantId, id, 'rejected', { type: 'user', id: ctx.userId, label: ctx.userLabel }, { reason });
  await auditIn(c, { tenantId, actor: ctx.actor, action: 'payment.rejected', branchId: i.branch_id, target: { type: 'payment', id, label: i.code }, after: { reason } });
  await onPaymentDecided(c, tenantId, { customerId: i.customer_id, amount: Number(i.amount), currency: i.currency, kind: i.kind, refCode: i.ref_code, reference: i.reference, decision: 'rejected', reason, intentId: id });
  return r;
}

/** A promise nobody kept in time closes itself, so the list the shop looks at is the list that matters. */
export async function expireIntents(c: PoolClient, tenantId: string): Promise<number> {
  const rs = await rows<any>(c, `UPDATE payment_intents SET status='expired' WHERE tenant_id=$1 AND status='pending' AND expires_at < now() RETURNING id`, [tenantId]);
  for (const r of rs) await event(c, tenantId, r.id, 'expired', { type: 'system', label: 'clock' });
  return rs.length;
}

export async function listIntents(c: PoolClient, tenantId: string, f: { status?: string | null; kind?: string | null; customer_id?: string | null; limit: number; offset: number }) {
  const where: string[] = ['i.tenant_id = $1']; const args: any[] = [tenantId];
  if (f.status) { args.push(f.status); where.push(`i.status = $${args.length}`); }
  if (f.kind) { args.push(f.kind); where.push(`i.kind = $${args.length}`); }
  if (f.customer_id) { args.push(f.customer_id); where.push(`i.customer_id = $${args.length}`); }
  const w = where.join(' AND ');
  const total = Number((await row<any>(c, `SELECT count(*)::int AS n FROM payment_intents i WHERE ${w}`, args))!.n);
  args.push(f.limit, f.offset);
  const items = await rows<any>(c, `SELECT i.*, cu.name AS customer_name FROM payment_intents i LEFT JOIN customers cu ON cu.id = i.customer_id AND cu.tenant_id = i.tenant_id
    WHERE ${w} ORDER BY (i.status = 'submitted') DESC, i.created_at DESC LIMIT $${args.length - 1} OFFSET $${args.length}`, args);
  return { items: items.map(intentView), total };
}
