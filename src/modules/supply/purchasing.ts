import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { auditIn } from '../../platform/audit';
import {
  InvSettings, applyMove, assertStockable, itemLabel, normalizeSerials, num, q4, receiveBatch, receiveSerials, syncReserved, variantInfo,
} from '../inventory/service';
import { m2 } from '../pos/service';
import { PORTAL_DAYS, SupplyCtx, moveSupplierBalance, newPortalToken, nextPoCode, poEvent, portalUrl, recalcPo } from './service';
import { onPurchaseOrderAnswered, onPurchaseOrderSent } from './hooks';

/**
 * The life of a purchase order: written, sent, answered, received.
 *
 * Two sides touch it and only one of them works here. The shop writes the order and receives the goods; the
 * supplier answers it through a link, and their answer is recorded as *their* numbers next to the shop's,
 * never over them — `qty` is what was asked for and `qty_confirmed` is what was promised, so a short delivery
 * can always be told apart from a short order.
 */

export type PoCtx = SupplyCtx & { modules: Set<string>; inv: InvSettings };
export type PoLineIn = { variant_id: string; qty: number; unit_cost?: number | null; supplier_sku?: string | null; note?: string | null };

/** Loads the order for a change, refusing the ones that are already closed. */
async function lockPo(c: PoolClient, tenantId: string, id: string): Promise<any> {
  const po = await row<any>(c, `SELECT * FROM purchase_orders WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenantId, id]);
  if (!po) throw errors.notFound('Purchase order');
  return po;
}

/* ------------------------------------------------------------------ writing it */

export async function createPo(
  c: PoolClient,
  ctx: PoCtx,
  input: { supplier_id: string; warehouse_id: string; branch_id?: string | null; expected_on?: string | null; note?: string | null; lines: PoLineIn[] },
): Promise<any> {
  const sup = await row<any>(c, `SELECT id, name, status FROM suppliers WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, input.supplier_id]);
  if (!sup) throw errors.notFound('Supplier');
  if (sup.status !== 'active') throw errors.state('Supplier is inactive', `المورد «${sup.name}» موقوف`);
  const wh = await row<any>(c, `SELECT id, name, status FROM warehouses WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, input.warehouse_id]);
  if (!wh || wh.status !== 'active') throw errors.notFound('Warehouse');

  const code = await nextPoCode(c, ctx.tenantId);
  const po = await row<any>(c, `
    INSERT INTO purchase_orders(tenant_id, code, supplier_id, branch_id, warehouse_id, expected_on, note, created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [ctx.tenantId, code, input.supplier_id, input.branch_id ?? wh.branch_id ?? null, input.warehouse_id, input.expected_on ?? null, input.note ?? null, ctx.userId]);
  await savePoLines(c, ctx, po!.id, input.lines);
  await poEvent(c, ctx.tenantId, po!.id, { status: 'draft', note: input.note ?? null, actor: ctx.actor });
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'purchase.created', target: { type: 'purchase_order', id: po!.id, label: code }, after: { supplier: sup.name, lines: input.lines.length } });
  return po;
}

