import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, optText } from '../../platform/http';
import { branchAllowed, need, needAny, needModule, staff, tenant } from '../../platform/auth';
import { invSettings, num } from '../inventory/service';
import { IMAGE_TYPES, MAX_IMAGE_BYTES, mediaUrl, storeImage } from '../../platform/media';
import { auditIn } from '../../platform/audit';
import { createAdjustment, postAdjustment } from '../inventory/documents';
import { modifierRules } from '../restaurant/modifiers';
import { type SweetCtx, customBoard, leftovers, postProduction, productionPlan, takeOrderDeposit, voidProduction } from './service';

/** The sweets shop's doors: special orders by the day they are due, and the morning's production. */

const uuid = z.string().uuid();
const sctx = (req: FastifyRequest): SweetCtx => {
  const t = tenant(req); const s = staff(req);
  return { tenantId: t.id, actor: actorOf(req), userId: s.id, userLabel: s.name, inv: invSettings(t.settings), modules: t.modules, timezone: t.timezone };
};
function pickBranch(req: FastifyRequest, wanted?: string | null, list: { id: string }[] = []): string {
  const s = staff(req);
  const id = wanted || list[0]?.id;
  if (!id) throw errors.state('No branch', 'مفيش فرع');
  if (!s.allBranches && !branchAllowed(req, id)) throw errors.forbidden('That branch is not yours');
  return id;
}
// calendar arithmetic, not 24-hour steps (those land on the wrong day across a DST change)
const localDay = (tz: string, offsetDays = 0) => { const [y, m, d] = new Date().toLocaleDateString('en-CA', { timeZone: tz }).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + offsetDays)).toISOString().slice(0, 10); };

