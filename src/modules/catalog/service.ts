import { PoolClient } from 'pg';
import { asPlatform, row, rows, pq } from '../../platform/db';
import { errors, ApiError } from '../../platform/errors';
import { auditIn, platformAuditIn, Actor } from '../../platform/audit';
import { mediaUrl } from '../../platform/media';
import { UNIT_DEFS, unitDef } from '../../catalog/units';
import { BusinessTemplate } from '../../catalog/templates';
import { isGtin, normalizeCode, internalEan13, DEFAULT_SCALE, ScaleConfig } from './codes';

/* ------------------------------------------------------------------ seeding */

/** Units, tax rates and starter categories for a store; idempotent (safe to run on existing stores). */
export async function seedCatalog(c: PoolClient, tenantId: string, tpl: Pick<BusinessTemplate, 'units' | 'categories'>) {
  const codes = Array.from(new Set(['piece', ...tpl.units]));
  let sort = 0;
  for (const code of codes) {
    const u = unitDef(code);
    if (!u) continue;
    await c.query(`INSERT INTO units(tenant_id, code, name, name_en, symbol, kind, allows_decimal, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (tenant_id, lower(code)) DO NOTHING`,
      [tenantId, u.code, u.ar, u.en, u.symbol, u.kind, u.decimal, sort++]);
  }
  if (!(await row(c, `SELECT 1 FROM tax_rates WHERE tenant_id=$1`, [tenantId]))) {
    await c.query(`INSERT INTO tax_rates(tenant_id, name, rate, is_default) VALUES ($1,'ضريبة القيمة المضافة',14,true), ($1,'معفى من الضريبة',0,false)`, [tenantId]);
  }
  if (!(await row(c, `SELECT 1 FROM categories WHERE tenant_id=$1`, [tenantId]))) {
    let i = 0;
    for (const name of tpl.categories) await c.query(`INSERT INTO categories(tenant_id, name, sort) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [tenantId, name, i++]);
  }
}
/** Stores created before M2 get their catalogue basics once. */
export async function seedExistingStores(templates: (code: string) => BusinessTemplate | undefined) {
  const list = await pq<any>(`SELECT t.id, t.business_template FROM tenants t WHERE NOT EXISTS (SELECT 1 FROM units u WHERE u.tenant_id=t.id)`);
  for (const t of list) {
    const tpl = templates(t.business_template);
    await asPlatform((c) => seedCatalog(c, t.id, { units: tpl?.units || UNIT_DEFS.map((u) => u.code), categories: tpl?.categories || [] }));
  }
  return list.length;
}

/** Atomic per-store counter (SKU numbers now; invoices later). */
export async function nextCounter(c: PoolClient, tenantId: string, key: string): Promise<number> {
  const r = await row<any>(c, `INSERT INTO tenant_counters(tenant_id, key, value) VALUES ($1,$2,1) ON CONFLICT (tenant_id, key) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [tenantId, key]);
  return Number(r.value);
}
export async function newInternalBarcode(c: PoolClient, tenantId: string): Promise<string> {
  for (let i = 0; i < 5; i++) {
    const code = internalEan13(await nextCounter(c, tenantId, 'internal_barcode'));
    if (!(await row(c, `SELECT 1 FROM barcodes WHERE tenant_id=$1 AND code=$2`, [tenantId, code]))) return code;
  }
  throw errors.conflict('Could not allocate an internal barcode');
}

export function scaleConfig(settings: any): ScaleConfig { return { ...DEFAULT_SCALE, ...(settings?.scale || {}) }; }
export function shareGlobal(settings: any): boolean { return settings?.share_global !== false; }

/* ------------------------------------------------------------------ product write */

export type VariantIn = { id?: string | null; name?: string | null; options?: Record<string, string>; sku?: string | null; price: number; cost?: number | null; wholesale_price?: number | null; barcodes?: string[] };
export type UnitIn = { unit_id: string; factor: number; price?: number | null; barcode?: string | null; for_sale?: boolean; for_purchase?: boolean };
export type ProductIn = {
  kind: 'product' | 'service'; name: string; name_en?: string | null; description?: string | null; sku?: string | null;
  category_id?: string | null; brand_id?: string | null; base_unit_id: string; tax_rate_id?: string | null;
  track_inventory: boolean; sold_by_weight: boolean; scale_plu?: string | null; track_expiry: boolean; serial_kind: 'none' | 'serial' | 'imei';
  warranty_months?: number | null; duration_minutes?: number | null; status: 'active' | 'draft' | 'archived';
  attributes?: Record<string, any>; variant_options?: { name: string; values: string[] }[];
  variants: VariantIn[]; units?: UnitIn[];
};
export type WriteCtx = { tenantId: string; userId: string; modules: Set<string>; canPrice: boolean; canCost: boolean; settings: any; actor: Actor };

function need(ctx: WriteCtx, mod: string) { if (!ctx.modules.has(mod)) throw errors.moduleOff(mod); }

/** Validates the product against the store's switched-on modules and custom fields; normalises behaviour flags. */
function normalise(ctx: WriteCtx, p: ProductIn): ProductIn {
  const out: ProductIn = { ...p, variant_options: p.variant_options || [], units: p.units || [], attributes: p.attributes || {} };
  if (out.kind === 'service') {
    need(ctx, 'services');
    Object.assign(out, { track_inventory: false, sold_by_weight: false, scale_plu: null, track_expiry: false, serial_kind: 'none' });
  } else out.duration_minutes = null;
  if (out.sold_by_weight || out.scale_plu) need(ctx, 'weights');
  if (!out.sold_by_weight) out.scale_plu = null;
  if (out.scale_plu && !/^\d{1,6}$/.test(out.scale_plu)) throw errors.validation('Scale PLU must be digits', 'كود الميزان أرقام فقط');
  if (out.track_expiry) need(ctx, 'batches_expiry');
  if (out.serial_kind !== 'none') need(ctx, 'serials');
  if (out.variants.length > 1 || out.variant_options!.length) need(ctx, 'variants');
  if (out.variants.some((v) => v.wholesale_price != null)) need(ctx, 'wholesale');
  if (!out.variants.length) throw errors.validation('At least one variant is required', 'لازم سعر واحد على الأقل');
  // custom fields defined by the store
  const defs: any[] = ctx.settings?.product_fields || [];
  const attrs: Record<string, any> = {};
  for (const d of defs) {
    const v = out.attributes![d.key];
    if (v === undefined || v === null || v === '') { if (d.required) throw errors.validation(`Field ${d.key} is required`, `الحقل «${d.label}» مطلوب`); continue; }
    if (d.type === 'number' && !Number.isFinite(Number(v))) throw errors.validation(`Field ${d.key} must be a number`, `الحقل «${d.label}» لازم يكون رقم`);
    if (d.type === 'select' && !(d.options || []).includes(v)) throw errors.validation(`Field ${d.key} has an unknown option`, `اختيار غير معروف في «${d.label}»`);
    attrs[d.key] = d.type === 'number' ? Number(v) : d.type === 'boolean' ? !!v : String(v).slice(0, 500);
  }
  out.attributes = attrs;
  return out;
}

async function assertRefs(c: PoolClient, tenantId: string, p: ProductIn) {
  const check = async (table: string, id: string | null | undefined, ar: string) => {
    if (id && !(await row(c, `SELECT 1 FROM ${table} WHERE id=$1 AND tenant_id=$2`, [id, tenantId]))) throw errors.validation(`Unknown ${table}`, `${ar} غير موجود`);
  };
  await check('categories', p.category_id, 'التصنيف');
  await check('brands', p.brand_id, 'الماركة');
  await check('units', p.base_unit_id, 'الوحدة');
  await check('tax_rates', p.tax_rate_id, 'نوع الضريبة');
  for (const u of p.units || []) await check('units', u.unit_id, 'الوحدة');
}

async function claimBarcode(c: PoolClient, tenantId: string, code: string, variantId: string, productUnitId: string | null) {
  const clash = await row<any>(c, `SELECT b.variant_id, p.name FROM barcodes b JOIN product_variants v ON v.id=b.variant_id AND v.tenant_id=b.tenant_id JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id WHERE b.tenant_id=$1 AND b.code=$2`, [tenantId, code]);
  if (clash && clash.variant_id !== variantId) throw new ApiError(409, 'barcode_taken', `Barcode ${code} belongs to another product`, `الباركود ${code} مستخدم مع «${clash.name}»`, { code, product: clash.name });
  await c.query(`INSERT INTO barcodes(tenant_id, variant_id, product_unit_id, code, kind) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (tenant_id, code) DO UPDATE SET product_unit_id=EXCLUDED.product_unit_id`,
    [tenantId, variantId, productUnitId, code, code.startsWith('200') && code.length === 13 ? 'internal' : isGtin(code) ? 'gtin' : 'other']);
}

/** Creates or updates a product with its variants, packaging units and barcodes in one store transaction. */
export async function writeProduct(c: PoolClient, ctx: WriteCtx, input: ProductIn, productId?: string): Promise<string> {
  const p = normalise(ctx, input);
  await assertRefs(c, ctx.tenantId, p);
  const before = productId ? await row<any>(c, `SELECT * FROM products WHERE id=$1 AND tenant_id=$2 FOR UPDATE`, [productId, ctx.tenantId]) : null;
  if (productId && !before) throw errors.notFound('Product');
  let sku = p.sku?.trim() || before?.sku || null;
  if (!sku) sku = `P-${String(await nextCounter(c, ctx.tenantId, 'product_sku')).padStart(6, '0')}`;
  if (await row(c, `SELECT 1 FROM products WHERE tenant_id=$1 AND lower(sku)=lower($2) AND status <> 'archived' AND id <> coalesce($3::uuid, '00000000-0000-0000-0000-000000000000')`, [ctx.tenantId, sku, productId ?? null])) throw errors.conflict('SKU is used by another product', 'كود الصنف (SKU) مستخدم لصنف آخر');
  if (p.scale_plu && await row(c, `SELECT 1 FROM products WHERE tenant_id=$1 AND scale_plu=$2 AND status <> 'archived' AND id <> coalesce($3::uuid, '00000000-0000-0000-0000-000000000000')`, [ctx.tenantId, p.scale_plu, productId ?? null])) throw errors.conflict('Scale PLU is used by another product', 'كود الميزان مستخدم لصنف آخر');

  const cols = [p.kind, p.name.trim(), p.name_en ?? null, p.description ?? null, sku, p.category_id ?? null, p.brand_id ?? null, p.base_unit_id, p.tax_rate_id ?? null,
    p.track_inventory, p.sold_by_weight, p.scale_plu ?? null, p.track_expiry, p.serial_kind, p.warranty_months ?? null, p.duration_minutes ?? null, p.status,
    JSON.stringify(p.variant_options), JSON.stringify(p.attributes)];
  let id = productId;
  if (!id) {
    id = (await row<any>(c, `INSERT INTO products(tenant_id, kind, name, name_en, description, sku, category_id, brand_id, base_unit_id, tax_rate_id, track_inventory, sold_by_weight, scale_plu, track_expiry, serial_kind, warranty_months, duration_minutes, status, variant_options, attributes, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING id`, [ctx.tenantId, ...cols, ctx.userId]))!.id;
  } else {
    await c.query(`UPDATE products SET kind=$3, name=$4, name_en=$5, description=$6, sku=$7, category_id=$8, brand_id=$9, base_unit_id=$10, tax_rate_id=$11, track_inventory=$12, sold_by_weight=$13, scale_plu=$14, track_expiry=$15, serial_kind=$16, warranty_months=$17, duration_minutes=$18, status=$19, variant_options=$20, attributes=$21 WHERE id=$1 AND tenant_id=$2`,
      [id, ctx.tenantId, ...cols]);
  }

  // ---- variants: update by id, create new, archive the ones left out (history in sales/stock keeps pointing at them)
  const existing = await rows<any>(c, `SELECT * FROM product_variants WHERE product_id=$1 AND tenant_id=$2 AND status='active'`, [id, ctx.tenantId]);
  await c.query(`UPDATE product_variants SET is_default=false WHERE product_id=$1 AND tenant_id=$2 AND is_default`, [id, ctx.tenantId]);
  const keep = new Set<string>();
  let idx = 0;
  for (const v of p.variants) {
    const cur = v.id ? existing.find((e) => e.id === v.id) : null;
    if (v.id && !cur) throw errors.validation('Unknown variant', 'نسخة غير موجودة لهذا الصنف');
    const isDefault = idx === 0;
    const vsku = v.sku?.trim() || (p.variants.length > 1 ? `${sku}-${idx + 1}` : null);
    const price = cur && !ctx.canPrice ? Number(cur.price) : v.price;
    const cost = ctx.canCost ? v.cost ?? null : cur?.cost ?? null;
    const wholesale = cur && !ctx.canPrice ? cur.wholesale_price : v.wholesale_price ?? null;
    let vid: string;
    if (cur) {
      vid = cur.id;
      await c.query(`UPDATE product_variants SET name=$3, options=$4, sku=$5, price=$6, cost=$7, wholesale_price=$8, is_default=false, sort=$9 WHERE id=$1 AND tenant_id=$2`, [vid, ctx.tenantId, v.name ?? null, JSON.stringify(v.options || {}), vsku, price, cost, wholesale, idx]);
      for (const [field, oldV, newV] of [['price', cur.price, price], ['cost', cur.cost, cost], ['wholesale_price', cur.wholesale_price, wholesale]] as const) {
        if (Number(oldV ?? -1) !== Number(newV ?? -1)) {
          await c.query(`INSERT INTO price_changes(tenant_id, variant_id, field, old_value, new_value, changed_by) VALUES ($1,$2,$3,$4,$5,$6)`, [ctx.tenantId, vid, field, oldV, newV, ctx.userId]);
          if (field === 'price') await c.query(`UPDATE product_variants SET price_changed_at=now() WHERE id=$1 AND tenant_id=$2`, [vid, ctx.tenantId]);
        }
      }
    } else {
      vid = (await row<any>(c, `INSERT INTO product_variants(tenant_id, product_id, name, options, sku, price, cost, wholesale_price, sort, price_changed_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,now()) RETURNING id`,
        [ctx.tenantId, id, v.name ?? null, JSON.stringify(v.options || {}), vsku, v.price, cost, wholesale, idx]))!.id;
    }
    keep.add(vid);
    // barcodes of this variant (pack barcodes are handled with the units below)
    const codes = Array.from(new Set((v.barcodes || []).map(normalizeCode).filter(Boolean)));
    for (const code of codes) { if (code.length > 40) throw errors.validation('Barcode too long', 'الباركود أطول من المسموح'); await claimBarcode(c, ctx.tenantId, code, vid, null); }
    await c.query(`DELETE FROM barcodes WHERE tenant_id=$1 AND variant_id=$2 AND product_unit_id IS NULL AND NOT (code = ANY($3::text[]))`, [ctx.tenantId, vid, codes]);
    if (isDefault) await c.query(`UPDATE product_variants SET is_default=true WHERE id=$1 AND tenant_id=$2`, [vid, ctx.tenantId]);
    idx++;
  }
  for (const e of existing) if (!keep.has(e.id)) {
    await c.query(`UPDATE product_variants SET status='archived', is_default=false WHERE id=$1 AND tenant_id=$2`, [e.id, ctx.tenantId]);
    await c.query(`DELETE FROM barcodes WHERE tenant_id=$1 AND variant_id=$2`, [ctx.tenantId, e.id]);
  }
  const defaultVariant = (await row<any>(c, `SELECT id FROM product_variants WHERE product_id=$1 AND tenant_id=$2 AND is_default`, [id, ctx.tenantId]))!.id;

  // ---- packaging units (carton = 24 pieces …)
  const unitIds = (p.units || []).map((u) => u.unit_id);
  if (unitIds.includes(p.base_unit_id)) throw errors.validation('A pack cannot use the base unit', 'وحدة التعبئة لازم تختلف عن الوحدة الأساسية');
  if (new Set(unitIds).size !== unitIds.length) throw errors.validation('Duplicate pack unit', 'وحدة تعبئة مكررة');
  await c.query(`DELETE FROM product_units WHERE tenant_id=$1 AND product_id=$2 AND NOT (unit_id = ANY($3::uuid[]))`, [ctx.tenantId, id, unitIds]);
  for (const u of p.units || []) {
    const pu = await row<any>(c, `INSERT INTO product_units(tenant_id, product_id, unit_id, factor, price, for_sale, for_purchase) VALUES ($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT (product_id, unit_id) DO UPDATE SET factor=EXCLUDED.factor, price=EXCLUDED.price, for_sale=EXCLUDED.for_sale, for_purchase=EXCLUDED.for_purchase RETURNING id`,
      [ctx.tenantId, id, u.unit_id, u.factor, u.price ?? null, u.for_sale ?? true, u.for_purchase ?? true]);
    await c.query(`DELETE FROM barcodes WHERE tenant_id=$1 AND product_unit_id=$2 AND code <> coalesce($3, '')`, [ctx.tenantId, pu!.id, u.barcode ? normalizeCode(u.barcode) : null]);
    if (u.barcode) await claimBarcode(c, ctx.tenantId, normalizeCode(u.barcode), defaultVariant, pu!.id);
  }

  // ---- no photo yet? use the approved UPLINK catalogue photo for the same barcode
  await attachGlobalImage(c, ctx.tenantId, id!);
  const after = await row<any>(c, `SELECT name, sku, status, kind, category_id FROM products WHERE id=$1`, [id]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: productId ? 'product.updated' : 'product.created', target: { type: 'product', id: id!, label: p.name }, before: before ? { name: before.name, sku: before.sku, status: before.status, kind: before.kind } : null, after: { ...after, variants: p.variants.length } });
  return id!;
}

