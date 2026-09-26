import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, like, optText, page, phone as phoneSchema } from '../../platform/http';
import { auditIn } from '../../platform/audit';
import { need, needAny, needModule, staff, tenant } from '../../platform/auth';
import { invSettings, num, q4 } from '../inventory/service';
import { m2 } from '../pos/service';
import { addMovement } from '../pos/shifts';
import { PoCtx, ReceiveIn, answerPo, cancelPo, closePo, createPo, receivePo, savePoLines, sendPo } from './purchasing';
import { PO_STATUSES, SupplyCtx, moveSupplierBalance, nextSupplierCode, poView, recalcPo, suggestions } from './service';
import { onSupplierPayment } from './hooks';
import { createReturn, returnView, sendReturn } from './returns';

/**
 * The shop's side of buying: who it buys from, what it owes them, and the orders it sends.
 *
 * Everything that changes money or stock goes through the engines that already own those things —
 * `moveSupplierBalance()` for the account and the M3 stock engine for the goods — so this file is the door,
 * not the arithmetic.
 */

function supplyCtx(req: FastifyRequest): SupplyCtx {
  const t = tenant(req), s = staff(req);
  return { tenantId: t.id, actor: actorOf(req), userId: s.id, userLabel: s.name };
}
function poCtx(req: FastifyRequest): PoCtx {
  const t = tenant(req);
  return { ...supplyCtx(req), modules: t.modules, inv: invSettings(t.settings) };
}

const supplierIn = z.object({
  name: z.string().trim().min(2).max(120),
  phone: phoneSchema,
  email: z.string().trim().email().max(160).nullish().or(z.literal('').transform(() => null)),
  contact_name: optText(80),
  address: optText(300),
  note: optText(500),
  tags: z.array(z.string().trim().min(1).max(24)).max(12).default([]),
  terms: z.enum(['cash', 'credit']).default('cash'),
  credit_days: z.coerce.number().int().min(0).max(365).default(0),
  credit_limit: z.coerce.number().min(0).max(1e9).default(0),
  lead_time_days: z.coerce.number().int().min(0).max(365).default(0),
  min_order: z.coerce.number().min(0).max(1e9).default(0),
  status: z.enum(['active', 'inactive']).default('active'),
});

