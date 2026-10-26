import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, optText, phone } from '../../platform/http';
import { branchAllowed, can, need, needAny, needModule, staff, tenant } from '../../platform/auth';
import { auditIn } from '../../platform/audit';
import { IMAGE_TYPES, MAX_IMAGE_BYTES } from '../../platform/media';
import { publicUrlNow } from '../../platform/public-url';
import { num } from '../inventory/service';
import { posCtx } from '../pos/routes';
import { queueMessage } from '../messaging/service';
import {
  type NurseryCtx, nurserySettings, NURSERY_DEFAULTS, localDay, ageMonths, ageText, createChild, updateChild, leaveChild, findChildren, childPeople,
  upsertPerson, linkPerson, unlinkPerson, passToken, ensureCustomer, seqCode, RELATION_AR,
} from './core';
import { board, checkIn, checkOut, excuse, undoLast, staffClock } from './gate';
import { addEntry, removeEntry, dayTimeline, roomBoard, sendReport, compile } from './daybook';
import { addMedication, stopMedication, giveDose, dosesDue, recordIncident } from './health';
import { runBilling, payBill, voidBill, addCharge, waiveCharge, feesSummary, draftLines, periodText } from './fees';
import { routeView, setRider, trip, tripEvent, finishTrip } from './bus';
import { saveNurseryPhoto, sendPhoto, staffPhoto } from './media';
import { home } from './home';

/**
 * The nursery's doors for its staff. Every route sits behind the `nursery` module and a permission that matches
 * the job: the gate officer opens the gate, the teacher writes the day, the admin enrols and bills, the owner
 * sets it all up. Nothing here trusts the screen to have hidden a button.
 */

const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const paymentIn = z.object({ method: z.enum(['cash', 'card', 'wallet', 'transfer']), amount: z.coerce.number().positive().max(1e9), reference: optText(60) });
const allergy = z.object({ name: z.string().trim().min(1).max(60), severity: z.enum(['mild', 'severe']).default('mild'), note: optText(200) });
const RELATIONS = ['mother', 'father', 'grandparent', 'sibling', 'relative', 'driver', 'nanny', 'other'] as const;

export const nctx = (req: FastifyRequest): NurseryCtx => {
  const t = tenant(req); const s = staff(req);
  return { tenantId: t.id, actor: actorOf(req), userId: s?.id ?? null, userLabel: s?.name ?? 'النظام', timezone: t.timezone, settings: nurserySettings(t.settings) };
};
function mustBranch(req: FastifyRequest, id: string) { if (!branchAllowed(req, id)) throw errors.denied('That branch is not yours', 'الفرع ده مش من فروعك'); }
/** A child of a branch this person does not work in is not theirs to open, admit or hand over. */
async function ownChild(c: any, req: FastifyRequest, childId: string): Promise<void> {
  const k = await row<any>(c, `SELECT branch_id FROM nursery_children WHERE tenant_id=$1 AND id=$2`, [tenant(req).id, childId]);
  if (!k) throw errors.notFound('Child');
  mustBranch(req, k.branch_id);
}
async function ownChildren(c: any, req: FastifyRequest, ids: string[]): Promise<void> {
  const rows_ = await rows<any>(c, `SELECT branch_id FROM nursery_children WHERE tenant_id=$1 AND id = ANY($2::uuid[])`, [tenant(req).id, ids]);
  for (const k of rows_) mustBranch(req, k.branch_id);
}
const branchScope = (req: FastifyRequest, q: string | undefined | null): string | null => {
  const s = staff(req);
  if (q) { mustBranch(req, q); return q; }
  return s.allBranches ? null : s.branchIds[0] ?? null;
};

const childIn = z.object({
  name: z.string().trim().min(2).max(80), nickname: optText(40), birthdate: day.nullish(), gender: z.enum(['m', 'f']).nullish(),
  branch_id: uuid, room_id: uuid.nullish(), status: z.enum(['waitlist', 'enrolled']).optional(), program: z.enum(['full', 'half', 'custom']).default('full'),
  days: z.array(z.number().int().min(0).max(6)).max(7).default([0, 1, 2, 3, 4]), starts_on: day.nullish(),
  allergies: z.array(allergy).max(20).default([]), medical_notes: optText(600), diet: optText(200), blood_type: optText(8),
  doctor_name: optText(80), doctor_phone: phone, notes: optText(1000),
});
const personIn = z.object({
  customer_id: uuid.nullish(), name: z.string().trim().min(2).max(80), phone, id_hint: optText(8),
  relation: z.enum(RELATIONS).default('other'), is_payer: z.boolean().default(false), can_pickup: z.boolean().default(true), receives_updates: z.boolean().default(true),
});

