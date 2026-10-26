import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, optText, phone } from '../../platform/http';
import { branchAllowed, need, needAny, needModule, staff, tenant } from '../../platform/auth';
import { auditIn } from '../../platform/audit';
import { IMAGE_TYPES, MAX_IMAGE_BYTES, storeImage } from '../../platform/media';
import { num } from '../inventory/service';
import { m2 } from '../pos/service';
import { posCtx } from '../pos/routes';
import { shopperGuard } from '../orders/customer-auth';
import { sendPhoto } from '../nursery/media';
import { type VetCtx, SPECIES, VISIT_KINDS, VET_DEFAULTS, vetSettings, ensureSetup, ensureOwner, createPet, checkIn, getVisit, startVisit, saveVisit, giveVaccine, voidVaccination,
  dueVaccines, checkout, cancelVisit, createStay, stayIn, stayOut, catalogItem, priceItems, SERVICES_CATEGORY, tellOwner, localDay, moneyText } from './core';

/** The vet clinic's doors: the day's queue, owners and pets, the exam, vaccines, boarding — and the owner's app. */

const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const method = z.enum(['cash', 'card', 'wallet', 'transfer', 'credit']);
const payments = z.array(z.object({ method, amount: z.coerce.number().positive().max(1e9), reference: optText(60) })).max(3).default([]);
const petIn = z.object({
  name: z.string().trim().min(1).max(40), species: z.enum(SPECIES).default('cat'), breed: optText(40), sex: z.enum(['male', 'female', 'unknown']).default('unknown'),
  birth_date: day.nullish(), color: optText(40), neutered: z.boolean().default(false), microchip: optText(40), alerts: optText(200), notes: optText(600), weight_kg: z.coerce.number().min(0).max(2000).nullish(),
});
const vctx = (req: FastifyRequest): VetCtx => {
  const t = tenant(req); const s = staff(req);
  return { tenantId: t.id, actor: actorOf(req), userId: s?.id ?? null, userLabel: s?.name ?? 'النظام', timezone: t.timezone, country: (t as any).country || 'EG' };
};
const branchOf = (req: FastifyRequest) => { const s = staff(req); return s.allBranches ? null : s.branchIds[0] ?? null; };
async function branchFor(req: FastifyRequest, wanted?: string | null): Promise<string> {
  const t = tenant(req);
  const b = wanted ?? staff(req).branchIds[0] ?? (await withTenant(t.id, (c) => row<any>(c, `SELECT id FROM branches WHERE tenant_id=$1 ORDER BY is_main DESC LIMIT 1`, [t.id])))?.id;
  if (!b || !branchAllowed(req, b)) throw errors.denied('That branch is not yours', 'الفرع ده مش من فروعك');
  return b;
}
const esc = (s: string) => `%${s.replace(/[%_\\]/g, (m) => '\\' + m)}%`;
const PET_COLS = `p.id, p.code, p.name, p.species, p.breed, p.sex, to_char(p.birth_date,'YYYY-MM-DD') AS birth_date, p.color, p.neutered, p.microchip, p.alerts, p.notes, p.photo_media_id, p.weight_kg, p.last_visit_at, p.status, p.customer_id`;
const petOut = (p: any) => (p ? { ...p, weight_kg: p.weight_kg == null ? null : num(p.weight_kg) } : p);
const visitOut = (v: any) => (v ? { ...v, weight_kg: v.weight_kg == null ? null : num(v.weight_kg), temp_c: v.temp_c == null ? null : num(v.temp_c), total: num(v.total),
  day: v.day instanceof Date ? v.day.toISOString().slice(0, 10) : v.day, next_visit_on: v.next_visit_on instanceof Date ? v.next_visit_on.toISOString().slice(0, 10) : v.next_visit_on } : v);

