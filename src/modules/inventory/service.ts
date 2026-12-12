import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor, auditIn } from '../../platform/audit';
import { nextCounter } from '../catalog/service';

/**
 * The stock engine. Every balance change goes through applyMove(), which locks the (warehouse, variant) row,
 * does the arithmetic in PostgreSQL (numeric, not floating point) and writes one append-only stock_moves row.
 * Nothing else in the codebase may UPDATE stock_levels.on_hand.
 */

export type InvSettings = {
  allow_negative: boolean;      // sell/issue below zero (a shop that trusts its shelf more than its data)
  approval_value: number;       // an adjustment worth this much or more waits for a manager (0 = never)
  near_expiry_days: number;     // how early "about to expire" starts warning
  dead_stock_days: number;      // no movement for this long = slow mover
};
export const DEFAULT_INV: InvSettings = { allow_negative: false, approval_value: 0, near_expiry_days: 30, dead_stock_days: 90 };
export function invSettings(settings: any): InvSettings {
  const s = { ...DEFAULT_INV, ...(settings?.inventory || {}) };
  return { allow_negative: !!s.allow_negative, approval_value: Math.max(0, Number(s.approval_value) || 0), near_expiry_days: Math.min(365, Math.max(1, Number(s.near_expiry_days) || 30)), dead_stock_days: Math.min(730, Math.max(7, Number(s.dead_stock_days) || 90)) };
}

/** Adjustment kinds and the direction each one moves stock. 'correction' is the only two-way kind. */
export const ADJUST_KINDS = ['opening', 'receive', 'found', 'damage', 'loss', 'expired', 'consume', 'correction'] as const;
export type AdjustKind = (typeof ADJUST_KINDS)[number];
export const KIND_DIRECTION: Record<AdjustKind, 1 | -1 | 0> = { opening: 1, receive: 1, found: 1, damage: -1, loss: -1, expired: -1, consume: -1, correction: 0 };

export type MoveReason = 'opening' | 'receive' | 'found' | 'correction' | 'damage' | 'loss' | 'expired' | 'consume' | 'transfer_out' | 'transfer_in' | 'count' | 'purchase' | 'purchase_return' | 'sale' | 'sale_return' | 'repair' | 'production';
export type Ctx = { tenantId: string; actor: Actor; settings: InvSettings };
export type MoveInput = {
  warehouseId: string; variantId: string; productId: string;
  qty: number;                       // signed; + into the warehouse, − out of it
  reason: MoveReason;
  unitCost?: number | null;          // cost of one unit for an inbound move; ignored on outbound (average is used)
  docType?: 'adjustment' | 'transfer' | 'count' | 'purchase' | 'purchase_return' | 'sale' | 'repair' | 'trade_in' | 'production' | null;
  docId?: string | null; docCode?: string | null;
  batchId?: string | null; serialId?: string | null; note?: string | null;
};

export const num = (v: any): number => (v === null || v === undefined ? 0 : Number(v));
export const q4 = (n: number): number => Math.round(n * 1e4) / 1e4;

export type VariantInfo = { variant_id: string; product_id: string; name: string; variant_name: string | null; sku: string | null; cost: number | null; track_inventory: boolean; track_expiry: boolean; serial_kind: 'none' | 'serial' | 'imei'; kind: 'product' | 'service'; status: string; unit: string; allows_decimal: boolean };

/** Everything the engine needs to know about the variants a document touches, in one query. */
export async function variantInfo(c: PoolClient, tenantId: string, ids: string[]): Promise<Map<string, VariantInfo>> {
  if (!ids.length) return new Map();
  const r = await rows<VariantInfo>(c, `
    SELECT v.id AS variant_id, p.id AS product_id, p.name, v.name AS variant_name, coalesce(v.sku, p.sku) AS sku, v.cost,
           p.track_inventory, p.track_expiry, p.serial_kind, p.kind, v.status, u.name AS unit, u.allows_decimal
      FROM product_variants v
      JOIN products p ON p.id = v.product_id AND p.tenant_id = v.tenant_id
      JOIN units u ON u.id = p.base_unit_id AND u.tenant_id = p.tenant_id
     WHERE v.tenant_id = $1 AND v.id = ANY($2::uuid[])`, [tenantId, ids]);
  return new Map(r.map((x) => [x.variant_id, { ...x, cost: x.cost === null ? null : num(x.cost) }]));
}

