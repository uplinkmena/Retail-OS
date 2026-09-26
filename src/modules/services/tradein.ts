import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { auditIn } from '../../platform/audit';
import { applyMove, assertStockable, itemLabel, num, receiveSerials, variantInfo } from '../inventory/service';
import { m2 } from '../pos/service';
import { AppointmentCtx } from './appointments';
import { nextTradeInCode } from './service';

/**
 * Buying a used device in.
 *
 * A quote is an opinion until somebody accepts it, so it is kept apart from the money: the offer, the
 * inspection behind it and the grade are written down first, and nothing moves until the customer says yes.
 * When it is taken in, the device goes onto the shelf through the M3 stock engine with its own IMEI, and the
 * customer is paid either out of the drawer or as credit on their account — both of which are somebody
 * else's ledger, kept honest by the same rules as always.
 */

export const GRADES = ['new', 'excellent', 'good', 'fair', 'poor', 'parts'] as const;
export const GRADE_AR: Record<string, string> = {
  new: 'جديد', excellent: 'ممتاز', good: 'كويس', fair: 'مقبول', poor: 'ضعيف', parts: 'قطع غيار',
};

async function load(c: PoolClient, tenantId: string, id: string, lock = false): Promise<any> {
  const t = await row<any>(c, `SELECT * FROM trade_ins WHERE tenant_id=$1 AND id=$2 ${lock ? 'FOR UPDATE' : ''}`, [tenantId, id]);
  if (!t) throw errors.notFound('Trade-in');
  return t;
}

export type TradeInIn = {
  branch_id: string; device: string; offered: number;
  customer_id?: string | null; customer_label?: string | null; phone?: string | null;
  imei?: string | null; grade?: typeof GRADES[number]; checks?: Record<string, any>; note?: string | null;
};

