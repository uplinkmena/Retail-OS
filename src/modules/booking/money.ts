import { PoolClient } from 'pg';
import { row } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor } from '../../platform/audit';
import { num } from '../inventory/service';
import { m2, taxConfig } from '../pos/service';
import { shiftTotals } from '../pos/shifts';
import { PosCtx, completeSale, type PaymentIn } from '../pos/sales';

/**
 * The money engine under the events hall, the rental shop and the laundry.
 *
 * Held money is not a sale. Cash taken against a booking goes into the drawer of the person taking it (their
 * open shift), so tonight's count includes it; card, wallet and transfer are recorded against the booking but
 * never touch the drawer. Money paid back leaves the drawer and can never be more than the drawer holds. The
 * one invoice that settles a booking spends what is held through the `deposit` method, checked in sales.ts.
 */

export type MoneyCtx = { tenantId: string; actor: Actor; userId: string | null; userLabel: string };
export type Method = 'cash' | 'card' | 'wallet' | 'transfer';

/** The caller's own open drawer; cash cannot be taken or paid back without one. */
async function myShift(c: PoolClient, ctx: MoneyCtx, shiftId?: string | null): Promise<string> {
  const sh = shiftId
    ? await row<any>(c, `SELECT id, status FROM shifts WHERE tenant_id=$1 AND id=$2 AND user_id=$3`, [ctx.tenantId, shiftId, ctx.userId])
    : await row<any>(c, `SELECT id, status FROM shifts WHERE tenant_id=$1 AND user_id=$2 AND status='open' ORDER BY opened_at DESC LIMIT 1`, [ctx.tenantId, ctx.userId]);
  if (!sh || sh.status !== 'open') throw errors.state('Open your shift first', 'افتح الوردية الأول عشان تستلم كاش');
  return sh.id;
}

/** Cash in against a booking (a drawer movement «in»); other methods are only recorded. Returns the shift used. */
export async function holdIn(c: PoolClient, ctx: MoneyCtx, input: { amount: number; method: Method; shift_id?: string | null; reason: string }): Promise<string | null> {
  const amount = m2(input.amount);
  if (amount <= 0) throw errors.validation('Amount must be positive', 'المبلغ لازم يكون أكبر من صفر');
  if (input.method !== 'cash') return null;
  const shift = await myShift(c, ctx, input.shift_id);
  await c.query(`INSERT INTO cash_movements(tenant_id, shift_id, kind, amount, reason, actor_id, actor_label) VALUES ($1,$2,'in',$3,$4,$5,$6)`,
    [ctx.tenantId, shift, amount, input.reason.slice(0, 200), ctx.userId, ctx.userLabel]);
  return shift;
}

/** Money back to the customer. Cash leaves the drawer, never more than it holds. Returns the shift used. */
export async function payOut(c: PoolClient, ctx: MoneyCtx, input: { amount: number; method: Method; shift_id?: string | null; reason: string }): Promise<string | null> {
  const amount = m2(input.amount);
  if (amount <= 0) throw errors.validation('Amount must be positive', 'المبلغ لازم يكون أكبر من صفر');
  if (input.method !== 'cash') return null;
  const shift = await myShift(c, ctx, input.shift_id);
  const t = await shiftTotals(c, ctx.tenantId, shift);
  if (amount > t.expected_cash + 0.004) throw errors.state('More than the drawer holds', `الدرج فيه ${t.expected_cash} بس`);
  await c.query(`INSERT INTO cash_movements(tenant_id, shift_id, kind, amount, reason, actor_id, actor_label) VALUES ($1,$2,'out',$3,$4,$5,$6)`,
    [ctx.tenantId, shift, amount, input.reason.slice(0, 200), ctx.userId, ctx.userLabel]);
  return shift;
}

/** One hidden service item per kind of booking, at 0 price, carrying the agreed amount on each invoice. */
export async function serviceVariant(c: PoolClient, tenantId: string, sku: string, name: string): Promise<string> {
  const had = await row<any>(c, `SELECT v.id FROM products p JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id WHERE p.tenant_id=$1 AND p.sku=$2 LIMIT 1`, [tenantId, sku]);
  if (had) return had.id;
  const unit = await row<any>(c, `SELECT id FROM units WHERE tenant_id=$1 ORDER BY (code='service') DESC, (code='piece') DESC, sort LIMIT 1`, [tenantId]);
  if (!unit) throw errors.state('The store has no units yet', 'لسه مافيش وحدات قياس');
  const p = await row<any>(c, `INSERT INTO products(tenant_id, kind, name, sku, base_unit_id, track_inventory, status) VALUES ($1,'service',$2,$3,$4,false,'active') RETURNING id`, [tenantId, name, sku, unit.id]);
  const v = await row<any>(c, `INSERT INTO product_variants(tenant_id, product_id, price, cost, is_default) VALUES ($1,$2,0,0,true) RETURNING id`, [tenantId, p!.id]);
  return v!.id;
}

/**
 * The settling invoice: one line for the agreed amount (the amount the customer pays, tax included), paid first
 * from what is held, then by whatever the customer pays now. With exclusive tax the line is priced back so the
 * invoice still totals the agreed amount.
 */
export async function settle(c: PoolClient, pos: PosCtx, input: {
  variantId: string; amount: number; note: string; customerId?: string | null; held: number; doc: { kind: 'event' | 'rental' | 'rental_security' | 'laundry' | 'job'; id: string } | null; rest?: PaymentIn[];
}): Promise<any> {
  const tax = taxConfig(pos.settings);
  const amount = m2(input.amount);
  const unit = tax.enabled && !tax.inclusive ? m2(amount / (1 + tax.rate / 100)) : amount;
  const fromHeld = m2(Math.min(input.held, amount));
  const payments: PaymentIn[] = [...(fromHeld > 0 ? [{ method: 'deposit' as const, amount: fromHeld }] : []), ...(input.rest || [])];
  const paid = m2(payments.reduce((n, p) => n + p.amount, 0));
  if (paid + 0.004 < amount) throw errors.validation('Not fully paid', `الباقي ${m2(amount - paid)} — ادفعه الأول`);
  const till: PosCtx = { ...pos, pos: { ...pos.pos, price_override: true }, can: (p: string) => (p === 'pos.price_override' ? true : pos.can(p)) };
  return completeSale(c, till, { lines: [{ variant_id: input.variantId, qty: 1, unit_price: unit }], customer_id: input.customerId ?? null, payments, note: input.note, deposit_doc: input.doc } as any);
}

export const held = (paid: any, back: any = 0) => m2(num(paid) - num(back));
