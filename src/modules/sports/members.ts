import { PoolClient } from 'pg';
import { asPlatform, row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { randomToken, seal, sha256, unseal } from '../../platform/crypto';
import { Actor, auditIn } from '../../platform/audit';
import { num } from '../inventory/service';
import { m2 } from '../pos/service';
import { PosCtx, completeSale, type PaymentIn } from '../pos/sales';
import { sellMembership, useMembership } from '../services/memberships';
import { nextCounter } from '../catalog/service';
import { phoneCandidates } from '../messaging/render';
import { sessionTakenToday } from './classes';

/**
 * The member: a card to get in with, subscriptions to get in on, and a door that says yes or says why not.
 *
 * A subscription is a membership (M9). A month of the gym is the `period` kind: any number of visits between
 * two dates, capped per day, for the sports it names, and a freeze that pushes the end date by exactly the
 * days it was frozen. Twelve sessions of MMA is the `sessions` kind, and each visit takes one.
 */

export type SportCtx = { tenantId: string; actor: Actor; userId: string | null; userLabel: string; timezone: string };

/* ------------------------------------------------------------------ the card */

/**
 * The card a member gets in with: a short code the desk can type and a scanner can read, and a link on their
 * phone that shows it. The link is looked up by its hash and kept sealed, so a reminder sends the same link the
 * member already saved; `rotate` (a lost phone) replaces the link and keeps the code.
 */
export async function issueCard(c: PoolClient, tenantId: string, customerId: string, rotate = false): Promise<{ code: string; token: string }> {
  const had = await row<any>(c, `SELECT code, token_sealed FROM member_cards WHERE tenant_id=$1 AND customer_id=$2`, [tenantId, customerId]);
  if (had && !rotate) { try { return { code: had.code, token: unseal(had.token_sealed) }; } catch { /* a key that changed: mint a new link below */ } }
  const token = randomToken(18);
  if (had) {
    await c.query(`UPDATE member_cards SET token_hash=$3, token_sealed=$4 WHERE tenant_id=$1 AND customer_id=$2`, [tenantId, customerId, sha256(token), seal(token)]);
    return { code: had.code, token };
  }
  for (let i = 0; i < 8; i++) {
    const code = `M-${String(100000 + Math.floor(Math.random() * 900000))}`;
    const r = await row<any>(c, `INSERT INTO member_cards (tenant_id, customer_id, code, token_hash, token_sealed) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING code`, [tenantId, customerId, code, sha256(token), seal(token)]);
    if (r) return { code: r.code, token };
  }
  throw errors.conflict('Could not allocate a card code');
}

/** What the phone link shows: whose card, which code, and what they may do today. No money, no history. */
export async function cardByToken(token: string): Promise<any | null> {
  return asPlatform(async (c) => {
    const card = await row<any>(c, `SELECT mc.tenant_id, mc.customer_id, mc.code, cu.name, t.name AS store, t.slug, t.timezone, t.branding
        FROM member_cards mc JOIN customers cu ON cu.id=mc.customer_id AND cu.tenant_id=mc.tenant_id JOIN tenants t ON t.id=mc.tenant_id
       WHERE mc.token_hash=$1 AND t.status='active'`, [sha256(token)]);
    if (!card) return null;
    const subs = await rows<any>(c, `SELECT name, kind, status, to_char(expires_on, 'YYYY-MM-DD') AS expires_on, sessions_total - sessions_used AS sessions_left
        FROM memberships WHERE tenant_id=$1 AND customer_id=$2 AND status IN ('active','frozen') ORDER BY expires_on NULLS LAST`, [card.tenant_id, card.customer_id]);
    const levels = await rows<any>(c, `SELECT DISTINCT ON (l.sport_id) s.name AS sport, l.level FROM athlete_levels l JOIN sports s ON s.id=l.sport_id AND s.tenant_id=l.tenant_id
        WHERE l.tenant_id=$1 AND l.customer_id=$2 ORDER BY l.sport_id, l.at DESC`, [card.tenant_id, card.customer_id]);
    return { store: card.store, slug: card.slug, logo_media_id: card.branding?.logo_media_id ?? null, brand: card.branding?.brand ?? null, name: card.name, code: card.code,
      subscriptions: subs.map((x) => ({ ...x, sessions_left: x.kind === 'sessions' ? Number(x.sessions_left) : null })), levels };
  });
}

/* ------------------------------------------------------------------ finding a member at the desk */

/** A scan (a card code), a phone number, or a few letters of a name → the members it could be. */
export async function findMembers(c: PoolClient, tenantId: string, q: string, country: string): Promise<any[]> {
  const s = q.trim();
  if (!s) return [];
  const code = /^m-?\d{6}$/i.test(s) ? `M-${s.replace(/\D/g, '')}` : null;
  const digits = s.replace(/[^\d+]/g, '');
  const phones = digits.length >= 8 ? phoneCandidates(digits, country) : [];
  return rows<any>(c, `
    SELECT cu.id, cu.name, cu.phone, cu.balance, mc.code AS card
      FROM customers cu LEFT JOIN member_cards mc ON mc.customer_id=cu.id AND mc.tenant_id=cu.tenant_id
     WHERE cu.tenant_id=$1 AND cu.status='active'
       AND (($2::text IS NOT NULL AND mc.code=$2) OR (cardinality($3::text[]) > 0 AND cu.phone = ANY($3::text[])) OR ($2::text IS NULL AND cardinality($3::text[]) = 0 AND cu.name ILIKE $4))
     ORDER BY cu.name LIMIT 12`, [tenantId, code, phones, `%${s.replace(/[%_\\]/g, (m) => '\\' + m)}%`]);
}

/** Everything the desk needs about one member, on one screen. */
export async function memberView(c: PoolClient, tenantId: string, customerId: string, timezone: string): Promise<any> {
  const cu = await row<any>(c, `SELECT cu.id, cu.name, cu.phone, cu.balance, mc.code AS card, to_char(p.birthdate, 'YYYY-MM-DD') AS birthdate, p.gender, p.guardian_name, p.guardian_phone, p.medical_notes, p.photo_media_id
      FROM customers cu LEFT JOIN member_cards mc ON mc.customer_id=cu.id AND mc.tenant_id=cu.tenant_id
      LEFT JOIN athlete_profiles p ON p.customer_id=cu.id AND p.tenant_id=cu.tenant_id WHERE cu.tenant_id=$1 AND cu.id=$2`, [tenantId, customerId]);
  if (!cu) throw errors.notFound('Member');
  const subs = await rows<any>(c, `SELECT m.id, m.code, m.name, m.kind, m.status, m.sport_ids, m.visits_per_day, m.max_freeze_days, m.freeze_days_used,
        to_char(m.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(m.expires_on, 'YYYY-MM-DD') AS expires_on, to_char(m.frozen_from, 'YYYY-MM-DD') AS frozen_from,
        m.sessions_total, m.sessions_used, m.price, m.trainer_id, u.name AS trainer
      FROM memberships m LEFT JOIN users u ON u.id=m.trainer_id AND u.tenant_id=m.tenant_id
     WHERE m.tenant_id=$1 AND m.customer_id=$2 ORDER BY (m.status IN ('active','frozen')) DESC, m.expires_on DESC NULLS LAST LIMIT 20`, [tenantId, customerId]);
  const levels = await rows<any>(c, `SELECT DISTINCT ON (l.sport_id) l.sport_id, s.name AS sport, l.level, to_char(l.promoted_on, 'YYYY-MM-DD') AS promoted_on
      FROM athlete_levels l JOIN sports s ON s.id=l.sport_id AND s.tenant_id=l.tenant_id WHERE l.tenant_id=$1 AND l.customer_id=$2 ORDER BY l.sport_id, l.at DESC`, [tenantId, customerId]);
  const visits = await rows<any>(c, `SELECT ci.at, ci.result, ci.reason, s.name AS sport FROM check_ins ci LEFT JOIN sports s ON s.id=ci.sport_id AND s.tenant_id=ci.tenant_id
      WHERE ci.tenant_id=$1 AND ci.customer_id=$2 ORDER BY ci.at DESC LIMIT 10`, [tenantId, customerId]);
  const groups = await rows<any>(c, `SELECT k.id, k.name FROM academy_roster r JOIN sport_classes k ON k.id=r.class_id AND k.tenant_id=r.tenant_id
      WHERE r.tenant_id=$1 AND r.customer_id=$2 AND r.status='active'`, [tenantId, customerId]);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: timezone });
  return {
    member: { ...cu, balance: num(cu.balance) },
    subscriptions: subs.map((m) => ({ ...m, price: num(m.price), sessions_left: m.kind === 'sessions' ? m.sessions_total - m.sessions_used : null,
      days_left: m.expires_on ? Math.round((Date.parse(m.expires_on) - Date.parse(today)) / 86400000) : null, freeze_left: Math.max(0, m.max_freeze_days - m.freeze_days_used) })),
    levels, visits, groups,
  };
}