/** Rejects services, archived variants and products whose stock the store chose not to track. */
export function assertStockable(v: VariantInfo | undefined, label = 'Item'): VariantInfo {
  if (!v) throw errors.notFound(label);
  if (v.kind === 'service') throw errors.validation('Services have no stock', `«${v.name}» خدمة ومفيش ليها مخزون`);
  if (!v.track_inventory) throw errors.validation('Stock is not tracked for this product', `«${v.name}» مش متابَع مخزونه، فعّل متابعة المخزون في الصنف الأول`);
  if (v.status !== 'active') throw errors.validation('Variant is archived', `«${v.name}» مؤرشف`);
  return v;
}
export const itemLabel = (v: VariantInfo) => (v.variant_name ? `${v.name} — ${v.variant_name}` : v.name);

/**
 * Moves stock and writes the ledger row. Locks the balance row first, so two cashiers (or two transfers) can
 * never read the same on_hand and both write it back.
 */
export async function applyMove(c: PoolClient, ctx: Ctx, m: MoveInput): Promise<{ balanceAfter: number; unitCost: number | null; moveId: string }> {
  const qty = q4(m.qty);
  if (!qty) throw errors.validation('Quantity cannot be zero', 'الكمية لازم تكون أكبر من صفر');
  await c.query(
    `INSERT INTO stock_levels(tenant_id, warehouse_id, variant_id, product_id) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
    [ctx.tenantId, m.warehouseId, m.variantId, m.productId],
  );
  const lvl = await row<any>(c, `SELECT on_hand, avg_cost FROM stock_levels WHERE tenant_id=$1 AND warehouse_id=$2 AND variant_id=$3 FOR UPDATE`, [ctx.tenantId, m.warehouseId, m.variantId]);
  const onHand = num(lvl!.on_hand);
  if (qty < 0 && onHand + qty < 0 && !ctx.settings.allow_negative) {
    const v = (await variantInfo(c, ctx.tenantId, [m.variantId])).get(m.variantId);
    throw errors.state('Not enough stock', `الكمية مش كافية${v ? ` من «${itemLabel(v)}»` : ''}: المتاح ${q4(onHand)} والمطلوب ${q4(-qty)}`);
  }
  // inbound uses the cost you paid (falling back to the running average, then the product cost); outbound is valued at the average
  const fallback = num(lvl!.avg_cost) || null;
  const cost = qty > 0 ? (m.unitCost ?? fallback ?? null) : (fallback ?? m.unitCost ?? null);
  const upd = await row<any>(c, `
    UPDATE stock_levels SET
      on_hand = on_hand + $4::numeric,
      avg_cost = CASE WHEN $4::numeric > 0 AND $5::numeric IS NOT NULL AND greatest(on_hand, 0) + $4::numeric > 0
                      THEN round((greatest(on_hand, 0) * coalesce(avg_cost, $5::numeric) + $4::numeric * $5::numeric) / (greatest(on_hand, 0) + $4::numeric), 4)
                      ELSE coalesce(avg_cost, CASE WHEN $4::numeric > 0 THEN $5::numeric END) END,
      last_in_at = CASE WHEN $4::numeric > 0 THEN now() ELSE last_in_at END,
      last_out_at = CASE WHEN $4::numeric < 0 THEN now() ELSE last_out_at END
    WHERE tenant_id=$1 AND warehouse_id=$2 AND variant_id=$3
    RETURNING on_hand, avg_cost`, [ctx.tenantId, m.warehouseId, m.variantId, qty, cost]);
  const balanceAfter = num(upd!.on_hand);
  const unitCost = cost === null ? null : q4(cost);
  const mv = await row<any>(c, `
    INSERT INTO stock_moves(tenant_id, warehouse_id, variant_id, product_id, qty, balance_after, unit_cost, value, reason, doc_type, doc_id, doc_code, batch_id, serial_id, note, actor_id, actor_label)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`,
    [ctx.tenantId, m.warehouseId, m.variantId, m.productId, qty, balanceAfter, unitCost, unitCost === null ? null : q4(qty * unitCost), m.reason, m.docType ?? null, m.docId ?? null, m.docCode ?? null, m.batchId ?? null, m.serialId ?? null, m.note ?? null, ctx.actor.id ?? null, ctx.actor.label]);
  return { balanceAfter, unitCost, moveId: String(mv!.id) };
}

/* ---------- batches ---------- */
export type BatchKey = { batch_no?: string | null; produced_on?: string | null; expires_on?: string | null };

/** Adds (or creates) a lot in a warehouse and returns its id. */
export async function receiveBatch(c: PoolClient, tenantId: string, w: { warehouseId: string; variantId: string; productId: string }, b: BatchKey, qty: number, unitCost: number | null): Promise<string> {
  const r = await row<any>(c, `
    INSERT INTO stock_batches(tenant_id, warehouse_id, variant_id, product_id, batch_no, produced_on, expires_on, qty, unit_cost)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
    ON CONFLICT (tenant_id, warehouse_id, variant_id, coalesce(lower(batch_no), ''), coalesce(expires_on, '9999-12-31'::date))
    DO UPDATE SET qty = stock_batches.qty + EXCLUDED.qty, unit_cost = coalesce(EXCLUDED.unit_cost, stock_batches.unit_cost), produced_on = coalesce(EXCLUDED.produced_on, stock_batches.produced_on)
    RETURNING id`, [tenantId, w.warehouseId, w.variantId, w.productId, b.batch_no || null, b.produced_on || null, b.expires_on || null, q4(qty), unitCost]);
  return r!.id;
}

export type Allocation = { batchId: string | null; qty: number; unitCost: number | null; batchNo: string | null; expiresOn: string | null };

/**
 * FEFO: take from the lot that expires first. A product that tracks expiry must have enough in its lots;
 * a product that does not simply gets one unbatched allocation.
 */
export async function allocateFefo(c: PoolClient, tenantId: string, warehouseId: string, v: VariantInfo, qty: number, prefBatchId?: string | null): Promise<Allocation[]> {
  if (!v.track_expiry) return [{ batchId: prefBatchId || null, qty: q4(qty), unitCost: null, batchNo: null, expiresOn: null }];
  const avail = await rows<any>(c, `
    SELECT id, batch_no, expires_on, qty, unit_cost FROM stock_batches
     WHERE tenant_id=$1 AND warehouse_id=$2 AND variant_id=$3 AND qty > 0
     ORDER BY (id <> coalesce($4::uuid, '00000000-0000-0000-0000-000000000000')), expires_on ASC NULLS LAST, created_at ASC
     FOR UPDATE`, [tenantId, warehouseId, v.variant_id, prefBatchId || null]);
  const out: Allocation[] = [];
  let left = q4(qty);
  for (const b of avail) {
    if (left <= 0) break;
    const take = Math.min(left, num(b.qty));
    if (take <= 0) continue;
    out.push({ batchId: b.id, qty: q4(take), unitCost: b.unit_cost === null ? null : num(b.unit_cost), batchNo: b.batch_no, expiresOn: b.expires_on ? String(b.expires_on).slice(0, 10) : null });
    left = q4(left - take);
  }
  if (left > 0) throw errors.state('Not enough batched stock', `التشغيلات المتاحة من «${itemLabel(v)}» ناقصة ${left}. راجع التشغيلات أو استلم الكمية الأول.`);
  for (const a of out) await c.query(`UPDATE stock_batches SET qty = qty - $3 WHERE tenant_id=$1 AND id=$2`, [tenantId, a.batchId, a.qty]);
  return out;
}

/* ---------- serials / IMEI ---------- */
const SERIAL_RE = /^[A-Za-z0-9][A-Za-z0-9._\/-]{2,63}$/;
export function normalizeSerials(list: string[] | undefined | null): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of list || []) {
    const s = String(raw).trim();
    if (!s) continue;
    if (!SERIAL_RE.test(s)) throw errors.validation(`Invalid serial: ${s}`, `رقم تسلسلي غير صالح: ${s}`);
    const k = s.toUpperCase();
    if (seen.has(k)) throw errors.validation(`Repeated serial: ${s}`, `الرقم التسلسلي مكرر في نفس السطر: ${s}`);
    seen.add(k);
    out.push(s);
  }
  return out;
}

/** Registers received pieces. A serial already in the store is a hard error — two phones cannot share an IMEI. */
export async function receiveSerials(c: PoolClient, tenantId: string, w: { warehouseId: string; variantId: string; productId: string }, v: VariantInfo, serials: string[], batchId: string | null, unitCost: number | null): Promise<string[]> {
  const ids: string[] = [];
  for (const s of serials) {
    const dup = await row<any>(c, `SELECT id, status, warehouse_id FROM stock_serials WHERE tenant_id=$1 AND upper(serial)=upper($2)`, [tenantId, s]);
    if (dup && ['in_stock', 'reserved', 'in_transit'].includes(dup.status)) throw errors.conflict(`Serial ${s} is already in stock`, `الرقم ${s} موجود بالفعل في المخزون`);
    if (dup) {
      // a piece that came back (sold then returned, or scrapped by mistake): revive the same row, keep its history
      await c.query(`UPDATE stock_serials SET status='in_stock', warehouse_id=$3, batch_id=$4, unit_cost=coalesce($5, unit_cost), received_at=now(), sold_at=NULL WHERE tenant_id=$1 AND id=$2`, [tenantId, dup.id, w.warehouseId, batchId, unitCost]);
      ids.push(dup.id);
      continue;
    }
    const r = await row<any>(c, `INSERT INTO stock_serials(tenant_id, variant_id, product_id, serial, kind, warehouse_id, batch_id, unit_cost) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [tenantId, w.variantId, w.productId, s, v.serial_kind === 'imei' ? 'imei' : 'serial', w.warehouseId, batchId, unitCost]);
    ids.push(r!.id);
  }
  return ids;
}

