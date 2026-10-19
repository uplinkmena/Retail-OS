/**
 * Catalogue against a real PostgreSQL (TEST_DATABASE_URL = trendora_cloud_test, wiped here): products, variants, barcodes,
 * isolation of the new tables, and the shared UPLINK catalogue flow (store A photographs → UPLINK approves → store B gets it).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const plat = url ? require('../src/modules/platform/service') as typeof import('../src/modules/platform/service') : null;
const cat = url ? require('../src/modules/catalog/service') as typeof import('../src/modules/catalog/service') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const actor = { type: 'platform' as const, id: null, label: 'test' };
let A: any, B: any, C: any;
const GTIN = '4006381333931';
const ALL = new Set(['catalog', 'services', 'variants', 'weights', 'labels', 'wholesale', 'serials', 'batches_expiry', 'inventory']);
const ctx = (tenantId: string, userId: string, extra: Partial<import('../src/modules/catalog/service').WriteCtx> = {}) => ({ tenantId, userId, modules: ALL, canPrice: true, canCost: true, settings: {}, actor: { type: 'user' as const, id: userId, label: 'owner' }, ...extra });
async function ids(t: any) {
  return db!.withTenant(t.tenant.id, async (c) => ({
    user: (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id,
    piece: (await c.query(`SELECT id FROM units WHERE code='piece'`)).rows[0].id,
    kg: (await c.query(`SELECT id FROM units WHERE code='kg'`)).rows[0]?.id,
    carton: (await c.query(`SELECT id FROM units WHERE code='carton'`)).rows[0]?.id,
  }));
}
const simple = (unit: string, name: string, price: number, barcodes: string[] = []) => ({ kind: 'product' as const, name, base_unit_id: unit, track_inventory: true, sold_by_weight: false, track_expiry: false, serial_kind: 'none' as const, status: 'active' as const, variants: [{ price, cost: price * 0.8, barcodes }] });

before(async () => {
  if (!db) return;
  const name = (await db.pool.query('SELECT current_database() AS d')).rows[0].d;
  assert.equal(name, 'trendora_cloud_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  A = await plat!.createStore({ template: 'SUPERMARKET', name: 'A', slug: 'cat-a', owner: { name: 'A', username: 'owner' }, branch: { name: 'm' } }, actor);
  B = await plat!.createStore({ template: 'GROCERY', name: 'B', slug: 'cat-b', owner: { name: 'B', username: 'owner' }, branch: { name: 'm' } }, actor);
  C = await plat!.createStore({ template: 'GROCERY', name: 'C', slug: 'cat-c', owner: { name: 'C', username: 'owner' }, branch: { name: 'm' } }, actor);
});
after(async () => { if (db) await db.pool.end(); });

test('new stores get units, tax rates and starter categories from their template', { skip }, async () => {
  const u = await db!.tq(A.tenant.id, `SELECT code FROM units ORDER BY sort`);
  assert.ok(u.map((x) => x.code).includes('kg') && u.map((x) => x.code).includes('carton'));
  const tx = await db!.tq(A.tenant.id, `SELECT rate, is_default FROM tax_rates`);
  assert.equal(tx.length, 2);
  const cats = await db!.tq(A.tenant.id, `SELECT name FROM categories`);
  assert.ok(cats.length >= 5);
});

test('simple product: one default variant, auto SKU, barcode, pack unit with its own barcode', { skip }, async () => {
  const i = await ids(A);
  const id = await db!.withTenant(A.tenant.id, (c) => cat!.writeProduct(c, ctx(A.tenant.id, i.user), { ...simple(i.piece, 'زيت عباد الشمس', 89, [GTIN]), units: [{ unit_id: i.carton, factor: 12, price: 1020, barcode: '96385074' }] }));
  const p = await db!.withTenant(A.tenant.id, (c) => cat!.productView(c, A.tenant.id, id, true));
  assert.match(p!.sku, /^P-\d{6}$/);
  assert.equal(p!.variants.length, 1);
  assert.equal(p!.variants[0].is_default, true);
  assert.deepEqual(p!.variants[0].barcodes, [GTIN]);
  assert.equal(p!.units[0].barcode, '96385074');
  assert.equal(Number(p!.units[0].factor), 12);
});

test('a barcode can belong to one product per store only, but the same code works in another store', { skip }, async () => {
  const i = await ids(A);
  await assert.rejects(db!.withTenant(A.tenant.id, (c) => cat!.writeProduct(c, ctx(A.tenant.id, i.user), simple(i.piece, 'نسخة', 10, [GTIN]))), /another product/);
  const j = await ids(B);
  await db!.withTenant(B.tenant.id, (c) => cat!.writeProduct(c, ctx(B.tenant.id, j.user), simple(j.piece, 'زيت عباد', 92, [GTIN])));
  const bSees = await db!.tq(B.tenant.id, `SELECT count(*)::int AS n FROM products`);
  assert.equal(bSees[0].n, 1, 'store B sees only its own product');
});

test('variants: price history, archived when removed, one default', { skip }, async () => {
  const i = await ids(A);
  const base = { kind: 'product' as const, name: 'تيشيرت', base_unit_id: i.piece, track_inventory: true, sold_by_weight: false, track_expiry: false, serial_kind: 'none' as const, status: 'active' as const, variant_options: [{ name: 'المقاس', values: ['M', 'L'] }] };
  const id = await db!.withTenant(A.tenant.id, (c) => cat!.writeProduct(c, ctx(A.tenant.id, i.user), { ...base, variants: [{ name: 'M', options: { 'المقاس': 'M' }, price: 200 }, { name: 'L', options: { 'المقاس': 'L' }, price: 210 }] }));
  let p = await db!.withTenant(A.tenant.id, (c) => cat!.productView(c, A.tenant.id, id, true));
  const [m, l] = p!.variants;
  await db!.withTenant(A.tenant.id, (c) => cat!.writeProduct(c, ctx(A.tenant.id, i.user), { ...base, variants: [{ id: l.id, name: 'L', options: { 'المقاس': 'L' }, price: 230 }] }, id));
  p = await db!.withTenant(A.tenant.id, (c) => cat!.productView(c, A.tenant.id, id, true));
  assert.equal(p!.variants.length, 1);
  assert.equal(p!.variants[0].id, l.id);
  assert.equal(p!.variants[0].is_default, true);
  assert.ok(p!.price_history.some((h: any) => h.field === 'price' && Number(h.new_value) === 230));
  const archived = await db!.tq(A.tenant.id, `SELECT status FROM product_variants WHERE id=$1`, [m.id]);
  assert.equal(archived[0].status, 'archived');
});

test('modules are enforced: no services or variants when the store has them off', { skip }, async () => {
  const i = await ids(A);
  const off = { modules: new Set(['catalog']) };
  await assert.rejects(db!.withTenant(A.tenant.id, (c) => cat!.writeProduct(c, ctx(A.tenant.id, i.user, off), { ...simple(i.piece, 'قص شعر', 50), kind: 'service' })), /not enabled/);
  await assert.rejects(db!.withTenant(A.tenant.id, (c) => cat!.writeProduct(c, ctx(A.tenant.id, i.user, off), { ...simple(i.piece, 'x', 1), variants: [{ price: 1 }, { price: 2 }] })), /not enabled/);
});

test('staff without the cost permission cannot change cost; without price permission cannot change price', { skip }, async () => {
  const i = await ids(A);
  const id = await db!.withTenant(A.tenant.id, (c) => cat!.writeProduct(c, ctx(A.tenant.id, i.user), simple(i.piece, 'سكر', 36)));
  const p = await db!.withTenant(A.tenant.id, (c) => cat!.productView(c, A.tenant.id, id, true));
  const v = p!.variants[0];
  await db!.withTenant(A.tenant.id, (c) => cat!.writeProduct(c, ctx(A.tenant.id, i.user, { canPrice: false, canCost: false }), { ...simple(i.piece, 'سكر أبيض', 1), variants: [{ id: v.id, price: 1, cost: 0.1 }] }, id));
  const after = await db!.tq(A.tenant.id, `SELECT name FROM products WHERE id=$1`, [id]);
  const pv = await db!.tq(A.tenant.id, `SELECT price, cost FROM product_variants WHERE id=$1`, [v.id]);
  assert.equal(after[0].name, 'سكر أبيض');
  assert.equal(Number(pv[0].price), 36);
  assert.equal(Number(pv[0].cost), Number(v.cost));
});

test('shared UPLINK catalogue: A photographs → pending → approved → B and later C get the photo, never the price', { skip }, async () => {
  // A adds a photo to its product with GTIN
  const aProd = (await db!.tq(A.tenant.id, `SELECT p.id FROM products p JOIN product_variants v ON v.product_id=p.id JOIN barcodes b ON b.variant_id=v.id WHERE b.code=$1`, [GTIN]))[0].id;
  const mediaId = (await db!.withTenant(A.tenant.id, (c) => c.query(`INSERT INTO media_assets(tenant_id, kind, sha256, mime, bytes, storage_key, variants) VALUES ($1,'product','abc','image/webp',10,'blobs/aa/bb/abc','{}') RETURNING id`, [A.tenant.id]))).rows[0].id;
  await db!.withTenant(A.tenant.id, (c) => cat!.addProductImage(c, A.tenant.id, aProd, mediaId, 'upload', null, true));
  const sub = await cat!.contributeToGlobal(A.tenant.id, aProd, mediaId, actor);
  assert.deepEqual(sub.submitted, [GTIN]);
  // nothing reaches B before review
  const bBefore = await db!.tq(B.tenant.id, `SELECT image_media_id FROM products`);
  assert.equal(bBefore[0].image_media_id, null);
  const k = (await db!.pq(`SELECT id, name FROM global_contributions WHERE barcode=$1 AND status='pending'`, [GTIN]))[0];
  assert.equal(k.name, 'زيت عباد الشمس');
  const r = await db!.asPlatform((c) => cat!.approveContribution(c, k.id, actor));
  assert.equal(r.stores_updated, 1, 'B (same barcode, no photo) received it');
  const bAfter = await db!.tq(B.tenant.id, `SELECT p.image_media_id, pm.source FROM products p JOIN product_media pm ON pm.product_id=p.id`);
  assert.equal(bAfter[0].source, 'global');
  const gp = (await db!.pq(`SELECT * FROM global_products WHERE barcode=$1`, [GTIN]))[0];
  assert.ok(!('price' in gp), 'the catalogue has no price column');
  // C creates the product later: the photo attaches on creation
  const j = await ids(C);
  const cid = await db!.withTenant(C.tenant.id, (c) => cat!.writeProduct(c, ctx(C.tenant.id, j.user), simple(j.piece, 'زيت', 95, [GTIN])));
  const cp = await db!.tq(C.tenant.id, `SELECT image_media_id FROM products WHERE id=$1`, [cid]);
  assert.equal(cp[0].image_media_id, gp.image_media_id);
  // C still cannot see A's own media row or A's contribution
  const cSees = await db!.tq(C.tenant.id, `SELECT count(*)::int AS n FROM media_assets WHERE tenant_id=$1`, [A.tenant.id]);
  assert.equal(cSees[0].n, 0);
});

test('stores that opt out neither share nor receive catalogue photos', { skip }, async () => {
  await db!.asPlatform((c) => c.query(`UPDATE tenants SET settings = settings || '{"share_global": false}'::jsonb WHERE id=$1`, [B.tenant.id]));
  const j = await ids(B);
  const code = '036000291452';
  const pid = await db!.withTenant(B.tenant.id, (c) => cat!.writeProduct(c, ctx(B.tenant.id, j.user), simple(j.piece, 'عصير', 20, [code])));
  const mid = (await db!.withTenant(B.tenant.id, (c) => c.query(`INSERT INTO media_assets(tenant_id, kind, sha256, mime, bytes, storage_key, variants) VALUES ($1,'product','def','image/webp',10,'k','{}') RETURNING id`, [B.tenant.id]))).rows[0].id;
  const sub = await cat!.contributeToGlobal(B.tenant.id, pid, mid, actor);
  assert.deepEqual(sub.submitted, []);
});

test('new catalogue tables are store-isolated', { skip }, async () => {
  for (const tbl of ['products', 'product_variants', 'barcodes', 'units', 'categories', 'brands', 'tax_rates', 'product_media', 'price_changes', 'product_units', 'tenant_counters']) {
    const n = (await db!.pool.query(`SELECT count(*)::int AS n FROM ${tbl}`)).rows[0].n;
    assert.equal(n, 0, `${tbl} visible without a store context`);
    const others = await db!.tq(C.tenant.id, `SELECT count(*)::int AS n FROM ${tbl} WHERE tenant_id <> $1`, [C.tenant.id]);
    assert.equal(others[0].n, 0, `${tbl} leaks rows of other stores`);
  }
});
