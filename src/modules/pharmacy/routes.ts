import { FastifyInstance, FastifyRequest } from 'fastify';
import fs from 'node:fs';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, optText } from '../../platform/http';
import { need, needModule, staff, tenant } from '../../platform/auth';
import { IMAGE_TYPES, MAX_IMAGE_BYTES, storeImage, variantPath } from '../../platform/media';
import { auditIn } from '../../platform/audit';
import { invSettings, num } from '../inventory/service';
import { posCtx } from '../pos/routes';
import { type PhCtx, addShortage, alternatives, controlledPending, dispense, importDrugs, lookup, moveShortage, openShortages, rxOut, saveDrug, saveRx, today, writeControlled } from './core';

/** The pharmacy's doors: the day, the drug lookup and its alternatives, drug data and import, prescriptions, shortages, the register. */

const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const pctx = (req: FastifyRequest): PhCtx => {
  const t = tenant(req); const s = staff(req);
  return { tenantId: t.id, actor: actorOf(req), userId: s?.id ?? null, userLabel: s?.name ?? 'النظام', timezone: t.timezone, settings: t.settings, modules: t.modules };
};
const yes = z.union([z.boolean(), z.string()]).transform((v) => (typeof v === 'boolean' ? v : /^(1|yes|true|y|نعم|ايوه|أيوه|اه|آه|✓|x)$/i.test(v.trim()))).nullish();
const payments = z.array(z.object({ method: z.enum(['cash', 'card', 'wallet', 'transfer', 'credit']), amount: z.coerce.number().positive().max(1e9), reference: optText(60) })).min(1).max(3);