/* ------------------------------------------------------------------ read models */

export async function productView(c: PoolClient, tenantId: string, id: string, canCost: boolean) {
  const p = await row<any>(c, `SELECT p.*, cat.name AS category_name, b.name AS brand_name, u.name AS unit_name, u.symbol AS unit_symbol, u.allows_decimal AS unit_decimal
    FROM products p LEFT JOIN categories cat ON cat.id=p.category_id AND cat.tenant_id=p.tenant_id LEFT JOIN brands b ON b.id=p.brand_id AND b.tenant_id=p.tenant_id JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id
    WHERE p.id=$1 AND p.tenant_id=$2`, [id, tenantId]);
  if (!p) return null;
  const variants = await rows<any>(c, `SELECT v.id, v.name, v.options, v.sku, v.price, v.cost, v.wholesale_price, v.is_default, v.image_media_id, v.price_changed_at, v.label_printed_at,
      coalesce((SELECT array_agg(code ORDER BY created_at) FROM barcodes b WHERE b.variant_id=v.id AND b.tenant_id=v.tenant_id AND b.product_unit_id IS NULL), '{}') AS barcodes
    FROM product_variants v WHERE v.product_id=$1 AND v.tenant_id=$2 AND v.status='active' ORDER BY v.sort`, [id, tenantId]);
  const units = await rows<any>(c, `SELECT pu.id, pu.unit_id, u.name AS unit_name, pu.factor, pu.price, pu.for_sale, pu.for_purchase, (SELECT code FROM barcodes b WHERE b.product_unit_id=pu.id AND b.tenant_id=pu.tenant_id LIMIT 1) AS barcode
    FROM product_units pu JOIN units u ON u.id=pu.unit_id AND u.tenant_id=pu.tenant_id WHERE pu.product_id=$1 AND pu.tenant_id=$2 ORDER BY pu.factor`, [id, tenantId]);
  const media = await rows<any>(c, `SELECT pm.media_id, pm.source, pm.sort, pm.variant_id FROM product_media pm WHERE pm.product_id=$1 AND pm.tenant_id=$2 ORDER BY pm.sort, pm.created_at`, [id, tenantId]);
  const prices = await rows<any>(c, `SELECT pc.field, pc.old_value, pc.new_value, pc.at, pc.variant_id, coalesce(us.name, 'UPLINKO') AS by FROM price_changes pc LEFT JOIN users us ON us.id=pc.changed_by AND us.tenant_id=pc.tenant_id
    WHERE pc.tenant_id=$1 AND pc.variant_id = ANY($2::uuid[]) ${canCost ? '' : `AND pc.field <> 'cost'`} ORDER BY pc.at DESC LIMIT 15`, [tenantId, variants.map((v) => v.id)]);
  const strip = (v: any) => (canCost ? v : { ...v, cost: undefined });
  return {
    ...p,
    image_url: mediaUrl(p.image_media_id, 'md'), image_lg: mediaUrl(p.image_media_id, 'lg'),
    variants: variants.map((v) => strip({ ...v, image_url: mediaUrl(v.image_media_id, 'sm') })),
    units, media: media.map((m) => ({ ...m, url: mediaUrl(m.media_id, 'md'), thumb: mediaUrl(m.media_id, 'sm'), primary: m.media_id === p.image_media_id })),
    price_history: prices,
  };
}

