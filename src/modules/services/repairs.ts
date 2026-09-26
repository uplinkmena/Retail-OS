import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { auditIn } from '../../platform/audit';
import { num, q4, syncReserved, variantInfo } from '../inventory/service';
import { PaymentIn, PosCtx, completeSale } from '../pos/sales';
import { m2 } from '../pos/service';
import { AppointmentCtx, branchWarehouse } from './appointments';
import { REPAIR_STATUS_AR, nextRepairCode } from './service';
import { issueWarranty } from './warranty';
import { onRepairMoved, onRepairQuote } from './hooks';

/**
 * The bench: somebody's device, a fault, and a price they agreed to before anybody opened it.
 *
 * The ticket is the promise. It carries what came in with the device, what the customer said was wrong, what
 * the technician found, and — kept apart from both — the quote and the customer's own answer to it, with the
 * time it was given. Parts leave the shelf when the device is handed back and paid for, through the till's
 * own engine, so the workshop never keeps a second stock book — but from the moment the customer agrees they
 * are *spoken for*: a reservation holds them, so nobody sells the last screen out from under a bench that is
 * already committed to it.
 */

export const REPAIR_STATUSES = ['received', 'diagnosing', 'waiting_approval', 'approved', 'declined', 'repairing', 'ready', 'delivered', 'irreparable', 'cancelled'] as const;
export type RepairStatus = (typeof REPAIR_STATUSES)[number];
const NEXT: Record<RepairStatus, RepairStatus[]> = {
  received: ['diagnosing', 'waiting_approval', 'repairing', 'irreparable', 'cancelled'],
  diagnosing: ['waiting_approval', 'repairing', 'irreparable', 'cancelled'],
  waiting_approval: ['approved', 'declined', 'cancelled'],
  approved: ['repairing', 'irreparable', 'cancelled'],
  declined: ['ready', 'cancelled'],                   // nothing was done; the customer takes it back
  repairing: ['ready', 'irreparable', 'waiting_approval'],
  ready: ['delivered', 'repairing'],
  irreparable: ['ready', 'cancelled'],
  delivered: [], cancelled: [],
};
export const canMoveRepair = (from: RepairStatus, to: RepairStatus) => NEXT[from]?.includes(to) ?? false;
export const LABOUR_SKU = '__labour__';

async function event(c: PoolClient, ctx: AppointmentCtx, id: string, status: string, note?: string | null, data?: any) {
  await c.query(`INSERT INTO repair_events(tenant_id, repair_id, status, note, data, actor_id, actor_label) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [ctx.tenantId, id, status, note ?? null, JSON.stringify(data || {}), ctx.userId, ctx.userLabel]);
}
async function load(c: PoolClient, tenantId: string, id: string, lock = false): Promise<any> {
  const r = await row<any>(c, `SELECT * FROM repair_tickets WHERE tenant_id=$1 AND id=$2 ${lock ? 'FOR UPDATE' : ''}`, [tenantId, id]);
  if (!r) throw errors.notFound('Repair');
  return r;
}

/** The service line a repair's labour is invoiced on, made once and reused. */
export async function labourVariant(c: PoolClient, tenantId: string): Promise<string> {
  const found = await row<any>(c, `SELECT v.id FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
     WHERE v.tenant_id=$1 AND p.sku=$2 AND v.is_default LIMIT 1`, [tenantId, LABOUR_SKU]);
  if (found) return found.id as string;
  const unit = await row<any>(c, `SELECT id FROM units WHERE tenant_id=$1 ORDER BY (code='service') DESC, (code='piece') DESC, sort LIMIT 1`, [tenantId]);
  if (!unit) throw errors.state('The store has no units yet', 'المتجر لسه مافيهوش وحدات');
  const p = await row<any>(c, `INSERT INTO products(tenant_id, kind, name, name_en, sku, base_unit_id, track_inventory, status)
     VALUES ($1,'service','أجرة صيانة','Repair labour',$2,$3,false,'active') RETURNING id`, [tenantId, LABOUR_SKU, unit.id]);
  const v = await row<any>(c, `INSERT INTO product_variants(tenant_id, product_id, sku, price, cost, is_default) VALUES ($1,$2,$3,0,0,true) RETURNING id`,
    [tenantId, p!.id, LABOUR_SKU]);
  return v!.id as string;
}

export type RepairIn = {
  branch_id: string; device: string; fault: string;
  customer_id?: string | null; customer_label?: string | null; phone?: string | null;
  imei?: string | null; unlock_note?: string | null; accessories?: string | null;
  technician_id?: string | null; promised_at?: string | null; warranty_days?: number; note?: string | null;
};

export async function openRepair(c: PoolClient, ctx: AppointmentCtx, input: RepairIn): Promise<any> {
  const branch = await row<any>(c, `SELECT id, status FROM branches WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, input.branch_id]);
  if (!branch || branch.status !== 'active') throw errors.notFound('Branch');
  let label = input.customer_label ?? null;
  let phone = input.phone ?? null;
  if (input.customer_id) {
    const cust = await row<any>(c, `SELECT name, phone, status FROM customers WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, input.customer_id]);
    if (!cust) throw errors.notFound('Customer');
    if (cust.status !== 'active') throw errors.state('This account is blocked', 'الحساب ده موقوف');
    label = label || cust.name; phone = phone || cust.phone;
  }
  if (!label) throw errors.validation('Whose device is this?', 'الجهاز ده بتاع مين؟');

  const code = await nextRepairCode(c, ctx.tenantId);
  const r = await row<any>(c, `
    INSERT INTO repair_tickets(tenant_id, code, branch_id, customer_id, customer_label, phone, device, imei, unlock_note,
                               accessories, fault, technician_id, promised_at, warranty_days, note, created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
    [ctx.tenantId, code, branch.id, input.customer_id ?? null, label, phone, input.device.trim(),
     input.imei?.trim() || null, input.unlock_note ?? null, input.accessories ?? null, input.fault.trim(),
     input.technician_id ?? null, input.promised_at ?? null, Math.max(0, Number(input.warranty_days) || 0), input.note ?? null, ctx.userId]);
  await event(c, ctx, r!.id, 'received', input.fault, { device: input.device, imei: input.imei || null });
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'repair.opened', branchId: branch.id, target: { type: 'repair', id: r!.id, label: code }, after: { device: input.device, customer: label } });
  await onRepairMoved(c, ctx.tenantId, r, 'received');
  return r;
}

