import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { PoolClient } from 'pg';
import { row, rows, withTenant } from '../../platform/db';
import { auditIn } from '../../platform/audit';
import { actorOf, idParam, like, optText, page } from '../../platform/http';
import { can, need, needModule, staff, tenant } from '../../platform/auth';
import { errors } from '../../platform/errors';
import { csvCell, parseCsv } from '../catalog/csv';
import { mediaUrl } from '../../platform/media';
import { codeVariants, normalizeCode } from '../catalog/codes';
import { ADJUST_KINDS, Ctx, KIND_DIRECTION, applyMove, invSettings, nextCode, num, q4, warehouseOf } from './service';
import { adjustmentValue, buildCountLines, checkLines, createAdjustment, createTransfer, postAdjustment, postCount, receiveTransfer, sendTransfer } from './documents';
import { assertCanWrite, visibleWarehouses } from './routes';

/** Adjustments, transfers, counts, batches and serials — everything that writes to the stock ledger. */

const qty = z.coerce.number().refine((n) => Math.abs(n) <= 1e7, 'too large');
const lineIn = z.object({
  variant_id: z.string().uuid(),
  qty: qty.refine((n) => n !== 0, 'quantity cannot be zero'),
  unit_cost: z.coerce.number().min(0).max(1e9).nullish(),
  batch_no: optText(60), produced_on: z.string().date().nullish(), expires_on: z.string().date().nullish(),
  serials: z.array(z.string().trim().min(1).max(64)).max(500).optional(),
  note: optText(200),
});
const adjustBody = z.object({
  warehouse_id: z.string().uuid(),
  kind: z.enum(ADJUST_KINDS),
  reason: optText(300),
  lines: z.array(lineIn).min(1).max(500),
  post: z.boolean().default(true),
});
const transferBody = z.object({
  from_warehouse_id: z.string().uuid(),
  to_warehouse_id: z.string().uuid(),
  note: optText(300),
  lines: z.array(z.object({ variant_id: z.string().uuid(), qty: z.coerce.number().positive().max(1e7), serials: z.array(z.string().trim().min(1).max(64)).max(500).optional(), note: optText(200) })).min(1).max(500),
  send: z.boolean().default(false),
});

function ctxOf(req: FastifyRequest): Ctx {
  const t = tenant(req);
  return { tenantId: t.id, actor: actorOf(req), settings: invSettings(t.settings) };
}
const optsOf = (req: FastifyRequest) => ({ modules: tenant(req).modules, userId: staff(req).id });
const withThumbs = (list: any[]) => list.map((x) => ({ ...x, thumb: mediaUrl(x.image_media_id, 'sm') }));