/* ------------------------------------------------------------------ the door */

export type DoorResult = { allowed: boolean; reason: string | null; membership: any | null; sessions_left: number | null; days_left: number | null; owes: number };

/**
 * Yes or why not. The best live subscription that covers the sport wins (a month before a card of sessions);
 * a sessions card gives one session; every answer — yes or no — is written down, so the desk can never be
 * accused of a visit that did not happen or blamed for one that did.
 */
export async function checkIn(c: PoolClient, ctx: SportCtx, input: { customer_id: string; branch_id: string; sport_id?: string | null; source?: 'desk' | 'card' | 'class' }): Promise<DoorResult> {
  const cu = await row<any>(c, `SELECT id, name, status, balance FROM customers WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, input.customer_id]);
  if (!cu) throw errors.notFound('Member');
  const today = new Date().toLocaleDateString('en-CA', { timeZone: ctx.timezone });
  const subs = await rows<any>(c, `SELECT * FROM memberships WHERE tenant_id=$1 AND customer_id=$2 AND kind IN ('period','sessions') AND status IN ('active','frozen','used_up','expired')
      ORDER BY (kind='period') DESC, expires_on DESC NULLS LAST FOR UPDATE`, [ctx.tenantId, input.customer_id]);
  const covers = (m: any) => !input.sport_id || !(m.sport_ids || []).length || m.sport_ids.includes(input.sport_id);
  const live = (m: any) => m.status === 'active' && (!m.expires_on || ymd(m.expires_on)! >= today)
    && (!(m.branch_ids || []).length || m.branch_ids.includes(input.branch_id)) && (m.kind === 'period' || m.sessions_total - m.sessions_used > 0);
  let reason: string | null = null;
  let chosen: any = null;
  for (const m of subs.filter(covers)) {
    if (!live(m)) continue;
    if (m.visits_per_day) {
      const n = await row<any>(c, `SELECT count(*)::int AS n FROM check_ins WHERE tenant_id=$1 AND membership_id=$2 AND result='allowed' AND (at AT TIME ZONE $3)::date = $4::date`, [ctx.tenantId, m.id, ctx.timezone, today]);
      if ((n?.n || 0) >= m.visits_per_day) { reason = reason || `دخل ${n!.n} مرة النهارده — ده أقصى الاشتراك`; continue; }
    }
    chosen = m; break;
  }
  if (!chosen) {
    const any = subs.filter(covers);
    if (cu.status !== 'active') reason = 'الحساب موقوف';
    else if (!any.length) reason = subs.length ? 'اشتراكه مش شامل اللعبة دي' : 'مالوش اشتراك';
    else if (!reason) {
      const m = any[0];
      reason = m.status === 'frozen' ? `الاشتراك متجمّد من ${ymd(m.frozen_from)}`
        : m.status === 'used_up' || (m.kind === 'sessions' && m.sessions_total - m.sessions_used <= 0) ? 'الجلسات خلصت'
        : `الاشتراك خلص ${ymd(m.expires_on) || ''}`.trim();
    }
  }
  let sessionsLeft: number | null = null;
  if (chosen?.kind === 'sessions' && await sessionTakenToday(c, ctx.tenantId, chosen.id, today, ctx.timezone)) {
    sessionsLeft = chosen.sessions_total - chosen.sessions_used;
  } else if (chosen?.kind === 'sessions') {
    const u = await useMembership(c, { tenantId: ctx.tenantId, actor: ctx.actor, userId: ctx.userId, userLabel: ctx.userLabel }, chosen.id, { sessions: -1, note: 'دخول' });
    sessionsLeft = u.sessionsLeft;
  }
  await c.query(`INSERT INTO check_ins (tenant_id, branch_id, customer_id, membership_id, sport_id, result, reason, source, by_id, by_label) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [ctx.tenantId, input.branch_id, cu.id, chosen?.id ?? null, input.sport_id ?? null, chosen ? 'allowed' : 'denied', chosen ? null : reason, input.source || 'desk', ctx.userId, ctx.userLabel]);
  const daysLeft = chosen?.expires_on ? Math.round((Date.parse(ymd(chosen.expires_on)!) - Date.parse(today)) / 86400000) : null;
  return { allowed: !!chosen, reason: chosen ? null : reason, membership: chosen ? { id: chosen.id, name: chosen.name, kind: chosen.kind } : null, sessions_left: sessionsLeft, days_left: daysLeft, owes: num(cu.balance) };
}