/** What the technician found, and what it will cost. Quoting is what puts a ticket in front of a customer. */
export async function quoteRepair(c: PoolClient, ctx: AppointmentCtx, id: string, input: { diagnosis: string; quote_amount: number; quote_note?: string | null; labour_amount?: number | null; warranty_days?: number | null; technician_id?: string | null }): Promise<any> {
  const r = await load(c, ctx.tenantId, id, true);
  if (['delivered', 'cancelled'].includes(r.status)) throw errors.state(`Repair is ${r.status}`, 'التذكرة دي اتقفلت');
  const amount = m2(input.quote_amount);
  if (amount < 0) throw errors.validation('That is not a price', 'السعر مش صالح');
  const next = await row<any>(c, `
    UPDATE repair_tickets SET diagnosis=$3, quote_amount=$4, quote_note=$5, status='waiting_approval',
      labour_amount=coalesce($6, labour_amount), warranty_days=coalesce($7, warranty_days), technician_id=coalesce($8::uuid, technician_id),
      approved_at=NULL, declined_at=NULL, approved_by=NULL
     WHERE tenant_id=$1 AND id=$2 RETURNING *`,
    [ctx.tenantId, id, input.diagnosis.trim(), amount, input.quote_note ?? null,
     input.labour_amount ?? null, input.warranty_days ?? null, input.technician_id ?? null]);
  await event(c, ctx, id, 'waiting_approval', input.diagnosis, { quote: amount });
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'repair.quoted', branchId: r.branch_id, target: { type: 'repair', id, label: r.code }, after: { quote: amount } });
  await onRepairQuote(c, ctx.tenantId, next);
  return next;
}