export async function vetRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('vet_clinic'));
  app.addContentTypeParser(IMAGE_TYPES, { parseAs: 'buffer', bodyLimit: MAX_IMAGE_BYTES }, (_req, body, done) => done(null, body));

  /* ---------------- the clinic's setup */
  app.get('/vet/setup', { preHandler: need('vet.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const settings = await ensureSetup(c, t.id, t.settings);
      const onHand = `(SELECT coalesce(sum(sl.on_hand),0) FROM stock_levels sl WHERE sl.tenant_id=$1 AND sl.variant_id=%s)`;
      const vaccines = await rows<any>(c, `SELECT vt.id, vt.name, vt.kind, vt.species, vt.every_days, vt.variant_id, vt.sort, v.price, v.cost, ${onHand.replace('%s', 'vt.variant_id')} AS on_hand
          FROM vet_vaccine_types vt LEFT JOIN product_variants v ON v.id=vt.variant_id AND v.tenant_id=vt.tenant_id WHERE vt.tenant_id=$1 AND vt.status='active' ORDER BY vt.sort, vt.name`, [t.id]);
      const services = await rows<any>(c, `SELECT v.id AS variant_id, p.name, v.price FROM products p JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id AND v.is_default
          JOIN categories k ON k.id=p.category_id AND k.tenant_id=p.tenant_id WHERE p.tenant_id=$1 AND p.kind='service' AND k.name=$2 AND p.status='active' ORDER BY p.name`, [t.id, SERVICES_CATEGORY]);
      return { settings, defaults: VET_DEFAULTS, species: SPECIES, kinds: VISIT_KINDS,
        vaccines: vaccines.map((x) => ({ ...x, price: x.price == null ? null : num(x.price), cost: x.cost == null ? null : num(x.cost), on_hand: num(x.on_hand) })),
        services: services.map((x) => ({ ...x, price: num(x.price) })) };
    });
  });
  app.put('/vet/settings', { preHandler: need('vet.manage') }, async (req) => {
    const t = tenant(req);
    const b = z.object({ remind_days: z.coerce.number().int().min(0).max(30), reminders: z.boolean(), followups: z.boolean(), boarding_rate: z.coerce.number().min(0).max(1e6) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const s = { ...vetSettings(t.settings), ...b, seeded: true };
      await c.query(`UPDATE tenants SET settings = jsonb_set(coalesce(settings,'{}'::jsonb), '{vet}', $2::jsonb, true) WHERE id=$1`, [t.id, JSON.stringify(s)]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'vet.settings', after: b });
      return { settings: s };
    });
  });
  const vaccineIn = z.object({ name: z.string().trim().min(2).max(60), kind: z.enum(['vaccine', 'deworm', 'parasite']).default('vaccine'), species: z.array(z.enum(SPECIES)).max(8).default([]),
    every_days: z.coerce.number().int().min(1).max(3650), price: z.coerce.number().min(0).max(1e6).nullish(), cost: z.coerce.number().min(0).max(1e6).nullish(), status: z.enum(['active', 'archived']).default('active') });
  app.post('/vet/vaccines', { preHandler: need('vet.manage') }, async (req, reply) => {
    const t = tenant(req); const b = vaccineIn.parse(req.body); reply.code(201);
    return withTenant(t.id, async (c) => {
      const variant = await catalogItem(c, t.id, { name: b.kind === 'vaccine' ? `تطعيم ${b.name}` : b.name, kind: 'product', price: b.price ?? 0, cost: b.cost ?? 0, category: 'تطعيمات وأدوية' });
      return row(c, `INSERT INTO vet_vaccine_types (tenant_id, name, kind, species, every_days, variant_id, sort) VALUES ($1,$2,$3,$4,$5,$6,99) RETURNING *`, [t.id, b.name, b.kind, b.species, b.every_days, variant]);
    });
  });
  app.put('/vet/vaccines/:id', { preHandler: need('vet.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = vaccineIn.parse(req.body);
    return withTenant(t.id, async (c) => {
      const r = await row<any>(c, `UPDATE vet_vaccine_types SET name=$3, kind=$4, species=$5, every_days=$6, status=$7 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [t.id, id, b.name, b.kind, b.species, b.every_days, b.status]);
      if (!r) throw errors.notFound('Vaccine');
      if (r.variant_id && (b.price != null || b.cost != null)) await c.query(`UPDATE product_variants SET price=coalesce($3,price), cost=coalesce($4,cost) WHERE tenant_id=$1 AND id=$2`, [t.id, r.variant_id, b.price ?? null, b.cost ?? null]);
      return r;
    });
  });
  app.post('/vet/services', { preHandler: need('vet.manage') }, async (req, reply) => {
    const t = tenant(req); const b = z.object({ name: z.string().trim().min(2).max(60), price: z.coerce.number().min(0).max(1e6) }).parse(req.body); reply.code(201);
    return withTenant(t.id, async (c) => ({ variant_id: await catalogItem(c, t.id, { name: b.name, kind: 'service', price: b.price, category: SERVICES_CATEGORY }) }));
  });
  app.put('/vet/services/:id', { preHandler: need('vet.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ price: z.coerce.number().min(0).max(1e6), archive: z.boolean().default(false) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const v = await row<any>(c, `UPDATE product_variants SET price=$3 WHERE tenant_id=$1 AND id=$2 RETURNING product_id`, [t.id, id, b.price]);
      if (!v) throw errors.notFound('Service');
      if (b.archive) await c.query(`UPDATE products SET status='archived' WHERE tenant_id=$1 AND id=$2`, [t.id, v.product_id]);
      return { ok: true };
    });
  });

  /** What can go on a visit's bill: the clinic's services first, then anything in the catalogue by name or barcode. */
  app.get('/vet/catalog', { preHandler: need('vet.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ q: z.string().trim().max(60).default('') }).parse(req.query || {});
    return withTenant(t.id, async (c) => ({ items: (await rows<any>(c, `SELECT v.id AS variant_id, p.name, v.price, p.kind, p.track_inventory,
          (SELECT coalesce(sum(sl.on_hand),0) FROM stock_levels sl WHERE sl.tenant_id=$1 AND sl.variant_id=v.id) AS on_hand, k.name AS category
        FROM products p JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id LEFT JOIN categories k ON k.id=p.category_id AND k.tenant_id=p.tenant_id
       WHERE p.tenant_id=$1 AND p.status='active' AND p.sku IS DISTINCT FROM '__perfume_mix' AND ($2 = '' OR p.name ILIKE $3 OR EXISTS (SELECT 1 FROM barcodes b WHERE b.tenant_id=v.tenant_id AND b.variant_id=v.id AND b.code=$2))
       ORDER BY (k.name = $4) DESC, (k.name = 'تطعيمات وأدوية') DESC, CASE WHEN k.name = $4 THEN p.created_at END, p.name LIMIT 40`, [t.id, q.q, esc(q.q), SERVICES_CATEGORY]))
      .map((x) => ({ ...x, price: num(x.price), on_hand: num(x.on_hand) })) }));
  });

  /* ---------------- the clinic's day */
  app.get('/vet/today', { preHandler: need('vet.view') }, async (req) => {
    const t = tenant(req); const br = branchOf(req); const today = localDay(t.timezone);
    return withTenant(t.id, async (c) => {
      const settings = await ensureSetup(c, t.id, t.settings);
      const queue = (await rows<any>(c, `SELECT v.id, v.code, v.kind, v.status, v.queue_no, v.arrived_at, v.started_at, v.finished_at, v.complaint, v.vet_label, v.total, v.sale_id, v.appointment_id,
            p.id AS pet_id, p.name AS pet_name, p.species, p.breed, p.photo_media_id, p.alerts, cu.name AS owner_name, cu.phone AS owner_phone
          FROM vet_visits v JOIN vet_pets p ON p.id=v.pet_id AND p.tenant_id=v.tenant_id LEFT JOIN customers cu ON cu.id=v.customer_id AND cu.tenant_id=v.tenant_id
         WHERE v.tenant_id=$1 AND ($3::uuid IS NULL OR v.branch_id=$3) AND (v.day=$2::date OR v.status IN ('waiting','in_room')) AND v.status<>'cancelled'
         ORDER BY CASE v.status WHEN 'in_room' THEN 0 WHEN 'waiting' THEN 1 ELSE 2 END, CASE WHEN v.status='done' THEN extract(epoch FROM v.finished_at) * -1 ELSE v.queue_no END`, [t.id, today, br]))
        .map((v) => ({ ...v, total: num(v.total) }));
      const done = queue.filter((v) => v.status === 'done');
      const due = await dueVaccines(c, t.id, today, 7);
      const stays = await rows<any>(c, `SELECT s.id, s.code, s.status, to_char(s.from_on,'YYYY-MM-DD') AS from_on, to_char(s.to_on,'YYYY-MM-DD') AS to_on, s.cage, p.id AS pet_id, p.name AS pet_name, p.species, p.photo_media_id, cu.name AS owner_name
          FROM vet_stays s JOIN vet_pets p ON p.id=s.pet_id AND p.tenant_id=s.tenant_id LEFT JOIN customers cu ON cu.id=s.customer_id AND cu.tenant_id=s.tenant_id
         WHERE s.tenant_id=$1 AND ($3::uuid IS NULL OR s.branch_id=$3) AND (s.status='in' OR (s.status='booked' AND s.from_on <= $2::date)) ORDER BY s.status DESC, s.to_on`, [t.id, today, br]);
      const appts = await rows<any>(c, `SELECT a.id, a.code, a.starts_at, a.customer_id, a.customer_label, a.phone, a.status, a.note
          FROM appointments a WHERE a.tenant_id=$1 AND ($3::uuid IS NULL OR a.branch_id=$3) AND (a.starts_at AT TIME ZONE $4)::date = $2::date AND a.status IN ('booked','confirmed')
           AND NOT EXISTS (SELECT 1 FROM vet_visits v WHERE v.tenant_id=a.tenant_id AND v.appointment_id=a.id) ORDER BY a.starts_at LIMIT 20`, [t.id, today, br, t.timezone]).catch(() => []);
      return { today, settings,
        counts: { waiting: queue.filter((v) => v.status === 'waiting').length, in_room: queue.filter((v) => v.status === 'in_room').length, done: done.length,
          revenue: m2(done.reduce((s, v) => s + v.total, 0)), vaccines: num((await row<any>(c, `SELECT count(*)::int AS n FROM vet_vaccinations WHERE tenant_id=$1 AND given_on=$2::date AND status='given' AND NOT elsewhere`, [t.id, today]))?.n) },
        queue, due: due.slice(0, 30), stays, appointments: appts };
    });
  });

  /* ---------------- owners and pets */
  app.get('/vet/owners', { preHandler: need('vet.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ q: z.string().trim().min(2).max(60) }).parse(req.query || {});
    const digits = q.q.replace(/\D/g, '');
    return withTenant(t.id, async (c) => {
      const owners = await rows<any>(c, `SELECT DISTINCT cu.id, cu.name, cu.phone FROM customers cu LEFT JOIN vet_pets p ON p.customer_id=cu.id AND p.tenant_id=cu.tenant_id
          WHERE cu.tenant_id=$1 AND (cu.name ILIKE $2 OR ($3 <> '' AND length($3) >= 4 AND regexp_replace(coalesce(cu.phone,''),'\\D','','g') LIKE '%' || $3 || '%') OR p.name ILIKE $2 OR p.code = upper($4))
          ORDER BY cu.name LIMIT 8`, [t.id, esc(q.q), digits, q.q]);
      const pets = owners.length ? await rows<any>(c, `SELECT ${PET_COLS} FROM vet_pets p WHERE p.tenant_id=$1 AND p.customer_id = ANY($2::uuid[]) AND p.status='active' ORDER BY p.name`, [t.id, owners.map((o) => o.id)]) : [];
      return { items: owners.map((o) => ({ ...o, pets: pets.filter((p) => p.customer_id === o.id).map(petOut) })) };
    });
  });
  app.post('/vet/owners', { preHandler: need('vet.reception') }, async (req, reply) => {
    const t = tenant(req); const b = z.object({ name: z.string().trim().min(2).max(80), phone: z.string().trim().min(6).max(30), pet: petIn.nullish() }).parse(req.body); reply.code(201);
    return withTenant(t.id, async (c) => {
      const ctx = vctx(req); const id = await ensureOwner(c, ctx, b.name, b.phone);
      const pet = b.pet ? await createPet(c, ctx, id, b.pet) : null;
      return { customer_id: id, pet: petOut(pet) };
    });
  });
  app.post('/vet/pets', { preHandler: need('vet.reception') }, async (req, reply) => {
    const t = tenant(req); const b = petIn.extend({ customer_id: uuid }).parse(req.body); reply.code(201);
    return withTenant(t.id, async (c) => petOut(await createPet(c, vctx(req), b.customer_id, b)));
  });
  app.get('/vet/pets', { preHandler: need('vet.view') }, async (req) => {
    const t = tenant(req);
    const q = z.object({ q: z.string().trim().max(60).default(''), species: z.enum(SPECIES).optional(), due: z.enum(['1']).optional(), status: z.enum(['active', 'deceased', 'archived']).default('active'), page: z.coerce.number().int().min(1).default(1) }).parse(req.query || {});
    const today = localDay(t.timezone); const digits = q.q.replace(/\D/g, '');
    return withTenant(t.id, async (c) => {
      const where = `p.tenant_id=$1 AND p.status=$5 AND ($2 = '' OR p.name ILIKE $3 OR cu.name ILIKE $3 OR p.code = upper($2) OR ($4 <> '' AND length($4) >= 4 AND regexp_replace(coalesce(cu.phone,''),'\\D','','g') LIKE '%' || $4 || '%'))
        AND ($6::text IS NULL OR p.species=$6)`;
      const list = await rows<any>(c, `SELECT ${PET_COLS}, cu.name AS owner_name, cu.phone AS owner_phone,
            (SELECT min(d.next_due_on) FROM (SELECT DISTINCT ON (coalesce(x.type_id::text, x.name)) x.next_due_on FROM vet_vaccinations x WHERE x.tenant_id=p.tenant_id AND x.pet_id=p.id AND x.status='given'
               ORDER BY coalesce(x.type_id::text, x.name), x.given_on DESC, x.created_at DESC) d) AS next_due
          FROM vet_pets p JOIN customers cu ON cu.id=p.customer_id AND cu.tenant_id=p.tenant_id WHERE ${where} ORDER BY p.name LIMIT 500`, [t.id, q.q, esc(q.q), digits, q.status, q.species ?? null]);
      const shaped = list.map((p) => ({ ...petOut(p), next_due: p.next_due ? (p.next_due instanceof Date ? p.next_due.toISOString().slice(0, 10) : String(p.next_due).slice(0, 10)) : null }))
        .filter((p) => !q.due || (p.next_due && p.next_due <= today));
      const per = 25;
      return { items: shaped.slice((q.page - 1) * per, q.page * per), total: shaped.length, page: q.page, per, today };
    });
  });
  app.get('/vet/pets/:id', { preHandler: need('vet.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const today = localDay(t.timezone);
    return withTenant(t.id, async (c) => {
      const pet = await row<any>(c, `SELECT ${PET_COLS}, p.created_at FROM vet_pets p WHERE p.tenant_id=$1 AND p.id=$2`, [t.id, id]);
      if (!pet) throw errors.notFound('Pet');
      const owner = await row<any>(c, `SELECT id, code, name, phone FROM customers WHERE tenant_id=$1 AND id=$2`, [t.id, pet.customer_id]);
      const siblings = await rows<any>(c, `SELECT id, name, species, photo_media_id FROM vet_pets WHERE tenant_id=$1 AND customer_id=$2 AND id<>$3 AND status='active' ORDER BY name`, [t.id, pet.customer_id, id]);
      const visits = (await rows<any>(c, `SELECT id, code, kind, status, arrived_at, finished_at, complaint, diagnosis, weight_kg, temp_c, vet_label, total, rx, to_char(next_visit_on,'YYYY-MM-DD') AS next_visit_on, sale_id
          FROM vet_visits WHERE tenant_id=$1 AND pet_id=$2 AND status<>'cancelled' ORDER BY arrived_at DESC LIMIT 60`, [t.id, id])).map(visitOut);
      const vaccinations = await rows<any>(c, `SELECT id, type_id, name, kind, to_char(given_on,'YYYY-MM-DD') AS given_on, to_char(next_due_on,'YYYY-MM-DD') AS next_due_on, elsewhere, batch_no, given_by, visit_id, status, reminded_at
          FROM vet_vaccinations WHERE tenant_id=$1 AND pet_id=$2 ORDER BY given_on DESC, created_at DESC`, [t.id, id]);
      const due = await dueVaccines(c, t.id, today, 3650, id);
      const weights = visits.filter((v) => v.weight_kg != null && v.status === 'done').map((v) => ({ at: v.finished_at || v.arrived_at, kg: v.weight_kg })).reverse();
      const stays = await rows<any>(c, `SELECT id, code, status, to_char(from_on,'YYYY-MM-DD') AS from_on, to_char(to_on,'YYYY-MM-DD') AS to_on, nights, total, rate, cage FROM vet_stays WHERE tenant_id=$1 AND pet_id=$2 ORDER BY from_on DESC LIMIT 30`, [t.id, id]);
      const open = visits.find((v) => v.status === 'waiting' || v.status === 'in_room') || null;
      return { pet: petOut(pet), owner, siblings, visits, vaccinations, due, weights, stays: stays.map((s) => ({ ...s, total: s.total == null ? null : num(s.total), rate: num(s.rate) })), open, today };
    });
  });
  app.put('/vet/pets/:id', { preHandler: need('vet.reception') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = petIn.extend({ status: z.enum(['active', 'deceased', 'archived']).default('active') }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const r = await row<any>(c, `UPDATE vet_pets SET name=$3, species=$4, breed=$5, sex=$6, birth_date=$7, color=$8, neutered=$9, microchip=$10, alerts=$11, notes=$12, status=$13, weight_kg=coalesce($14, weight_kg)
          WHERE tenant_id=$1 AND id=$2 RETURNING *`, [t.id, id, b.name, b.species, b.breed, b.sex, b.birth_date ?? null, b.color, b.neutered, b.microchip, b.alerts, b.notes, b.status, b.weight_kg ?? null]);
      if (!r) throw errors.notFound('Pet');
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'vet.pet_updated', target: { type: 'vet_pet', id, label: r.name } });
      return petOut(r);
    });
  });
  app.post('/vet/pets/:id/photo', { preHandler: need('vet.reception'), bodyLimit: MAX_IMAGE_BYTES }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    if (!Buffer.isBuffer(req.body)) throw errors.badMedia();
    const mime = String(req.headers['content-type'] || '').split(';')[0].trim();
    const img = await storeImage(req.body as Buffer, mime, 'pet');
    return withTenant(t.id, async (c) => {
      const m = await row<any>(c, `INSERT INTO media_assets(tenant_id, kind, sha256, mime, bytes, width, height, storage_key, variants, is_public, created_by) VALUES ($1,'pet',$2,$3,$4,$5,$6,$7,$8,false,$9) RETURNING id`,
        [t.id, img.sha256, img.mime, img.bytes, img.width, img.height, img.storageKey, JSON.stringify(img.variants), staff(req).id]);
      const r = await row(c, `UPDATE vet_pets SET photo_media_id=$3 WHERE tenant_id=$1 AND id=$2 RETURNING id`, [t.id, id, m!.id]);
      if (!r) throw errors.notFound('Pet');
      return { photo_media_id: m!.id };
    });
  });
  app.get('/vet/media/:id/:file', { preHandler: need('vet.view') }, async (req, reply) => {
    const t = tenant(req); const p = z.object({ id: uuid, file: z.enum(['sm.webp', 'md.webp']) }).parse(req.params);
    const m = await withTenant(t.id, (c) => row<any>(c, `SELECT storage_key FROM media_assets WHERE tenant_id=$1 AND id=$2 AND kind='pet' AND status='active'`, [t.id, p.id]));
    if (!m) throw errors.notFound('Photo');
    return sendPhoto(reply, m.storage_key, p.file.replace('.webp', ''));
  });

  /* ---------------- visits */
  app.post('/vet/visits', { preHandler: need('vet.reception') }, async (req, reply) => {
    const t = tenant(req); const b = z.object({ pet_id: uuid, kind: z.enum(VISIT_KINDS).default('consult'), complaint: optText(400), appointment_id: uuid.nullish(), branch_id: uuid.nullish() }).parse(req.body);
    const branch = await branchFor(req, b.branch_id);
    const out = await withTenant(t.id, (c) => checkIn(c, vctx(req), branch, b));
    reply.code(out.again ? 200 : 201);
    return { ...visitOut(out.visit), again: out.again };
  });
  app.get('/vet/visits/:id', { preHandler: need('vet.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const today = localDay(t.timezone);
    return withTenant(t.id, async (c) => {
      const v = await getVisit(c, t.id, id);
      if (!branchAllowed(req, v.branch_id)) throw errors.denied('That branch is not yours', 'الزيارة دي في فرع مش من فروعك');
      const pet = await row<any>(c, `SELECT ${PET_COLS} FROM vet_pets p WHERE p.tenant_id=$1 AND p.id=$2`, [t.id, v.pet_id]);
      const owner = await row<any>(c, `SELECT id, name, phone FROM customers WHERE tenant_id=$1 AND id=$2`, [t.id, v.customer_id]);
      const history = (await rows<any>(c, `SELECT id, code, kind, arrived_at, diagnosis, complaint, weight_kg, rx, vet_label FROM vet_visits WHERE tenant_id=$1 AND pet_id=$2 AND id<>$3 AND status='done' ORDER BY arrived_at DESC LIMIT 6`, [t.id, v.pet_id, id])).map(visitOut);
      const weights = (await rows<any>(c, `SELECT coalesce(finished_at, arrived_at) AS at, weight_kg FROM vet_visits WHERE tenant_id=$1 AND pet_id=$2 AND weight_kg IS NOT NULL AND status='done' ORDER BY arrived_at DESC LIMIT 12`, [t.id, v.pet_id]))
        .map((w) => ({ at: w.at, kg: num(w.weight_kg) })).reverse();
      const vaccinations = await rows<any>(c, `SELECT id, type_id, name, kind, to_char(given_on,'YYYY-MM-DD') AS given_on, to_char(next_due_on,'YYYY-MM-DD') AS next_due_on, elsewhere, visit_id, status FROM vet_vaccinations
          WHERE tenant_id=$1 AND pet_id=$2 AND status='given' ORDER BY given_on DESC`, [t.id, v.pet_id]);
      const types = await rows<any>(c, `SELECT vt.id, vt.name, vt.kind, vt.every_days, vt.species, v.price FROM vet_vaccine_types vt LEFT JOIN product_variants v ON v.id=vt.variant_id AND v.tenant_id=vt.tenant_id
          WHERE vt.tenant_id=$1 AND vt.status='active' AND (cardinality(vt.species)=0 OR $2 = ANY(vt.species)) ORDER BY vt.sort, vt.name`, [t.id, pet.species]);
      const due = await dueVaccines(c, t.id, today, 30, v.pet_id);
      return { visit: visitOut(v), pet: petOut(pet), owner, history, weights, vaccinations, types: types.map((x) => ({ ...x, price: x.price == null ? null : num(x.price) })), due, today };
    });
  });
  app.post('/vet/visits/:id/start', { preHandler: need('vet.treat') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => visitOut(await startVisit(c, vctx(req), id)));
  });
  const rxLine = z.object({ name: z.string().trim().min(1).max(80), dose: optText(60), times: optText(60), days: z.coerce.number().int().min(0).max(365).nullish(), notes: optText(160) });
  app.put('/vet/visits/:id', { preHandler: need('vet.treat') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ complaint: optText(400), weight_kg: z.coerce.number().min(0).max(2000).nullish(), temp_c: z.coerce.number().min(25).max(45).nullish(), heart_rate: z.coerce.number().int().min(10).max(400).nullish(),
      findings: optText(2000), diagnosis: optText(400), notes: optText(1000), rx: z.array(rxLine).max(20).optional(),
      items: z.array(z.object({ variant_id: uuid, qty: z.coerce.number().positive().max(10000), unit_price: z.coerce.number().min(0).max(1e7).nullish(), vaccination_id: uuid.nullish() })).max(60).optional(),
      next_visit_on: day.nullish(), next_visit_note: optText(200), kind: z.enum(VISIT_KINDS).optional() }).parse(req.body);
    // a field not sent is a field not changed: the parser turns a missing text into null, so drop what was not there
    const sent = (req.body || {}) as Record<string, unknown>;
    for (const k of Object.keys(b)) if (!(k in sent)) delete (b as any)[k];
    return withTenant(t.id, async (c) => {
      const out = await saveVisit(c, vctx(req), id, { ...b, items: undefined });
      if (!b.items) return visitOut(out);
      // a vaccine's vial stays on the bill while the vaccine stays written: it leaves only when the vaccine is struck
      const keep = (out.items || []).filter((i: any) => i.vaccination_id);
      const items = [...keep, ...(await priceItems(c, t.id, b.items.filter((i) => !i.vaccination_id)))];
      const total = m2(items.reduce((s: number, i: any) => s + num(i.qty) * num(i.unit_price), 0));
      return visitOut(await row<any>(c, `UPDATE vet_visits SET items=$3, total=$4 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [t.id, id, JSON.stringify(items), total]));
    });
  });
  app.post('/vet/visits/:id/vaccines', { preHandler: need('vet.treat') }, async (req, reply) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ type_id: uuid, next_due_on: day.nullish(), batch_no: optText(40), notes: optText(200) }).parse(req.body); reply.code(201);
    return withTenant(t.id, async (c) => {
      const v = await getVisit(c, t.id, id);
      return giveVaccine(c, vctx(req), v.pet_id, { ...b, visit_id: id, next_due_on: b.next_due_on === undefined ? undefined : b.next_due_on });
    });
  });
  app.post('/vet/pets/:id/vaccines', { preHandler: need('vet.treat') }, async (req, reply) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ type_id: uuid, given_on: day, next_due_on: day.nullish(), batch_no: optText(40), elsewhere: z.boolean().default(true), notes: optText(200) }).parse(req.body); reply.code(201);
    return withTenant(t.id, (c) => giveVaccine(c, vctx(req), id, { ...b, next_due_on: b.next_due_on === undefined ? undefined : b.next_due_on }));
  });
  app.delete('/vet/vaccinations/:id', { preHandler: need('vet.treat') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    await withTenant(t.id, (c) => voidVaccination(c, vctx(req), id));
    return { ok: true };
  });
  app.post('/vet/visits/:id/checkout', { preHandler: [needAny('vet.reception', 'vet.treat'), need('pos.sell')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ register_id: uuid.nullish(), payments }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const pos = b.register_id ? await posCtx(app, c, req, b.register_id) : null;
      const out = await checkout(c, vctx(req), pos, id, b.payments);
      return { visit: visitOut(out.visit), sale: out.sale };
    });
  });
  app.post('/vet/visits/:id/cancel', { preHandler: need('vet.reception') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    await withTenant(t.id, (c) => cancelVisit(c, vctx(req), id));
    return { ok: true };
  });
  /** «جاهز تستلمه»: after grooming or a stay — one message per visit. */
  app.post('/vet/visits/:id/ready', { preHandler: need('vet.reception') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const v = await getVisit(c, t.id, id);
      const pet = await row<any>(c, `SELECT name FROM vet_pets WHERE tenant_id=$1 AND id=$2`, [t.id, v.pet_id]);
      const sent = await tellOwner(c, { tenantId: t.id }, 'vet_pet_ready', { customer_id: v.customer_id, pet: pet!.name, key: v.id });
      if (sent) await c.query(`UPDATE vet_visits SET ready_sent_at=now() WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      return { sent };
    });
  });
  /** Remind one owner now, from the due list. */
  app.post('/vet/vaccinations/:id/remind', { preHandler: need('vet.reception') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const x = await row<any>(c, `SELECT x.id, x.name, to_char(x.next_due_on,'YYYY-MM-DD') AS due, p.name AS pet, p.customer_id FROM vet_vaccinations x JOIN vet_pets p ON p.id=x.pet_id AND p.tenant_id=x.tenant_id WHERE x.tenant_id=$1 AND x.id=$2`, [t.id, id]);
      if (!x) throw errors.notFound('Vaccine');
      const sent = await tellOwner(c, { tenantId: t.id }, 'vet_vaccine_due', { customer_id: x.customer_id, pet: x.pet, key: `${x.id}:manual:${localDay(t.timezone)}`, vars: { vaccine: x.name, due: dueText(x.due, localDay(t.timezone)) } });
      if (sent) await c.query(`UPDATE vet_vaccinations SET reminded_at=now() WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      return { sent };
    });
  });

  /* ---------------- boarding */
  app.get('/vet/stays', { preHandler: need('vet.view') }, async (req) => {
    const t = tenant(req); const br = branchOf(req); const today = localDay(t.timezone);
    const q = z.object({ tab: z.enum(['now', 'coming', 'past']).default('now') }).parse(req.query || {});
    const where = q.tab === 'now' ? `s.status='in'` : q.tab === 'coming' ? `s.status='booked'` : `s.status IN ('out','cancelled')`;
    return withTenant(t.id, async (c) => ({ today, items: (await rows<any>(c, `SELECT s.id, s.code, s.status, to_char(s.from_on,'YYYY-MM-DD') AS from_on, to_char(s.to_on,'YYYY-MM-DD') AS to_on, s.rate, s.cage, s.food, s.meds, s.notes, s.nights, s.total, s.checked_in_at, s.checked_out_at,
          p.id AS pet_id, p.name AS pet_name, p.species, p.photo_media_id, p.alerts, cu.name AS owner_name, cu.phone AS owner_phone
        FROM vet_stays s JOIN vet_pets p ON p.id=s.pet_id AND p.tenant_id=s.tenant_id LEFT JOIN customers cu ON cu.id=s.customer_id AND cu.tenant_id=s.tenant_id
       WHERE s.tenant_id=$1 AND ($2::uuid IS NULL OR s.branch_id=$2) AND ${where} ORDER BY ${q.tab === 'past' ? 's.to_on DESC' : 's.from_on, s.to_on'} LIMIT 100`, [t.id, br]))
      .map((s) => ({ ...s, rate: num(s.rate), total: s.total == null ? null : num(s.total) })) }));
  });
  app.post('/vet/stays', { preHandler: need('vet.reception') }, async (req, reply) => {
    const t = tenant(req);
    const b = z.object({ pet_id: uuid, from_on: day, to_on: day, rate: z.coerce.number().min(0).max(1e6).nullish(), cage: optText(30), food: optText(200), meds: optText(200), notes: optText(400), check_in: z.boolean().default(false), branch_id: uuid.nullish() }).parse(req.body);
    const branch = await branchFor(req, b.branch_id); reply.code(201);
    return withTenant(t.id, async (c) => createStay(c, vctx(req), branch, b, vetSettings(t.settings)));
  });
  app.post('/vet/stays/:id/in', { preHandler: need('vet.reception') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, (c) => stayIn(c, vctx(req), id));
  });
  app.post('/vet/stays/:id/out', { preHandler: [need('vet.reception'), need('pos.sell')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ register_id: uuid, payments }).parse(req.body);
    return withTenant(t.id, async (c) => stayOut(c, vctx(req), await posCtx(app, c, req, b.register_id), id, b.payments));
  });
  app.post('/vet/stays/:id/cancel', { preHandler: need('vet.reception') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const r = await withTenant(t.id, (c) => row(c, `UPDATE vet_stays SET status='cancelled' WHERE tenant_id=$1 AND id=$2 AND status='booked' RETURNING id`, [t.id, id]));
    if (!r) throw errors.state('Not booked', 'الاستضافة دي مش محجوزة');
    return { ok: true };
  });
}

