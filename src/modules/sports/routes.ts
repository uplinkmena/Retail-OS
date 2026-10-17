import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, optText, phone } from '../../platform/http';
import { branchAllowed, need, needAny, needModule, staff, tenant } from '../../platform/auth';
import { auditIn } from '../../platform/audit';
import { hit } from '../../platform/redis';
import { publicUrlNow } from '../../platform/public-url';
import { mediaUrl } from '../../platform/media';
import { num } from '../inventory/service';
import { posCtx } from '../pos/routes';
import { nextCounter } from '../catalog/service';
import { phoneCandidates, waPhone } from '../messaging/render';
import { type SportCtx, cardByToken, checkIn, findMembers, freeze, issueCard, memberView, planVariant, promote, saveProfile, sellSubscription, unfreeze } from './members';
import { book, daySlots, setBookingStatus, settle, takeDeposit } from './facilities';
import { bookClass, cancelClassBooking, markAttendance, sessionRoster, setRoster, timetable, trainerReport } from './classes';
import { sendCard, tellBooked } from './ticks';
import { shopperGuard } from '../orders/customer-auth';

/** The sports complex's doors: setup, the front desk, pitches, classes, trainers — and the member's own. */

const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const paymentIn = z.object({ method: z.enum(['cash', 'card', 'wallet', 'transfer', 'credit']), amount: z.coerce.number().positive().max(1e9), reference: optText(60) });
const sctx = (req: FastifyRequest): SportCtx => { const t = tenant(req); const s = staff(req); return { tenantId: t.id, actor: actorOf(req), userId: s.id, userLabel: s.name, timezone: t.timezone }; };
// calendar arithmetic, not 24-hour steps (those land on the wrong day across a DST change)
const today = (tz: string, plus = 0) => { const [y, m, d] = new Date().toLocaleDateString('en-CA', { timeZone: tz }).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + plus)).toISOString().slice(0, 10); };
function mustBranch(req: FastifyRequest, id: string) { if (!branchAllowed(req, id)) throw errors.forbidden('That branch is not yours'); }

