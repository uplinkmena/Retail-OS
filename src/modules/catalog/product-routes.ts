import { FastifyInstance, FastifyRequest } from 'fastify';
import { PoolClient } from 'pg';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { auditIn } from '../../platform/audit';
import { actorOf, idParam, like, page } from '../../platform/http';
import { can, need, needModule, staff, tenant } from '../../platform/auth';
import { errors } from '../../platform/errors';
import { IMAGE_TYPES, MAX_IMAGE_BYTES, mediaUrl, storeImage } from '../../platform/media';
import { addProductImage, contributeToGlobal, newInternalBarcode, productView, scaleConfig, writeProduct, WriteCtx, ProductIn } from './service';
import { codeVariants, decodeScale, guessScale, isGtin, normalizeCode } from './codes';
import { parseCsv, csvCell } from './csv';
import { adjustmentValue, createAdjustment, postAdjustment } from '../inventory/documents';
import { invSettings } from '../inventory/service';

const money = z.coerce.number().min(0).max(1e9);
const variantIn = z.object({
  id: z.string().uuid().nullish(), name: z.string().trim().max(80).nullish(), options: z.record(z.string(), z.string().max(40)).optional(),
  sku: z.string().trim().max(40).nullish(), price: money, cost: money.nullish(), wholesale_price: money.nullish(),
  barcodes: z.array(z.string().trim().min(3).max(40)).max(10).optional(),
});
export const productIn = z.object({
  kind: z.enum(['product', 'service']).default('product'),
  name: z.string().trim().min(1).max(160), name_en: z.string().trim().max(160).nullish(), description: z.string().trim().max(2000).nullish(),
  sku: z.string().trim().max(40).nullish(), category_id: z.string().uuid().nullish(), brand_id: z.string().uuid().nullish(),
  base_unit_id: z.string().uuid(), tax_rate_id: z.string().uuid().nullish(),
  track_inventory: z.boolean().default(true), sold_by_weight: z.boolean().default(false), scale_plu: z.string().trim().max(6).nullish(),
  track_expiry: z.boolean().default(false), serial_kind: z.enum(['none', 'serial', 'imei']).default('none'),
  warranty_months: z.number().int().min(0).max(240).nullish(), duration_minutes: z.number().int().min(1).max(1440).nullish(),
  status: z.enum(['active', 'draft', 'archived']).default('active'),
  attributes: z.record(z.string(), z.any()).optional(),
  variant_options: z.array(z.object({ name: z.string().trim().min(1).max(30), values: z.array(z.string().trim().min(1).max(30)).min(1).max(40) })).max(3).optional(),
  variants: z.array(variantIn).min(1).max(200),
  units: z.array(z.object({ unit_id: z.string().uuid(), factor: z.coerce.number().positive().max(100000), price: money.nullish(), barcode: z.string().trim().max(40).nullish(), for_sale: z.boolean().optional(), for_purchase: z.boolean().optional() })).max(10).optional(),
});

/** «الكمية اللي عندك دلوقتي» on a new item (the item form sends it only when it asks for it). */
const openingIn = z.object({ opening_qty: z.coerce.number().min(0).max(10_000_000).nullish() });

/**
 * A new item's opening stock, posted in the same step as the item: a shop that has just added what is on its shelves can sell it
 * straight away, instead of meeting «الكمية مش كافية: المتاح 0» at its first sale. It is an ordinary opening adjustment, with the
 * same rights and the same manager approval as one made from «المخزون», in the main branch's own warehouse (or the first one this
 * person may stock). Only for a plain stocked item: one variant, no expiry dates, no serial numbers (those are entered from «المخزون»).
 */