/** «بكرة»، «النهارده»، «كان من 3 أيام» — how a date reads in a message. */
export function dueText(due: string, today: string): string {
  const d = Math.round((Date.parse(`${due}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
  if (d === 0) return 'النهارده';
  if (d === 1) return 'بكرة';
  if (d > 1) return `بعد ${d} أيام (${due})`;
  return `كان من ${-d} يوم (${due})`;
}

/* ================================================================ the owner's side */

const shop = (req: FastifyRequest): any => (req as any).shop;
const shopper = (req: FastifyRequest): any => (req as any).shopper;

export async function vetShopRoutes(app: FastifyInstance) {
  const needVet = (req: FastifyRequest) => { if (!shop(req).modules.has('vet_clinic')) throw errors.notFound('Pets'); };
  /** The owner's pets, each with the next thing it needs. */
  app.get('/:slug/pets', { preHandler: shopperGuard(app) }, async (req) => {
    needVet(req); const t = shop(req); const s = shopper(req); const today = localDay(t.timezone);
    return withTenant(t.id, async (c) => {
      const pets = await rows<any>(c, `SELECT ${PET_COLS} FROM vet_pets p WHERE p.tenant_id=$1 AND p.customer_id=$2 AND p.status='active' ORDER BY p.name`, [t.id, s.id]);
      const due = await rows<any>(c, `SELECT * FROM (SELECT DISTINCT ON (x.pet_id, coalesce(x.type_id::text, x.name)) x.pet_id, x.name, to_char(x.next_due_on,'YYYY-MM-DD') AS next_due_on
            FROM vet_vaccinations x JOIN vet_pets p ON p.id=x.pet_id AND p.tenant_id=x.tenant_id WHERE x.tenant_id=$1 AND p.customer_id=$2 AND x.status='given'
           ORDER BY x.pet_id, coalesce(x.type_id::text, x.name), x.given_on DESC, x.created_at DESC) d WHERE d.next_due_on IS NOT NULL ORDER BY d.next_due_on`, [t.id, s.id]);
      return { today, items: pets.map((p) => ({ ...petOut(p), notes: undefined, next: due.find((d) => d.pet_id === p.id) || null })) };
    });
  });
  /** One pet: its vaccine card and its visits — what was found and what to give it. The clinic's own notes stay at the clinic. */
  app.get('/:slug/pets/:id', { preHandler: shopperGuard(app) }, async (req) => {
    needVet(req); const t = shop(req); const s = shopper(req); const { id } = idParam.parse(req.params); const today = localDay(t.timezone);
    return withTenant(t.id, async (c) => {
      const pet = await row<any>(c, `SELECT ${PET_COLS} FROM vet_pets p WHERE p.tenant_id=$1 AND p.id=$2 AND p.customer_id=$3`, [t.id, id, s.id]);
      if (!pet) throw errors.notFound('Pet');
      const vaccinations = await rows<any>(c, `SELECT id, type_id, name, kind, to_char(given_on,'YYYY-MM-DD') AS given_on, to_char(next_due_on,'YYYY-MM-DD') AS next_due_on, elsewhere FROM vet_vaccinations
          WHERE tenant_id=$1 AND pet_id=$2 AND status='given' ORDER BY given_on DESC`, [t.id, id]);
      const due = await dueVaccines(c, t.id, today, 3650, id);
      const visits = (await rows<any>(c, `SELECT id, code, kind, arrived_at, diagnosis, weight_kg, rx, vet_label, to_char(next_visit_on,'YYYY-MM-DD') AS next_visit_on, total FROM vet_visits
          WHERE tenant_id=$1 AND pet_id=$2 AND status='done' ORDER BY arrived_at DESC LIMIT 30`, [t.id, id])).map(visitOut);
      return { today, pet: { ...petOut(pet), notes: undefined }, vaccinations, due: due.map((d) => ({ name: d.name, next_due_on: d.next_due_on, days_left: d.days_left })), visits };
    });
  });
  app.get('/:slug/vet/media/:id/:file', { preHandler: shopperGuard(app) }, async (req, reply) => {
    needVet(req); const t = shop(req); const s = shopper(req); const p = z.object({ id: uuid, file: z.enum(['sm.webp', 'md.webp']) }).parse(req.params);
    const m = await withTenant(t.id, (c) => row<any>(c, `SELECT ma.storage_key FROM media_assets ma WHERE ma.tenant_id=$1 AND ma.id=$2 AND ma.kind='pet' AND ma.status='active'
        AND EXISTS (SELECT 1 FROM vet_pets p WHERE p.tenant_id=$1 AND p.photo_media_id=ma.id AND p.customer_id=$3)`, [t.id, p.id, s.id]));
    if (!m) throw errors.notFound('Photo');
    return sendPhoto(reply, m.storage_key, p.file.replace('.webp', ''));
  });
}
export { moneyText };