/* ------------------------------------------------------------------ photos */

/** Attaches a stored image to a product (and makes it primary when the product has none). */
export async function addProductImage(c: PoolClient, tenantId: string, productId: string, mediaId: string, source: 'upload' | 'global', userId: string | null, makePrimary: boolean) {
  const n = (await row<any>(c, `SELECT count(*)::int AS n FROM product_media WHERE product_id=$1 AND tenant_id=$2`, [productId, tenantId]))!.n;
  await c.query(`INSERT INTO product_media(tenant_id, product_id, media_id, source, sort, created_by) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (product_id, media_id) DO NOTHING`, [tenantId, productId, mediaId, source, n, userId]);
  if (makePrimary) await c.query(`UPDATE products SET image_media_id=$3 WHERE id=$1 AND tenant_id=$2`, [productId, tenantId, mediaId]);
  else await c.query(`UPDATE products SET image_media_id=$3 WHERE id=$1 AND tenant_id=$2 AND image_media_id IS NULL`, [productId, tenantId, mediaId]);
}

/** GTIN barcodes of a product (the only codes the shared catalogue ever uses). */
export async function productGtins(c: PoolClient, tenantId: string, productId: string): Promise<string[]> {
  const r = await rows<any>(c, `SELECT DISTINCT b.code FROM barcodes b JOIN product_variants v ON v.id=b.variant_id AND v.tenant_id=b.tenant_id WHERE v.product_id=$1 AND b.tenant_id=$2 AND b.kind='gtin' AND b.product_unit_id IS NULL`, [productId, tenantId]);
  return r.map((x) => x.code);
}