export async function inventoryDocRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('inventory'));
  app.addContentTypeParser(['text/csv', 'text/plain'], { parseAs: 'string', bodyLimit: 3 * 1024 * 1024 }, (_req, body, done) => done(null, body));

  /* ================= adjustments ================= */
  app.get('/inventory/adjustments', { preHandler: need('inventory.view') }, async (req) => {
    const t = tenant(req); const { limit, offset } = page(req.query);
    const f = z.object({ status: z.enum(['draft', 'pending', 'posted', 'rejected', 'cancelled', 'all']).default('all'), kind: z.enum(ADJUST_KINDS).optional(), warehouse_id: z.string().uuid().optional(), q: z.string().trim().max(60).optional() }).parse(req.query || {});
    return withTenant(t.id, async (c) => {
      const ws = (await visibleWarehouses(c, req)).map((w) => w.id);
      const params: any[] = [t.id, ws]; const where = ['d.tenant_id=$1', 'd.warehouse_id = ANY($2::uuid[])'];
      if (f.status !== 'all') { params.push(f.status); where.push(`d.status=$${params.length}`); }
      if (f.kind) { params.push(f.kind); where.push(`d.kind=$${params.length}`); }
      if (f.warehouse_id) { params.push(f.warehouse_id); where.push(`d.warehouse_id=$${params.length}`); }
      if (f.q) { params.push(like(f.q)); where.push(`(d.code ILIKE $${params.length} OR d.reason ILIKE $${params.length})`); }
      const cond = `WHERE ${where.join(' AND ')}`;
      const total = (await row<any>(c, `SELECT count(*)::int AS n FROM stock_adjustments d ${cond}`, params))!.n;
      const items = await rows<any>(c, `
        SELECT d.id, d.code, d.kind, d.status, d.reason, d.lines_count, d.total_qty, d.total_value, d.approval_required, d.created_at, d.posted_at,
               w.name AS warehouse_name, cu.name AS created_by_name, pu.name AS posted_by_name, au.name AS approved_by_name
          FROM stock_adjustments d
          JOIN warehouses w ON w.id=d.warehouse_id AND w.tenant_id=d.tenant_id
          LEFT JOIN users cu ON cu.id=d.created_by AND cu.tenant_id=d.tenant_id
          LEFT JOIN users pu ON pu.id=d.posted_by AND pu.tenant_id=d.tenant_id
          LEFT JOIN users au ON au.id=d.approved_by AND au.tenant_id=d.tenant_id
        ${cond} ORDER BY d.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, limit, offset]);
      return { items, total, limit, offset };
    });
  });

  app.get('/inventory/adjustments/:id', { preHandler: need('inventory.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const doc = await row<any>(c, `SELECT d.*, w.name AS warehouse_name, cu.name AS created_by_name, pu.name AS posted_by_name, au.name AS approved_by_name
          FROM stock_adjustments d JOIN warehouses w ON w.id=d.warehouse_id AND w.tenant_id=d.tenant_id
          LEFT JOIN users cu ON cu.id=d.created_by AND cu.tenant_id=d.tenant_id
          LEFT JOIN users pu ON pu.id=d.posted_by AND pu.tenant_id=d.tenant_id
          LEFT JOIN users au ON au.id=d.approved_by AND au.tenant_id=d.tenant_id
         WHERE d.tenant_id=$1 AND d.id=$2`, [t.id, id]);
      if (!doc) throw errors.notFound('Adjustment');
      const lines = await rows<any>(c, `
        SELECT l.*, p.name, p.sku, p.image_media_id, v.name AS variant_name, u.symbol AS unit_symbol, u.allows_decimal, p.track_expiry, p.serial_kind
          FROM stock_adjustment_lines l
          JOIN products p ON p.id=l.product_id AND p.tenant_id=l.tenant_id
          JOIN product_variants v ON v.id=l.variant_id AND v.tenant_id=l.tenant_id
          JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id
         WHERE l.tenant_id=$1 AND l.adjustment_id=$2 ORDER BY l.sort, l.id`, [t.id, id]);
      const moves = doc.status === 'posted' ? await rows<any>(c, `SELECT id, at, variant_id, qty, balance_after, unit_cost FROM stock_moves WHERE tenant_id=$1 AND doc_type='adjustment' AND doc_id=$2 ORDER BY id`, [t.id, id]) : [];
      return { doc, lines: withThumbs(lines), moves };
    });
  });

  /** Creates an adjustment; posts it straight away unless it needs a manager or the client asked for a draft. */
  app.post('/inventory/adjustments', { preHandler: need('inventory.adjust') }, async (req, reply) => {
    const t = tenant(req); const b = adjustBody.parse(req.body); const ctx = ctxOf(req);
    const out = await withTenant(t.id, async (c) => {
      const w = await warehouseOf(c, t.id, b.warehouse_id); assertCanWrite(req, w);
      const doc = await createAdjustment(c, ctx, { ...b, created_by: staff(req).id }, optsOf(req));
      const v = await adjustmentValue(c, t.id, doc.id);
      const needsApproval = ctx.settings.approval_value > 0 && v.value >= ctx.settings.approval_value && !can(req, 'approval.decide');
      await c.query(`UPDATE stock_adjustments SET total_qty=$3, total_value=$4, approval_required=$5 WHERE tenant_id=$1 AND id=$2`, [t.id, doc.id, v.qty, v.value, needsApproval]);
      if (needsApproval) { await c.query(`UPDATE stock_adjustments SET status='pending' WHERE tenant_id=$1 AND id=$2`, [t.id, doc.id]); return { id: doc.id, code: doc.code, status: 'pending', approval_required: true, value: v.value }; }
      if (!b.post) return { id: doc.id, code: doc.code, status: 'draft', approval_required: false, value: v.value };
      const posted = await postAdjustment(c, ctx, doc.id, optsOf(req));
      return { id: doc.id, code: doc.code, status: posted.status, approval_required: false, value: num(posted.total_value) };
    });
    reply.code(201); return out;
  });

  app.put('/inventory/adjustments/:id', { preHandler: need('inventory.adjust') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const ctx = ctxOf(req);
    const b = z.object({ reason: optText(300), lines: z.array(lineIn).min(1).max(500) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const doc = await row<any>(c, `SELECT * FROM stock_adjustments WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [t.id, id]);
      if (!doc) throw errors.notFound('Adjustment');
      if (!['draft', 'pending'].includes(doc.status)) throw errors.state('Only a draft can be edited', 'المستند اتقفل خلاص');
      assertCanWrite(req, await warehouseOf(c, t.id, doc.warehouse_id));
      const dir = KIND_DIRECTION[doc.kind as keyof typeof KIND_DIRECTION];
      const lines = b.lines.map((l) => ({ ...l, qty: dir === 0 ? q4(l.qty) : q4(Math.abs(l.qty) * dir) }));
      await checkLines(c, ctx, lines, optsOf(req));
      await c.query(`DELETE FROM stock_adjustment_lines WHERE tenant_id=$1 AND adjustment_id=$2`, [t.id, id]);
      await insertAdjustLines(c, t.id, id, lines);
      const v = await adjustmentValue(c, t.id, id);
      await c.query(`UPDATE stock_adjustments SET reason=$3, lines_count=$4, total_qty=$5, total_value=$6 WHERE tenant_id=$1 AND id=$2`, [t.id, id, b.reason, lines.length, v.qty, v.value]);
      await auditIn(c, { tenantId: t.id, actor: ctx.actor, action: 'stock.adjustment_updated', target: { type: 'adjustment', id, label: doc.code }, after: { lines: lines.length, value: v.value } });
      return { ok: true, value: v.value };
    });
  });

  app.post('/inventory/adjustments/:id/post', { preHandler: need('inventory.adjust') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const ctx = ctxOf(req);
    return withTenant(t.id, async (c) => {
      const doc = await row<any>(c, `SELECT * FROM stock_adjustments WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [t.id, id]);
      if (!doc) throw errors.notFound('Adjustment');
      if (doc.status !== 'draft') throw errors.state(`Adjustment is ${doc.status}`, 'المستند مش مسودة');
      assertCanWrite(req, await warehouseOf(c, t.id, doc.warehouse_id));
      const v = await adjustmentValue(c, t.id, id);
      if (ctx.settings.approval_value > 0 && v.value >= ctx.settings.approval_value && !can(req, 'approval.decide')) {
        await c.query(`UPDATE stock_adjustments SET status='pending', approval_required=true, total_value=$3 WHERE tenant_id=$1 AND id=$2`, [t.id, id, v.value]);
        await auditIn(c, { tenantId: t.id, actor: ctx.actor, action: 'stock.adjustment_submitted', target: { type: 'adjustment', id, label: doc.code }, after: { value: v.value } });
        return { status: 'pending', approval_required: true, value: v.value };
      }
      const posted = await postAdjustment(c, ctx, id, optsOf(req));
      return { status: posted.status, value: num(posted.total_value) };
    });
  });

  app.post('/inventory/adjustments/:id/approve', { preHandler: need('approval.decide') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const ctx = ctxOf(req);
    const b = z.object({ note: optText(300) }).parse(req.body || {});
    return withTenant(t.id, async (c) => {
      const doc = await row<any>(c, `SELECT * FROM stock_adjustments WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [t.id, id]);
      if (!doc) throw errors.notFound('Adjustment');
      if (doc.status !== 'pending') throw errors.state(`Adjustment is ${doc.status}`, 'المستند مش مستني موافقة');
      if (doc.created_by === staff(req).id && !staff(req).isOwner) throw errors.forbidden('You cannot approve your own adjustment');
      await c.query(`UPDATE stock_adjustments SET approved_by=$3, approved_at=now(), decision_note=$4 WHERE tenant_id=$1 AND id=$2`, [t.id, id, staff(req).id, b.note]);
      const posted = await postAdjustment(c, ctx, id, optsOf(req));
      await auditIn(c, { tenantId: t.id, actor: ctx.actor, action: 'stock.adjustment_approved', target: { type: 'adjustment', id, label: doc.code }, after: { value: num(posted.total_value) } });
      return { status: posted.status };
    });
  });

  app.post('/inventory/adjustments/:id/reject', { preHandler: need('approval.decide') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ note: z.string().trim().min(3).max(300) }).parse(req.body || {});
    return withTenant(t.id, async (c) => {
      const doc = await row<any>(c, `SELECT * FROM stock_adjustments WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [t.id, id]);
      if (!doc) throw errors.notFound('Adjustment');
      if (doc.status !== 'pending') throw errors.state(`Adjustment is ${doc.status}`, 'المستند مش مستني موافقة');
      await c.query(`UPDATE stock_adjustments SET status='rejected', approved_by=$3, approved_at=now(), decision_note=$4 WHERE tenant_id=$1 AND id=$2`, [t.id, id, staff(req).id, b.note]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'stock.adjustment_rejected', target: { type: 'adjustment', id, label: doc.code }, after: { note: b.note } });
      return { status: 'rejected' };
    });
  });

  app.post('/inventory/adjustments/:id/cancel', { preHandler: need('inventory.adjust') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const doc = await row<any>(c, `SELECT * FROM stock_adjustments WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [t.id, id]);
      if (!doc) throw errors.notFound('Adjustment');
      if (!['draft', 'pending'].includes(doc.status)) throw errors.state('A posted adjustment cannot be cancelled', 'المستند اتسجل خلاص، اعمل تسوية عكسية');
      await c.query(`UPDATE stock_adjustments SET status='cancelled' WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'stock.adjustment_cancelled', target: { type: 'adjustment', id, label: doc.code } });
      return { status: 'cancelled' };
    });
  });

  /* ================= transfers ================= */
  app.get('/inventory/transfers', { preHandler: need('inventory.view') }, async (req) => {
    const t = tenant(req); const { limit, offset } = page(req.query);
    const f = z.object({ status: z.enum(['draft', 'sent', 'received', 'cancelled', 'all']).default('all'), warehouse_id: z.string().uuid().optional(), q: z.string().trim().max(60).optional() }).parse(req.query || {});
    return withTenant(t.id, async (c) => {
      const ws = (await visibleWarehouses(c, req)).map((w) => w.id);
      const params: any[] = [t.id, ws]; const where = ['d.tenant_id=$1', '(d.from_warehouse_id = ANY($2::uuid[]) OR d.to_warehouse_id = ANY($2::uuid[]))'];
      if (f.status !== 'all') { params.push(f.status); where.push(`d.status=$${params.length}`); }
      if (f.warehouse_id) { params.push(f.warehouse_id); where.push(`(d.from_warehouse_id=$${params.length} OR d.to_warehouse_id=$${params.length})`); }
      if (f.q) { params.push(like(f.q)); where.push(`(d.code ILIKE $${params.length} OR d.note ILIKE $${params.length})`); }
      const cond = `WHERE ${where.join(' AND ')}`;
      const total = (await row<any>(c, `SELECT count(*)::int AS n FROM stock_transfers d ${cond}`, params))!.n;
      const items = await rows<any>(c, `
        SELECT d.id, d.code, d.status, d.note, d.lines_count, d.total_sent, d.total_received, d.created_at, d.sent_at, d.received_at,
               f.name AS from_name, tw.name AS to_name, d.from_warehouse_id, d.to_warehouse_id, su.name AS sent_by_name, ru.name AS received_by_name
          FROM stock_transfers d
          JOIN warehouses f ON f.id=d.from_warehouse_id AND f.tenant_id=d.tenant_id
          JOIN warehouses tw ON tw.id=d.to_warehouse_id AND tw.tenant_id=d.tenant_id
          LEFT JOIN users su ON su.id=d.sent_by AND su.tenant_id=d.tenant_id
          LEFT JOIN users ru ON ru.id=d.received_by AND ru.tenant_id=d.tenant_id
        ${cond} ORDER BY d.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, limit, offset]);
      return { items, total, limit, offset };
    });
  });

  app.get('/inventory/transfers/:id', { preHandler: need('inventory.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const doc = await row<any>(c, `SELECT d.*, f.name AS from_name, tw.name AS to_name, su.name AS sent_by_name, ru.name AS received_by_name, cu.name AS created_by_name
          FROM stock_transfers d
          JOIN warehouses f ON f.id=d.from_warehouse_id AND f.tenant_id=d.tenant_id
          JOIN warehouses tw ON tw.id=d.to_warehouse_id AND tw.tenant_id=d.tenant_id
          LEFT JOIN users su ON su.id=d.sent_by AND su.tenant_id=d.tenant_id
          LEFT JOIN users ru ON ru.id=d.received_by AND ru.tenant_id=d.tenant_id
          LEFT JOIN users cu ON cu.id=d.created_by AND cu.tenant_id=d.tenant_id
         WHERE d.tenant_id=$1 AND d.id=$2`, [t.id, id]);
      if (!doc) throw errors.notFound('Transfer');
      const lines = await rows<any>(c, `
        SELECT l.*, p.name, p.sku, p.image_media_id, v.name AS variant_name, u.symbol AS unit_symbol, u.allows_decimal, p.serial_kind, p.track_expiry,
               b.batch_no, b.expires_on, coalesce(sl.on_hand,0) AS source_on_hand
          FROM stock_transfer_lines l
          JOIN products p ON p.id=l.product_id AND p.tenant_id=l.tenant_id
          JOIN product_variants v ON v.id=l.variant_id AND v.tenant_id=l.tenant_id
          JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id
          LEFT JOIN stock_batches b ON b.id=l.batch_id AND b.tenant_id=l.tenant_id
          LEFT JOIN stock_levels sl ON sl.tenant_id=l.tenant_id AND sl.variant_id=l.variant_id AND sl.warehouse_id=$3
         WHERE l.tenant_id=$1 AND l.transfer_id=$2 ORDER BY l.sort, l.id`, [t.id, id, doc.from_warehouse_id]);
      return { doc, lines: withThumbs(lines) };
    });
  });

  app.post('/inventory/transfers', { preHandler: [need('inventory.transfer'), needModule('warehouses')] }, async (req, reply) => {
    const t = tenant(req); const b = transferBody.parse(req.body); const ctx = ctxOf(req);
    if (b.from_warehouse_id === b.to_warehouse_id) throw errors.validation('Pick two different warehouses', 'اختار مخزنين مختلفين');
    const out = await withTenant(t.id, async (c) => {
      const from = await warehouseOf(c, t.id, b.from_warehouse_id); assertCanWrite(req, from);
      await warehouseOf(c, t.id, b.to_warehouse_id);
      const doc = await createTransfer(c, ctx, { ...b, created_by: staff(req).id }, optsOf(req));
      if (b.send) { const sent = await sendTransfer(c, ctx, doc.id, optsOf(req)); return { id: doc.id, code: doc.code, status: sent.status }; }
      return { id: doc.id, code: doc.code, status: 'draft' };
    });
    reply.code(201); return out;
  });

  app.put('/inventory/transfers/:id', { preHandler: need('inventory.transfer') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const ctx = ctxOf(req);
    const b = z.object({ note: optText(300), lines: z.array(z.object({ variant_id: z.string().uuid(), qty: z.coerce.number().positive().max(1e7), serials: z.array(z.string().trim().min(1).max(64)).max(500).optional(), note: optText(200) })).min(1).max(500) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const doc = await row<any>(c, `SELECT * FROM stock_transfers WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [t.id, id]);
      if (!doc) throw errors.notFound('Transfer');
      if (doc.status !== 'draft') throw errors.state('Only a draft can be edited', 'التحويل اتبعت خلاص');
      assertCanWrite(req, await warehouseOf(c, t.id, doc.from_warehouse_id));
      const info = await checkLines(c, ctx, b.lines.map((l) => ({ variant_id: l.variant_id, qty: l.qty })), optsOf(req));
      await c.query(`DELETE FROM stock_transfer_lines WHERE tenant_id=$1 AND transfer_id=$2`, [t.id, id]);
      let i = 0;
      for (const l of b.lines) {
        const v = info.get(l.variant_id)!;
        await c.query(`INSERT INTO stock_transfer_lines(tenant_id, transfer_id, variant_id, product_id, qty, serials, note, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [t.id, id, v.variant_id, v.product_id, q4(l.qty), l.serials || [], l.note ?? null, i++]);
      }
      await c.query(`UPDATE stock_transfers SET note=$3, lines_count=$4 WHERE tenant_id=$1 AND id=$2`, [t.id, id, b.note, b.lines.length]);
      return { ok: true };
    });
  });

  app.post('/inventory/transfers/:id/send', { preHandler: need('inventory.transfer') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const ctx = ctxOf(req);
    return withTenant(t.id, async (c) => {
      const doc = await row<any>(c, `SELECT from_warehouse_id FROM stock_transfers WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!doc) throw errors.notFound('Transfer');
      assertCanWrite(req, await warehouseOf(c, t.id, doc.from_warehouse_id));
      const r = await sendTransfer(c, ctx, id, optsOf(req));
      return { status: r.status, total_sent: num(r.total_sent) };
    });
  });

  app.post('/inventory/transfers/:id/receive', { preHandler: need('inventory.transfer') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const ctx = ctxOf(req);
    const b = z.object({ lines: z.array(z.object({ line_id: z.string().uuid(), qty_received: z.coerce.number().min(0).max(1e7), serials: z.array(z.string().trim().min(1).max(64)).max(500).optional() })).max(500).default([]) }).parse(req.body || {});
    return withTenant(t.id, async (c) => {
      const doc = await row<any>(c, `SELECT to_warehouse_id FROM stock_transfers WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!doc) throw errors.notFound('Transfer');
      assertCanWrite(req, await warehouseOf(c, t.id, doc.to_warehouse_id));
      const r = await receiveTransfer(c, ctx, id, b.lines, optsOf(req));
      return { status: r.status, total_received: num(r.total_received) };
    });
  });

  app.post('/inventory/transfers/:id/cancel', { preHandler: need('inventory.transfer') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const doc = await row<any>(c, `SELECT * FROM stock_transfers WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [t.id, id]);
      if (!doc) throw errors.notFound('Transfer');
      if (doc.status !== 'draft') throw errors.state('A sent transfer must be received', 'التحويل اتبعت، لازم يتستلم أو يترجع بتحويل عكسي');
      await c.query(`UPDATE stock_transfers SET status='cancelled' WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'stock.transfer_cancelled', target: { type: 'transfer', id, label: doc.code } });
      return { status: 'cancelled' };
    });
  });

  /* ================= counts ================= */
  app.get('/inventory/counts', { preHandler: need('inventory.view') }, async (req) => {
    const t = tenant(req); const { limit, offset } = page(req.query);
    const f = z.object({ status: z.enum(['open', 'posted', 'cancelled', 'all']).default('all'), warehouse_id: z.string().uuid().optional() }).parse(req.query || {});
    return withTenant(t.id, async (c) => {
      const ws = (await visibleWarehouses(c, req)).map((w) => w.id);
      const params: any[] = [t.id, ws]; const where = ['d.tenant_id=$1', 'd.warehouse_id = ANY($2::uuid[])'];
      if (f.status !== 'all') { params.push(f.status); where.push(`d.status=$${params.length}`); }
      if (f.warehouse_id) { params.push(f.warehouse_id); where.push(`d.warehouse_id=$${params.length}`); }
      const cond = `WHERE ${where.join(' AND ')}`;
      const total = (await row<any>(c, `SELECT count(*)::int AS n FROM stock_counts d ${cond}`, params))!.n;
      const items = await rows<any>(c, `
        SELECT d.id, d.code, d.name, d.scope, d.status, d.lines_count, d.counted_lines, d.diff_qty, d.diff_value, d.created_at, d.posted_at,
               w.name AS warehouse_name, cu.name AS created_by_name, pu.name AS posted_by_name,
               (SELECT count(*)::int FROM stock_count_lines l WHERE l.tenant_id=d.tenant_id AND l.count_id=d.id AND l.counted IS NOT NULL) AS done
          FROM stock_counts d JOIN warehouses w ON w.id=d.warehouse_id AND w.tenant_id=d.tenant_id
          LEFT JOIN users cu ON cu.id=d.created_by AND cu.tenant_id=d.tenant_id
          LEFT JOIN users pu ON pu.id=d.posted_by AND pu.tenant_id=d.tenant_id
        ${cond} ORDER BY d.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, limit, offset]);
      return { items, total, limit, offset };
    });
  });

  app.get('/inventory/counts/:id', { preHandler: need('inventory.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const { limit, offset } = page(req.query);
    const f = z.object({ filter: z.enum(['all', 'counted', 'todo', 'diff']).default('all'), q: z.string().trim().max(60).optional() }).parse(req.query || {});
    const showCost = can(req, 'product.cost');
    return withTenant(t.id, async (c) => {
      const doc = await row<any>(c, `SELECT d.*, w.name AS warehouse_name, cu.name AS created_by_name, pu.name AS posted_by_name
          FROM stock_counts d JOIN warehouses w ON w.id=d.warehouse_id AND w.tenant_id=d.tenant_id
          LEFT JOIN users cu ON cu.id=d.created_by AND cu.tenant_id=d.tenant_id
          LEFT JOIN users pu ON pu.id=d.posted_by AND pu.tenant_id=d.tenant_id
         WHERE d.tenant_id=$1 AND d.id=$2`, [t.id, id]);
      if (!doc) throw errors.notFound('Count');
      const params: any[] = [t.id, id, doc.warehouse_id];
      const where = ['l.tenant_id=$1', 'l.count_id=$2'];
      if (f.filter === 'counted') where.push('l.counted IS NOT NULL');
      if (f.filter === 'todo') where.push('l.counted IS NULL');
      if (f.filter === 'diff') where.push(`l.counted IS NOT NULL AND l.counted <> coalesce(cur.on_hand, 0)`);
      if (f.q) { params.push(like(f.q), codeVariants(normalizeCode(f.q))); where.push(`(p.name ILIKE $${params.length - 1} OR p.sku ILIKE $${params.length - 1} OR EXISTS (SELECT 1 FROM barcodes bc WHERE bc.variant_id=l.variant_id AND bc.tenant_id=l.tenant_id AND bc.code = ANY($${params.length}::text[])))`); }
      const from = `FROM stock_count_lines l
        JOIN products p ON p.id=l.product_id AND p.tenant_id=l.tenant_id
        JOIN product_variants v ON v.id=l.variant_id AND v.tenant_id=l.tenant_id
        JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id
        LEFT JOIN stock_levels cur ON cur.tenant_id=l.tenant_id AND cur.variant_id=l.variant_id AND cur.warehouse_id=$3
        WHERE ${where.join(' AND ')}`;
      const total = (await row<any>(c, `SELECT count(*)::int AS n ${from}`, params))!.n;
      const lines = await rows<any>(c, `
        SELECT l.id, l.variant_id, l.expected, l.counted, l.note, l.counted_at, p.name, p.sku, p.image_media_id, v.name AS variant_name,
               u.symbol AS unit_symbol, u.allows_decimal, coalesce(cur.on_hand,0) AS on_hand ${showCost ? ', l.unit_cost' : ''}
          ${from} ORDER BY p.name, v.sort LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, limit, offset]);
      const sum = await row<any>(c, `SELECT count(*)::int AS lines, count(l.counted)::int AS counted,
               coalesce(sum(CASE WHEN l.counted IS NOT NULL THEN l.counted - coalesce(cur.on_hand,0) END),0) AS diff_qty,
               coalesce(sum(CASE WHEN l.counted IS NOT NULL THEN (l.counted - coalesce(cur.on_hand,0)) * coalesce(l.unit_cost,0) END),0) AS diff_value
          FROM stock_count_lines l LEFT JOIN stock_levels cur ON cur.tenant_id=l.tenant_id AND cur.variant_id=l.variant_id AND cur.warehouse_id=$3
         WHERE l.tenant_id=$1 AND l.count_id=$2`, [t.id, id, doc.warehouse_id]);
      return { doc, lines: withThumbs(lines), total, limit, offset, summary: sum };
    });
  });

  app.post('/inventory/counts', { preHandler: need('inventory.count') }, async (req, reply) => {
    const t = tenant(req);
    const b = z.object({ warehouse_id: z.string().uuid(), name: optText(80), scope: z.enum(['full', 'category', 'brand', 'selection']).default('full'), scope_id: z.string().uuid().nullish(), variant_ids: z.array(z.string().uuid()).max(2000).optional() }).parse(req.body);
    if ((b.scope === 'category' || b.scope === 'brand') && !b.scope_id) throw errors.validation('Pick a category or brand', 'اختار التصنيف أو الماركة');
    if (b.scope === 'selection' && !b.variant_ids?.length) throw errors.validation('Pick the items to count', 'اختار الأصناف');
    const out = await withTenant(t.id, async (c) => {
      const w = await warehouseOf(c, t.id, b.warehouse_id); assertCanWrite(req, w);
      if (await row(c, `SELECT 1 FROM stock_counts WHERE tenant_id=$1 AND warehouse_id=$2 AND status='open'`, [t.id, b.warehouse_id])) throw errors.conflict('A count is already open for this warehouse', `فيه جرد مفتوح على «${w.name}» — اقفله الأول`);
      const code = await nextCode(c, t.id, 'count', 'CNT');
      const doc = await row<any>(c, `INSERT INTO stock_counts(tenant_id, code, warehouse_id, name, scope, scope_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [t.id, code, b.warehouse_id, b.name, b.scope, b.scope_id ?? null, staff(req).id]);
      const n = await buildCountLines(c, t.id, doc.id, b.warehouse_id, b);
      if (!n) throw errors.validation('No items match this scope', 'مفيش أصناف في النطاق ده');
      await c.query(`UPDATE stock_counts SET lines_count=$3 WHERE tenant_id=$1 AND id=$2`, [t.id, doc.id, n]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'stock.count_opened', target: { type: 'count', id: doc.id, label: code }, after: { warehouse: w.name, scope: b.scope, lines: n } });
      return { id: doc.id, code, lines: n };
    });
    reply.code(201); return out;
  });

  /** Enter counted quantities — one by one from a phone, or in bulk from the sheet. */
  app.put('/inventory/counts/:id/lines', { preHandler: need('inventory.count') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ lines: z.array(z.object({ line_id: z.string().uuid().optional(), variant_id: z.string().uuid().optional(), counted: z.coerce.number().min(0).max(1e7).nullable(), note: optText(200) })).min(1).max(1000) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const doc = await row<any>(c, `SELECT * FROM stock_counts WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!doc) throw errors.notFound('Count');
      if (doc.status !== 'open') throw errors.state('Count is closed', 'الجرد مقفول');
      assertCanWrite(req, await warehouseOf(c, t.id, doc.warehouse_id));
      let n = 0;
      for (const l of b.lines) {
        if (!l.line_id && !l.variant_id) continue;
        const r = await c.query(`UPDATE stock_count_lines SET counted=$4::numeric, note=coalesce($5::text, note), counted_by=$6, counted_at=CASE WHEN $4::numeric IS NULL THEN NULL ELSE now() END
           WHERE tenant_id=$1 AND count_id=$2 AND (id=$3::uuid OR variant_id=$7::uuid)`, [t.id, id, l.line_id ?? null, l.counted, l.note, staff(req).id, l.variant_id ?? null]);
        n += r.rowCount || 0;
      }
      const done = (await row<any>(c, `SELECT count(counted)::int AS n FROM stock_count_lines WHERE tenant_id=$1 AND count_id=$2`, [t.id, id]))!.n;
      await c.query(`UPDATE stock_counts SET counted_lines=$3 WHERE tenant_id=$1 AND id=$2`, [t.id, id, done]);
      return { updated: n, counted_lines: done };
    });
  });

  /** Counting with a scanner: scan the barcode, the line goes up by one (or by what you typed). */
  app.post('/inventory/counts/:id/scan', { preHandler: need('inventory.count') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ code: z.string().trim().min(1).max(40), qty: z.coerce.number().min(0).max(1e6).default(1), mode: z.enum(['add', 'set']).default('add') }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const doc = await row<any>(c, `SELECT * FROM stock_counts WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!doc) throw errors.notFound('Count');
      if (doc.status !== 'open') throw errors.state('Count is closed', 'الجرد مقفول');
      const hit = await row<any>(c, `SELECT bc.variant_id, pu.factor FROM barcodes bc LEFT JOIN product_units pu ON pu.id=bc.product_unit_id AND pu.tenant_id=bc.tenant_id
         WHERE bc.tenant_id=$1 AND bc.code = ANY($2::text[]) LIMIT 1`, [t.id, codeVariants(normalizeCode(b.code))]);
      if (!hit) throw errors.notFound('Barcode');
      const qty = q4(b.qty * (hit.factor ? num(hit.factor) : 1));
      const line = await row<any>(c, `SELECT id, counted FROM stock_count_lines WHERE tenant_id=$1 AND count_id=$2 AND variant_id=$3 FOR UPDATE`, [t.id, id, hit.variant_id]);
      if (!line) throw errors.notFound('This item is not in the count sheet');
      const next = b.mode === 'set' ? qty : q4(num(line.counted) + qty);
      await c.query(`UPDATE stock_count_lines SET counted=$3, counted_by=$4, counted_at=now() WHERE tenant_id=$1 AND id=$2`, [t.id, line.id, next, staff(req).id]);
      const view = await row<any>(c, `SELECT l.id, l.variant_id, l.counted, l.expected, p.name, v.name AS variant_name, u.symbol AS unit_symbol, coalesce(cur.on_hand,0) AS on_hand
          FROM stock_count_lines l JOIN products p ON p.id=l.product_id AND p.tenant_id=l.tenant_id
          JOIN product_variants v ON v.id=l.variant_id AND v.tenant_id=l.tenant_id
          JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id
          LEFT JOIN stock_levels cur ON cur.tenant_id=l.tenant_id AND cur.variant_id=l.variant_id AND cur.warehouse_id=$3
         WHERE l.tenant_id=$1 AND l.id=$2`, [t.id, line.id, doc.warehouse_id]);
      return view;
    });
  });

  app.post('/inventory/counts/:id/post', { preHandler: need('inventory.count') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const ctx = ctxOf(req);
    return withTenant(t.id, async (c) => {
      const doc = await row<any>(c, `SELECT warehouse_id FROM stock_counts WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!doc) throw errors.notFound('Count');
      assertCanWrite(req, await warehouseOf(c, t.id, doc.warehouse_id));
      const r = await postCount(c, ctx, id, optsOf(req));
      return { status: r.status, diff_qty: num(r.diff_qty), diff_value: num(r.diff_value) };
    });
  });

  app.post('/inventory/counts/:id/cancel', { preHandler: need('inventory.count') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const doc = await row<any>(c, `SELECT * FROM stock_counts WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [t.id, id]);
      if (!doc) throw errors.notFound('Count');
      if (doc.status !== 'open') throw errors.state('Count is closed', 'الجرد مقفول');
      await c.query(`UPDATE stock_counts SET status='cancelled' WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'stock.count_cancelled', target: { type: 'count', id, label: doc.code } });
      return { status: 'cancelled' };
    });
  });

  app.get('/inventory/counts/:id/sheet.csv', { preHandler: need('inventory.count') }, async (req, reply) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const list = await withTenant(t.id, async (c) => {
      const doc = await row<any>(c, `SELECT code FROM stock_counts WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!doc) throw errors.notFound('Count');
      return rows<any>(c, `SELECT p.sku, p.name, v.name AS variant_name, u.symbol AS unit, l.expected, l.counted,
          (SELECT code FROM barcodes bc WHERE bc.variant_id=l.variant_id AND bc.tenant_id=l.tenant_id AND bc.product_unit_id IS NULL ORDER BY bc.created_at LIMIT 1) AS barcode
          FROM stock_count_lines l JOIN products p ON p.id=l.product_id AND p.tenant_id=l.tenant_id
          JOIN product_variants v ON v.id=l.variant_id AND v.tenant_id=l.tenant_id
          JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id
         WHERE l.tenant_id=$1 AND l.count_id=$2 ORDER BY p.name`, [t.id, id]);
    });
    const head = ['barcode', 'sku', 'name', 'variant', 'unit', 'expected', 'counted'];
    const body = list.map((r) => [r.barcode, r.sku, r.name, r.variant_name, r.unit, r.expected, r.counted].map(csvCell).join(','));
    reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="count-sheet.csv"`);
    return '﻿' + [head.join(','), ...body].join('\r\n');
  });

  /** Upload the filled sheet: match by barcode or SKU, report every row that did not match. */
  app.post('/inventory/counts/:id/import', { preHandler: need('inventory.count') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const text = typeof req.body === 'string' ? req.body : '';
    const table = parseCsv(text);
    if (!table.length) throw errors.validation('The file is empty', 'الملف فاضي');
    const head = table[0].map((h) => h.trim().toLowerCase());
    const iCounted = head.indexOf('counted'), iBarcode = head.indexOf('barcode'), iSku = head.indexOf('sku');
    if (iCounted < 0 || (iBarcode < 0 && iSku < 0)) throw errors.validation('Need a counted column and a barcode or sku column', 'الملف لازم يكون فيه عمود counted وعمود barcode أو sku');
    return withTenant(t.id, async (c) => {
      const doc = await row<any>(c, `SELECT * FROM stock_counts WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!doc) throw errors.notFound('Count');
      if (doc.status !== 'open') throw errors.state('Count is closed', 'الجرد مقفول');
      const problems: { row: number; message: string }[] = [];
      let updated = 0;
      for (let r = 1; r < table.length; r++) {
        const cells = table[r];
        if (!cells.some((x) => x.trim())) continue;
        const raw = (cells[iCounted] || '').trim();
        if (!raw) continue;
        const counted = Number(raw.replace(/[^\d.-]/g, ''));
        if (!Number.isFinite(counted) || counted < 0) { problems.push({ row: r + 1, message: `كمية غير صالحة: ${raw}` }); continue; }
        const barcode = iBarcode >= 0 ? (cells[iBarcode] || '').trim() : '';
        const sku = iSku >= 0 ? (cells[iSku] || '').trim() : '';
        const hit = barcode
          ? await row<any>(c, `SELECT variant_id FROM barcodes WHERE tenant_id=$1 AND code = ANY($2::text[]) LIMIT 1`, [t.id, codeVariants(normalizeCode(barcode))])
          : await row<any>(c, `SELECT v.id AS variant_id FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id WHERE v.tenant_id=$1 AND (lower(v.sku)=lower($2) OR lower(p.sku)=lower($2)) LIMIT 1`, [t.id, sku]);
        if (!hit) { problems.push({ row: r + 1, message: `مش لاقي الصنف: ${barcode || sku}` }); continue; }
        const up = await c.query(`UPDATE stock_count_lines SET counted=$4, counted_by=$5, counted_at=now() WHERE tenant_id=$1 AND count_id=$2 AND variant_id=$3`, [t.id, id, hit.variant_id, counted, staff(req).id]);
        if (up.rowCount) updated++; else problems.push({ row: r + 1, message: `الصنف مش في ورقة الجرد: ${barcode || sku}` });
      }
      const done = (await row<any>(c, `SELECT count(counted)::int AS n FROM stock_count_lines WHERE tenant_id=$1 AND count_id=$2`, [t.id, id]))!.n;
      await c.query(`UPDATE stock_counts SET counted_lines=$3 WHERE tenant_id=$1 AND id=$2`, [t.id, id, done]);
      return { updated, counted_lines: done, problems: problems.slice(0, 100), problem_count: problems.length };
    });
  });

  /* ================= batches & expiry ================= */
  app.get('/inventory/batches', { preHandler: [need('inventory.view'), needModule('batches_expiry')] }, async (req) => {
    const t = tenant(req); const { limit, offset } = page(req.query);
    const f = z.object({ warehouse_id: z.string().uuid().optional(), state: z.enum(['all', 'near', 'expired', 'ok']).default('all'), q: z.string().trim().max(60).optional() }).parse(req.query || {});
    const inv = invSettings(t.settings); const showCost = can(req, 'product.cost');
    return withTenant(t.id, async (c) => {
      const all = (await visibleWarehouses(c, req)).map((w) => w.id);
      const ws = f.warehouse_id ? (all.includes(f.warehouse_id) ? [f.warehouse_id] : []) : all;
      const params: any[] = [t.id, ws];
      const where = ['b.tenant_id=$1', 'b.warehouse_id = ANY($2::uuid[])', 'b.qty > 0'];
      if (f.state === 'near') { params.push(inv.near_expiry_days); where.push(`b.expires_on IS NOT NULL AND b.expires_on >= current_date AND b.expires_on <= current_date + ($${params.length} || ' days')::interval`); }
      else if (f.state === 'expired') where.push(`b.expires_on IS NOT NULL AND b.expires_on < current_date`);
      else if (f.state === 'ok') { params.push(inv.near_expiry_days); where.push(`(b.expires_on IS NULL OR b.expires_on > current_date + ($${params.length} || ' days')::interval)`); }
      if (f.q) { params.push(like(f.q)); where.push(`(p.name ILIKE $${params.length} OR p.sku ILIKE $${params.length} OR b.batch_no ILIKE $${params.length})`); }
      const from = `FROM stock_batches b
        JOIN products p ON p.id=b.product_id AND p.tenant_id=b.tenant_id
        JOIN product_variants v ON v.id=b.variant_id AND v.tenant_id=b.tenant_id
        JOIN warehouses w ON w.id=b.warehouse_id AND w.tenant_id=b.tenant_id
        WHERE ${where.join(' AND ')}`;
      const total = (await row<any>(c, `SELECT count(*)::int AS n ${from}`, params))!.n;
      const items = await rows<any>(c, `
        SELECT b.id, b.batch_no, b.produced_on, b.expires_on, b.qty, b.variant_id, b.warehouse_id, (b.expires_on - current_date) AS days_left,
               p.name, p.sku, p.image_media_id, v.name AS variant_name, w.name AS warehouse_name ${showCost ? ', b.unit_cost' : ''}
          ${from} ORDER BY b.expires_on ASC NULLS LAST, p.name LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, limit, offset]);
      return { items: withThumbs(items), total, limit, offset, near_expiry_days: inv.near_expiry_days };
    });
  });

  /** One click on the expiry screen: write off the selected lots as an 'expired' adjustment. */
  app.post('/inventory/batches/write-off', { preHandler: [need('inventory.adjust'), needModule('batches_expiry')] }, async (req) => {
    const t = tenant(req); const ctx = ctxOf(req);
    const b = z.object({ batch_ids: z.array(z.string().uuid()).min(1).max(200), reason: optText(300) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const batches = await rows<any>(c, `SELECT * FROM stock_batches WHERE tenant_id=$1 AND id = ANY($2::uuid[]) AND qty > 0 FOR UPDATE`, [t.id, b.batch_ids]);
      if (!batches.length) throw errors.notFound('Batches');
      const warehouses = [...new Set(batches.map((x) => x.warehouse_id))];
      if (warehouses.length > 1) throw errors.validation('Pick lots from one warehouse at a time', 'اختار تشغيلات من مخزن واحد في المرة');
      const w = await warehouseOf(c, t.id, warehouses[0]); assertCanWrite(req, w);
      const code = await nextCode(c, t.id, 'adjustment', 'ADJ');
      const doc = await row<any>(c, `INSERT INTO stock_adjustments(tenant_id, code, warehouse_id, kind, reason, created_by, lines_count) VALUES ($1,$2,$3,'expired',$4,$5,$6) RETURNING *`,
        [t.id, code, w.id, b.reason || 'إعدام تشغيلات منتهية', staff(req).id, batches.length]);
      let i = 0, totalQty = 0, totalValue = 0;
      for (const bt of batches) {
        const qty = num(bt.qty);
        await c.query(`INSERT INTO stock_adjustment_lines(tenant_id, adjustment_id, variant_id, product_id, qty, unit_cost, batch_no, expires_on, note, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [t.id, doc.id, bt.variant_id, bt.product_id, -qty, bt.unit_cost, bt.batch_no, bt.expires_on, `تشغيلة ${bt.batch_no || ''}`.trim(), i++]);
        // the lot itself is emptied here; postAdjustment's FEFO would otherwise pick a different one
        await c.query(`UPDATE stock_batches SET qty = 0 WHERE tenant_id=$1 AND id=$2`, [t.id, bt.id]);
        totalQty += qty; totalValue += qty * num(bt.unit_cost);
        await applyMove(c, ctx, { warehouseId: w.id, variantId: bt.variant_id, productId: bt.product_id, qty: -qty, reason: 'expired', unitCost: bt.unit_cost === null ? null : num(bt.unit_cost), docType: 'adjustment', docId: doc.id, docCode: code, batchId: bt.id, note: bt.batch_no ? `تشغيلة ${bt.batch_no}` : null });
      }
      await c.query(`UPDATE stock_adjustments SET status='posted', posted_by=$3, posted_at=now(), total_qty=$4, total_value=$5 WHERE tenant_id=$1 AND id=$2`, [t.id, doc.id, staff(req).id, q4(-totalQty), q4(totalValue)]);
      await auditIn(c, { tenantId: t.id, actor: ctx.actor, action: 'stock.expired_written_off', target: { type: 'adjustment', id: doc.id, label: code }, after: { lots: batches.length, qty: q4(totalQty), value: q4(totalValue) } });
      return { id: doc.id, code, lots: batches.length, qty: q4(totalQty), value: q4(totalValue) };
    });
  });

  /* ================= serials ================= */
  app.get('/inventory/serials', { preHandler: [need('inventory.view'), needModule('serials')] }, async (req) => {
    const t = tenant(req); const { limit, offset } = page(req.query);
    const f = z.object({ q: z.string().trim().max(64).optional(), status: z.enum(['in_stock', 'reserved', 'in_transit', 'sold', 'returned', 'scrapped', 'all']).default('all'), warehouse_id: z.string().uuid().optional(), variant_id: z.string().uuid().optional() }).parse(req.query || {});
    return withTenant(t.id, async (c) => {
      const params: any[] = [t.id]; const where = ['s.tenant_id=$1'];
      if (f.status !== 'all') { params.push(f.status); where.push(`s.status=$${params.length}`); }
      if (f.warehouse_id) { params.push(f.warehouse_id); where.push(`s.warehouse_id=$${params.length}`); }
      if (f.variant_id) { params.push(f.variant_id); where.push(`s.variant_id=$${params.length}`); }
      if (f.q) { params.push(like(f.q)); where.push(`(s.serial ILIKE $${params.length} OR p.name ILIKE $${params.length} OR p.sku ILIKE $${params.length})`); }
      const from = `FROM stock_serials s
        JOIN products p ON p.id=s.product_id AND p.tenant_id=s.tenant_id
        JOIN product_variants v ON v.id=s.variant_id AND v.tenant_id=s.tenant_id
        LEFT JOIN warehouses w ON w.id=s.warehouse_id AND w.tenant_id=s.tenant_id
        WHERE ${where.join(' AND ')}`;
      const total = (await row<any>(c, `SELECT count(*)::int AS n ${from}`, params))!.n;
      const items = await rows<any>(c, `SELECT s.id, s.serial, s.kind, s.status, s.received_at, s.sold_at, s.note, s.variant_id,
               p.name, p.sku, v.name AS variant_name, w.name AS warehouse_name ${from} ORDER BY s.received_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, limit, offset]);
      return { items, total, limit, offset };
    });
  });

  /** Follow one piece: where it came in, where it moved, where it is now. */
  app.get('/inventory/serials/:id', { preHandler: [need('inventory.view'), needModule('serials')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const s = await row<any>(c, `SELECT s.*, p.name, p.sku, v.name AS variant_name, w.name AS warehouse_name, b.batch_no, b.expires_on
          FROM stock_serials s JOIN products p ON p.id=s.product_id AND p.tenant_id=s.tenant_id
          JOIN product_variants v ON v.id=s.variant_id AND v.tenant_id=s.tenant_id
          LEFT JOIN warehouses w ON w.id=s.warehouse_id AND w.tenant_id=s.tenant_id
          LEFT JOIN stock_batches b ON b.id=s.batch_id AND b.tenant_id=s.tenant_id
         WHERE s.tenant_id=$1 AND s.id=$2`, [t.id, id]);
      if (!s) throw errors.notFound('Serial');
      const moves = await rows<any>(c, `SELECT m.id, m.at, m.qty, m.reason, m.doc_code, m.actor_label, w.name AS warehouse_name
          FROM stock_moves m JOIN warehouses w ON w.id=m.warehouse_id AND w.tenant_id=m.tenant_id
         WHERE m.tenant_id=$1 AND m.serial_id=$2 ORDER BY m.at DESC, m.id DESC LIMIT 50`, [t.id, id]);
      return { serial: s, moves };
    });
  });
}

async function insertAdjustLines(c: PoolClient, tenantId: string, docId: string, lines: any[]) {
  let i = 0;
  for (const l of lines) {
    const v = await row<any>(c, `SELECT product_id FROM product_variants WHERE tenant_id=$1 AND id=$2`, [tenantId, l.variant_id]);
    await c.query(`INSERT INTO stock_adjustment_lines(tenant_id, adjustment_id, variant_id, product_id, qty, unit_cost, batch_no, produced_on, expires_on, serials, note, sort)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [tenantId, docId, l.variant_id, v!.product_id, l.qty, l.unit_cost ?? null, l.batch_no ?? null, l.produced_on ?? null, l.expires_on ?? null, l.serials || [], l.note ?? null, i++]);
  }
}
