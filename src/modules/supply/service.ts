import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor } from '../../platform/audit';
import { randomToken, sha256 } from '../../platform/crypto';
import { config } from '../../config';
import { nextCounter } from '../catalog/service';
import { num, q4 } from '../inventory/service';
import { m2 } from '../pos/service';
import { publicUrlNow } from '../../platform/public-url';

/**
 * Buying: the supplier, what the shop owes them, and the order it sends.
 *
 * What a shop owes a supplier behaves exactly like what a customer owes the shop, so it is kept the same way —
 * an append-only ledger with the balance written on every row. `moveSupplierBalance()` is the only thing in
 * the codebase that may change `suppliers.balance`, so the number on the screen is always the sum of the rows
 * underneath it and can be explained line by line.
 */

export type SupplyCtx = { tenantId: string; actor: Actor; userId: string | null; userLabel: string };

export const PO_STATUSES = ['draft', 'sent', 'confirmed', 'declined', 'receiving', 'received', 'closed', 'cancelled'] as const;
export type PoStatus = (typeof PO_STATUSES)[number];
export const PO_STATUS_AR: Record<PoStatus, string> = {
  draft: 'مسودة', sent: 'اتبعت للمورد', confirmed: 'المورد وافق', declined: 'المورد اعتذر',
  receiving: 'وصل جزء منه', received: 'استلمناه', closed: 'اتقفل', cancelled: 'اتلغى',
};
/** A purchase order may still be edited only while nobody outside the building has seen it. */
export const isOpenDraft = (s: string) => s === 'draft';
export const isLive = (s: string) => ['sent', 'confirmed', 'receiving'].includes(s);

export async function nextSupplierCode(c: PoolClient, tenantId: string): Promise<string> {
  return `SUP-${String(await nextCounter(c, tenantId, 'supplier')).padStart(6, '0')}`;
}
export async function nextPoCode(c: PoolClient, tenantId: string): Promise<string> {
  return `PO-${String(await nextCounter(c, tenantId, 'purchase_order')).padStart(6, '0')}`;
}

/* ------------------------------------------------------------------ the money side */

export type LedgerMove = {
  kind: 'bill' | 'payment' | 'return' | 'opening' | 'adjustment';
  amount: number;                       // + the shop owes more, − it paid or sent goods back
  method?: 'cash' | 'card' | 'wallet' | 'transfer' | 'cheque' | null;
  purchaseOrderId?: string | null;
  reference?: string | null;
  note?: string | null;
};

/**
 * The only writer of a supplier's balance. Locks the supplier row first, so two people paying the same
 * invoice from two screens cannot both read the old balance and write it back.
 */
export async function moveSupplierBalance(c: PoolClient, ctx: SupplyCtx, supplierId: string, m: LedgerMove): Promise<{ balance: number; entry: any }> {
  const amount = m2(m.amount);
  if (!amount) throw errors.validation('Amount must not be zero', 'المبلغ لازم يكون أكبر من صفر');
  const sup = await row<any>(c, `SELECT id, name, balance, status FROM suppliers WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, supplierId]);
  if (!sup) throw errors.notFound('Supplier');
  if (sup.status !== 'active' && amount > 0) throw errors.state('Supplier is inactive', `المورد «${sup.name}» موقوف`);
  const balance = m2(num(sup.balance) + amount);
  await c.query(`UPDATE suppliers SET balance=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, supplierId, balance]);
  const entry = await row<any>(c, `
    INSERT INTO supplier_ledger(tenant_id, supplier_id, kind, amount, balance_after, method, purchase_order_id, reference, note, actor_id, actor_label)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [ctx.tenantId, supplierId, m.kind, amount, balance, m.method ?? null, m.purchaseOrderId ?? null, m.reference ?? null, m.note ?? null, ctx.userId, ctx.userLabel]);
  return { balance, entry };
}

/* ------------------------------------------------------------------ the supplier's door */

/** A link the supplier can open without an account. The key is shown once; only its hash is stored. */
export function newPortalToken(): { token: string; hash: string } {
  const token = randomToken(24);
  return { token, hash: sha256(token) };
}
export const portalUrl = (token: string) => `${publicUrlNow()}/po/${token}`;
export const PORTAL_DAYS = 30;

/* ------------------------------------------------------------------ reading an order back */

export async function poEvent(
  c: PoolClient,
  tenantId: string,
  poId: string,
  e: { status: string; source?: 'staff' | 'supplier' | 'system'; note?: string | null; data?: any; actor?: Actor | null; ip?: string | null },
): Promise<void> {
  await c.query(`INSERT INTO purchase_order_events(tenant_id, purchase_order_id, status, source, note, data, actor_id, actor_label, ip) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [tenantId, poId, e.status, e.source || 'staff', e.note ?? null, JSON.stringify(e.data || {}), e.actor?.id ?? null, e.actor?.label ?? null, e.ip ?? null]);
}

