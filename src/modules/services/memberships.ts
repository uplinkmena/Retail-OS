import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor, auditIn } from '../../platform/audit';
import { num } from '../inventory/service';
import { m2 } from '../pos/service';
import { nextMembershipCode, ymd } from './service';

/**
 * Packages: paid for once, taken a session at a time.
 *
 * The money was the shop's the day the package was sold — that is when the customer paid and when the
 * revenue belongs. Using a session later is therefore *not* a second sale: it takes the service off this
 * invoice as its own kind of discount and writes one line in an append-only book. `useMembership()` is the
 * only thing in the codebase that may move `sessions_used` or `credit_used`, and every row it writes carries
 * what was left afterwards, so "كام جلسة فاضلة؟" always has an answer with a date on it.
 */

export type MembershipCtx = { tenantId: string; actor: Actor; userId: string | null; userLabel: string };

export type Membership = {
  id: string; code: string; customer_id: string; name: string; kind: 'sessions' | 'credit' | 'period';
  product_ids: string[]; branch_ids: string[];
  sessions_total: number; sessions_used: number; credit_total: number; credit_used: number;
  starts_on: string; expires_on: string | null; status: string;
};

export const sessionsLeft = (m: Membership) => Math.max(0, Number(m.sessions_total) - Number(m.sessions_used));
export const creditLeft = (m: Membership) => m2(num(m.credit_total) - num(m.credit_used));

/** Is this package alive, here, today, for this service? Each "no" is a sentence somebody can read out. */
export function packageCovers(m: Membership, opts: { productId?: string | null; branchId?: string | null; today?: string }): boolean {
  if (m.status !== 'active') return false;
  const today = opts.today || ymd(new Date())!;
  const ends = ymd(m.expires_on);
  if (ends && ends < today) return false;
  if (m.branch_ids.length && opts.branchId && !m.branch_ids.includes(opts.branchId)) return false;
  if (m.product_ids.length && opts.productId && !m.product_ids.includes(opts.productId)) return false;
  return m.kind === 'sessions' ? sessionsLeft(m) > 0 : creditLeft(m) > 0;
}

/** The live packages a customer holds, newest first. */
export async function membershipsFor(c: PoolClient, tenantId: string, customerId: string, opts: { liveOnly?: boolean } = {}): Promise<Membership[]> {
  const r = await rows<any>(c, `
    SELECT * FROM memberships WHERE tenant_id=$1 AND customer_id=$2 ${opts.liveOnly ? `AND status='active'` : ''}
     ORDER BY (status='active') DESC, created_at DESC`, [tenantId, customerId]);
  return r.map(shape);
}
const shape = (x: any): Membership => ({
  ...x,
  sessions_total: Number(x.sessions_total), sessions_used: Number(x.sessions_used),
  credit_total: num(x.credit_total), credit_used: num(x.credit_used),
  product_ids: x.product_ids || [], branch_ids: x.branch_ids || [],
});