/** Replaces the lines of a draft. An order somebody outside the shop has already read is never rewritten. */
export async function savePoLines(c: PoolClient, ctx: PoCtx, id: string, lines: PoLineIn[]): Promise<void> {
  if (!lines.length) throw errors.validation('Add at least one item', 'ضيف صنف واحد على الأقل');
  const po = await lockPo(c, ctx.tenantId, id);
  if (po.status !== 'draft') throw errors.state(`Purchase order is ${po.status}`, 'الطلب اتبعت خلاص — مينفعش يتعدّل');
  const info = await variantInfo(c, ctx.tenantId, [...new Set(lines.map((l) => l.variant_id))]);
  const seen = new Set<string>();
  await c.query(`DELETE FROM purchase_order_lines WHERE tenant_id=$1 AND purchase_order_id=$2`, [ctx.tenantId, id]);
  let i = 0;
  for (const l of lines) {
    const v = assertStockable(info.get(l.variant_id), 'Item');
    if (seen.has(v.variant_id)) throw errors.validation('The same item twice', `«${itemLabel(v)}» مكرر في الطلب`);
    seen.add(v.variant_id);
    const qty = q4(l.qty);
    if (qty <= 0) throw errors.validation('Quantity must be positive', `«${itemLabel(v)}»: الكمية لازم تكون أكبر من صفر`);
    if (!v.allows_decimal && !Number.isInteger(qty)) throw errors.validation('Whole numbers only', `«${itemLabel(v)}» بيتطلب بالقطعة، الكمية لازم تكون رقم صحيح`);
    // what this supplier normally charges, unless the buyer typed something else
    const known = await row<any>(c, `SELECT supplier_sku, coalesce(cost, last_cost) AS cost FROM supplier_products WHERE tenant_id=$1 AND supplier_id=$2 AND variant_id=$3`,
      [ctx.tenantId, po.supplier_id, v.variant_id]);
    const cost = l.unit_cost !== undefined && l.unit_cost !== null ? Math.max(0, Number(l.unit_cost)) : num(known?.cost ?? v.cost ?? 0);
    await c.query(`INSERT INTO purchase_order_lines(tenant_id, purchase_order_id, variant_id, product_id, name, supplier_sku, qty, unit_cost, note, sort)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [ctx.tenantId, id, v.variant_id, v.product_id, itemLabel(v), l.supplier_sku ?? known?.supplier_sku ?? null, qty, q4(cost), l.note ?? null, i++]);
  }
  await recalcPo(c, ctx.tenantId, id);
}

/* ------------------------------------------------------------------ sending it */

/**
 * Hands the order to the supplier: a link only they have, and a WhatsApp message that carries it. The link is
 * dated, so an order from last season cannot be answered next year.
 */
export async function sendPo(c: PoolClient, ctx: PoCtx, id: string, opts: { note?: string | null; resend?: boolean } = {}): Promise<{ po: any; link: string; messaged: boolean }> {
  const po = await lockPo(c, ctx.tenantId, id);
  if (!['draft', 'sent'].includes(po.status)) throw errors.state(`Purchase order is ${po.status}`, 'الطلب ده مش في حالة تسمح بإرساله');
  if (po.status === 'sent' && !opts.resend) throw errors.state('Already sent', 'الطلب اتبعت قبل كده — استخدم «ابعت تاني»');
  const totals = await recalcPo(c, ctx.tenantId, id);
  if (!totals.lines) throw errors.validation('Add at least one item', 'ضيف صنف واحد على الأقل');

  const { token, hash } = newPortalToken();
  const next = await row<any>(c, `
    UPDATE purchase_orders SET status='sent', portal_token_hash=$3, portal_expires_at=now() + ($4 || ' days')::interval,
      sent_at=coalesce(sent_at, now()), note=coalesce($5, note)
     WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, hash, String(PORTAL_DAYS), opts.note ?? null]);
  const link = portalUrl(token);
  await poEvent(c, ctx.tenantId, id, { status: 'sent', note: opts.note ?? null, actor: ctx.actor, data: { resend: !!opts.resend, total: totals.total } });
  const messaged = await onPurchaseOrderSent(c, ctx.tenantId, next, link);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'purchase.sent', target: { type: 'purchase_order', id, label: po.code }, after: { total: totals.total, whatsapp: messaged } });
  return { po: next, link, messaged };
}

/* ------------------------------------------------------------------ their answer */

export type PoAnswer = { action: 'confirm' | 'amend' | 'decline'; note?: string | null; lines?: { id: string; qty_confirmed: number; note?: string | null }[] };

/**
 * What the supplier said. `confirm` promises everything as asked, `amend` promises the quantities they typed
 * (zero means "not this one"), `decline` is a no. Their words are kept beside the shop's, never instead of them.
 */