/** The customer's own answer, written down with the time and who took it — never assumed from silence. */
export async function answerQuote(c: PoolClient, ctx: AppointmentCtx, id: string, input: { approved: boolean; by?: string | null; note?: string | null }): Promise<any> {
  const r = await load(c, ctx.tenantId, id, true);
  if (r.status !== 'waiting_approval') throw errors.state(`Repair is ${r.status}`, `التذكرة «${REPAIR_STATUS_AR[r.status] || r.status}» — مش مستنية موافقة`);
  const to = input.approved ? 'approved' : 'declined';
  const next = await row<any>(c, `
    UPDATE repair_tickets SET status=$3, approved_at = CASE WHEN $4 THEN now() END, declined_at = CASE WHEN NOT $4 THEN now() END, approved_by=$5
     WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, to, input.approved, input.by || r.customer_label]);
  if (to === 'approved') await holdParts(c, ctx, next);
  if (to === 'declined') await freeParts(c, ctx, next, 'released');
  await event(c, ctx, id, to, input.note ?? null, { by: input.by || r.customer_label, quote: num(r.quote_amount) });
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: `repair.${to}`, branchId: r.branch_id, target: { type: 'repair', id, label: r.code }, after: { by: input.by || r.customer_label } });
  await onRepairMoved(c, ctx.tenantId, next, to as RepairStatus);
  return next;
}

export async function moveRepair(c: PoolClient, ctx: AppointmentCtx, id: string, to: RepairStatus, note?: string | null): Promise<any> {
  const r = await load(c, ctx.tenantId, id, true);
  if (r.status === to) return r;
  if (to === 'delivered') throw errors.state('Hand it over by taking the money', 'سلّم الجهاز من زرار «تسليم وحساب»');
  if (!canMoveRepair(r.status, to)) throw errors.state(`Cannot go from ${r.status} to ${to}`, `«${REPAIR_STATUS_AR[r.status]}» مينفعش تبقى «${REPAIR_STATUS_AR[to]}»`);
  const next = await row<any>(c, `
    UPDATE repair_tickets SET status=$3, ready_at = CASE WHEN $3='ready' THEN now() ELSE ready_at END, note = coalesce($4, note)
     WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, to, note ?? null]);
  // a ticket that will never be fitted gives the shelf back to whoever else wants it
  if (to === 'cancelled' || to === 'irreparable') await freeParts(c, ctx, next, 'released');
  await event(c, ctx, id, to, note ?? null);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: `repair.${to}`, branchId: r.branch_id, target: { type: 'repair', id, label: r.code }, before: { status: r.status }, after: { status: to } });
  await onRepairMoved(c, ctx.tenantId, next, to);
  return next;
}

/* ---------------- the shelf between agreeing and handing over ---------------- */

/**
 * Holds the parts a ticket has been promised. The same reservation table an order uses, so «المتاح» is one
 * number for the whole shop. A part that cannot be covered is *not* refused here — the customer has already
 * agreed to the price and the device is on the bench; the ticket says what it needs and the shelf says what
 * it has, and the shop is the one who decides. Nothing is held twice: a part already holding a reservation
 * is skipped.
 */
