import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor, auditIn } from '../../platform/audit';
import { num } from '../inventory/service';
import { m2 } from './service';
import { nextCounter } from '../catalog/service';
import { onShiftClosed } from '../messaging/hooks';

/**
 * A shift is the life of one cash drawer: opened with a float, fed by cash sales, drained by refunds, cash-outs
 * and drops, then counted. The difference between what the drawer should hold and what the cashier counted is
 * the number the owner actually reads, so it is computed from the ledger of payments, never typed in.
 */

export type ShiftTotals = {
  opening_float: number;
  by_method: { method: string; sales: number; refunds: number; net: number }[];
  sales_total: number; sales_count: number;
  returns_total: number; returns_count: number;
  change_given: number;
  cash_in: number; cash_out: number;
  /** what the wallets and top-up desk put into the drawer (+) or paid out of it (−) on this shift */
  wallet_cash: number;
  expected_cash: number;
  credit_total: number;
};

export async function shiftTotals(c: PoolClient, tenantId: string, shiftId: string): Promise<ShiftTotals> {
  const sh = await row<any>(c, `SELECT opening_float FROM shifts WHERE tenant_id=$1 AND id=$2`, [tenantId, shiftId]);
  if (!sh) throw errors.notFound('Shift');
  const methods = await rows<any>(c, `
    SELECT p.method,
           coalesce(sum(p.amount) FILTER (WHERE s.kind='sale'), 0) AS sales,
           coalesce(sum(p.amount) FILTER (WHERE s.kind='return'), 0) AS refunds
      FROM sale_payments p JOIN sales s ON s.id=p.sale_id AND s.tenant_id=p.tenant_id
     WHERE p.tenant_id=$1 AND p.shift_id=$2 AND s.status='completed'
     GROUP BY p.method ORDER BY p.method`, [tenantId, shiftId]);
  const docs = await row<any>(c, `
    SELECT coalesce(sum(total) FILTER (WHERE kind='sale'), 0) AS sales_total,
           count(*) FILTER (WHERE kind='sale') AS sales_count,
           coalesce(sum(total) FILTER (WHERE kind='return'), 0) AS returns_total,
           count(*) FILTER (WHERE kind='return') AS returns_count,
           coalesce(sum(change_given) FILTER (WHERE kind='sale'), 0) AS change_given,
           coalesce(sum(credit_total) FILTER (WHERE kind='sale'), 0) AS credit_total
      FROM sales WHERE tenant_id=$1 AND shift_id=$2 AND status='completed'`, [tenantId, shiftId]);
  const mv = await row<any>(c, `
    SELECT coalesce(sum(amount) FILTER (WHERE kind='in'), 0) AS cash_in,
           coalesce(sum(amount) FILTER (WHERE kind IN ('out','expense','drop')), 0) AS cash_out
      FROM cash_movements WHERE tenant_id=$1 AND shift_id=$2`, [tenantId, shiftId]);

  // the wallets desk's money goes through the same drawer: sending for a customer brings cash in, paying a cash-out takes it
  const wl = await row<any>(c, `SELECT coalesce(sum(cash_effect), 0) AS net FROM wl_ops WHERE tenant_id=$1 AND shift_id=$2 AND status='done'`, [tenantId, shiftId]);
  const cash = methods.find((m) => m.method === 'cash');
  const cashSales = num(cash?.sales), cashRefunds = num(cash?.refunds);
  const expected = m2(num(sh.opening_float) + cashSales - num(docs!.change_given) - cashRefunds + num(mv!.cash_in) - num(mv!.cash_out) + num(wl?.net));
  return {
    opening_float: num(sh.opening_float),
    by_method: methods.map((m) => ({ method: m.method, sales: num(m.sales), refunds: num(m.refunds), net: m2(num(m.sales) - num(m.refunds)) })),
    sales_total: num(docs!.sales_total), sales_count: Number(docs!.sales_count),
    returns_total: num(docs!.returns_total), returns_count: Number(docs!.returns_count),
    change_given: num(docs!.change_given),
    cash_in: num(mv!.cash_in), cash_out: num(mv!.cash_out),
    wallet_cash: m2(num(wl?.net)),
    expected_cash: expected,
    credit_total: num(docs!.credit_total),
  };
}

export type ShiftCtx = { tenantId: string; actor: Actor; userId: string; userLabel: string };

