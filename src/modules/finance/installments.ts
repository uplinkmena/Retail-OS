import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor, auditIn } from '../../platform/audit';
import { nextCounter } from '../catalog/service';
import { num } from '../inventory/service';
import { m2 } from '../pos/service';
import { onCreditPayment } from '../messaging/hooks';

/**
 * Paying for something over months.
 *
 * The debt itself is not a new idea here — it is the credit book the till has written to since M4, so there
 * is exactly one answer to "هو عليه كام؟". What this adds is the *schedule*: which month, how much, and
 * whether it arrived. A payment therefore does two things in one transaction — it comes off the customer's
 * balance the same way any payment does, and it ticks off the month it was for.
 */

export type InstalmentCtx = { tenantId: string; actor: Actor; userId: string | null; userLabel: string };

export async function nextPlanCode(c: PoolClient, tenantId: string): Promise<string> {
  return `INS-${String(await nextCounter(c, tenantId, 'installment')).padStart(6, '0')}`;
}

export type PlanIn = {
  customer_id: string;
  sale_id?: string | null;
  total: number;               // what is being financed, after any down payment
  down_payment?: number;
  months: number;
  fee_pct?: number;            // an administration charge spread over the months
  first_due_on: string;
  guarantor?: { name?: string; phone?: string; id_number?: string; address?: string } | null;
  note?: string | null;
};

/**
 * Writes the schedule. The arithmetic is done once, here, and the last month carries the rounding — so the
 * instalments always add up to exactly what was agreed and never to a piastre more.
 */
