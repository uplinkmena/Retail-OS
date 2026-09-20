import { PoolClient } from 'pg';
import { randomInt } from 'node:crypto';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor, auditIn } from '../../platform/audit';
import { num } from '../inventory/service';
import { m2 } from '../pos/service';

/**
 * Points, tiers and the ledger behind them.
 *
 * Points are money the shop owes, so they are kept the way money is kept here: an append-only ledger with the
 * balance written on every row, and one function that is the only writer. A balance a shop cannot explain line
 * by line is a balance its customers will eventually argue with.
 */

export type Tier = { key: string; name: string; min_points: number; earn_multiplier: number; discount_pct: number };
export type LoyaltySettings = {
  enabled: boolean;
  /** Points earned for each unit of currency spent (0.5 = a point every two pounds). */
  earn_per_currency: number;
  /** What one point is worth when it is spent. */
  point_value: number;
  min_redeem: number;
  /** Points may never pay for more than this share of a basket. */
  max_redeem_pct: number;
  /** Points die this many months after they were earned; 0 keeps them forever. */
  expiry_months: number;
  tiers: Tier[];
  referral: { enabled: boolean; referrer_points: number; referee_points: number; min_first_order: number };
};

export const DEFAULT_LOYALTY: LoyaltySettings = {
  enabled: false,
  earn_per_currency: 1,
  point_value: 0.1,
  min_redeem: 100,
  max_redeem_pct: 50,
  expiry_months: 12,
  tiers: [
    { key: 'bronze', name: 'برونزي', min_points: 0, earn_multiplier: 1, discount_pct: 0 },
    { key: 'silver', name: 'فضي', min_points: 1000, earn_multiplier: 1.25, discount_pct: 0 },
    { key: 'gold', name: 'ذهبي', min_points: 5000, earn_multiplier: 1.5, discount_pct: 5 },
  ],
  referral: { enabled: true, referrer_points: 200, referee_points: 100, min_first_order: 100 },
};

export function loyaltySettings(settings: any): LoyaltySettings {
  const s = { ...DEFAULT_LOYALTY, ...(settings?.loyalty || {}) };
  const tiers: Tier[] = (Array.isArray(s.tiers) && s.tiers.length ? s.tiers : DEFAULT_LOYALTY.tiers)
    .map((t: any) => ({
      key: String(t.key || '').slice(0, 20) || 'tier',
      name: String(t.name || t.key || '').slice(0, 40),
      min_points: Math.max(0, Math.round(Number(t.min_points) || 0)),
      earn_multiplier: Math.min(10, Math.max(0, Number(t.earn_multiplier) || 1)),
      discount_pct: Math.min(100, Math.max(0, Number(t.discount_pct) || 0)),
    }))
    .sort((a: Tier, b: Tier) => a.min_points - b.min_points);
  return {
    enabled: !!s.enabled,
    earn_per_currency: Math.min(1000, Math.max(0, Number(s.earn_per_currency) || 0)),
    point_value: Math.min(1000, Math.max(0, Number(s.point_value) || 0)),
    min_redeem: Math.max(0, Math.round(Number(s.min_redeem) || 0)),
    max_redeem_pct: Math.min(100, Math.max(0, Number(s.max_redeem_pct) || 0)),
    expiry_months: Math.min(120, Math.max(0, Math.round(Number(s.expiry_months) || 0))),
    tiers,
    referral: {
      enabled: s.referral?.enabled !== false,
      referrer_points: Math.max(0, Math.round(Number(s.referral?.referrer_points) || 0)),
      referee_points: Math.max(0, Math.round(Number(s.referral?.referee_points) || 0)),
      min_first_order: Math.max(0, Number(s.referral?.min_first_order) || 0),
    },
  };
}

/** The tier a lifetime total puts someone in: the highest one they have passed. */
export function tierFor(s: LoyaltySettings, lifetimePoints: number): Tier | null {
  let found: Tier | null = null;
  for (const t of s.tiers) if (lifetimePoints >= t.min_points) found = t;
  return found;
}
export const tierByKey = (s: LoyaltySettings, key: string | null | undefined) => (key ? s.tiers.find((t) => t.key === key) ?? null : null);

/** Points earned by spending this much, at this tier. Always rounded down: a shop never owes a part of a point. */
export function pointsFor(s: LoyaltySettings, spend: number, tier: Tier | null): number {
  if (!s.enabled || s.earn_per_currency <= 0 || spend <= 0) return 0;
  return Math.floor(spend * s.earn_per_currency * (tier?.earn_multiplier ?? 1));
}
/** What a number of points is worth as money. */
export const pointsValue = (s: LoyaltySettings, points: number): number => m2(Math.max(0, points) * s.point_value);
/** How many points it takes to cover an amount, rounded up so the shop is never short. */
export const pointsForValue = (s: LoyaltySettings, amount: number): number => (s.point_value <= 0 ? 0 : Math.ceil(amount / s.point_value));

