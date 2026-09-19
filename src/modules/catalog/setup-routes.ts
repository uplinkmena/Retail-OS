import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { auditIn, snapshot } from '../../platform/audit';
import { actorOf, idParam, optText } from '../../platform/http';
import { need, tenant } from '../../platform/auth';
import { errors } from '../../platform/errors';
import { scaleConfig, shareGlobal } from './service';

const catBody = z.object({ name: z.string().trim().min(1).max(80), name_en: optText(80), parent_id: z.string().uuid().nullish(), sort: z.number().int().min(0).max(10000).default(0), status: z.enum(['active', 'inactive']).default('active') });
const brandBody = z.object({ name: z.string().trim().min(1).max(80), name_en: optText(80), status: z.enum(['active', 'inactive']).default('active') });
const unitBody = z.object({ code: z.string().trim().toLowerCase().min(1).max(20).regex(/^[a-z0-9_-]+$/), name: z.string().trim().min(1).max(40), name_en: optText(40), symbol: optText(12), kind: z.enum(['count', 'weight', 'volume', 'length', 'time', 'service']), allows_decimal: z.boolean(), status: z.enum(['active', 'inactive']).default('active') });
const taxBody = z.object({ name: z.string().trim().min(1).max(60), rate: z.number().min(0).max(100), is_default: z.boolean().default(false), status: z.enum(['active', 'inactive']).default('active') });
const fieldDef = z.object({ key: z.string().trim().min(1).max(30).regex(/^[a-z0-9_]+$/), label: z.string().trim().min(1).max(60), type: z.enum(['text', 'number', 'select', 'boolean']), options: z.array(z.string().trim().min(1).max(60)).max(50).optional(), required: z.boolean().default(false) });
const settingsBody = z.object({
  share_global: z.boolean(),
  scale: z.object({ enabled: z.boolean(), prefixes: z.array(z.string().regex(/^\d{1,3}$/)).min(1).max(10), plu_length: z.number().int().min(3).max(6), value_length: z.number().int().min(4).max(6), mode: z.enum(['weight', 'price']) })
    .refine((s) => s.prefixes.every((p) => p.length + s.plu_length + s.value_length + 1 === 13), 'prefix + PLU + value + check digit must be 13 digits'),
  product_fields: z.array(fieldDef).max(30),
});

