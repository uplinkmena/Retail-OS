import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam } from '../../platform/http';
import { need, needModule, tenant } from '../../platform/auth';
import { auditIn } from '../../platform/audit';
import { num } from '../inventory/service';
import { queueMessage } from '../messaging/service';
import { hrSettings } from './core';
import { addAdjustment, approveRun, draftRun, dropAdjustment, monthName, monthStart, paySlip, reopenRun, slipDetails, slipOut } from './payroll';
import { ctxOf } from './routes';

const month = z.string().regex(/^\d{4}-\d{2}$/);
const ym = (v: any) => (v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}` : String(v).slice(0, 7));
const money = (n: number) => num(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Month closing, payslips and their WhatsApp; bonuses and penalties; the pay rules. Everything here needs hr.pay. */
export async function payrollRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('hr'));
  app.get('/hr/pay-settings', { preHandler: need('hr.pay') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => { const s: any = await hrSettings(c, t.id); return { month_days: s.month_days, late_rate: num(s.late_rate), absence_rate: num(s.absence_rate), overtime_pay: s.overtime_pay, overtime_rate: num(s.overtime_rate) }; });
  });
  app.put('/hr/pay-settings', { preHandler: need('hr.pay') }, async (req) => {
    const t = tenant(req);
    const b = z.object({ month_days: z.number().int().min(20).max(31), late_rate: z.number().min(0).max(5), absence_rate: z.number().min(0).max(5), overtime_pay: z.boolean(), overtime_rate: z.number().min(0).max(5) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      await hrSettings(c, t.id);
      await c.query(`UPDATE hr_settings SET month_days=$2, late_rate=$3, absence_rate=$4, overtime_pay=$5, overtime_rate=$6, updated_at=now() WHERE tenant_id=$1`, [t.id, b.month_days, b.late_rate, b.absence_rate, b.overtime_pay, b.overtime_rate]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'hr.pay_settings', target: { type: 'hr_settings', id: t.id }, after: b });
      return b;
    });
  });

  /* ---------------------------------------------------------------- bonuses and penalties */
  app.get('/hr/adjustments', { preHandler: need('hr.pay') }, async (req) => {
    const t = tenant(req); const q = z.object({ month, employee_id: z.string().uuid().nullish() }).parse(req.query || {});
    return withTenant(t.id, async (c) => ({ items: (await rows<any>(c, `SELECT a.*, e.name FROM hr_adjustments a JOIN hr_employees e ON e.id=a.employee_id AND e.tenant_id=a.tenant_id
        WHERE a.tenant_id=$1 AND a.month=$2 AND ($3::uuid IS NULL OR a.employee_id=$3) ORDER BY a.created_at DESC`, [t.id, monthStart(q.month), q.employee_id ?? null])).map((a) => ({ ...a, amount: num(a.amount) })) }));
  });
  app.post('/hr/adjustments', { preHandler: need('hr.pay') }, async (req) => {
    const t = tenant(req); const b = z.object({ employee_id: z.string().uuid(), month, kind: z.enum(['bonus', 'penalty']), amount: z.number().positive().max(10_000_000), reason: z.string().trim().min(2).max(120) }).parse(req.body);
    return withTenant(t.id, async (c) => addAdjustment(c, ctxOf(req), b));
  });
  app.delete('/hr/adjustments/:id', { preHandler: need('hr.pay') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => { await dropAdjustment(c, ctxOf(req), id); return { ok: true }; });
  });

  /* ---------------------------------------------------------------- the month */
  app.get('/hr/payroll', { preHandler: need('hr.pay') }, async (req) => {
    const t = tenant(req); const q = z.object({ month }).parse(req.query || {});
    return withTenant(t.id, async (c) => {
      const run = await row<any>(c, `SELECT * FROM hr_payruns WHERE tenant_id=$1 AND month=$2`, [t.id, monthStart(q.month)]);
      const slips = run ? await rows<any>(c, `SELECT p.*, e.name, e.code, e.phone, e.job FROM hr_payslips p JOIN hr_employees e ON e.id=p.employee_id AND e.tenant_id=p.tenant_id WHERE p.tenant_id=$1 AND p.payrun_id=$2 ORDER BY e.name`, [t.id, run.id]) : [];
      const months = await rows<any>(c, `SELECT to_char(month,'YYYY-MM') AS month, status, total_net, people FROM hr_payruns WHERE tenant_id=$1 ORDER BY month DESC LIMIT 24`, [t.id]);
      return { month: q.month, run: run ? { ...run, month: ym(run.month), total_net: num(run.total_net) } : null, slips: slips.map(slipOut),
        months: months.map((m) => ({ ...m, total_net: num(m.total_net) })) };
    });
  });
  app.post('/hr/payroll/draft', { preHandler: need('hr.pay') }, async (req) => {
    const t = tenant(req); const b = z.object({ month }).parse(req.body);
    return withTenant(t.id, async (c) => draftRun(c, ctxOf(req), b.month));
  });
  app.post('/hr/payroll/:id/approve', { preHandler: need('hr.pay') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => approveRun(c, ctxOf(req), id));
  });
  app.post('/hr/payroll/:id/reopen', { preHandler: need('hr.pay') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => reopenRun(c, ctxOf(req), id));
  });
  app.get('/hr/payslips/:id', { preHandler: need('hr.pay') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const sl = await row<any>(c, `SELECT p.*, e.name, e.code, e.phone, e.job, b.name AS branch_name, r.status AS run_status, r.month, r.code AS run_code FROM hr_payslips p
          JOIN hr_employees e ON e.id=p.employee_id AND e.tenant_id=p.tenant_id JOIN branches b ON b.id=e.branch_id AND b.tenant_id=e.tenant_id JOIN hr_payruns r ON r.id=p.payrun_id AND r.tenant_id=p.tenant_id
         WHERE p.tenant_id=$1 AND p.id=$2`, [t.id, id]);
      if (!sl) throw errors.notFound('Payslip');
      return { ...slipOut(sl), month: ym(sl.month), details: slipDetails(sl) };
    });
  });
  app.post('/hr/payslips/:id/pay', { preHandler: need('hr.pay') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ from: z.enum(['drawer', 'outside']), shift_id: z.string().uuid().nullish() }).parse(req.body);
    return withTenant(t.id, async (c) => slipOut(await paySlip(c, ctxOf(req), id, b)));
  });
  /** The payslip to the person's WhatsApp: one, or everyone of a closed month who has a number and was not sent yet. */
  app.post('/hr/payslips/send', { preHandler: need('hr.pay') }, async (req) => {
    const t = tenant(req); const b = z.object({ ids: z.array(z.string().uuid()).min(1).max(500), again: z.boolean().default(false) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const list = await rows<any>(c, `SELECT p.*, e.name, e.phone, e.code, r.status AS run_status, r.month FROM hr_payslips p JOIN hr_employees e ON e.id=p.employee_id AND e.tenant_id=p.tenant_id
          JOIN hr_payruns r ON r.id=p.payrun_id AND r.tenant_id=p.tenant_id WHERE p.tenant_id=$1 AND p.id = ANY($2)`, [t.id, b.ids]);
      const out: any[] = [];
      for (const sl of list) {
        if (sl.run_status !== 'approved') { out.push({ id: sl.id, name: sl.name, ok: false, reason: 'not_closed' }); continue; }
        if (sl.sent_at && !b.again) { out.push({ id: sl.id, name: sl.name, ok: false, reason: 'already_sent' }); continue; }
        if (!sl.phone) { out.push({ id: sl.id, name: sl.name, ok: false, reason: 'no_phone' }); continue; }
        const m = ym(sl.month);
        const r: any = await queueMessage(c, t.id, { event: 'hr_payslip', phone: sl.phone, label: sl.name, force: true, docType: 'hr_payslip', docId: sl.id, docCode: `${sl.code} ${m}`,
          dedupeKey: b.again ? null : `hr_payslip:${sl.id}`, vars: { person: sl.name, month: monthName(m), details: slipDetails(sl), net: money(sl.net) } });
        if (r?.ok !== false) await c.query(`UPDATE hr_payslips SET sent_at=now() WHERE tenant_id=$1 AND id=$2`, [t.id, sl.id]);
        out.push({ id: sl.id, name: sl.name, ok: r?.ok !== false, reason: r?.ok === false ? r.skip : null });
      }
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'hr.payslips_sent', target: { type: 'hr_payslip', id: b.ids[0] }, after: { count: out.filter((x) => x.ok).length } });
      return { results: out, sent: out.filter((x) => x.ok).length };
    });
  });
}
