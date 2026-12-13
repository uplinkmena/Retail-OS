import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, like, optText, page } from '../../platform/http';
import { can, need, needAny, needModule, staff, tenant } from '../../platform/auth';
import fs from 'node:fs';
import { IMAGE_TYPES, MAX_IMAGE_BYTES, storeImage, variantPath } from '../../platform/media';
import { auditIn } from '../../platform/audit';
import { num } from '../inventory/service';
import { m2 } from '../pos/service';
import { EXPENSE_KINDS, REPORTS, type Report, approveCount, cancelCount, countView, report, returnFromBuyer, returnToSeller, scanCount, startCount, submitCount, toCsv } from './more';
import {
  type UgCtx, CATEGORIES, COST_KINDS, GRADES, METHODS, STATUSES, ACTIVE, MOVES,
  addCost, addDevicePhoto, boxCash, boxEntry, cancelPurchase, cancelSale, closeBox, createPurchase, createSale, deviceOut, editDevice, inspectDevice,
  moveDevice, setAsking, settleAccount, summary, transferWithShop,
} from './core';

/**
 * The used-goods business (docs/USED_GOODS.md): its devices, purchase and sale invoices, people's accounts and its cash box. Every
 * route is closed while the module is off — the data stays, untouched, for when it is switched back on.
 */