/** Categories, brands, units, tax rates and catalogue settings of a store. */
export async function catalogSetupRoutes(app: FastifyInstance) {
  app.get('/catalog/meta', { preHandler: need('product.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({
      units: await rows(c, `SELECT id, code, name, name_en, symbol, kind, allows_decimal, status FROM units WHERE tenant_id=$1 ORDER BY sort, name`, [t.id]),
      categories: await rows(c, `SELECT c.id, c.name, c.name_en, c.parent_id, c.sort, c.status, (SELECT count(*)::int FROM products p WHERE p.category_id=c.id AND p.tenant_id=c.tenant_id AND p.status<>'archived') AS products FROM categories c WHERE c.tenant_id=$1 ORDER BY c.sort, c.name`, [t.id]),
      brands: await rows(c, `SELECT b.id, b.name, b.name_en, b.status, (SELECT count(*)::int FROM products p WHERE p.brand_id=b.id AND p.tenant_id=b.tenant_id AND p.status<>'archived') AS products FROM brands b WHERE b.tenant_id=$1 ORDER BY b.name`, [t.id]),
      tax_rates: await rows(c, `SELECT id, name, rate, is_default, status FROM tax_rates WHERE tenant_id=$1 ORDER BY is_default DESC, rate DESC`, [t.id]),
      settings: { share_global: shareGlobal(t.settings), scale: scaleConfig(t.settings), product_fields: t.settings?.product_fields || [], tax: t.settings?.tax || null, business: t.settings?.business || {} },
      modules: ['services', 'variants', 'weights', 'labels', 'batches_expiry', 'serials', 'wholesale', 'warranty'].filter((m) => t.modules.has(m)),
      currency: t.currency,
    }));
  });

  // ---- categories
  app.post('/categories', { preHandler: need('product.manage') }, async (req, reply) => {
    const b = catBody.parse(req.body); const t = tenant(req);
    const r = await withTenant(t.id, async (c) => {
      if (b.parent_id && !(await row(c, `SELECT 1 FROM categories WHERE id=$1 AND tenant_id=$2 AND parent_id IS NULL`, [b.parent_id, t.id]))) throw errors.validation('Parent must be a top-level category', 'التصنيف الرئيسي غير موجود (مسموح مستويين فقط)');
      const r = await row<any>(c, `INSERT INTO categories(tenant_id, name, name_en, parent_id, sort, status) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [t.id, b.name, b.name_en, b.parent_id ?? null, b.sort, b.status]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'category.created', target: { type: 'category', id: r!.id, label: b.name } });
      return r;
    });
    reply.code(201); return r;
  });
  app.put('/categories/:id', { preHandler: need('product.manage') }, async (req) => {
    const { id } = idParam.parse(req.params); const b = catBody.parse(req.body); const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const cur = await row<any>(c, `SELECT * FROM categories WHERE id=$1 AND tenant_id=$2 FOR UPDATE`, [id, t.id]);
      if (!cur) throw errors.notFound('Category');
      if (b.parent_id === id) throw errors.validation('A category cannot be its own parent', 'التصنيف مينفعش يكون تابع لنفسه');
      if (b.parent_id && (await row(c, `SELECT 1 FROM categories WHERE parent_id=$1 AND tenant_id=$2`, [id, t.id]))) throw errors.validation('This category has sub-categories', 'التصنيف ده له تصنيفات فرعية فمينفعش يبقى فرعي');
      if (b.parent_id && !(await row(c, `SELECT 1 FROM categories WHERE id=$1 AND tenant_id=$2 AND parent_id IS NULL`, [b.parent_id, t.id]))) throw errors.validation('Parent must be a top-level category', 'التصنيف الرئيسي غير موجود');
      const r = await row<any>(c, `UPDATE categories SET name=$3, name_en=$4, parent_id=$5, sort=$6, status=$7 WHERE id=$1 AND tenant_id=$2 RETURNING *`, [id, t.id, b.name, b.name_en, b.parent_id ?? null, b.sort, b.status]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'category.updated', target: { type: 'category', id, label: b.name }, before: snapshot(cur), after: snapshot(r) });
      return r;
    });
  });
  app.delete('/categories/:id', { preHandler: need('product.manage') }, async (req) => {
    const { id } = idParam.parse(req.params); const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const cur = await row<any>(c, `SELECT * FROM categories WHERE id=$1 AND tenant_id=$2`, [id, t.id]);
      if (!cur) throw errors.notFound('Category');
      if (await row(c, `SELECT 1 FROM categories WHERE parent_id=$1 AND tenant_id=$2`, [id, t.id])) throw errors.state('Category has sub-categories', 'احذف أو انقل التصنيفات الفرعية الأول');
      const n = (await row<any>(c, `SELECT count(*)::int AS n FROM products WHERE category_id=$1 AND tenant_id=$2`, [id, t.id]))!.n;
      if (n) throw errors.state('Category has products', `فيه ${n} صنف في التصنيف ده، انقلهم الأول`);
      await c.query(`DELETE FROM categories WHERE id=$1 AND tenant_id=$2`, [id, t.id]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'category.deleted', target: { type: 'category', id, label: cur.name } });
      return { ok: true };
    });
  });

  // ---- brands
  app.post('/brands', { preHandler: need('product.manage') }, async (req, reply) => {
    const b = brandBody.parse(req.body); const t = tenant(req);
    const r = await withTenant(t.id, async (c) => {
      const r = await row<any>(c, `INSERT INTO brands(tenant_id, name, name_en, status) VALUES ($1,$2,$3,$4) RETURNING *`, [t.id, b.name, b.name_en, b.status]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'brand.created', target: { type: 'brand', id: r!.id, label: b.name } });
      return r;
    });
    reply.code(201); return r;
  });
  app.put('/brands/:id', { preHandler: need('product.manage') }, async (req) => {
    const { id } = idParam.parse(req.params); const b = brandBody.parse(req.body); const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const r = await row<any>(c, `UPDATE brands SET name=$3, name_en=$4, status=$5 WHERE id=$1 AND tenant_id=$2 RETURNING *`, [id, t.id, b.name, b.name_en, b.status]);
      if (!r) throw errors.notFound('Brand');
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'brand.updated', target: { type: 'brand', id, label: b.name } });
      return r;
    });
  });
  app.delete('/brands/:id', { preHandler: need('product.manage') }, async (req) => {
    const { id } = idParam.parse(req.params); const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const n = (await row<any>(c, `SELECT count(*)::int AS n FROM products WHERE brand_id=$1 AND tenant_id=$2`, [id, t.id]))!.n;
      if (n) throw errors.state('Brand has products', `فيه ${n} صنف بالماركة دي`);
      const r = await row<any>(c, `DELETE FROM brands WHERE id=$1 AND tenant_id=$2 RETURNING name`, [id, t.id]);
      if (!r) throw errors.notFound('Brand');
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'brand.deleted', target: { type: 'brand', id, label: r.name } });
      return { ok: true };
    });
  });

  // ---- units
  app.post('/units', { preHandler: need('product.manage') }, async (req, reply) => {
    const b = unitBody.parse(req.body); const t = tenant(req);
    const r = await withTenant(t.id, async (c) => {
      const r = await row<any>(c, `INSERT INTO units(tenant_id, code, name, name_en, symbol, kind, allows_decimal, status, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,100) RETURNING *`, [t.id, b.code, b.name, b.name_en, b.symbol ?? b.name, b.kind, b.allows_decimal, b.status]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'unit.created', target: { type: 'unit', id: r!.id, label: b.name } });
      return r;
    });
    reply.code(201); return r;
  });
  app.put('/units/:id', { preHandler: need('product.manage') }, async (req) => {
    const { id } = idParam.parse(req.params); const b = unitBody.omit({ code: true, kind: true, allows_decimal: true }).parse(req.body); const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const r = await row<any>(c, `UPDATE units SET name=$3, name_en=$4, symbol=coalesce($5, symbol), status=$6 WHERE id=$1 AND tenant_id=$2 RETURNING *`, [id, t.id, b.name, b.name_en, b.symbol, b.status]);
      if (!r) throw errors.notFound('Unit');
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'unit.updated', target: { type: 'unit', id, label: b.name } });
      return r;
    });
  });

  // ---- tax rates
  app.post('/tax-rates', { preHandler: need('settings.manage') }, async (req, reply) => {
    const b = taxBody.parse(req.body); const t = tenant(req);
    const r = await withTenant(t.id, async (c) => {
      if (b.is_default) await c.query(`UPDATE tax_rates SET is_default=false WHERE tenant_id=$1`, [t.id]);
      const r = await row<any>(c, `INSERT INTO tax_rates(tenant_id, name, rate, is_default, status) VALUES ($1,$2,$3,$4,$5) RETURNING *`, [t.id, b.name, b.rate, b.is_default, b.status]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'tax_rate.created', target: { type: 'tax_rate', id: r!.id, label: `${b.name} ${b.rate}%` } });
      return r;
    });
    reply.code(201); return r;
  });
  app.put('/tax-rates/:id', { preHandler: need('settings.manage') }, async (req) => {
    const { id } = idParam.parse(req.params); const b = taxBody.parse(req.body); const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const cur = await row<any>(c, `SELECT * FROM tax_rates WHERE id=$1 AND tenant_id=$2 FOR UPDATE`, [id, t.id]);
      if (!cur) throw errors.notFound('Tax rate');
      if (b.is_default) await c.query(`UPDATE tax_rates SET is_default=false WHERE tenant_id=$1 AND id<>$2`, [t.id, id]);
      const r = await row<any>(c, `UPDATE tax_rates SET name=$3, rate=$4, is_default=$5, status=$6 WHERE id=$1 AND tenant_id=$2 RETURNING *`, [id, t.id, b.name, b.rate, b.is_default, b.status]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'tax_rate.updated', target: { type: 'tax_rate', id, label: b.name }, before: snapshot(cur), after: snapshot(r) });
      return r;
    });
  });

  // ---- catalogue settings: shared UPLINK catalogue, scale barcodes, custom product fields
  app.put('/catalog/settings', { preHandler: need('settings.manage') }, async (req) => {
    const b = settingsBody.parse(req.body); const t = tenant(req);
    if (b.scale.enabled && !t.modules.has('weights')) throw errors.moduleOff('weights');
    if (new Set(b.product_fields.map((f) => f.key)).size !== b.product_fields.length) throw errors.validation('Duplicate field key', 'مفتاح حقل مكرر');
    for (const f of b.product_fields) if (f.type === 'select' && !f.options?.length) throw errors.validation(`Field ${f.key} needs options`, `الحقل «${f.label}» محتاج اختيارات`);
    return withTenant(t.id, async (c) => {
      const cur = await row<any>(c, `SELECT settings FROM tenants WHERE id=$1 FOR UPDATE`, [t.id]);
      const next = { ...cur.settings, share_global: b.share_global, scale: b.scale, product_fields: b.product_fields };
      await c.query(`UPDATE tenants SET settings=$2 WHERE id=$1`, [t.id, JSON.stringify(next)]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'catalog.settings_updated', before: { share_global: shareGlobal(cur.settings), scale: scaleConfig(cur.settings), product_fields: cur.settings?.product_fields || [] }, after: b });
      return { ok: true, ...b };
    });
  });
}
