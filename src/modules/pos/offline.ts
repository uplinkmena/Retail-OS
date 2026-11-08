import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor, auditIn } from '../../platform/audit';
import { mediaUrl } from '../../platform/media';
import { InvSettings, num, q4 } from '../inventory/service';
import { notify } from '../messaging/service';
import { PosCtx, SaleIn, completeSale } from './sales';
import { m2, priceCart, taxConfig } from './service';
import { closeShift } from './shifts';

/**
 * The till when the line is down.
 *
 * Three rules hold this together, and every one of them exists because the alternative is worse:
 *
 * 1. **A sale that happened is a fact.** The till took the money and handed over the goods; the server's job
 *    on reconnection is to record that, not to re-decide it. So a replayed sale keeps the price the customer
 *    actually paid and never fails for want of stock — it goes negative and says so, because a shelf number
 *    that disagrees with reality is a thing to fix, not a reason to lose an invoice.
 * 2. **A fact may not happen twice.** Every action carries an id the till made before it first tried to send
 *    it, and `offline_actions` is unique on that id. A replay returns what happened the first time. A flaky
 *    connection, a refreshed tab and an impatient cashier are therefore all the same harmless thing.
 * 3. **Offline sells the shelf price and nothing else** — no offers, no points, no coupons, no credit. Those
 *    need the server to decide, and a decision made from a stale copy is a decision the shop has to honour
 *    without having made it. The difference between what was charged and what the shop's own rules would
 *    have charged is worked out at sync, written on the invoice as `offline_variance`, and told to somebody.
 */

export type OfflineCtx = {
  tenantId: string;
  actor: Actor;
  userId: string;
  userLabel: string;
  settings: any;
  timezone: string;
  modules: Set<string>;
  inv: InvSettings;
  can: (perm: string) => boolean;
};

export type OfflineAction = {
  client_id: string;
  kind: 'sale' | 'shift_close' | 'cash_move';
  at: string;                       // when the till did it, in its own clock
  data: any;
};
export type ActionResult = {
  client_id: string;
  status: 'applied' | 'refused' | 'duplicate';
  id?: string | null;
  code?: string | null;
  error?: string | null;
  variance?: number;
};

/* ------------------------------------------------------------------ the register's own copy of the shop */

export type SnapshotItem = {
  variant_id: string; product_id: string; name: string; variant_name: string | null; sku: string | null;
  barcodes: string[]; price: number; tax_rate: number; unit_symbol: string | null; allows_decimal: boolean;
  kind: string; track_inventory: boolean; serial_kind: string; track_expiry: boolean;
  on_hand: number; thumb: string | null; scale_plu: string | null;
  packs: { barcode: string | null; factor: number; price: number | null; unit: string | null }[];
};

/**
 * Everything one till needs to sell without asking anybody: the sellable catalogue of its own branch with
 * the barcodes on it, the price, the tax and what the shelf says. Photos are left as URLs — the service
 * worker already keeps those, and a base64 catalogue would be megabytes for nothing.
 */
