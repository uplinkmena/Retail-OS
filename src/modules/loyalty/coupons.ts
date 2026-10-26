import { PoolClient } from 'pg';
import { row } from '../../platform/db';
import { errors } from '../../platform/errors';
import { num } from '../inventory/service';
import { m2 } from '../pos/service';
import { LoyaltyCtx, LoyaltySettings, loyaltySettings, pointsValue, tierByKey } from './service';

/**
 * Coupons, and the three ways a basket can get cheaper without a cashier deciding it.
 *
 * A tier discount, a coupon and points spent are all the shop's own rules, so they are worked out here and
 * applied as an *allowance* — a discount the cashier's own limit does not govern, because it is not their
 * judgement being exercised. A discount the cashier chooses still goes through the M4 limit and the manager.
 */

export type Coupon = {
  id: string; code: string; name: string | null; kind: 'percent' | 'amount'; value: number;
  max_discount: number | null; min_order: number; starts_at: string | null; ends_at: string | null;
  usage_limit: number | null; per_customer_limit: number; customer_id: string | null; branch_id: string | null;
  channels: string[]; used_count: number; status: string;
};

export type CouponCheck = { coupon: Coupon; discount: number };

/**
 * Is this code usable, by this person, on this basket, here, now? Every "no" is a sentence the cashier can
 * read out to the customer instead of a shrug.
 */
export async function checkCoupon(
  c: PoolClient,
  tenantId: string,
  code: string,
  ctx: { goods: number; customerId?: string | null; branchId?: string | null; channel: 'pos' | 'online' },
): Promise<CouponCheck> {
  const cp = await row<Coupon>(c, `
    SELECT id, code, name, kind, value, max_discount, min_order, starts_at, ends_at, usage_limit, per_customer_limit,
           customer_id, branch_id, channels, used_count, status
      FROM coupons WHERE tenant_id=$1 AND upper(code)=upper($2)`, [tenantId, code.trim()]);
  if (!cp) throw errors.notFound('Coupon');
  if (cp.status !== 'active') throw errors.state('This coupon is not active', `الكوبون «${cp.code}» موقوف`);
  if (!cp.channels.includes(ctx.channel)) {
    throw errors.state('Not usable here', ctx.channel === 'pos' ? 'الكوبون ده للطلب أونلاين بس' : 'الكوبون ده للشراء من {place} بس');
  }
  if (cp.branch_id && ctx.branchId && cp.branch_id !== ctx.branchId) throw errors.state('Wrong branch', 'الكوبون ده مش للفرع ده');
  if (cp.customer_id && cp.customer_id !== ctx.customerId) throw errors.state('This coupon belongs to someone else', 'الكوبون ده مخصوص لعميل تاني');

  // its own parameters: postgres cannot type one a statement never uses
  const when = await row<any>(c, `SELECT
      ($1::timestamptz IS NOT NULL AND now() < $1::timestamptz) AS early,
      ($2::timestamptz IS NOT NULL AND now() > $2::timestamptz) AS late`,
    [cp.starts_at, cp.ends_at]);
  if (when!.early) throw errors.state('Not started yet', 'الكوبون ده لسه مابدأش');
  if (when!.late) throw errors.state('This coupon has ended', 'الكوبون ده انتهى');

  if (cp.usage_limit !== null && cp.used_count >= cp.usage_limit) throw errors.state('Fully used', 'الكوبون ده خلص عدد مرات استخدامه');
  if (ctx.customerId) {
    const mine = await row<any>(c, `SELECT count(*)::int AS n FROM coupon_redemptions WHERE tenant_id=$1 AND coupon_id=$2 AND customer_id=$3`, [tenantId, cp.id, ctx.customerId]);
    if (mine!.n >= cp.per_customer_limit) throw errors.state('Already used', 'العميل ده استخدم الكوبون خلاص');
  } else if (cp.per_customer_limit && !cp.customer_id) {
    // an open coupon on a walk-in basket: the overall limit is all there is to hold it back
  }
  if (num(cp.min_order) > 0 && ctx.goods + 0.004 < num(cp.min_order)) {
    throw errors.validation('Below the coupon minimum', `الكوبون ده من ${num(cp.min_order)}`);
  }

  let discount = cp.kind === 'percent' ? m2((ctx.goods * num(cp.value)) / 100) : m2(num(cp.value));
  if (cp.max_discount !== null && cp.max_discount !== undefined) discount = Math.min(discount, m2(num(cp.max_discount)));
  discount = Math.min(discount, ctx.goods);
  if (discount <= 0) throw errors.validation('The coupon takes nothing off this basket', 'الكوبون ده مش بيخصم حاجة على السلة دي');
  return { coupon: cp, discount };
}