export async function answerPo(c: PoolClient, tenantId: string, id: string, answer: PoAnswer, who: { label: string; ip?: string | null }): Promise<any> {
  const po = await lockPo(c, tenantId, id);
  if (!['sent', 'confirmed'].includes(po.status)) throw errors.state(`Purchase order is ${po.status}`, 'الطلب ده مش مستني رد');
  const lines = await rows<any>(c, `SELECT id, qty, name FROM purchase_order_lines WHERE tenant_id=$1 AND purchase_order_id=$2`, [tenantId, id]);
  const byId = new Map(lines.map((l) => [l.id, l]));

  if (answer.action === 'decline') {
    await c.query(`UPDATE purchase_order_lines SET qty_confirmed=0 WHERE tenant_id=$1 AND purchase_order_id=$2`, [tenantId, id]);
  } else if (answer.action === 'confirm') {
    await c.query(`UPDATE purchase_order_lines SET qty_confirmed=qty WHERE tenant_id=$1 AND purchase_order_id=$2`, [tenantId, id]);
  } else {
    for (const l of answer.lines || []) {
      const own = byId.get(l.id);
      if (!own) throw errors.notFound('Line');
      const qty = q4(Math.max(0, Number(l.qty_confirmed) || 0));
      if (qty > num(own.qty) + 1e-6) throw errors.validation('More than was asked for', `«${own.name}»: المطلوب ${num(own.qty)} بس`);
      await c.query(`UPDATE purchase_order_lines SET qty_confirmed=$3, supplier_note=$4 WHERE tenant_id=$1 AND id=$2`, [tenantId, l.id, qty, l.note ?? null]);
    }
    // a line they did not mention is a line they did not promise
    await c.query(`UPDATE purchase_order_lines SET qty_confirmed=0 WHERE tenant_id=$1 AND purchase_order_id=$2 AND qty_confirmed IS NULL`, [tenantId, id]);
  }

  const totals = await recalcPo(c, tenantId, id);
  const status = answer.action === 'decline' || totals.confirmed <= 0 ? 'declined' : 'confirmed';
  const next = await row<any>(c, `UPDATE purchase_orders SET status=$3, supplier_note=$4, responded_at=now() WHERE tenant_id=$1 AND id=$2 RETURNING *`,
    [tenantId, id, status, answer.note ?? null]);
  await poEvent(c, tenantId, id, {
    status, source: 'supplier', note: answer.note ?? null, ip: who.ip ?? null,
    data: { action: answer.action, confirmed_total: totals.confirmed, by: who.label },
    actor: { type: 'system', id: null, label: who.label },
  });
  await onPurchaseOrderAnswered(c, tenantId, next, status);
  return next;
}

/* ------------------------------------------------------------------ the goods arriving */

export type ReceiveLineIn = { line_id: string; qty: number; unit_cost?: number | null; batch_no?: string | null; produced_on?: string | null; expires_on?: string | null; serials?: string[] };
export type ReceiveIn = { lines: ReceiveLineIn[]; reference?: string | null; note?: string | null; bill?: boolean };

/**
 * Goods in. Every quantity goes through the M3 stock engine, so the ledger, the average cost, the lots and
 * the serials all move together — and the money becomes a bill on the supplier's account in the same
 * transaction, because goods that arrived without a debt would be a lie in two places at once.
 */
