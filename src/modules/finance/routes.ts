import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, like, optText, page } from '../../platform/http';
import { auditIn } from '../../platform/audit';
import { need, needAny, needModule, staff, tenant } from '../../platform/auth';
import { num } from '../inventory/service';
import { m2 } from '../pos/service';
import { InstalmentCtx, createPlan, payDue, planView } from './installments';

/**
 * The instalment book. The debt lives on the customer's credit book, where it always has; these routes only
 * write and read the schedule beside it — which month, how much, and whether it arrived.
 */

const insCtx = (req: any): InstalmentCtx => {
  const t = tenant(req), s = staff(req);
  return { tenantId: t.id, actor: actorOf(req), userId: s.id, userLabel: s.name };
};
const dateStr = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/);

export async function financeRoutes(app: FastifyInstance) {
  app.get('/installments', { preHandler: [needAny('customer.credit', 'report.financial'), needModule('installments')] }, async (req) => {
    const q = z.object({
      status: z.enum(['active', 'settled', 'defaulted', 'cancelled']).nullish(),
      customer_id: z.string().uuid().nullish(), late: z.coerce.boolean().nullish(), q: optText(60),
    }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const where = `p.tenant_id=$1 AND ($2::text IS NULL OR p.status=$2) AND ($3::uuid IS NULL OR p.customer_id=$3)
        AND ($4::text IS NULL OR p.code ILIKE $4 OR cu.name ILIKE $4 OR cu.phone LIKE $4)
        AND ($5::bool IS NOT TRUE OR EXISTS (SELECT 1 FROM installment_dues d WHERE d.tenant_id=p.tenant_id AND d.plan_id=p.id AND d.status IN ('due','partial') AND d.due_on < current_date))`;
      const args = [t.id, q.status ?? null, q.customer_id ?? null, like(q.q), q.late ?? null];
      const items = await rows<any>(c, `
        SELECT p.*, cu.name AS customer_name, cu.phone AS customer_phone,
               (SELECT coalesce(sum(d.paid_amount), 0) FROM installment_dues d WHERE d.tenant_id=p.tenant_id AND d.plan_id=p.id) AS paid_total,
               (SELECT min(d.due_on) FROM installment_dues d WHERE d.tenant_id=p.tenant_id AND d.plan_id=p.id AND d.status IN ('due','partial')) AS next_due,
               (SELECT count(*)::int FROM installment_dues d WHERE d.tenant_id=p.tenant_id AND d.plan_id=p.id AND d.status IN ('due','partial') AND d.due_on < current_date) AS late_count
          FROM installment_plans p JOIN customers cu ON cu.id=p.customer_id AND cu.tenant_id=p.tenant_id
         WHERE ${where} ORDER BY (p.status='active') DESC, p.created_at DESC LIMIT $6 OFFSET $7`, [...args, limit, offset]);
      const n = await row<any>(c, `SELECT count(*)::int AS n FROM installment_plans p JOIN customers cu ON cu.id=p.customer_id AND cu.tenant_id=p.tenant_id WHERE ${where}`, args);
      const sums = await row<any>(c, `
        SELECT coalesce(sum(p.total), 0) AS financed,
               coalesce(sum((SELECT coalesce(sum(d.paid_amount), 0) FROM installment_dues d WHERE d.tenant_id=p.tenant_id AND d.plan_id=p.id)), 0) AS collected
          FROM installment_plans p WHERE p.tenant_id=$1 AND p.status='active'`, [t.id]);
      return {
        items: items.map((x) => ({ ...x, paid_total: num(x.paid_total), remaining: m2(num(x.total) - num(x.paid_total)) })),
        total: n!.n, limit, offset,
        totals: { financed: num(sums!.financed), collected: num(sums!.collected), outstanding: m2(num(sums!.financed) - num(sums!.collected)) },
      };
    });
  });

  app.post('/installments', { preHandler: [need('customer.credit'), needModule('installments')] }, async (req, reply) => {
    const b = z.object({
      customer_id: z.string().uuid(), sale_id: z.string().uuid().nullish(),
      total: z.coerce.number().positive().max(1e9), down_payment: z.coerce.number().min(0).max(1e9).default(0),
      months: z.coerce.number().int().min(1).max(60), fee_pct: z.coerce.number().min(0).max(100).default(0),
      first_due_on: dateStr,
      guarantor: z.object({ name: optText(80), phone: optText(30), id_number: optText(30), address: optText(200) }).nullish(),
      note: optText(300),
    }).parse(req.body);
    const t = tenant(req);
    const out = await withTenant(t.id, async (c) => {
      const p = await createPlan(c, insCtx(req), b as any);
      return planView(c, t.id, p.id);
    });
    reply.code(201);
    return out;
  });

  app.get('/installments/:id', { preHandler: [needAny('customer.credit', 'report.financial'), needModule('installments')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const t = tenant(req);
    return withTenant(t.id, (c) => planView(c, t.id, id));
  });

  app.post('/installments/:id/pay', { preHandler: [need('customer.credit'), needModule('installments')] }, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({
      amount: z.coerce.number().positive().max(1e9), method: z.enum(['cash', 'card', 'wallet', 'transfer']).default('cash'),
      no: z.coerce.number().int().min(1).max(60).nullish(), note: optText(200), from_drawer: z.boolean().default(true),
    }).parse(req.body);
    const t = tenant(req); const s = staff(req);
    const out = await withTenant(t.id, async (c) => {
      const sh = b.from_drawer && b.method === 'cash' ? await row<any>(c, `SELECT id FROM shifts WHERE tenant_id=$1 AND user_id=$2 AND status='open'`, [t.id, s.id]) : null;
      await payDue(c, insCtx(req), { plan_id: id, amount: b.amount, method: b.method, no: b.no ?? null, note: b.note ?? null, shift_id: sh?.id ?? null });
      return planView(c, t.id, id);
    });
    reply.code(201);
    return out;
  });

  app.post('/installments/:id/status', { preHandler: [need('customer.credit'), needModule('installments')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({ status: z.enum(['active', 'defaulted', 'cancelled']), note: z.string().trim().min(2).max(200) }).parse(req.body);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const cur = await row<any>(c, `SELECT code, status FROM installment_plans WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!cur) throw errors.notFound('Plan');
      if (cur.status === 'settled') throw errors.state('That plan is settled', 'الخطة دي اتسددت خلاص');
      await c.query(`UPDATE installment_plans SET status=$3, note=coalesce($4, note) WHERE tenant_id=$1 AND id=$2`, [t.id, id, b.status, b.note]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'installment.status', target: { type: 'installment', id, label: cur.code }, before: { status: cur.status }, after: { status: b.status, note: b.note } });
      return planView(c, t.id, id);
    });
  });

  /** The month ahead, and what is already late — the list somebody actually works from. */
  app.get('/installments/calendar', { preHandler: [needAny('customer.credit', 'report.financial'), needModule('installments')] }, async (req) => {
    const q = z.object({ days: z.coerce.number().int().min(1).max(120).default(30) }).parse(req.query || {});
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({
      items: await rows<any>(c, `
        SELECT d.*, p.code, p.customer_id, cu.name AS customer_name, cu.phone AS customer_phone,
               (current_date - d.due_on) AS days_late
          FROM installment_dues d
          JOIN installment_plans p ON p.id=d.plan_id AND p.tenant_id=d.tenant_id
          JOIN customers cu ON cu.id=p.customer_id AND cu.tenant_id=p.tenant_id
         WHERE d.tenant_id=$1 AND p.status='active' AND d.status IN ('due','partial') AND d.due_on <= current_date + $2::int
         ORDER BY d.due_on LIMIT 300`, [t.id, q.days]),
    }));
  });
}
