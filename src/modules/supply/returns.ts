import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { auditIn } from '../../platform/audit';
import { allocateFefo, applyMove, assertStockable, issueSerials, itemLabel, normalizeSerials, num, q4, syncReserved, variantInfo } from '../inventory/service';
import { nextCode } from '../inventory/service';
import { m2 } from '../pos/service';
import { PoCtx } from './purchasing';
import { moveSupplierBalance } from './service';

/**
 * Sending goods back to the supplier — the other direction of M8's receiving, and the piece it was missing.
 *
 * A return is not a write-off: the goods leave the shelf with a reason that names the supplier, and the
 * money comes off what the shop owes them. Both happen in one transaction, because a shop that took stock
 * off the shelf without taking the debt off the account would be wrong in two books at once.
 */

export type ReturnLineIn = { variant_id: string; qty: number; unit_cost?: number | null; serials?: string[]; note?: string | null };

export async function createReturn(
  c: PoolClient, ctx: PoCtx,
  input: { supplier_id: string; warehouse_id: string; purchase_order_id?: string | null; reason: string; lines: ReturnLineIn[] },
): Promise<any> {
  const sup = await row<any>(c, `SELECT id, name FROM suppliers WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, input.supplier_id]);
  if (!sup) throw errors.notFound('Supplier');
  const wh = await row<any>(c, `SELECT id FROM warehouses WHERE tenant_id=$1 AND id=$2 AND status='active'`, [ctx.tenantId, input.warehouse_id]);
  if (!wh) throw errors.notFound('Warehouse');
  if (!input.lines?.length) throw errors.validation('Add at least one item', 'ضيف صنف واحد على الأقل');

  const code = await nextCode(c, ctx.tenantId, 'supplier_return', 'SRT');
  const doc = await row<any>(c, `
    INSERT INTO supplier_returns(tenant_id, code, supplier_id, warehouse_id, purchase_order_id, reason, created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [ctx.tenantId, code, input.supplier_id, wh.id, input.purchase_order_id ?? null, input.reason.trim(), ctx.userId]);

  const info = await variantInfo(c, ctx.tenantId, [...new Set(input.lines.map((l) => l.variant_id))]);
  let i = 0;
  for (const l of input.lines) {
    const v = assertStockable(info.get(l.variant_id), 'Item');
    const qty = q4(l.qty);
    if (qty <= 0) throw errors.validation('Quantity must be positive', `«${itemLabel(v)}»: الكمية لازم تكون أكبر من صفر`);
    // what it was last bought from this supplier for is what it goes back at, unless somebody says otherwise
    const known = await row<any>(c, `SELECT coalesce(last_cost, cost) AS cost FROM supplier_products WHERE tenant_id=$1 AND supplier_id=$2 AND variant_id=$3`,
      [ctx.tenantId, input.supplier_id, v.variant_id]);
    const lvl = await row<any>(c, `SELECT avg_cost FROM stock_levels WHERE tenant_id=$1 AND warehouse_id=$2 AND variant_id=$3`, [ctx.tenantId, wh.id, v.variant_id]);
    const cost = l.unit_cost !== undefined && l.unit_cost !== null ? q4(Math.max(0, Number(l.unit_cost))) : num(known?.cost ?? lvl?.avg_cost ?? v.cost ?? 0);
    await c.query(`INSERT INTO supplier_return_lines(tenant_id, return_id, variant_id, product_id, name, qty, unit_cost, serials, note, sort)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [ctx.tenantId, doc!.id, v.variant_id, v.product_id, itemLabel(v), qty, cost, normalizeSerials(l.serials), l.note ?? null, i++]);
  }
  await recalcReturn(c, ctx.tenantId, doc!.id);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'supplier_return.created', target: { type: 'supplier_return', id: doc!.id, label: code }, after: { supplier: sup.name, lines: input.lines.length } });
  return doc;
}

export async function recalcReturn(c: PoolClient, tenantId: string, id: string): Promise<number> {
  const r = await row<any>(c, `SELECT count(*)::int AS n, coalesce(sum(qty * unit_cost), 0) AS total FROM supplier_return_lines WHERE tenant_id=$1 AND return_id=$2`, [tenantId, id]);
  const total = m2(num(r!.total));
  await c.query(`UPDATE supplier_returns SET lines_count=$3, total=$4 WHERE tenant_id=$1 AND id=$2`, [tenantId, id, r!.n, total]);
  return total;
}

/** The goods go, and the debt goes with them — one transaction, or neither. */
export async function sendReturn(c: PoolClient, ctx: PoCtx, id: string): Promise<any> {
  const doc = await row<any>(c, `SELECT * FROM supplier_returns WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, id]);
  if (!doc) throw errors.notFound('Return');
  if (doc.status !== 'draft') throw errors.state(`Return is ${doc.status}`, 'المرتجع ده اتبعت خلاص');
  const lines = await rows<any>(c, `SELECT * FROM supplier_return_lines WHERE tenant_id=$1 AND return_id=$2 ORDER BY sort, id`, [ctx.tenantId, id]);
  if (!lines.length) throw errors.validation('Add at least one item', 'ضيف صنف واحد على الأقل');
  const info = await variantInfo(c, ctx.tenantId, lines.map((l) => l.variant_id));
  const moveCtx = { tenantId: ctx.tenantId, actor: ctx.actor, settings: ctx.inv };
  let value = 0;

  for (const l of lines) {
    const v = assertStockable(info.get(l.variant_id), 'Item');
    const qty = num(l.qty);
    const serials = normalizeSerials(l.serials);
    if (v.serial_kind !== 'none' && serials.length !== qty) {
      throw errors.validation('Serial count must equal the quantity', `«${itemLabel(v)}»: عدد الأرقام التسلسلية (${serials.length}) لازم يساوي الكمية (${qty})`);
    }
    const common = { warehouseId: doc.warehouse_id, variantId: v.variant_id, productId: v.product_id, reason: 'purchase_return' as const, docType: 'purchase_return' as const, docId: doc.id, docCode: doc.code, note: l.note };
    if (serials.length) {
      for (const s of await issueSerials(c, ctx.tenantId, doc.warehouse_id, v, serials, 'returned')) {
        await applyMove(c, moveCtx, { ...common, qty: -1, unitCost: s.unit_cost, batchId: s.batch_id, serialId: s.id, note: s.serial });
        if (s.batch_id) await c.query(`UPDATE stock_batches SET qty = greatest(qty - 1, 0) WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, s.batch_id]);
      }
    } else if (v.track_expiry) {
      for (const a of await allocateFefo(c, ctx.tenantId, doc.warehouse_id, v, qty)) {
        await applyMove(c, moveCtx, { ...common, qty: -a.qty, unitCost: a.unitCost, batchId: a.batchId });
      }
    } else {
      await applyMove(c, moveCtx, { ...common, qty: -qty, unitCost: num(l.unit_cost) });
    }
    await syncReserved(c, ctx.tenantId, doc.warehouse_id, v.variant_id);
    value = m2(value + qty * num(l.unit_cost));
  }

  const moved = await moveSupplierBalance(c, ctx, doc.supplier_id, { kind: 'return', amount: -value, purchaseOrderId: doc.purchase_order_id, note: `${doc.code} — ${doc.reason}` });
  const next = await row<any>(c, `UPDATE supplier_returns SET status='sent', sent_at=now(), total=$3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, value]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'supplier_return.sent', target: { type: 'supplier_return', id, label: doc.code }, after: { value, balance: moved.balance } });
  return { ...next, balance: moved.balance };
}

export async function returnView(c: PoolClient, tenantId: string, id: string): Promise<any> {
  const doc = await row<any>(c, `
    SELECT r.*, s.name AS supplier_name, w.name AS warehouse_name, p.code AS po_code, u.name AS created_by_name
      FROM supplier_returns r
      JOIN suppliers s ON s.id=r.supplier_id AND s.tenant_id=r.tenant_id
      LEFT JOIN warehouses w ON w.id=r.warehouse_id AND w.tenant_id=r.tenant_id
      LEFT JOIN purchase_orders p ON p.id=r.purchase_order_id AND p.tenant_id=r.tenant_id
      LEFT JOIN users u ON u.id=r.created_by AND u.tenant_id=r.tenant_id
     WHERE r.tenant_id=$1 AND r.id=$2`, [tenantId, id]);
  if (!doc) throw errors.notFound('Return');
  return { doc, lines: await rows<any>(c, `SELECT * FROM supplier_return_lines WHERE tenant_id=$1 AND return_id=$2 ORDER BY sort, id`, [tenantId, id]) };
}