/** Re-adds the document's money from its own lines, so a total is never typed by anyone. */
export async function recalcPo(c: PoolClient, tenantId: string, id: string): Promise<{ total: number; confirmed: number; received: number; lines: number }> {
  const r = await row<any>(c, `
    SELECT count(*)::int AS lines,
           coalesce(sum(qty * unit_cost), 0) AS total,
           coalesce(sum(coalesce(qty_confirmed, qty) * unit_cost), 0) AS confirmed,
           coalesce(sum(qty_received * unit_cost), 0) AS received
      FROM purchase_order_lines WHERE tenant_id=$1 AND purchase_order_id=$2`, [tenantId, id]);
  const out = { lines: r!.lines as number, total: m2(num(r!.total)), confirmed: m2(num(r!.confirmed)), received: m2(num(r!.received)) };
  await c.query(`UPDATE purchase_orders SET lines_count=$3, total=$4, confirmed_total=$5, received_total=$6 WHERE tenant_id=$1 AND id=$2`,
    [tenantId, id, out.lines, out.total, out.confirmed, out.received]);
  return out;
}

export async function poView(c: PoolClient, tenantId: string, id: string, opts: { events?: boolean } = {}): Promise<any> {
  const po = await row<any>(c, `
    SELECT p.*, s.name AS supplier_name, s.phone AS supplier_phone, s.terms, s.credit_days,
           b.name AS branch_name, w.name AS warehouse_name, u.name AS created_by_name
      FROM purchase_orders p
      JOIN suppliers s ON s.id=p.supplier_id AND s.tenant_id=p.tenant_id
      LEFT JOIN branches b ON b.id=p.branch_id AND b.tenant_id=p.tenant_id
      LEFT JOIN warehouses w ON w.id=p.warehouse_id AND w.tenant_id=p.tenant_id
      LEFT JOIN users u ON u.id=p.created_by AND u.tenant_id=p.tenant_id
     WHERE p.tenant_id=$1 AND p.id=$2`, [tenantId, id]);
  if (!po) throw errors.notFound('Purchase order');
  const lines = await rows<any>(c, `
    SELECT l.*, pr.image_media_id, v.sku
      FROM purchase_order_lines l
      JOIN product_variants v ON v.id=l.variant_id AND v.tenant_id=l.tenant_id
      JOIN products pr ON pr.id=l.product_id AND pr.tenant_id=l.tenant_id
     WHERE l.tenant_id=$1 AND l.purchase_order_id=$2 ORDER BY l.sort, l.id`, [tenantId, id]);
  const events = opts.events
    ? await rows<any>(c, `SELECT at, status, source, note, data, actor_label FROM purchase_order_events WHERE tenant_id=$1 AND purchase_order_id=$2 ORDER BY at, id`, [tenantId, id])
    : [];
  // the key itself is never stored, so a screen can only say whether a door was opened, not re-open it
  const { portal_token_hash, ...safe } = po;
  return { order: { ...safe, has_portal: !!portal_token_hash }, lines, events };
}

/** What the supplier is allowed to see: their own order, and nothing about the shop's stock or margins. */
export function supplierFacing(po: any, lines: any[], store: { name: string; phone: string | null; currency: string }) {
  return {
    store: { name: store.name, phone: store.phone, currency: store.currency },
    order: {
      code: po.code, status: po.status, expected_on: po.expected_on, note: po.note, supplier_note: po.supplier_note,
      sent_at: po.sent_at, responded_at: po.responded_at, total: num(po.total), confirmed_total: num(po.confirmed_total),
      supplier_name: po.supplier_name, branch_name: po.branch_name,
    },
    lines: lines.map((l) => ({
      id: l.id, name: l.name, supplier_sku: l.supplier_sku, qty: num(l.qty), unit_cost: num(l.unit_cost),
      qty_confirmed: l.qty_confirmed === null ? null : num(l.qty_confirmed), supplier_note: l.supplier_note,
      total: m2(num(l.qty) * num(l.unit_cost)),
    })),
  };
}