/** Writes the use down, so the next check knows about it. Called inside the sale's own transaction. */
export async function useCoupon(c: PoolClient, tenantId: string, coupon: Coupon, use: { amount: number; customerId?: string | null; saleId?: string | null; orderId?: string | null }): Promise<void> {
  await c.query(`INSERT INTO coupon_redemptions(tenant_id, coupon_id, customer_id, sale_id, order_id, amount) VALUES ($1,$2,$3,$4,$5,$6)`,
    [tenantId, coupon.id, use.customerId ?? null, use.saleId ?? null, use.orderId ?? null, m2(use.amount)]);
  await c.query(`UPDATE coupons SET used_count = used_count + 1 WHERE tenant_id=$1 AND id=$2`, [tenantId, coupon.id]);
}

/* ------------------------------------------------------------------ the whole allowance */

export type AllowanceIn = {
  goods: number;
  customerId?: string | null;
  branchId?: string | null;
  channel: 'pos' | 'online';
  couponCode?: string | null;
  redeemPoints?: number | null;
};
export type Allowance = {
  total: number;
  tier: { name: string; pct: number; amount: number } | null;
  coupon: { coupon: Coupon; amount: number } | null;
  points: { points: number; amount: number } | null;
};

/**
 * Everything the shop itself takes off this basket, in the order that keeps it fair: the tier first (it is a
 * standing promise), then the coupon on what is left, then points for the remainder. Points can never pay for
 * more of a basket than the store allows, and the three together can never exceed the goods.
 */
export async function allowanceFor(c: PoolClient, tenantId: string, settings: any, input: AllowanceIn): Promise<Allowance> {
  const s: LoyaltySettings = loyaltySettings(settings);
  const out: Allowance = { total: 0, tier: null, coupon: null, points: null };
  let left = m2(input.goods);
  if (left <= 0) return out;

  let cust: any = null;
  if (input.customerId) cust = await row<any>(c, `SELECT id, name, points, tier FROM customers WHERE tenant_id=$1 AND id=$2`, [tenantId, input.customerId]);

  if (s.enabled && cust) {
    const tier = tierByKey(s, cust.tier);
    if (tier && tier.discount_pct > 0) {
      const amount = Math.min(left, m2((left * tier.discount_pct) / 100));
      if (amount > 0) { out.tier = { name: tier.name, pct: tier.discount_pct, amount }; left = m2(left - amount); }
    }
  }

  if (input.couponCode) {
    const found = await checkCoupon(c, tenantId, input.couponCode, { goods: left, customerId: input.customerId, branchId: input.branchId, channel: input.channel });
    const amount = Math.min(left, found.discount);
    out.coupon = { coupon: found.coupon, amount };
    left = m2(left - amount);
  }

  const want = Math.max(0, Math.round(Number(input.redeemPoints) || 0));
  if (want > 0) {
    if (!s.enabled) throw errors.state('Points are not switched on', 'برنامج النقط مش مفعّل');
    if (!cust) throw errors.validation('Points need a customer', 'النقط لازم تكون على عميل');
    if (want > cust.points) throw errors.state('Not enough points', `«${cust.name}» عنده ${cust.points} نقطة بس`);
    if (want < s.min_redeem) throw errors.validation('Below the minimum redemption', `أقل استبدال ${s.min_redeem} نقطة`);
    const cap = m2((m2(input.goods) * s.max_redeem_pct) / 100);
    const value = Math.min(pointsValue(s, want), left, cap);
    if (value <= 0) throw errors.validation('Points cannot pay for more of this basket', 'مينفعش النقط تدفع أكتر من كده في السلة دي');
    out.points = { points: want, amount: value };
    left = m2(left - value);
  }

  out.total = m2((out.tier?.amount ?? 0) + (out.coupon?.amount ?? 0) + (out.points?.amount ?? 0));
  return out;
}

/** The sentence a screen shows under the total: «خصم فضي ٥٪ · كوبون WELCOME · ٢٠٠ نقطة». */
export function allowanceText(a: Allowance): string {
  const bits: string[] = [];
  if (a.tier) bits.push(`خصم ${a.tier.name} ${a.tier.pct}٪`);
  if (a.coupon) bits.push(`كوبون ${a.coupon.coupon.code}`);
  if (a.points) bits.push(`${a.points.points} نقطة`);
  return bits.join(' · ');
}