/** If the product has no photo and the UPLINK catalogue has an approved one for its barcode, use it. */
export async function attachGlobalImage(c: PoolClient, tenantId: string, productId: string): Promise<boolean> {
  const p = await row<any>(c, `SELECT image_media_id FROM products WHERE id=$1 AND tenant_id=$2`, [productId, tenantId]);
  if (!p || p.image_media_id) return false;
  const codes = await productGtins(c, tenantId, productId);
  if (!codes.length) return false;
  const g = await row<any>(c, `SELECT gp.image_media_id FROM global_products gp JOIN media_assets m ON m.id=gp.image_media_id WHERE gp.barcode = ANY($1::text[]) AND gp.status='approved' AND m.status='active' LIMIT 1`, [codes]);
  if (!g) return false;
  await addProductImage(c, tenantId, productId, g.image_media_id, 'global', null, true);
  return true;
}

/**
 * A store photographed a product that carries a real barcode: offer NAME + PHOTO (never price or stock) to the
 * UPLINK catalogue. The media row is duplicated as a platform-global record pointing at the same file on disk.
 * Runs on the platform connection; the contributing store is only visible to UPLINK staff.
 */
export async function contributeToGlobal(tenantId: string, productId: string, tenantMediaId: string, actor: Actor): Promise<{ submitted: string[] }> {
  return asPlatform(async (c) => {
    const t = await row<any>(c, `SELECT settings FROM tenants WHERE id=$1`, [tenantId]);
    if (!shareGlobal(t?.settings)) return { submitted: [] };
    const p = await row<any>(c, `SELECT p.name, p.name_en, b.name AS brand FROM products p LEFT JOIN brands b ON b.id=p.brand_id AND b.tenant_id=p.tenant_id WHERE p.id=$1 AND p.tenant_id=$2`, [productId, tenantId]);
    const m = await row<any>(c, `SELECT * FROM media_assets WHERE id=$1 AND tenant_id=$2`, [tenantMediaId, tenantId]);
    if (!p || !m) return { submitted: [] };
    const codes = await productGtins(c, tenantId, productId);
    const submitted: string[] = [];
    for (const code of codes) {
      const g = await row<any>(c, `SELECT gp.id, gp.image_media_id, m.status AS media_status FROM global_products gp LEFT JOIN media_assets m ON m.id=gp.image_media_id WHERE gp.barcode=$1`, [code]);
      if (g?.image_media_id && g.media_status === 'active') continue; // catalogue already has a photo for this barcode
      if (await row(c, `SELECT 1 FROM global_contributions WHERE barcode=$1 AND tenant_id=$2 AND status='pending'`, [code, tenantId])) continue;
      const gm = await row<any>(c, `INSERT INTO media_assets(tenant_id, kind, sha256, mime, bytes, width, height, storage_key, variants, is_public, status, original_name)
        VALUES (NULL,'product',$1,$2,$3,$4,$5,$6,$7,true,'pending',$8) RETURNING id`, [m.sha256, m.mime, m.bytes, m.width, m.height, m.storage_key, JSON.stringify(m.variants), `catalog:${code}`]);
      await c.query(`INSERT INTO global_contributions(barcode, name, brand_name, media_id, tenant_id, product_id) VALUES ($1,$2,$3,$4,$5,$6)`, [code, p.name, p.brand ?? null, gm!.id, tenantId, productId]);
      submitted.push(code);
    }
    if (submitted.length) {
      const auto = (await row<any>(c, `SELECT value FROM platform_settings WHERE key='global_catalog'`))?.value?.auto_approve;
      if (auto) for (const code of submitted) {
        const k = await row<any>(c, `SELECT id FROM global_contributions WHERE barcode=$1 AND tenant_id=$2 AND status='pending'`, [code, tenantId]);
        if (k) await approveContribution(c, k.id, { ...actor, type: 'system', label: 'auto-approve' });
      }
    }
    return { submitted };
  });
}

