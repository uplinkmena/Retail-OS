import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { asPlatform, row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { hit } from '../../platform/redis';
import { sha256 } from '../../platform/crypto';
import { optText } from '../../platform/http';
import { mediaUrl } from '../../platform/media';
import { publicUrlNow } from '../../platform/public-url';
import { num } from '../inventory/service';
import { shopperGuard } from '../orders/customer-auth';
import { NurseryCtx, nurserySettings, localDay, ageMonths, ageText, seqCode, passToken, RELATION_AR } from './core';
import { excuse } from './gate';
import { dayTimeline, compile } from './daybook';
import { addMedication, acknowledgeIncident } from './health';
import { periodText } from './fees';
import { familyPhoto, sendPhoto } from './media';

/**
 * The family's side of the nursery, inside the store's own app (/s/:slug), signed in with a code sent to their
 * WhatsApp. A parent sees only the children they are listed for; a photo is served only if it belongs to one of
 * them; bills only for the children they pay for. Nothing a parent does here can change what the nursery wrote.
 */

const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const shop = (req: FastifyRequest): any => (req as any).shop;
const shopper = (req: FastifyRequest): any => (req as any).shopper;
const needNursery = (req: FastifyRequest) => { if (!shop(req).modules.has('nursery')) throw errors.notFound('Nursery'); };
const parentCtx = (req: FastifyRequest): NurseryCtx => {
  const t = shop(req); const s = shopper(req);
  return { tenantId: t.id, actor: { type: 'customer', id: s?.id ?? null, label: s?.name || 'ولي أمر' }, userId: null, userLabel: s?.name || 'ولي أمر', timezone: t.timezone, settings: nurserySettings(t.settings) };
};

/** The children this signed-in phone is listed for, with what it may do for each. */
async function myLinks(c: any, tenantId: string, customerId: string): Promise<any[]> {
  return rows<any>(c, `SELECT l.child_id, l.relation, l.is_payer, l.can_pickup, p.id AS person_id FROM nursery_people p JOIN nursery_child_people l ON l.person_id=p.id AND l.tenant_id=p.tenant_id
     WHERE p.tenant_id=$1 AND p.customer_id=$2 AND p.status='active'`, [tenantId, customerId]);
}
async function mustBeMine(c: any, tenantId: string, customerId: string, childId: string): Promise<any> {
  const l = (await myLinks(c, tenantId, customerId)).find((x) => x.child_id === childId);
  if (!l) throw errors.notFound('Child');
  return l;
}

/** Public in the app: what a visitor needs to ask for a place. */
export async function nurseryShopPublicRoutes(app: FastifyInstance) {
  app.get('/:slug/nursery/info', async (req) => {
    needNursery(req); const t = shop(req); const s = nurserySettings(t.settings);
    return withTenant(t.id, async (c) => ({
      name: t.name, opens_at: s.opens_at, closes_at: s.closes_at, working_days: s.working_days,
      rooms: await rows<any>(c, `SELECT name, age_from_months, age_to_months FROM nursery_rooms WHERE tenant_id=$1 AND status='active' ORDER BY sort, age_from_months`, [t.id]),
      programs: [...new Set((await rows<any>(c, `SELECT program FROM nursery_fees WHERE tenant_id=$1 AND status='active' AND kind='tuition' AND program IS NOT NULL`, [t.id])).map((x) => x.program))],
    }));
  });
  app.post('/:slug/nursery/enquiry', async (req, reply) => {
    needNursery(req); const t = shop(req);
    if (!(await hit(`rl:nenq:${req.ip}`, 5, 3600))) throw errors.rateLimited();
    const b = z.object({ child_name: z.string().trim().min(2).max(80), birthdate: day.nullish(), parent_name: z.string().trim().min(2).max(80), phone: z.string().trim().min(8).max(30).regex(/^[+0-9 ()-]+$/),
      program: z.enum(['full', 'half', 'custom']).nullish(), wanted_start: day.nullish(), note: optText(600) }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, async (c) => {
      const code = await seqCode(c, t.id, 'nursery_enquiry', 'ENQ', 5);
      await c.query(`INSERT INTO nursery_enquiries (tenant_id, code, child_name, birthdate, parent_name, phone, program, wanted_start, source, note) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'web',$9)`,
        [t.id, code, b.child_name, b.birthdate ?? null, b.parent_name, b.phone, b.program ?? null, b.wanted_start ?? null, b.note]);
      const { notify } = await import('../messaging/service');
      await notify(c, t.id, { kind: 'nursery_enquiry', severity: 'info', title: `استفسار جديد: ${b.child_name}`, body: `${b.parent_name} — ${b.phone}`, link: '/enquiries', permission: 'nursery.children', dedupeKey: `nenq:${code}` });
      return { ok: true, code };
    });
  });
}

/** Signed in: the family's own children. */
export async function nurseryShopRoutes(app: FastifyInstance) {
  app.get('/:slug/nursery/me', async (req) => {
    needNursery(req); const t = shop(req); const s = shopper(req);
    return withTenant(t.id, async (c) => {
      const today = localDay(t.timezone);
      const links = await myLinks(c, t.id, s.id);
      const ids = links.map((l) => l.child_id);
      const kids = ids.length ? await rows<any>(c, `SELECT k.id, k.code, k.name, k.nickname, to_char(k.birthdate, 'YYYY-MM-DD') AS birthdate, k.photo_media_id, k.status, k.allergies, r.name AS room, r.color AS room_color,
          a.status AS att, a.in_at, a.out_at, a.picked_by_label, a.excuse,
          (SELECT count(*)::int FROM nursery_incidents i WHERE i.tenant_id=k.tenant_id AND i.child_id=k.id AND i.parent_ack_at IS NULL) AS incidents_open,
          (SELECT count(*)::int FROM nursery_entries e WHERE e.tenant_id=k.tenant_id AND e.child_id=k.id AND e.day=$3 AND e.for_parents AND e.deleted_at IS NULL) AS entries_today
        FROM nursery_children k LEFT JOIN nursery_rooms r ON r.id=k.room_id AND r.tenant_id=k.tenant_id LEFT JOIN nursery_attendance a ON a.child_id=k.id AND a.tenant_id=k.tenant_id AND a.day=$3
       WHERE k.tenant_id=$1 AND k.id = ANY($2::uuid[]) AND k.status IN ('enrolled','waitlist') ORDER BY k.birthdate DESC NULLS LAST`, [t.id, ids, today]) : [];
      const person = links[0] ? await row<any>(c, `SELECT id, name, pass_code FROM nursery_people WHERE tenant_id=$1 AND id=$2`, [t.id, links[0].person_id]) : null;
      // a read never rotates a pass: if the link cannot be recovered the family asks the office for a new one
      const pass = person ? await passToken(c, t.id, person.id, false, false) : null;
      const owes = await row<any>(c, `SELECT coalesce(sum(total - paid),0) AS n FROM nursery_bills WHERE tenant_id=$1 AND payer_customer_id=$2 AND status IN ('open','partial')`, [t.id, s.id]);
      return {
        today,
        children: kids.map((k) => {
          const l = links.find((x) => x.child_id === k.id);
          return { ...k, age: ageText(ageMonths(k.birthdate, today)), relation: RELATION_AR[l?.relation] || '', can_pickup: !!l?.can_pickup, is_payer: !!l?.is_payer,
            state: k.att === 'present' ? (k.out_at ? 'out' : 'in') : k.att === 'excused' ? 'excused' : k.att === 'absent' ? 'absent' : 'none' };
        }),
        pass: pass ? { code: pass.code, link: pass.token ? `${publicUrlNow()}/pass/${pass.token}` : null, name: person!.name } : null,
        owes: num(owes?.n),
      };
    });
  });

  app.get('/:slug/nursery/children/:id', async (req) => {
    needNursery(req); const t = shop(req); const s = shopper(req); const { id } = z.object({ id: uuid }).parse(req.params);
    return withTenant(t.id, async (c) => {
      const link = await mustBeMine(c, t.id, s.id, id);
      const today = localDay(t.timezone);
      const k = await row<any>(c, `SELECT k.id, k.code, k.name, k.nickname, to_char(k.birthdate, 'YYYY-MM-DD') AS birthdate, k.photo_media_id, k.allergies, k.diet, k.program, r.name AS room, r.id AS room_id
          FROM nursery_children k LEFT JOIN nursery_rooms r ON r.id=k.room_id AND r.tenant_id=k.tenant_id WHERE k.tenant_id=$1 AND k.id=$2`, [t.id, id]);
      const teachers = k.room_id ? await rows<any>(c, `SELECT u.name, s.role FROM nursery_room_staff s JOIN users u ON u.id=s.user_id AND u.tenant_id=s.tenant_id WHERE s.tenant_id=$1 AND s.room_id=$2 ORDER BY s.role, u.name`, [t.id, k.room_id]) : [];
      const people = await rows<any>(c, `SELECT p.name, l.relation, l.can_pickup, (p.photo_media_id IS NOT NULL) AS has_photo FROM nursery_child_people l JOIN nursery_people p ON p.id=l.person_id AND p.tenant_id=l.tenant_id WHERE l.tenant_id=$1 AND l.child_id=$2 ORDER BY l.is_payer DESC, p.name`, [t.id, id]);
      const meds = await rows<any>(c, `SELECT id, name, dose, times, to_char(starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ends_on, 'YYYY-MM-DD') AS ends_on, status, consent_label FROM nursery_medications WHERE tenant_id=$1 AND child_id=$2 AND ends_on >= $3::date - 14 ORDER BY ends_on DESC`, [t.id, id, today]);
      const doses = await rows<any>(c, `SELECT d.slot, d.given, d.note, d.at, m.name FROM nursery_med_doses d JOIN nursery_medications m ON m.id=d.medication_id AND m.tenant_id=d.tenant_id WHERE d.tenant_id=$1 AND d.child_id=$2 ORDER BY d.at DESC LIMIT 20`, [t.id, id]);
      const incidents = await rows<any>(c, `SELECT id, code, at, kind, severity, description, action_taken, parent_ack_at, parent_comment FROM nursery_incidents WHERE tenant_id=$1 AND child_id=$2 ORDER BY at DESC LIMIT 20`, [t.id, id]);
      const attendance = await rows<any>(c, `SELECT to_char(day, 'YYYY-MM-DD') AS day, status, in_at, out_at, picked_by_label, excuse FROM nursery_attendance WHERE tenant_id=$1 AND child_id=$2 AND day > $3::date - 31 ORDER BY day DESC`, [t.id, id, today]);
      const bills = link.is_payer ? (await rows<any>(c, `SELECT id, code, period, total, paid, status, to_char(due_on, 'YYYY-MM-DD') AS due_on, lines FROM nursery_bills WHERE tenant_id=$1 AND child_id=$2 AND payer_customer_id=$3 AND status<>'void' ORDER BY period DESC LIMIT 12`, [t.id, id, s.id]))
        .map((b) => ({ ...b, total: num(b.total), paid: num(b.paid), period_text: periodText(b.period) })) : [];
      return { child: { ...k, age: ageText(ageMonths(k.birthdate, today)) }, teachers, people: people.map((p) => ({ ...p, relation_text: RELATION_AR[p.relation] || '' })), meds, doses, incidents, attendance, bills, is_payer: link.is_payer };
    });
  });

  app.get('/:slug/nursery/children/:id/day', async (req) => {
    needNursery(req); const t = shop(req); const s = shopper(req);
    const { id } = z.object({ id: uuid }).parse(req.params); const q = z.object({ day: day.optional() }).parse(req.query || {});
    const d = q.day ?? localDay(t.timezone);
    return withTenant(t.id, async (c) => {
      await mustBeMine(c, t.id, s.id, id);
      const entries = await dayTimeline(c, t.id, id, d, true);
      const att = await row<any>(c, `SELECT status, in_at, out_at, dropped_by_label, picked_by_label, excuse FROM nursery_attendance WHERE tenant_id=$1 AND child_id=$2 AND day=$3`, [t.id, id, d]);
      return { day: d, attendance: att, entries: entries.map((e) => ({ id: e.id, kind: e.kind, payload: e.payload, text: e.text, media_ids: e.media_ids, at: e.at, by: e.by_label })), summary: compile(entries, t.timezone, att).text };
    });
  });

  app.post('/:slug/nursery/children/:id/absence', async (req) => {
    needNursery(req); const t = shop(req); const s = shopper(req);
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({ day: day.optional(), reason: z.string().trim().min(2).max(200) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      await mustBeMine(c, t.id, s.id, id);
      return excuse(c, parentCtx(req), { child_id: id, day: b.day ?? localDay(t.timezone), reason: b.reason, by: 'parent' });
    });
  });

  /** A parent asks the nursery to give medicine — their request is the consent, written with their name. */
  app.post('/:slug/nursery/children/:id/medications', async (req, reply) => {
    needNursery(req); const t = shop(req); const s = shopper(req);
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({ name: z.string().trim().min(2).max(80), dose: z.string().trim().min(1).max(60), times: z.array(hhmm).min(1).max(6), starts_on: day, ends_on: day, instructions: optText(300) }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, async (c) => {
      const l = await mustBeMine(c, t.id, s.id, id);
      if (b.starts_on < localDay(t.timezone)) throw errors.validation('Starts in the past', 'تاريخ البداية عدّى');
      // a request from the app covers a short course; anything longer is arranged with the nursery in person
      const days = (Date.parse(`${b.ends_on}T12:00:00Z`) - Date.parse(`${b.starts_on}T12:00:00Z`)) / 86400000;
      if (days < 0 || days > 14) throw errors.validation('Up to 14 days', 'الطلب من التطبيق لحد 14 يوم — لو أطول كلّم الحضانة');
      const m = await addMedication(c, parentCtx(req), { child_id: id, ...b, consent_person_id: l.person_id, source: 'parent_app' });
      const { notify } = await import('../messaging/service');
      await notify(c, t.id, { kind: 'nursery_medicine_request', severity: 'warn', title: `طلب دوا: ${b.name}`, body: `${s.name} — ${b.dose} الساعة ${b.times.join('، ')}`, link: `/children/${id}`, permission: 'nursery.health', dedupeKey: `nmreq:${m.id}` });
      return { ok: true, id: m.id };
    });
  });

  app.post('/:slug/nursery/incidents/:id/ack', async (req) => {
    needNursery(req); const t = shop(req); const s = shopper(req);
    const { id } = z.object({ id: uuid }).parse(req.params); const b = z.object({ comment: optText(500) }).parse(req.body || {});
    return withTenant(t.id, async (c) => {
      const i = await row<any>(c, `SELECT child_id FROM nursery_incidents WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!i) throw errors.notFound('Incident');
      await mustBeMine(c, t.id, s.id, i.child_id);
      return acknowledgeIncident(c, t.id, id, s.name, b.comment);
    });
  });

  app.get('/:slug/nursery/media/:id/:file', async (req, reply) => {
    needNursery(req); const t = shop(req); const s = shopper(req);
    const p = z.object({ id: uuid, file: z.enum(['sm.webp', 'md.webp']) }).parse(req.params);
    const key = await withTenant(t.id, (c) => familyPhoto(c, t.id, s.id, p.id));
    return sendPhoto(reply, key, p.file.replace('.webp', ''));
  });
}

/**
 * The pickup pass on a person's phone: their name, their photo, the code, and the children they may collect.
 * It is a link without a password — it proves nothing on its own; the gate still checks the face and the list.
 */
export async function nurseryPassRoutes(app: FastifyInstance) {
  const load = async (token: string) => asPlatform(async (c) => {
    const p = await row<any>(c, `SELECT p.id, p.tenant_id, p.name, p.pass_code, p.photo_media_id, p.status, t.name AS store, t.slug, t.branding, t.status AS tstatus
        FROM nursery_people p JOIN tenants t ON t.id=p.tenant_id WHERE p.pass_token_hash=$1`, [sha256(token)]);
    if (!p || p.tstatus !== 'active') return null;
    const kids = await rows<any>(c, `SELECT k.name, k.nickname FROM nursery_child_people l JOIN nursery_children k ON k.id=l.child_id AND k.tenant_id=l.tenant_id WHERE l.tenant_id=$1 AND l.person_id=$2 AND l.can_pickup AND k.status='enrolled' ORDER BY k.name`, [p.tenant_id, p.id]);
    return { ...p, children: kids };
  });
  app.get('/:token', async (req) => {
    if (!(await hit(`rl:pass:${req.ip}`, 120, 60))) throw errors.rateLimited();
    const { token } = z.object({ token: z.string().trim().min(16).max(64) }).parse(req.params);
    const p = await load(token);
    if (!p) throw errors.notFound('Pass');
    return { store: p.store, slug: p.slug, logo_url: mediaUrl(p.branding?.logo_media_id, 'md'), brand: p.branding?.brand ?? null, name: p.name, code: p.pass_code, active: p.status === 'active', has_photo: !!p.photo_media_id, children: p.children.map((k: any) => k.nickname || k.name) };
  });
  app.get('/:token/photo', async (req, reply) => {
    if (!(await hit(`rl:pass:${req.ip}`, 120, 60))) throw errors.rateLimited();
    const { token } = z.object({ token: z.string().trim().min(16).max(64) }).parse(req.params);
    const p = await load(token);
    if (!p?.photo_media_id) return reply.code(404).send({ error: 'not_found' });
    const m = await asPlatform((c) => row<any>(c, `SELECT storage_key FROM media_assets WHERE tenant_id=$1 AND id=$2 AND status='active'`, [p.tenant_id, p.photo_media_id]));
    if (!m) return reply.code(404).send({ error: 'not_found' });
    return sendPhoto(reply, m.storage_key, 'sm');
  });
}