const ymd = (d: any): string | null => (d ? (d instanceof Date ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : String(d).slice(0, 10)) : null);

/* ------------------------------------------------------------------ freezing */

/** Freezes a month from today: nobody gets in on it, and the days frozen are added to its end on the way out. */
export async function freeze(c: PoolClient, ctx: SportCtx, membershipId: string): Promise<any> {
  const m = await row<any>(c, `SELECT * FROM memberships WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, membershipId]);
  if (!m) throw errors.notFound('Membership');
  if (m.kind !== 'period') throw errors.state('Only a time subscription freezes', 'التجميد للاشتراكات بالمدة بس');
  if (m.status !== 'active') throw errors.state('Not active', 'الاشتراك مش شغّال');
  if (m.max_freeze_days - m.freeze_days_used <= 0) throw errors.state('No freeze days left', 'أيام التجميد خلصت');
  const today = new Date().toLocaleDateString('en-CA', { timeZone: ctx.timezone });
  const out = await row<any>(c, `UPDATE memberships SET status='frozen', frozen_from=$3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, membershipId, today]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'membership.frozen', target: { type: 'membership', id: membershipId, label: m.code }, after: { from: today, days_left: m.max_freeze_days - m.freeze_days_used } });
  return out;
}

/** Back from a freeze: the days frozen (never more than were allowed) move the end date. */
export async function unfreeze(c: PoolClient, ctx: SportCtx, membershipId: string): Promise<any> {
  const m = await row<any>(c, `SELECT * FROM memberships WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, membershipId]);
  if (!m) throw errors.notFound('Membership');
  if (m.status !== 'frozen') throw errors.state('Not frozen', 'الاشتراك مش متجمّد');
  const r = await row<any>(c, `SELECT greatest(0, least(($3::date - frozen_from), max_freeze_days - freeze_days_used))::int AS days FROM memberships WHERE tenant_id=$1 AND id=$2`,
    [ctx.tenantId, membershipId, new Date().toLocaleDateString('en-CA', { timeZone: ctx.timezone })]);
  const days = r?.days || 0;
  const out = await row<any>(c, `UPDATE memberships SET status='active', frozen_from=NULL, freeze_days_used = freeze_days_used + $3,
      expires_on = CASE WHEN expires_on IS NULL THEN NULL ELSE expires_on + $3 END WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, membershipId, days]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'membership.unfrozen', target: { type: 'membership', id: membershipId, label: m.code }, after: { days, expires_on: out!.expires_on } });
  return { ...out, days_added: days };
}