async function openingStock(c: PoolClient, req: FastifyRequest, productId: string, b: ProductIn, qty: number): Promise<'posted' | 'pending'> {
  const t = tenant(req), s = staff(req);
  if (b.kind !== 'product' || !b.track_inventory || b.track_expiry || b.serial_kind !== 'none' || b.variants.length !== 1) {
    throw errors.validation('Opening stock is for a plain stocked item', 'الكمية الأولى بتتسجّل هنا للصنف العادي بس: نسخة واحدة، من غير صلاحية ولا سيريال. سجّلها من «المخزون».');
  }
  if (!t.modules.has('inventory') || !can(req, 'inventory.adjust')) throw errors.forbidden('inventory.adjust');
  const w = await row<any>(c, `
    SELECT w.id FROM warehouses w LEFT JOIN branches b ON b.id=w.branch_id AND b.tenant_id=w.tenant_id
     WHERE w.tenant_id=$1 AND w.status='active' AND ($2::boolean OR w.branch_id = ANY($3::uuid[]))
     ORDER BY (w.branch_id IS NULL), coalesce(b.is_main, false) DESC, w.is_default DESC, w.created_at LIMIT 1`, [t.id, s.allBranches, s.branchIds]);
  if (!w) throw errors.state('No warehouse to put it in', 'مفيش مخزن تقدر تسجّل فيه الكمية. ضيف مخزن من «الفروع والمخازن».');
  const v = await row<any>(c, `SELECT id FROM product_variants WHERE tenant_id=$1 AND product_id=$2 ORDER BY is_default DESC, created_at LIMIT 1`, [t.id, productId]);
  const ctx = { tenantId: t.id, actor: actorOf(req), settings: invSettings(t.settings) };
  const opts = { modules: t.modules, userId: s.id };
  const doc = await createAdjustment(c, ctx, { warehouse_id: w.id, kind: 'opening', reason: 'الكمية اللي كانت موجودة لما الصنف اتضاف', lines: [{ variant_id: v!.id, qty }], created_by: s.id }, opts);
  const val = await adjustmentValue(c, t.id, doc.id);
  const approval = ctx.settings.approval_value > 0 && val.value >= ctx.settings.approval_value && !can(req, 'approval.decide');
  await c.query(`UPDATE stock_adjustments SET total_qty=$3, total_value=$4, approval_required=$5 WHERE tenant_id=$1 AND id=$2`, [t.id, doc.id, val.qty, val.value, approval]);
  if (approval) {
    await c.query(`UPDATE stock_adjustments SET status='pending' WHERE tenant_id=$1 AND id=$2`, [t.id, doc.id]);
    return 'pending';
  }
  await postAdjustment(c, ctx, doc.id, opts);
  return 'posted';
}

function ctxOf(req: FastifyRequest): WriteCtx {
  const t = tenant(req), s = staff(req);
  return { tenantId: t.id, userId: s.id, modules: t.modules, canPrice: can(req, 'product.price'), canCost: can(req, 'product.cost'), settings: t.settings, actor: actorOf(req) };
}
const LIST_SORT: Record<string, string> = { name: 'p.name', price: 'dv.price', updated: 'p.updated_at', created: 'p.created_at', sku: 'p.sku' };