/* ------------------------------------------------------------------ the ledger */

export type LoyaltyCtx = { tenantId: string; actor: Actor; userId: string | null; userLabel: string; settings: any };
export type PointsMove = {
  kind: 'earn' | 'redeem' | 'reward' | 'referral' | 'expire' | 'adjust' | 'reverse';
  points: number;                 // + given, − taken
  saleId?: string | null;
  orderId?: string | null;
  note?: string | null;
};

/**
 * The only writer of a points balance. Locks the customer, refuses to go negative, writes the row with the
 * balance after it, and moves the customer's tier when the lifetime total crosses one.
 */
export async function movePoints(c: PoolClient, ctx: LoyaltyCtx, customerId: string, m: PointsMove): Promise<{ balance: number; tier: Tier | null; tierChanged: boolean; entryId: string }> {
  const s = loyaltySettings(ctx.settings);
  const cust = await row<any>(c, `SELECT id, name, points, lifetime_points, tier FROM customers WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, customerId]);
  if (!cust) throw errors.notFound('Customer');
  const points = Math.round(m.points);
  if (points === 0) throw errors.validation('No points to move', 'مفيش نقط تتحرك');
  const balance = cust.points + points;
  if (balance < 0) throw errors.state('Not enough points', `«${cust.name}» عنده ${cust.points} نقطة بس`);

  // only points a customer was given count towards a tier; spending them does not undo the climb
  const lifetime = cust.lifetime_points + (points > 0 && m.kind !== 'reverse' ? points : 0);
  const before = tierByKey(s, cust.tier);
  const after = tierFor(s, lifetime);
  const tierChanged = (after?.key ?? null) !== (cust.tier ?? null);

  const expires = points > 0 && s.expiry_months > 0 && m.kind !== 'reverse'
    ? await row<any>(c, `SELECT (current_date + ($1 || ' months')::interval)::date AS d`, [String(s.expiry_months)])
    : null;

  const entry = await row<any>(c, `
    INSERT INTO loyalty_ledger(tenant_id, customer_id, kind, points, balance_after, sale_id, order_id, expires_on, note, actor_id, actor_label)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [ctx.tenantId, customerId, m.kind, points, balance, m.saleId ?? null, m.orderId ?? null, expires?.d ?? null, m.note ?? null, ctx.userId, ctx.userLabel]);
  await c.query(`UPDATE customers SET points=$3, lifetime_points=$4, tier=$5 WHERE tenant_id=$1 AND id=$2`,
    [ctx.tenantId, customerId, balance, lifetime, after?.key ?? null]);

  if (tierChanged) {
    await auditIn(c, {
      tenantId: ctx.tenantId, actor: ctx.actor, action: 'loyalty.tier_changed',
      target: { type: 'customer', id: customerId, label: cust.name },
      before: { tier: before?.name ?? null }, after: { tier: after?.name ?? null, lifetime },
    });
  }
  return { balance, tier: after, tierChanged, entryId: entry!.id };
}

/* ------------------------------------------------------------------ referral codes */

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // no look-alikes: this gets read out loud

/** A short code a customer can say to a friend. Unique inside the store, made once and kept. */
export async function ensureReferralCode(c: PoolClient, tenantId: string, customerId: string): Promise<string> {
  const cur = await row<any>(c, `SELECT referral_code FROM customers WHERE tenant_id=$1 AND id=$2`, [tenantId, customerId]);
  if (cur?.referral_code) return cur.referral_code;
  for (let i = 0; i < 6; i++) {
    let code = '';
    for (let n = 0; n < 6; n++) code += CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)];
    const taken = await row(c, `SELECT 1 FROM customers WHERE tenant_id=$1 AND upper(referral_code)=$2`, [tenantId, code]);
    if (taken) continue;
    await c.query(`UPDATE customers SET referral_code=$3 WHERE tenant_id=$1 AND id=$2 AND referral_code IS NULL`, [tenantId, customerId, code]);
    const now = await row<any>(c, `SELECT referral_code FROM customers WHERE tenant_id=$1 AND id=$2`, [tenantId, customerId]);
    if (now?.referral_code) return now.referral_code;
  }
  throw errors.conflict('Could not allocate a referral code');
}

/**
 * Someone joined on a friend's code. Nobody is paid yet — the reward waits for a real first purchase, which
 * is the only thing that makes a referral worth anything to the shop.
 */