/* ------------------------------------------------------------------ selling a subscription */

/** The service item a plan's invoice carries, made once per plan and hidden from the shop's catalogue. */
export async function planVariant(c: PoolClient, tenantId: string, plan: any): Promise<string> {
  if (plan.variant_id && (await row(c, `SELECT 1 FROM product_variants WHERE tenant_id=$1 AND id=$2`, [tenantId, plan.variant_id]))) return plan.variant_id;
  const unit = await row<any>(c, `SELECT id FROM units WHERE tenant_id=$1 ORDER BY (code='session') DESC, (code='piece') DESC, sort LIMIT 1`, [tenantId]);
  if (!unit) throw errors.state('The store has no units yet', 'المتجر لسه مافيهوش وحدات');
  const p = await row<any>(c, `INSERT INTO products(tenant_id, kind, name, sku, base_unit_id, track_inventory, status) VALUES ($1,'service',$2,$3,$4,false,'active') RETURNING id`,
    [tenantId, `اشتراك: ${plan.name}`, `__plan_${String(plan.id).slice(0, 8)}_${Date.now().toString(36)}`, unit.id]);
  const v = await row<any>(c, `INSERT INTO product_variants(tenant_id, product_id, price, cost, is_default) VALUES ($1,$2,$3,0,true) RETURNING id`, [tenantId, p!.id, num(plan.price)]);
  await c.query(`UPDATE membership_plans SET variant_id=$3 WHERE tenant_id=$1 AND id=$2`, [tenantId, plan.id, v!.id]);
  return v!.id;
}

/**
 * Sells a subscription at a till: one ordinary invoice for the plan (so the money, the tax and the shift are
 * the till's), then the subscription itself, stamped with the plan's sports, daily cap and freeze allowance,
 * and a member card if the member has none.
 */