export async function holdParts(c: PoolClient, ctx: AppointmentCtx, repair: any): Promise<number> {
  const wh = await branchWarehouse(c, ctx.tenantId, repair.branch_id);
  const parts = await rows<any>(c, `SELECT * FROM repair_parts WHERE tenant_id=$1 AND repair_id=$2 AND taken_at IS NULL AND reservation_id IS NULL FOR UPDATE`, [ctx.tenantId, repair.id]);
  let held = 0;
  for (const p of parts) {
    const v = (await variantInfo(c, ctx.tenantId, [p.variant_id])).get(p.variant_id);
    if (!v || v.kind === 'service' || !v.track_inventory) continue;
    const r = await row<any>(c, `INSERT INTO stock_reservations(tenant_id, warehouse_id, variant_id, product_id, qty, ref_type, ref_id, customer_label, note, created_by)
      VALUES ($1,$2,$3,$4,$5,'repair',$6,$7,$8,$9) RETURNING id`,
      [ctx.tenantId, wh, p.variant_id, p.product_id, q4(num(p.qty)), repair.id, repair.customer_label, repair.code, ctx.userId]);
    await c.query(`UPDATE repair_parts SET reservation_id=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, p.id, r!.id]);
    await syncReserved(c, ctx.tenantId, wh, p.variant_id);
    held++;
  }
  return held;
}

/** Lets the hold go: 'fulfilled' when the part left on this ticket, 'released' when the ticket died. */
export async function freeParts(c: PoolClient, ctx: AppointmentCtx, repair: any, how: 'released' | 'fulfilled'): Promise<void> {
  const held = await rows<any>(c, `SELECT id, warehouse_id, variant_id FROM stock_reservations WHERE tenant_id=$1 AND ref_type='repair' AND ref_id=$2 AND status='held' FOR UPDATE`, [ctx.tenantId, repair.id]);
  if (!held.length) return;
  await c.query(`UPDATE stock_reservations SET status=$3, released_by=$4, released_at=now() WHERE tenant_id=$1 AND ref_type='repair' AND ref_id=$2 AND status='held'`,
    [ctx.tenantId, repair.id, how, ctx.userId]);
  await c.query(`UPDATE repair_parts SET reservation_id=NULL WHERE tenant_id=$1 AND repair_id=$2`, [ctx.tenantId, repair.id]);
  for (const h of held) await syncReserved(c, ctx.tenantId, h.warehouse_id, h.variant_id);
}

/* ---------------- parts ---------------- */

export async function addPart(c: PoolClient, ctx: AppointmentCtx, id: string, input: { variant_id: string; qty: number; unit_price?: number | null; serials?: string[]; note?: string | null }): Promise<any> {
  const r = await load(c, ctx.tenantId, id, true);
  if (['delivered', 'cancelled'].includes(r.status)) throw errors.state(`Repair is ${r.status}`, 'التذكرة دي اتقفلت');
  const info = (await variantInfo(c, ctx.tenantId, [input.variant_id])).get(input.variant_id);
  if (!info) throw errors.notFound('Part');
  const qty = q4(input.qty);
  if (qty <= 0) throw errors.validation('Quantity must be positive', 'الكمية لازم تكون أكبر من صفر');
  const price = input.unit_price === undefined || input.unit_price === null
    ? num((await row<any>(c, `SELECT price FROM product_variants WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, input.variant_id]))?.price)
    : m2(input.unit_price);
  const part = await row<any>(c, `
    INSERT INTO repair_parts(tenant_id, repair_id, variant_id, product_id, name, qty, unit_price, serials, note)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [ctx.tenantId, id, info.variant_id, info.product_id, info.variant_name ? `${info.name} — ${info.variant_name}` : info.name, qty, price, input.serials || [], input.note ?? null]);
  await recalcRepair(c, ctx.tenantId, id);
  // once the customer has agreed, anything added after that is spoken for the moment it is written
  if (['approved', 'repairing', 'ready'].includes(r.status)) await holdParts(c, ctx, r);
  await event(c, ctx, id, 'part_added', part!.name, { qty, price });
  return part;
}

export async function removePart(c: PoolClient, ctx: AppointmentCtx, id: string, partId: string): Promise<void> {
  const r = await load(c, ctx.tenantId, id, true);
  if (['delivered', 'cancelled'].includes(r.status)) throw errors.state(`Repair is ${r.status}`, 'التذكرة دي اتقفلت');
  const gone = await row<any>(c, `DELETE FROM repair_parts WHERE tenant_id=$1 AND repair_id=$2 AND id=$3 AND taken_at IS NULL RETURNING name, reservation_id, variant_id`, [ctx.tenantId, id, partId]);
  if (!gone) throw errors.notFound('Part');
  if (gone.reservation_id) {
    const held = await row<any>(c, `UPDATE stock_reservations SET status='released', released_by=$3, released_at=now()
       WHERE tenant_id=$1 AND id=$2 AND status='held' RETURNING warehouse_id, variant_id`, [ctx.tenantId, gone.reservation_id, ctx.userId]);
    if (held) await syncReserved(c, ctx.tenantId, held.warehouse_id, held.variant_id);
  }
  await recalcRepair(c, ctx.tenantId, id);
  await event(c, ctx, id, 'part_removed', gone.name);
}

/** The parts total is always re-added from the parts, so the ticket's figure is never typed by anyone. */
export async function recalcRepair(c: PoolClient, tenantId: string, id: string): Promise<number> {
  const r = await row<any>(c, `SELECT coalesce(sum(qty * unit_price), 0) AS n FROM repair_parts WHERE tenant_id=$1 AND repair_id=$2`, [tenantId, id]);
  const total = m2(num(r!.n));
  await c.query(`UPDATE repair_tickets SET parts_total=$3 WHERE tenant_id=$1 AND id=$2`, [tenantId, id, total]);
  return total;
}

/* ---------------- handing it back ---------------- */

/**
 * The device goes home and the bill is paid: the parts leave the shelf through the till's own engine, the
 * labour is one service line, and a ticket that promised a warranty issues it there and then.
 */
export async function deliverRepair(
  c: PoolClient, ctx: AppointmentCtx, id: string,
  input: { payments: PaymentIn[]; register?: { id: string; branch_id: string; name: string } | null; shiftId?: string | null; note?: string | null },
): Promise<any> {
  const r = await load(c, ctx.tenantId, id, true);
  if (r.status === 'delivered') throw errors.state('Already handed over', 'الجهاز اتسلّم خلاص');
  if (!['ready', 'declined', 'irreparable'].includes(r.status)) throw errors.state(`Repair is ${r.status}`, `التذكرة «${REPAIR_STATUS_AR[r.status]}» — مش جاهزة للتسليم`);
  const parts = await rows<any>(c, `SELECT * FROM repair_parts WHERE tenant_id=$1 AND repair_id=$2 ORDER BY id`, [ctx.tenantId, id]);
  const labour = m2(num(r.labour_amount));

  const lines: any[] = parts.map((p) => ({ variant_id: p.variant_id, qty: num(p.qty), unit_price: num(p.unit_price), serials: p.serials?.length ? p.serials : undefined, note: r.code }));
  if (labour > 0) lines.push({ variant_id: await labourVariant(c, ctx.tenantId), qty: 1, unit_price: labour, note: `${r.code} — ${r.device}` });
  if (!lines.length) {
    // nothing to charge for: a device that was never opened still goes home, with a line saying so
    const out = await row<any>(c, `UPDATE repair_tickets SET status='delivered', delivered_at=now() WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id]);
    await event(c, ctx, id, 'delivered', input.note ?? null, { free: true });
    await onRepairMoved(c, ctx.tenantId, out, 'delivered');
    return { repair: out, sale: null, warranty: null };
  }

  const posCtx: PosCtx = {
    tenantId: ctx.tenantId, actor: ctx.actor, userId: ctx.userId || '', userLabel: ctx.userLabel,
    register: input.register ?? null, branchId: r.branch_id, warehouseId: await branchWarehouse(c, ctx.tenantId, r.branch_id),
    shiftId: input.shiftId ?? null, settings: ctx.settings, timezone: ctx.timezone,
    pos: { max_discount_pct: 100, price_override: true, require_shift: false, park_hours: 24, receipt_footer: '', layout: 'auto' },
    inv: ctx.inv, modules: ctx.modules, authorized: null, offers: false,
    can: (perm: string) => (perm === 'pos.price_override' || perm === 'pos.discount' ? true : ctx.can(perm)),
  };
  const sale = await completeSale(c, posCtx, {
    lines, customer_id: r.customer_id, payments: input.payments, repair_id: r.id,
    note: [r.code, r.device, input.note].filter(Boolean).join(' · '),
  });
  // the hold ends the moment the goods really leave, on the same transaction they leave in
  await freeParts(c, ctx, r, 'fulfilled');
  await c.query(`UPDATE repair_parts SET taken_at=now() WHERE tenant_id=$1 AND repair_id=$2 AND taken_at IS NULL`, [ctx.tenantId, id]);

  let warranty: any = null;
  if (Number(r.warranty_days) > 0 && ctx.modules.has('warranty')) {
    warranty = await issueWarranty(c, ctx, {
      source: 'repair', customer_id: r.customer_id, customer_label: r.customer_label, phone: r.phone,
      item_label: r.device, serial: r.imei, repair_id: r.id, sale_id: sale.id,
      days: Number(r.warranty_days), terms: r.diagnosis ? `إصلاح: ${r.diagnosis}` : null,
    });
  }
  const out = await row<any>(c, `UPDATE repair_tickets SET status='delivered', delivered_at=now(), sale_id=$3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, sale.id]);
  await event(c, ctx, id, 'delivered', input.note ?? null, { sale: sale.code, total: num(sale.total), warranty: warranty?.code || null });
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'repair.delivered', branchId: r.branch_id, target: { type: 'repair', id, label: r.code }, after: { sale: sale.code, total: num(sale.total) } });
  await onRepairMoved(c, ctx.tenantId, out, 'delivered');
  return { repair: out, sale, warranty };
}

export async function repairView(c: PoolClient, tenantId: string, id: string): Promise<any> {
  const r = await row<any>(c, `
    SELECT t.*, b.name AS branch_name, u.name AS technician_name, cu.name AS customer_name, s.code AS sale_code, cb.name AS created_by_name
      FROM repair_tickets t
      LEFT JOIN branches b ON b.id=t.branch_id AND b.tenant_id=t.tenant_id
      LEFT JOIN users u ON u.id=t.technician_id AND u.tenant_id=t.tenant_id
      LEFT JOIN users cb ON cb.id=t.created_by AND cb.tenant_id=t.tenant_id
      LEFT JOIN customers cu ON cu.id=t.customer_id AND cu.tenant_id=t.tenant_id
      LEFT JOIN sales s ON s.id=t.sale_id AND s.tenant_id=t.tenant_id
     WHERE t.tenant_id=$1 AND t.id=$2`, [tenantId, id]);
  if (!r) throw errors.notFound('Repair');
  return {
    repair: r,
    parts: await rows<any>(c, `SELECT * FROM repair_parts WHERE tenant_id=$1 AND repair_id=$2 ORDER BY id`, [tenantId, id]),
    events: await rows<any>(c, `SELECT at, status, note, data, actor_label FROM repair_events WHERE tenant_id=$1 AND repair_id=$2 ORDER BY at, id`, [tenantId, id]),
    warranties: await rows<any>(c, `SELECT id, code, ends_on, status FROM warranties WHERE tenant_id=$1 AND repair_id=$2 ORDER BY created_at DESC`, [tenantId, id]),
  };
}