/** Sells a package: a snapshot of the plan the day it was bought, so later edits never rewrite history. */
export async function sellMembership(
  c: PoolClient, ctx: MembershipCtx,
  input: { plan_id?: string | null; customer_id: string; sale_id?: string | null; starts_on?: string | null; note?: string | null;
           name?: string; kind?: 'sessions' | 'credit' | 'period'; sessions?: number; credit?: number; price?: number; validity_days?: number | null;
           product_ids?: string[]; branch_ids?: string[] },
): Promise<Membership> {
  const cust = await row<any>(c, `SELECT id, name, status FROM customers WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, input.customer_id]);
  if (!cust) throw errors.notFound('Customer');
  if (cust.status !== 'active') throw errors.state('This account is blocked', `حساب «${cust.name}» موقوف`);

  let plan: any = null;
  if (input.plan_id) {
    plan = await row<any>(c, `SELECT * FROM membership_plans WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, input.plan_id]);
    if (!plan) throw errors.notFound('Plan');
    if (plan.status !== 'active') throw errors.state('This package is not on sale', `الباقة «${plan.name}» موقوفة`);
  }
  const kind = (input.kind || plan?.kind) as 'sessions' | 'credit' | 'period';
  if (kind !== 'sessions' && kind !== 'credit' && kind !== 'period') throw errors.validation('Pick a package kind', 'اختار نوع الباقة');
  const sessions = kind === 'sessions' ? Math.max(1, Math.round(Number(input.sessions ?? plan?.sessions ?? 0))) : 0;
  const credit = kind === 'credit' ? m2(Number(input.credit ?? plan?.credit ?? 0)) : 0;
  if (kind === 'sessions' && !sessions) throw errors.validation('How many sessions?', 'الباقة دي كام جلسة؟');
  if (kind === 'credit' && credit <= 0) throw errors.validation('How much is it worth?', 'الباقة دي بكام رصيد؟');

  const days = input.validity_days === undefined ? plan?.validity_days ?? null : input.validity_days;
  // a month of the gym is a stretch of days, so it has to have an end
  if (kind === 'period' && !days) throw errors.validation('How long does it last?', 'الاشتراك ده مدته كام يوم؟');
  const code = await nextMembershipCode(c, ctx.tenantId);
  const made = await row<any>(c, `
    INSERT INTO memberships(tenant_id, code, plan_id, customer_id, name, kind, product_ids, branch_ids,
                            sessions_total, credit_total, price, starts_on, expires_on, sale_id, note, created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, coalesce($12::date, current_date),
            CASE WHEN $13::int IS NULL THEN NULL ELSE coalesce($12::date, current_date) + ($13::int || ' days')::interval END,
            $14,$15,$16) RETURNING *`,
    [ctx.tenantId, code, plan?.id ?? null, input.customer_id, input.name || plan?.name || 'باقة', kind,
     input.product_ids ?? plan?.product_ids ?? [], input.branch_ids ?? plan?.branch_ids ?? [],
     sessions, credit, m2(Number(input.price ?? plan?.price ?? 0)), input.starts_on ?? null, days,
     input.sale_id ?? null, input.note ?? null, ctx.userId]);

  await c.query(`INSERT INTO membership_uses(tenant_id, membership_id, kind, sessions, amount, sessions_left, credit_left, sale_id, note, actor_id, actor_label)
    VALUES ($1,$2,'open',$3,$4,$3,$4,$5,$6,$7,$8)`,
    [ctx.tenantId, made!.id, sessions, credit, input.sale_id ?? null, 'بيع الباقة', ctx.userId, ctx.userLabel]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'membership.sold', target: { type: 'membership', id: made!.id, label: code }, after: { customer: cust.name, kind, sessions, credit } });
  return shape(made);
}

export type UseInput = {
  sessions?: number;          // − taken, + given back
  amount?: number;            // for a credit package
  appointmentId?: string | null;
  saleId?: string | null;
  kind?: 'use' | 'refund' | 'adjust' | 'expire';
  note?: string | null;
};

/**
 * The only writer of what a package has left. Locks the package first, refuses to go past what is on it, and
 * closes it the moment nothing is left — so a shop never gives a ninth session on an eight-session card.
 */