export async function sellSubscription(c: PoolClient, ctx: SportCtx, pos: PosCtx, input: { plan_id: string; customer_id: string; starts_on?: string | null; payments: PaymentIn[]; note?: string | null }): Promise<{ membership: any; sale: any; card: { code: string; token: string } | null }> {
  const plan = await row<any>(c, `SELECT * FROM membership_plans WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, input.plan_id]);
  if (!plan || plan.status !== 'active') throw errors.notFound('Plan');
  const variantId = await planVariant(c, ctx.tenantId, plan);
  // the plan's price is the shop's own; the till does not treat it as somebody typing over a price
  const till: PosCtx = { ...pos, pos: { ...pos.pos, price_override: true }, can: (p: string) => (p === 'pos.price_override' ? true : pos.can(p)) };
  const sale = await completeSale(c, till, { lines: [{ variant_id: variantId, qty: 1, unit_price: num(plan.price) }], customer_id: input.customer_id, payments: input.payments, note: plan.name } as any);
  const m = await sellMembership(c, { tenantId: ctx.tenantId, actor: ctx.actor, userId: ctx.userId, userLabel: ctx.userLabel },
    // it starts on the store's day, not the database server's
    { plan_id: plan.id, customer_id: input.customer_id, sale_id: sale.id, starts_on: input.starts_on ?? new Date().toLocaleDateString('en-CA', { timeZone: ctx.timezone }), note: input.note ?? null });
  const full = await row<any>(c, `UPDATE memberships SET sport_ids=$3, visits_per_day=$4, max_freeze_days=$5, trainer_id=$6 WHERE tenant_id=$1 AND id=$2 RETURNING *`,
    [ctx.tenantId, m.id, plan.sport_ids || [], plan.visits_per_day, plan.max_freeze_days, plan.trainer_id]);
  const hasCard = await row(c, `SELECT 1 FROM member_cards WHERE tenant_id=$1 AND customer_id=$2`, [ctx.tenantId, input.customer_id]);
  const card = hasCard ? null : await issueCard(c, ctx.tenantId, input.customer_id);
  return { membership: full, sale, card };
}

/* ------------------------------------------------------------------ levels and the athlete */

export async function promote(c: PoolClient, ctx: SportCtx, input: { customer_id: string; sport_id: string; level: string; note?: string | null; on?: string | null }): Promise<any> {
  const s = await row<any>(c, `SELECT id, name, levels FROM sports WHERE tenant_id=$1 AND id=$2 AND status='active'`, [ctx.tenantId, input.sport_id]);
  if (!s) throw errors.notFound('Sport');
  const names = (s.levels || []).map((l: any) => l.name);
  if (names.length && !names.includes(input.level)) throw errors.validation('Not a level of this sport', `«${input.level}» مش من مستويات ${s.name}`);
  const r = await row<any>(c, `INSERT INTO athlete_levels (tenant_id, customer_id, sport_id, level, promoted_on, note, by_id, by_label) VALUES ($1,$2,$3,$4,coalesce($5::date, current_date),$6,$7,$8) RETURNING *`,
    [ctx.tenantId, input.customer_id, input.sport_id, input.level, input.on ?? null, input.note ?? null, ctx.userId, ctx.userLabel]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'athlete.promoted', target: { type: 'customer', id: input.customer_id }, after: { sport: s.name, level: input.level } });
  return r;
}

export async function saveProfile(c: PoolClient, tenantId: string, customerId: string, p: { birthdate?: string | null; gender?: 'm' | 'f' | null; guardian_name?: string | null; guardian_phone?: string | null; medical_notes?: string | null }): Promise<void> {
  await c.query(`INSERT INTO athlete_profiles (tenant_id, customer_id, birthdate, gender, guardian_name, guardian_phone, medical_notes) VALUES ($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT (tenant_id, customer_id) DO UPDATE SET birthdate=$3, gender=$4, guardian_name=$5, guardian_phone=$6, medical_notes=$7, updated_at=now()`,
    [tenantId, customerId, p.birthdate ?? null, p.gender ?? null, p.guardian_name ?? null, p.guardian_phone ?? null, p.medical_notes ?? null]);
}

export async function nextBookingCode(c: PoolClient, tenantId: string): Promise<string> {
  return `BKG-${String(await nextCounter(c, tenantId, 'facility_booking')).padStart(6, '0')}`;
}
export { m2 };
