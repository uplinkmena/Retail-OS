import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { auditIn } from '../../platform/audit';
import { num } from '../inventory/service';
import { m2 } from '../pos/service';
import { type HrCtx, hrSettings, loadEmployee, minOf, sheet, totals } from './core';

/**
 * Month closing («تقفيل الشهر»). A draft is worked out for everyone who worked that month from their attendance, the month's
 * bonuses and penalties, and the advances due; it can be worked out again as often as needed. Approving it is the closing:
 * advance instalments are taken and the month's bonuses and penalties are tied to it. A payslip is then paid (from the drawer
 * or outside) and sent to the person's WhatsApp with every line. A closing is undone only while nothing in it was paid.
 */

const cleanText = (s?: string | null) => { const v = String(s ?? '').trim(); return v ? v : null; };
export const monthStart = (m: string) => { if (!/^\d{4}-\d{2}$/.test(m)) throw errors.validation('Month', 'الشهر غلط'); return `${m}-01`; };
const monthEnd = (m: string) => { const [y, mo] = m.split('-').map(Number); return `${m}-${String(new Date(Date.UTC(y, mo, 0)).getUTCDate()).padStart(2, '0')}`; };
const ymd = (v: any) => (v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : String(v).slice(0, 10));
const r2 = (n: number) => Math.round(n * 100) / 100;

async function runOf(c: PoolClient, tenantId: string, month: string) {
  return row<any>(c, `SELECT * FROM hr_payruns WHERE tenant_id=$1 AND month=$2`, [tenantId, monthStart(month)]);
}