export async function snapshot(
  c: PoolClient, tenantId: string,
  q: { warehouseId: string; limit: number; offset: number },
): Promise<{ items: SnapshotItem[]; total: number; limit: number; offset: number }> {
  const where = `p.tenant_id=$1 AND p.status='active' AND v.status='active'`;
  const items = await rows<any>(c, `
    SELECT v.id AS variant_id, p.id AS product_id, p.name, v.name AS variant_name, coalesce(v.sku, p.sku) AS sku,
           v.price, p.kind, p.track_inventory, p.serial_kind, p.track_expiry, p.scale_plu,
           coalesce(v.image_media_id, p.image_media_id) AS image_media_id,
           u.symbol AS unit_symbol, u.allows_decimal,
           coalesce(tr.rate, 0) AS tax_rate,
           coalesce(l.on_hand, 0) AS on_hand,
           coalesce((SELECT array_agg(b.code ORDER BY b.code) FROM barcodes b WHERE b.tenant_id=v.tenant_id AND b.variant_id=v.id AND b.product_unit_id IS NULL), '{}') AS barcodes,
           -- a pack (a carton of 24) is priced on the product and barcoded on the variant, so both are read
           coalesce((SELECT json_agg(json_build_object(
                       'barcode', (SELECT b2.code FROM barcodes b2 WHERE b2.tenant_id=pu.tenant_id AND b2.variant_id=v.id AND b2.product_unit_id=pu.id LIMIT 1),
                       'factor', pu.factor, 'price', pu.price, 'unit', pu2.symbol) ORDER BY pu.factor)
                     FROM product_units pu JOIN units pu2 ON pu2.id=pu.unit_id AND pu2.tenant_id=pu.tenant_id
                    WHERE pu.tenant_id=p.tenant_id AND pu.product_id=p.id AND pu.for_sale), '[]') AS packs
      FROM product_variants v
      JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
      LEFT JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id
      LEFT JOIN tax_rates tr ON tr.id=p.tax_rate_id AND tr.tenant_id=p.tenant_id
      LEFT JOIN stock_levels l ON l.tenant_id=v.tenant_id AND l.variant_id=v.id AND l.warehouse_id=$2
     WHERE ${where}
     ORDER BY p.name, v.id
     LIMIT $3 OFFSET $4`, [tenantId, q.warehouseId, q.limit, q.offset]);
  const n = await row<any>(c, `SELECT count(*)::int AS n FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id WHERE ${where}`, [tenantId]);
  return {
    items: items.map((x) => ({
      variant_id: x.variant_id, product_id: x.product_id, name: x.name, variant_name: x.variant_name, sku: x.sku,
      barcodes: x.barcodes || [], price: num(x.price), tax_rate: num(x.tax_rate),
      unit_symbol: x.unit_symbol, allows_decimal: !!x.allows_decimal, kind: x.kind,
      track_inventory: !!x.track_inventory, serial_kind: x.serial_kind, track_expiry: !!x.track_expiry,
      on_hand: num(x.on_hand), thumb: mediaUrl(x.image_media_id, 'sm'), scale_plu: x.scale_plu,
      packs: (x.packs || []).filter((k: any) => k && k.factor).map((k: any) => ({ barcode: k.barcode ?? null, factor: num(k.factor), price: k.price == null ? null : num(k.price), unit: k.unit ?? null })),
    })),
    total: n!.n, limit: q.limit, offset: q.offset,
  };
}

/* ------------------------------------------------------------------ replaying what the till did alone */

/** What the shop's own rules would have charged for this basket today, so the difference can be named. */
async function wouldHaveCharged(c: PoolClient, ctx: OfflineCtx, branchId: string, lines: any[]): Promise<number | null> {
  try {
    const q = await priceCart(c, {
      tenantId: ctx.tenantId, tax: taxConfig(ctx.settings), canOverridePrice: false, modules: ctx.modules,
      buyer: null, branchId, channel: 'pos', timezone: ctx.timezone, offers: true,
    }, { lines: lines.map((l: any) => ({ variant_id: l.variant_id, qty: l.qty })) });
    return q.total;
  } catch {
    // an item that has since been archived, a price list that changed — the comparison is a courtesy, not a gate
    return null;
  }
}

const KIND_AR: Record<string, string> = { sale: 'فاتورة', shift_close: 'تقفيل وردية', cash_move: 'حركة خزنة' };

/**
 * Applies one action, once. The caller runs each of these in its own transaction, so one refused action
 * never takes the rest of the batch down with it.
 */