export async function supplyRoutes(app: FastifyInstance) {
  /* ================= suppliers ================= */

  app.get('/suppliers', { preHandler: [need('supplier.view'), needModule('suppliers')] }, async (req) => {
    const t = tenant(req);
    const q = z.object({ q: optText(80), status: z.enum(['active', 'inactive']).nullish(), owed: z.coerce.boolean().nullish() }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    return withTenant(t.id, async (c) => {
      const where = `tenant_id=$1 AND ($2::text IS NULL OR lower(name) LIKE lower($2) OR code ILIKE $2 OR phone LIKE $2)
                     AND ($3::text IS NULL OR status=$3) AND ($4::bool IS NOT TRUE OR balance <> 0)`;
      const args = [t.id, like(q.q), q.status ?? null, q.owed ?? null];
      const items = await rows<any>(c, `SELECT * FROM suppliers WHERE ${where} ORDER BY name LIMIT $5 OFFSET $6`, [...args, limit, offset]);
      const total = await row<any>(c, `SELECT count(*)::int AS n, coalesce(sum(balance), 0) AS owed FROM suppliers WHERE ${where}`, args);
      return { items, total: total!.n, owed: num(total!.owed), limit, offset };
    });
  });

  app.post('/suppliers', { preHandler: [need('supplier.manage'), needModule('suppliers')] }, async (req, reply) => {
    const b = supplierIn.parse(req.body);
    const t = tenant(req);
    const out = await withTenant(t.id, async (c) => {
      const code = await nextSupplierCode(c, t.id);
      const r = await row<any>(c, `
        INSERT INTO suppliers(tenant_id, code, name, phone, email, contact_name, address, note, tags, terms, credit_days, credit_limit, lead_time_days, min_order, status, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
        [t.id, code, b.name, b.phone, b.email ?? null, b.contact_name, b.address, b.note, b.tags, b.terms, b.credit_days, b.credit_limit, b.lead_time_days, b.min_order, b.status, staff(req).id]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'supplier.created', target: { type: 'supplier', id: r!.id, label: code }, after: { name: b.name, terms: b.terms } });
      return r;
    });
    reply.code(201);
    return out;
  });

  app.get('/suppliers/:id', { preHandler: [need('supplier.view'), needModule('suppliers')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const s = await row<any>(c, `SELECT * FROM suppliers WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!s) throw errors.notFound('Supplier');
      return {
        supplier: s,
        reps: await rows<any>(c, `SELECT * FROM supplier_reps WHERE tenant_id=$1 AND supplier_id=$2 ORDER BY is_primary DESC, name`, [t.id, id]),
        ledger: await rows<any>(c, `SELECT * FROM supplier_ledger WHERE tenant_id=$1 AND supplier_id=$2 ORDER BY at DESC, id DESC LIMIT 60`, [t.id, id]),
        orders: await rows<any>(c, `SELECT id, code, status, total, confirmed_total, received_total, expected_on, sent_at, created_at
                                      FROM purchase_orders WHERE tenant_id=$1 AND supplier_id=$2 ORDER BY created_at DESC LIMIT 20`, [t.id, id]),
        items: await rows<any>(c, `
          SELECT sp.*, coalesce(v.name, p.name) AS variant_name, p.name AS product_name, coalesce(v.sku, p.sku) AS sku
            FROM supplier_products sp
            JOIN product_variants v ON v.id=sp.variant_id AND v.tenant_id=sp.tenant_id
            JOIN products p ON p.id=sp.product_id AND p.tenant_id=sp.tenant_id
           WHERE sp.tenant_id=$1 AND sp.supplier_id=$2 ORDER BY p.name LIMIT 200`, [t.id, id]),
      };
    });
  });

  app.patch('/suppliers/:id', { preHandler: [need('supplier.manage'), needModule('suppliers')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = supplierIn.partial().parse(req.body);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const cur = await row<any>(c, `SELECT * FROM suppliers WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!cur) throw errors.notFound('Supplier');
      const next = await row<any>(c, `
        UPDATE suppliers SET name=coalesce($3,name), phone=$4, email=$5, contact_name=$6, address=$7, note=$8,
          tags=coalesce($9,tags), terms=coalesce($10,terms), credit_days=coalesce($11,credit_days), credit_limit=coalesce($12,credit_limit),
          lead_time_days=coalesce($13,lead_time_days), min_order=coalesce($14,min_order), status=coalesce($15,status)
         WHERE tenant_id=$1 AND id=$2 RETURNING *`,
        [t.id, id, b.name ?? null, b.phone !== undefined ? b.phone : cur.phone, b.email !== undefined ? b.email : cur.email,
         b.contact_name !== undefined ? b.contact_name : cur.contact_name, b.address !== undefined ? b.address : cur.address,
         b.note !== undefined ? b.note : cur.note, b.tags ?? null, b.terms ?? null, b.credit_days ?? null, b.credit_limit ?? null,
         b.lead_time_days ?? null, b.min_order ?? null, b.status ?? null]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'supplier.updated', target: { type: 'supplier', id, label: cur.code }, before: { name: cur.name, status: cur.status, terms: cur.terms }, after: { name: next!.name, status: next!.status, terms: next!.terms } });
      return next;
    });
  });

  /* ---------------- their own people ---------------- */

  app.post('/suppliers/:id/reps', { preHandler: [need('supplier.manage'), needModule('suppliers')] }, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({ name: z.string().trim().min(2).max(80), phone: phoneSchema, title: optText(60), note: optText(200), is_primary: z.boolean().default(false) }).parse(req.body);
    const t = tenant(req);
    const out = await withTenant(t.id, async (c) => {
      const sup = await row<any>(c, `SELECT id, code FROM suppliers WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!sup) throw errors.notFound('Supplier');
      if (b.is_primary) await c.query(`UPDATE supplier_reps SET is_primary=false WHERE tenant_id=$1 AND supplier_id=$2`, [t.id, id]);
      const r = await row<any>(c, `INSERT INTO supplier_reps(tenant_id, supplier_id, name, phone, title, note, is_primary) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [t.id, id, b.name, b.phone, b.title, b.note, b.is_primary]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'supplier.rep_added', target: { type: 'supplier', id, label: sup.code }, after: { name: b.name } });
      return r;
    });
    reply.code(201);
    return out;
  });

  app.delete('/suppliers/:id/reps/:repId', { preHandler: [need('supplier.manage'), needModule('suppliers')] }, async (req) => {
    const p = z.object({ id: z.string().uuid(), repId: z.string().uuid() }).parse(req.params);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const r = await row<any>(c, `DELETE FROM supplier_reps WHERE tenant_id=$1 AND supplier_id=$2 AND id=$3 RETURNING name`, [t.id, p.id, p.repId]);
      if (!r) throw errors.notFound('Rep');
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'supplier.rep_removed', target: { type: 'supplier', id: p.id }, before: { name: r.name } });
      return { ok: true };
    });
  });

  /* ---------------- what they sell us ---------------- */

  app.put('/suppliers/:id/items', { preHandler: [need('supplier.manage'), needModule('suppliers')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({
      items: z.array(z.object({
        variant_id: z.string().uuid(),
        supplier_sku: optText(60),
        cost: z.coerce.number().min(0).max(1e9).nullish(),
        pack_size: z.coerce.number().positive().max(1e6).default(1),
        lead_time_days: z.coerce.number().int().min(0).max(365).nullish(),
        is_preferred: z.boolean().default(false),
      })).max(500),
    }).parse(req.body);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const sup = await row<any>(c, `SELECT id, code FROM suppliers WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!sup) throw errors.notFound('Supplier');
      const keep = b.items.map((x) => x.variant_id);
      await c.query(`DELETE FROM supplier_products WHERE tenant_id=$1 AND supplier_id=$2 AND NOT (variant_id = ANY($3::uuid[]))`, [t.id, id, keep]);
      for (const x of b.items) {
        const v = await row<any>(c, `SELECT id, product_id FROM product_variants WHERE tenant_id=$1 AND id=$2`, [t.id, x.variant_id]);
        if (!v) throw errors.notFound('Item');
        // one preferred supplier per item: naming a new one steps the old one down
        if (x.is_preferred) await c.query(`UPDATE supplier_products SET is_preferred=false WHERE tenant_id=$1 AND variant_id=$2 AND supplier_id <> $3`, [t.id, x.variant_id, id]);
        await c.query(`
          INSERT INTO supplier_products(tenant_id, supplier_id, variant_id, product_id, supplier_sku, cost, pack_size, lead_time_days, is_preferred)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
          ON CONFLICT (tenant_id, supplier_id, variant_id) DO UPDATE SET supplier_sku=EXCLUDED.supplier_sku, cost=EXCLUDED.cost,
            pack_size=EXCLUDED.pack_size, lead_time_days=EXCLUDED.lead_time_days, is_preferred=EXCLUDED.is_preferred`,
          [t.id, id, x.variant_id, v.product_id, x.supplier_sku, x.cost ?? null, x.pack_size, x.lead_time_days ?? null, x.is_preferred]);
      }
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'supplier.items_updated', target: { type: 'supplier', id, label: sup.code }, after: { items: b.items.length } });
      return { items: b.items.length };
    });
  });

  /* ---------------- the account ---------------- */

  app.get('/suppliers/:id/ledger', { preHandler: [need('supplier.view'), needModule('suppliers')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const { limit, offset } = page(req.query);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const items = await rows<any>(c, `
        SELECT l.*, p.code AS po_code FROM supplier_ledger l
          LEFT JOIN purchase_orders p ON p.id=l.purchase_order_id AND p.tenant_id=l.tenant_id
         WHERE l.tenant_id=$1 AND l.supplier_id=$2 ORDER BY l.at DESC, l.id DESC LIMIT $3 OFFSET $4`, [t.id, id, limit, offset]);
      const n = await row<any>(c, `SELECT count(*)::int AS n FROM supplier_ledger WHERE tenant_id=$1 AND supplier_id=$2`, [t.id, id]);
      return { items, total: n!.n, limit, offset };
    });
  });

  /** Money out. Cash taken from an open drawer leaves the drawer too — in the same transaction, or not at all. */
  app.post('/suppliers/:id/payments', { preHandler: [need('supplier.manage'), needModule('suppliers')] }, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({
      amount: z.coerce.number().positive().max(1e9),
      method: z.enum(['cash', 'card', 'wallet', 'transfer', 'cheque']).default('cash'),
      reference: optText(60),
      note: optText(200),
      from_drawer: z.boolean().default(false),
      purchase_order_id: z.string().uuid().nullish(),
    }).parse(req.body);
    const t = tenant(req); const s = staff(req);
    const out = await withTenant(t.id, async (c) => {
      const ctx = supplyCtx(req);
      const moved = await moveSupplierBalance(c, ctx, id, {
        kind: 'payment', amount: -m2(b.amount), method: b.method, reference: b.reference, note: b.note, purchaseOrderId: b.purchase_order_id ?? null,
      });
      // the drawer is the payer's own open one, looked up here — a browser never gets to name somebody else's
      if (b.from_drawer && b.method === 'cash') {
        const sh = await row<any>(c, `SELECT id FROM shifts WHERE tenant_id=$1 AND user_id=$2 AND status='open'`, [t.id, s.id]);
        if (!sh) throw errors.state('No open drawer', 'مفيش وردية مفتوحة باسمك عشان الفلوس تطلع منها');
        const sup = await row<any>(c, `SELECT name FROM suppliers WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
        await addMovement(c, { tenantId: t.id, actor: ctx.actor, userId: s.id, userLabel: s.name }, {
          shift_id: sh.id, kind: 'expense', amount: m2(b.amount), reason: `سداد لمورد: ${sup?.name || ''}${b.reference ? ` · ${b.reference}` : ''}`.trim(),
        });
      }
      await auditIn(c, { tenantId: t.id, actor: ctx.actor, action: 'supplier.paid', target: { type: 'supplier', id }, after: { amount: m2(b.amount), method: b.method, balance: moved.balance } });
      await onSupplierPayment(c, t.id, { supplierId: id, amount: m2(b.amount), balance: moved.balance, method: b.method, reference: b.reference });
      return moved;
    });
    reply.code(201);
    return { balance: out.balance, entry: out.entry };
  });

  /** Anything else that moves the account: an opening balance, a credit note, a correction with a reason. */
  app.post('/suppliers/:id/entries', { preHandler: [need('supplier.manage'), needModule('suppliers')] }, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({
      kind: z.enum(['opening', 'return', 'adjustment']),
      amount: z.coerce.number().max(1e9).min(-1e9),
      note: z.string().trim().min(2).max(200),
      reference: optText(60),
    }).parse(req.body);
    if (!b.amount) throw errors.validation('Amount must not be zero', 'المبلغ لازم يكون أكبر من صفر');
    const t = tenant(req);
    const out = await withTenant(t.id, async (c) => {
      const moved = await moveSupplierBalance(c, supplyCtx(req), id, { kind: b.kind, amount: m2(b.amount), note: b.note, reference: b.reference });
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'supplier.entry', target: { type: 'supplier', id }, after: { kind: b.kind, amount: m2(b.amount), balance: moved.balance, note: b.note } });
      return moved;
    });
    reply.code(201);
    return { balance: out.balance, entry: out.entry };
  });

  /* ================= purchase orders ================= */

  app.get('/purchase-suggestions', { preHandler: [needAny('purchase.request', 'inventory.view'), needModule('purchasing')] }, async (req) => {
    const q = z.object({ warehouse_id: z.string().uuid().nullish(), supplier_id: z.string().uuid().nullish(), limit: z.coerce.number().int().min(1).max(300).default(100) }).parse(req.query || {});
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({ items: await suggestions(c, t.id, { warehouseId: q.warehouse_id ?? null, supplierId: q.supplier_id ?? null, limit: q.limit }) }));
  });

  app.get('/purchase-orders', { preHandler: [need('supplier.view'), needModule('purchasing')] }, async (req) => {
    const q = z.object({ status: z.enum(PO_STATUSES).nullish(), supplier_id: z.string().uuid().nullish(), open: z.coerce.boolean().nullish() }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const where = `p.tenant_id=$1 AND ($2::text IS NULL OR p.status=$2) AND ($3::uuid IS NULL OR p.supplier_id=$3)
                     AND ($4::bool IS NOT TRUE OR p.status IN ('draft','sent','confirmed','receiving'))`;
      const args = [t.id, q.status ?? null, q.supplier_id ?? null, q.open ?? null];
      const items = await rows<any>(c, `
        SELECT p.id, p.code, p.status, p.total, p.confirmed_total, p.received_total, p.lines_count, p.expected_on,
               p.sent_at, p.responded_at, p.created_at, s.name AS supplier_name, w.name AS warehouse_name
          FROM purchase_orders p
          JOIN suppliers s ON s.id=p.supplier_id AND s.tenant_id=p.tenant_id
          LEFT JOIN warehouses w ON w.id=p.warehouse_id AND w.tenant_id=p.tenant_id
         WHERE ${where} ORDER BY p.created_at DESC LIMIT $5 OFFSET $6`, [...args, limit, offset]);
      const n = await row<any>(c, `SELECT count(*)::int AS n FROM purchase_orders p WHERE ${where}`, args);
      return { items, total: n!.n, limit, offset };
    });
  });

  app.post('/purchase-orders', { preHandler: [need('purchase.request'), needModule('purchasing')] }, async (req, reply) => {
    const b = z.object({
      supplier_id: z.string().uuid(),
      warehouse_id: z.string().uuid(),
      branch_id: z.string().uuid().nullish(),
      expected_on: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
      note: optText(500),
      lines: z.array(z.object({
        variant_id: z.string().uuid(),
        qty: z.coerce.number().positive().max(1e6),
        unit_cost: z.coerce.number().min(0).max(1e9).nullish(),
        supplier_sku: optText(60),
        note: optText(200),
      })).min(1).max(300),
    }).parse(req.body);
    const t = tenant(req);
    const out = await withTenant(t.id, async (c) => {
      const po = await createPo(c, poCtx(req), b);
      return poView(c, t.id, po.id, { events: true });
    });
    reply.code(201);
    return out;
  });

  app.get('/purchase-orders/:id', { preHandler: [need('supplier.view'), needModule('purchasing')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const t = tenant(req);
    return withTenant(t.id, (c) => poView(c, t.id, id, { events: true }));
  });

  app.put('/purchase-orders/:id/lines', { preHandler: [need('purchase.request'), needModule('purchasing')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({
      expected_on: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
      note: optText(500),
      lines: z.array(z.object({
        variant_id: z.string().uuid(),
        qty: z.coerce.number().positive().max(1e6),
        unit_cost: z.coerce.number().min(0).max(1e9).nullish(),
        supplier_sku: optText(60),
        note: optText(200),
      })).min(1).max(300),
    }).parse(req.body);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      await c.query(`UPDATE purchase_orders SET expected_on=$3, note=$4 WHERE tenant_id=$1 AND id=$2 AND status='draft'`, [t.id, id, b.expected_on ?? null, b.note]);
      await savePoLines(c, poCtx(req), id, b.lines);
      return poView(c, t.id, id, { events: true });
    });
  });

  /** Sends it, and hands back the link once — the shop can copy it if WhatsApp is not connected. */
  app.post('/purchase-orders/:id/send', { preHandler: [need('purchase.request'), needModule('purchasing')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({ note: optText(500), resend: z.boolean().default(false) }).parse(req.body || {});
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const r = await sendPo(c, poCtx(req), id, b);
      return { ...(await poView(c, t.id, id, { events: true })), link: r.link, messaged: r.messaged };
    });
  });

  app.post('/purchase-orders/:id/receive', { preHandler: [need('purchase.request'), needModule('purchasing')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({
      reference: optText(60),
      note: optText(300),
      bill: z.boolean().default(true),
      lines: z.array(z.object({
        line_id: z.string().uuid(),
        qty: z.coerce.number().min(0).max(1e6),
        unit_cost: z.coerce.number().min(0).max(1e9).nullish(),
        batch_no: optText(60),
        produced_on: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
        expires_on: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
        serials: z.array(z.string().trim().min(1).max(64)).max(500).default([]),
      })).min(1).max(300),
    }).parse(req.body) as ReceiveIn;
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const r = await receivePo(c, poCtx(req), id, b);
      return { ...(await poView(c, t.id, id, { events: true })), received_value: r.value, items: r.items };
    });
  });

  app.post('/purchase-orders/:id/cancel', { preHandler: [need('purchase.approve'), needModule('purchasing')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({ reason: z.string().trim().min(2).max(200) }).parse(req.body || {});
    const t = tenant(req);
    return withTenant(t.id, async (c) => { await cancelPo(c, poCtx(req), id, b.reason); return poView(c, t.id, id, { events: true }); });
  });

  app.post('/purchase-orders/:id/close', { preHandler: [need('purchase.approve'), needModule('purchasing')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({ reason: z.string().trim().min(2).max(200) }).parse(req.body || {});
    const t = tenant(req);
    return withTenant(t.id, async (c) => { await closePo(c, poCtx(req), id, b.reason); return poView(c, t.id, id, { events: true }); });
  });

  /* ================= sending goods back ================= */

  app.get('/supplier-returns', { preHandler: [need('supplier.view'), needModule('purchasing')] }, async (req) => {
    const q = z.object({ supplier_id: z.string().uuid().nullish(), status: z.enum(['draft', 'sent', 'cancelled']).nullish() }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const where = `r.tenant_id=$1 AND ($2::uuid IS NULL OR r.supplier_id=$2) AND ($3::text IS NULL OR r.status=$3)`;
      const args = [t.id, q.supplier_id ?? null, q.status ?? null];
      const items = await rows<any>(c, `
        SELECT r.*, s.name AS supplier_name FROM supplier_returns r
          JOIN suppliers s ON s.id=r.supplier_id AND s.tenant_id=r.tenant_id
         WHERE ${where} ORDER BY r.created_at DESC LIMIT $4 OFFSET $5`, [...args, limit, offset]);
      const n = await row<any>(c, `SELECT count(*)::int AS n FROM supplier_returns r WHERE ${where}`, args);
      return { items, total: n!.n, limit, offset };
    });
  });

  app.post('/supplier-returns', { preHandler: [need('purchase.request'), needModule('purchasing')] }, async (req, reply) => {
    const b = z.object({
      supplier_id: z.string().uuid(), warehouse_id: z.string().uuid(), purchase_order_id: z.string().uuid().nullish(),
      reason: z.string().trim().min(2).max(300),
      lines: z.array(z.object({
        variant_id: z.string().uuid(), qty: z.coerce.number().positive().max(1e6),
        unit_cost: z.coerce.number().min(0).max(1e9).nullish(),
        serials: z.array(z.string().trim().min(1).max(64)).max(500).default([]), note: optText(200),
      })).min(1).max(300),
    }).parse(req.body);
    const t = tenant(req);
    const out = await withTenant(t.id, async (c) => {
      const doc = await createReturn(c, poCtx(req), b);
      return returnView(c, t.id, doc.id);
    });
    reply.code(201);
    return out;
  });

  app.get('/supplier-returns/:id', { preHandler: [need('supplier.view'), needModule('purchasing')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const t = tenant(req);
    return withTenant(t.id, (c) => returnView(c, t.id, id));
  });

  /** Sending it: the goods leave the shelf and the debt comes off the supplier, in one transaction. */
  app.post('/supplier-returns/:id/send', { preHandler: [need('purchase.approve'), needModule('purchasing')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const t = tenant(req);
    return withTenant(t.id, async (c) => { await sendReturn(c, poCtx(req), id); return returnView(c, t.id, id); });
  });

  /** The shop answering on the supplier's behalf — the phone call they made instead of opening the link. */
  app.post('/purchase-orders/:id/answer', { preHandler: [need('purchase.request'), needModule('purchasing')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({
      action: z.enum(['confirm', 'amend', 'decline']),
      note: optText(500),
      lines: z.array(z.object({ id: z.string().uuid(), qty_confirmed: z.coerce.number().min(0).max(1e6), note: optText(200) })).max(300).default([]),
    }).parse(req.body);
    const t = tenant(req); const s = staff(req);
    return withTenant(t.id, async (c) => {
      await answerPo(c, t.id, id, b, { label: `${s.name} (بالتليفون)`, ip: req.ip });
      await recalcPo(c, t.id, id);
      return poView(c, t.id, id, { events: true });
    });
  });
}