export async function nurseryRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('nursery'));
  // every route that names a child in its path is held to the staff member's branches
  app.addHook('preHandler', async (req) => {
    const p = (req.params || {}) as any;
    if (p.id && /^\/api\/v1\/nursery\/children\/[0-9a-f-]{36}/.test(req.url.split('?')[0])) {
      await withTenant(tenant(req).id, (c) => ownChild(c, req, p.id));
    }
    const b = (req.body || {}) as any;
    const ids = [b.child_id, ...(Array.isArray(b.child_ids) ? b.child_ids : [])].filter((x) => typeof x === 'string' && /^[0-9a-f-]{36}$/.test(x));
    if (ids.length && req.method !== 'GET') await withTenant(tenant(req).id, (c) => ownChildren(c, req, ids));
  });
  app.addContentTypeParser(IMAGE_TYPES, { parseAs: 'buffer', bodyLimit: MAX_IMAGE_BYTES }, (_req, body, done) => done(null, body));
  const rawImage = (req: FastifyRequest) => {
    const mime = String(req.headers['content-type'] || '').split(';')[0].trim();
    if (!Buffer.isBuffer(req.body)) throw errors.badMedia();
    let name: string | null = null; try { name = decodeURIComponent(String(req.headers['x-file-name'] || '')) || null; } catch { /* no name */ }
    return { buf: req.body as Buffer, mime, name };
  };

  /* ================================================================ home & board */

  app.get('/nursery/home', { preHandler: need('nursery.view') }, async (req) => {
    const q = z.object({ branch_id: uuid.optional() }).parse(req.query || {});
    const t = tenant(req);
    return withTenant(t.id, (c) => home(c, nctx(req), branchScope(req, q.branch_id), t.modules));
  });
  app.get('/nursery/board', { preHandler: need('nursery.view') }, async (req) => {
    const q = z.object({ branch_id: uuid.optional() }).parse(req.query || {});
    return withTenant(tenant(req).id, (c) => board(c, nctx(req), branchScope(req, q.branch_id)));
  });

  /* ================================================================ setup */

  app.get('/nursery/setup', { preHandler: needAny('nursery.manage', 'nursery.children', 'nursery.fees', 'nursery.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({
      settings: nurserySettings(t.settings), defaults: NURSERY_DEFAULTS,
      branches: await rows<any>(c, `SELECT id, name FROM branches WHERE tenant_id=$1 AND status='active' ORDER BY is_main DESC, name`, [t.id]),
      rooms: await rows<any>(c, `SELECT r.*, (SELECT count(*)::int FROM nursery_children k WHERE k.tenant_id=r.tenant_id AND k.room_id=r.id AND k.status='enrolled') AS enrolled,
          (SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', s.user_id, 'role', s.role, 'name', u.name) ORDER BY s.role, u.name), '[]') FROM nursery_room_staff s JOIN users u ON u.id=s.user_id AND u.tenant_id=s.tenant_id WHERE s.tenant_id=r.tenant_id AND s.room_id=r.id) AS staff
        FROM nursery_rooms r WHERE r.tenant_id=$1 AND r.status='active' ORDER BY r.sort, r.age_from_months, r.name`, [t.id]),
      fees: (await rows<any>(c, `SELECT * FROM nursery_fees WHERE tenant_id=$1 AND status='active' ORDER BY sort, kind, name`, [t.id])).map((f) => ({ ...f, amount: num(f.amount) })),
      staff: await rows<any>(c, `SELECT u.id, u.name FROM users u WHERE u.tenant_id=$1 AND u.deleted_at IS NULL AND u.status='active' ORDER BY u.name`, [t.id]),
      routes: t.modules.has('nursery_bus') ? await rows<any>(c, `SELECT r.id, r.name, r.vehicle, r.driver_name, r.driver_phone, r.supervisor_id, r.branch_id,
          (SELECT count(*)::int FROM nursery_bus_stops s WHERE s.tenant_id=r.tenant_id AND s.route_id=r.id) AS stops,
          (SELECT count(*)::int FROM nursery_bus_riders b WHERE b.tenant_id=r.tenant_id AND b.route_id=r.id) AS riders
        FROM nursery_bus_routes r WHERE r.tenant_id=$1 AND r.status='active' ORDER BY r.name`, [t.id]) : [],
    }));
  });

  app.put('/nursery/settings', { preHandler: need('nursery.manage') }, async (req) => {
    const t = tenant(req);
    const b = z.object({
      opens_at: hhmm, closes_at: hhmm, half_day_until: hhmm, late_grace_minutes: z.coerce.number().int().min(0).max(120), late_block_minutes: z.coerce.number().int().min(5).max(120),
      late_fee: z.coerce.number().min(0).max(1e5), absence_alert_at: hhmm, report_at: hhmm, auto_report: z.boolean(), notify_in: z.boolean(), notify_out: z.boolean(),
      sibling_discount_pct: z.coerce.number().min(0).max(100), bill_day: z.coerce.number().int().min(1).max(28), due_days: z.coerce.number().int().min(0).max(60),
      working_days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    }).parse(req.body);
    await withTenant(t.id, async (c) => {
      await c.query(`UPDATE tenants SET settings = jsonb_set(coalesce(settings,'{}'::jsonb), '{nursery}', $2::jsonb, true) WHERE id=$1`, [t.id, JSON.stringify(b)]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'nursery.settings_updated', after: b });
    });
    return { settings: b };
  });

  const roomIn = z.object({ branch_id: uuid, name: z.string().trim().min(1).max(60), age_from_months: z.coerce.number().int().min(0).max(144), age_to_months: z.coerce.number().int().min(0).max(144),
    capacity: z.coerce.number().int().min(1).max(200), ratio: z.coerce.number().int().min(1).max(50), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullish(), sort: z.coerce.number().int().default(0) });
  app.post('/nursery/rooms', { preHandler: need('nursery.manage') }, async (req, reply) => {
    const t = tenant(req); const b = roomIn.parse(req.body); mustBranch(req, b.branch_id);
    reply.code(201);
    return withTenant(t.id, (c) => row(c, `INSERT INTO nursery_rooms (tenant_id, branch_id, name, age_from_months, age_to_months, capacity, ratio, color, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [t.id, b.branch_id, b.name, b.age_from_months, b.age_to_months, b.capacity, b.ratio, b.color ?? null, b.sort]));
  });
  app.put('/nursery/rooms/:id', { preHandler: need('nursery.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = roomIn.extend({ status: z.enum(['active', 'archived']).default('active') }).parse(req.body);
    return withTenant(t.id, async (c) => {
      if (b.status === 'archived' && (await row(c, `SELECT 1 FROM nursery_children WHERE tenant_id=$1 AND room_id=$2 AND status='enrolled' LIMIT 1`, [t.id, id]))) throw errors.state('The room has children', 'الفصل فيه أطفال — انقلهم الأول');
      const r = await row(c, `UPDATE nursery_rooms SET branch_id=$3, name=$4, age_from_months=$5, age_to_months=$6, capacity=$7, ratio=$8, color=$9, sort=$10, status=$11 WHERE tenant_id=$1 AND id=$2 RETURNING *`,
        [t.id, id, b.branch_id, b.name, b.age_from_months, b.age_to_months, b.capacity, b.ratio, b.color ?? null, b.sort, b.status]);
      if (!r) throw errors.notFound('Room');
      return r;
    });
  });
  app.put('/nursery/rooms/:id/staff', { preHandler: need('nursery.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ staff: z.array(z.object({ user_id: uuid, role: z.enum(['lead', 'assistant']).default('lead') })).max(20) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      if (!(await row(c, `SELECT 1 FROM nursery_rooms WHERE tenant_id=$1 AND id=$2`, [t.id, id]))) throw errors.notFound('Room');
      await c.query(`DELETE FROM nursery_room_staff WHERE tenant_id=$1 AND room_id=$2`, [t.id, id]);
      for (const s of b.staff) await c.query(`INSERT INTO nursery_room_staff (tenant_id, room_id, user_id, role) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [t.id, id, s.user_id, s.role]);
      return { ok: true };
    });
  });

  const feeIn = z.object({ name: z.string().trim().min(2).max(80), kind: z.enum(['tuition', 'registration', 'bus', 'activity', 'meals', 'item', 'other']), period: z.enum(['monthly', 'once']).default('monthly'),
    program: z.enum(['full', 'half', 'custom']).nullish(), amount: z.coerce.number().min(0).max(1e7), sibling_discount: z.boolean().default(true), sort: z.coerce.number().int().default(0) });
  app.post('/nursery/fees', { preHandler: [need('nursery.manage'), needModule('nursery_fees')] }, async (req, reply) => {
    const t = tenant(req); const b = feeIn.parse(req.body);
    reply.code(201);
    return withTenant(t.id, (c) => row(c, `INSERT INTO nursery_fees (tenant_id, name, kind, period, program, amount, sibling_discount, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [t.id, b.name, b.kind, b.period, b.program ?? null, b.amount, b.sibling_discount, b.sort]));
  });
  app.put('/nursery/fees/:id', { preHandler: [need('nursery.manage'), needModule('nursery_fees')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = feeIn.extend({ status: z.enum(['active', 'archived']).default('active') }).parse(req.body);
    const r = await withTenant(t.id, (c) => row(c, `UPDATE nursery_fees SET name=$3, kind=$4, period=$5, program=$6, amount=$7, sibling_discount=$8, sort=$9, status=$10 WHERE tenant_id=$1 AND id=$2 RETURNING *`,
      [t.id, id, b.name, b.kind, b.period, b.program ?? null, b.amount, b.sibling_discount, b.sort, b.status]));
    if (!r) throw errors.notFound('Fee');
    return r;
  });

  /* ================================================================ children */

  app.get('/nursery/children', { preHandler: need('nursery.view') }, async (req) => {
    const t = tenant(req);
    const q = z.object({ q: optText(60), status: z.enum(['enrolled', 'waitlist', 'withdrawn', 'graduated', 'all']).default('enrolled'), room_id: uuid.optional(), branch_id: uuid.optional() }).parse(req.query || {});
    const branch = branchScope(req, q.branch_id);
    return withTenant(t.id, async (c) => {
      const today = localDay(t.timezone);
      const list = await rows<any>(c, `SELECT k.id, k.code, k.name, k.nickname, to_char(k.birthdate, 'YYYY-MM-DD') AS birthdate, k.gender, k.photo_media_id, k.status, k.program, k.room_id, r.name AS room, r.color AS room_color, k.allergies,
          to_char(k.starts_on, 'YYYY-MM-DD') AS starts_on,
          (SELECT p.name FROM nursery_child_people l JOIN nursery_people p ON p.id=l.person_id AND p.tenant_id=l.tenant_id WHERE l.tenant_id=k.tenant_id AND l.child_id=k.id ORDER BY l.is_payer DESC, l.sort LIMIT 1) AS guardian,
          (SELECT p.phone FROM nursery_child_people l JOIN nursery_people p ON p.id=l.person_id AND p.tenant_id=l.tenant_id WHERE l.tenant_id=k.tenant_id AND l.child_id=k.id ORDER BY l.is_payer DESC, l.sort LIMIT 1) AS guardian_phone,
          (SELECT coalesce(sum(b.total - b.paid),0) FROM nursery_bills b WHERE b.tenant_id=k.tenant_id AND b.child_id=k.id AND b.status IN ('open','partial')) AS owes
        FROM nursery_children k LEFT JOIN nursery_rooms r ON r.id=k.room_id AND r.tenant_id=k.tenant_id
       WHERE k.tenant_id=$1 AND ($2::text = 'all' OR k.status=$2) AND ($3::uuid IS NULL OR k.room_id=$3) AND ($4::uuid IS NULL OR k.branch_id=$4)
         AND ($5::text IS NULL OR k.name ILIKE $5 OR k.nickname ILIKE $5 OR k.code ILIKE $5)
       ORDER BY r.sort NULLS LAST, r.name NULLS LAST, k.name LIMIT 500`, [t.id, q.status, q.room_id ?? null, branch, q.q ? `%${q.q.replace(/[%_\\]/g, (m) => '\\' + m)}%` : null]);
      return { items: list.map((k) => ({ ...k, owes: num(k.owes), age: ageText(ageMonths(k.birthdate, today)) })) };
    });
  });
  app.get('/nursery/children/search', { preHandler: need('nursery.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ q: z.string().max(200).default('') }).parse(req.query || {});
    return withTenant(t.id, async (c) => ({ items: await findChildren(c, t.id, q.q, t.country) }));
  });

  app.post('/nursery/children', { preHandler: need('nursery.children') }, async (req, reply) => {
    const t = tenant(req);
    const b = childIn.extend({ people: z.array(personIn).max(10).default([]), fee_ids: z.array(uuid).max(20).default([]) }).parse(req.body);
    mustBranch(req, b.branch_id);
    reply.code(201);
    return withTenant(t.id, async (c) => {
      const ctx = nctx(req);
      const k = await createChild(c, ctx, b);
      for (const p of b.people) await addPerson(c, ctx, t.country, k.id, p);
      for (const f of b.fee_ids) await c.query(`INSERT INTO nursery_child_fees (tenant_id, child_id, fee_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [t.id, k.id, f]);
      return k;
    });
  });

  async function addPerson(c: any, ctx: NurseryCtx, country: string, childId: string, p: z.infer<typeof personIn>) {
    let customerId = p.customer_id ?? null;
    // a payer, or anybody who should get WhatsApp and the app, is a customer: found by phone or created
    if (!customerId && p.phone && (p.is_payer || p.receives_updates)) customerId = await ensureCustomer(c, ctx.tenantId, p.name, p.phone, country, ctx.userId);
    const person = await upsertPerson(c, ctx.tenantId, { customer_id: customerId, name: p.name, phone: p.phone, id_hint: p.id_hint }, country);
    if (p.id_hint && person.id_hint !== p.id_hint) await c.query(`UPDATE nursery_people SET id_hint=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, person.id, p.id_hint]);
    await linkPerson(c, ctx, childId, person.id, { relation: p.relation, is_payer: p.is_payer, can_pickup: p.can_pickup, receives_updates: p.receives_updates });
    return person;
  }

  app.get('/nursery/children/:id', { preHandler: need('nursery.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const k = await row<any>(c, `SELECT k.*, to_char(k.birthdate, 'YYYY-MM-DD') AS birthdate, to_char(k.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(k.left_on, 'YYYY-MM-DD') AS left_on, r.name AS room, r.color AS room_color, b.name AS branch
          FROM nursery_children k LEFT JOIN nursery_rooms r ON r.id=k.room_id AND r.tenant_id=k.tenant_id LEFT JOIN branches b ON b.id=k.branch_id AND b.tenant_id=k.tenant_id WHERE k.tenant_id=$1 AND k.id=$2`, [t.id, id]);
      if (!k) throw errors.notFound('Child');
      if (!branchAllowed(req, k.branch_id)) throw errors.denied('That branch is not yours', 'الطفل في فرع مش من فروعك');
      const today = localDay(t.timezone);
      const people = await childPeople(c, t.id, id);
      const attendance = await rows<any>(c, `SELECT to_char(day, 'YYYY-MM-DD') AS day, status, in_at, out_at, dropped_by_label, picked_by_label, excuse, late_minutes FROM nursery_attendance WHERE tenant_id=$1 AND child_id=$2 ORDER BY day DESC LIMIT 40`, [t.id, id]);
      const meds = await rows<any>(c, `SELECT id, name, dose, times, to_char(starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ends_on, 'YYYY-MM-DD') AS ends_on, instructions, consent_label, consent_at, source, status FROM nursery_medications WHERE tenant_id=$1 AND child_id=$2 ORDER BY status, ends_on DESC LIMIT 30`, [t.id, id]);
      const doses = await rows<any>(c, `SELECT d.id, d.slot, d.given, d.note, d.at, d.by_label, m.name, m.dose FROM nursery_med_doses d JOIN nursery_medications m ON m.id=d.medication_id AND m.tenant_id=d.tenant_id WHERE d.tenant_id=$1 AND d.child_id=$2 ORDER BY d.at DESC LIMIT 30`, [t.id, id]);
      const incidents = await rows<any>(c, `SELECT * FROM nursery_incidents WHERE tenant_id=$1 AND child_id=$2 ORDER BY at DESC LIMIT 30`, [t.id, id]);
      const vaccines = await rows<any>(c, `SELECT id, name, to_char(given_on, 'YYYY-MM-DD') AS given_on, to_char(next_due_on, 'YYYY-MM-DD') AS next_due_on, note FROM nursery_vaccines WHERE tenant_id=$1 AND child_id=$2 ORDER BY given_on DESC NULLS FIRST`, [t.id, id]);
      const fees = t.modules.has('nursery_fees') ? (await rows<any>(c, `SELECT f.id AS fee_id, f.name, f.kind, f.period, f.amount AS base, cf.amount, cf.discount_pct, cf.billed_once FROM nursery_child_fees cf JOIN nursery_fees f ON f.id=cf.fee_id AND f.tenant_id=cf.tenant_id WHERE cf.tenant_id=$1 AND cf.child_id=$2 ORDER BY f.sort, f.name`, [t.id, id]))
        .map((f) => ({ ...f, base: num(f.base), amount: f.amount === null ? null : num(f.amount), discount_pct: num(f.discount_pct) })) : [];
      const bills = t.modules.has('nursery_fees') ? (await rows<any>(c, `SELECT id, code, period, total, paid, status, to_char(due_on, 'YYYY-MM-DD') AS due_on FROM nursery_bills WHERE tenant_id=$1 AND child_id=$2 ORDER BY period DESC LIMIT 24`, [t.id, id]))
        .map((b) => ({ ...b, total: num(b.total), paid: num(b.paid) })) : [];
      const charges = (await rows<any>(c, `SELECT id, kind, name, amount, to_char(day, 'YYYY-MM-DD') AS day, status FROM nursery_charges WHERE tenant_id=$1 AND child_id=$2 ORDER BY day DESC LIMIT 30`, [t.id, id])).map((x) => ({ ...x, amount: num(x.amount) }));
      const bus = t.modules.has('nursery_bus') ? await row<any>(c, `SELECT b.route_id, b.stop_id, b.am, b.pm, r.name AS route, s.name AS stop FROM nursery_bus_riders b JOIN nursery_bus_routes r ON r.id=b.route_id AND r.tenant_id=b.tenant_id JOIN nursery_bus_stops s ON s.id=b.stop_id AND s.tenant_id=b.tenant_id WHERE b.tenant_id=$1 AND b.child_id=$2`, [t.id, id]) : null;
      const gate = await rows<any>(c, `SELECT kind, person_label, reason, at, by_label FROM nursery_gate_log WHERE tenant_id=$1 AND child_id=$2 ORDER BY at DESC LIMIT 20`, [t.id, id]);
      const present = attendance.filter((a) => a.status === 'present').length;
      return { child: { ...k, age: ageText(ageMonths(k.birthdate, today)), age_months: ageMonths(k.birthdate, today) }, people, attendance, meds, doses, incidents, vaccines, fees, bills, charges, bus, gate,
        stats: { present, away: attendance.length - present, owes: bills.filter((b) => b.status === 'open' || b.status === 'partial').reduce((n, b) => n + b.total - b.paid, 0) } };
    });
  });

  app.put('/nursery/children/:id', { preHandler: need('nursery.children') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = childIn.parse(req.body); mustBranch(req, b.branch_id);
    return withTenant(t.id, (c) => updateChild(c, nctx(req), id, b));
  });
  app.post('/nursery/children/:id/leave', { preHandler: need('nursery.children') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ how: z.enum(['withdrawn', 'graduated']), reason: optText(300) }).parse(req.body);
    return withTenant(t.id, (c) => leaveChild(c, nctx(req), id, b.how, b.reason));
  });
  app.post('/nursery/children/:id/enrol', { preHandler: need('nursery.children') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ room_id: uuid.nullish(), starts_on: day.nullish() }).parse(req.body || {});
    return withTenant(t.id, async (c) => {
      const k = await row<any>(c, `SELECT *, to_char(birthdate, 'YYYY-MM-DD') AS bd FROM nursery_children WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!k) throw errors.notFound('Child');
      return updateChild(c, nctx(req), id, { ...k, birthdate: k.bd, starts_on: b.starts_on ?? localDay(t.timezone), room_id: b.room_id ?? k.room_id, status: 'enrolled' });
    });
  });
  app.post('/nursery/children/:id/photo', { preHandler: need('nursery.children'), bodyLimit: MAX_IMAGE_BYTES }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const img = rawImage(req);
    return withTenant(t.id, async (c) => {
      const m = await saveNurseryPhoto(c, t.id, staff(req).id, img.buf, img.mime, img.name);
      const r = await row(c, `UPDATE nursery_children SET photo_media_id=$3 WHERE tenant_id=$1 AND id=$2 RETURNING id`, [t.id, id, m.id]);
      if (!r) throw errors.notFound('Child');
      return { photo_media_id: m.id };
    });
  });

  /* ---------------- the pickup list */

  app.post('/nursery/children/:id/people', { preHandler: need('nursery.children') }, async (req, reply) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = personIn.parse(req.body);
    reply.code(201);
    return withTenant(t.id, async (c) => {
      if (!(await row(c, `SELECT 1 FROM nursery_children WHERE tenant_id=$1 AND id=$2`, [t.id, id]))) throw errors.notFound('Child');
      await addPerson(c, nctx(req), t.country, id, b);
      return { people: await childPeople(c, t.id, id) };
    });
  });
  app.put('/nursery/children/:id/people/:pid', { preHandler: need('nursery.children') }, async (req) => {
    const t = tenant(req); const p = z.object({ id: uuid, pid: uuid }).parse(req.params);
    const b = z.object({ relation: z.enum(RELATIONS), is_payer: z.boolean().default(false), can_pickup: z.boolean(), receives_updates: z.boolean(), name: z.string().trim().min(2).max(80).optional(), phone, id_hint: optText(8), status: z.enum(['active', 'blocked']).optional() }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const ctx = nctx(req);
      if (b.name || b.phone !== undefined || b.id_hint !== undefined || b.status) {
        const cur = await row<any>(c, `SELECT * FROM nursery_people WHERE tenant_id=$1 AND id=$2`, [t.id, p.pid]);
        if (!cur) throw errors.notFound('Person');
        await c.query(`UPDATE nursery_people SET name=$3, phone=$4, id_hint=$5, status=$6 WHERE tenant_id=$1 AND id=$2`, [t.id, p.pid, b.name ?? cur.name, b.phone ?? cur.phone, b.id_hint ?? cur.id_hint, b.status ?? cur.status]);
        if (b.status && b.status !== cur.status) await auditIn(c, { tenantId: t.id, actor: ctx.actor, action: b.status === 'blocked' ? 'nursery.person_blocked' : 'nursery.person_unblocked', target: { type: 'nursery_person', id: p.pid, label: cur.name } });
      }
      await linkPerson(c, ctx, p.id, p.pid, b);
      return { people: await childPeople(c, t.id, p.id) };
    });
  });
  app.delete('/nursery/children/:id/people/:pid', { preHandler: need('nursery.children') }, async (req) => {
    const t = tenant(req); const p = z.object({ id: uuid, pid: uuid }).parse(req.params);
    return withTenant(t.id, async (c) => { await unlinkPerson(c, nctx(req), p.id, p.pid); return { people: await childPeople(c, t.id, p.id) }; });
  });
  app.post('/nursery/people/:id/photo', { preHandler: need('nursery.children'), bodyLimit: MAX_IMAGE_BYTES }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const img = rawImage(req);
    return withTenant(t.id, async (c) => {
      const m = await saveNurseryPhoto(c, t.id, staff(req).id, img.buf, img.mime, img.name);
      const r = await row(c, `UPDATE nursery_people SET photo_media_id=$3 WHERE tenant_id=$1 AND id=$2 RETURNING id`, [t.id, id, m.id]);
      if (!r) throw errors.notFound('Person');
      return { photo_media_id: m.id };
    });
  });
  /** The pass link (shown once here, or sent on WhatsApp); `rotate` for a lost phone. */
  app.post('/nursery/people/:id/pass', { preHandler: need('nursery.children') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ rotate: z.boolean().default(false), send: z.boolean().default(false) }).parse(req.body || {});
    return withTenant(t.id, async (c) => {
      const p = await row<any>(c, `SELECT * FROM nursery_people WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!p) throw errors.notFound('Person');
      const pass = await passToken(c, t.id, id, b.rotate);
      const link = `${publicUrlNow()}/pass/${pass.token}`;
      if (b.rotate) await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'nursery.pass_rotated', target: { type: 'nursery_person', id, label: p.name } });
      let sent: any = null;
      if (b.send) {
        const kids = await rows<any>(c, `SELECT k.name, k.nickname FROM nursery_child_people l JOIN nursery_children k ON k.id=l.child_id AND k.tenant_id=l.tenant_id WHERE l.tenant_id=$1 AND l.person_id=$2 AND l.can_pickup AND k.status='enrolled'`, [t.id, id]);
        sent = await queueMessage(c, t.id, { event: 'nursery_pickup_pass', customerId: p.customer_id, phone: p.customer_id ? null : p.phone, label: p.name, force: true,
          vars: { person: p.name, children: kids.map((k) => k.nickname || k.name).join(' و ') || '—', code: pass.code, link }, docType: 'nursery_person', docId: id, docCode: pass.code });
      }
      return { code: pass.code, link, sent };
    });
  });

  /* ---------- the parent app link on WhatsApp ---------- */
  /**
   * Who may have the app: a parent who pays or gets the messages for an enrolled child — never the driver or a
   * relative who only collects, because the app shows the child's day and photos.
   */
  const appPeople = (c: any, tenantId: string, personId: string | null) => rows<any>(c, `
      SELECT p.id, p.name, p.phone, p.customer_id, cu.last_login_at, string_agg(DISTINCT coalesce(k.nickname, k.name), ' و ') AS children
        FROM nursery_people p
        JOIN nursery_child_people l ON l.person_id=p.id AND l.tenant_id=p.tenant_id AND (l.is_payer OR l.receives_updates)
        JOIN nursery_children k ON k.id=l.child_id AND k.tenant_id=l.tenant_id AND k.status='enrolled'
        LEFT JOIN customers cu ON cu.id=p.customer_id AND cu.tenant_id=p.tenant_id
       WHERE p.tenant_id=$1 AND p.status='active' AND p.phone IS NOT NULL AND ($2::uuid IS NULL OR p.id=$2)
       GROUP BY p.id, cu.last_login_at ORDER BY p.name`, [tenantId, personId]);
  async function invite(c: any, req: FastifyRequest, p: any, dedupeKey: string | null): Promise<boolean> {
    const t = tenant(req);
    let customerId = p.customer_id;
    if (!customerId) {
      customerId = await ensureCustomer(c, t.id, p.name, p.phone, t.country, staff(req).id);
      await c.query(`UPDATE nursery_people SET customer_id=$3 WHERE tenant_id=$1 AND id=$2`, [t.id, p.id, customerId]);
    }
    const r: any = await queueMessage(c, t.id, { event: 'nursery_app_invite', customerId, phone: null, label: p.name, force: true, dedupeKey,
      vars: { person: p.name, children: p.children || '—', link: `${publicUrlNow()}/s/${t.slug}` }, docType: 'nursery_person', docId: p.id });
    return !!r?.ok;
  }
  app.post('/nursery/people/:id/invite', { preHandler: need('nursery.children') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const [p] = await appPeople(c, t.id, id);
      if (!p) throw errors.validation('Not a parent with the app', 'اللينك بيتبعت لولي أمر عليه «بيدفع» أو «بتوصله الرسايل» وله رقم موبايل');
      const sent = await invite(c, req, p, null);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'nursery.app_invite', target: { type: 'nursery_person', id, label: p.name }, after: { sent } });
      return { sent, link: `${publicUrlNow()}/s/${t.slug}` };
    });
  });
  app.get('/nursery/app-invite', { preHandler: need('nursery.children') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const all = await appPeople(c, t.id, null);
      return { all: all.length, never_opened: all.filter((p) => !p.last_login_at).length, link: `${publicUrlNow()}/s/${t.slug}` };
    });
  });
  /** To every parent at once (or only those who never opened it); the same parent gets it once a day at most. */
  app.post('/nursery/app-invite', { preHandler: need('nursery.children') }, async (req) => {
    const t = tenant(req); const b = z.object({ only_new: z.boolean().default(true) }).parse(req.body || {});
    return withTenant(t.id, async (c) => {
      const day = new Date().toLocaleDateString('en-CA', { timeZone: t.timezone });
      const people = (await appPeople(c, t.id, null)).filter((p) => !b.only_new || !p.last_login_at);
      let sent = 0;
      for (const p of people) if (await invite(c, req, p, `nappinv:${p.id}:${day}`)) sent++;
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'nursery.app_invite_all', after: { only_new: b.only_new, people: people.length, sent } });
      return { people: people.length, sent };
    });
  });

  app.put('/nursery/children/:id/fees', { preHandler: [need('nursery.fees'), needModule('nursery_fees')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ fees: z.array(z.object({ fee_id: uuid, amount: z.coerce.number().min(0).max(1e7).nullish(), discount_pct: z.coerce.number().min(0).max(100).default(0) })).max(30) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const keep = b.fees.map((f) => f.fee_id);
      await c.query(`DELETE FROM nursery_child_fees WHERE tenant_id=$1 AND child_id=$2 AND NOT (fee_id = ANY($3::uuid[]))`, [t.id, id, keep]);
      for (const f of b.fees) await c.query(`INSERT INTO nursery_child_fees (tenant_id, child_id, fee_id, amount, discount_pct) VALUES ($1,$2,$3,$4,$5)
        ON CONFLICT (tenant_id, child_id, fee_id) DO UPDATE SET amount=$4, discount_pct=$5`, [t.id, id, f.fee_id, f.amount ?? null, f.discount_pct]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'nursery.child_fees_set', target: { type: 'nursery_child', id }, after: b });
      return { ok: true };
    });
  });
  app.put('/nursery/children/:id/bus', { preHandler: [need('nursery.children'), needModule('nursery_bus')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ route_id: uuid.nullable(), stop_id: uuid.nullish(), am: z.boolean().default(true), pm: z.boolean().default(true) }).parse(req.body);
    return withTenant(t.id, async (c) => { await setRider(c, nctx(req), { child_id: id, ...b }); return { ok: true }; });
  });

  app.post('/nursery/children/:id/vaccines', { preHandler: need('nursery.health') }, async (req, reply) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ name: z.string().trim().min(2).max(80), given_on: day.nullish(), next_due_on: day.nullish(), note: optText(200) }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, (c) => row(c, `INSERT INTO nursery_vaccines (tenant_id, child_id, name, given_on, next_due_on, note) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [t.id, id, b.name, b.given_on ?? null, b.next_due_on ?? null, b.note]));
  });
  app.delete('/nursery/vaccines/:id', { preHandler: need('nursery.health') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    await withTenant(t.id, (c) => c.query(`DELETE FROM nursery_vaccines WHERE tenant_id=$1 AND id=$2`, [t.id, id]));
    return { ok: true };
  });

  /* ================================================================ the gate */

  /** A scan or a search: a child card (K-), a pickup pass (P- or its link) → that person's children who are in, or a name. */
  app.get('/nursery/gate/lookup', { preHandler: need('nursery.gate') }, async (req) => {
    const t = tenant(req); const q = z.object({ q: z.string().trim().max(300) }).parse(req.query || {});
    return withTenant(t.id, async (c) => {
      const s = q.q;
      const passCode = /^p-?\d{6}$/i.test(s) ? `P-${s.replace(/\D/g, '')}` : null;
      // the pass link, or the bare token behind it (some scanners read only the last part)
      const passToken = /\/pass\/([A-Za-z0-9_-]{10,})/.exec(s)?.[1] ?? (/^[A-Za-z0-9_-]{20,40}$/.test(s) && !/^[kp]-?\d{6}$/i.test(s) ? s : null);
      if (passCode || passToken) {
        const { sha256 } = await import('../../platform/crypto');
        const p = await row<any>(c, passCode ? `SELECT id, name, phone, photo_media_id, id_hint, status, pass_code FROM nursery_people WHERE tenant_id=$1 AND pass_code=$2`
          : `SELECT id, name, phone, photo_media_id, id_hint, status, pass_code FROM nursery_people WHERE tenant_id=$1 AND pass_token_hash=$2`, [t.id, passCode || sha256(passToken!)]);
        if (!p) return { kind: 'pass', person: null, children: [] };
        const kids = await rows<any>(c, `SELECT k.id, k.code, k.name, k.nickname, k.photo_media_id, k.allergies, l.relation, l.can_pickup, a.status AS att, a.in_at, a.out_at
            FROM nursery_child_people l JOIN nursery_children k ON k.id=l.child_id AND k.tenant_id=l.tenant_id
            LEFT JOIN nursery_attendance a ON a.child_id=k.id AND a.tenant_id=k.tenant_id AND a.day=$3
           WHERE l.tenant_id=$1 AND l.person_id=$2 AND k.status='enrolled' ORDER BY k.name`, [t.id, p.id, localDay(t.timezone)]);
        return { kind: 'pass', person: p, children: kids };
      }
      return { kind: 'children', items: await findChildren(c, t.id, s, t.country) };
    });
  });
  app.get('/nursery/gate/child/:id', { preHandler: need('nursery.gate') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const k = await row<any>(c, `SELECT k.id, k.code, k.name, k.nickname, k.photo_media_id, k.allergies, k.medical_notes, k.program, r.name AS room, a.status AS att, a.in_at, a.out_at, a.dropped_by_label, a.picked_by_label
          FROM nursery_children k LEFT JOIN nursery_rooms r ON r.id=k.room_id AND r.tenant_id=k.tenant_id LEFT JOIN nursery_attendance a ON a.child_id=k.id AND a.tenant_id=k.tenant_id AND a.day=$3 WHERE k.tenant_id=$1 AND k.id=$2`, [t.id, id, localDay(t.timezone)]);
      if (!k) throw errors.notFound('Child');
      await ownChild(c, req, id);
      return { child: k, people: await childPeople(c, t.id, id) };
    });
  });
  app.post('/nursery/gate/in', { preHandler: need('nursery.gate') }, async (req) => {
    const t = tenant(req); const b = z.object({ child_id: uuid, person_id: uuid.nullish(), note: optText(200) }).parse(req.body);
    return withTenant(t.id, async (c) => { await ownChild(c, req, b.child_id); return checkIn(c, nctx(req), b); });
  });
  app.post('/nursery/gate/out', { preHandler: need('nursery.gate') }, async (req) => {
    const t = tenant(req); const b = z.object({ child_id: uuid, person_id: uuid.nullish(), pass: optText(300), override_reason: optText(300) }).parse(req.body);
    return withTenant(t.id, async (c) => { await ownChild(c, req, b.child_id); return checkOut(c, nctx(req), { ...b, may_override: can(req, 'nursery.manage') }); });
  });
  app.post('/nursery/gate/excuse', { preHandler: needAny('nursery.gate', 'nursery.children') }, async (req) => {
    const t = tenant(req); const b = z.object({ child_id: uuid, day: day.optional(), reason: z.string().trim().min(2).max(200) }).parse(req.body);
    return withTenant(t.id, async (c) => { await ownChild(c, req, b.child_id); return excuse(c, nctx(req), { child_id: b.child_id, day: b.day ?? localDay(t.timezone), reason: b.reason, by: 'staff' }); });
  });
  app.post('/nursery/gate/undo', { preHandler: need('nursery.gate') }, async (req) => {
    const t = tenant(req); const b = z.object({ child_id: uuid }).parse(req.body);
    return withTenant(t.id, async (c) => { await ownChild(c, req, b.child_id); return undoLast(c, nctx(req), b.child_id); });
  });
  app.get('/nursery/gate/log', { preHandler: needAny('nursery.gate', 'nursery.manage') }, async (req) => {
    const t = tenant(req); const q = z.object({ day: day.optional() }).parse(req.query || {});
    return withTenant(t.id, async (c) => ({ items: await rows<any>(c, `SELECT g.id, g.kind, g.person_label, g.reason, g.at, g.by_label, k.id AS child_id, k.name AS child, k.code
        FROM nursery_gate_log g JOIN nursery_children k ON k.id=g.child_id AND k.tenant_id=g.tenant_id WHERE g.tenant_id=$1 AND (g.at AT TIME ZONE $2)::date = $3::date ORDER BY g.at DESC LIMIT 400`, [t.id, t.timezone, q.day ?? localDay(t.timezone)]) }));
  });
  app.post('/nursery/staff/clock', { preHandler: need('nursery.view') }, async (req) => {
    const t = tenant(req); const b = z.object({ user_id: uuid.optional(), room_id: uuid.nullish(), out: z.boolean().default(false) }).parse(req.body || {});
    const self = !b.user_id || b.user_id === staff(req).id;
    if (!self && !can(req, 'nursery.manage')) throw errors.denied('Only a manager clocks someone else', 'المدير بس يسجّل حضور حد تاني');
    return withTenant(t.id, (c) => staffClock(c, nctx(req), { user_id: b.user_id || staff(req).id, room_id: b.room_id, out: b.out }));
  });

  /* ================================================================ the room & the day book */

  app.get('/nursery/room', { preHandler: need('nursery.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ room_id: uuid.optional() }).parse(req.query || {});
    return withTenant(t.id, async (c) => {
      const ctx = nctx(req);
      // a teacher lands in her own room
      const mine = await rows<any>(c, `SELECT room_id FROM nursery_room_staff WHERE tenant_id=$1 AND user_id=$2`, [t.id, staff(req).id]);
      const roomId = q.room_id ?? mine[0]?.room_id ?? null;
      const clock = await row<any>(c, `SELECT room_id, in_at, out_at FROM nursery_staff_days WHERE tenant_id=$1 AND user_id=$2 AND day=$3`, [t.id, staff(req).id, localDay(t.timezone)]);
      return { room_id: roomId, my_rooms: mine.map((m) => m.room_id), clock, ...(await roomBoard(c, ctx, roomId)), doses: await dosesDue(c, ctx, roomId) };
    });
  });
  const entryIn = z.object({
    child_ids: z.array(uuid).min(1).max(60), kind: z.enum(['meal', 'nap', 'toilet', 'mood', 'activity', 'health', 'note', 'photo']),
    payload: z.object({
      meal: z.enum(['breakfast', 'snack', 'lunch', 'bottle', 'fruit']).optional(), amount: z.enum(['all', 'most', 'half', 'little', 'none']).optional(),
      from: hhmm.optional(), to: hhmm.optional(), what: z.enum(['wet', 'bm', 'potty', 'accident']).optional(), mood: z.enum(['happy', 'calm', 'tired', 'sad', 'cranky']).optional(),
      title: z.string().trim().max(120).optional(), temp: z.coerce.number().min(34).max(43).optional(),
    }).default({}),
    text: optText(600), media_ids: z.array(uuid).max(20).default([]), for_parents: z.boolean().default(true),
  });
  app.post('/nursery/entries', { preHandler: need('nursery.daybook') }, async (req, reply) => {
    const t = tenant(req); const b = entryIn.parse(req.body);
    reply.code(201);
    return withTenant(t.id, (c) => addEntry(c, nctx(req), b));
  });
  app.delete('/nursery/entries/:id', { preHandler: need('nursery.daybook') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    await withTenant(t.id, (c) => removeEntry(c, nctx(req), id, can(req, 'nursery.manage')));
    return { ok: true };
  });
  app.post('/nursery/photos', { preHandler: needAny('nursery.daybook', 'nursery.children'), bodyLimit: MAX_IMAGE_BYTES }, async (req, reply) => {
    const t = tenant(req); const img = rawImage(req);
    reply.code(201);
    return withTenant(t.id, (c) => saveNurseryPhoto(c, t.id, staff(req).id, img.buf, img.mime, img.name));
  });
  app.get('/nursery/media/:id/:file', { preHandler: need('nursery.view') }, async (req, reply) => {
    const t = tenant(req); const p = z.object({ id: uuid, file: z.enum(['sm.webp', 'md.webp']) }).parse(req.params);
    const key = await withTenant(t.id, (c) => staffPhoto(c, t.id, p.id));
    return sendPhoto(reply, key, p.file.replace('.webp', ''));
  });
  app.get('/nursery/children/:id/day', { preHandler: need('nursery.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const q = z.object({ day: day.optional() }).parse(req.query || {});
    const d = q.day ?? localDay(t.timezone);
    return withTenant(t.id, async (c) => {
      const entries = await dayTimeline(c, t.id, id, d);
      const att = await row<any>(c, `SELECT status, in_at, out_at, dropped_by_label, picked_by_label, excuse FROM nursery_attendance WHERE tenant_id=$1 AND child_id=$2 AND day=$3`, [t.id, id, d]);
      const rep = await row<any>(c, `SELECT body, sent_at, sent_by_label FROM nursery_day_reports WHERE tenant_id=$1 AND child_id=$2 AND day=$3`, [t.id, id, d]);
      return { day: d, attendance: att, entries, report: rep, preview: compile(entries, t.timezone, att).text };
    });
  });
  app.post('/nursery/children/:id/report', { preHandler: need('nursery.daybook') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, (c) => sendReport(c, nctx(req), id));
  });
  app.post('/nursery/reports/room', { preHandler: need('nursery.daybook') }, async (req) => {
    const t = tenant(req); const b = z.object({ room_id: uuid.nullish() }).parse(req.body || {});
    return withTenant(t.id, async (c) => {
      const ctx = nctx(req); const d = localDay(t.timezone);
      const kids = await rows<any>(c, `SELECT a.child_id FROM nursery_attendance a JOIN nursery_children k ON k.id=a.child_id AND k.tenant_id=a.tenant_id
          WHERE a.tenant_id=$1 AND a.day=$2 AND a.status='present' AND a.in_at IS NOT NULL AND ($3::uuid IS NULL OR k.room_id=$3)`, [t.id, d, b.room_id ?? null]);
      let sent = 0, already = 0;
      for (const k of kids) { const r = await sendReport(c, ctx, k.child_id, d); if (r.already) already++; else sent++; }
      return { sent, already };
    });
  });

  /* ================================================================ health */

  app.post('/nursery/medications', { preHandler: need('nursery.health') }, async (req, reply) => {
    const t = tenant(req);
    const b = z.object({ child_id: uuid, name: z.string().trim().min(2).max(80), dose: z.string().trim().min(1).max(60), times: z.array(hhmm).min(1).max(8), starts_on: day, ends_on: day,
      instructions: optText(300), consent_person_id: uuid.nullish(), consent_label: optText(120) }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, (c) => addMedication(c, nctx(req), b));
  });
  app.post('/nursery/medications/:id/stop', { preHandler: need('nursery.health') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, (c) => stopMedication(c, nctx(req), id));
  });
  app.post('/nursery/doses', { preHandler: need('nursery.health') }, async (req, reply) => {
    const t = tenant(req); const b = z.object({ medication_id: uuid, slot: hhmm.nullish(), given: z.boolean().default(true), note: optText(300) }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, (c) => giveDose(c, nctx(req), b));
  });
  app.get('/nursery/doses', { preHandler: need('nursery.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ room_id: uuid.optional() }).parse(req.query || {});
    return withTenant(t.id, async (c) => ({ items: await dosesDue(c, nctx(req), q.room_id ?? null) }));
  });
  app.post('/nursery/incidents', { preHandler: need('nursery.health') }, async (req, reply) => {
    const t = tenant(req);
    const b = z.object({ child_id: uuid, kind: z.enum(['fall', 'bite', 'injury', 'illness', 'allergy', 'behaviour', 'other']), severity: z.enum(['minor', 'moderate', 'serious']).default('minor'),
      description: z.string().trim().min(5).max(1000), action_taken: z.string().trim().min(3).max(1000), witness: optText(120) }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, (c) => recordIncident(c, nctx(req), b));
  });
  app.get('/nursery/incidents', { preHandler: need('nursery.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ open: z.coerce.boolean().default(false) }).parse(req.query || {});
    return withTenant(t.id, async (c) => ({ items: await rows<any>(c, `SELECT i.*, k.name AS child FROM nursery_incidents i JOIN nursery_children k ON k.id=i.child_id AND k.tenant_id=i.tenant_id
      WHERE i.tenant_id=$1 AND ($2::boolean = false OR i.parent_ack_at IS NULL) ORDER BY i.at DESC LIMIT 200`, [t.id, q.open]) }));
  });

  /* ================================================================ fees */

  app.get('/nursery/bills', { preHandler: [need('nursery.fees'), needModule('nursery_fees')] }, async (req) => {
    const t = tenant(req);
    const q = z.object({ period: z.string().regex(/^\d{4}-\d{2}$/).optional(), status: z.enum(['open', 'partial', 'paid', 'void', 'unpaid', 'overdue', 'all']).default('all'), q: optText(60) }).parse(req.query || {});
    const period = q.period ?? localDay(t.timezone).slice(0, 7);
    return withTenant(t.id, async (c) => {
      const today = localDay(t.timezone);
      const items = await rows<any>(c, `SELECT b.id, b.code, b.period, b.total, b.paid, b.discount, b.status, to_char(b.due_on, 'YYYY-MM-DD') AS due_on, b.sent_at, b.reminded_at,
          k.id AS child_id, k.name AS child, k.code AS child_code, cu.name AS payer, cu.phone AS payer_phone
        FROM nursery_bills b JOIN nursery_children k ON k.id=b.child_id AND k.tenant_id=b.tenant_id LEFT JOIN customers cu ON cu.id=b.payer_customer_id AND cu.tenant_id=b.tenant_id
       WHERE b.tenant_id=$1 AND (b.period=$2 OR ($3 IN ('unpaid','overdue') AND b.status IN ('open','partial')))
         AND ($3='all' OR b.status=$3 OR ($3='unpaid' AND b.status IN ('open','partial')) OR ($3='overdue' AND b.status IN ('open','partial') AND b.due_on < $5::date))
         AND ($4::text IS NULL OR k.name ILIKE $4 OR b.code ILIKE $4 OR cu.name ILIKE $4)
       ORDER BY (b.status IN ('open','partial')) DESC, b.due_on, k.name LIMIT 500`, [t.id, period, q.status, q.q ? `%${q.q.replace(/[%_\\]/g, (m) => '\\' + m)}%` : null, today]);
      return { period, period_text: periodText(period), summary: await feesSummary(c, nctx(req), period),
        items: items.map((b) => ({ ...b, total: num(b.total), paid: num(b.paid), discount: num(b.discount), left: num(b.total) - num(b.paid), overdue: (b.status === 'open' || b.status === 'partial') && b.due_on < today })) };
    });
  });
  app.get('/nursery/bills/:id', { preHandler: [need('nursery.fees'), needModule('nursery_fees')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const b = await row<any>(c, `SELECT b.*, to_char(b.due_on, 'YYYY-MM-DD') AS due_on, k.name AS child, k.code AS child_code, cu.name AS payer, cu.phone AS payer_phone FROM nursery_bills b
          JOIN nursery_children k ON k.id=b.child_id AND k.tenant_id=b.tenant_id LEFT JOIN customers cu ON cu.id=b.payer_customer_id AND cu.tenant_id=b.tenant_id WHERE b.tenant_id=$1 AND b.id=$2`, [t.id, id]);
      if (!b) throw errors.notFound('Bill');
      const payments = await rows<any>(c, `SELECT p.amount, p.at, p.by_label, s.code AS sale_code, s.id AS sale_id FROM nursery_bill_payments p LEFT JOIN sales s ON s.id=p.sale_id AND s.tenant_id=p.tenant_id WHERE p.tenant_id=$1 AND p.bill_id=$2 ORDER BY p.at`, [t.id, id]);
      return { bill: { ...b, total: num(b.total), paid: num(b.paid), subtotal: num(b.subtotal), discount: num(b.discount), period_text: periodText(b.period) }, payments: payments.map((p) => ({ ...p, amount: num(p.amount) })) };
    });
  });
  app.get('/nursery/bills-preview', { preHandler: [need('nursery.fees'), needModule('nursery_fees')] }, async (req) => {
    const t = tenant(req); const q = z.object({ period: z.string().regex(/^\d{4}-\d{2}$/) }).parse(req.query || {});
    return withTenant(t.id, async (c) => {
      const ctx = nctx(req);
      const kids = await rows<any>(c, `SELECT k.id FROM nursery_children k WHERE k.tenant_id=$1 AND k.status='enrolled'
          AND NOT EXISTS (SELECT 1 FROM nursery_bills b WHERE b.tenant_id=k.tenant_id AND b.child_id=k.id AND b.period=$2 AND b.status<>'void')`, [t.id, q.period]);
      let count = 0, total = 0, discount = 0, noPayer = 0;
      for (const k of kids) {
        const d = await draftLines(c, ctx, k.id, q.period);
        const sub = d.lines.reduce((n, l) => n + l.amount, 0); const disc = d.lines.reduce((n, l) => n + l.discount, 0);
        if (sub - disc > 0) { count++; total += sub - disc; discount += disc; if (!d.payer) noPayer++; }
      }
      return { period: q.period, period_text: periodText(q.period), count, total: Math.round(total * 100) / 100, discount: Math.round(discount * 100) / 100, no_payer: noPayer };
    });
  });
  app.post('/nursery/bills/run', { preHandler: [need('nursery.fees'), needModule('nursery_fees')] }, async (req) => {
    const t = tenant(req); const b = z.object({ period: z.string().regex(/^\d{4}-\d{2}$/), send: z.boolean().default(true), child_ids: z.array(uuid).max(500).nullish() }).parse(req.body);
    return withTenant(t.id, (c) => runBilling(c, nctx(req), { period: b.period, send: b.send, child_ids: b.child_ids ?? null, branch_id: staff(req).allBranches ? null : staff(req).branchIds[0] ?? null }));
  });
  app.post('/nursery/bills/:id/pay', { preHandler: [need('nursery.fees'), need('pos.sell'), needModule('nursery_fees')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ register_id: uuid, amount: z.coerce.number().positive().max(1e8), payments: z.array(paymentIn).min(1).max(4) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const pos = await posCtx(app, c, req, b.register_id);
      return payBill(c, nctx(req), pos, { bill_id: id, amount: b.amount, payments: b.payments });
    });
  });
  app.post('/nursery/bills/:id/void', { preHandler: [need('nursery.fees'), needModule('nursery_fees')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ reason: z.string().trim().min(3).max(300) }).parse(req.body);
    return withTenant(t.id, (c) => voidBill(c, nctx(req), id, b.reason));
  });
  app.post('/nursery/children/:id/charges', { preHandler: [need('nursery.fees'), needModule('nursery_fees')] }, async (req, reply) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ name: z.string().trim().min(2).max(120), amount: z.coerce.number().positive().max(1e6) }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, (c) => addCharge(c, nctx(req), { child_id: id, ...b }));
  });
  app.post('/nursery/charges/:id/waive', { preHandler: [need('nursery.fees'), needModule('nursery_fees')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, (c) => waiveCharge(c, nctx(req), id));
  });

  /* ================================================================ the bus */

  const routeIn = z.object({ branch_id: uuid, name: z.string().trim().min(2).max(60), vehicle: optText(60), driver_name: optText(60), driver_phone: phone, supervisor_id: uuid.nullish() });
  app.post('/nursery/bus/routes', { preHandler: [need('nursery.manage'), needModule('nursery_bus')] }, async (req, reply) => {
    const t = tenant(req); const b = routeIn.parse(req.body); mustBranch(req, b.branch_id);
    reply.code(201);
    return withTenant(t.id, (c) => row(c, `INSERT INTO nursery_bus_routes (tenant_id, branch_id, name, vehicle, driver_name, driver_phone, supervisor_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [t.id, b.branch_id, b.name, b.vehicle, b.driver_name, b.driver_phone, b.supervisor_id ?? null]));
  });
  app.put('/nursery/bus/routes/:id', { preHandler: [need('nursery.manage'), needModule('nursery_bus')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = routeIn.extend({ status: z.enum(['active', 'archived']).default('active') }).parse(req.body);
    const r = await withTenant(t.id, (c) => row(c, `UPDATE nursery_bus_routes SET branch_id=$3, name=$4, vehicle=$5, driver_name=$6, driver_phone=$7, supervisor_id=$8, status=$9 WHERE tenant_id=$1 AND id=$2 RETURNING *`,
      [t.id, id, b.branch_id, b.name, b.vehicle, b.driver_name, b.driver_phone, b.supervisor_id ?? null, b.status]));
    if (!r) throw errors.notFound('Route');
    return r;
  });
  app.get('/nursery/bus/routes/:id', { preHandler: [needAny('nursery.bus', 'nursery.manage', 'nursery.children'), needModule('nursery_bus')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, (c) => routeView(c, nctx(req), id));
  });
  const stopIn = z.object({ name: z.string().trim().min(2).max(80), sort: z.coerce.number().int().default(0), am_time: hhmm.nullish(), pm_time: hhmm.nullish() });
  app.post('/nursery/bus/routes/:id/stops', { preHandler: [need('nursery.manage'), needModule('nursery_bus')] }, async (req, reply) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = stopIn.parse(req.body);
    reply.code(201);
    return withTenant(t.id, (c) => row(c, `INSERT INTO nursery_bus_stops (tenant_id, route_id, name, sort, am_time, pm_time) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [t.id, id, b.name, b.sort, b.am_time ?? null, b.pm_time ?? null]));
  });
  app.put('/nursery/bus/stops/:id', { preHandler: [need('nursery.manage'), needModule('nursery_bus')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = stopIn.parse(req.body);
    const r = await withTenant(t.id, (c) => row(c, `UPDATE nursery_bus_stops SET name=$3, sort=$4, am_time=$5, pm_time=$6 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [t.id, id, b.name, b.sort, b.am_time ?? null, b.pm_time ?? null]));
    if (!r) throw errors.notFound('Stop');
    return r;
  });
  app.delete('/nursery/bus/stops/:id', { preHandler: [need('nursery.manage'), needModule('nursery_bus')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    await withTenant(t.id, async (c) => {
      if (await row(c, `SELECT 1 FROM nursery_bus_riders WHERE tenant_id=$1 AND stop_id=$2 LIMIT 1`, [t.id, id])) throw errors.state('Children ride from this stop', 'فيه أطفال بيركبوا من المحطة دي — انقلهم الأول');
      await c.query(`DELETE FROM nursery_bus_stops WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
    });
    return { ok: true };
  });
  app.get('/nursery/bus/trip', { preHandler: [needAny('nursery.bus', 'nursery.manage'), needModule('nursery_bus')] }, async (req) => {
    const t = tenant(req); const q = z.object({ route_id: uuid, run: z.enum(['am', 'pm']) }).parse(req.query || {});
    return withTenant(t.id, (c) => trip(c, nctx(req), q.route_id, q.run, false));
  });
  app.post('/nursery/bus/trip/start', { preHandler: [need('nursery.bus'), needModule('nursery_bus')] }, async (req) => {
    const t = tenant(req); const b = z.object({ route_id: uuid, run: z.enum(['am', 'pm']) }).parse(req.body);
    return withTenant(t.id, (c) => trip(c, nctx(req), b.route_id, b.run, true));
  });
  app.post('/nursery/bus/trip/:id/event', { preHandler: [need('nursery.bus'), needModule('nursery_bus')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ kind: z.enum(['near', 'boarded', 'dropped', 'no_show']), stop_id: uuid.nullish(), child_id: uuid.nullish() }).parse(req.body);
    return withTenant(t.id, (c) => tripEvent(c, nctx(req), { trip_id: id, ...b }));
  });
  app.post('/nursery/bus/trip/:id/finish', { preHandler: [need('nursery.bus'), needModule('nursery_bus')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, (c) => finishTrip(c, nctx(req), id));
  });

  /* ================================================================ enquiries */

  app.get('/nursery/enquiries', { preHandler: need('nursery.children') }, async (req) => {
    const t = tenant(req); const q = z.object({ status: z.enum(['open', 'all', 'new', 'contacted', 'visit', 'waitlist', 'enrolled', 'lost']).default('open') }).parse(req.query || {});
    return withTenant(t.id, async (c) => ({ items: await rows<any>(c, `SELECT id, code, child_name, to_char(birthdate, 'YYYY-MM-DD') AS birthdate, parent_name, phone, program, to_char(wanted_start, 'YYYY-MM-DD') AS wanted_start,
        source, note, status, to_char(follow_up_on, 'YYYY-MM-DD') AS follow_up_on, child_id, created_at FROM nursery_enquiries
       WHERE tenant_id=$1 AND ($2='all' OR status=$2 OR ($2='open' AND status IN ('new','contacted','visit','waitlist'))) ORDER BY (status='new') DESC, follow_up_on NULLS LAST, created_at DESC LIMIT 300`, [t.id, q.status]) }));
  });
  const enquiryIn = z.object({ child_name: z.string().trim().min(2).max(80), birthdate: day.nullish(), parent_name: z.string().trim().min(2).max(80), phone: z.string().trim().min(8).max(30),
    program: z.enum(['full', 'half', 'custom']).nullish(), wanted_start: day.nullish(), source: z.enum(['web', 'phone', 'walk_in', 'referral']).default('phone'), note: optText(600),
    status: z.enum(['new', 'contacted', 'visit', 'waitlist', 'enrolled', 'lost']).default('new'), follow_up_on: day.nullish() });
  app.post('/nursery/enquiries', { preHandler: need('nursery.children') }, async (req, reply) => {
    const t = tenant(req); const b = enquiryIn.parse(req.body);
    reply.code(201);
    return withTenant(t.id, async (c) => {
      const code = await seqCode(c, t.id, 'nursery_enquiry', 'ENQ', 5);
      return row(c, `INSERT INTO nursery_enquiries (tenant_id, code, child_name, birthdate, parent_name, phone, program, wanted_start, source, note, status, follow_up_on) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
        [t.id, code, b.child_name, b.birthdate ?? null, b.parent_name, b.phone, b.program ?? null, b.wanted_start ?? null, b.source, b.note, b.status, b.follow_up_on ?? null]);
    });
  });
  app.put('/nursery/enquiries/:id', { preHandler: need('nursery.children') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = enquiryIn.parse(req.body);
    const r = await withTenant(t.id, (c) => row(c, `UPDATE nursery_enquiries SET child_name=$3, birthdate=$4, parent_name=$5, phone=$6, program=$7, wanted_start=$8, source=$9, note=$10, status=$11, follow_up_on=$12 WHERE tenant_id=$1 AND id=$2 RETURNING *`,
      [t.id, id, b.child_name, b.birthdate ?? null, b.parent_name, b.phone, b.program ?? null, b.wanted_start ?? null, b.source, b.note, b.status, b.follow_up_on ?? null]));
    if (!r) throw errors.notFound('Enquiry');
    return r;
  });
  /** An enquiry becomes a child (waitlist or enrolled) with the parent on the list as payer — one step, nothing retyped. */
  app.post('/nursery/enquiries/:id/convert', { preHandler: need('nursery.children') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ branch_id: uuid, room_id: uuid.nullish(), status: z.enum(['waitlist', 'enrolled']).default('enrolled'), relation: z.enum(RELATIONS).default('mother'), starts_on: day.nullish() }).parse(req.body);
    mustBranch(req, b.branch_id);
    return withTenant(t.id, async (c) => {
      const e = await row<any>(c, `SELECT *, to_char(birthdate, 'YYYY-MM-DD') AS bd FROM nursery_enquiries WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [t.id, id]);
      if (!e) throw errors.notFound('Enquiry');
      if (e.child_id) throw errors.state('Already converted', 'الاستفسار ده اتحوّل لطفل قبل كده');
      const ctx = nctx(req);
      const k = await createChild(c, ctx, { name: e.child_name, birthdate: e.bd, branch_id: b.branch_id, room_id: b.room_id ?? null, status: b.status, program: e.program || 'full', starts_on: b.starts_on ?? e.wanted_start ?? null });
      await addPerson(c, ctx, t.country, k.id, { customer_id: null, name: e.parent_name, phone: e.phone, id_hint: null, relation: b.relation, is_payer: true, can_pickup: true, receives_updates: true } as any);
      await c.query(`UPDATE nursery_enquiries SET status=$3, child_id=$4 WHERE tenant_id=$1 AND id=$2`, [t.id, id, b.status === 'enrolled' ? 'enrolled' : 'waitlist', k.id]);
      return k;
    });
  });

  /* ================================================================ prints */

  app.get('/nursery/print/cards', { preHandler: need('nursery.children') }, async (req) => {
    const t = tenant(req); const q = z.object({ child_ids: z.string().max(4000).optional(), room_id: uuid.optional() }).parse(req.query || {});
    const ids = (q.child_ids || '').split(',').filter((x) => /^[0-9a-f-]{36}$/.test(x));
    return withTenant(t.id, async (c) => ({ items: await rows<any>(c, `SELECT k.id, k.code, k.name, k.nickname, k.photo_media_id, k.allergies, to_char(k.birthdate, 'YYYY-MM-DD') AS birthdate, r.name AS room, r.color AS room_color,
        (SELECT jsonb_agg(jsonb_build_object('name', p.name, 'relation', l.relation, 'phone', p.phone) ORDER BY l.is_payer DESC) FROM nursery_child_people l JOIN nursery_people p ON p.id=l.person_id AND p.tenant_id=l.tenant_id WHERE l.tenant_id=k.tenant_id AND l.child_id=k.id AND l.can_pickup) AS pickup
        FROM nursery_children k LEFT JOIN nursery_rooms r ON r.id=k.room_id AND r.tenant_id=k.tenant_id
       WHERE k.tenant_id=$1 AND k.status='enrolled' AND (cardinality($2::uuid[]) = 0 OR k.id = ANY($2::uuid[])) AND ($3::uuid IS NULL OR k.room_id=$3) ORDER BY r.sort, k.name`, [t.id, ids, q.room_id ?? null]), relations: RELATION_AR }));
  });
}