/**
 * A serial or IMEI scanned at the till: the piece it names, when that piece is on this warehouse's shelf. The box of a phone carries
 * its IMEI as a barcode, so scanning it must find the phone itself, with its number. Null when no piece has this number (it may then
 * be a product barcode or a SKU); a piece that exists but cannot be sold here says why, in the cashier's words. The serial comes back
 * exactly as it was stored, whatever case the scanner typed it in.
 */
const SERIAL_GONE: Record<string, string> = { sold: 'اتباع قبل كده', returned: 'راجع ومستني يتراجع', scrapped: 'متسجّل خارج الخدمة', reserved: 'محجوز لطلب', in_transit: 'في الطريق بين المخازن' };
export async function serialForScan(c: PoolClient, tenantId: string, warehouseId: string, code: string): Promise<{ id: string; serial: string; variant_id: string; product_id: string } | null> {
  if (!SERIAL_RE.test(code)) return null;
  const r = await row<any>(c, `SELECT sr.id, sr.serial, sr.status, sr.warehouse_id, sr.variant_id, sr.product_id, w.name AS warehouse_name
      FROM stock_serials sr LEFT JOIN warehouses w ON w.id=sr.warehouse_id AND w.tenant_id=sr.tenant_id
     WHERE sr.tenant_id=$1 AND upper(sr.serial)=upper($2)`, [tenantId, code]);
  if (!r) return null;
  if (r.status !== 'in_stock') throw errors.state(`Serial ${r.serial} is ${r.status}`, `الرقم ${r.serial} ${SERIAL_GONE[r.status] || 'مش متاح'}، فمينفعش يتباع.`);
  if (r.warehouse_id !== warehouseId) throw errors.state(`Serial ${r.serial} is in another warehouse`, `الرقم ${r.serial} موجود في مخزن «${r.warehouse_name || 'تاني'}»، مش في مخزن الكاشير ده.`);
  return { id: r.id, serial: r.serial, variant_id: r.variant_id, product_id: r.product_id };
}