export async function productRoutes(app: FastifyInstance) {
  app.addContentTypeParser(IMAGE_TYPES, { parseAs: 'buffer', bodyLimit: MAX_IMAGE_BYTES }, (_req, body, done) => done(null, body));
  app.addContentTypeParser(['text/csv', 'text/plain'], { parseAs: 'string', bodyLimit: 3 * 1024 * 1024 }, (_req, body, done) => done(null, body));

  app.get('/products', { preHandler: need('product.view') }, async (req) => {
    const t = tenant(req);
    const f = z.object({ q: z.string().trim().max(80).optional(), kind: z.enum(['product', 'service']).optional(), status: z.enum(['active', 'draft', 'archived', 'all']).optional(), category_id: z.string().uuid().optional(), brand_id: z.string().uuid().optional(), image: z.enum(['missing', 'has']).optional(), sort: z.string().max(20).optional() }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    const where = ['p.tenant_id=$1']; const params: any[] = [t.id];
    const add = (sql: string, v: any) => { params.push(v); where.push(sql.replace('$?', `$${params.length}`)); };
    if (!f.status) where.push(`p.status <> 'archived'`); else if (f.status !== 'all') add('p.status=$?', f.status);
    where.push(`coalesce(left(p.sku, 8), '') <> '__quick_'`);
    if (f.kind) add('p.kind=$?', f.kind);
    if (f.category_id) add('(p.category_id=$? OR p.category_id IN (SELECT id FROM categories WHERE parent_id=$? AND tenant_id=p.tenant_id))'.replace('$?', `$${params.length + 1}`), f.category_id);
    if (f.brand_id) add('p.brand_id=$?', f.brand_id);
    if (f.image === 'missing') where.push('p.image_media_id IS NULL'); else if (f.image === 'has') where.push('p.image_media_id IS NOT NULL');
    let order = LIST_SORT[(f.sort || '').replace(/^-/, '')] ? `${LIST_SORT[(f.sort || '').replace(/^-/, '')]} ${f.sort?.startsWith('-') ? 'DESC' : 'ASC'}` : 'p.updated_at DESC';
    if (f.q) {
      const code = normalizeCode(f.q);
      params.push(like(f.q), codeVariants(code), f.q.toLowerCase());
      const n = params.length;
      where.push(`(p.name ILIKE $${n - 2} OR p.name_en ILIKE $${n - 2} OR p.sku ILIKE $${n - 2} OR EXISTS (SELECT 1 FROM barcodes bc JOIN product_variants bv ON bv.id=bc.variant_id AND bv.tenant_id=bc.tenant_id WHERE bv.product_id=p.id AND bc.tenant_id=p.tenant_id AND bc.code = ANY($${n - 1}::text[])) OR similarity(lower(p.name), $${n}) > 0.3)`);
      if (!f.sort) order = `(EXISTS (SELECT 1 FROM barcodes bc JOIN product_variants bv ON bv.id=bc.variant_id AND bv.tenant_id=bc.tenant_id WHERE bv.product_id=p.id AND bc.tenant_id=p.tenant_id AND bc.code = ANY($${n - 1}::text[]))) DESC, similarity(lower(p.name), $${n}) DESC, p.name`;
    }
    return withTenant(t.id, async (c) => {
      const total = (await row<any>(c, `SELECT count(*)::int AS n FROM products p WHERE ${where.join(' AND ')}`, params))!.n;
      const items = await rows<any>(c, `SELECT p.id, p.kind, p.name, p.name_en, p.sku, p.status, p.image_media_id, p.sold_by_weight, p.duration_minutes, p.category_id, cat.name AS category_name, b.name AS brand_name, u.symbol AS unit_symbol,
          dv.id AS variant_id, dv.price, ${can(req, 'product.cost') ? 'dv.cost,' : ''} dv.wholesale_price,
          (SELECT count(*)::int FROM product_variants v WHERE v.product_id=p.id AND v.tenant_id=p.tenant_id AND v.status='active') AS variant_count,
          (SELECT min(price) FROM product_variants v WHERE v.product_id=p.id AND v.tenant_id=p.tenant_id AND v.status='active') AS min_price,
          (SELECT max(price) FROM product_variants v WHERE v.product_id=p.id AND v.tenant_id=p.tenant_id AND v.status='active') AS max_price,
          (SELECT code FROM barcodes bc WHERE bc.variant_id=dv.id AND bc.tenant_id=dv.tenant_id AND bc.product_unit_id IS NULL ORDER BY bc.created_at LIMIT 1) AS barcode
        FROM products p JOIN product_variants dv ON dv.product_id=p.id AND dv.tenant_id=p.tenant_id AND dv.is_default
          JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id
          LEFT JOIN categories cat ON cat.id=p.category_id AND cat.tenant_id=p.tenant_id LEFT JOIN brands b ON b.id=p.brand_id AND b.tenant_id=p.tenant_id
        WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, limit, offset]);
      const missing = (await row<any>(c, `SELECT count(*)::int AS n FROM products WHERE tenant_id=$1 AND status<>'archived' AND image_media_id IS NULL AND kind='product'`, [t.id]))!.n;
      return { total, missing_images: missing, items: items.map((x) => ({ ...x, image_url: mediaUrl(x.image_media_id, 'md'), thumb: mediaUrl(x.image_media_id, 'sm') })) };
    });
  });

  app.get('/products/:id', { preHandler: need('product.view') }, async (req) => {
    const { id } = idParam.parse(req.params); const t = tenant(req);
    const p = await withTenant(t.id, (c) => productView(c, t.id, id, can(req, 'product.cost')));
    if (!p) throw errors.notFound('Product');
    return p;
  });

  app.post('/products', { preHandler: need('product.manage') }, async (req, reply) => {
    const b = productIn.parse(req.body) as ProductIn; const t = tenant(req);
    const { opening_qty } = openingIn.parse(req.body);
    const p = await withTenant(t.id, async (c) => {
      const id = await writeProduct(c, ctxOf(req), b);
      const opening = opening_qty ? await openingStock(c, req, id, b, opening_qty) : undefined;
      return { ...(await productView(c, t.id, id, can(req, 'product.cost'))), ...(opening ? { opening } : {}) };
    });
    reply.code(201); return p;
  });

  app.put('/products/:id', { preHandler: need('product.manage') }, async (req) => {
    const { id } = idParam.parse(req.params); const b = productIn.parse(req.body) as ProductIn; const t = tenant(req);
    return withTenant(t.id, async (c) => { await writeProduct(c, ctxOf(req), b, id); return productView(c, t.id, id, can(req, 'product.cost')); });
  });

  app.post('/products/:id/status', { preHandler: need('product.manage') }, async (req) => {
    const { id } = idParam.parse(req.params); const b = z.object({ status: z.enum(['active', 'draft', 'archived']) }).parse(req.body); const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const cur = await row<any>(c, `SELECT name, status, sku, scale_plu FROM products WHERE id=$1 AND tenant_id=$2 FOR UPDATE`, [id, t.id]);
      if (!cur) throw errors.notFound('Product');
      if (b.status !== 'archived' && cur.status === 'archived') {
        if (cur.sku && await row(c, `SELECT 1 FROM products WHERE tenant_id=$1 AND lower(sku)=lower($2) AND status<>'archived' AND id<>$3`, [t.id, cur.sku, id])) throw errors.conflict('SKU now used by another product', 'كود الصنف اتستخدم لصنف تاني، غيّره الأول');
      }
      await c.query(`UPDATE products SET status=$3 WHERE id=$1 AND tenant_id=$2`, [id, t.id, b.status]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'product.status', target: { type: 'product', id, label: cur.name }, before: { status: cur.status }, after: { status: b.status } });
      return { ok: true };
    });
  });

  // ---- photos: upload once, shown everywhere in the store; offered to the UPLINK catalogue when the product has a real barcode
  app.post('/products/:id/images', { preHandler: need('media.manage'), bodyLimit: MAX_IMAGE_BYTES }, async (req) => {
    const { id } = idParam.parse(req.params);
    const primary = String((req.query as any)?.primary || '') === '1';
    const mime = String(req.headers['content-type'] || '').split(';')[0].trim();
    if (!Buffer.isBuffer(req.body)) throw errors.badMedia();
    const t = tenant(req), s = staff(req);
    if (!(await withTenant(t.id, (c) => row(c, `SELECT 1 FROM products WHERE id=$1 AND tenant_id=$2`, [id, t.id])))) throw errors.notFound('Product');
    const img = await storeImage(req.body as Buffer, mime, 'product');
    const mediaId = await withTenant(t.id, async (c) => {
      const dup = await row<any>(c, `SELECT pm.media_id FROM product_media pm JOIN media_assets m ON m.id=pm.media_id WHERE pm.product_id=$1 AND pm.tenant_id=$2 AND m.sha256=$3`, [id, t.id, img.sha256]);
      if (dup) return dup.media_id as string;
      const m = await row<any>(c, `INSERT INTO media_assets(tenant_id, kind, sha256, mime, bytes, width, height, storage_key, variants, is_public, created_by, original_name) VALUES ($1,'product',$2,$3,$4,$5,$6,$7,$8,true,$9,$10) RETURNING id`,
        [t.id, img.sha256, img.mime, img.bytes, img.width, img.height, img.storageKey, JSON.stringify(img.variants), s.id, decodeURIComponent(String(req.headers['x-file-name'] || '')).slice(0, 200) || null]);
      const hadImage = (await row<any>(c, `SELECT image_media_id FROM products WHERE id=$1 AND tenant_id=$2`, [id, t.id]))?.image_media_id;
      const hadGlobalOnly = hadImage && (await row(c, `SELECT 1 FROM product_media WHERE product_id=$1 AND tenant_id=$2 AND media_id=$3 AND source='global'`, [id, t.id, hadImage]));
      // a store's own photo replaces a catalogue photo as the primary one
      await addProductImage(c, t.id, id, m!.id, 'upload', s.id, primary || !hadImage || !!hadGlobalOnly);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'product.image_added', target: { type: 'product', id }, after: { media_id: m!.id, bytes: img.bytes, width: img.width, height: img.height } });
      return m!.id as string;
    });
    const shared = await contributeToGlobal(t.id, id, mediaId, actorOf(req)).catch((e) => { req.log.error(e, 'catalog contribution failed'); return { submitted: [] }; });
    const p = await withTenant(t.id, (c) => productView(c, t.id, id, can(req, 'product.cost')));
    return { ok: true, media_id: mediaId, submitted_to_catalog: shared.submitted, product: p };
  });

  app.put('/products/:id/images/:mediaId/primary', { preHandler: need('media.manage') }, async (req) => {
    const { id, mediaId } = z.object({ id: z.string().uuid(), mediaId: z.string().uuid() }).parse(req.params); const t = tenant(req);
    return withTenant(t.id, async (c) => {
      if (!(await row(c, `SELECT 1 FROM product_media WHERE product_id=$1 AND tenant_id=$2 AND media_id=$3`, [id, t.id, mediaId]))) throw errors.notFound('Image');
      await c.query(`UPDATE products SET image_media_id=$3 WHERE id=$1 AND tenant_id=$2`, [id, t.id, mediaId]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'product.image_primary', target: { type: 'product', id }, after: { media_id: mediaId } });
      return { ok: true };
    });
  });

  app.delete('/products/:id/images/:mediaId', { preHandler: need('media.manage') }, async (req) => {
    const { id, mediaId } = z.object({ id: z.string().uuid(), mediaId: z.string().uuid() }).parse(req.params); const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const r = await row(c, `DELETE FROM product_media WHERE product_id=$1 AND tenant_id=$2 AND media_id=$3 RETURNING media_id`, [id, t.id, mediaId]);
      if (!r) throw errors.notFound('Image');
      const next = await row<any>(c, `SELECT media_id FROM product_media WHERE product_id=$1 AND tenant_id=$2 ORDER BY sort, created_at LIMIT 1`, [id, t.id]);
      await c.query(`UPDATE products SET image_media_id=$3 WHERE id=$1 AND tenant_id=$2 AND image_media_id=$4`, [id, t.id, next?.media_id ?? null, mediaId]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'product.image_removed', target: { type: 'product', id }, before: { media_id: mediaId } });
      return { ok: true };
    });
  });

  // ---- barcode tools
  app.get('/catalog/lookup', { preHandler: need('product.view') }, async (req) => {
    const code = normalizeCode(z.object({ barcode: z.string().min(3).max(40) }).parse(req.query).barcode); const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const local = await row<any>(c, `SELECT p.id, p.name, p.status FROM barcodes b JOIN product_variants v ON v.id=b.variant_id AND v.tenant_id=b.tenant_id JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id WHERE b.tenant_id=$1 AND b.code = ANY($2::text[])`, [t.id, codeVariants(code)]);
      const g = isGtin(code) ? await row<any>(c, `SELECT gp.name, gp.name_en, gp.brand_name, CASE WHEN m.status='active' THEN gp.image_media_id END AS image_media_id FROM global_products gp LEFT JOIN media_assets m ON m.id=gp.image_media_id WHERE gp.barcode = ANY($1::text[]) AND gp.status='approved'`, [codeVariants(code)]) : null;
      return { code, valid_gtin: isGtin(code), local, global: g ? { name: g.name, name_en: g.name_en, brand_name: g.brand_name, image_url: mediaUrl(g.image_media_id, 'md') } : null };
    });
  });

  /** What a scanned code means for this store: a product/pack barcode, a weighed-item scale barcode, or a SKU. */
  app.get('/catalog/scan', { preHandler: need('product.view') }, async (req) => {
    const code = normalizeCode(z.object({ code: z.string().min(1).max(40) }).parse(req.query).code); const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const pick = `p.id AS product_id, p.name, p.kind, p.image_media_id, v.id AS variant_id, v.name AS variant_name, v.price, u.symbol AS unit_symbol, u.allows_decimal`;
      const hit = await row<any>(c, `SELECT ${pick}, pu.factor, pu.price AS pack_price, pun.name AS pack_unit FROM barcodes b JOIN product_variants v ON v.id=b.variant_id AND v.tenant_id=b.tenant_id AND v.status='active'
        JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id AND p.status<>'archived' JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id
        LEFT JOIN product_units pu ON pu.id=b.product_unit_id AND pu.tenant_id=b.tenant_id LEFT JOIN units pun ON pun.id=pu.unit_id AND pun.tenant_id=pu.tenant_id WHERE b.tenant_id=$1 AND b.code = ANY($2::text[]) LIMIT 1`, [t.id, codeVariants(code)]);
      const out = (x: any, extra: any) => ({ code, product_id: x.product_id, variant_id: x.variant_id, name: x.variant_name ? `${x.name} — ${x.variant_name}` : x.name, unit: x.unit_symbol, unit_price: Number(x.price), image_url: mediaUrl(x.image_media_id, 'sm'), ...extra });
      if (hit) {
        if (hit.factor) return out(hit, { match: 'pack', pack_unit: hit.pack_unit, quantity: Number(hit.factor), line_total: hit.pack_price != null ? Number(hit.pack_price) : Math.round(Number(hit.factor) * Number(hit.price) * 100) / 100 });
        return out(hit, { match: 'barcode', quantity: 1, line_total: Number(hit.price) });
      }
      const s = decodeScale(code, scaleConfig(t.settings));
      if (s && t.modules.has('weights')) {
        const w = await row<any>(c, `SELECT ${pick} FROM products p JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id AND v.is_default JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id WHERE p.tenant_id=$1 AND p.scale_plu IN ($2, ltrim($2, '0')) AND p.status<>'archived'`, [t.id, s.plu]);
        if (!w) throw errors.notFound(`Scale item PLU ${s.plu}`);
        const qty = s.mode === 'weight' ? s.value : Number(w.price) > 0 ? Math.round((s.value / Number(w.price)) * 1000) / 1000 : 0;
        return out(w, { match: 'scale', plu: s.plu, quantity: qty, line_total: s.mode === 'price' ? s.value : Math.round(qty * Number(w.price) * 100) / 100 });
      }
      const bySku = await row<any>(c, `SELECT ${pick} FROM products p JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id AND v.is_default JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id WHERE p.tenant_id=$1 AND lower(p.sku)=lower($2) AND p.status<>'archived'`, [t.id, code]);
      if (bySku) return out(bySku, { match: 'sku', quantity: 1, line_total: Number(bySku.price) });
      throw errors.notFound('Nothing matches this code');
    });
  });

  /**
   * A scale label, explained (the barcode and scale wizard): how this store's setting reads it and which product that is; and, when
   * the owner types what is printed on it (the weight or the price), every layout that would read it that way, each with the
   * product its PLU belongs to here. Nothing is saved: the wizard saves the chosen layout through PUT /catalog/settings.
   */
  app.get('/catalog/scale-check', { preHandler: need('product.view') }, async (req) => {
    const f = z.object({ code: z.string().min(1).max(40), weight: z.coerce.number().positive().max(1000).optional(), price: z.coerce.number().positive().max(1e7).optional() }).parse(req.query);
    const code = normalizeCode(f.code); const t = tenant(req);
    const weights = t.modules.has('weights');
    const cfg = scaleConfig(t.settings);
    if (!/^\d{13}$/.test(code) || !isGtin(code)) return { code, label: false, weights, config: cfg, current: null, candidates: [] };
    return withTenant(t.id, async (c) => {
      const byPlu = async (plu: string) => (await row<any>(c, `SELECT p.id, p.name, v.price, u.symbol AS unit, u.allows_decimal FROM products p JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id AND v.is_default
          JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id WHERE p.tenant_id=$1 AND p.scale_plu IN ($2, ltrim($2, '0')) AND p.status<>'archived' LIMIT 1`, [t.id, plu])) || null;
      const shape = (p: any) => (p ? { id: p.id, name: p.name, price: Number(p.price), unit: p.unit, allows_decimal: p.allows_decimal } : null);
      const read = decodeScale(code, { ...cfg, enabled: true });
      const current = read ? { ...read, product: shape(await byPlu(read.plu)) } : null;
      const candidates = [];
      for (const g of guessScale(code, { weight: f.weight, price: f.price })) candidates.push({ ...g, product: shape(await byPlu(g.plu)) });
      // a layout whose PLU is already a product here is almost surely the right one
      candidates.sort((a, b) => Number(!!b.product) - Number(!!a.product));
      return { code, label: true, weights, config: cfg, current, candidates };
    });
  });

  /** The wizard's last step: this product is the one the scale knows by that PLU (it is then sold by weight). */
  app.put('/products/:id/scale-plu', { preHandler: [need('product.manage'), needModule('weights')] }, async (req) => {
    const { id } = idParam.parse(req.params); const t = tenant(req);
    const b = z.object({ plu: z.string().trim().regex(/^\d{1,6}$/) }).parse(req.body);
    const plu = b.plu.replace(/^0+(?=\d)/, '');
    return withTenant(t.id, async (c) => {
      const p = await row<any>(c, `SELECT p.id, p.name, p.scale_plu, p.sold_by_weight, u.allows_decimal FROM products p JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id WHERE p.id=$1 AND p.tenant_id=$2 AND p.status<>'archived' FOR UPDATE OF p`, [id, t.id]);
      if (!p) throw errors.notFound('Product');
      if (!p.allows_decimal) throw errors.validation('This product is sold in whole units', 'الصنف ده بيتباع بالقطعة. غيّر وحدته لكيلو من صفحة الصنف الأول، وبعدين اربطه بالميزان.');
      const other = await row<any>(c, `SELECT name FROM products WHERE tenant_id=$1 AND scale_plu IN ($2, lpad($2, 5, '0'), lpad($2, 6, '0')) AND status<>'archived' AND id<>$3`, [t.id, plu, id]);
      if (other) throw errors.conflict(`PLU ${plu} belongs to another product`, `كود الميزان ده متسجّل على صنف تاني: «${other.name}».`);
      await c.query(`UPDATE products SET scale_plu=$3, sold_by_weight=true, updated_at=now() WHERE id=$1 AND tenant_id=$2`, [id, t.id, plu]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'product.scale_plu', target: { type: 'product', id, label: p.name }, before: { scale_plu: p.scale_plu, sold_by_weight: p.sold_by_weight }, after: { scale_plu: plu, sold_by_weight: true } });
      return { id, name: p.name, scale_plu: plu };
    });
  });

  app.post('/catalog/internal-barcode', { preHandler: need('product.manage') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({ code: await newInternalBarcode(c, t.id) }));
  });

  // ---- import / export (CSV, Arabic or English headers)
  const HEADERS: Record<string, string[]> = {
    name: ['name', 'الاسم', 'اسم الصنف', 'المنتج'], name_en: ['name_en', 'english name', 'الاسم بالإنجليزي', 'الاسم الإنجليزي'], barcode: ['barcode', 'الباركود'], sku: ['sku', 'الكود', 'كود الصنف'],
    price: ['price', 'السعر', 'سعر البيع'], cost: ['cost', 'التكلفة', 'سعر التكلفة'], wholesale_price: ['wholesale_price', 'سعر الجملة'], category: ['category', 'التصنيف', 'القسم'],
    brand: ['brand', 'الماركة'], unit: ['unit', 'الوحدة'], kind: ['kind', 'النوع'], status: ['status', 'الحالة'],
  };
  app.post('/products/import', { preHandler: need('product.manage') }, async (req) => {
    const dry = String((req.query as any)?.dry_run || '1') !== '0';
    const text = typeof req.body === 'string' ? req.body : String((req.body as any)?.csv || '');
    const table = parseCsv(text);
    if (table.length < 2) throw errors.validation('The file has no rows', 'الملف فاضي أو من غير صفوف');
    if (table.length > 5001) throw errors.validation('Up to 5000 rows per file', 'الحد 5000 صف في الملف الواحد');
    const head = table[0].map((h) => h.trim().toLowerCase());
    const col: Record<string, number> = {};
    for (const [k, aliases] of Object.entries(HEADERS)) { const i = head.findIndex((h) => aliases.includes(h)); if (i >= 0) col[k] = i; }
    if (col.name === undefined || col.price === undefined) throw errors.validation('Columns "name" and "price" are required', 'لازم عمود «الاسم» وعمود «السعر»');
    const t = tenant(req), ctx = ctxOf(req);
    return withTenant(t.id, async (c) => {
      const units = await rows<any>(c, `SELECT id, code, name, symbol FROM units WHERE tenant_id=$1`, [t.id]);
      const piece = units.find((u) => u.code === 'piece') || units[0];
      const service = units.find((u) => u.code === 'service') || piece;
      const catCache = new Map<string, string>(); const brandCache = new Map<string, string>();
      const getCat = async (name: string) => {
        const k = name.toLowerCase(); if (catCache.has(k)) return catCache.get(k)!;
        let r = await row<any>(c, `SELECT id FROM categories WHERE tenant_id=$1 AND lower(name)=$2 LIMIT 1`, [t.id, k]);
        if (!r && !dry) r = await row<any>(c, `INSERT INTO categories(tenant_id, name) VALUES ($1,$2) RETURNING id`, [t.id, name]);
        catCache.set(k, r?.id ?? 'new'); return r?.id ?? 'new';
      };
      const getBrand = async (name: string) => {
        const k = name.toLowerCase(); if (brandCache.has(k)) return brandCache.get(k)!;
        let r = await row<any>(c, `SELECT id FROM brands WHERE tenant_id=$1 AND lower(name)=$2`, [t.id, k]);
        if (!r && !dry) r = await row<any>(c, `INSERT INTO brands(tenant_id, name) VALUES ($1,$2) RETURNING id`, [t.id, name]);
        brandCache.set(k, r?.id ?? 'new'); return r?.id ?? 'new';
      };
      const result = { created: 0, updated: 0, errors: [] as { row: number; message: string }[], preview: [] as any[] };
      const seen = new Set<string>();
      for (let i = 1; i < table.length; i++) {
        const r = table[i]; const get = (k: string) => (col[k] !== undefined ? (r[col[k]] ?? '').trim() : '');
        const rowNo = i + 1;
        try {
          const name = get('name'); const price = Number(get('price').replace(/,/g, ''));
          if (!name) throw new Error('الاسم فاضي');
          if (!Number.isFinite(price) || price < 0) throw new Error('السعر غير صحيح');
          const barcode = normalizeCode(get('barcode')); const sku = get('sku');
          const key = barcode || sku.toLowerCase();
          if (key && seen.has(key)) throw new Error('مكرر في نفس الملف'); if (key) seen.add(key);
          const cost = get('cost') ? Number(get('cost').replace(/,/g, '')) : null;
          if (cost !== null && (!Number.isFinite(cost) || cost < 0)) throw new Error('التكلفة غير صحيحة');
          const kindRaw = get('kind').toLowerCase(); const kind = ['service', 'خدمة'].includes(kindRaw) ? 'service' : 'product';
          const unitRaw = get('unit').toLowerCase();
          const unit = unitRaw ? units.find((u) => [u.code, u.name.toLowerCase(), (u.symbol || '').toLowerCase()].includes(unitRaw)) : kind === 'service' ? service : piece;
          if (!unit) throw new Error(`الوحدة «${get('unit')}» غير موجودة`);
          const existing = barcode ? await row<any>(c, `SELECT v.product_id, v.id AS variant_id FROM barcodes b JOIN product_variants v ON v.id=b.variant_id AND v.tenant_id=b.tenant_id WHERE b.tenant_id=$1 AND b.code=$2`, [t.id, barcode])
            : sku ? await row<any>(c, `SELECT p.id AS product_id, v.id AS variant_id FROM products p JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id AND v.is_default WHERE p.tenant_id=$1 AND lower(p.sku)=lower($2) AND p.status<>'archived'`, [t.id, sku]) : null;
          const category = get('category') ? await getCat(get('category')) : null;
          const brand = get('brand') ? await getBrand(get('brand')) : null;
          if (result.preview.length < 20) result.preview.push({ row: rowNo, action: existing ? 'update' : 'create', name, barcode: barcode || null, price });
          if (existing) {
            result.updated++;
            if (dry) continue;
            await c.query(`UPDATE products SET name=$3, name_en=coalesce(nullif($4,''), name_en), category_id=coalesce($5, category_id), brand_id=coalesce($6, brand_id) WHERE id=$1 AND tenant_id=$2`, [existing.product_id, t.id, name, get('name_en'), category, brand]);
            const v = await row<any>(c, `SELECT price, cost FROM product_variants WHERE id=$1 AND tenant_id=$2`, [existing.variant_id, t.id]);
            if (ctx.canPrice && Number(v.price) !== price) {
              await c.query(`UPDATE product_variants SET price=$3, price_changed_at=now() WHERE id=$1 AND tenant_id=$2`, [existing.variant_id, t.id, price]);
              await c.query(`INSERT INTO price_changes(tenant_id, variant_id, field, old_value, new_value, changed_by) VALUES ($1,$2,'price',$3,$4,$5)`, [t.id, existing.variant_id, v.price, price, ctx.userId]);
            }
            if (ctx.canCost && cost !== null && Number(v.cost ?? -1) !== cost) {
              await c.query(`UPDATE product_variants SET cost=$3 WHERE id=$1 AND tenant_id=$2`, [existing.variant_id, t.id, cost]);
              await c.query(`INSERT INTO price_changes(tenant_id, variant_id, field, old_value, new_value, changed_by) VALUES ($1,$2,'cost',$3,$4,$5)`, [t.id, existing.variant_id, v.cost, cost, ctx.userId]);
            }
          } else {
            result.created++;
            if (dry) continue;
            await writeProduct(c, { ...ctx, actor: { ...ctx.actor, label: `${ctx.actor.label} (import)` } }, {
              kind, name, name_en: get('name_en') || null, sku: sku || null, category_id: category, brand_id: brand, base_unit_id: unit.id,
              track_inventory: kind === 'product', sold_by_weight: false, track_expiry: false, serial_kind: 'none', status: 'active',
              variants: [{ price, cost, wholesale_price: get('wholesale_price') && t.modules.has('wholesale') ? Number(get('wholesale_price')) : null, barcodes: barcode ? [barcode] : [] }],
            });
          }
        } catch (e: any) {
          result.errors.push({ row: rowNo, message: e.messageAr || e.message });
          if (!dry) throw Object.assign(errors.validation(`Row ${rowNo}: ${e.message}`, `الصف ${rowNo}: ${e.messageAr || e.message}`), { details: result });
        }
      }
      if (!dry) await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'product.imported', after: { created: result.created, updated: result.updated } });
      return { dry_run: dry, ...result };
    });
  });

  app.get('/products/export.csv', { preHandler: need('product.view') }, async (req, reply) => {
    const t = tenant(req); const withCost = can(req, 'product.cost');
    const csv = await withTenant(t.id, async (c) => {
      const items = await rows<any>(c, `SELECT p.name, p.name_en, p.sku, p.kind, p.status, cat.name AS category, b.name AS brand, u.code AS unit, v.name AS variant, v.price, v.cost, v.wholesale_price,
          (SELECT code FROM barcodes bc WHERE bc.variant_id=v.id AND bc.tenant_id=v.tenant_id AND bc.product_unit_id IS NULL ORDER BY bc.created_at LIMIT 1) AS barcode
        FROM products p JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id AND v.status='active' JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id
        LEFT JOIN categories cat ON cat.id=p.category_id AND cat.tenant_id=p.tenant_id LEFT JOIN brands b ON b.id=p.brand_id AND b.tenant_id=p.tenant_id
        WHERE p.tenant_id=$1 AND p.status<>'archived' ORDER BY p.name, v.sort LIMIT 50000`, [t.id]);
      const cols = ['name', 'name_en', 'variant', 'barcode', 'sku', 'price', ...(withCost ? ['cost'] : []), 'wholesale_price', 'category', 'brand', 'unit', 'kind', 'status'];
      return [cols.join(','), ...items.map((x) => cols.map((k) => csvCell(x[k])).join(','))].join('\n');
    });
    reply.header('Content-Type', 'text/csv; charset=utf-8').header('Content-Disposition', `attachment; filename="products-${t.slug}.csv"`);
    return '﻿' + csv;
  });

  // ---- shelf labels & barcode stickers
  app.get('/labels/pending', { preHandler: [need('product.view'), needModule('labels')] }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, (c) => rows(c, `SELECT v.id AS variant_id, p.name, v.name AS variant_name, v.price, v.price_changed_at, v.label_printed_at FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
      WHERE v.tenant_id=$1 AND v.status='active' AND p.status='active' AND p.kind='product' AND v.price_changed_at IS NOT NULL AND (v.label_printed_at IS NULL OR v.label_printed_at < v.price_changed_at) ORDER BY v.price_changed_at DESC LIMIT 500`, [t.id]));
  });
  app.post('/labels/items', { preHandler: [need('product.view'), needModule('labels')] }, async (req) => {
    const b = z.object({ variant_ids: z.array(z.string().uuid()).min(1).max(500) }).parse(req.body); const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const items = await rows<any>(c, `SELECT v.id AS variant_id, p.name, v.name AS variant_name, v.price, v.sku, p.sku AS product_sku, u.symbol AS unit, p.sold_by_weight,
          (SELECT code FROM barcodes bc WHERE bc.variant_id=v.id AND bc.tenant_id=v.tenant_id AND bc.product_unit_id IS NULL ORDER BY (bc.kind='gtin') DESC, bc.created_at LIMIT 1) AS barcode
        FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id
        WHERE v.tenant_id=$1 AND v.id = ANY($2::uuid[])`, [t.id, b.variant_ids]);
      return { currency: t.currency, store: t.name, items };
    });
  });
  app.post('/labels/printed', { preHandler: [need('product.view'), needModule('labels')] }, async (req) => {
    const b = z.object({ variant_ids: z.array(z.string().uuid()).min(1).max(500) }).parse(req.body); const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const r = await c.query(`UPDATE product_variants SET label_printed_at=now() WHERE tenant_id=$1 AND id = ANY($2::uuid[])`, [t.id, b.variant_ids]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'labels.printed', after: { count: r.rowCount } });
      return { ok: true, count: r.rowCount };
    });
  });
}