export async function attachReferrer(c: PoolClient, ctx: LoyaltyCtx, customerId: string, code: string): Promise<{ ok: boolean; reason?: string }> {
  const s = loyaltySettings(ctx.settings);
  if (!s.referral.enabled) return { ok: false, reason: 'referrals_off' };
  const me = await row<any>(c, `SELECT id, referred_by, orders_count, total_spent, created_at FROM customers WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, customerId]);
  if (!me) throw errors.notFound('Customer');
  if (me.referred_by) return { ok: false, reason: 'already_referred' };
  const referrer = await row<any>(c, `SELECT id, name FROM customers WHERE tenant_id=$1 AND upper(referral_code)=upper($2) AND status='active'`, [ctx.tenantId, code.trim()]);
  if (!referrer) return { ok: false, reason: 'unknown_code' };
  if (referrer.id === customerId) return { ok: false, reason: 'self' };
  // a code is an invitation, not a discount you find later: only someone who has not bought yet may use one
  if (Number(me.orders_count) > 0 || num(me.total_spent) > 0) return { ok: false, reason: 'not_new' };
  await c.query(`UPDATE customers SET referred_by=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, customerId, referrer.id]);
  return { ok: true };
}

/**
 * The referee has now really bought something, so both sides get their points — once, ever.
 * Returns the two customers that were paid, for the messages that follow.
 */
export async function settleReferral(c: PoolClient, ctx: LoyaltyCtx, customerId: string, spend: number, saleId: string | null): Promise<{ referrer: any; referee: any } | null> {
  const s = loyaltySettings(ctx.settings);
  if (!s.enabled || !s.referral.enabled) return null;
  const me = await row<any>(c, `SELECT id, name, referred_by, referral_rewarded_at FROM customers WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, customerId]);
  if (!me || !me.referred_by || me.referral_rewarded_at) return null;
  if (spend + 0.004 < s.referral.min_first_order) return null;

  const referrer = await row<any>(c, `SELECT id, name, status FROM customers WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, me.referred_by]);
  if (!referrer || referrer.status !== 'active') return null;

  await c.query(`UPDATE customers SET referral_rewarded_at=now() WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, customerId]);
  if (s.referral.referee_points > 0) await movePoints(c, ctx, customerId, { kind: 'referral', points: s.referral.referee_points, saleId, note: `إحالة من ${referrer.name}` });
  if (s.referral.referrer_points > 0) await movePoints(c, ctx, referrer.id, { kind: 'referral', points: s.referral.referrer_points, note: `إحالة: ${me.name}` });
  await auditIn(c, {
    tenantId: ctx.tenantId, actor: ctx.actor, action: 'loyalty.referral_paid',
    target: { type: 'customer', id: customerId, label: me.name },
    after: { referrer: referrer.name, referee_points: s.referral.referee_points, referrer_points: s.referral.referrer_points },
  });
  return { referrer, referee: me };
}

/* ------------------------------------------------------------------ expiry */

/**
 * Points that were never spent die on their day.
 *
 * Spending takes the oldest points first, so what expires is whatever is left of the batches that have run
 * out of time. One row per customer per run, saying how many died — a ledger nobody can read is not a ledger.
 */
export async function expireDuePoints(c: PoolClient, ctx: LoyaltyCtx): Promise<number> {
  const s = loyaltySettings(ctx.settings);
  if (!s.enabled || s.expiry_months <= 0) return 0;
  const who = await rows<any>(c, `
    SELECT DISTINCT l.customer_id FROM loyalty_ledger l
      JOIN customers cu ON cu.id=l.customer_id AND cu.tenant_id=l.tenant_id
     WHERE l.tenant_id=$1 AND l.kind IN ('earn','reward','referral') AND l.expires_on IS NOT NULL
       AND l.expires_on < current_date AND cu.points > 0`, [ctx.tenantId]);
  let n = 0;
  for (const w of who) {
    const given = await rows<any>(c, `
      SELECT points, expires_on FROM loyalty_ledger
       WHERE tenant_id=$1 AND customer_id=$2 AND kind IN ('earn','reward','referral')
       ORDER BY at, id`, [ctx.tenantId, w.customer_id]);
    const takenRow = await row<any>(c, `
      SELECT coalesce(-sum(points), 0)::int AS n FROM loyalty_ledger
       WHERE tenant_id=$1 AND customer_id=$2 AND points < 0`, [ctx.tenantId, w.customer_id]);
    let spent = Number(takenRow!.n);
    const today = (await row<any>(c, `SELECT current_date AS d`))!.d;
    let dead = 0;
    for (const g of given) {
      const left = Math.max(0, g.points - spent);
      spent = Math.max(0, spent - g.points);
      if (left > 0 && g.expires_on && new Date(g.expires_on) < new Date(today)) dead += left;
    }
    if (dead <= 0) continue;
    await movePoints(c, ctx, w.customer_id, { kind: 'expire', points: -dead, note: 'نقط انتهت صلاحيتها' });
    n++;
  }
  return n;
}