export async function pharmacyRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('pharmacy'));
  app.addContentTypeParser(IMAGE_TYPES, { parseAs: 'buffer', bodyLimit: MAX_IMAGE_BYTES }, (_req, body, done) => done(null, body));

  app.get('/pharmacy/today', { preHandler: need('pharmacy.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, (c) => today(c, pctx(req), Math.max(30, invSettings(t.settings).near_expiry_days)));
  });

  /* ---------------------------------------------------------------- lookup and alternatives */
  app.get('/pharmacy/lookup', { preHandler: need('pharmacy.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ q: z.string().trim().min(1).max(60) }).parse(req.query || {});
    return withTenant(t.id, async (c) => ({ items: await lookup(c, t.id, q.q) }));
  });
  app.get('/pharmacy/alternatives/:id', { preHandler: need('pos.sell') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, (c) => alternatives(c, t.id, id));
  });

  /* ---------------------------------------------------------------- drug data */
  app.get('/pharmacy/drugs', { preHandler: need('pharmacy.view') }, async (req) => {
    const t = tenant(req);
    const q = z.object({ q: z.string().trim().max(60).optional(), missing: z.coerce.boolean().default(false), flag: z.enum(['rx', 'controlled']).optional(), limit: z.coerce.number().int().min(1).max(300).default(150) }).parse(req.query || {});
    return withTenant(t.id, async (c) => {
      const params: any[] = [t.id]; const where = [`p.tenant_id=$1`, `p.kind='product'`, `p.status='active'`, `coalesce(left(p.sku, 2), '') <> '__'`];
      if (q.q) { params.push(`%${q.q.replace(/[%_\\]/g, (m) => '\\' + m)}%`); where.push(`(p.name ILIKE $${params.length} OR d.ingredient ILIKE $${params.length} OR d.company ILIKE $${params.length} OR p.sku ILIKE $${params.length})`); }
      if (q.missing) where.push(`d.ingredient_key IS NULL`);
      if (q.flag) where.push(`d.${q.flag}`);
      params.push(q.limit);
      const items = await rows<any>(c, `SELECT p.id AS product_id, p.name, v.price, d.ingredient, d.strength, d.form, d.company, coalesce(d.rx,false) AS rx, coalesce(d.controlled,false) AS controlled, d.shelf,
            coalesce((SELECT sum(l.on_hand - l.reserved) FROM stock_levels l WHERE l.tenant_id=p.tenant_id AND l.variant_id=v.id), 0) AS available
          FROM products p JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id AND v.is_default
          LEFT JOIN ph_drugs d ON d.product_id=p.id AND d.tenant_id=p.tenant_id
         WHERE ${where.join(' AND ')} ORDER BY (d.ingredient_key IS NULL) ${q.missing ? 'DESC' : 'ASC'}, p.name LIMIT $${params.length}`, params);
      const counts = await row<any>(c, `SELECT count(*)::int AS all, count(d.ingredient_key)::int AS with_data, count(*) FILTER (WHERE d.rx)::int AS rx, count(*) FILTER (WHERE d.controlled)::int AS controlled
          FROM products p LEFT JOIN ph_drugs d ON d.product_id=p.id AND d.tenant_id=p.tenant_id WHERE p.tenant_id=$1 AND p.kind='product' AND p.status='active' AND coalesce(left(p.sku, 2), '') <> '__'`, [t.id]);
      return { items: items.map((i) => ({ ...i, price: num(i.price), available: num(i.available) })), counts };
    });
  });
  const drugIn = z.object({ ingredient: optText(160), strength: optText(60), form: optText(40), company: optText(80), rx: z.boolean().default(false), controlled: z.boolean().default(false), shelf: optText(40) });
  app.put('/pharmacy/drugs/:id', { preHandler: need('pharmacy.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = drugIn.parse(req.body);
    return withTenant(t.id, (c) => saveDrug(c, pctx(req), id, b));
  });
  app.post('/pharmacy/drugs/import', { preHandler: [need('pharmacy.manage'), need('product.manage')], bodyLimit: 4 * 1024 * 1024 }, async (req) => {
    const t = tenant(req);
    const b = z.object({
      create: z.boolean().default(false),
      rows: z.array(z.object({ name: z.string().trim().max(160), barcode: optText(48), ingredient: optText(160), strength: optText(60), form: optText(40), company: optText(80), rx: yes, controlled: yes,
        price: z.union([z.number(), z.string()]).transform((v) => { const n = Number(String(v).replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[^0-9.]/g, '')); return Number.isFinite(n) && n > 0 ? n : null; }).nullish(), shelf: optText(40) })).min(1).max(5000),
    }).parse(req.body);
    return withTenant(t.id, (c) => importDrugs(c, pctx(req), b.rows as any, b.create));
  });

  /* ---------------------------------------------------------------- prescriptions */
  app.get('/pharmacy/prescriptions', { preHandler: need('pharmacy.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ q: z.string().trim().max(60).optional(), kind: z.enum(['all', 'chronic', 'open', 'stopped']).default('all') }).parse(req.query || {});
    return withTenant(t.id, async (c) => {
      const params: any[] = [t.id]; const where = ['r.tenant_id=$1'];
      if (q.kind === 'chronic') where.push(`r.chronic AND r.status<>'stopped'`); else if (q.kind === 'open') where.push(`r.status='open'`); else if (q.kind === 'stopped') where.push(`r.status='stopped'`);
      if (q.q) { params.push(`%${q.q.replace(/[%_\\]/g, (m) => '\\' + m)}%`); where.push(`(r.patient_name ILIKE $2 OR r.phone ILIKE $2 OR r.code ILIKE $2 OR r.doctor ILIKE $2 OR cu.name ILIKE $2)`); }
      return { items: (await rows<any>(c, `SELECT r.*, cu.name AS customer_name FROM ph_prescriptions r LEFT JOIN customers cu ON cu.id=r.customer_id AND cu.tenant_id=r.tenant_id WHERE ${where.join(' AND ')} ORDER BY r.created_at DESC LIMIT 200`, params)).map(rxOut) };
    });
  });
  app.get('/pharmacy/prescriptions/:id', { preHandler: need('pharmacy.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const r = await row<any>(c, `SELECT r.*, cu.name AS customer_name, cu.phone AS customer_phone FROM ph_prescriptions r LEFT JOIN customers cu ON cu.id=r.customer_id AND cu.tenant_id=r.tenant_id WHERE r.tenant_id=$1 AND r.id=$2`, [t.id, id]);
      if (!r) throw errors.notFound('Prescription');
      const ids = (r.items || []).map((i: any) => i.variant_id);
      const now = ids.length ? await rows<any>(c, `SELECT v.id AS variant_id, v.price, coalesce((SELECT sum(l.on_hand - l.reserved) FROM stock_levels l WHERE l.tenant_id=v.tenant_id AND l.variant_id=v.id), 0) AS available,
            (SELECT json_agg(json_build_object('id', pu.id, 'name', un.name, 'factor', pu.factor, 'price', pu.price) ORDER BY pu.factor) FROM product_units pu JOIN units un ON un.id=pu.unit_id AND un.tenant_id=pu.tenant_id
              WHERE pu.tenant_id=v.tenant_id AND pu.product_id=v.product_id AND pu.for_sale AND pu.factor <> 1) AS packs, u.symbol AS unit_label
          FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id WHERE v.tenant_id=$1 AND v.id = ANY($2::uuid[])`, [t.id, ids]) : [];
      const by = new Map(now.map((n) => [n.variant_id, n]));
      const dispenses = await rows<any>(c, `SELECT d.*, s.code AS sale_code FROM ph_dispenses d LEFT JOIN sales s ON s.id=d.sale_id AND s.tenant_id=d.tenant_id WHERE d.tenant_id=$1 AND d.prescription_id=$2 ORDER BY d.created_at DESC LIMIT 36`, [t.id, id]);
      return { ...rxOut(r), items: (r.items || []).map((i: any) => { const n = by.get(i.variant_id); return { ...i, price: n ? num(n.price) : null, available: n ? num(n.available) : 0, unit_label: n?.unit_label ?? null,
        packs: (n?.packs || []).map((k: any) => ({ ...k, factor: num(k.factor), price: k.price === null ? null : num(k.price) })) }; }),
        dispenses: dispenses.map((d) => ({ ...d, total: num(d.total), dispensed_on: String(d.dispensed_on instanceof Date ? d.dispensed_on.toISOString() : d.dispensed_on).slice(0, 10) })) };
    });
  });
  const rxIn = z.object({
    customer_id: uuid.nullish(), patient_name: z.string().trim().min(2).max(80), phone: optText(30), doctor: optText(80), issued_on: day.nullish(),
    items: z.array(z.object({ variant_id: uuid, qty: z.coerce.number().positive().max(1000), dose: optText(120) })).min(1).max(30),
    media_id: uuid.nullish(), chronic: z.boolean().default(false), refill_days: z.coerce.number().int().min(5).max(180).nullish(), notes: optText(300),
  });
  app.post('/pharmacy/prescriptions', { preHandler: need('pharmacy.dispense') }, async (req, reply) => {
    const t = tenant(req); const b = rxIn.parse(req.body); reply.code(201);
    return withTenant(t.id, (c) => saveRx(c, pctx(req), b));
  });
  app.put('/pharmacy/prescriptions/:id', { preHandler: need('pharmacy.dispense') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = rxIn.extend({ status: z.enum(['open', 'stopped']).optional() }).parse(req.body);
    return withTenant(t.id, (c) => saveRx(c, pctx(req), { ...b, id }));
  });
  /** The photo of the paper: decoded and re-encoded (EXIF gone), and never public. */
  app.post('/pharmacy/prescriptions/photo', { preHandler: need('pharmacy.dispense'), bodyLimit: MAX_IMAGE_BYTES }, async (req, reply) => {
    const t = tenant(req); const s = staff(req);
    const mime = String(req.headers['content-type'] || '').split(';')[0].trim();
    if (!Buffer.isBuffer(req.body)) throw errors.badMedia();
    const img = await storeImage(req.body as Buffer, mime, 'rx');
    const m = await withTenant(t.id, async (c) => {
      const r = await row<any>(c, `INSERT INTO media_assets(tenant_id, kind, sha256, mime, bytes, width, height, storage_key, variants, is_public, created_by, original_name) VALUES ($1,'rx',$2,$3,$4,$5,$6,$7,$8,false,$9,$10) RETURNING id`,
        [t.id, img.sha256, img.mime, img.bytes, img.width, img.height, img.storageKey, JSON.stringify(img.variants), s.id, decodeURIComponent(String(req.headers['x-file-name'] || '')).slice(0, 200) || null]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'pharmacy.rx_photo', target: { type: 'media', id: r!.id }, after: { bytes: img.bytes } });
      return r;
    });
    reply.code(201);
    return { media_id: m!.id };
  });
  app.get('/pharmacy/photos/:id/:size', { preHandler: need('pharmacy.view') }, async (req, reply) => {
    const t = tenant(req); const p = z.object({ id: uuid, size: z.enum(['sm', 'md']) }).parse(req.params);
    const m = await withTenant(t.id, (c) => row<any>(c, `SELECT storage_key FROM media_assets WHERE tenant_id=$1 AND id=$2 AND kind='rx' AND status='active'`, [t.id, p.id]));
    const file = m ? variantPath(m.storage_key, p.size) : null;
    if (!file) return reply.code(404).send({ error: 'not_found' });
    reply.header('Content-Type', 'image/webp').header('Cache-Control', 'private, max-age=3600').header('X-Content-Type-Options', 'nosniff');
    return reply.send(fs.createReadStream(file));
  });
  app.post('/pharmacy/prescriptions/:id/dispense', { preHandler: [need('pharmacy.dispense'), need('pos.sell')] }, async (req, reply) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ register_id: uuid, customer_id: uuid.nullish(), lines: z.array(z.object({ variant_id: uuid, qty: z.coerce.number().positive().max(1000), pack_id: uuid.nullish() })).min(1).max(30), payments }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, async (c) => dispense(c, pctx(req), await posCtx(app, c, req, b.register_id), id, b));
  });
  app.post('/pharmacy/prescriptions/:id/reminded', { preHandler: need('pharmacy.dispense') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const r = await withTenant(t.id, (c) => c.query(`UPDATE ph_prescriptions SET last_reminded_on=(now() AT TIME ZONE $3)::date WHERE tenant_id=$1 AND id=$2`, [t.id, id, t.timezone]));
    if (!r.rowCount) throw errors.notFound('Prescription');
    return { ok: true };
  });

  /* ---------------------------------------------------------------- shortages */
  app.get('/pharmacy/shortages', { preHandler: need('pharmacy.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ status: z.enum(['open', 'closed']).default('open') }).parse(req.query || {});
    return withTenant(t.id, async (c) => ({ items: q.status === 'open' ? await openShortages(c, t.id)
      : (await rows<any>(c, `SELECT * FROM ph_shortages WHERE tenant_id=$1 AND (status='closed' OR (status='notified' AND notified_at <= now() - interval '3 days')) ORDER BY coalesce(closed_at, notified_at) DESC LIMIT 200`, [t.id])).map((s) => ({ ...s, qty: num(s.qty) })) }));
  });
  app.post('/pharmacy/shortages', { preHandler: need('pharmacy.dispense') }, async (req, reply) => {
    const t = tenant(req);
    const b = z.object({ name: z.string().trim().max(120).default(''), product_id: uuid.nullish(), qty: z.coerce.number().positive().max(1000).default(1), customer_id: uuid.nullish(), customer_name: optText(80), phone: optText(30), notes: optText(200) })
      .refine((v) => v.name.length >= 2 || !!v.product_id, { message: 'name' }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, (c) => addShortage(c, pctx(req), b));
  });
  app.post('/pharmacy/shortages/:id/:to', { preHandler: need('pharmacy.dispense') }, async (req) => {
    const t = tenant(req); const p = z.object({ id: uuid, to: z.enum(['waiting', 'ordered', 'notified', 'closed']) }).parse(req.params);
    return withTenant(t.id, (c) => moveShortage(c, pctx(req), p.id, p.to));
  });

  /* ---------------------------------------------------------------- the controlled register */
  app.get('/pharmacy/controlled', { preHandler: need('pharmacy.controlled') }, async (req) => {
    const t = tenant(req); const q = z.object({ from: day.optional(), to: day.optional() }).parse(req.query || {});
    return withTenant(t.id, async (c) => {
      const to = q.to || new Date().toLocaleDateString('en-CA', { timeZone: t.timezone });
      const from = q.from || to.slice(0, 8) + '01';
      const items = await rows<any>(c, `SELECT * FROM ph_controlled WHERE tenant_id=$1 AND (created_at AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date ORDER BY created_at DESC LIMIT 1000`, [t.id, from, to, t.timezone]);
      return { from, to, items: items.map((k) => ({ ...k, qty: num(k.qty) })), pending: await controlledPending(c, t.id, t.timezone) };
    });
  });
  app.post('/pharmacy/controlled', { preHandler: need('pharmacy.controlled') }, async (req, reply) => {
    const t = tenant(req);
    const b = z.object({ sale_id: uuid, product_id: uuid, patient_name: z.string().trim().min(2).max(80), national_id: optText(20), doctor: optText(80), rx_ref: optText(40), notes: optText(200) }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, (c) => writeControlled(c, pctx(req), b));
  });
}