/**
 * UPLINK approves a contribution: the barcode's catalogue entry gets this name + photo, other pending offers for the
 * same barcode are superseded, and every store whose product with that barcode still has no photo gets it now.
 * Must run on a platform connection.
 */
export async function approveContribution(c: PoolClient, contributionId: string, actor: Actor, edits?: { name?: string; name_en?: string | null; brand_name?: string | null }) {
  const k = await row<any>(c, `SELECT * FROM global_contributions WHERE id=$1 FOR UPDATE`, [contributionId]);
  if (!k) throw errors.notFound('Contribution');
  if (k.status !== 'pending') throw errors.state('Already reviewed', 'تمت مراجعة هذا الاقتراح من قبل');
  const name = edits?.name?.trim() || k.name;
  await c.query(`UPDATE media_assets SET status='active' WHERE id=$1 AND tenant_id IS NULL`, [k.media_id]);
  const g = await row<any>(c, `INSERT INTO global_products(barcode, name, name_en, brand_name, image_media_id, approved_by) VALUES ($1,$2,$3,$4,$5,$6)
    ON CONFLICT (barcode) DO UPDATE SET name=EXCLUDED.name, name_en=coalesce(EXCLUDED.name_en, global_products.name_en), brand_name=coalesce(EXCLUDED.brand_name, global_products.brand_name), image_media_id=EXCLUDED.image_media_id, approved_by=EXCLUDED.approved_by, status='approved'
    RETURNING id`, [k.barcode, name, edits?.name_en ?? null, edits?.brand_name ?? k.brand_name, k.media_id, actor.id ?? null]);
  await c.query(`UPDATE global_contributions SET status='approved', reviewed_by=$2, reviewed_at=now() WHERE id=$1`, [k.id, actor.id ?? null]);
  await c.query(`UPDATE global_contributions SET status='superseded', reviewed_at=now() WHERE barcode=$1 AND status='pending' AND id<>$2`, [k.barcode, k.id]);
  // hand the photo to every store that sells this barcode without a photo
  const targets = await rows<any>(c, `SELECT DISTINCT p.tenant_id, p.id, p.name FROM barcodes b JOIN product_variants v ON v.id=b.variant_id AND v.tenant_id=b.tenant_id JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
    JOIN tenants t ON t.id=p.tenant_id WHERE b.code=$1 AND p.image_media_id IS NULL AND p.status <> 'archived' AND coalesce((t.settings->>'share_global')::boolean, true)`, [k.barcode]);
  for (const t of targets) {
    await addProductImage(c, t.tenant_id, t.id, k.media_id, 'global', null, true);
    await auditIn(c, { tenantId: t.tenant_id, actor: { type: 'system', label: 'UPLINKO catalogue' }, action: 'product.image_from_catalog', target: { type: 'product', id: t.id, label: t.name }, after: { barcode: k.barcode } });
  }
  const using = (await row<any>(c, `SELECT count(DISTINCT p.tenant_id)::int AS n FROM barcodes b JOIN product_variants v ON v.id=b.variant_id AND v.tenant_id=b.tenant_id JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id WHERE b.code=$1 AND p.image_media_id=$2`, [k.barcode, k.media_id]))!.n;
  await c.query(`UPDATE global_products SET stores_using=$2 WHERE id=$1`, [g!.id, using]);
  await platformAuditIn(c, { tenantId: k.tenant_id, actor, action: 'catalog.approved', target: { type: 'global_product', id: g!.id, label: `${k.barcode} ${name}` }, after: { stores_updated: targets.length } });
  return { global_product_id: g!.id, stores_updated: targets.length };
}