export async function sportsRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('sports_club'));

  /* ================================================================ setup */

  app.get('/sports/setup', { preHandler: needAny('sports.manage', 'sports.desk', 'class.manage', 'booking.manage') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({
      branches: await rows<any>(c, `SELECT id, name FROM branches WHERE tenant_id=$1 AND status='active' ORDER BY is_main DESC, name`, [t.id]),
      sports: await rows<any>(c, `SELECT * FROM sports WHERE tenant_id=$1 AND status='active' ORDER BY sort, name`, [t.id]),
      plans: (await rows<any>(c, `SELECT p.id, p.code, p.name, p.kind, p.sessions, p.price, p.validity_days, p.sport_ids, p.visits_per_day, p.max_freeze_days, p.trainer_id, p.online, p.status, u.name AS trainer
          FROM membership_plans p LEFT JOIN users u ON u.id=p.trainer_id AND u.tenant_id=p.tenant_id WHERE p.tenant_id=$1 AND p.kind IN ('period','sessions') ORDER BY p.status, p.price`, [t.id])).map((p) => ({ ...p, price: num(p.price) })),
      facilities: (await rows<any>(c, `SELECT f.*, s.name AS sport FROM facilities f LEFT JOIN sports s ON s.id=f.sport_id AND s.tenant_id=f.tenant_id WHERE f.tenant_id=$1 AND f.status='active' ORDER BY f.sort, f.name`, [t.id]))
        .map((f) => ({ ...f, price_day: num(f.price_day), price_night: num(f.price_night), deposit: num(f.deposit), opens_at: String(f.opens_at).slice(0, 5), closes_at: String(f.closes_at).slice(0, 5), night_from: String(f.night_from).slice(0, 5) })),
      classes: await rows<any>(c, `SELECT k.*, s.name AS sport, u.name AS trainer, (SELECT count(*)::int FROM academy_roster r WHERE r.tenant_id=k.tenant_id AND r.class_id=k.id AND r.status='active') AS roster
          FROM sport_classes k JOIN sports s ON s.id=k.sport_id AND s.tenant_id=k.tenant_id LEFT JOIN users u ON u.id=k.trainer_id AND u.tenant_id=k.tenant_id
         WHERE k.tenant_id=$1 AND k.status='active' ORDER BY k.kind, k.name`, [t.id]),
      staff: await rows<any>(c, `SELECT u.id, u.name, r.per_session, r.per_attendee, r.per_pt, r.bio, (r.user_id IS NOT NULL) AS trainer
          FROM users u LEFT JOIN trainer_rates r ON r.user_id=u.id AND r.tenant_id=u.tenant_id WHERE u.tenant_id=$1 AND u.deleted_at IS NULL AND u.status='active' ORDER BY (r.user_id IS NULL), u.name`, [t.id]),
    }));
  });

  app.post('/sports/sports', { preHandler: need('sports.manage') }, async (req, reply) => {
    const t = tenant(req);
    const b = z.object({ name: z.string().trim().min(1).max(60), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullish(), levels: z.array(z.string().trim().min(1).max(40)).max(30).default([]) }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, (c) => row(c, `INSERT INTO sports (tenant_id, name, color, levels) VALUES ($1,$2,$3,$4) RETURNING *`, [t.id, b.name, b.color ?? null, JSON.stringify(b.levels.map((name) => ({ name })))]));
  });
  app.put('/sports/sports/:id', { preHandler: need('sports.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ name: z.string().trim().min(1).max(60), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullish(), levels: z.array(z.string().trim().min(1).max(40)).max(30).default([]), status: z.enum(['active', 'archived']).default('active') }).parse(req.body);
    const r = await withTenant(t.id, (c) => row(c, `UPDATE sports SET name=$3, color=$4, levels=$5, status=$6 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [t.id, id, b.name, b.color ?? null, JSON.stringify(b.levels.map((name) => ({ name }))), b.status]));
    if (!r) throw errors.notFound('Sport');
    return r;
  });

  const planIn = z.object({
    name: z.string().trim().min(2).max(80), kind: z.enum(['period', 'sessions']), sessions: z.coerce.number().int().min(1).max(1000).nullish(),
    validity_days: z.coerce.number().int().min(1).max(3650).nullish(), price: z.coerce.number().min(0).max(1e7), sport_ids: z.array(uuid).max(30).default([]),
    visits_per_day: z.coerce.number().int().min(1).max(10).nullish(), max_freeze_days: z.coerce.number().int().min(0).max(365).default(0),
    trainer_id: uuid.nullish(), online: z.boolean().default(false), status: z.enum(['active', 'paused']).default('active'),
  }).refine((p) => p.kind !== 'period' || !!p.validity_days, 'a period plan needs its days').refine((p) => p.kind !== 'sessions' || !!p.sessions, 'a sessions plan needs its count');
  app.post('/sports/plans', { preHandler: need('sports.manage') }, async (req, reply) => {
    const t = tenant(req); const b = planIn.parse(req.body);
    reply.code(201);
    return withTenant(t.id, async (c) => {
      const code = `PLN-${String(await nextCounter(c, t.id, 'membership_plan')).padStart(4, '0')}`;
      const p = await row<any>(c, `INSERT INTO membership_plans (tenant_id, code, name, kind, sessions, price, validity_days, sport_ids, visits_per_day, max_freeze_days, trainer_id, online, status, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
        [t.id, code, b.name, b.kind, b.kind === 'sessions' ? b.sessions : null, b.price, b.validity_days ?? null, b.sport_ids, b.visits_per_day ?? null, b.max_freeze_days, b.trainer_id ?? null, b.online, b.status, staff(req).id]);
      await planVariant(c, t.id, p);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'sports.plan_created', target: { type: 'membership_plan', id: p!.id, label: b.name }, after: b });
      return p;
    });
  });
  app.put('/sports/plans/:id', { preHandler: need('sports.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = planIn.parse(req.body);
    return withTenant(t.id, async (c) => {
      const p = await row<any>(c, `UPDATE membership_plans SET name=$3, kind=$4, sessions=$5, price=$6, validity_days=$7, sport_ids=$8, visits_per_day=$9, max_freeze_days=$10, trainer_id=$11, online=$12, status=$13
        WHERE tenant_id=$1 AND id=$2 RETURNING *`, [t.id, id, b.name, b.kind, b.kind === 'sessions' ? b.sessions : null, b.price, b.validity_days ?? null, b.sport_ids, b.visits_per_day ?? null, b.max_freeze_days, b.trainer_id ?? null, b.online, b.status]);
      if (!p) throw errors.notFound('Plan');
      // the invoice item follows the plan's price; subscriptions already sold keep theirs
      if (p.variant_id) await c.query(`UPDATE product_variants SET price=$3 WHERE tenant_id=$1 AND id=$2`, [t.id, p.variant_id, b.price]);
      return p;
    });
  });

  const facilityIn = z.object({
    branch_id: uuid, sport_id: uuid.nullish(), name: z.string().trim().min(1).max(60), slot_minutes: z.coerce.number().int().min(15).max(240).default(60),
    opens_at: z.string().regex(/^\d{2}:\d{2}$/).default('08:00'), closes_at: z.string().regex(/^\d{2}:\d{2}$/).default('24:00'),
    price_day: z.coerce.number().min(0).max(1e6), price_night: z.coerce.number().min(0).max(1e6), night_from: z.string().regex(/^\d{2}:\d{2}$/).default('18:00'),
    deposit: z.coerce.number().min(0).max(1e6).default(0), online: z.boolean().default(true), status: z.enum(['active', 'archived']).default('active'),
  });
  app.post('/sports/facilities', { preHandler: [need('sports.manage'), needModule('facility_booking')] }, async (req, reply) => {
    const t = tenant(req); const b = facilityIn.parse(req.body); mustBranch(req, b.branch_id);
    reply.code(201);
    return withTenant(t.id, (c) => row(c, `INSERT INTO facilities (tenant_id, branch_id, sport_id, name, slot_minutes, opens_at, closes_at, price_day, price_night, night_from, deposit, online)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`, [t.id, b.branch_id, b.sport_id ?? null, b.name, b.slot_minutes, b.opens_at, b.closes_at, b.price_day, b.price_night, b.night_from, b.deposit, b.online]));
  });
  app.put('/sports/facilities/:id', { preHandler: [need('sports.manage'), needModule('facility_booking')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = facilityIn.parse(req.body);
    const r = await withTenant(t.id, (c) => row(c, `UPDATE facilities SET sport_id=$3, name=$4, slot_minutes=$5, opens_at=$6, closes_at=$7, price_day=$8, price_night=$9, night_from=$10, deposit=$11, online=$12, status=$13
      WHERE tenant_id=$1 AND id=$2 RETURNING *`, [t.id, id, b.sport_id ?? null, b.name, b.slot_minutes, b.opens_at, b.closes_at, b.price_day, b.price_night, b.night_from, b.deposit, b.online, b.status]));
    if (!r) throw errors.notFound('Facility');
    return r;
  });

  const classIn = z.object({
    branch_id: uuid, sport_id: uuid, kind: z.enum(['class', 'academy']).default('class'), name: z.string().trim().min(2).max(80), trainer_id: uuid.nullish(), facility_id: uuid.nullish(),
    capacity: z.coerce.number().int().min(1).max(500).default(20), duration_minutes: z.coerce.number().int().min(15).max(480).default(60),
    schedule: z.array(z.object({ dow: z.coerce.number().int().min(0).max(6), time: z.string().regex(/^\d{2}:\d{2}$/) })).max(21).default([]),
    age_note: optText(60), online: z.boolean().default(true), status: z.enum(['active', 'archived']).default('active'),
  });
  app.post('/sports/classes', { preHandler: [need('sports.manage'), needModule('classes')] }, async (req, reply) => {
    const t = tenant(req); const b = classIn.parse(req.body); mustBranch(req, b.branch_id);
    reply.code(201);
    return withTenant(t.id, (c) => row(c, `INSERT INTO sport_classes (tenant_id, branch_id, sport_id, kind, name, trainer_id, facility_id, capacity, duration_minutes, schedule, age_note, online)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`, [t.id, b.branch_id, b.sport_id, b.kind, b.name, b.trainer_id ?? null, b.facility_id ?? null, b.capacity, b.duration_minutes, JSON.stringify(b.schedule), b.age_note, b.online]));
  });
  app.put('/sports/classes/:id', { preHandler: [need('sports.manage'), needModule('classes')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = classIn.parse(req.body);
    return withTenant(t.id, async (c) => {
      const r = await row(c, `UPDATE sport_classes SET sport_id=$3, kind=$4, name=$5, trainer_id=$6, facility_id=$7, capacity=$8, duration_minutes=$9, schedule=$10, age_note=$11, online=$12, status=$13
        WHERE tenant_id=$1 AND id=$2 RETURNING *`, [t.id, id, b.sport_id, b.kind, b.name, b.trainer_id ?? null, b.facility_id ?? null, b.capacity, b.duration_minutes, JSON.stringify(b.schedule), b.age_note, b.online, b.status]);
      if (!r) throw errors.notFound('Class');
      // sessions still to come follow the new timetable: untouched future ones are dropped and made again
      await c.query(`DELETE FROM class_sessions cs WHERE cs.tenant_id=$1 AND cs.class_id=$2 AND cs.starts_at > now()
        AND NOT EXISTS (SELECT 1 FROM class_bookings b WHERE b.tenant_id=cs.tenant_id AND b.session_id=cs.id)`, [t.id, id]);
      return r;
    });
  });

  app.put('/sports/trainers/:id', { preHandler: need('sports.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ trainer: z.boolean().default(true), per_session: z.coerce.number().min(0).max(1e6).default(0), per_attendee: z.coerce.number().min(0).max(1e6).default(0), per_pt: z.coerce.number().min(0).max(1e6).default(0), bio: optText(300) }).parse(req.body);
    await withTenant(t.id, async (c) => {
      if (!(await row(c, `SELECT 1 FROM users WHERE tenant_id=$1 AND id=$2`, [t.id, id]))) throw errors.notFound('User');
      if (!b.trainer) { await c.query(`DELETE FROM trainer_rates WHERE tenant_id=$1 AND user_id=$2`, [t.id, id]); return; }
      await c.query(`INSERT INTO trainer_rates (tenant_id, user_id, per_session, per_attendee, per_pt, bio) VALUES ($1,$2,$3,$4,$5,$6)
        ON CONFLICT (tenant_id, user_id) DO UPDATE SET per_session=$3, per_attendee=$4, per_pt=$5, bio=$6`, [t.id, id, b.per_session, b.per_attendee, b.per_pt, b.bio]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'sports.trainer_rates', target: { type: 'user', id }, after: b });
    });
    return { ok: true };
  });

  app.get('/sports/trainers/report', { preHandler: needAny('sports.manage', 'report.financial') }, async (req) => {
    const t = tenant(req);
    const q = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/).optional() }).parse(req.query || {});
    const month = q.month || today(t.timezone).slice(0, 7);
    return { month, items: await withTenant(t.id, (c) => trainerReport(c, t.id, month, t.timezone)) };
  });

  /* ================================================================ the front desk */

  app.get('/sports/find', { preHandler: need('sports.desk') }, async (req) => {
    const t = tenant(req); const q = z.object({ q: z.string().trim().min(1).max(60) }).parse(req.query || {});
    return { items: await withTenant(t.id, (c) => findMembers(c, t.id, q.q, t.country)) };
  });

  app.get('/sports/members/:id', { preHandler: needAny('sports.desk', 'class.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, (c) => memberView(c, t.id, id, t.timezone));
  });

  /** A new member at the desk: found by phone if the shop already knows them, made if not. */
  app.post('/sports/members', { preHandler: need('sports.desk') }, async (req, reply) => {
    const t = tenant(req);
    const b = z.object({ name: z.string().trim().min(2).max(80), phone: z.string().trim().min(8).max(24), birthdate: day.nullish(), gender: z.enum(['m', 'f']).nullish(), guardian_name: optText(80), guardian_phone: phone, medical_notes: optText(300) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const p = waPhone(b.phone, t.country) || b.phone;
      let cu = await row<any>(c, `SELECT id FROM customers WHERE tenant_id=$1 AND phone = ANY($2::text[]) ORDER BY (phone=$3) DESC LIMIT 1`, [t.id, phoneCandidates(p, t.country), p]);
      if (!cu) {
        const code = `CUS-${String(await nextCounter(c, t.id, 'customer')).padStart(6, '0')}`;
        cu = await row<any>(c, `INSERT INTO customers (tenant_id, code, name, phone, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [t.id, code, b.name, p, staff(req).id]);
        reply.code(201);
      }
      await saveProfile(c, t.id, cu.id, b);
      return { id: cu.id };
    });
  });

  app.put('/sports/members/:id/profile', { preHandler: needAny('sports.desk', 'class.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ birthdate: day.nullish(), gender: z.enum(['m', 'f']).nullish(), guardian_name: optText(80), guardian_phone: phone, medical_notes: optText(300) }).parse(req.body);
    await withTenant(t.id, (c) => saveProfile(c, t.id, id, b));
    return { ok: true };
  });

  app.post('/sports/checkin', { preHandler: need('sports.desk') }, async (req) => {
    const t = tenant(req);
    const b = z.object({ customer_id: uuid, branch_id: uuid, sport_id: uuid.nullish(), source: z.enum(['desk', 'card']).default('desk') }).parse(req.body);
    mustBranch(req, b.branch_id);
    return withTenant(t.id, (c) => checkIn(c, sctx(req), b));
  });

  /** The member's card: made if missing, sent to their WhatsApp; `rotate` replaces a lost phone's link. */
  app.post('/sports/members/:id/card', { preHandler: need('sports.desk') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ rotate: z.boolean().default(false), send: z.boolean().default(true) }).parse(req.body || {});
    return withTenant(t.id, async (c) => {
      if (!(await row(c, `SELECT 1 FROM customers WHERE tenant_id=$1 AND id=$2`, [t.id, id]))) throw errors.notFound('Member');
      const card = await issueCard(c, t.id, id, b.rotate);
      const sent = b.send ? await sendCard(c, t.id, id, card.token, card.code) : false;
      if (b.rotate) await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'sports.card_rotated', target: { type: 'customer', id } });
      return { code: card.code, link: `${publicUrlNow()}/card/${card.token}`, sent };
    });
  });

  app.post('/sports/subscriptions', { preHandler: [need('sports.desk'), need('pos.sell')] }, async (req, reply) => {
    const t = tenant(req);
    const b = z.object({ register_id: uuid, plan_id: uuid, customer_id: uuid, starts_on: day.nullish(), payments: z.array(paymentIn).min(1).max(6), note: optText(200), authorization: z.string().max(2000).nullish() }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, async (c) => {
      const pos = await posCtx(app, c, req, b.register_id, b.authorization);
      const out = await sellSubscription(c, sctx(req), pos, b);
      let sent = false;
      if (out.card) sent = await sendCard(c, t.id, b.customer_id, out.card.token, out.card.code);
      return { membership: { id: out.membership.id, code: out.membership.code, name: out.membership.name }, sale: { id: out.sale.id, code: out.sale.code, total: num(out.sale.total), change_given: num(out.sale.change_given) }, card: out.card ? { code: out.card.code, sent } : null };
    });
  });

  app.post('/sports/memberships/:id/freeze', { preHandler: need('sports.desk') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, (c) => freeze(c, sctx(req), id));
  });
  app.post('/sports/memberships/:id/unfreeze', { preHandler: need('sports.desk') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, (c) => unfreeze(c, sctx(req), id));
  });

  app.post('/sports/levels', { preHandler: need('class.manage') }, async (req, reply) => {
    const t = tenant(req);
    const b = z.object({ customer_id: uuid, sport_id: uuid, level: z.string().trim().min(1).max(40), note: optText(200), on: day.nullish() }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, (c) => promote(c, sctx(req), b));
  });

  app.get('/sports/today', { preHandler: need('sports.desk') }, async (req) => {
    const t = tenant(req); const q = z.object({ branch_id: uuid.optional() }).parse(req.query || {});
    return withTenant(t.id, async (c) => {
      const list = await rows<any>(c, `SELECT ci.id, ci.at, ci.result, ci.reason, ci.source, cu.id AS customer_id, cu.name, s.name AS sport FROM check_ins ci
          JOIN customers cu ON cu.id=ci.customer_id AND cu.tenant_id=ci.tenant_id LEFT JOIN sports s ON s.id=ci.sport_id AND s.tenant_id=ci.tenant_id
         WHERE ci.tenant_id=$1 AND ($2::uuid IS NULL OR ci.branch_id=$2) AND (ci.at AT TIME ZONE $3)::date = (now() AT TIME ZONE $3)::date ORDER BY ci.at DESC LIMIT 60`, [t.id, q.branch_id ?? null, t.timezone]);
      const counts = await row<any>(c, `SELECT count(*) FILTER (WHERE result='allowed')::int AS inside, count(DISTINCT customer_id) FILTER (WHERE result='allowed')::int AS people, count(*) FILTER (WHERE result='denied')::int AS denied
          FROM check_ins WHERE tenant_id=$1 AND ($2::uuid IS NULL OR branch_id=$2) AND (at AT TIME ZONE $3)::date = (now() AT TIME ZONE $3)::date`, [t.id, q.branch_id ?? null, t.timezone]);
      const ending = await rows<any>(c, `SELECT m.id, m.name, cu.id AS customer_id, cu.name AS customer, to_char(m.expires_on, 'YYYY-MM-DD') AS expires_on FROM memberships m JOIN customers cu ON cu.id=m.customer_id AND cu.tenant_id=m.tenant_id
         WHERE m.tenant_id=$1 AND m.status='active' AND m.kind IN ('period','sessions') AND m.expires_on BETWEEN (now() AT TIME ZONE $2)::date AND (now() AT TIME ZONE $2)::date + 7 ORDER BY m.expires_on LIMIT 30`, [t.id, t.timezone]);
      return { visits: list, counts, ending };
    });
  });

  /* ================================================================ pitches and courts */

  app.get('/sports/board', { preHandler: [needAny('booking.manage', 'sports.desk'), needModule('facility_booking')] }, async (req) => {
    const t = tenant(req);
    const q = z.object({ day: day.optional(), branch_id: uuid.optional() }).parse(req.query || {});
    const d = q.day || today(t.timezone);
    return withTenant(t.id, async (c) => {
      const list = await rows<any>(c, `SELECT id FROM facilities WHERE tenant_id=$1 AND status='active' AND ($2::uuid IS NULL OR branch_id=$2) ORDER BY sort, name`, [t.id, q.branch_id ?? null]);
      const out = [];
      for (const f of list) out.push(await daySlots(c, t.id, f.id, d, t.timezone));
      const bookings = await rows<any>(c, `SELECT b.id, b.code, b.facility_id, b.customer_id, b.customer_label, b.phone, b.starts_at, b.ends_at, b.price, b.deposit_paid, b.status, b.source, b.sale_id, b.note
          FROM facility_bookings b WHERE b.tenant_id=$1 AND b.status <> 'cancelled' AND b.starts_at >= ($2::date::timestamp AT TIME ZONE $3) AND b.starts_at < (($2::date + 1)::timestamp AT TIME ZONE $3) ORDER BY b.starts_at`, [t.id, d, t.timezone]);
      return { day: d, facilities: out, bookings: bookings.map((b) => ({ ...b, price: num(b.price), deposit_paid: num(b.deposit_paid) })) };
    });
  });

  app.post('/sports/bookings', { preHandler: [need('booking.manage'), needModule('facility_booking')] }, async (req, reply) => {
    const t = tenant(req);
    const b = z.object({ facility_id: uuid, starts_at: z.string().datetime({ offset: true }), minutes: z.coerce.number().int().min(15).max(720), customer_id: uuid.nullish(), customer_label: optText(80), phone, note: optText(200),
      deposit: z.object({ amount: z.coerce.number().positive().max(1e7), shift_id: uuid.nullish() }).nullish() }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, async (c) => { const out = await book(c, sctx(req), { ...b, phone: b.phone ?? null, source: 'staff' }); await tellBooked(c, t.id, out); return out; });
  });
  app.post('/sports/bookings/:id/deposit', { preHandler: [need('booking.manage'), needModule('facility_booking')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ amount: z.coerce.number().positive().max(1e7), shift_id: uuid.nullish() }).parse(req.body);
    return withTenant(t.id, (c) => takeDeposit(c, sctx(req), id, b));
  });
  app.post('/sports/bookings/:id/status', { preHandler: [need('booking.manage'), needModule('facility_booking')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ status: z.enum(['arrived', 'no_show', 'cancelled']), reason: optText(200) }).parse(req.body);
    return withTenant(t.id, (c) => setBookingStatus(c, sctx(req), id, b.status, b.reason));
  });
  app.post('/sports/bookings/:id/settle', { preHandler: [need('booking.manage'), need('pos.sell'), needModule('facility_booking')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ register_id: uuid, payments: z.array(paymentIn).max(6).default([]), authorization: z.string().max(2000).nullish() }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const pos = await posCtx(app, c, req, b.register_id, b.authorization);
      const out = await settle(c, sctx(req), pos, id, b);
      return { booking: out.booking, sale: { id: out.sale.id, code: out.sale.code, total: num(out.sale.total), change_given: num(out.sale.change_given) } };
    });
  });

  /* ================================================================ classes and academies */

  app.get('/sports/timetable', { preHandler: [needAny('class.manage', 'sports.desk'), needModule('classes')] }, async (req) => {
    const t = tenant(req);
    const q = z.object({ from: day.optional(), days: z.coerce.number().int().min(1).max(31).default(7), branch_id: uuid.optional() }).parse(req.query || {});
    return withTenant(t.id, async (c) => ({ from: q.from || today(t.timezone), items: await timetable(c, t.id, { from: q.from || today(t.timezone), days: q.days, tz: t.timezone, branch_id: q.branch_id ?? null }) }));
  });
  app.get('/sports/sessions/:id', { preHandler: [needAny('class.manage', 'sports.desk'), needModule('classes')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, (c) => sessionRoster(c, t.id, id));
  });
  app.post('/sports/sessions/:id/attendance', { preHandler: [need('class.manage'), needModule('classes')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ customer_id: uuid, present: z.boolean() }).parse(req.body);
    return withTenant(t.id, (c) => markAttendance(c, sctx(req), id, b.customer_id, b.present));
  });
  app.post('/sports/sessions/:id/book', { preHandler: [needAny('class.manage', 'sports.desk'), needModule('classes')] }, async (req, reply) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ customer_id: uuid, trial: z.boolean().default(false) }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, (c) => bookClass(c, sctx(req), id, b.customer_id, { source: 'staff', allowWithout: b.trial }));
  });
  app.post('/sports/sessions/:id/unbook', { preHandler: [needAny('class.manage', 'sports.desk'), needModule('classes')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ customer_id: uuid }).parse(req.body);
    await withTenant(t.id, (c) => cancelClassBooking(c, sctx(req), id, b.customer_id));
    return { ok: true };
  });
  app.post('/sports/sessions/:id/cancel', { preHandler: [need('class.manage'), needModule('classes')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ reason: z.string().trim().min(2).max(200) }).parse(req.body);
    const r = await withTenant(t.id, (c) => row(c, `UPDATE class_sessions SET status='cancelled', note=$3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [t.id, id, b.reason]));
    if (!r) throw errors.notFound('Session');
    return r;
  });
  app.get('/sports/classes/:id/roster', { preHandler: [needAny('class.manage', 'sports.desk'), needModule('classes')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => ({ items: await rows<any>(c, `SELECT r.customer_id, r.joined_on, cu.name, cu.phone, ap.birthdate, ap.guardian_phone,
        (SELECT l.level FROM athlete_levels l WHERE l.tenant_id=r.tenant_id AND l.customer_id=r.customer_id AND l.sport_id=k.sport_id ORDER BY l.at DESC LIMIT 1) AS level,
        (SELECT count(*)::int FROM class_bookings b JOIN class_sessions cs ON cs.id=b.session_id AND cs.tenant_id=b.tenant_id WHERE b.tenant_id=r.tenant_id AND b.customer_id=r.customer_id AND cs.class_id=k.id AND b.status='attended' AND cs.starts_at > now() - interval '30 days') AS attended_30d
      FROM academy_roster r JOIN sport_classes k ON k.id=r.class_id AND k.tenant_id=r.tenant_id JOIN customers cu ON cu.id=r.customer_id AND cu.tenant_id=r.tenant_id
      LEFT JOIN athlete_profiles ap ON ap.customer_id=r.customer_id AND ap.tenant_id=r.tenant_id WHERE r.tenant_id=$1 AND r.class_id=$2 AND r.status='active' ORDER BY cu.name`, [t.id, id]) }));
  });
  app.post('/sports/classes/:id/roster', { preHandler: [needAny('class.manage', 'sports.desk'), needModule('classes')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ customer_id: uuid, active: z.boolean().default(true) }).parse(req.body);
    await withTenant(t.id, (c) => setRoster(c, sctx(req), id, b.customer_id, b.active));
    return { ok: true };
  });
}

/* ================================================================ the member's own */

/** The card on the member's phone: public by its link, one member, no money. */
export async function memberCardRoutes(app: FastifyInstance) {
  app.get('/:token', async (req) => {
    if (!(await hit(`rl:card:${req.ip}`, 120, 60))) throw errors.rateLimited();
    const { token } = z.object({ token: z.string().trim().min(16).max(64) }).parse(req.params);
    const card = await cardByToken(token);
    if (!card) throw errors.notFound('Card');
    return { ...card, logo_url: mediaUrl(card.logo_media_id, 'md') };
  });
}

const shop = (req: FastifyRequest): any => (req as any).shop;
const shopper = (req: FastifyRequest): any => (req as any).shopper;
const customerCtx = (req: FastifyRequest): SportCtx => { const t = shop(req); const s = shopper(req); return { tenantId: t.id, actor: { type: 'customer', id: s?.id ?? null, label: s?.name || 'customer' }, userId: null, userLabel: s?.name || 'العميل', timezone: t.timezone }; };

/** Public in the customer's app: what can be booked, and when. */
export async function sportsShopPublicRoutes(app: FastifyInstance) {
  // a signed-in phone also sees which classes it already holds a place in
  app.get('/:slug/sports', { preHandler: shopperGuard(app, false) }, async (req) => {
    const t = shop(req);
    if (!t.modules.has('sports_club')) throw errors.notFound('Sports');
    const from = today(t.timezone);
    return withTenant(t.id, async (c) => ({
      today: from,
      facilities: t.modules.has('facility_booking') ? (await rows<any>(c, `SELECT f.id, f.name, f.slot_minutes, f.price_day, f.price_night, f.deposit, s.name AS sport FROM facilities f LEFT JOIN sports s ON s.id=f.sport_id AND s.tenant_id=f.tenant_id
          WHERE f.tenant_id=$1 AND f.status='active' AND f.online ORDER BY f.sort, f.name`, [t.id])).map((f) => ({ ...f, price_day: num(f.price_day), price_night: num(f.price_night), deposit: num(f.deposit) })) : [],
      classes: t.modules.has('classes') ? await timetable(c, t.id, { from, days: 7, tz: t.timezone, online_only: true, customer_id: shopper(req)?.id ?? null }) : [],
      plans: (await rows<any>(c, `SELECT id, name, kind, sessions, price, validity_days FROM membership_plans WHERE tenant_id=$1 AND status='active' AND online AND kind IN ('period','sessions') ORDER BY price`, [t.id])).map((p) => ({ ...p, price: num(p.price) })),
    }));
  });
  app.get('/:slug/facilities/:id/slots', async (req) => {
    const t = shop(req);
    if (!t.modules.has('facility_booking')) throw errors.notFound('Facility');
    const { id } = z.object({ id: uuid }).parse(req.params);
    const q = z.object({ day: day.optional() }).parse(req.query || {});
    const d = q.day || today(t.timezone);
    if (d < today(t.timezone) || d > today(t.timezone, 30)) throw errors.validation('Pick a day within the month', 'اختار يوم خلال الشهر ده');
    return withTenant(t.id, async (c) => {
      const f = await row<any>(c, `SELECT online FROM facilities WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!f?.online) throw errors.notFound('Facility');
      const out = await daySlots(c, t.id, id, d, t.timezone);
      // a stranger's phone sees free or taken, never who took it
      return { day: d, facility: { id, name: out.facility.name, slot_minutes: out.facility.slot_minutes, deposit: out.facility.deposit }, slots: out.slots.map((s) => ({ starts_at: s.starts_at, ends_at: s.ends_at, price: s.price, past: s.past, free: !s.booking })) };
    });
  });
}

/** Signed in, in the customer's app: book a pitch, take a place in a class, show my card. */
export async function sportsShopRoutes(app: FastifyInstance) {
  app.post('/:slug/facilities/:id/book', async (req, reply) => {
    const t = shop(req); const s = shopper(req);
    if (!t.modules.has('facility_booking')) throw errors.notFound('Facility');
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({ starts_at: z.string().datetime({ offset: true }), minutes: z.coerce.number().int().min(15).max(240) }).parse(req.body);
    if (!(await hit(`rl:fbook:${t.id}:${s.id}`, 5, 3600))) throw errors.rateLimited('Too many bookings');
    reply.code(201);
    return withTenant(t.id, async (c) => {
      const f = await row<any>(c, `SELECT online FROM facilities WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!f?.online) throw errors.notFound('Facility');
      // a phone may hold only a few games ahead: a squatter blocks everyone else's evening
      const ahead = await row<any>(c, `SELECT count(*)::int AS n FROM facility_bookings WHERE tenant_id=$1 AND customer_id=$2 AND status='booked' AND starts_at > now()`, [t.id, s.id]);
      if ((ahead?.n || 0) >= 3) throw errors.state('Too many bookings ahead', 'عندك 3 حجوزات جاية — استنى لما تلعب أو الغي واحد');
      const out = await book(c, customerCtx(req), { facility_id: id, starts_at: b.starts_at, minutes: b.minutes, customer_id: s.id, source: 'online' });
      await tellBooked(c, t.id, out);
      return { code: out.code, starts_at: out.starts_at, ends_at: out.ends_at, price: num(out.price) };
    });
  });
  app.get('/:slug/my-bookings', async (req) => {
    const t = shop(req); const s = shopper(req);
    return withTenant(t.id, async (c) => ({ items: (await rows<any>(c, `SELECT b.id, b.code, b.starts_at, b.ends_at, b.price, b.deposit_paid, b.status, f.name AS facility FROM facility_bookings b JOIN facilities f ON f.id=b.facility_id AND f.tenant_id=b.tenant_id
      WHERE b.tenant_id=$1 AND b.customer_id=$2 AND b.starts_at > now() - interval '7 days' ORDER BY b.starts_at DESC LIMIT 20`, [t.id, s.id])).map((b) => ({ ...b, price: num(b.price), deposit_paid: num(b.deposit_paid) })) }));
  });
  app.post('/:slug/my-bookings/:id/cancel', async (req) => {
    const t = shop(req); const s = shopper(req); const { id } = z.object({ id: uuid }).parse(req.params);
    return withTenant(t.id, async (c) => {
      const b = await row<any>(c, `SELECT * FROM facility_bookings WHERE tenant_id=$1 AND id=$2 AND customer_id=$3`, [t.id, id, s.id]);
      if (!b) throw errors.notFound('Booking');
      if (new Date(b.starts_at).getTime() - Date.now() < 3 * 3600_000) throw errors.state('Too late to cancel here', 'الإلغاء من التطبيق قبلها بـ 3 ساعات — كلّم المكان');
      if (Number(b.deposit_paid) > 0) throw errors.state('A deposit was taken', 'عليه عربون — الإلغاء من المكان');
      await setBookingStatus(c, customerCtx(req), id, 'cancelled', 'ألغاه العميل من التطبيق');
      return { ok: true };
    });
  });
  app.post('/:slug/classes/:id/book', async (req, reply) => {
    const t = shop(req); const s = shopper(req);
    if (!t.modules.has('classes')) throw errors.notFound('Class');
    const { id } = z.object({ id: uuid }).parse(req.params);
    reply.code(201);
    return withTenant(t.id, async (c) => {
      const k = await row<any>(c, `SELECT k.online FROM class_sessions cs JOIN sport_classes k ON k.id=cs.class_id AND k.tenant_id=cs.tenant_id WHERE cs.tenant_id=$1 AND cs.id=$2`, [t.id, id]);
      if (!k?.online) throw errors.notFound('Class');
      return bookClass(c, customerCtx(req), id, s.id, { source: 'online' });
    });
  });
  app.post('/:slug/classes/:id/unbook', async (req) => {
    const t = shop(req); const s = shopper(req); const { id } = z.object({ id: uuid }).parse(req.params);
    await withTenant(t.id, (c) => cancelClassBooking(c, customerCtx(req), id, s.id));
    return { ok: true };
  });
  app.get('/:slug/my-card', async (req) => {
    const t = shop(req); const s = shopper(req);
    if (!t.modules.has('sports_club')) throw errors.notFound('Card');
    return withTenant(t.id, async (c) => {
      const card = await issueCard(c, t.id, s.id);
      return { code: card.code, link: `/card/${card.token}` };
    });
  });
}