export async function receivePo(c: PoolClient, ctx: PoCtx, id: string, input: ReceiveIn): Promise<any> {
  const po = await lockPo(c, ctx.tenantId, id);
  if (!['sent', 'confirmed', 'receiving'].includes(po.status)) throw errors.state(`Purchase order is ${po.status}`, 'الطلب ده مش في حالة تسمح بالاستلام');
  if (!input.lines?.length) throw errors.validation('Nothing to receive', 'اكتب الكميات اللي وصلت');

  const all = await rows<any>(c, `SELECT * FROM purchase_order_lines WHERE tenant_id=$1 AND purchase_order_id=$2 ORDER BY sort, id`, [ctx.tenantId, id]);
  const byId = new Map(all.map((l) => [l.id, l]));
  const info = await variantInfo(c, ctx.tenantId, all.map((l) => l.variant_id));
  const moveCtx = { tenantId: ctx.tenantId, actor: ctx.actor, settings: ctx.inv };
  let value = 0;
  const got: any[] = [];

  for (const r of input.lines) {
    const l = byId.get(r.line_id);
    if (!l) throw errors.notFound('Line');
    const v = assertStockable(info.get(l.variant_id), 'Item');
    const qty = q4(r.qty);
    if (qty <= 0) continue;
    if (!v.allows_decimal && !Number.isInteger(qty)) throw errors.validation('Whole numbers only', `«${itemLabel(v)}» بيتستلم بالقطعة، الكمية لازم تكون رقم صحيح`);
    const room = q4(num(l.qty) - num(l.qty_received));
    if (qty > room + 1e-6) {
      throw errors.validation('More than the order asked for', `«${itemLabel(v)}»: الطلب فاضل منه ${room} بس. لو المورد بعت زيادة، استلم الزيادة بتسوية «استلام».`);
    }
    if (v.track_expiry && !ctx.modules.has('batches_expiry')) throw errors.moduleOff('batches_expiry');
    if (v.serial_kind !== 'none' && !ctx.modules.has('serials')) throw errors.moduleOff('serials');

    const cost = r.unit_cost !== undefined && r.unit_cost !== null ? q4(Math.max(0, Number(r.unit_cost))) : num(l.unit_cost);
    const serials = normalizeSerials(r.serials);
    if (v.serial_kind !== 'none' && serials.length !== qty) {
      throw errors.validation('Serial count must equal the quantity', `«${itemLabel(v)}»: عدد الأرقام التسلسلية (${serials.length}) لازم يساوي الكمية (${qty})`);
    }
    const common = { warehouseId: po.warehouse_id, variantId: v.variant_id, productId: v.product_id, reason: 'purchase' as const, docType: 'purchase' as const, docId: po.id, docCode: po.code, note: l.note };

    let batchId: string | null = null;
    if (v.track_expiry) {
      if (!r.batch_no && !r.expires_on) throw errors.validation('Batch or expiry date required', `«${itemLabel(v)}» متابَع بالصلاحية: اكتب رقم التشغيلة أو تاريخ الانتهاء`);
      batchId = await receiveBatch(c, ctx.tenantId, { warehouseId: po.warehouse_id, variantId: v.variant_id, productId: v.product_id }, { batch_no: r.batch_no, produced_on: r.produced_on, expires_on: r.expires_on }, qty, cost);
    }
    if (serials.length) {
      for (const sid of await receiveSerials(c, ctx.tenantId, { warehouseId: po.warehouse_id, variantId: v.variant_id, productId: v.product_id }, v, serials, batchId, cost)) {
        await applyMove(c, moveCtx, { ...common, qty: 1, unitCost: cost, batchId, serialId: sid });
      }
    } else {
      await applyMove(c, moveCtx, { ...common, qty, unitCost: cost, batchId });
    }
    await syncReserved(c, ctx.tenantId, po.warehouse_id, v.variant_id);

    await c.query(`UPDATE purchase_order_lines SET qty_received = qty_received + $3, unit_cost=$4 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, l.id, qty, cost]);
    // what this supplier actually charged, so the next order starts from the truth
    await c.query(`
      INSERT INTO supplier_products(tenant_id, supplier_id, variant_id, product_id, supplier_sku, cost, last_cost, last_ordered_at)
      VALUES ($1,$2,$3,$4,$5,$6,$6,now())
      ON CONFLICT (tenant_id, supplier_id, variant_id) DO UPDATE SET last_cost=EXCLUDED.last_cost, last_ordered_at=now(),
        supplier_sku=coalesce(supplier_products.supplier_sku, EXCLUDED.supplier_sku)`,
      [ctx.tenantId, po.supplier_id, v.variant_id, v.product_id, l.supplier_sku, cost]);
    value = m2(value + qty * cost);
    got.push({ name: itemLabel(v), qty, unit_cost: cost });
  }

  if (!got.length) throw errors.validation('Nothing to receive', 'اكتب الكميات اللي وصلت');
  const totals = await recalcPo(c, ctx.tenantId, id);
  const after = await rows<any>(c, `SELECT qty, qty_received FROM purchase_order_lines WHERE tenant_id=$1 AND purchase_order_id=$2`, [ctx.tenantId, id]);
  const complete = after.every((l) => num(l.qty_received) + 1e-6 >= num(l.qty));
  const status = complete ? 'received' : 'receiving';

  let ledger: any = null;
  if (input.bill !== false && value > 0) {
    ledger = (await moveSupplierBalance(c, ctx, po.supplier_id, { kind: 'bill', amount: value, purchaseOrderId: id, reference: input.reference ?? null, note: po.code })).entry;
  }
  const next = await row<any>(c, `
    UPDATE purchase_orders SET status=$3, received_at = CASE WHEN $4 THEN now() ELSE received_at END WHERE tenant_id=$1 AND id=$2 RETURNING *`,
    [ctx.tenantId, id, status, complete]);
  await c.query(`UPDATE suppliers SET orders_count = orders_count + CASE WHEN $3 THEN 1 ELSE 0 END, total_purchased = total_purchased + $4, last_order_at = now() WHERE tenant_id=$1 AND id=$2`,
    [ctx.tenantId, po.supplier_id, complete, value]);
  await poEvent(c, ctx.tenantId, id, { status, note: input.note ?? null, actor: ctx.actor, data: { value, reference: input.reference || null, items: got } });
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'purchase.received', target: { type: 'purchase_order', id, label: po.code }, after: { value, lines: got.length, status, received_total: totals.received } });
  return { order: next, value, ledger, items: got };
}

/* ------------------------------------------------------------------ ending it */

export async function cancelPo(c: PoolClient, ctx: PoCtx, id: string, reason: string): Promise<any> {
  const po = await lockPo(c, ctx.tenantId, id);
  if (['received', 'closed', 'cancelled'].includes(po.status)) throw errors.state(`Purchase order is ${po.status}`, 'الطلب ده اتقفل خلاص');
  if (num(po.received_total) > 0) throw errors.state('Part of it already arrived', 'وصل جزء من الطلب ده — اقفله بدل ما تلغيه');
  const next = await row<any>(c, `UPDATE purchase_orders SET status='cancelled', closed_at=now(), portal_token_hash=NULL WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id]);
  await poEvent(c, ctx.tenantId, id, { status: 'cancelled', note: reason, actor: ctx.actor });
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'purchase.cancelled', target: { type: 'purchase_order', id, label: po.code }, after: { reason } });
  return next;
}

/** Short-closes an order: what arrived is what there is, and the rest is not coming. */
export async function closePo(c: PoolClient, ctx: PoCtx, id: string, reason: string): Promise<any> {
  const po = await lockPo(c, ctx.tenantId, id);
  if (['closed', 'cancelled'].includes(po.status)) return po;
  const next = await row<any>(c, `UPDATE purchase_orders SET status='closed', closed_at=now(), portal_token_hash=NULL WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id]);
  await poEvent(c, ctx.tenantId, id, { status: 'closed', note: reason, actor: ctx.actor, data: { received_total: num(po.received_total) } });
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'purchase.closed', target: { type: 'purchase_order', id, label: po.code }, after: { reason, received_total: num(po.received_total) } });
  return next;
}