/* ------------------------------------------------------------------ what to order */

export type Suggestion = {
  variant_id: string; product_id: string; name: string; sku: string | null; unit: string | null;
  on_hand: number; reserved: number; reorder_point: number; reorder_qty: number; suggested: number;
  supplier_id: string | null; supplier_name: string | null; supplier_sku: string | null; cost: number;
};

/**
 * What has fallen to its reorder point, and who the shop usually buys it from. This is a suggestion and
 * nothing else — it fills a draft the buyer then edits, because a shelf knows what ran out but not what is
 * worth ordering this week.
 */
export async function suggestions(c: PoolClient, tenantId: string, opts: { warehouseId?: string | null; supplierId?: string | null; limit?: number }): Promise<Suggestion[]> {
  const r = await rows<any>(c, `
    SELECT v.id AS variant_id, p.id AS product_id, p.name, coalesce(v.name, '') AS variant_name,
           coalesce(v.sku, p.sku) AS sku, u.symbol AS unit,
           coalesce(sum(l.on_hand), 0) AS on_hand, coalesce(sum(l.reserved), 0) AS reserved,
           max(coalesce(l.reorder_point, 0)) AS reorder_point, max(coalesce(l.reorder_qty, 0)) AS reorder_qty,
           sp.supplier_id, s.name AS supplier_name, sp.supplier_sku,
           coalesce(sp.cost, sp.last_cost, v.cost, 0) AS cost
      FROM product_variants v
      JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
      JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id
      LEFT JOIN stock_levels l ON l.tenant_id=v.tenant_id AND l.variant_id=v.id AND ($2::uuid IS NULL OR l.warehouse_id=$2::uuid)
      LEFT JOIN supplier_products sp ON sp.tenant_id=v.tenant_id AND sp.variant_id=v.id
        AND ($3::uuid IS NULL OR sp.supplier_id=$3::uuid) AND ($3::uuid IS NOT NULL OR sp.is_preferred)
      LEFT JOIN suppliers s ON s.id=sp.supplier_id AND s.tenant_id=sp.tenant_id
     WHERE v.tenant_id=$1 AND v.status='active' AND p.status='active' AND p.kind='product' AND p.track_inventory
       AND ($3::uuid IS NULL OR sp.supplier_id IS NOT NULL)
     GROUP BY v.id, p.id, p.name, v.name, v.sku, p.sku, u.symbol, sp.supplier_id, s.name, sp.supplier_sku, sp.cost, sp.last_cost, v.cost
    HAVING max(coalesce(l.reorder_point, 0)) > 0 AND coalesce(sum(l.on_hand), 0) - coalesce(sum(l.reserved), 0) <= max(coalesce(l.reorder_point, 0))
     ORDER BY (coalesce(sum(l.on_hand), 0) - coalesce(sum(l.reserved), 0)) - max(coalesce(l.reorder_point, 0)), p.name
     LIMIT $4`, [tenantId, opts.warehouseId ?? null, opts.supplierId ?? null, Math.min(300, opts.limit || 100)]);

  return r.map((x) => {
    const free = q4(num(x.on_hand) - num(x.reserved));
    const point = num(x.reorder_point);
    const want = num(x.reorder_qty) > 0 ? num(x.reorder_qty) : q4(Math.max(point - free, 1));
    return {
      variant_id: x.variant_id, product_id: x.product_id,
      name: x.variant_name ? `${x.name} — ${x.variant_name}` : x.name,
      sku: x.sku, unit: x.unit, on_hand: num(x.on_hand), reserved: num(x.reserved),
      reorder_point: point, reorder_qty: num(x.reorder_qty), suggested: want,
      supplier_id: x.supplier_id, supplier_name: x.supplier_name, supplier_sku: x.supplier_sku, cost: num(x.cost),
    };
  });
}