/** Takes named pieces out of a warehouse. Returns the rows so the caller can write one ledger move per piece. */
export async function issueSerials(c: PoolClient, tenantId: string, warehouseId: string, v: VariantInfo, serials: string[], status: 'sold' | 'scrapped' | 'in_transit' | 'returned'): Promise<{ id: string; serial: string; unit_cost: number | null; batch_id: string | null }[]> {
  const out: { id: string; serial: string; unit_cost: number | null; batch_id: string | null }[] = [];
  for (const s of serials) {
    const r = await row<any>(c, `SELECT id, serial, status, warehouse_id, unit_cost, batch_id FROM stock_serials WHERE tenant_id=$1 AND upper(serial)=upper($2) AND variant_id=$3 FOR UPDATE`, [tenantId, s, v.variant_id]);
    if (!r) throw errors.notFound(`Serial ${s}`);
    if (r.status !== 'in_stock') throw errors.state(`Serial ${s} is ${r.status}`, `الرقم ${s} حالته «${r.status}» ومش متاح`);
    if (r.warehouse_id !== warehouseId) throw errors.state(`Serial ${s} is in another warehouse`, `الرقم ${s} موجود في مخزن تاني`);
    await c.query(`UPDATE stock_serials SET status=$3, warehouse_id = CASE WHEN $3 = 'in_transit' THEN warehouse_id ELSE NULL END, sold_at = CASE WHEN $3 = 'sold' THEN now() ELSE sold_at END WHERE tenant_id=$1 AND id=$2`, [tenantId, r.id, status]);
    out.push({ id: r.id, serial: r.serial, unit_cost: r.unit_cost === null ? null : num(r.unit_cost), batch_id: r.batch_id });
  }
  return out;
}

