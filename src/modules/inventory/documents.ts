import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { auditIn } from '../../platform/audit';
import {
  AdjustKind, Ctx, KIND_DIRECTION, VariantInfo, allocateFefo, applyMove, assertStockable, issueSerials,
  itemLabel, nextCode, normalizeSerials, num, q4, receiveBatch, receiveSerials, syncReserved, variantInfo,
} from './service';

/**
 * The three documents that move stock: adjustments (in/out with a reason), transfers (out of one warehouse,
 * into another) and counts (set the shelf to what you counted). Each one posts through applyMove() so the
 * ledger, the balance, the lots and the serials always agree.
 */

export type LineIn = { variant_id: string; qty: number; unit_cost?: number | null; batch_no?: string | null; produced_on?: string | null; expires_on?: string | null; serials?: string[]; note?: string | null };

/** Loads and checks the variants of a document's lines once, so posting never half-fails on a bad row. */
export async function checkLines(c: PoolClient, ctx: Ctx, lines: LineIn[], opts: { modules: Set<string> }): Promise<Map<string, VariantInfo>> {
  if (!lines.length) throw errors.validation('Add at least one item', 'ضيف صنف واحد على الأقل');
  const info = await variantInfo(c, ctx.tenantId, [...new Set(lines.map((l) => l.variant_id))]);
  for (const l of lines) {
    const v = assertStockable(info.get(l.variant_id), 'Item');
    if (!v.allows_decimal && !Number.isInteger(q4(l.qty))) throw errors.validation('Whole numbers only', `«${itemLabel(v)}» بيتباع بالقطعة، الكمية لازم تكون رقم صحيح`);
    if (v.track_expiry && !opts.modules.has('batches_expiry')) throw errors.moduleOff('batches_expiry');
    if (v.serial_kind !== 'none' && !opts.modules.has('serials')) throw errors.moduleOff('serials');
  }
  return info;
}

/** A serialised item moves piece by piece: the count of serials is the quantity, no exceptions. */
function checkSerials(v: VariantInfo, qty: number, serials: string[]) {
  if (v.serial_kind === 'none') {
    if (serials.length) throw errors.validation('This product does not use serials', `«${itemLabel(v)}» مش متابَع بالسيريال`);
    return;
  }
  if (serials.length !== Math.abs(q4(qty))) throw errors.validation('Serial count must equal the quantity', `«${itemLabel(v)}»: عدد الأرقام التسلسلية (${serials.length}) لازم يساوي الكمية (${Math.abs(q4(qty))})`);
}

/* ================= adjustments ================= */