export async function openShift(c: PoolClient, ctx: ShiftCtx, input: { register_id: string; opening_float: number; note?: string | null }): Promise<any> {
  const reg = await row<any>(c, `SELECT id, branch_id, name, status FROM registers WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, input.register_id]);
  if (!reg) throw errors.notFound('Register');
  if (reg.status !== 'active') throw errors.state('Register is inactive', `نقطة البيع «${reg.name}» موقوفة`);
  const openOnRegister = await row<any>(c, `SELECT s.code, u.name AS user_name FROM shifts s LEFT JOIN users u ON u.id=s.user_id AND u.tenant_id=s.tenant_id WHERE s.tenant_id=$1 AND s.register_id=$2 AND s.status='open'`, [ctx.tenantId, input.register_id]);
  if (openOnRegister) throw errors.conflict('This register already has an open shift', `فيه وردية مفتوحة على «${reg.name}» باسم ${openOnRegister.user_name || '—'} — اقفلها الأول`);
  const mine = await row<any>(c, `SELECT code FROM shifts WHERE tenant_id=$1 AND user_id=$2 AND status='open'`, [ctx.tenantId, ctx.userId]);
  if (mine) throw errors.conflict('You already have an open shift', 'عندك وردية مفتوحة على نقطة بيع تانية');

  const code = `SH-${String(await nextCounter(c, ctx.tenantId, 'shift')).padStart(6, '0')}`;
  const sh = await row<any>(c, `INSERT INTO shifts(tenant_id, code, register_id, branch_id, user_id, opening_float, note) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [ctx.tenantId, code, reg.id, reg.branch_id, ctx.userId, m2(Math.max(0, input.opening_float)), input.note ?? null]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'shift.opened', branchId: reg.branch_id, target: { type: 'shift', id: sh!.id, label: code }, after: { register: reg.name, float: num(sh!.opening_float) } });
  return sh;
}

export async function closeShift(c: PoolClient, ctx: ShiftCtx, id: string, input: { counted_cash: number; note?: string | null }): Promise<any> {
  const sh = await row<any>(c, `SELECT * FROM shifts WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, id]);
  if (!sh) throw errors.notFound('Shift');
  if (sh.status !== 'open') throw errors.state('Shift is already closed', 'الوردية مقفولة خلاص');
  const parked = await row<any>(c, `SELECT count(*)::int AS n FROM sales WHERE tenant_id=$1 AND shift_id=$2 AND status='parked'`, [ctx.tenantId, id]);
  if (parked!.n) throw errors.state('There are parked baskets on this shift', `فيه ${parked!.n} فاتورة معلّقة — كمّلها أو الغيها قبل ما تقفل`);

  const t = await shiftTotals(c, ctx.tenantId, id);
  const counted = m2(Math.max(0, input.counted_cash));
  const variance = m2(counted - t.expected_cash);
  const out = await row<any>(c, `UPDATE shifts SET status='closed', closed_at=now(), closed_by=$3, counted_cash=$4, expected_cash=$5, variance=$6, note=coalesce($7, note)
     WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, ctx.userId, counted, t.expected_cash, variance, input.note ?? null]);
  await auditIn(c, {
    tenantId: ctx.tenantId, actor: ctx.actor, action: 'shift.closed', branchId: sh.branch_id,
    target: { type: 'shift', id, label: sh.code },
    after: { expected: t.expected_cash, counted, variance, sales: t.sales_total, count: t.sales_count },
  });
  await onShiftClosed(c, ctx.tenantId, out, t, ctx.userLabel);
  return { ...out, totals: t };
}

export async function addMovement(c: PoolClient, ctx: ShiftCtx, input: { shift_id: string; kind: 'in' | 'out' | 'expense' | 'drop'; amount: number; reason: string }): Promise<any> {
  const sh = await row<any>(c, `SELECT id, status, branch_id, code FROM shifts WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, input.shift_id]);
  if (!sh) throw errors.notFound('Shift');
  if (sh.status !== 'open') throw errors.state('Shift is closed', 'الوردية مقفولة');
  const amount = m2(input.amount);
  if (amount <= 0) throw errors.validation('Amount must be positive', 'المبلغ لازم يكون أكبر من صفر');
  if (input.kind !== 'in') {
    const t = await shiftTotals(c, ctx.tenantId, input.shift_id);
    if (amount > t.expected_cash + 0.004) throw errors.state('More than the drawer holds', `الدرج فيه ${t.expected_cash} بس`);
  }
  const mv = await row<any>(c, `INSERT INTO cash_movements(tenant_id, shift_id, kind, amount, reason, actor_id, actor_label) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [ctx.tenantId, input.shift_id, input.kind, amount, input.reason, ctx.userId, ctx.userLabel]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'cash.movement', branchId: sh.branch_id, target: { type: 'shift', id: sh.id, label: sh.code }, after: { kind: input.kind, amount, reason: input.reason } });
  return mv;
}
