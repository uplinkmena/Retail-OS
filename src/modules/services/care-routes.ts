import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, like, optText, page, phone as phoneSchema } from '../../platform/http';
import { auditIn } from '../../platform/audit';
import { need, needAny, needModule, staff, tenant } from '../../platform/auth';
import { num } from '../inventory/service';
import { serviceCtx } from './routes';
import {
  REPAIR_STATUSES, addPart, answerQuote, deliverRepair, moveRepair, openRepair, quoteRepair, removePart, repairView,
} from './repairs';
import { GRADES, answerTradeIn, quoteTradeIn, receiveTradeIn, tradeInView } from './tradein';
import { expireWarranties, issueWarranty, warrantyView } from './warranty';

/**
 * The bench and the counter beside it: repair tickets, the warranties they leave behind, and used devices
 * bought in. Every route here is a door onto an engine that already owns the rules — stock, money and the
 * append-only trails live where they always did.
 */

const paymentIn = z.object({ method: z.enum(['cash', 'card', 'wallet', 'transfer', 'credit']), amount: z.coerce.number().positive().max(1e9), reference: optText(60) });
const dateStr = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/);

export async function careRoutes(app: FastifyInstance) {
  /* ================= repairs ================= */

  app.get('/repairs', { preHandler: [need('repair.view'), needModule('repairs')] }, async (req) => {
    const q = z.object({
      status: z.enum(REPAIR_STATUSES).nullish(), open: z.coerce.boolean().nullish(),
      technician_id: z.string().uuid().nullish(), customer_id: z.string().uuid().nullish(), q: optText(60),
    }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const where = `r.tenant_id=$1 AND ($2::text IS NULL OR r.status=$2)
        AND ($3::bool IS NOT TRUE OR r.status NOT IN ('delivered','cancelled'))
        AND ($4::uuid IS NULL OR r.technician_id=$4) AND ($5::uuid IS NULL OR r.customer_id=$5)
        AND ($6::text IS NULL OR r.customer_label ILIKE $6 OR r.device ILIKE $6 OR r.code ILIKE $6 OR r.imei ILIKE $6 OR r.phone LIKE $6)`;
      const args = [t.id, q.status ?? null, q.open ?? null, q.technician_id ?? null, q.customer_id ?? null, like(q.q)];
      const items = await rows<any>(c, `
        SELECT r.*, u.name AS technician_name, b.name AS branch_name FROM repair_tickets r
          LEFT JOIN users u ON u.id=r.technician_id AND u.tenant_id=r.tenant_id
          LEFT JOIN branches b ON b.id=r.branch_id AND b.tenant_id=r.tenant_id
         WHERE ${where} ORDER BY r.created_at DESC LIMIT $7 OFFSET $8`, [...args, limit, offset]);
      const n = await row<any>(c, `SELECT count(*)::int AS n FROM repair_tickets r WHERE ${where}`, args);
      const open = await row<any>(c, `SELECT
          count(*) FILTER (WHERE status NOT IN ('delivered','cancelled'))::int AS open,
          count(*) FILTER (WHERE status='waiting_approval')::int AS waiting,
          count(*) FILTER (WHERE status='ready')::int AS ready FROM repair_tickets WHERE tenant_id=$1`, [t.id]);
      return { items, total: n!.n, counts: open, limit, offset };
    });
  });

  app.post('/repairs', { preHandler: [need('repair.manage'), needModule('repairs')] }, async (req, reply) => {
    const b = z.object({
      branch_id: z.string().uuid(), device: z.string().trim().min(2).max(120), fault: z.string().trim().min(2).max(600),
      customer_id: z.string().uuid().nullish(), customer_label: optText(80), phone: phoneSchema,
      imei: optText(40), unlock_note: optText(120), accessories: optText(200),
      technician_id: z.string().uuid().nullish(), promised_at: z.string().datetime({ offset: true }).nullish(),
      warranty_days: z.coerce.number().int().min(0).max(3650).default(0), note: optText(400),
    }).parse(req.body);
    const t = tenant(req);
    const out = await withTenant(t.id, async (c) => {
      const r = await openRepair(c, serviceCtx(req), b);
      return repairView(c, t.id, r.id);
    });
    reply.code(201);
    return out;
  });

  app.get('/repairs/:id', { preHandler: [need('repair.view'), needModule('repairs')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const t = tenant(req);
    return withTenant(t.id, (c) => repairView(c, t.id, id));
  });

  app.post('/repairs/:id/quote', { preHandler: [need('repair.manage'), needModule('repairs')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({
      diagnosis: z.string().trim().min(2).max(600), quote_amount: z.coerce.number().min(0).max(1e9),
      quote_note: optText(300), labour_amount: z.coerce.number().min(0).max(1e9).nullish(),
      warranty_days: z.coerce.number().int().min(0).max(3650).nullish(), technician_id: z.string().uuid().nullish(),
    }).parse(req.body);
    const t = tenant(req);
    return withTenant(t.id, async (c) => { await quoteRepair(c, serviceCtx(req), id, b); return repairView(c, t.id, id); });
  });

  app.post('/repairs/:id/answer', { preHandler: [need('repair.manage'), needModule('repairs')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({ approved: z.boolean(), by: optText(80), note: optText(300) }).parse(req.body);
    const t = tenant(req);
    return withTenant(t.id, async (c) => { await answerQuote(c, serviceCtx(req), id, b); return repairView(c, t.id, id); });
  });

  app.post('/repairs/:id/status', { preHandler: [need('repair.manage'), needModule('repairs')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({ status: z.enum(REPAIR_STATUSES), note: optText(300) }).parse(req.body);
    const t = tenant(req);
    return withTenant(t.id, async (c) => { await moveRepair(c, serviceCtx(req), id, b.status, b.note); return repairView(c, t.id, id); });
  });

  app.post('/repairs/:id/parts', { preHandler: [need('repair.manage'), needModule('repairs')] }, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({
      variant_id: z.string().uuid(), qty: z.coerce.number().positive().max(1e4),
      unit_price: z.coerce.number().min(0).max(1e9).nullish(), serials: z.array(z.string().trim().min(1).max(64)).max(50).default([]), note: optText(200),
    }).parse(req.body);
    const t = tenant(req);
    const out = await withTenant(t.id, async (c) => { await addPart(c, serviceCtx(req), id, b); return repairView(c, t.id, id); });
    reply.code(201);
    return out;
  });

  app.delete('/repairs/:id/parts/:partId', { preHandler: [need('repair.manage'), needModule('repairs')] }, async (req) => {
    const p = z.object({ id: z.string().uuid(), partId: z.string().uuid() }).parse(req.params);
    const t = tenant(req);
    return withTenant(t.id, async (c) => { await removePart(c, serviceCtx(req), p.id, p.partId); return repairView(c, t.id, p.id); });
  });

  /** The device goes home: the parts leave the shelf, the bill is paid, and any warranty starts today. */
  app.post('/repairs/:id/deliver', { preHandler: [need('repair.manage'), needModule('repairs')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({ payments: z.array(paymentIn).max(6).default([]), register_id: z.string().uuid().nullish(), note: optText(300) }).parse(req.body);
    const t = tenant(req); const s = staff(req);
    return withTenant(t.id, async (c) => {
      const reg = b.register_id ? await row<any>(c, `SELECT id, branch_id, name FROM registers WHERE tenant_id=$1 AND id=$2`, [t.id, b.register_id]) : null;
      const sh = await row<any>(c, `SELECT id FROM shifts WHERE tenant_id=$1 AND user_id=$2 AND status='open'`, [t.id, s.id]);
      const out = await deliverRepair(c, serviceCtx(req), id, {
        payments: b.payments, register: reg ? { id: reg.id, branch_id: reg.branch_id, name: reg.name } : null, shiftId: sh?.id ?? null, note: b.note,
      });
      return { ...(await repairView(c, t.id, id)), sale: out.sale ? { id: out.sale.id, code: out.sale.code, total: num(out.sale.total) } : null };
    });
  });

  /* ================= warranties ================= */

  app.get('/warranties', { preHandler: [needAny('warranty.manage', 'repair.view', 'customer.view'), needModule('warranty')] }, async (req) => {
    const q = z.object({ status: z.enum(['active', 'expired', 'void', 'claimed']).nullish(), q: optText(60), ending_days: z.coerce.number().int().min(1).max(365).nullish() }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const where = `w.tenant_id=$1 AND ($2::text IS NULL OR w.status=$2)
        AND ($3::text IS NULL OR w.item_label ILIKE $3 OR w.serial ILIKE $3 OR w.code ILIKE $3 OR w.customer_label ILIKE $3)
        AND ($4::int IS NULL OR (w.status='active' AND w.ends_on <= current_date + $4))`;
      const args = [t.id, q.status ?? null, like(q.q), q.ending_days ?? null];
      const items = await rows<any>(c, `
        SELECT w.*, cu.name AS customer_name, (w.ends_on - current_date) AS days_left FROM warranties w
          LEFT JOIN customers cu ON cu.id=w.customer_id AND cu.tenant_id=w.tenant_id
         WHERE ${where} ORDER BY w.ends_on LIMIT $5 OFFSET $6`, [...args, limit, offset]);
      const n = await row<any>(c, `SELECT count(*)::int AS n FROM warranties w WHERE ${where}`, args);
      return { items, total: n!.n, limit, offset };
    });
  });

  app.post('/warranties', { preHandler: [need('warranty.manage'), needModule('warranty')] }, async (req, reply) => {
    const b = z.object({
      item_label: z.string().trim().min(2).max(120), months: z.coerce.number().int().min(1).max(240).nullish(),
      days: z.coerce.number().int().min(1).max(3650).nullish(), starts_on: dateStr.nullish(),
      customer_id: z.string().uuid().nullish(), customer_label: optText(80), phone: phoneSchema,
      serial: optText(64), product_id: z.string().uuid().nullish(), variant_id: z.string().uuid().nullish(),
      sale_id: z.string().uuid().nullish(), terms: optText(500), note: optText(300),
    }).parse(req.body);
    const t = tenant(req);
    const out = await withTenant(t.id, (c) => issueWarranty(c, serviceCtx(req), { ...b, source: 'manual' }));
    reply.code(201);
    return out;
  });

  app.get('/warranties/:id', { preHandler: [needAny('warranty.manage', 'repair.view'), needModule('warranty')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const t = tenant(req);
    return withTenant(t.id, (c) => warrantyView(c, t.id, id));
  });

  app.post('/warranties/:id/status', { preHandler: [need('warranty.manage'), needModule('warranty')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({ status: z.enum(['active', 'expired', 'void', 'claimed']), note: optText(300) }).parse(req.body);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const cur = await row<any>(c, `SELECT code, status FROM warranties WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!cur) throw errors.notFound('Warranty');
      const next = await row<any>(c, `UPDATE warranties SET status=$3, note=coalesce($4, note) WHERE tenant_id=$1 AND id=$2 RETURNING *`, [t.id, id, b.status, b.note]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'warranty.status', target: { type: 'warranty', id, label: cur.code }, before: { status: cur.status }, after: { status: b.status, note: b.note } });
      return next;
    });
  });

  /** Is this one still covered? The question a counter actually asks, answered by serial or by code. */
  app.get('/warranties/check', { preHandler: [needAny('warranty.manage', 'repair.view', 'pos.sell'), needModule('warranty')] }, async (req) => {
    const q = z.object({ serial: optText(64), code: optText(40) }).parse(req.query || {});
    if (!q.serial && !q.code) throw errors.validation('Serial or code', 'اكتب السيريال أو رقم الضمان');
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const items = await rows<any>(c, `
        SELECT w.*, (w.ends_on - current_date) AS days_left FROM warranties w
         WHERE w.tenant_id=$1 AND ($2::text IS NULL OR upper(w.serial)=upper($2)) AND ($3::text IS NULL OR upper(w.code)=upper($3))
         ORDER BY w.ends_on DESC LIMIT 10`, [t.id, q.serial ?? null, q.code ?? null]);
      return { items, covered: items.some((w) => w.status === 'active' && Number(w.days_left) >= 0) };
    });
  });

  /* ================= used devices bought in ================= */

  app.get('/trade-ins', { preHandler: [needAny('trade_in.manage', 'repair.view'), needModule('trade_in')] }, async (req) => {
    const q = z.object({ status: z.enum(['quoted', 'accepted', 'rejected', 'received', 'cancelled']).nullish(), q: optText(60) }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const where = `t.tenant_id=$1 AND ($2::text IS NULL OR t.status=$2)
        AND ($3::text IS NULL OR t.device ILIKE $3 OR t.imei ILIKE $3 OR t.code ILIKE $3 OR t.customer_label ILIKE $3)`;
      const args = [t.id, q.status ?? null, like(q.q)];
      const items = await rows<any>(c, `
        SELECT t.*, b.name AS branch_name FROM trade_ins t
          LEFT JOIN branches b ON b.id=t.branch_id AND b.tenant_id=t.tenant_id
         WHERE ${where} ORDER BY t.created_at DESC LIMIT $4 OFFSET $5`, [...args, limit, offset]);
      const n = await row<any>(c, `SELECT count(*)::int AS n FROM trade_ins t WHERE ${where}`, args);
      return { items, total: n!.n, limit, offset };
    });
  });

  app.post('/trade-ins', { preHandler: [need('trade_in.manage'), needModule('trade_in')] }, async (req, reply) => {
    const b = z.object({
      branch_id: z.string().uuid(), device: z.string().trim().min(2).max(120), offered: z.coerce.number().min(0).max(1e9),
      customer_id: z.string().uuid().nullish(), customer_label: optText(80), phone: phoneSchema,
      imei: optText(40), grade: z.enum(GRADES).default('good'),
      checks: z.record(z.string(), z.union([z.boolean(), z.string().max(120)])).default({}), note: optText(400),
    }).parse(req.body);
    const t = tenant(req);
    const out = await withTenant(t.id, (c) => quoteTradeIn(c, serviceCtx(req), b));
    reply.code(201);
    return out;
  });

  app.get('/trade-ins/:id', { preHandler: [needAny('trade_in.manage', 'repair.view'), needModule('trade_in')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const t = tenant(req);
    return withTenant(t.id, (c) => tradeInView(c, t.id, id));
  });

  app.post('/trade-ins/:id/answer', { preHandler: [need('trade_in.manage'), needModule('trade_in')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({ accepted: z.boolean(), note: optText(300) }).parse(req.body);
    const t = tenant(req);
    return withTenant(t.id, async (c) => { await answerTradeIn(c, serviceCtx(req), id, b.accepted, b.note); return tradeInView(c, t.id, id); });
  });

  /** Taking it in: onto the shelf with its own IMEI, and paid for out of the drawer or onto the account. */
  app.post('/trade-ins/:id/receive', { preHandler: [need('trade_in.manage'), needModule('trade_in')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({
      variant_id: z.string().uuid(), warehouse_id: z.string().uuid(),
      payout: z.enum(['cash', 'credit']), note: optText(300),
    }).parse(req.body);
    const t = tenant(req); const s = staff(req);
    return withTenant(t.id, async (c) => {
      const sh = b.payout === 'cash' ? await row<any>(c, `SELECT id FROM shifts WHERE tenant_id=$1 AND user_id=$2 AND status='open'`, [t.id, s.id]) : null;
      if (b.payout === 'cash' && !sh) throw errors.state('No open drawer', 'مفيش وردية مفتوحة باسمك عشان الفلوس تطلع منها');
      await receiveTradeIn(c, serviceCtx(req), id, { ...b, shift_id: sh?.id ?? null });
      return tradeInView(c, t.id, id);
    });
  });

  /** Housekeeping a shop can also do by hand: close the warranties whose day has passed. */
  app.post('/warranties/sweep', { preHandler: [need('warranty.manage'), needModule('warranty')] }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({ expired: await expireWarranties(c, t.id) }));
  });
}