/* ---------- document numbers ---------- */
export async function nextCode(c: PoolClient, tenantId: string, key: string, prefix: string): Promise<string> {
  return `${prefix}-${String(await nextCounter(c, tenantId, key)).padStart(6, '0')}`;
}

/* ---------- reservations ---------- */
/** Recomputes stock_levels.reserved from the open reservations — one source of truth, no drift. */
export async function syncReserved(c: PoolClient, tenantId: string, warehouseId: string, variantId: string): Promise<void> {
  await c.query(`
    UPDATE stock_levels SET reserved = coalesce((SELECT sum(qty) FROM stock_reservations r WHERE r.tenant_id=$1 AND r.warehouse_id=$2 AND r.variant_id=$3 AND r.status='held'), 0)
     WHERE tenant_id=$1 AND warehouse_id=$2 AND variant_id=$3`, [tenantId, warehouseId, variantId]);
}

/* ---------- warehouse helpers ---------- */
export async function warehouseOf(c: PoolClient, tenantId: string, id: string): Promise<{ id: string; code: string; name: string; branch_id: string | null; kind: string; status: string }> {
  const w = await row<any>(c, `SELECT id, code, name, branch_id, kind, status FROM warehouses WHERE tenant_id=$1 AND id=$2`, [tenantId, id]);
  if (!w) throw errors.notFound('Warehouse');
  if (w.status !== 'active') throw errors.state('Warehouse is inactive', `المخزن «${w.name}» موقوف`);
  return w;
}

/** Audit + ledger both get the same human label for a document. */
export async function auditDoc(c: PoolClient, tenantId: string, actor: Actor, action: string, doc: { type: string; id: string; code: string }, extra?: any): Promise<void> {
  await auditIn(c, { tenantId, actor, action, target: { type: doc.type, id: doc.id, label: doc.code }, after: extra });
}