/** Creates an adjustment document (draft). The kind decides the direction, so the client sends plain quantities. */
export async function createAdjustment(c: PoolClient, ctx: Ctx, input: { warehouse_id: string; kind: AdjustKind; reason?: string | null; lines: LineIn[]; created_by?: string | null }, opts: { modules: Set<string> }): Promise<{ id: string; code: string; lines: LineIn[] }> {
  const dir = KIND_DIRECTION[input.kind];
  const lines = input.lines.map((l) => ({ ...l, qty: dir === 0 ? q4(l.qty) : q4(Math.abs(l.qty) * dir) }));
  await checkLines(c, ctx, lines, opts);
  const code = await nextCode(c, ctx.tenantId, 'adjustment', 'ADJ');
  const doc = await row<any>(c, `INSERT INTO stock_adjustments(tenant_id, code, warehouse_id, kind, reason, created_by, lines_count) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, code, input.warehouse_id, input.kind, input.reason ?? null, input.created_by ?? null, lines.length]);
  let i = 0;
  for (const l of lines) {
    const v = await row<any>(c, `SELECT product_id FROM product_variants WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, l.variant_id]);
    await c.query(`INSERT INTO stock_adjustment_lines(tenant_id, adjustment_id, variant_id, product_id, qty, unit_cost, batch_no, produced_on, expires_on, serials, note, sort)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [ctx.tenantId, doc!.id, l.variant_id, v!.product_id, l.qty, l.unit_cost ?? null, l.batch_no ?? null, l.produced_on ?? null, l.expires_on ?? null, l.serials || [], l.note ?? null, i++]);
  }
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'stock.adjustment_created', target: { type: 'adjustment', id: doc!.id, label: code }, after: { kind: input.kind, lines: lines.length } });
  return { id: doc!.id, code, lines };
}

/** Creates a transfer document (draft). */
export async function createTransfer(c: PoolClient, ctx: Ctx, input: { from_warehouse_id: string; to_warehouse_id: string; note?: string | null; lines: { variant_id: string; qty: number; serials?: string[]; note?: string | null }[]; created_by?: string | null }, opts: { modules: Set<string> }): Promise<{ id: string; code: string }> {
  const info = await checkLines(c, ctx, input.lines.map((l) => ({ variant_id: l.variant_id, qty: l.qty })), opts);
  const code = await nextCode(c, ctx.tenantId, 'transfer', 'TRF');
  const doc = await row<any>(c, `INSERT INTO stock_transfers(tenant_id, code, from_warehouse_id, to_warehouse_id, note, created_by, lines_count) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, code, input.from_warehouse_id, input.to_warehouse_id, input.note ?? null, input.created_by ?? null, input.lines.length]);
  let i = 0;
  for (const l of input.lines) {
    const v = info.get(l.variant_id)!;
    await c.query(`INSERT INTO stock_transfer_lines(tenant_id, transfer_id, variant_id, product_id, qty, serials, note, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [ctx.tenantId, doc!.id, v.variant_id, v.product_id, q4(l.qty), l.serials || [], l.note ?? null, i++]);
  }
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'stock.transfer_created', target: { type: 'transfer', id: doc!.id, label: code }, after: { lines: input.lines.length } });
  return { id: doc!.id, code };
}

/** Posts a saved adjustment: writes the lots, the serials and one ledger move per allocation. */
export async function postAdjustment(c: PoolClient, ctx: Ctx, id: string, opts: { modules: Set<string>; userId: string }): Promise<any> {
  const doc = await row<any>(c, `SELECT * FROM stock_adjustments WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, id]);
  if (!doc) throw errors.notFound('Adjustment');
  if (!['draft', 'pending'].includes(doc.status)) throw errors.state(`Adjustment is ${doc.status}`, 'المستند اتقفل خلاص');
  const lines = await rows<any>(c, `SELECT * FROM stock_adjustment_lines WHERE tenant_id=$1 AND adjustment_id=$2 ORDER BY sort, id`, [ctx.tenantId, id]);
  const info = await checkLines(c, ctx, lines.map((l) => ({ variant_id: l.variant_id, qty: num(l.qty) })), opts);
  const kind = doc.kind as AdjustKind;
  const reason = kind === 'opening' ? 'opening' : kind === 'receive' ? 'receive' : kind === 'found' ? 'found' : kind === 'correction' ? 'correction' : kind;
  let totalQty = 0, totalValue = 0;

  for (const l of lines) {
    const v = info.get(l.variant_id)!;
    const qty = num(l.qty);
    const serials = normalizeSerials(l.serials);
    checkSerials(v, qty, serials);
    const common = { warehouseId: doc.warehouse_id, variantId: v.variant_id, productId: v.product_id, reason: reason as any, docType: 'adjustment' as const, docId: doc.id, docCode: doc.code, note: l.note };

    if (qty > 0) {
      const cost = l.unit_cost === null ? (v.cost ?? null) : num(l.unit_cost);
      let batchId: string | null = null;
      if (v.track_expiry) {
        if (!l.batch_no && !l.expires_on) throw errors.validation('Batch or expiry date required', `«${itemLabel(v)}» متابَع بالصلاحية: اكتب رقم التشغيلة أو تاريخ الانتهاء`);
        batchId = await receiveBatch(c, ctx.tenantId, { warehouseId: doc.warehouse_id, variantId: v.variant_id, productId: v.product_id }, { batch_no: l.batch_no, produced_on: l.produced_on, expires_on: l.expires_on }, qty, cost);
      }
      const serialIds = serials.length ? await receiveSerials(c, ctx.tenantId, { warehouseId: doc.warehouse_id, variantId: v.variant_id, productId: v.product_id }, v, serials, batchId, cost) : [];
      if (serialIds.length) {
        for (const sid of serialIds) { const r = await applyMove(c, ctx, { ...common, qty: 1, unitCost: cost, batchId, serialId: sid }); totalValue += Math.abs(num(r.unitCost)); }
      } else {
        const r = await applyMove(c, ctx, { ...common, qty, unitCost: cost, batchId });
        totalValue += Math.abs(qty * num(r.unitCost));
      }
    } else {
      const out = serials.length ? await issueSerials(c, ctx.tenantId, doc.warehouse_id, v, serials, 'scrapped') : [];
      if (out.length) {
        for (const s of out) {
          const r = await applyMove(c, ctx, { ...common, qty: -1, unitCost: s.unit_cost, batchId: s.batch_id, serialId: s.id, note: `${l.note || ''}${l.note ? ' · ' : ''}${s.serial}`.trim() || null });
          if (s.batch_id) await c.query(`UPDATE stock_batches SET qty = greatest(qty - 1, 0) WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, s.batch_id]);
          totalValue += Math.abs(num(r.unitCost));
        }
      } else {
        for (const a of await allocateFefo(c, ctx.tenantId, doc.warehouse_id, v, -qty)) {
          const r = await applyMove(c, ctx, { ...common, qty: -a.qty, unitCost: a.unitCost, batchId: a.batchId, note: a.batchNo || a.expiresOn ? `${l.note ? l.note + ' · ' : ''}${a.batchNo || ''}${a.expiresOn ? ` ⌛${a.expiresOn}` : ''}`.trim() : l.note });
          totalValue += Math.abs(a.qty * num(r.unitCost));
        }
      }
    }
    totalQty += qty;
    await syncReserved(c, ctx.tenantId, doc.warehouse_id, v.variant_id);
  }

  const posted = await row<any>(c, `UPDATE stock_adjustments SET status='posted', posted_by=$3, posted_at=now(), total_qty=$4, total_value=$5, lines_count=$6 WHERE tenant_id=$1 AND id=$2 RETURNING *`,
    [ctx.tenantId, id, opts.userId, q4(totalQty), q4(totalValue), lines.length]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'stock.adjustment_posted', target: { type: 'adjustment', id, label: doc.code }, after: { kind: doc.kind, lines: lines.length, qty: q4(totalQty), value: q4(totalValue) } });
  return posted;
}

/** Value of a draft, used to decide whether a manager has to sign it off. */
export async function adjustmentValue(c: PoolClient, tenantId: string, id: string): Promise<{ qty: number; value: number; lines: number }> {
  const r = await row<any>(c, `
    SELECT count(*)::int AS lines, coalesce(sum(l.qty),0) AS qty,
           coalesce(sum(abs(l.qty) * coalesce(l.unit_cost, lv.avg_cost, v.cost, 0)),0) AS value
      FROM stock_adjustment_lines l
      JOIN stock_adjustments d ON d.id=l.adjustment_id AND d.tenant_id=l.tenant_id
      JOIN product_variants v ON v.id=l.variant_id AND v.tenant_id=l.tenant_id
      LEFT JOIN stock_levels lv ON lv.tenant_id=l.tenant_id AND lv.variant_id=l.variant_id AND lv.warehouse_id=d.warehouse_id
     WHERE l.tenant_id=$1 AND l.adjustment_id=$2`, [tenantId, id]);
  return { qty: num(r!.qty), value: num(r!.value), lines: r!.lines };
}

/* ================= transfers ================= */

/** Sends a transfer: stock leaves the source now and shows as "incoming" at the destination. */
export async function sendTransfer(c: PoolClient, ctx: Ctx, id: string, opts: { modules: Set<string>; userId: string }): Promise<any> {
  const doc = await row<any>(c, `SELECT * FROM stock_transfers WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, id]);
  if (!doc) throw errors.notFound('Transfer');
  if (doc.status !== 'draft') throw errors.state(`Transfer is ${doc.status}`, 'التحويل اتبعت خلاص');
  const lines = await rows<any>(c, `SELECT * FROM stock_transfer_lines WHERE tenant_id=$1 AND transfer_id=$2 ORDER BY sort, id`, [ctx.tenantId, id]);
  const info = await checkLines(c, ctx, lines.map((l) => ({ variant_id: l.variant_id, qty: num(l.qty) })), opts);
  let total = 0;

  for (const l of lines) {
    const v = info.get(l.variant_id)!;
    const qty = num(l.qty);
    const serials = normalizeSerials(l.serials);
    checkSerials(v, qty, serials);
    const common = { warehouseId: doc.from_warehouse_id, variantId: v.variant_id, productId: v.product_id, reason: 'transfer_out' as const, docType: 'transfer' as const, docId: doc.id, docCode: doc.code, note: l.note };
    let unitCost: number | null = null;
    if (serials.length) {
      for (const s of await issueSerials(c, ctx.tenantId, doc.from_warehouse_id, v, serials, 'in_transit')) {
        const r = await applyMove(c, ctx, { ...common, qty: -1, batchId: s.batch_id, serialId: s.id });
        if (s.batch_id) await c.query(`UPDATE stock_batches SET qty = greatest(qty - 1, 0) WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, s.batch_id]);
        unitCost = r.unitCost;
      }
    } else {
      for (const a of await allocateFefo(c, ctx.tenantId, doc.from_warehouse_id, v, qty, l.batch_id)) {
        const r = await applyMove(c, ctx, { ...common, qty: -a.qty, batchId: a.batchId });
        unitCost = r.unitCost ?? a.unitCost;
        if (a.batchId) await c.query(`UPDATE stock_transfer_lines SET batch_id=$3 WHERE tenant_id=$1 AND id=$2 AND batch_id IS NULL`, [ctx.tenantId, l.id, a.batchId]);
      }
    }
    await c.query(`UPDATE stock_transfer_lines SET qty_sent=$3, unit_cost=coalesce(unit_cost,$4) WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, l.id, qty, unitCost]);
    await c.query(`INSERT INTO stock_levels(tenant_id, warehouse_id, variant_id, product_id) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [ctx.tenantId, doc.to_warehouse_id, v.variant_id, v.product_id]);
    await c.query(`UPDATE stock_levels SET incoming = incoming + $4 WHERE tenant_id=$1 AND warehouse_id=$2 AND variant_id=$3`, [ctx.tenantId, doc.to_warehouse_id, v.variant_id, qty]);
    await syncReserved(c, ctx.tenantId, doc.from_warehouse_id, v.variant_id);
    total += qty;
  }
  const sent = await row<any>(c, `UPDATE stock_transfers SET status='sent', sent_by=$3, sent_at=now(), total_sent=$4, lines_count=$5 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, opts.userId, q4(total), lines.length]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'stock.transfer_sent', target: { type: 'transfer', id, label: doc.code }, after: { lines: lines.length, qty: q4(total) } });
  return sent;
}

/**
 * Receives a transfer. Anything that left the source but never arrived stays visible as a shortage on the
 * line — the ledger already says the goods left, so the difference is a real loss, not a rounding error.
 */
export async function receiveTransfer(c: PoolClient, ctx: Ctx, id: string, received: { line_id: string; qty_received: number; serials?: string[] }[], opts: { modules: Set<string>; userId: string }): Promise<any> {
  const doc = await row<any>(c, `SELECT * FROM stock_transfers WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, id]);
  if (!doc) throw errors.notFound('Transfer');
  if (doc.status !== 'sent') throw errors.state(`Transfer is ${doc.status}`, 'التحويل مش في الطريق');
  const lines = await rows<any>(c, `SELECT * FROM stock_transfer_lines WHERE tenant_id=$1 AND transfer_id=$2 ORDER BY sort, id`, [ctx.tenantId, id]);
  const byId = new Map(lines.map((l) => [l.id, l]));
  const info = await variantInfo(c, ctx.tenantId, lines.map((l) => l.variant_id));
  let total = 0, missing = 0;

  for (const r of received) {
    const l = byId.get(r.line_id);
    if (!l) throw errors.notFound('Transfer line');
    const v = info.get(l.variant_id)!;
    const sent = num(l.qty_sent);
    const qty = q4(r.qty_received);
    if (qty < 0 || qty > sent) throw errors.validation('Received quantity is out of range', `«${itemLabel(v)}»: المستلم لازم يكون بين 0 و ${sent}`);
    const serials = normalizeSerials(r.serials?.length ? r.serials : l.serials);
    if (v.serial_kind !== 'none' && serials.length !== qty) throw errors.validation('Serial count must equal the received quantity', `«${itemLabel(v)}»: اختَر ${qty} رقم تسلسلي`);
    const common = { warehouseId: doc.to_warehouse_id, variantId: v.variant_id, productId: v.product_id, reason: 'transfer_in' as const, docType: 'transfer' as const, docId: doc.id, docCode: doc.code, note: l.note };

    if (qty > 0) {
      let batchId: string | null = null;
      if (v.track_expiry && l.batch_id) {
        const src = await row<any>(c, `SELECT batch_no, produced_on, expires_on FROM stock_batches WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, l.batch_id]);
        if (src) batchId = await receiveBatch(c, ctx.tenantId, { warehouseId: doc.to_warehouse_id, variantId: v.variant_id, productId: v.product_id }, src, qty, l.unit_cost === null ? null : num(l.unit_cost));
      }
      if (serials.length) {
        const ids = await receiveSerials(c, ctx.tenantId, { warehouseId: doc.to_warehouse_id, variantId: v.variant_id, productId: v.product_id }, v, serials, batchId, l.unit_cost === null ? null : num(l.unit_cost));
        for (const sid of ids) await applyMove(c, ctx, { ...common, qty: 1, unitCost: l.unit_cost === null ? null : num(l.unit_cost), batchId, serialId: sid });
      } else {
        await applyMove(c, ctx, { ...common, qty, unitCost: l.unit_cost === null ? null : num(l.unit_cost), batchId });
      }
    }
    // pieces that never arrived leave the transit state so they are not stuck forever
    if (v.serial_kind !== 'none' && qty < sent) {
      const lost = normalizeSerials(l.serials).filter((s) => !serials.some((x) => x.toUpperCase() === s.toUpperCase()));
      for (const s of lost) await c.query(`UPDATE stock_serials SET status='scrapped', warehouse_id=NULL, note=coalesce(note,'') || $3 WHERE tenant_id=$1 AND upper(serial)=upper($2)`, [ctx.tenantId, s, ` ناقص في التحويل ${doc.code}`]);
    }
    await c.query(`UPDATE stock_transfer_lines SET qty_received=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, l.id, qty]);
    await c.query(`UPDATE stock_levels SET incoming = greatest(incoming - $4, 0) WHERE tenant_id=$1 AND warehouse_id=$2 AND variant_id=$3`, [ctx.tenantId, doc.to_warehouse_id, v.variant_id, sent]);
    await syncReserved(c, ctx.tenantId, doc.to_warehouse_id, v.variant_id);
    total += qty; missing += sent - qty;
  }
  // lines nobody touched count as fully received: the driver delivered the box as it was sent
  for (const l of lines.filter((x) => !received.some((r) => r.line_id === x.id))) {
    const v = info.get(l.variant_id)!;
    const sent = num(l.qty_sent);
    if (sent > 0) {
      let batchId: string | null = null;
      if (v.track_expiry && l.batch_id) {
        const src = await row<any>(c, `SELECT batch_no, produced_on, expires_on FROM stock_batches WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, l.batch_id]);
        if (src) batchId = await receiveBatch(c, ctx.tenantId, { warehouseId: doc.to_warehouse_id, variantId: v.variant_id, productId: v.product_id }, src, sent, l.unit_cost === null ? null : num(l.unit_cost));
      }
      const serials = normalizeSerials(l.serials);
      if (serials.length) {
        const ids = await receiveSerials(c, ctx.tenantId, { warehouseId: doc.to_warehouse_id, variantId: v.variant_id, productId: v.product_id }, v, serials, batchId, l.unit_cost === null ? null : num(l.unit_cost));
        for (const sid of ids) await applyMove(c, ctx, { warehouseId: doc.to_warehouse_id, variantId: v.variant_id, productId: v.product_id, qty: 1, reason: 'transfer_in', docType: 'transfer', docId: doc.id, docCode: doc.code, unitCost: l.unit_cost === null ? null : num(l.unit_cost), batchId, serialId: sid, note: l.note });
      } else {
        await applyMove(c, ctx, { warehouseId: doc.to_warehouse_id, variantId: v.variant_id, productId: v.product_id, qty: sent, reason: 'transfer_in', docType: 'transfer', docId: doc.id, docCode: doc.code, unitCost: l.unit_cost === null ? null : num(l.unit_cost), batchId, note: l.note });
      }
      await c.query(`UPDATE stock_transfer_lines SET qty_received=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, l.id, sent]);
      await c.query(`UPDATE stock_levels SET incoming = greatest(incoming - $4, 0) WHERE tenant_id=$1 AND warehouse_id=$2 AND variant_id=$3`, [ctx.tenantId, doc.to_warehouse_id, v.variant_id, sent]);
      total += sent;
    }
  }
  const out = await row<any>(c, `UPDATE stock_transfers SET status='received', received_by=$3, received_at=now(), total_received=$4 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, opts.userId, q4(total)]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'stock.transfer_received', target: { type: 'transfer', id, label: doc.code }, after: { received: q4(total), missing: q4(missing) } });
  return out;
}