export async function applyAction(
  c: PoolClient, ctx: OfflineCtx,
  reg: { id: string; branch_id: string; warehouse_id: string; name: string },
  a: OfflineAction,
): Promise<ActionResult> {
  const seen = await row<any>(c, `SELECT status, entity_id, code, error FROM offline_actions WHERE tenant_id=$1 AND client_id=$2`, [ctx.tenantId, a.client_id]);
  if (seen) return { client_id: a.client_id, status: 'duplicate', id: seen.entity_id, code: seen.code, error: seen.error };

  const taken = new Date(a.at);
  if (Number.isNaN(taken.getTime())) throw errors.validation('That is not a time', 'وقت العملية مش صالح');

  const write = async (status: 'applied' | 'refused', out: { entity_id?: string | null; code?: string | null; error?: string | null }) => {
    await c.query(`INSERT INTO offline_actions(tenant_id, client_id, kind, register_id, user_id, taken_at, status, entity_id, code, error, payload)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [ctx.tenantId, a.client_id, a.kind, reg.id, ctx.userId, taken, status, out.entity_id ?? null, out.code ?? null, out.error ?? null, JSON.stringify(a.data ?? {})]);
  };

  try {
    if (a.kind === 'sale') return await replaySale(c, ctx, reg, a, taken, write);
    if (a.kind === 'cash_move') return await replayCashMove(c, ctx, reg, a, taken, write);
    return await replayShiftClose(c, ctx, reg, a, taken, write);
  } catch (e: any) {
    // the till must be able to stop carrying this one: it is written down as refused, with the reason
    const why = e?.messageAr || e?.message || 'مرفوضة';
    await write('refused', { error: String(why).slice(0, 400) });
    await notify(c, ctx.tenantId, {
      kind: 'offline_refused', severity: 'danger', permission: 'pos.reprint', branchId: reg.branch_id,
      title: `${KIND_AR[a.kind] || a.kind} من «${reg.name}» اترفضت`,
      body: `${String(why).slice(0, 200)} — اتسجلت في سجل العمل بدون إنترنت.`, link: '/offline',
    }).catch(() => undefined);
    return { client_id: a.client_id, status: 'refused', error: String(why).slice(0, 400) };
  }
}

async function replaySale(
  c: PoolClient, ctx: OfflineCtx,
  reg: { id: string; branch_id: string; warehouse_id: string; name: string },
  a: OfflineAction, taken: Date,
  write: (s: 'applied' | 'refused', o: any) => Promise<void>,
): Promise<ActionResult> {
  // the till tried this basket online first, and the database may have saved it just as the line dropped: then it is that sale
  const made = await row<any>(c, `SELECT id, code FROM sales WHERE tenant_id=$1 AND client_id=$2`, [ctx.tenantId, a.client_id]);
  if (made) {
    await write('applied', { entity_id: made.id, code: made.code });
    return { client_id: a.client_id, status: 'duplicate', id: made.id, code: made.code };
  }
  const d = a.data || {};
  if (!Array.isArray(d.lines) || !d.lines.length) throw errors.validation('An empty basket', 'الفاتورة فاضية');
  if ((d.payments || []).some((p: any) => p.method === 'credit' || p.method === 'deposit')) {
    throw errors.validation('Offline sells for money on the spot', 'البيع بدون إنترنت كاش أو كارت بس — مفيش آجل ولا عربون');
  }
  // the drawer it was taken in must still be that cashier's own open one, or the money is counted by hand
  let shiftId: string | null = null;
  if (d.shift_id) {
    const sh = await row<any>(c, `SELECT id, status FROM shifts WHERE tenant_id=$1 AND id=$2 AND user_id=$3`, [ctx.tenantId, d.shift_id, ctx.userId]);
    if (sh?.status === 'open') shiftId = sh.id;
  }

  const posCtx: PosCtx = {
    tenantId: ctx.tenantId, actor: ctx.actor, userId: ctx.userId, userLabel: ctx.userLabel,
    register: { id: reg.id, branch_id: reg.branch_id, name: reg.name },
    branchId: reg.branch_id, warehouseId: reg.warehouse_id, shiftId,
    settings: ctx.settings, timezone: ctx.timezone,
    // the prices are what the customer paid; the shelf is allowed to go negative because the goods are gone
    pos: { max_discount_pct: 100, price_override: true, require_shift: false, park_hours: 24, receipt_footer: '', layout: 'auto' },
    inv: { ...ctx.inv, allow_negative: true },
    modules: ctx.modules, offers: false, authorized: null, lenientModifiers: true,
    can: (perm: string) => (perm === 'pos.price_override' || perm === 'pos.discount' ? true : ctx.can(perm)),
  };
  const input: SaleIn = {
    lines: d.lines, payments: d.payments || [], note: d.note ?? null,
    discount_amount: d.discount_amount ?? null, discount_pct: d.discount_pct ?? null, discount_reason: d.discount_reason ?? null,
    customer_id: d.customer_id ?? null,
  };
  const sale = await completeSale(c, posCtx, input);

  const online = await wouldHaveCharged(c, ctx, reg.branch_id, d.lines);
  const variance = online === null ? 0 : m2(num(sale.total) - online);
  // completed when it was really sold, not when it reached the server: a sale kept on the PC at 11:58 and sent at 00:05 is the
  // day it was made (the time is never later than now, whatever the PC's clock said)
  await c.query(`UPDATE sales SET client_id=$3, offline_at=$4, offline_variance=$5, completed_at=LEAST(completed_at, $4) WHERE tenant_id=$1 AND id=$2`,
    [ctx.tenantId, sale.id, a.client_id, taken, variance]);
  await write('applied', { entity_id: sale.id, code: sale.code });

  if (!shiftId && d.shift_id) {
    await notify(c, ctx.tenantId, {
      kind: 'offline_no_shift', severity: 'warn', permission: 'cash.shift', branchId: reg.branch_id,
      title: `فاتورة ${sale.code} وصلت بعد ما الوردية اتقفلت`,
      body: `اتباعت على «${reg.name}» وقت ما النت كان فاصل بمبلغ ${num(sale.total)}. مش متحسبة على أي درج — راجع الكاش بإيدك.`, link: '/offline',
    }).catch(() => undefined);
  }
  if (Math.abs(variance) >= 0.01) {
    await notify(c, ctx.tenantId, {
      kind: 'offline_variance', severity: 'warn', permission: 'report.view', branchId: reg.branch_id, link: '/offline',
      title: `فاتورة ${sale.code} اتحسبت بسعر مختلف`,
      body: variance > 0
        ? `العميل دفع ${Math.abs(variance)} زيادة عن اللي قواعد المحل كانت هتحسبه (العروض مابتشتغلش وقت ما النت فاصل).`
        : `الفاتورة أقل بـ ${Math.abs(variance)} من اللي قواعد المحل كانت هتحسبه.`,
    }).catch(() => undefined);
  }
  return { client_id: a.client_id, status: 'applied', id: sale.id, code: sale.code, variance };
}

async function replayCashMove(
  c: PoolClient, ctx: OfflineCtx,
  reg: { id: string; branch_id: string; warehouse_id: string; name: string },
  a: OfflineAction, taken: Date,
  write: (s: 'applied' | 'refused', o: any) => Promise<void>,
): Promise<ActionResult> {
  const d = a.data || {};
  const amount = m2(Number(d.amount) || 0);
  if (amount <= 0) throw errors.validation('Amount must be positive', 'المبلغ لازم يكون أكبر من صفر');
  if (!['in', 'out', 'expense'].includes(d.kind)) throw errors.validation('Unknown movement', 'نوع الحركة مش معروف');
  const sh = await row<any>(c, `SELECT id, status FROM shifts WHERE tenant_id=$1 AND id=$2 AND user_id=$3`, [ctx.tenantId, d.shift_id, ctx.userId]);
  if (!sh) throw errors.notFound('Shift');
  if (sh.status !== 'open') throw errors.state('That drawer is closed', 'الوردية دي اتقفلت — سجّل الحركة بإيدك');
  const m = await row<any>(c, `INSERT INTO cash_movements(tenant_id, shift_id, kind, amount, reason, actor_id, actor_label, at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, sh.id, d.kind, amount, d.reason || 'حركة بدون إنترنت', ctx.userId, ctx.userLabel, taken]);
  await write('applied', { entity_id: m!.id });
  return { client_id: a.client_id, status: 'applied', id: m!.id };
}

async function replayShiftClose(
  c: PoolClient, ctx: OfflineCtx,
  reg: { id: string; branch_id: string; warehouse_id: string; name: string },
  a: OfflineAction, taken: Date,
  write: (s: 'applied' | 'refused', o: any) => Promise<void>,
): Promise<ActionResult> {
  const d = a.data || {};
  const sh = await row<any>(c, `SELECT id, code, status FROM shifts WHERE tenant_id=$1 AND id=$2 AND user_id=$3`, [ctx.tenantId, d.shift_id, ctx.userId]);
  if (!sh) throw errors.notFound('Shift');
  if (sh.status !== 'open') {
    // closing twice is not an error the cashier can do anything about: it is already closed, which is the point
    await write('applied', { entity_id: sh.id, code: sh.code });
    return { client_id: a.client_id, status: 'applied', id: sh.id, code: sh.code };
  }
  const out = await closeShift(c, { tenantId: ctx.tenantId, actor: ctx.actor, userId: ctx.userId, userLabel: ctx.userLabel }, sh.id, {
    counted_cash: Number(d.counted_cash) || 0, note: d.note ?? null,
  });
  await write('applied', { entity_id: sh.id, code: sh.code });
  return { client_id: a.client_id, status: 'applied', id: sh.id, code: out?.code || sh.code };
}

/* ------------------------------------------------------------------ what the shop can see afterwards */

export async function offlineLog(
  c: PoolClient, tenantId: string,
  q: { register_id?: string | null; status?: string | null; limit: number; offset: number },
): Promise<any> {
  const where = `a.tenant_id=$1 AND ($2::uuid IS NULL OR a.register_id=$2) AND ($3::text IS NULL OR a.status=$3)`;
  const args = [tenantId, q.register_id ?? null, q.status ?? null];
  const items = await rows<any>(c, `
    SELECT a.*, r.name AS register_name, u.name AS user_name, s.code AS sale_code, s.total AS sale_total, s.offline_variance
      FROM offline_actions a
      LEFT JOIN registers r ON r.id=a.register_id AND r.tenant_id=a.tenant_id
      LEFT JOIN users u ON u.id=a.user_id AND u.tenant_id=a.tenant_id
      LEFT JOIN sales s ON s.id=a.entity_id AND s.tenant_id=a.tenant_id
     WHERE ${where} ORDER BY a.received_at DESC LIMIT $4 OFFSET $5`, [...args, q.limit, q.offset]);
  const n = await row<any>(c, `SELECT count(*)::int AS n FROM offline_actions a WHERE ${where}`, args);
  const sums = await row<any>(c, `
    SELECT count(*) FILTER (WHERE a.status='refused')::int AS refused,
           count(*) FILTER (WHERE a.status='applied')::int AS applied,
           coalesce(sum(s.offline_variance), 0) AS variance
      FROM offline_actions a LEFT JOIN sales s ON s.id=a.entity_id AND s.tenant_id=a.tenant_id
     WHERE a.tenant_id=$1`, [tenantId]);
  return { items, total: n!.n, limit: q.limit, offset: q.offset, counts: { applied: sums!.applied, refused: sums!.refused, variance: num(sums!.variance) } };
}

/** Marks the moment a till last took a full copy of the shop, so the shop can see a register going stale. */
export async function markSynced(c: PoolClient, tenantId: string, registerId: string, actor: Actor): Promise<void> {
  await c.query(`UPDATE registers SET synced_at=now() WHERE tenant_id=$1 AND id=$2`, [tenantId, registerId]);
  await auditIn(c, { tenantId, actor, action: 'pos.snapshot', target: { type: 'register', id: registerId } }).catch(() => undefined);
}

export const offlineQty = q4;