const uuid = z.string().uuid();
const money = z.coerce.number().min(0).max(1e8);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const ctxOf = (req: FastifyRequest): UgCtx => {
  const t = tenant(req); const s = staff(req);
  return { tenantId: t.id, actor: actorOf(req), userId: s?.id ?? null, userLabel: s?.name ?? 'النظام', timezone: t.timezone, country: t.country || 'EG' };
};
/** The price a device was bought at and what it cost since: the buyer of devices and whoever sees profit. */
const seesCost = (req: FastifyRequest) => can(req, 'used.profit') || can(req, 'used.buy');
const today = (tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

const person = z.object({ account_id: uuid.nullish(), name: optText(80), phone: z.string().trim().max(30).nullish(), national_id: optText(30), id_photos: z.array(uuid).max(2).optional() });
const deviceIn = z.object({
  category: z.enum(CATEGORIES).default('phone'), brand: z.string().trim().min(1).max(40), model: z.string().trim().min(1).max(60), details: optText(120),
  imei1: optText(20), imei2: optText(20), serial: optText(40), grade: z.enum(GRADES).default('good'), accessories: optText(200),
  evaluated: money.nullish(), cost: money, asking: money.nullish(), note: optText(300), photos: z.array(uuid).max(8).optional(),
});

export async function usedRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('used_goods'));
  app.addContentTypeParser(IMAGE_TYPES, { parseAs: 'buffer', bodyLimit: MAX_IMAGE_BYTES }, (_req, body, done) => done(null, body));

  /* ---------------------------------------------------------------- photos: optional, private */
  /** A device's photo or the seller's ID card: decoded and re-encoded (EXIF and location gone), and never public. */
  app.post('/used/photos', { preHandler: needAny('used.buy', 'used.inspect'), bodyLimit: MAX_IMAGE_BYTES }, async (req, reply) => {
    const t = tenant(req); const s = staff(req);
    const q = z.object({ kind: z.enum(['device', 'id']).default('device') }).parse(req.query || {});
    if (q.kind === 'id' && !can(req, 'used.buy')) throw errors.forbidden('The ID card is taken with a purchase', 'used.buy');
    const mime = String(req.headers['content-type'] || '').split(';')[0].trim();
    if (!Buffer.isBuffer(req.body)) throw errors.badMedia();
    const kind = q.kind === 'id' ? 'id_card' : 'used';
    const img = await storeImage(req.body as Buffer, mime, kind);
    const m = await withTenant(t.id, async (c) => {
      const r = await row<any>(c, `INSERT INTO media_assets(tenant_id, kind, sha256, mime, bytes, width, height, storage_key, variants, is_public, created_by, original_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,false,$10,$11) RETURNING id`,
        [t.id, kind, img.sha256, img.mime, img.bytes, img.width, img.height, img.storageKey, JSON.stringify(img.variants), s?.id ?? null, decodeURIComponent(String(req.headers['x-file-name'] || '')).slice(0, 200) || null]);
      if (kind === 'id_card') await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'used.id_photo', target: { type: 'media', id: r!.id }, after: { bytes: img.bytes } });
      return r;
    });
    reply.code(201);
    return { media_id: m!.id, sm: `/api/v1/used/photos/${m!.id}/sm` };
  });
  /** The photo itself: a device's to whoever sees used goods, an ID card only to who buys devices. */
  app.get('/used/photos/:id/:size', { preHandler: need('used.view') }, async (req, reply) => {
    const t = tenant(req); const p = z.object({ id: uuid, size: z.enum(['sm', 'md']) }).parse(req.params);
    const m = await withTenant(t.id, (c) => row<any>(c, `SELECT storage_key, kind FROM media_assets WHERE tenant_id=$1 AND id=$2 AND kind IN ('used','id_card') AND status='active'`, [t.id, p.id]));
    if (m?.kind === 'id_card' && !can(req, 'used.buy')) return reply.code(404).send({ error: 'not_found' });
    const file = m ? variantPath(m.storage_key, p.size) : null;
    if (!file) return reply.code(404).send({ error: 'not_found' });
    reply.header('Content-Type', 'image/webp').header('Cache-Control', 'private, max-age=3600').header('X-Content-Type-Options', 'nosniff');
    return reply.send(fs.createReadStream(file));
  });
  app.post('/used/devices/:id/photos', { preHandler: needAny('used.buy', 'used.inspect') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ media_id: uuid }).parse(req.body);
    return withTenant(t.id, async (c) => deviceOut(await addDevicePhoto(c, ctxOf(req), id, b.media_id), seesCost(req)));
  });

  /* ---------------------------------------------------------------- the dashboard */
  app.get('/used/summary', { preHandler: need('used.view') }, async (req) => {
    const t = tenant(req);
    const q = z.object({ from: day.optional(), to: day.optional(), branch_id: uuid.optional() }).parse(req.query || {});
    const from = q.from || today(t.timezone), to = q.to || from;
    return withTenant(t.id, async (c) => {
      const s = await summary(c, t.id, t.timezone, { from, to, branch_id: q.branch_id || null });
      // what a device cost and the profit on it are for those who may see them
      if (!can(req, 'used.profit')) return { ...s, stock: { ...s.stock, value: null }, sold: { ...s.sold, cost: null }, profit: null, device_costs: null, from, to };
      return { ...s, from, to };
    });
  });

  /* ---------------------------------------------------------------- devices */
  app.get('/used/devices', { preHandler: need('used.view') }, async (req) => {
    const t = tenant(req);
    const q = z.object({ status: z.string().max(40).optional(), q: z.string().trim().max(60).optional(), branch_id: uuid.optional(), category: z.enum(CATEGORIES).optional() }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    // a group of statuses by its everyday name, or one status
    const GROUPS: Record<string, string[]> = { in_shop: ACTIVE, available: ['ready', 'reserved'], work: ['purchased', 'inspection', 'maintenance'], gone: ['sold', 'returned', 'written_off'] };
    const statuses = q.status ? (GROUPS[q.status] || q.status.split(',').filter((x) => (STATUSES as readonly string[]).includes(x))) : null;
    const where = ['d.tenant_id=$1']; const params: any[] = [t.id];
    if (statuses?.length) { params.push(statuses); where.push(`d.status = ANY($${params.length}::text[])`); }
    if (q.branch_id) { params.push(q.branch_id); where.push(`d.branch_id=$${params.length}`); }
    if (q.category) { params.push(q.category); where.push(`d.category=$${params.length}`); }
    if (q.q) {
      params.push(q.q.toUpperCase()); const exact = params.length;
      params.push(like(q.q)); const l = params.length;
      where.push(`(upper(d.code)=$${exact} OR upper(d.imei1)=$${exact} OR upper(d.imei2)=$${exact} OR upper(d.serial)=$${exact} OR d.imei1 LIKE $${l} OR d.imei2 LIKE $${l} OR d.brand ILIKE $${l} OR d.model ILIKE $${l} OR d.details ILIKE $${l} OR d.code ILIKE $${l})`);
    }
    return withTenant(t.id, async (c) => {
      const total = (await row<any>(c, `SELECT count(*)::int AS n FROM ug_devices d WHERE ${where.join(' AND ')}`, params))!.n;
      params.push(limit, offset);
      const items = await rows<any>(c, `SELECT d.*, b.name AS branch_name FROM ug_devices d LEFT JOIN branches b ON b.id=d.branch_id AND b.tenant_id=d.tenant_id
          WHERE ${where.join(' AND ')} ORDER BY d.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
      return { items: items.map((d) => deviceOut(d, seesCost(req))), total };
    });
  });
  /** A scan: the code on the shop's label, an IMEI or a serial — the device in the shop first, then the latest one that left. */
  app.get('/used/devices/find', { preHandler: need('used.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ code: z.string().trim().min(2).max(60) }).parse(req.query || {});
    const code = q.code.replace(/\s+/g, '').toUpperCase();
    return withTenant(t.id, async (c) => {
      const d = await row<any>(c, `SELECT * FROM ug_devices WHERE tenant_id=$1 AND (upper(code)=$2 OR upper(imei1)=$2 OR upper(imei2)=$2 OR upper(serial)=$2)
          ORDER BY (status = ANY($3::text[])) DESC, created_at DESC LIMIT 1`, [t.id, code, ACTIVE]);
      if (!d) throw errors.notFound('Device');
      return deviceOut(d, seesCost(req));
    });
  });
  app.get('/used/devices/:id', { preHandler: need('used.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const d = await row<any>(c, `SELECT d.*, b.name AS branch_name FROM ug_devices d LEFT JOIN branches b ON b.id=d.branch_id AND b.tenant_id=d.tenant_id WHERE d.tenant_id=$1 AND d.id=$2`, [t.id, id]);
      if (!d) throw errors.notFound('Device');
      const cost = seesCost(req);
      const events = await rows<any>(c, `SELECT id, kind, from_status, to_status, amount, cost_kind, doc_code, note, by_label, created_at FROM ug_events WHERE tenant_id=$1 AND device_id=$2 ORDER BY created_at, id`, [t.id, id]);
      const purchase = await row<any>(c, `SELECT id, code, seller_name, seller_phone, created_at, status FROM ug_purchases WHERE tenant_id=$1 AND id=$2`, [t.id, d.purchase_id]);
      const sale = d.sale_id ? await row<any>(c, `SELECT s.id, s.code, s.customer_name, s.customer_phone, s.created_at, s.status, to_char(l.warranty_until, 'YYYY-MM-DD') AS warranty_until,
            (l.warranty_until IS NOT NULL AND l.warranty_until >= (now() AT TIME ZONE $3)::date) AS in_warranty
          FROM ug_sales s LEFT JOIN ug_sale_lines l ON l.sale_id=s.id AND l.tenant_id=s.tenant_id AND l.device_id=$4 WHERE s.tenant_id=$1 AND s.id=$2`, [t.id, d.sale_id, t.timezone, d.id]) : null;
      return {
        device: deviceOut(d, cost), purchase, sale, moves: MOVES[d.status] || [],
        events: events.map((e) => ({ ...e, amount: e.amount == null || (!cost && (e.kind === 'cost' || e.kind === 'bought')) ? null : num(e.amount) })),
      };
    });
  });
  app.post('/used/devices/:id/status', { preHandler: need('used.inspect') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ to: z.enum(STATUSES), note: optText(300) }).parse(req.body);
    return withTenant(t.id, async (c) => deviceOut(await moveDevice(c, ctxOf(req), id, b.to, b.note), seesCost(req)));
  });
  app.post('/used/devices/:id/inspect', { preHandler: need('used.inspect') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ grade: z.enum(GRADES).nullish(), checks: z.record(z.string().max(30), z.boolean()).default({}), battery: z.coerce.number().int().min(0).max(100).nullish(), result: optText(200), notes: optText(500) }).parse(req.body);
    return withTenant(t.id, async (c) => deviceOut(await inspectDevice(c, ctxOf(req), id, b), seesCost(req)));
  });
  app.post('/used/devices/:id/costs', { preHandler: need('used.inspect') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ kind: z.enum(COST_KINDS), amount: money.positive(), note: optText(200), paid: z.enum(['box', 'none']).default('box'), method: z.enum(METHODS).default('cash') }).parse(req.body);
    if (b.paid === 'box' && !can(req, 'used.cash')) throw errors.forbidden('Paying from the box needs the cash permission', 'used.cash');
    return withTenant(t.id, async (c) => deviceOut(await addCost(c, ctxOf(req), id, b), seesCost(req)));
  });
  app.put('/used/devices/:id', { preHandler: needAny('used.inspect', 'used.buy') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ asking: money.nullish(), details: optText(120), accessories: optText(200), note: optText(300), category: z.enum(CATEGORIES).nullish(), brand: optText(40), model: optText(60) }).partial().parse(req.body);
    return withTenant(t.id, async (c) => {
      const ctx = ctxOf(req);
      let d: any = await editDevice(c, ctx, id, b);
      if (b.asking !== undefined) d = await setAsking(c, ctx, id, b.asking ?? null);
      return deviceOut(d, seesCost(req));
    });
  });

  /* ---------------------------------------------------------------- people */
  /** The used-goods business's own people by name or phone, with what they and it owe each other — never the shop's customers. */
  app.get('/used/people', { preHandler: need('used.view') }, async (req) => {
    const t = tenant(req);
    const q = z.object({ q: z.string().trim().max(60).optional(), owing: z.enum(['they_owe', 'we_owe']).optional() }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    return withTenant(t.id, async (c) => {
      const where = ['a.tenant_id=$1']; const params: any[] = [t.id];
      if (q.q) { params.push(like(q.q)); where.push(`(a.name ILIKE $${params.length} OR a.phone LIKE $${params.length} OR a.national_id LIKE $${params.length})`); }
      if (q.owing === 'they_owe') where.push('a.balance > 0');
      if (q.owing === 'we_owe') where.push('a.balance < 0');
      const total = (await row<any>(c, `SELECT count(*)::int AS n FROM ug_accounts a WHERE ${where.join(' AND ')}`, params))!.n;
      params.push(limit, offset);
      const items = await rows<any>(c, `SELECT a.id, a.name, a.phone, a.balance, a.national_id,
          (SELECT count(*)::int FROM ug_purchases p WHERE p.tenant_id=a.tenant_id AND p.account_id=a.id AND p.status='done') AS purchases,
          (SELECT count(*)::int FROM ug_sales s WHERE s.tenant_id=a.tenant_id AND s.account_id=a.id AND s.status='done') AS sales
        FROM ug_accounts a WHERE ${where.join(' AND ')} ORDER BY abs(a.balance) DESC, a.name LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
      return { items: items.map((x) => ({ ...x, balance: num(x.balance) })), total };
    });
  });
  app.get('/used/accounts/:id', { preHandler: need('used.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const a = await row<any>(c, `SELECT * FROM ug_accounts WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!a) throw errors.notFound('Account');
      const ledger = await rows<any>(c, `SELECT id, kind, amount, balance_after, doc_type, doc_id, doc_code, note, by_label, created_at FROM ug_ledger WHERE tenant_id=$1 AND account_id=$2 ORDER BY created_at DESC, id LIMIT 200`, [t.id, id]);
      const purchases = await rows<any>(c, `SELECT id, code, total, paid, status, created_at FROM ug_purchases WHERE tenant_id=$1 AND account_id=$2 ORDER BY created_at DESC LIMIT 50`, [t.id, id]);
      const sales = await rows<any>(c, `SELECT id, code, total, paid, status, created_at FROM ug_sales WHERE tenant_id=$1 AND account_id=$2 ORDER BY created_at DESC LIMIT 50`, [t.id, id]);
      const n = (r: any) => ({ ...r, total: num(r.total), paid: num(r.paid) });
      return { account: { id: a.id, name: a.name, phone: a.phone, national_id: a.national_id, balance: num(a.balance) },
        ledger: ledger.map((l) => ({ ...l, amount: num(l.amount), balance_after: num(l.balance_after) })), purchases: purchases.map(n), sales: sales.map(n) };
    });
  });
  for (const way of ['collect', 'pay'] as const) {
    app.post(`/used/accounts/:id/${way}`, { preHandler: need('used.cash') }, async (req) => {
      const t = tenant(req); const { id } = idParam.parse(req.params);
      const b = z.object({ branch_id: uuid, amount: money.positive(), method: z.enum(METHODS).default('cash'), note: optText(200) }).parse(req.body);
      return withTenant(t.id, async (c) => settleAccount(c, ctxOf(req), id, way, b));
    });
  }

  /* ---------------------------------------------------------------- purchases */
  app.post('/used/purchases', { preHandler: need('used.buy') }, async (req, reply) => {
    const t = tenant(req);
    const b = z.object({ branch_id: uuid, seller: person, devices: z.array(deviceIn).min(1).max(50), paid: money, method: z.enum(METHODS).default('cash'), note: optText(500) }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, async (c) => createPurchase(c, ctxOf(req), b));
  });
  app.get('/used/purchases', { preHandler: need('used.view') }, async (req) => {
    const t = tenant(req);
    const q = z.object({ q: z.string().trim().max(60).optional(), status: z.enum(['done', 'cancelled']).optional(), from: day.optional(), to: day.optional() }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    return withTenant(t.id, async (c) => docList(c, t.id, t.timezone, 'ug_purchases', 'seller', q, limit, offset));
  });
  app.get('/used/purchases/:id', { preHandler: need('used.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const p = await row<any>(c, `SELECT p.*, b.name AS branch_name, a.national_id FROM ug_purchases p LEFT JOIN branches b ON b.id=p.branch_id AND b.tenant_id=p.tenant_id
          LEFT JOIN ug_accounts a ON a.id=p.account_id AND a.tenant_id=p.tenant_id WHERE p.tenant_id=$1 AND p.id=$2`, [t.id, id]);
      if (!p) throw errors.notFound('Purchase');
      const devices = await rows<any>(c, `SELECT * FROM ug_devices WHERE tenant_id=$1 AND purchase_id=$2 ORDER BY code`, [t.id, id]);
      const ids = can(req, 'used.buy') ? (p.id_photos || []).map((pid: string) => ({ id: pid, sm: `/api/v1/used/photos/${pid}/sm`, md: `/api/v1/used/photos/${pid}/md` })) : [];
      return { purchase: { ...p, id_photos: ids, has_id_photo: (p.id_photos || []).length > 0, total: num(p.total), paid: num(p.paid), rest: m2(num(p.total) - num(p.paid)) }, devices: devices.map((d) => deviceOut(d, true)) };
    });
  });
  app.post('/used/purchases/:id/cancel', { preHandler: need('used.cancel') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ reason: z.string().trim().min(3).max(300) }).parse(req.body);
    return withTenant(t.id, async (c) => cancelPurchase(c, ctxOf(req), id, b.reason));
  });

  /* ---------------------------------------------------------------- sales */
  app.post('/used/sales', { preHandler: need('used.sell') }, async (req, reply) => {
    const t = tenant(req);
    const b = z.object({ branch_id: uuid, customer: person.nullish(), lines: z.array(z.object({ device_id: uuid, price: money.positive() })).min(1).max(50),
      discount: money.default(0), extra: money.default(0), paid: money, method: z.enum(METHODS).default('cash'), note: optText(500), warranty_days: z.coerce.number().int().min(0).max(730).default(0) }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, async (c) => createSale(c, ctxOf(req), b));
  });
  app.get('/used/sales', { preHandler: need('used.view') }, async (req) => {
    const t = tenant(req);
    const q = z.object({ q: z.string().trim().max(60).optional(), status: z.enum(['done', 'cancelled']).optional(), from: day.optional(), to: day.optional() }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    return withTenant(t.id, async (c) => docList(c, t.id, t.timezone, 'ug_sales', 'customer', q, limit, offset));
  });
  app.get('/used/sales/:id', { preHandler: need('used.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const s = await row<any>(c, `SELECT s.*, b.name AS branch_name FROM ug_sales s LEFT JOIN branches b ON b.id=s.branch_id AND b.tenant_id=s.tenant_id WHERE s.tenant_id=$1 AND s.id=$2`, [t.id, id]);
      if (!s) throw errors.notFound('Sale');
      const lines = await rows<any>(c, `SELECT l.price, l.net, l.cost, to_char(l.warranty_until, 'YYYY-MM-DD') AS warranty_until, l.returned_at, r.code AS return_code, r.amount AS refunded,
            (l.warranty_until IS NOT NULL AND l.warranty_until >= (now() AT TIME ZONE $3)::date) AS in_warranty,
            d.id AS device_id, d.code, d.category, d.brand, d.model, d.details, d.imei1, d.imei2, d.serial, d.grade, d.accessories
          FROM ug_sale_lines l JOIN ug_devices d ON d.id=l.device_id AND d.tenant_id=l.tenant_id LEFT JOIN ug_returns r ON r.id=l.return_id AND r.tenant_id=l.tenant_id
          WHERE l.tenant_id=$1 AND l.sale_id=$2 ORDER BY l.sort`, [t.id, id, t.timezone]);
      const profit = can(req, 'used.profit');
      return {
        sale: { ...s, subtotal: num(s.subtotal), discount: num(s.discount), extra: num(s.extra), total: num(s.total), paid: num(s.paid), rest: m2(num(s.total) - num(s.paid)) },
        lines: lines.map((l) => ({ ...l, price: num(l.price), net: num(l.net), refunded: l.refunded == null ? null : num(l.refunded), cost: profit ? num(l.cost) : undefined, profit: profit ? m2(num(l.net) - num(l.cost)) : undefined })),
      };
    });
  });
  app.post('/used/sales/:id/cancel', { preHandler: need('used.cancel') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ reason: z.string().trim().min(3).max(300) }).parse(req.body);
    return withTenant(t.id, async (c) => cancelSale(c, ctxOf(req), id, b.reason));
  });
  /** A print of an invoice is counted, so a second copy is never mistaken for a second sale. */
  app.post('/used/sales/:id/printed', { preHandler: need('used.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => ({ printed: (await row<any>(c, `UPDATE ug_sales SET printed=printed+1 WHERE tenant_id=$1 AND id=$2 RETURNING printed`, [t.id, id]))?.printed ?? 0 }));
  });

  /* ---------------------------------------------------------------- the box */
  app.get('/used/cash', { preHandler: need('used.view') }, async (req) => {
    const t = tenant(req);
    const q = z.object({ branch_id: uuid, from: day.optional(), to: day.optional(), kind: z.string().max(20).optional() }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    const from = q.from || today(t.timezone), to = q.to || from;
    return withTenant(t.id, async (c) => {
      const params: any[] = [t.id, q.branch_id, from, to, t.timezone];
      const where = `tenant_id=$1 AND branch_id=$2 AND created_at >= ($3::date::timestamp AT TIME ZONE $5) AND created_at < (($4::date + 1)::timestamp AT TIME ZONE $5)${q.kind ? ' AND kind=$6' : ''}`;
      if (q.kind) params.push(q.kind);
      const total = (await row<any>(c, `SELECT count(*)::int AS n FROM ug_cash WHERE ${where}`, params))!.n;
      const sums = await rows<any>(c, `SELECT kind, method, sum(amount) AS s FROM ug_cash WHERE ${where} GROUP BY kind, method`, params);
      const items = await rows<any>(c, `SELECT * FROM ug_cash WHERE ${where} ORDER BY created_at DESC LIMIT ${limit} OFFSET ${offset}`, params);
      const byMethod = await rows<any>(c, `SELECT method, coalesce(sum(amount),0) AS s FROM ug_cash WHERE tenant_id=$1 AND branch_id=$2 GROUP BY method`, [t.id, q.branch_id]);
      const before = await row<any>(c, `SELECT coalesce(sum(amount),0) AS s FROM ug_cash WHERE tenant_id=$1 AND branch_id=$2 AND method='cash' AND created_at < ($3::date::timestamp AT TIME ZONE $4)`, [t.id, q.branch_id, from, t.timezone]);
      const last = await row<any>(c, `SELECT * FROM ug_closings WHERE tenant_id=$1 AND branch_id=$2 ORDER BY created_at DESC LIMIT 1`, [t.id, q.branch_id]);
      const cashIn = sums.filter((s) => s.method === 'cash' && num(s.s) > 0).reduce((n, s) => n + num(s.s), 0);
      const cashOut = sums.filter((s) => s.method === 'cash' && num(s.s) < 0).reduce((n, s) => n - num(s.s), 0);
      return {
        from, to, cash: await boxCash(c, t.id, q.branch_id),
        methods: Object.fromEntries(METHODS.map((m) => [m, num(byMethod.find((x) => x.method === m)?.s ?? 0)])),
        period: { opening: num(before!.s), in: m2(cashIn), out: m2(cashOut), closing: m2(num(before!.s) + cashIn - cashOut), by_kind: sums.map((s) => ({ kind: s.kind, method: s.method, amount: num(s.s) })) },
        items: items.map((m) => ({ ...m, amount: num(m.amount) })), total,
        last_closing: last ? { ...last, expected: num(last.expected), counted: num(last.counted), diff: num(last.diff) } : null,
        started: !!(await row(c, `SELECT 1 FROM ug_cash WHERE tenant_id=$1 AND branch_id=$2 LIMIT 1`, [t.id, q.branch_id])),
      };
    });
  });
  app.post('/used/cash', { preHandler: need('used.cash') }, async (req, reply) => {
    const t = tenant(req);
    const b = z.object({ branch_id: uuid, kind: z.enum(['opening', 'income', 'expense']), amount: money.positive(), method: z.enum(METHODS).default('cash'), reason: z.string().trim().min(2).max(200), category: z.enum(EXPENSE_KINDS).nullish() }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, async (c) => boxEntry(c, ctxOf(req), b));
  });
  app.post('/used/cash/transfer', { preHandler: need('used.cash', 'cash.move') }, async (req, reply) => {
    const t = tenant(req);
    const b = z.object({ branch_id: uuid, way: z.enum(['from_shop', 'to_shop']), amount: money.positive(), shift_id: uuid, note: optText(120) }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, async (c) => transferWithShop(c, ctxOf(req), b));
  });
  /** The person's own open drawer, for a transfer: the box never reaches into somebody else's. */
  app.get('/used/cash/my-shift', { preHandler: need('used.cash') }, async (req) => {
    const t = tenant(req); const s = staff(req);
    return withTenant(t.id, async (c) => ({ shift: await row<any>(c, `SELECT s.id, s.code, s.branch_id, r.name AS register_name FROM shifts s LEFT JOIN registers r ON r.id=s.register_id AND r.tenant_id=s.tenant_id
        WHERE s.tenant_id=$1 AND s.user_id=$2 AND s.status='open' ORDER BY s.opened_at DESC LIMIT 1`, [t.id, s?.id]) }));
  });
  app.post('/used/cash/close', { preHandler: need('used.cash') }, async (req, reply) => {
    const t = tenant(req);
    const b = z.object({ branch_id: uuid, counted: money, note: optText(300) }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, async (c) => { const cl = await closeBox(c, ctxOf(req), b); return { ...cl, expected: num(cl.expected), counted: num(cl.counted), diff: num(cl.diff) }; });
  });
  app.get('/used/cash/closings', { preHandler: need('used.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ branch_id: uuid }).parse(req.query || {});
    return withTenant(t.id, async (c) => ({ items: (await rows<any>(c, `SELECT * FROM ug_closings WHERE tenant_id=$1 AND branch_id=$2 ORDER BY created_at DESC LIMIT 60`, [t.id, q.branch_id]))
      .map((x) => ({ ...x, expected: num(x.expected), counted: num(x.counted), diff: num(x.diff) })) }));
  });

  /* ---------------------------------------------------------------- returns */
  app.post('/used/sales/:id/returns', { preHandler: need('used.return') }, async (req, reply) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ lines: z.array(z.object({ device_id: uuid, amount: money })).min(1).max(50), settle: z.enum(['cash', 'account']).default('cash'), method: z.enum(METHODS).default('cash'), reason: z.string().trim().min(3).max(300) }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, async (c) => returnFromBuyer(c, ctxOf(req), id, b));
  });
  app.post('/used/devices/:id/return-to-seller', { preHandler: need('used.return') }, async (req, reply) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ amount: money, settle: z.enum(['cash', 'account']).default('cash'), method: z.enum(METHODS).default('cash'), reason: z.string().trim().min(3).max(300) }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, async (c) => returnToSeller(c, ctxOf(req), id, b));
  });

  /* ---------------------------------------------------------------- the stocktake */
  app.get('/used/counts', { preHandler: needAny('used.count', 'used.approve') }, async (req) => {
    const t = tenant(req); const { limit, offset } = page(req.query);
    return withTenant(t.id, async (c) => {
      const items = await rows<any>(c, `SELECT ct.id, ct.code, ct.status, ct.created_at, ct.by_label, ct.submitted_at, ct.approved_at, ct.approved_by, b.name AS branch_name,
          (SELECT count(*)::int FROM ug_count_lines l WHERE l.tenant_id=ct.tenant_id AND l.count_id=ct.id) AS expected,
          (SELECT count(*)::int FROM ug_count_lines l WHERE l.tenant_id=ct.tenant_id AND l.count_id=ct.id AND l.found_at IS NOT NULL) AS found
        FROM ug_counts ct LEFT JOIN branches b ON b.id=ct.branch_id AND b.tenant_id=ct.tenant_id WHERE ct.tenant_id=$1 ORDER BY ct.created_at DESC LIMIT $2 OFFSET $3`, [t.id, limit, offset]);
      return { items };
    });
  });
  app.post('/used/counts', { preHandler: need('used.count') }, async (req, reply) => {
    const t = tenant(req); const b = z.object({ branch_id: uuid, note: optText(200) }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, async (c) => startCount(c, ctxOf(req), b.branch_id, b.note));
  });
  app.get('/used/counts/:id', { preHandler: needAny('used.count', 'used.approve') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => countView(c, t.id, id, can(req, 'used.profit')));
  });
  app.post('/used/counts/:id/scan', { preHandler: need('used.count') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ code: z.string().trim().min(2).max(60) }).parse(req.body);
    return withTenant(t.id, async (c) => scanCount(c, ctxOf(req), id, b.code));
  });
  app.post('/used/counts/:id/submit', { preHandler: need('used.count') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => submitCount(c, ctxOf(req), id));
  });
  app.post('/used/counts/:id/approve', { preHandler: need('used.approve') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => approveCount(c, ctxOf(req), id));
  });
  app.post('/used/counts/:id/cancel', { preHandler: needAny('used.count', 'used.approve') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => cancelCount(c, ctxOf(req), id));
  });

  /* ---------------------------------------------------------------- reports */
  /** A report for a period, on screen; `format=csv` gives the same rows for Excel (with the export permission). */
  app.get('/used/reports/:kind', { preHandler: need('used.view') }, async (req, reply) => {
    const t = tenant(req);
    const { kind } = z.object({ kind: z.enum(REPORTS) }).parse(req.params);
    const q = z.object({ from: day.optional(), to: day.optional(), branch_id: uuid.optional(), format: z.enum(['json', 'csv']).default('json') }).parse(req.query || {});
    if (q.format === 'csv' && !can(req, 'used.export')) throw errors.forbidden('Exporting needs its permission', 'used.export');
    const from = q.from || today(t.timezone).slice(0, 8) + '01', to = q.to || today(t.timezone);
    const r = await withTenant(t.id, (c) => report(c, t.id, t.timezone, kind as Report, { from, to, branch_id: q.branch_id || null }, can(req, 'used.profit')));
    if (q.format === 'csv') {
      reply.header('Content-Type', 'text/csv; charset=utf-8').header('Content-Disposition', `attachment; filename="used-${kind}-${from}_${to}.csv"`);
      return toCsv(r);
    }
    return { kind, from, to, ...r };
  });
}

/** Purchase or sale invoices: by number, person or a device's IMEI, in a period. */
async function docList(c: any, tenantId: string, tz: string, table: 'ug_purchases' | 'ug_sales', who: 'seller' | 'customer', q: any, limit: number, offset: number) {
  const where = ['x.tenant_id=$1']; const params: any[] = [tenantId];
  if (q.status) { params.push(q.status); where.push(`x.status=$${params.length}`); }
  if (q.from) { params.push(q.from, q.to || q.from, tz); where.push(`x.created_at >= ($${params.length - 2}::date::timestamp AT TIME ZONE $${params.length}) AND x.created_at < (($${params.length - 1}::date + 1)::timestamp AT TIME ZONE $${params.length})`); }
  if (q.q) {
    params.push(like(q.q)); const l = params.length; params.push(q.q.toUpperCase()); const e = params.length;
    const devices = table === 'ug_purchases'
      ? `EXISTS (SELECT 1 FROM ug_devices d WHERE d.tenant_id=x.tenant_id AND d.purchase_id=x.id AND (upper(d.imei1)=$${e} OR upper(d.imei2)=$${e} OR upper(d.serial)=$${e} OR upper(d.code)=$${e}))`
      : `EXISTS (SELECT 1 FROM ug_sale_lines sl JOIN ug_devices d ON d.id=sl.device_id AND d.tenant_id=sl.tenant_id WHERE sl.tenant_id=x.tenant_id AND sl.sale_id=x.id AND (upper(d.imei1)=$${e} OR upper(d.imei2)=$${e} OR upper(d.serial)=$${e} OR upper(d.code)=$${e}))`;
    where.push(`(x.code ILIKE $${l} OR x.${who}_name ILIKE $${l} OR x.${who}_phone LIKE $${l} OR ${devices})`);
  }
  const total = (await row<any>(c, `SELECT count(*)::int AS n FROM ${table} x WHERE ${where.join(' AND ')}`, params))!.n;
  params.push(limit, offset);
  const items = await rows<any>(c, `SELECT x.*, (SELECT count(*)::int FROM ${table === 'ug_purchases' ? 'ug_devices d WHERE d.tenant_id=x.tenant_id AND d.purchase_id=x.id' : 'ug_sale_lines l WHERE l.tenant_id=x.tenant_id AND l.sale_id=x.id'}) AS devices
      FROM ${table} x WHERE ${where.join(' AND ')} ORDER BY x.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  return { items: items.map((x) => ({ ...x, total: num(x.total), paid: num(x.paid), rest: m2(num(x.total) - num(x.paid)) })), total };
}