export async function quoteTradeIn(c: PoolClient, ctx: AppointmentCtx, input: TradeInIn): Promise<any> {
  const branch = await row<any>(c, `SELECT id, status FROM branches WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, input.branch_id]);
  if (!branch || branch.status !== 'active') throw errors.notFound('Branch');
  let label = input.customer_label ?? null;
  let phone = input.phone ?? null;
  if (input.customer_id) {
    const cust = await row<any>(c, `SELECT name, phone, status FROM customers WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, input.customer_id]);
    if (!cust) throw errors.notFound('Customer');
    label = label || cust.name; phone = phone || cust.phone;
  }
  if (!label) throw errors.validation('Whose device is this?', 'الجهاز ده بتاع مين؟');
  const imei = input.imei?.trim() || null;
  if (imei) {
    // the same handset cannot be halfway through two deals at once
    const clash = await row<any>(c, `SELECT code FROM trade_ins WHERE tenant_id=$1 AND upper(imei)=upper($2) AND status IN ('quoted','accepted','received')`, [ctx.tenantId, imei]);
    if (clash) throw errors.conflict('That device is already on another trade-in', `الجهاز ده على تقييم تاني (${clash.code})`);
  }
  const code = await nextTradeInCode(c, ctx.tenantId);
  const t = await row<any>(c, `
    INSERT INTO trade_ins(tenant_id, code, branch_id, customer_id, customer_label, phone, device, imei, grade, checks, offered, note, created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
    [ctx.tenantId, code, branch.id, input.customer_id ?? null, label, phone, input.device.trim(), imei,
     input.grade || 'good', JSON.stringify(input.checks || {}), m2(input.offered), input.note ?? null, ctx.userId]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'trade_in.quoted', branchId: branch.id, target: { type: 'trade_in', id: t!.id, label: code }, after: { device: input.device, offered: m2(input.offered), grade: input.grade || 'good' } });
  return t;
}

export async function answerTradeIn(c: PoolClient, ctx: AppointmentCtx, id: string, accepted: boolean, note?: string | null): Promise<any> {
  const t = await load(c, ctx.tenantId, id, true);
  if (t.status !== 'quoted') throw errors.state(`Trade-in is ${t.status}`, 'التقييم ده مش مستني رد');
  const next = await row<any>(c, `UPDATE trade_ins SET status=$3, note=coalesce($4, note) WHERE tenant_id=$1 AND id=$2 RETURNING *`,
    [ctx.tenantId, id, accepted ? 'accepted' : 'rejected', note ?? null]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: `trade_in.${accepted ? 'accepted' : 'rejected'}`, branchId: t.branch_id, target: { type: 'trade_in', id, label: t.code } });
  return next;
}

/**
 * Taking the device in and paying for it. The handset lands on the shelf as real stock at what it cost the
 * shop, and the money leaves by one of two doors that both keep their own book: the drawer, or the
 * customer's account as credit they can spend here.
 */
export async function receiveTradeIn(
  c: PoolClient, ctx: AppointmentCtx, id: string,
  input: { variant_id: string; warehouse_id: string; payout: 'cash' | 'credit'; shift_id?: string | null; note?: string | null },
): Promise<any> {
  const t = await load(c, ctx.tenantId, id, true);
  if (t.status === 'received') throw errors.state('Already taken in', 'الجهاز اتستلم خلاص');
  if (t.status !== 'accepted') throw errors.state(`Trade-in is ${t.status}`, 'لازم العميل يوافق على التقييم الأول');
  const amount = num(t.offered);
  const v = assertStockable((await variantInfo(c, ctx.tenantId, [input.variant_id])).get(input.variant_id), 'Item');
  const wh = await row<any>(c, `SELECT id FROM warehouses WHERE tenant_id=$1 AND id=$2 AND status='active'`, [ctx.tenantId, input.warehouse_id]);
  if (!wh) throw errors.notFound('Warehouse');
  if (input.payout === 'credit' && !t.customer_id) throw errors.validation('Credit needs a customer account', 'الرصيد لازم يكون على حساب عميل');

  const moveCtx = { tenantId: ctx.tenantId, actor: ctx.actor, settings: ctx.inv };
  const common = { warehouseId: wh.id, variantId: v.variant_id, productId: v.product_id, reason: 'purchase' as const, docType: 'trade_in' as const, docId: t.id, docCode: t.code, note: `${t.device}${t.imei ? ` · ${t.imei}` : ''}` };
  if (v.serial_kind !== 'none') {
    if (!t.imei) throw errors.validation('This item is tracked by serial', `«${itemLabel(v)}» متابَع بالسيريال — اكتب الـ IMEI`);
    const [sid] = await receiveSerials(c, ctx.tenantId, { warehouseId: wh.id, variantId: v.variant_id, productId: v.product_id }, v, [t.imei], null, amount);
    await applyMove(c, moveCtx, { ...common, qty: 1, unitCost: amount, serialId: sid });
  } else {
    await applyMove(c, moveCtx, { ...common, qty: 1, unitCost: amount });
  }

  if (amount > 0) {
    if (input.payout === 'cash') {
      if (!input.shift_id) throw errors.validation('Which drawer is the money coming out of?', 'الفلوس هتطلع من أنهي درج؟');
      const sh = await row<any>(c, `SELECT id, status FROM shifts WHERE tenant_id=$1 AND id=$2 AND user_id=$3`, [ctx.tenantId, input.shift_id, ctx.userId]);
      if (!sh || sh.status !== 'open') throw errors.state('No open drawer', 'مفيش وردية مفتوحة باسمك');
      await c.query(`INSERT INTO cash_movements(tenant_id, shift_id, kind, amount, reason, actor_id, actor_label) VALUES ($1,$2,'expense',$3,$4,$5,$6)`,
        [ctx.tenantId, input.shift_id, amount, `شراء مستعمل ${t.code} — ${t.device}`, ctx.userId, ctx.userLabel]);
    } else {
      // credit has to land on an account somebody can look up later; a name written on a ticket is not one
      if (!t.customer_id) throw errors.validation('Credit needs a customer account', 'الرصيد لازم يتحط على حساب عميل — اربط التقييم بعميل أو ادفع كاش');
      const cust = await row<any>(c, `SELECT id, name, balance FROM customers WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, t.customer_id]);
      if (!cust) throw errors.notFound('Customer');
      const after = m2(num(cust.balance) - amount);
      await c.query(`UPDATE customers SET balance=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, cust.id, after]);
      await c.query(`INSERT INTO customer_ledger(tenant_id, customer_id, kind, amount, balance_after, note, actor_id, actor_label)
        VALUES ($1,$2,'adjustment',$3,$4,$5,$6,$7)`, [ctx.tenantId, cust.id, -amount, after, `شراء مستعمل ${t.code} — ${t.device}`, ctx.userId, ctx.userLabel]);
    }
  }

  const next = await row<any>(c, `UPDATE trade_ins SET status='received', payout=$3, variant_id=$4, warehouse_id=$5, received_at=now(), note=coalesce($6, note)
     WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, input.payout, v.variant_id, wh.id, input.note ?? null]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'trade_in.received', branchId: t.branch_id, target: { type: 'trade_in', id, label: t.code }, after: { amount, payout: input.payout, item: itemLabel(v) } });
  return next;
}

export async function tradeInView(c: PoolClient, tenantId: string, id: string): Promise<any> {
  const t = await row<any>(c, `
    SELECT t.*, b.name AS branch_name, cu.name AS customer_name, u.name AS created_by_name,
           coalesce(v.name, p.name) AS item_label
      FROM trade_ins t
      LEFT JOIN branches b ON b.id=t.branch_id AND b.tenant_id=t.tenant_id
      LEFT JOIN customers cu ON cu.id=t.customer_id AND cu.tenant_id=t.tenant_id
      LEFT JOIN users u ON u.id=t.created_by AND u.tenant_id=t.tenant_id
      LEFT JOIN product_variants v ON v.id=t.variant_id AND v.tenant_id=t.tenant_id
      LEFT JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
     WHERE t.tenant_id=$1 AND t.id=$2`, [tenantId, id]);
  if (!t) throw errors.notFound('Trade-in');
  return { trade_in: t };
}