/* ================= counts ================= */

/** Builds the count sheet: a snapshot of what the system thinks is on the shelf right now. */
export async function buildCountLines(c: PoolClient, tenantId: string, countId: string, warehouseId: string, scope: { scope: string; scope_id?: string | null; variant_ids?: string[] }): Promise<number> {
  const params: any[] = [tenantId, countId, warehouseId];
  let filter = '';
  if (scope.scope === 'category') { params.push(scope.scope_id); filter = `AND (p.category_id=$4 OR p.category_id IN (SELECT id FROM categories WHERE parent_id=$4 AND tenant_id=p.tenant_id))`; }
  else if (scope.scope === 'brand') { params.push(scope.scope_id); filter = `AND p.brand_id=$4`; }
  else if (scope.scope === 'selection') { params.push(scope.variant_ids || []); filter = `AND v.id = ANY($4::uuid[])`; }
  const r = await c.query(`
    INSERT INTO stock_count_lines(tenant_id, count_id, variant_id, product_id, expected, unit_cost)
    SELECT $1, $2, v.id, p.id, coalesce(l.on_hand, 0), coalesce(l.avg_cost, v.cost)
      FROM product_variants v
      JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
      LEFT JOIN stock_levels l ON l.tenant_id=v.tenant_id AND l.variant_id=v.id AND l.warehouse_id=$3
     WHERE v.tenant_id=$1 AND v.status='active' AND p.status='active' AND p.kind='product' AND p.track_inventory ${filter}
     ON CONFLICT DO NOTHING`, params);
  return r.rowCount || 0;
}