export async function createPlan(c: PoolClient, ctx: InstalmentCtx, input: PlanIn): Promise<any> {
  const cust = await row<any>(c, `SELECT id, name, status, balance FROM customers WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, input.customer_id]);
  if (!cust) throw errors.notFound('Customer');
  if (cust.status !== 'active') throw errors.state('This account is blocked', `حساب «${cust.name}» موقوف`);
  const months = Math.round(input.months);
  if (months < 1 || months > 60) throw errors.validation('Between 1 and 60 months', 'عدد الأقساط من 1 لـ 60');
  const financed = m2(input.total);
  if (financed <= 0) throw errors.validation('Nothing to finance', 'المبلغ لازم يكون أكبر من صفر');
  const fee = Math.max(0, Math.min(100, Number(input.fee_pct) || 0));
  const withFee = m2(financed * (1 + fee / 100));
  const monthly = m2(withFee / months);
  const first = new Date(`${input.first_due_on}T00:00:00Z`);
  if (Number.isNaN(first.getTime())) throw errors.validation('That is not a date', 'التاريخ مش صالح');

  const code = await nextPlanCode(c, ctx.tenantId);
  const plan = await row<any>(c, `
    INSERT INTO installment_plans(tenant_id, code, customer_id, sale_id, total, down_payment, months, fee_pct, monthly, first_due_on, guarantor, note, created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
    [ctx.tenantId, code, input.customer_id, input.sale_id ?? null, withFee, m2(input.down_payment || 0), months, fee, monthly,
     input.first_due_on, input.guarantor ? JSON.stringify(input.guarantor) : null, input.note ?? null, ctx.userId]);

  let spread = 0;
  for (let i = 1; i <= months; i++) {
    const amount = i === months ? m2(withFee - spread) : monthly;
    spread = m2(spread + amount);
    await c.query(`INSERT INTO installment_dues(tenant_id, plan_id, no, due_on, amount) VALUES ($1,$2,$3, ($4::date + ($5 || ' months')::interval)::date, $6)`,
      [ctx.tenantId, plan!.id, i, input.first_due_on, i - 1, amount]);
  }
  /**
   * The schedule is only half of it: the money has to be owed somewhere, and there is exactly one place a
   * customer's debt lives. When the plan is written against a credit sale the balance already carries it, so
   * nothing is added; when a shop finances something the till never rang up, the shortfall is opened here as
   * one append-only line named after the plan — never as a second, parallel debt.
   */
  const owed = num(cust.balance);
  const short = m2(withFee - owed);
  let balance = owed;
  if (short > 0.004) {
    balance = m2(owed + short);
    await c.query(`UPDATE customers SET balance=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, cust.id, balance]);
    await c.query(`INSERT INTO customer_ledger(tenant_id, customer_id, kind, amount, balance_after, sale_id, note, actor_id, actor_label)
      VALUES ($1,$2,'opening',$3,$4,$5,$6,$7,$8)`,
      [ctx.tenantId, cust.id, short, balance, input.sale_id ?? null, `تقسيط ${code}`, ctx.userId, ctx.userLabel]);
  }
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'installment.created', target: { type: 'installment', id: plan!.id, label: code }, after: { customer: cust.name, total: withFee, months, monthly, opened: short > 0.004 ? short : 0, balance } });
  return plan;
}

/**
 * A month arrives. The money comes off the customer's balance exactly the way any payment does — one
 * append-only ledger row and, when it is cash, one line in the drawer — and then the month is ticked off.
 */
export async function payDue(
  c: PoolClient, ctx: InstalmentCtx,
  input: { plan_id: string; amount: number; method: 'cash' | 'card' | 'wallet' | 'transfer'; no?: number | null; note?: string | null; shift_id?: string | null },
): Promise<any> {
  const plan = await row<any>(c, `SELECT * FROM installment_plans WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, input.plan_id]);
  if (!plan) throw errors.notFound('Plan');
  if (plan.status !== 'active') throw errors.state(`Plan is ${plan.status}`, 'الخطة دي اتقفلت');
  let amount = m2(input.amount);
  if (amount <= 0) throw errors.validation('Amount must be positive', 'المبلغ لازم يكون أكبر من صفر');

  const cust = await row<any>(c, `SELECT id, name, balance FROM customers WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, plan.customer_id]);
  if (!cust) throw errors.notFound('Customer');
  if (amount > num(cust.balance) + 0.004) throw errors.validation('More than what is owed', `المستحق على «${cust.name}» ${num(cust.balance)} بس`);
  const after = m2(num(cust.balance) - amount);
  await c.query(`UPDATE customers SET balance=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, cust.id, after]);
  const entry = await row<any>(c, `INSERT INTO customer_ledger(tenant_id, customer_id, kind, amount, balance_after, method, note, actor_id, actor_label)
    VALUES ($1,$2,'payment',$3,$4,$5,$6,$7,$8) RETURNING *`,
    [ctx.tenantId, cust.id, -amount, after, input.method, input.note || `قسط ${plan.code}`, ctx.userId, ctx.userLabel]);
  if (input.method === 'cash' && input.shift_id) {
    const sh = await row<any>(c, `SELECT id, status FROM shifts WHERE tenant_id=$1 AND id=$2 AND user_id=$3`, [ctx.tenantId, input.shift_id, ctx.userId]);
    if (sh?.status === 'open') {
      await c.query(`INSERT INTO cash_movements(tenant_id, shift_id, kind, amount, reason, actor_id, actor_label) VALUES ($1,$2,'in',$3,$4,$5,$6)`,
        [ctx.tenantId, input.shift_id, amount, `قسط ${plan.code} — ${cust.name}`, ctx.userId, ctx.userLabel]);
    }
  }

  // the oldest month still owing is the one that gets paid, unless somebody names another
  const dues = await rows<any>(c, `SELECT * FROM installment_dues WHERE tenant_id=$1 AND plan_id=$2 AND status IN ('due','partial')
     ${input.no ? 'AND no=$3' : ''} ORDER BY no`, input.no ? [ctx.tenantId, plan.id, input.no] : [ctx.tenantId, plan.id]);
  const touched: any[] = [];
  for (const d of dues) {
    if (amount <= 0.004) break;
    const owed = m2(num(d.amount) - num(d.paid_amount));
    const put = Math.min(owed, amount);
    amount = m2(amount - put);
    const paid = m2(num(d.paid_amount) + put);
    const status = paid + 0.004 >= num(d.amount) ? 'paid' : 'partial';
    touched.push((await row<any>(c, `UPDATE installment_dues SET paid_amount=$3, status=$4, paid_at = CASE WHEN $4='paid' THEN now() ELSE paid_at END
       WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, d.id, paid, status]))!);
  }
  const left = await row<any>(c, `SELECT count(*)::int AS n FROM installment_dues WHERE tenant_id=$1 AND plan_id=$2 AND status IN ('due','partial')`, [ctx.tenantId, plan.id]);
  if (!left!.n) await c.query(`UPDATE installment_plans SET status='settled' WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, plan.id]);

  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'installment.paid', target: { type: 'installment', id: plan.id, label: plan.code }, after: { amount: m2(input.amount), method: input.method, dues: touched.map((d) => d.no) } });
  await onCreditPayment(c, ctx.tenantId, { customerId: cust.id, customerName: cust.name, amount: m2(input.amount), balance: after, method: input.method, entryId: entry!.id });
  return { plan_id: plan.id, paid: touched, balance: after, settled: !left!.n };
}

export async function planView(c: PoolClient, tenantId: string, id: string): Promise<any> {
  const p = await row<any>(c, `
    SELECT p.*, cu.name AS customer_name, cu.phone AS customer_phone, cu.balance, s.code AS sale_code, u.name AS created_by_name
      FROM installment_plans p
      JOIN customers cu ON cu.id=p.customer_id AND cu.tenant_id=p.tenant_id
      LEFT JOIN sales s ON s.id=p.sale_id AND s.tenant_id=p.tenant_id
      LEFT JOIN users u ON u.id=p.created_by AND u.tenant_id=p.tenant_id
     WHERE p.tenant_id=$1 AND p.id=$2`, [tenantId, id]);
  if (!p) throw errors.notFound('Plan');
  const dues = await rows<any>(c, `SELECT * FROM installment_dues WHERE tenant_id=$1 AND plan_id=$2 ORDER BY no`, [tenantId, id]);
  const paid = m2(dues.reduce((n, d) => n + num(d.paid_amount), 0));
  return { plan: { ...p, paid_total: paid, remaining: m2(num(p.total) - paid) }, dues };
}