export async function sweetsRoutes(app: FastifyInstance) {
  app.addContentTypeParser(IMAGE_TYPES, { parseAs: 'buffer', bodyLimit: MAX_IMAGE_BYTES }, (_req, body, done) => done(null, body));

  /* ================================================================ special orders */

  /** The picture the customer brought of the cake they want. Stored like any image; the order keeps its id. */
  app.post('/orders/photos', { preHandler: [need('order.manage'), needModule('custom_orders')], bodyLimit: MAX_IMAGE_BYTES }, async (req, reply) => {
    const t = tenant(req); const s = staff(req);
    const mime = String(req.headers['content-type'] || '').split(';')[0].trim();
    if (!Buffer.isBuffer(req.body)) throw errors.badMedia();
    const img = await storeImage(req.body as Buffer, mime, 'product');
    const m = await withTenant(t.id, async (c) => {
      const r = await row<any>(c, `INSERT INTO media_assets(tenant_id, kind, sha256, mime, bytes, width, height, storage_key, variants, is_public, created_by, original_name) VALUES ($1,'order_photo',$2,$3,$4,$5,$6,$7,$8,true,$9,$10) RETURNING id`,
        [t.id, img.sha256, img.mime, img.bytes, img.width, img.height, img.storageKey, JSON.stringify(img.variants), s.id, decodeURIComponent(String(req.headers['x-file-name'] || '')).slice(0, 200) || null]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'order.photo_added', target: { type: 'media', id: r!.id }, after: { bytes: img.bytes } });
      return r;
    });
    reply.code(201);
    return { media_id: m!.id, url: mediaUrl(m!.id, 'md') };
  });

  app.post('/orders/:id/deposit', { preHandler: [need('order.manage'), needModule('custom_orders')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ amount: z.coerce.number().positive().max(1e7), shift_id: uuid.nullish() }).parse(req.body);
    return withTenant(t.id, (c) => takeOrderDeposit(c, sctx(req), id, b));
  });

  /** Special orders between two days (the shop's own days), with what the kitchen must make for them. */
  app.get('/custom-orders', { preHandler: [need('order.view'), needModule('custom_orders')] }, async (req) => {
    const t = tenant(req);
    const q = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), days: z.coerce.number().int().min(1).max(62).default(7), branch_id: uuid.optional(), open: z.enum(['1', '0']).default('1') }).parse(req.query || {});
    const from = q.from || localDay(t.timezone);
    return withTenant(t.id, async (c) => {
      // the day boundaries are the shop's midnight, not the server's
      const bounds = await row<any>(c, `SELECT ($1::date::timestamp AT TIME ZONE $3) AS a, (($1::date + $2::int)::timestamp AT TIME ZONE $3) AS b`, [from, q.days, t.timezone]);
      const items = await customBoard(c, t.id, { from: bounds.a, to: bounds.b, branch_id: q.branch_id ?? null, open_only: q.open === '1' });
      const need = new Map<string, { name: string; qty: number }>();
      for (const o of items) if (!['completed', 'cancelled'].includes(o.status)) for (const l of o.lines) {
        const k = need.get(l.name) || { name: l.name, qty: 0 }; k.qty += l.qty; need.set(l.name, k);
      }
      return { from, days: q.days, today: localDay(t.timezone), items, to_make: [...need.values()].sort((a, b) => b.qty - a.qty) };
    });
  });

  /** Everything a product asks before it is sold: its choices (a size, extras) and the packs it sells in (a tray). */
  app.get('/products/:id/sell-options', { preHandler: needAny('product.view', 'order.manage', 'pos.sell', 'table.serve') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const p = await row<any>(c, `SELECT u.symbol AS base_unit FROM products p JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id WHERE p.tenant_id=$1 AND p.id=$2`, [t.id, id]);
      if (!p) throw errors.notFound('Product');
      const packs = await rows<any>(c, `SELECT pu.id, un.name, pu.factor, pu.price FROM product_units pu JOIN units un ON un.id=pu.unit_id AND un.tenant_id=pu.tenant_id
         WHERE pu.tenant_id=$1 AND pu.product_id=$2 AND pu.for_sale ORDER BY pu.factor`, [t.id, id]);
      const groups = t.modules.has('modifiers') ? (await modifierRules(c, t.id, [id])).get(id) || [] : [];
      return { base_unit: p.base_unit, groups, packs: packs.map((x) => ({ id: x.id, name: x.name, factor: num(x.factor), price: x.price === null ? null : num(x.price) })) };
    });
  });

  /* ================================================================ production */

  app.get('/production/plan', { preHandler: [need('production.view'), needModule('production')] }, async (req) => {
    const t = tenant(req); const s = staff(req);
    const q = z.object({ branch_id: uuid.optional() }).parse(req.query || {});
    return withTenant(t.id, async (c) => {
      const branches = await rows<any>(c, `SELECT id, name FROM branches WHERE tenant_id=$1 AND status='active' AND ($2::boolean OR id = ANY($3::uuid[])) ORDER BY is_main DESC, name`, [t.id, s.allBranches, s.branchIds]);
      const branchId = pickBranch(req, q.branch_id, branches);
      // a calendar date leaves as a calendar date: an instant would read a day early on a device outside Cairo
      const runs = await rows<any>(c, `SELECT id, code, name, qty, unit_cost, total_cost, to_char(expires_on, 'YYYY-MM-DD') AS expires_on, status, produced_at, produced_label, note FROM production_runs
         WHERE tenant_id=$1 AND branch_id=$2 AND (produced_at AT TIME ZONE $3)::date = (now() AT TIME ZONE $3)::date ORDER BY produced_at DESC`, [t.id, branchId, t.timezone]);
      return {
        branches, branch_id: branchId, today: localDay(t.timezone),
        plan: await productionPlan(c, t.id, branchId, t.timezone),
        runs: runs.map((r) => ({ ...r, qty: num(r.qty), unit_cost: num(r.unit_cost), total_cost: num(r.total_cost) })),
        leftovers: (await leftovers(c, t.id, branchId, t.timezone)).items,
      };
    });
  });

  /** One or several products made this morning, in one go. */
  app.post('/production', { preHandler: [need('production.manage'), needModule('production')] }, async (req, reply) => {
    const t = tenant(req);
    const b = z.object({ branch_id: uuid, items: z.array(z.object({ variant_id: uuid, qty: z.coerce.number().positive().max(1e6), expires_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(), note: optText(200) })).min(1).max(60) }).parse(req.body);
    pickBranch(req, b.branch_id);
    reply.code(201);
    return withTenant(t.id, async (c) => {
      const runs: any[] = [];
      for (const it of b.items) runs.push(await postProduction(c, sctx(req), { branch_id: b.branch_id, ...it }));
      return { runs: runs.map((r) => ({ id: r.id, code: r.code, name: r.name, qty: num(r.qty), unit_cost: num(r.unit_cost), total_cost: num(r.total_cost), expires_on: r.expires_on })) };
    });
  });

  app.post('/production/:id/void', { preHandler: [need('production.manage'), needModule('production')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ reason: z.string().trim().min(3).max(200) }).parse(req.body);
    return withTenant(t.id, (c) => voidProduction(c, sctx(req), id, b.reason));
  });

  /** Tonight's leftovers written off in one go, oldest lots first, at what they cost. */
  app.post('/production/waste', { preHandler: [need('production.manage'), needModule('production')] }, async (req) => {
    const t = tenant(req); const s = staff(req);
    const b = z.object({ branch_id: uuid, items: z.array(z.object({ variant_id: uuid, qty: z.coerce.number().positive().max(1e6) })).min(1).max(100), reason: optText(200) }).parse(req.body);
    pickBranch(req, b.branch_id);
    return withTenant(t.id, async (c) => {
      const { warehouse_id } = await leftovers(c, t.id, b.branch_id, t.timezone);
      const ictx = { tenantId: t.id, actor: actorOf(req), settings: invSettings(t.settings) };
      const doc = await createAdjustment(c, ictx as any, { warehouse_id, kind: 'expired', reason: b.reason || 'هالك آخر اليوم', lines: b.items.map((i) => ({ variant_id: i.variant_id, qty: i.qty })), created_by: s.id }, { modules: t.modules });
      await postAdjustment(c, ictx as any, doc.id, { modules: t.modules, userId: s.id });
      return { adjustment: { id: doc.id, code: doc.code } };
    });
  });

  /** How long a product lasts after it is made; production dates its lot from this. */
  app.put('/products/:id/shelf-life', { preHandler: [needAny('production.manage', 'product.manage'), needModule('production')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ days: z.coerce.number().int().min(0).max(3650).nullable() }).parse(req.body);
    const r = await withTenant(t.id, (c) => row<any>(c, `UPDATE products SET shelf_life_days=$3 WHERE tenant_id=$1 AND id=$2 RETURNING shelf_life_days, track_expiry`, [t.id, id, b.days]));
    if (!r) throw errors.notFound('Product');
    return r;
  });
  app.get('/products/:id/shelf-life', { preHandler: [needAny('production.view', 'product.view'), needModule('production')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const r = await withTenant(t.id, (c) => row<any>(c, `SELECT shelf_life_days, track_expiry, track_inventory FROM products WHERE tenant_id=$1 AND id=$2`, [t.id, id]));
    if (!r) throw errors.notFound('Product');
    return r;
  });
}
