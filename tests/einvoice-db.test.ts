/**
 * The tax authority's copy of the receipt, against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * What is proven: the document is built from the sale's own lines and adds up; its uuid is the hash ETA
 * specifies and chains to the receipt before it; a product with no item code makes the document skipped
 * with the product named, and never a receipt with an invented code; the sale itself is untouched by any
 * of this; a provider that fails climbs the ladder and then stops; and every submission is written down
 * in a log nobody can tidy up.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'crypto';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const plat = url ? require('../src/modules/platform/service') as typeof import('../src/modules/platform/service') : null;
const cat = url ? require('../src/modules/catalog/service') as typeof import('../src/modules/catalog/service') : null;
const inv = url ? require('../src/modules/inventory/service') as typeof import('../src/modules/inventory/service') : null;
const docs = url ? require('../src/modules/inventory/documents') as typeof import('../src/modules/inventory/documents') : null;
const shifts = url ? require('../src/modules/pos/shifts') as typeof import('../src/modules/pos/shifts') : null;
const sales = url ? require('../src/modules/pos/sales') as typeof import('../src/modules/pos/sales') : null;
const ei = url ? require('../src/modules/einvoice/service') as typeof import('../src/modules/einvoice/service') : null;
const bld = url ? require('../src/modules/einvoice/builder') as typeof import('../src/modules/einvoice/builder') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const platformActor = { type: 'platform' as const, id: null, label: 'test' };
const MODULES = new Set(['catalog', 'inventory', 'pos', 'cash_register', 'crm', 'e_invoice']);
let A: any, userA: string, WH: string, BRANCH: string, piece: string, REG: string, SHIFT: string, coded: string, uncoded: string, codedProduct: string, uncodedProduct: string;
const ETA = { enabled: true, environment: 'preprod', activity_code: '4711', branch_code: '0', pos_serial: 'POS-TEST-1', pos_os_version: 'linux', seller: { rin: '123456789', name: 'بقالة الاختبار', country: 'EG', governate: 'Cairo', region_city: 'Maadi', street: 'Road 9', building_number: '12' } };

const catCtx = (tenantId: string) => ({ tenantId, userId: userA, modules: MODULES, canPrice: true, canCost: true, settings: {}, actor: { type: 'user' as const, id: userA, label: 'owner' } });
const invCtx = (tenantId: string) => ({ tenantId, actor: { type: 'user' as const, id: null, label: 'tester' }, settings: inv!.invSettings({}) });
function posCtx(tenantId: string): any {
  return { tenantId, actor: { type: 'user', id: userA, label: 'owner' }, userId: userA, userLabel: 'منى', register: { id: REG, branch_id: BRANCH, name: 'K1' }, branchId: BRANCH, warehouseId: WH, shiftId: SHIFT,
    settings: { tax: { enabled: true, rate: 14, inclusive: false } }, timezone: 'Africa/Cairo', pos: { max_discount_pct: 100, price_override: true, require_shift: false, park_hours: 24, receipt_footer: '', layout: 'auto' }, inv: inv!.invSettings({}), modules: MODULES, authorized: null, can: () => true };
}
async function sell(variantId: string, qty: number) {
  return db!.withTenant(A.tenant.id, (c) => sales!.completeSale(c, posCtx(A.tenant.id), { lines: [{ variant_id: variantId, qty }], payments: [{ method: 'cash', amount: 100000 }] } as any));
}

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'trendora_cloud_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  A = await plat!.createStore({ template: 'GROCERY', name: 'بقالة الضرايب', slug: 'eta-a', owner: { name: 'منى', username: 'owner' }, branch: { name: 'الفرع الرئيسي' } }, platformActor);
  const a = await db.withTenant(A.tenant.id, async (c) => ({
    user: (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id, wh: (await c.query(`SELECT id FROM warehouses WHERE tenant_id=$1`, [A.tenant.id])).rows[0].id,
    branch: (await c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [A.tenant.id])).rows[0].id, piece: (await c.query(`SELECT id FROM units WHERE code='piece' AND tenant_id=$1`, [A.tenant.id])).rows[0].id,
  }));
  userA = a.user; WH = a.wh; BRANCH = a.branch; piece = a.piece;
  for (const m of MODULES) await db.pq(`INSERT INTO tenant_modules(tenant_id, module, enabled) VALUES ($1,$2,true) ON CONFLICT (tenant_id, module) DO UPDATE SET enabled=true`, [A.tenant.id, m]);
  await db.pq(`UPDATE tenants SET settings = settings || $2 WHERE id=$1`, [A.tenant.id, JSON.stringify({ eta: ETA, tax: { enabled: true, rate: 14, inclusive: false } })]);
  REG = (await db.withTenant(A.tenant.id, (c) => c.query(`INSERT INTO registers(tenant_id, branch_id, warehouse_id, code, name) VALUES ($1,$2,$3,'K1','كاشير ١') RETURNING id`, [A.tenant.id, BRANCH, WH]))).rows[0].id;
  SHIFT = (await db.withTenant(A.tenant.id, (c) => shifts!.openShift(c, { tenantId: A.tenant.id, actor: { type: 'user', id: userA, label: 'owner' }, userId: userA, userLabel: 'منى' } as any, { register_id: REG, opening_cash: 100 } as any))).id;
  const make = async (name: string, price: number, code: string | null) => db!.withTenant(A.tenant.id, async (c) => {
    const id = await cat!.writeProduct(c, catCtx(A.tenant.id) as any, { kind: 'product', name, base_unit_id: piece, track_inventory: true, sold_by_weight: false, track_expiry: false, serial_kind: 'none', status: 'active', variants: [{ price, cost: price * 0.6 }] } as any);
    if (code) await c.query(`UPDATE products SET item_code=$3, item_code_type='EGS' WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, id, code]);
    const v = (await db!.row<any>(c, `SELECT id FROM product_variants WHERE tenant_id=$1 AND product_id=$2 AND is_default`, [A.tenant.id, id]))!.id as string;
    const d = await docs!.createAdjustment(c, invCtx(A.tenant.id), { warehouse_id: WH, kind: 'receive', lines: [{ variant_id: v, qty: 100, unit_cost: price * 0.6 }], created_by: userA }, { modules: MODULES });
    await docs!.postAdjustment(c, invCtx(A.tenant.id), d.id, { modules: MODULES, userId: userA });
    return { id, v };
  });
  ({ id: codedProduct, v: coded } = await make('أرز', 50, 'EG-123456789-RICE'));
  ({ id: uncodedProduct, v: uncoded } = await make('مكرونة', 20, null));
});
after(async () => { if (db) await db.pool.end(); });

test('the canonical serialisation is ETA’s, and the uuid is the hash of it with the uuid blank', { skip }, async () => {
  const doc = { header: { uuid: 'x', receiptNumber: '7' }, itemData: [{ a: 1 }, { a: 2 }], total: '10.00' };
  const s = bld!.canonical({ ...doc, header: { ...doc.header, uuid: '' } });
  assert.equal(s, '"HEADER""UUID""""RECEIPTNUMBER""7""ITEMDATA""A""1""ITEMDATA""A""2""TOTAL""10.00"');
  assert.equal(bld!.uuidOf(doc), createHash('sha256').update(s).digest('hex'), 'the field being hashed is the document minus its own uuid');
});

test('a completed sale becomes a receipt that adds up, chained to the one before it', { skip }, async () => {
  const s1 = await sell(coded, 2);
  const d1 = await db!.pone<any>(`SELECT * FROM eta_documents WHERE tenant_id=$1 AND sale_id=$2`, [A.tenant.id, s1.id]);
  assert.ok(d1, 'built the moment the sale was written');
  assert.equal(d1!.status, 'queued');
  assert.equal(d1!.previous_uuid, null, 'the first receipt in the branch has nothing before it');
  const doc = JSON.parse(d1!.payload);
  assert.equal(doc.itemData.length, 1);
  assert.equal(doc.itemData[0].itemCode, 'EG-123456789-RICE');
  assert.equal(doc.itemData[0].itemType, 'EGS');
  assert.equal(doc.netAmount, '100.00');
  assert.equal(doc.taxTotals[0].amount, '14.00', 'fourteen percent on a hundred');
  assert.equal(doc.totalAmount, '114.00');
  assert.equal(doc.header.uuid, bld!.uuidOf(doc), 'the stored uuid is the hash of the stored bytes — the bytes, not the jsonb, are what ETA receives');
  assert.equal(doc.seller.rin, '123456789');

  // the sale itself is exactly what the till wrote — the tax copy changed nothing
  const sale = await db!.pone<any>(`SELECT status, total FROM sales WHERE id=$1`, [s1.id]);
  assert.equal(sale!.status, 'completed'); assert.equal(Number(sale!.total), 114);

  await db!.pq(`UPDATE eta_documents SET status='accepted' WHERE id=$1`, [d1!.id]);
  const s2 = await sell(coded, 1);
  const d2 = await db!.pone<any>(`SELECT previous_uuid FROM eta_documents WHERE tenant_id=$1 AND sale_id=$2`, [A.tenant.id, s2.id]);
  assert.equal(d2!.previous_uuid, d1!.receipt_uuid, 'and the next one points back at it');
});

test('a product with no item code makes the document skipped, with the product named — never an invented code', { skip }, async () => {
  const s = await sell(uncoded, 1);
  const d = await db!.pone<any>(`SELECT status, error FROM eta_documents WHERE tenant_id=$1 AND sale_id=$2`, [A.tenant.id, s.id]);
  assert.equal(d!.status, 'skipped');
  assert.match(d!.error, /مكرونة/);
  assert.equal((await db!.pone<any>(`SELECT status FROM sales WHERE id=$1`, [s.id]))!.status, 'completed', 'the sale still stands');

  await db!.pq(`UPDATE products SET item_code='EG-123456789-PASTA', item_code_type='EGS' WHERE id=$1`, [uncodedProduct]);
  const doc = await db!.pone<any>(`SELECT id FROM eta_documents WHERE tenant_id=$1 AND sale_id=$2`, [A.tenant.id, s.id]);
  const again = await db!.withTenant(A.tenant.id, (c) => ei!.rebuild(c, A.tenant.id, doc!.id));
  assert.equal(again.status, 'queued', 'fixed, rebuilt, back in the queue');
});

test('the sandbox accepts and mints a long id; a provider that fails climbs the ladder and then stops', { skip }, async () => {
  ei!.__setProviderForTests(null);
  const n = await ei!.submitFor(A.tenant.id);
  assert.ok(n >= 1);
  // only what the sandbox itself decided: test 2 marked one row accepted by hand, and that one has no long id
  const acc = await db!.pq<any>(`SELECT status, long_id FROM eta_documents WHERE tenant_id=$1 AND submission_id LIKE 'SBX-%'`, [A.tenant.id]);
  assert.ok(acc.length >= 1, 'the sandbox took what was queued');
  assert.ok(acc.every((d) => d.status === 'accepted' && d.long_id && d.long_id.startsWith('SBX')), 'and minted a long id for each');

  ei!.__setProviderForTests({ name: 'eta', submit: async () => ({ ok: false, status: 503, accepted: [], rejected: [], error: 'service unavailable' }) });
  const s = await sell(coded, 3);
  for (let i = 0; i < ei!.MAX_ATTEMPTS; i++) {
    await db!.pq(`UPDATE eta_documents SET next_attempt_at=now() WHERE sale_id=$1`, [s.id]);
    await ei!.submitFor(A.tenant.id);
  }
  const d = await db!.pone<any>(`SELECT status, attempts, error FROM eta_documents WHERE sale_id=$1`, [s.id]);
  assert.equal(d!.attempts, ei!.MAX_ATTEMPTS);
  assert.equal(d!.status, 'failed');
  assert.match(d!.error, /unavailable/);

  ei!.__setProviderForTests({ name: 'eta', submit: async (_s, ds) => ({ ok: true, status: 202, submissionId: 'SUB-1', accepted: [], rejected: ds.map((x: any) => ({ uuid: x.header.uuid, error: 'invalid activity code' })) }) });
  const s2 = await sell(coded, 1);
  await ei!.submitFor(A.tenant.id);
  const r = await db!.pone<any>(`SELECT status, error, submission_id FROM eta_documents WHERE sale_id=$1`, [s2.id]);
  assert.equal(r!.status, 'rejected'); assert.match(r!.error, /activity code/); assert.equal(r!.submission_id, 'SUB-1');
  assert.equal((await db!.pone<any>(`SELECT count(*)::int AS n FROM notifications WHERE tenant_id=$1 AND kind='eta_rejected'`, [A.tenant.id]))!.n, 1, 'and the shop is told');
  ei!.__setProviderForTests(null);
});

test('every submission is on the record, and the record cannot be edited; another shop sees none of it', { skip }, async () => {
  const log = await db!.pq<any>(`SELECT outcome, provider FROM eta_submissions WHERE tenant_id=$1`, [A.tenant.id]);
  assert.ok(log.some((l) => l.outcome === 'accepted' && l.provider === 'sandbox'));
  assert.ok(log.some((l) => l.outcome === 'error'));
  assert.ok(log.some((l) => l.outcome === 'rejected'));
  await assert.rejects(() => db!.pq(`DELETE FROM eta_submissions`), /append/i);
  const settings = ei!.publicSettings({ eta: { ...ETA, client_id: 'sealed?', client_secret: 'sealed?' } });
  assert.equal(JSON.stringify(settings).includes('sealed?'), false, 'credentials never come back out');
  const B = await plat!.createStore({ template: 'GROCERY', name: 'تانية', slug: 'eta-b', owner: { name: 'سعيد محمد', username: 'owner' }, branch: { name: 'الفرع' } }, platformActor);
  assert.equal((await db!.withTenant(B.tenant.id, (c) => db!.rows<any>(c, `SELECT id FROM eta_documents`))).length, 0);
});
