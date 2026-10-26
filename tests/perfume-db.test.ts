/**
 * The perfume shop, against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * What matters: the shop opens ready (strengths, sizes with bottles, alcohol and fixative as stock); a mix is
 * priced from the grid with the scent's surcharge, rounded the shop's way, and a refill is cheaper and uses no
 * bottle; selling takes the oil, alcohol, fixative and bottle out by the millilitre and the piece, and the line
 * costs exactly what they cost; the customer's mixes are kept; an app request becomes the mix that is made.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const plat = url ? require('../src/modules/platform/service') as typeof import('../src/modules/platform/service') : null;
const inv = url ? require('../src/modules/inventory/service') as typeof import('../src/modules/inventory/service') : null;
const pos = url ? require('../src/modules/pos/service') as typeof import('../src/modules/pos/service') : null;
const shifts = url ? require('../src/modules/pos/shifts') as typeof import('../src/modules/pos/shifts') : null;
const pf = url ? require('../src/modules/perfume/core') as typeof import('../src/modules/perfume/core') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const TZ = 'Africa/Cairo';
const platformActor = { type: 'platform' as const, id: null, label: 'test' };
type Shop = { T: string; user: string; branch: string; wh: string; reg: string; shift: string; modules: Set<string> };
let S: Shop, O: Shop;
let SETTINGS: any, SAUVAGE: string, OIL: string, S50: any, MID: any, CUST: string;

const actor = (s: Shop) => ({ type: 'user' as const, id: s.user, label: 'owner' });
const pctx = (s: Shop = S) => ({ tenantId: s.T, actor: actor(s), userId: s.user, userLabel: 'هاني', timezone: TZ, settings: SETTINGS, inv: inv!.invSettings({}) });
const till = (s: Shop) => ({ tenantId: s.T, actor: actor(s), userId: s.user, userLabel: 'owner', register: { id: s.reg, branch_id: s.branch, name: 'خزنة' }, branchId: s.branch, warehouseId: s.wh, shiftId: s.shift,
  settings: {}, timezone: TZ, pos: pos!.posSettings({}), inv: inv!.invSettings({}), modules: s.modules, can: () => true, authorized: null } as any);
const tq = (s: Shop, q: string, p: any[] = []) => db!.tq<any>(s.T, q, p);
const ws = (fn: (c: any) => Promise<any>, s: Shop = S) => db!.withTenant(s.T, fn);
const onHand = async (variant: string) => Number((await tq(S, `SELECT coalesce(sum(on_hand),0) AS n FROM stock_levels WHERE tenant_id=$1 AND variant_id=$2`, [S.T, variant]))[0].n);

async function store(template: string, slug: string): Promise<Shop> {
  const A = await plat!.createStore({ template, name: slug, slug, owner: { name: 'owner', username: 'owner' }, branch: { name: 'الرئيسي' } }, platformActor);
  const T = A.tenant.id;
  const modules = new Set((await db!.pq<any>(`SELECT module FROM tenant_modules WHERE tenant_id=$1 AND enabled`, [T])).map((r) => r.module));
  return db!.withTenant(T, async (c: any) => {
    const user = (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id;
    const wh = (await c.query(`SELECT id FROM warehouses WHERE tenant_id=$1`, [T])).rows[0].id;
    const branch = (await c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [T])).rows[0].id;
    const reg = (await c.query(`INSERT INTO registers(tenant_id, branch_id, code, name) VALUES ($1,$2,'R1','خزنة') RETURNING id`, [T, branch])).rows[0].id;
    const shift = (await shifts!.openShift(c, { tenantId: T, actor: { type: 'user', id: user, label: 'owner' }, userId: user, userLabel: 'owner' } as any, { register_id: reg, opening_float: 500 })).id;
    return { T, user, branch, wh, reg, shift, modules };
  });
}
async function receive(variant: string, qty: number, cost: number) {
  await ws(async (c) => {
    const v = (await c.query(`SELECT product_id FROM product_variants WHERE tenant_id=$1 AND id=$2`, [S.T, variant])).rows[0];
    await inv!.applyMove(c, { tenantId: S.T, actor: actor(S), settings: inv!.invSettings({}) }, { warehouseId: S.wh, variantId: variant, productId: v.product_id, qty, unitCost: cost, reason: 'receive' });
  });
}

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  S = await store('PERFUMES', 'perfume-a'); O = await store('PERFUMES', 'perfume-b');
});
after(async () => { if (db) await db.pool.end(); });

test('a perfume shop opens ready: strengths, sizes with their bottles, alcohol and fixative in stock — once', { skip }, async () => {
  assert.ok(S.modules.has('perfume_bar'));
  SETTINGS = await ws(async (c) => pf!.ensureSetup(c, S.T, {}));
  await ws(async (c) => { await pf!.ensureSetup(c, S.T, { perfume: SETTINGS }); });
  const levels = await tq(S, `SELECT name, oil_pct FROM perfume_levels WHERE tenant_id=$1 ORDER BY sort`, [S.T]);
  assert.deepEqual(levels.map((l) => [l.name, Number(l.oil_pct)]), [['عادي', 20], ['مركّز', 30], ['إكسترا', 40]]);
  const sizes = await tq(S, `SELECT ml, bottle_variant_id FROM perfume_sizes WHERE tenant_id=$1 ORDER BY ml`, [S.T]);
  assert.deepEqual(sizes.map((s) => Number(s.ml)), [15, 30, 50, 100]);
  assert.ok(sizes.every((s) => s.bottle_variant_id));
  assert.ok(SETTINGS.alcohol_variant_id && SETTINGS.fixative_variant_id);
  assert.equal((await tq(S, `SELECT count(*)::int AS n FROM products WHERE tenant_id=$1 AND name='كحول عطور'`, [S.T]))[0].n, 1);
  S50 = (await tq(S, `SELECT * FROM perfume_sizes WHERE tenant_id=$1 AND ml=50`, [S.T]))[0];
  MID = (await tq(S, `SELECT * FROM perfume_levels WHERE tenant_id=$1 AND name='مركّز'`, [S.T]))[0];
  await ws(async (c) => {
    OIL = await pf!.stockItem(c, S.T, 'زيت سوفاج', 'ml', 'زيوت عطرية', 2);
    SAUVAGE = (await c.query(`INSERT INTO perfume_scents (tenant_id, name, inspired_by, family, gender, oil_variant_id, premium_pct) VALUES ($1,'سوفاج','Dior Sauvage','خشبي','men',$2,10) RETURNING id`, [S.T, OIL])).rows[0].id;
    CUST = (await c.query(`INSERT INTO customers (tenant_id, code, name, phone) VALUES ($1,'C-1','كريم سمير','+201011112222') RETURNING id`, [S.T])).rows[0].id;
  });
  await receive(OIL, 1000, 2); await receive(SETTINGS.alcohol_variant_id, 5000, 0.1); await receive(SETTINGS.fixative_variant_id, 500, 1); await receive(S50.bottle_variant_id, 20, 8);
});

test('the price: the grid, the scent surcharge, rounded to 5; the formula by the millilitre; a refill is cheaper', { skip }, async () => {
  const q = await ws((c) => pf!.quoteMix(c, pctx(), { scent_id: SAUVAGE, size_id: S50.id, level_id: MID.id }));
  assert.equal(q.price, 230, '210 + 10% = 231 → 230');
  assert.deepEqual([q.oil_ml, q.fixative_ml, q.alcohol_ml], [15, 1, 34]);
  const r = await ws((c) => pf!.quoteMix(c, pctx(), { scent_id: SAUVAGE, size_id: S50.id, level_id: MID.id, refill: true }));
  assert.equal(r.price, 195, '231 × 85% = 196.35 → 195');
});

let SALE: any;
test('selling: one invoice, the ingredients leave the stock, the line costs what they cost, the mix is kept', { skip }, async () => {
  const out = await ws((c) => pf!.sellMixes(c, pctx(), till(S), { customer_id: CUST, customer_label: 'كريم سمير', items: [{ scent_id: SAUVAGE, size_id: S50.id, level_id: MID.id }, { scent_id: SAUVAGE, size_id: S50.id, level_id: MID.id, refill: true }], payments: [{ method: 'cash', amount: 425 }] }));
  SALE = out.sale;
  assert.equal(Number(SALE.total), 425);
  assert.equal(await onHand(OIL), 1000 - 30);
  assert.equal(await onHand(SETTINGS.alcohol_variant_id), 5000 - 68);
  assert.equal(await onHand(SETTINGS.fixative_variant_id), 500 - 2);
  assert.equal(await onHand(S50.bottle_variant_id), 19, 'the refill used no bottle');
  const lines = await tq(S, `SELECT unit_cost, note FROM sale_lines WHERE tenant_id=$1 AND sale_id=$2 ORDER BY sort`, [S.T, SALE.id]);
  assert.deepEqual(lines.map((l) => Number(l.unit_cost)), [42.4, 34.4]);
  assert.match(lines[1].note, /تعبئة/);
  assert.equal(Number((await tq(S, `SELECT cost_total FROM sales WHERE tenant_id=$1 AND id=$2`, [S.T, SALE.id]))[0].cost_total), 76.8);
  const h = await ws((c) => pf!.history(c, S.T, CUST));
  assert.equal(h.length, 2);
  assert.equal(h[0].scent_name, 'سوفاج');
});

test('an app request becomes the mix that is made — not a second one', { skip }, async () => {
  const req = (await tq(S, `INSERT INTO perfume_mixes (tenant_id, code, customer_id, customer_label, status, source, scent_id, scent_name, size_id, size_ml, level_id, level_name, price)
      VALUES ($1,'P-REQ1',$2,'كريم سمير','request','online',$3,'سوفاج',$4,50,$5,'مركّز',230) RETURNING id`, [S.T, CUST, SAUVAGE, S50.id, MID.id]))[0];
  await ws((c) => pf!.sellMixes(c, pctx(), till(S), { customer_id: CUST, items: [{ scent_id: SAUVAGE, size_id: S50.id, level_id: MID.id, request_id: req.id }], payments: [{ method: 'card', amount: 230 }] }));
  const m = (await tq(S, `SELECT status, sale_id, oil_ml FROM perfume_mixes WHERE tenant_id=$1 AND id=$2`, [S.T, req.id]))[0];
  assert.equal(m.status, 'made'); assert.ok(m.sale_id); assert.equal(Number(m.oil_ml), 15);
  assert.equal((await tq(S, `SELECT count(*)::int AS n FROM perfume_mixes WHERE tenant_id=$1`, [S.T]))[0].n, 3);
});

test('another perfume shop sees none of it', { skip }, async () => {
  assert.equal((await tq(O, `SELECT count(*)::int AS n FROM perfume_mixes`))[0].n, 0);
  assert.equal((await tq(O, `SELECT count(*)::int AS n FROM perfume_scents`))[0].n, 0);
  await assert.rejects(() => ws((c) => pf!.quoteMix(c, { tenantId: O.T, settings: SETTINGS }, { scent_id: SAUVAGE, size_id: S50.id, level_id: MID.id }), O), /not found/i);
});