/**
 * Posts a count. The difference is measured against the balance at this moment, not against the snapshot the
 * sheet was printed with, so a sale that happened mid-count is never silently erased.
 */
export async function postCount(c: PoolClient, ctx: Ctx, id: string, opts: { modules: Set<string>; userId: string }): Promise<any> {
  const doc = await row<any>(c, `SELECT * FROM stock_counts WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, id]);
  if (!doc) throw errors.notFound('Count');
  if (doc.status !== 'open') throw errors.state(`Count is ${doc.status}`, 'الجرد مقفول');
  const lines = await rows<any>(c, `SELECT * FROM stock_count_lines WHERE tenant_id=$1 AND count_id=$2 AND counted IS NOT NULL`, [ctx.tenantId, id]);
  if (!lines.length) throw errors.validation('Nothing counted yet', 'مفيش أصناف اتجردت لسه');
  const info = await variantInfo(c, ctx.tenantId, lines.map((l) => l.variant_id));
  let diffQty = 0, diffValue = 0, changed = 0;

  for (const l of lines) {
    const v = info.get(l.variant_id);
    if (!v) continue;
    const counted = num(l.counted);
    const lvl = await row<any>(c, `SELECT on_hand FROM stock_levels WHERE tenant_id=$1 AND warehouse_id=$2 AND variant_id=$3 FOR UPDATE`, [ctx.tenantId, doc.warehouse_id, l.variant_id]);
    const onHand = num(lvl?.on_hand);
    const delta = q4(counted - onHand);
    if (!delta) continue;
    const r = await applyMove(c, ctx, {
      warehouseId: doc.warehouse_id, variantId: v.variant_id, productId: v.product_id, qty: delta, reason: 'count',
      docType: 'count', docId: doc.id, docCode: doc.code, note: l.note, unitCost: l.unit_cost === null ? null : num(l.unit_cost),
    });
    // a count is the truth for the whole shelf: with lots, the oldest ones absorb a shortage, a surplus opens an unnamed lot
    if (v.track_expiry) {
      if (delta < 0) { try { await allocateFefo(c, ctx.tenantId, doc.warehouse_id, v, -delta); } catch { /* lots already short: the count row is still the record */ } }
      else await receiveBatch(c, ctx.tenantId, { warehouseId: doc.warehouse_id, variantId: v.variant_id, productId: v.product_id }, { batch_no: `${doc.code}`, expires_on: null }, delta, r.unitCost);
    }
    diffQty += delta; diffValue += delta * num(r.unitCost); changed++;
  }
  await c.query(`UPDATE stock_levels SET last_counted_at=now() WHERE tenant_id=$1 AND warehouse_id=$2 AND variant_id = ANY($3::uuid[])`, [ctx.tenantId, doc.warehouse_id, lines.map((l) => l.variant_id)]);
  const out = await row<any>(c, `UPDATE stock_counts SET status='posted', posted_by=$3, posted_at=now(), diff_qty=$4, diff_value=$5, counted_lines=$6 WHERE tenant_id=$1 AND id=$2 RETURNING *`,
    [ctx.tenantId, id, opts.userId, q4(diffQty), q4(diffValue), lines.length]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'stock.count_posted', target: { type: 'count', id, label: doc.code }, after: { counted: lines.length, changed, diff_qty: q4(diffQty), diff_value: q4(diffValue) } });
  return out;
}