export async function useMembership(c: PoolClient, ctx: MembershipCtx, membershipId: string, u: UseInput): Promise<{ membership: Membership; sessionsLeft: number; creditLeft: number }> {
  const m = shape((await row<any>(c, `SELECT * FROM memberships WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, membershipId])) ?? {});
  if (!m.id) throw errors.notFound('Membership');
  const sessions = Math.round(Number(u.sessions || 0));
  const amount = m2(Number(u.amount || 0));
  if (!sessions && !amount) throw errors.validation('Nothing to take', 'مفيش حاجة تتخصم');
  if (m.kind === 'sessions' && amount) throw errors.validation('This package is counted in sessions', 'الباقة دي بالجلسات مش بالرصيد');
  if (m.kind === 'credit' && sessions) throw errors.validation('This package is counted in credit', 'الباقة دي برصيد مش بالجلسات');

  const nextUsed = m.sessions_used - sessions;                 // sessions arrive negative when taken
  const nextCredit = m2(m.credit_used - amount);
  if (nextUsed < 0 || nextCredit < -0.004) throw errors.validation('More than was ever taken', 'مش ممكن ترجّع أكتر مما اتاخد');
  if (nextUsed > m.sessions_total) throw errors.state('Nothing left on this package', `«${m.name}» مفيش فيها جلسات فاضلة`);
  if (nextCredit > m.credit_total + 0.004) throw errors.state('Not enough left on this package', `«${m.name}» رصيدها ${creditLeft(m)} بس`);

  const left = { sessions: m.sessions_total - nextUsed, credit: m2(m.credit_total - nextCredit) };
  const done = m.kind === 'sessions' ? left.sessions <= 0 : left.credit <= 0.004;
  const next = await row<any>(c, `
    UPDATE memberships SET sessions_used=$3, credit_used=$4, status = CASE WHEN $5 AND status='active' THEN 'used_up' WHEN NOT $5 AND status='used_up' THEN 'active' ELSE status END
     WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, membershipId, nextUsed, nextCredit, done]);
  await c.query(`INSERT INTO membership_uses(tenant_id, membership_id, kind, sessions, amount, sessions_left, credit_left, appointment_id, sale_id, note, actor_id, actor_label)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [ctx.tenantId, membershipId, u.kind || 'use', sessions, amount, left.sessions, left.credit,
     u.appointmentId ?? null, u.saleId ?? null, u.note ?? null, ctx.userId, ctx.userLabel]);
  return { membership: shape(next), sessionsLeft: left.sessions, creditLeft: left.credit };
}

/**
 * What a package can take off this bill. Whole services only — a card that says eight haircuts pays for
 * haircuts, not for two thirds of one — so the customer pays the rest and the arithmetic stays explainable.
 */
export type Coverable = { key: string; product_id: string; price: number };
export function coverWith(m: Membership, lines: Coverable[], branchId: string | null, today?: string): { keys: string[]; amount: number; sessions: number } {
  const out = { keys: [] as string[], amount: 0, sessions: 0 };
  let sessions = sessionsLeft(m);
  let credit = creditLeft(m);
  for (const l of lines) {
    if (!packageCovers(m, { productId: l.product_id, branchId, today })) continue;
    if (m.kind === 'sessions') {
      if (sessions <= 0) break;
      sessions -= 1; out.sessions += 1;
    } else {
      if (credit + 0.004 < l.price) continue;
      credit = m2(credit - l.price);
    }
    out.keys.push(l.key);
    out.amount = m2(out.amount + l.price);
  }
  return out;
}

/** Packages whose day has passed are closed on the clock, once, with a line saying so. */
export async function expireMemberships(c: PoolClient, ctx: MembershipCtx): Promise<number> {
  const due = await rows<any>(c, `SELECT * FROM memberships WHERE tenant_id=$1 AND status='active' AND expires_on IS NOT NULL AND expires_on < current_date FOR UPDATE`, [ctx.tenantId]);
  for (const x of due) {
    const m = shape(x);
    await c.query(`UPDATE memberships SET status='expired' WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, m.id]);
    await c.query(`INSERT INTO membership_uses(tenant_id, membership_id, kind, sessions, amount, sessions_left, credit_left, note, actor_label)
      VALUES ($1,$2,'expire',$3,$4,0,0,$5,$6)`,
      [ctx.tenantId, m.id, m.kind === 'sessions' ? -sessionsLeft(m) : 0, m.kind === 'credit' ? -creditLeft(m) : 0, 'انتهت مدة الباقة', ctx.userLabel]);
  }
  return due.length;
}

export async function membershipView(c: PoolClient, tenantId: string, id: string): Promise<any> {
  const m = await row<any>(c, `
    SELECT m.*, cu.name AS customer_name, cu.phone AS customer_phone, p.name AS plan_name, s.code AS sale_code
      FROM memberships m
      JOIN customers cu ON cu.id=m.customer_id AND cu.tenant_id=m.tenant_id
      LEFT JOIN membership_plans p ON p.id=m.plan_id AND p.tenant_id=m.tenant_id
      LEFT JOIN sales s ON s.id=m.sale_id AND s.tenant_id=m.tenant_id
     WHERE m.tenant_id=$1 AND m.id=$2`, [tenantId, id]);
  if (!m) throw errors.notFound('Membership');
  const uses = await rows<any>(c, `
    SELECT u.*, a.code AS appointment_code, s.code AS sale_code FROM membership_uses u
      LEFT JOIN appointments a ON a.id=u.appointment_id AND a.tenant_id=u.tenant_id
      LEFT JOIN sales s ON s.id=u.sale_id AND s.tenant_id=u.tenant_id
     WHERE u.tenant_id=$1 AND u.membership_id=$2 ORDER BY u.at DESC, u.id DESC LIMIT 100`, [tenantId, id]);
  const services = m.product_ids?.length
    ? await rows<any>(c, `SELECT id, name FROM products WHERE tenant_id=$1 AND id = ANY($2::uuid[])`, [tenantId, m.product_ids])
    : [];
  const s = shape(m);
  return { membership: { ...m, sessions_left: sessionsLeft(s), credit_left: creditLeft(s) }, uses, services };
}