/* ---------------------------------------------------------------- bonuses and penalties */
export async function addAdjustment(c: PoolClient, ctx: HrCtx, b: { employee_id: string; month: string; kind: 'bonus' | 'penalty'; amount: number; reason: string }): Promise<any> {
  const e = await loadEmployee(c, ctx.tenantId, b.employee_id);
  if (!cleanText(b.reason)) throw errors.validation('Why', 'اكتب السبب');
  const amount = m2(b.amount); if (!(amount > 0)) throw errors.validation('Amount', 'اكتب المبلغ');
  const run = await runOf(c, ctx.tenantId, b.month);
  if (run?.status === 'approved') throw errors.state('Closed', 'الشهر ده اتقفل. ضيفها على الشهر الجاي.');
  const r = await row<any>(c, `INSERT INTO hr_adjustments(tenant_id, employee_id, month, kind, amount, reason, by_label) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [ctx.tenantId, e.id, monthStart(b.month), b.kind, amount, cleanText(b.reason), ctx.userLabel]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: `hr.${b.kind}`, target: { type: 'hr_employee', id: e.id, label: `${e.code} ${e.name}` }, after: { month: b.month, amount, reason: b.reason } });
  return r;
}
export async function dropAdjustment(c: PoolClient, ctx: HrCtx, id: string): Promise<void> {
  const a = await row<any>(c, `SELECT * FROM hr_adjustments WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, id]);
  if (!a) throw errors.notFound('Adjustment');
  if (a.payslip_id) throw errors.state('Closed', 'الشهر ده اتقفل بيها');
  await c.query(`DELETE FROM hr_adjustments WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'hr.adjustment_removed', target: { type: 'hr_adjustment', id }, before: { kind: a.kind, amount: num(a.amount), reason: a.reason } });
}

/* ---------------------------------------------------------------- one person's month */
/**
 * A monthly salary is the month's pay (in proportion when they started or left during it); a day costs salary / month_days, a
 * minute a day / the shift's minutes. Absence without leave and unpaid leave cost days, lateness costs minutes (× late_rate),
 * overtime pays minutes (× overtime_rate) when the shop pays it. A daily wage pays the days present and on paid leave.
 * Advances due come off what is left, never past zero.
 */
export async function computeSlip(c: PoolClient, tenantId: string, s: any, e: any, month: string, days: any[]) {
  const t = totals(days);
  const start = minOf(String(e.shift_start)); let end = minOf(String(e.shift_end)); if (end <= start) end += 1440;
  const shiftMin = Math.max(60, end - start);
  const salary = num(e.salary);
  const dayRate = e.pay_type === 'daily' ? salary : salary / Number(s.month_days || 30);
  const minuteRate = dayRate / shiftMin;
  const paidLeave = days.filter((d) => d.leave && d.leave.kind !== 'unpaid' && !d.off && !d.holiday).length;
  const unpaidLeave = days.filter((d) => d.leave && d.leave.kind === 'unpaid' && !d.off && !d.holiday).length;
  const first = monthStart(month), last = monthEnd(month);
  const inMonth = Number(last.slice(8, 10));
  const from = e.hired_on && ymd(e.hired_on) > first ? ymd(e.hired_on) : first;
  const to = e.left_on && ymd(e.left_on) < last ? ymd(e.left_on) : last;
  const employed = Math.max(0, (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000 + 1);
  const base = e.pay_type === 'daily' ? r2(dayRate * (t.present + paidLeave)) : r2(salary * Math.min(1, employed / inMonth));
  const monthly = e.pay_type !== 'daily';
  const absenceDeduct = monthly ? r2(t.absent * dayRate * num(s.absence_rate)) : 0;
  const unpaidDeduct = monthly ? r2(unpaidLeave * dayRate) : 0;
  const lateDeduct = r2(t.late_min * minuteRate * num(s.late_rate));
  const overtimePay = s.overtime_pay ? r2(t.overtime_min * minuteRate * num(s.overtime_rate)) : 0;
  const adj = await rows<any>(c, `SELECT id, kind, amount, reason FROM hr_adjustments WHERE tenant_id=$1 AND employee_id=$2 AND month=$3 ORDER BY created_at`, [tenantId, e.id, first]);
  const bonuses = r2(adj.filter((a) => a.kind === 'bonus').reduce((x, a) => x + num(a.amount), 0));
  const penalties = r2(adj.filter((a) => a.kind === 'penalty').reduce((x, a) => x + num(a.amount), 0));
  let left = Math.max(0, r2(base + overtimePay + bonuses - absenceDeduct - unpaidDeduct - lateDeduct - penalties));
  const advances = await rows<any>(c, `SELECT id, code, per_month, remaining FROM hr_advances WHERE tenant_id=$1 AND employee_id=$2 AND status='open' AND start_month <= $3 ORDER BY created_at`, [tenantId, e.id, first]);
  const lines: any[] = adj.map((a) => ({ type: a.kind, id: a.id, reason: a.reason, amount: num(a.amount) }));
  let advanceDeduct = 0;
  for (const a of advances) {
    const take = r2(Math.min(num(a.per_month), num(a.remaining), left));
    if (take <= 0) continue;
    left = r2(left - take); advanceDeduct = r2(advanceDeduct + take);
    lines.push({ type: 'advance', id: a.id, code: a.code, amount: take, left_after: r2(num(a.remaining) - take) });
  }
  return {
    employee_id: e.id, pay_type: e.pay_type, salary, day_rate: r2(dayRate * 10000) / 10000, minute_rate: Math.round(minuteRate * 1e6) / 1e6,
    work_days: t.work_days, present_days: t.present, absent_days: t.absent, paid_leave_days: paidLeave, unpaid_leave_days: unpaidLeave,
    late_days: t.late_days, late_min: t.late_min, worked_min: t.worked_min, overtime_min: t.overtime_min,
    base, overtime_pay: overtimePay, bonuses, late_deduct: lateDeduct, absence_deduct: absenceDeduct, unpaid_deduct: unpaidDeduct, penalties, advance_deduct: advanceDeduct,
    net: left, lines,
  };
}

/* ---------------------------------------------------------------- the month */
/** Works out (again) the draft of a month for everyone who was on staff in it. */
export async function draftRun(c: PoolClient, ctx: HrCtx, month: string): Promise<any> {
  const first = monthStart(month), last = monthEnd(month);
  const today = (await row<any>(c, `SELECT to_char((now() AT TIME ZONE $1)::date, 'YYYY-MM-DD') AS d`, [ctx.timezone]))!.d;
  if (first > today) throw errors.validation('Future', 'الشهر ده لسه مجاش');
  await c.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`hr_pay:${ctx.tenantId}:${first}`]);
  let run = await runOf(c, ctx.tenantId, month);
  if (run?.status === 'approved') throw errors.state('Closed', 'الشهر ده اتقفل');
  if (!run) run = await row<any>(c, `INSERT INTO hr_payruns(tenant_id, code, month, created_by, by_label) VALUES ($1,$2,$3,$4,$5) RETURNING *`, [ctx.tenantId, `PAY-${month}`, first, ctx.userId, ctx.userLabel]);
  await c.query(`DELETE FROM hr_payslips WHERE tenant_id=$1 AND payrun_id=$2`, [ctx.tenantId, run!.id]);
  const s = await hrSettings(c, ctx.tenantId);
  const people = await rows<any>(c, `SELECT id FROM hr_employees WHERE tenant_id=$1 AND (hired_on IS NULL OR hired_on <= $3) AND (left_on IS NULL OR left_on >= $2) AND (status='active' OR left_on IS NOT NULL)`, [ctx.tenantId, first, last]);
  const sh = await sheet(c, ctx.tenantId, ctx.timezone, { from: first, to: last, employee_ids: people.map((p) => p.id), status: 'all' });
  let total = 0;
  for (const p of sh.people) {
    const x = await computeSlip(c, ctx.tenantId, s, p.employee, month, p.days);
    total = r2(total + x.net);
    await c.query(`INSERT INTO hr_payslips(tenant_id, payrun_id, employee_id, pay_type, salary, day_rate, minute_rate, work_days, present_days, absent_days, paid_leave_days, unpaid_leave_days,
        late_days, late_min, worked_min, overtime_min, base, overtime_pay, bonuses, late_deduct, absence_deduct, unpaid_deduct, penalties, advance_deduct, net, lines)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26)`,
    [ctx.tenantId, run!.id, x.employee_id, x.pay_type, x.salary, x.day_rate, x.minute_rate, x.work_days, x.present_days, x.absent_days, x.paid_leave_days, x.unpaid_leave_days,
      x.late_days, x.late_min, x.worked_min, x.overtime_min, x.base, x.overtime_pay, x.bonuses, x.late_deduct, x.absence_deduct, x.unpaid_deduct, x.penalties, x.advance_deduct, x.net, JSON.stringify(x.lines)]);
  }
  return row<any>(c, `UPDATE hr_payruns SET total_net=$3, people=$4, created_at=now(), by_label=$5 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, run!.id, total, sh.people.length, ctx.userLabel]);
}
/** The closing: advances are paid back by the instalments on the payslips, and the month's bonuses and penalties are tied to it. */
export async function approveRun(c: PoolClient, ctx: HrCtx, id: string): Promise<any> {
  const run = await row<any>(c, `SELECT * FROM hr_payruns WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, id]);
  if (!run) throw errors.notFound('Payroll');
  if (run.status === 'approved') throw errors.state('Closed', 'الشهر ده اتقفل قبل كده');
  const month = ymd(run.month).slice(0, 7);
  // what changed since the draft (a punch, a bonus, an advance) is taken in: the closing is worked out once more
  await draftRun(c, ctx, month);
  const slips = await rows<any>(c, `SELECT id, employee_id, lines FROM hr_payslips WHERE tenant_id=$1 AND payrun_id=$2`, [ctx.tenantId, id]);
  for (const sl of slips) {
    for (const l of sl.lines || []) {
      if (l.type === 'advance') {
        const a = await row<any>(c, `UPDATE hr_advances SET remaining = remaining - $3::numeric, status = CASE WHEN remaining - $3::numeric <= 0 THEN 'done' ELSE status END
            WHERE tenant_id=$1 AND id=$2 AND status='open' AND remaining >= $3::numeric RETURNING id`, [ctx.tenantId, l.id, l.amount]);
        if (!a) throw errors.state('Advance changed', 'سلفة اتغيرت وانت بتقفل. اعمل التقفيل تاني.');
        await c.query(`INSERT INTO hr_advance_moves(tenant_id, advance_id, kind, amount, payslip_id, note, by_label) VALUES ($1,$2,'deducted',$3,$4,$5,$6)`, [ctx.tenantId, l.id, l.amount, sl.id, `مرتب ${month}`, ctx.userLabel]);
      } else await c.query(`UPDATE hr_adjustments SET payslip_id=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, l.id, sl.id]);
    }
  }
  const r = await row<any>(c, `UPDATE hr_payruns SET status='approved', approved_by=$3, approved_at=now() WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, ctx.userLabel]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'hr.month_closed', target: { type: 'hr_payrun', id, label: run.code }, after: { total_net: num(r!.total_net), people: r!.people } });
  return r;
}
/** Opens a closed month again (a mistake found), only while no payslip in it was paid: the advances get their instalments back. */
export async function reopenRun(c: PoolClient, ctx: HrCtx, id: string): Promise<any> {
  const run = await row<any>(c, `SELECT * FROM hr_payruns WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, id]);
  if (!run) throw errors.notFound('Payroll');
  if (run.status !== 'approved') throw errors.state('Not closed', 'الشهر ده مش مقفول');
  if (await row(c, `SELECT 1 FROM hr_payslips WHERE tenant_id=$1 AND payrun_id=$2 AND paid_at IS NOT NULL`, [ctx.tenantId, id])) throw errors.state('Paid', 'فيه مرتبات اتصرفت من الشهر ده. مينفعش يتفتح.');
  const moves = await rows<any>(c, `SELECT m.id, m.advance_id, m.amount FROM hr_advance_moves m JOIN hr_payslips p ON p.id=m.payslip_id AND p.tenant_id=m.tenant_id WHERE m.tenant_id=$1 AND p.payrun_id=$2 AND m.kind='deducted'`, [ctx.tenantId, id]);
  for (const m of moves) {
    await c.query(`UPDATE hr_advances SET remaining = remaining + $3::numeric, status='open' WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, m.advance_id, m.amount]);
    await c.query(`DELETE FROM hr_advance_moves WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, m.id]);
  }
  await c.query(`UPDATE hr_adjustments a SET payslip_id=NULL FROM hr_payslips p WHERE a.tenant_id=$1 AND p.tenant_id=$1 AND a.payslip_id=p.id AND p.payrun_id=$2`, [ctx.tenantId, id]);
  const r = await row<any>(c, `UPDATE hr_payruns SET status='draft', approved_by=NULL, approved_at=NULL WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'hr.month_reopened', target: { type: 'hr_payrun', id, label: run.code } });
  return r;
}
/** A payslip paid: from the cashier's own open shift (cash out of the drawer) or from outside. */
export async function paySlip(c: PoolClient, ctx: HrCtx, id: string, b: { from: 'drawer' | 'outside'; shift_id?: string | null }): Promise<any> {
  const sl = await row<any>(c, `SELECT p.*, r.status AS run_status, r.month, e.name FROM hr_payslips p JOIN hr_payruns r ON r.id=p.payrun_id AND r.tenant_id=p.tenant_id JOIN hr_employees e ON e.id=p.employee_id AND e.tenant_id=p.tenant_id
     WHERE p.tenant_id=$1 AND p.id=$2 FOR UPDATE OF p`, [ctx.tenantId, id]);
  if (!sl) throw errors.notFound('Payslip');
  if (sl.run_status !== 'approved') throw errors.state('Not closed', 'اقفل الشهر الأول');
  if (sl.paid_at) throw errors.state('Paid', 'المرتب ده اتصرف قبل كده');
  if (b.from === 'drawer' && num(sl.net) > 0) {
    if (!b.shift_id) throw errors.validation('Shift', 'محتاج وردية مفتوحة');
    const sh = await row<any>(c, `SELECT id, status, user_id FROM shifts WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, b.shift_id]);
    if (!sh || sh.status !== 'open' || sh.user_id !== ctx.userId) throw errors.state('No open shift', 'مفيش وردية مفتوحة باسمك. افتح الوردية من الكاشير الأول.');
    await c.query(`INSERT INTO cash_movements(tenant_id, shift_id, kind, amount, reason, actor_id, actor_label) VALUES ($1,$2,'out',$3,$4,$5,$6)`,
      [ctx.tenantId, sh.id, num(sl.net), `مرتب ${sl.name} — ${ymd(sl.month).slice(0, 7)}`, ctx.userId, ctx.userLabel]);
  }
  const r = await row<any>(c, `UPDATE hr_payslips SET paid_at=now(), paid_from=$3, paid_by=$4 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, b.from, ctx.userLabel]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'hr.salary_paid', target: { type: 'hr_payslip', id, label: sl.name }, after: { net: num(sl.net), from: b.from } });
  return r;
}

/* ---------------------------------------------------------------- the payslip in words */
const money = (n: number) => num(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const mins = (m: number) => (m < 60 ? `${m} د` : `${Math.floor(m / 60)} س${m % 60 ? ` ${m % 60} د` : ''}`);
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
export const monthName = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
/** Every line of a payslip as a WhatsApp message would show it: what was earned, what came off and why, and what is left of advances. */
export function slipDetails(sl: any): string {
  const out: string[] = [];
  out.push(sl.pay_type === 'daily' ? `اليومية: ${money(sl.salary)} × ${num(sl.present_days) + num(sl.paid_leave_days)} يوم = ${money(sl.base)}` : `المرتب الأساسي: ${money(sl.base)}`);
  out.push(`أيام الشغل: ${sl.work_days} · حضر ${sl.present_days} · غاب ${sl.absent_days}`);
  if (num(sl.paid_leave_days) || num(sl.unpaid_leave_days)) out.push(`إجازات: ${num(sl.paid_leave_days)} بمرتب${num(sl.unpaid_leave_days) ? ` · ${num(sl.unpaid_leave_days)} بدون مرتب` : ''}`);
  if (sl.late_days) out.push(`التأخير: ${sl.late_days} مرة (${mins(sl.late_min)})`);
  out.push(`ساعات الشغل: ${mins(sl.worked_min)}`);
  const lines = sl.lines || [];
  out.push('');
  if (num(sl.overtime_pay)) out.push(`➕ إضافي (${mins(sl.overtime_min)}): ${money(sl.overtime_pay)}`);
  for (const l of lines.filter((x: any) => x.type === 'bonus')) out.push(`➕ مكافأة (${l.reason}): ${money(l.amount)}`);
  if (num(sl.absence_deduct)) out.push(`➖ خصم غياب (${sl.absent_days} يوم): ${money(sl.absence_deduct)}`);
  if (num(sl.unpaid_deduct)) out.push(`➖ إجازة بدون مرتب (${num(sl.unpaid_leave_days)} يوم): ${money(sl.unpaid_deduct)}`);
  if (num(sl.late_deduct)) out.push(`➖ خصم تأخير: ${money(sl.late_deduct)}`);
  for (const l of lines.filter((x: any) => x.type === 'penalty')) out.push(`➖ جزاء (${l.reason}): ${money(l.amount)}`);
  for (const l of lines.filter((x: any) => x.type === 'advance')) out.push(`➖ قسط سلفة ${l.code}: ${money(l.amount)}${l.left_after > 0 ? ` (باقي ${money(l.left_after)})` : ' (خلصت ✅)'}`);
  if (out[out.length - 1] === '') out.pop();
  return out.join('\n');
}
export const slipOut = (sl: any) => ({
  ...sl, salary: num(sl.salary), day_rate: num(sl.day_rate), minute_rate: num(sl.minute_rate), paid_leave_days: num(sl.paid_leave_days), unpaid_leave_days: num(sl.unpaid_leave_days),
  base: num(sl.base), overtime_pay: num(sl.overtime_pay), bonuses: num(sl.bonuses), late_deduct: num(sl.late_deduct), absence_deduct: num(sl.absence_deduct), unpaid_deduct: num(sl.unpaid_deduct),
  penalties: num(sl.penalties), advance_deduct: num(sl.advance_deduct), net: num(sl.net),
});
