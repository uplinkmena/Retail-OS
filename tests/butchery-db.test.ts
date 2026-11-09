/**
 * The butcher, against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * What matters: the cost of a carcass is shared among its cuts by what each sells for, to the piaster, bone carrying nothing;
 * the ready list makes the cuts, the plans and the prep services once; a breakdown puts each cut on the shelf at its own cost
 * and says what was lost; cuts heavier than the carcass are refused; a carcass bought into stock leaves the shelf at its cost;
 * a breakdown whose cuts were sold cannot be voided, a fresh one can; the morning's prices write only real changes; tonight's
 * waste leaves the shelf; another shop sees none of it.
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
const sales = url ? require('../src/modules/pos/sales') as typeof import('../src/modules/pos/sales') : null;
const shifts = url ? require('../src/modules/pos/shifts') as typeof import('../src/modules/pos/shifts') : null;
const bt = require('../src/modules/butchery/core') as typeof import('../src/modules/butchery/core');
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const TZ = 'Africa/Cairo';
const platformActor = { type: 'platform' as const, id: null, label: 'test' };
type Shop = { T: string; user: string; branch: string; wh: string; reg: string; shift: string; modules: Set<string> };
let S: Shop, O: Shop;
const actor = (s: Shop) => ({ type: 'user' as const, id: s.user, label: 'owner' });
const bctx = (s: Shop = S) => ({ tenantId: s.T, actor: actor(s), userId: s.user, userLabel: 'المعلم', timezone: TZ, settings: {}, modules: s.modules });
const till = (s: Shop) => ({ tenantId: s.T, actor: actor(s), userId: s.user, userLabel: 'owner', register: { id: s.reg, branch_id: s.branch, name: 'خزنة' }, branchId: s.branch, warehouseId: s.wh, shiftId: s.shift,
  settings: {}, timezone: TZ, pos: pos!.posSettings({}), inv: inv!.invSettings({}), modules: s.modules, can: () => true, authorized: null } as any);
const ws = (fn: (c: any) => Promise<any>, s: Shop = S) => db!.withTenant(s.T, fn);
const onHand = (variant: string, s: Shop = S) => ws(async (c) => Number((await c.query(`SELECT coalesce(sum(on_hand),0) AS n FROM stock_levels WHERE tenant_id=$1 AND variant_id=$2`, [s.T, variant])).rows[0].n), s);
const avgCost = (variant: string, s: Shop = S) => ws(async (c) => Number((await c.query(`SELECT avg_cost FROM stock_levels WHERE tenant_id=$1 AND variant_id=$2`, [s.T, variant])).rows[0]?.avg_cost ?? 0), s);
const cut = (name: string, s: Shop = S) => ws(async (c) => (await c.query(`SELECT v.id FROM products p JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id WHERE p.tenant_id=$1 AND p.name=$2`, [s.T, name])).rows[0].id, s);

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

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  S = await store('BUTCHER', 'butcher-a'); O = await store('BUTCHER', 'butcher-b');
});
after(async () => { if (db) await db.pool.end(); });

test('the cost is shared by what each cut sells for, to the piaster, and bone carries nothing', () => {
  const r = bt.allocate(10000, [{ variant_id: 'a', weight: 18, price: 450 }, { variant_id: 'b', weight: 18, price: 0 }, { variant_id: 'c', weight: 15.5, price: 380 }]);
  assert.equal(r.reduce((s, o) => s + o.cost, 0), 10000);
  assert.equal(r[1].cost, 0);
  assert.ok(r[0].cost_kg > r[2].cost_kg, 'a dearer cut carries more per kilo');
  // nothing priced yet: by weight
  const w = bt.allocate(900, [{ variant_id: 'a', weight: 10, price: 0 }, { variant_id: 'b', weight: 20, price: 0 }]);
  assert.deepEqual(w.map((o) => o.cost), [300, 600]);
  // the cents left by rounding go somewhere: still exact
  const odd = bt.allocate(100, [{ variant_id: 'a', weight: 1, price: 1 }, { variant_id: 'b', weight: 1, price: 1 }, { variant_id: 'c', weight: 1, price: 1 }]);
  assert.equal(Math.round(odd.reduce((s, o) => s + o.cost, 0) * 100), 10000);
});

test('the ready list makes the cuts, the plans and the prep services — once', { skip }, async () => {
  assert.ok(S.modules.has('butchery') && S.modules.has('weights') && S.modules.has('modifiers'));
  const first = await ws((c) => bt.starter(c, bctx(), ['beef', 'poultry']));
  assert.ok(first.products >= 15 && first.plans === 2 && first.groups === 2, JSON.stringify(first));
  const again = await ws((c) => bt.starter(c, bctx(), ['beef', 'poultry']));
  assert.deepEqual(again, { products: 0, plans: 0, groups: 0 });
  const plans = await ws((c) => bt.plansOut(c, S.T));
  const beef = plans.find((p) => p.name === 'عجل بلدي')!;
  assert.ok(beef.lines.length === 10 && beef.lines.some((l: any) => l.name === 'كندوز'));
  // a cut is sold by the kilo and offers its prep services
  const kd = await cut('كندوز');
  const groups = await ws(async (c) => (await c.query(`SELECT g.name FROM product_modifier_groups pg JOIN modifier_groups g ON g.id=pg.group_id JOIN product_variants v ON v.product_id=pg.product_id WHERE v.id=$1`, [kd])).rows.map((x: any) => x.name));
  assert.deepEqual(groups, ['تجهيز اللحمة']);
});

test('the morning prices write only real changes, each kept', { skip }, async () => {
  const kd = await cut('كندوز'), mf = await cut('لحمة مفرومة'), bone = await cut('عظم ودهن');
  const r = await ws((c) => bt.setPrices(c, bctx(), [{ variant_id: kd, price: 450 }, { variant_id: mf, price: 380 }, { variant_id: bone, price: 0 }]));
  assert.equal(r.changed, 2, 'bone stays at 0: not a change');
  const again = await ws((c) => bt.setPrices(c, bctx(), [{ variant_id: kd, price: 450 }]));
  assert.equal(again.changed, 0);
  await ws((c) => bt.setPrices(c, bctx(), [{ variant_id: kd, price: 460 }]));
  const book = await ws(async (c) => (await c.query(`SELECT old_price, new_price FROM bt_prices WHERE tenant_id=$1 AND variant_id=$2 ORDER BY id`, [S.T, kd])).rows);
  assert.deepEqual(book.map((x: any) => [Number(x.old_price), Number(x.new_price)]), [[0, 450], [450, 460]]);
  await assert.rejects(() => ws((c) => c.query(`DELETE FROM bt_prices WHERE tenant_id=$1`, [S.T])), /append-only/);
  const list = await ws((c) => bt.priceList(c, S.T));
  assert.equal(list.find((x) => x.variant_id === kd)!.price, 460);
});

let BD: any;
test('a breakdown puts each cut on the shelf at its own cost and says what was lost', { skip }, async () => {
  const kd = await cut('كندوز'), mf = await cut('لحمة مفرومة'), bone = await cut('عظم ودهن');
  BD = await ws((c) => bt.createBreakdown(c, bctx(), { branch_id: S.branch, source: 'عجل بلدي — المعلم حسن', weight: 100, cost: 30000,
    outputs: [{ variant_id: kd, weight: 40 }, { variant_id: mf, weight: 35 }, { variant_id: bone, weight: 18 }] }));
  assert.match(BD.code, /^TSH-\d{5}$/);
  assert.equal(BD.cut_weight, 93); assert.equal(BD.waste_weight, 7); assert.equal(BD.yield_pct, 93);
  assert.equal(BD.outputs.reduce((s: number, o: any) => s + o.cost, 0), 30000);
  assert.equal(await onHand(kd), 40); assert.equal(await onHand(bone), 18);
  const kdRow = BD.outputs.find((o: any) => o.variant_id === kd);
  assert.equal(Math.round(await avgCost(kd) * 100) / 100, Math.round(kdRow.cost_kg * 100) / 100);
  assert.equal(BD.outputs.find((o: any) => o.variant_id === bone).cost, 0);
  // heavier than what came in
  await assert.rejects(() => ws((c) => bt.createBreakdown(c, bctx(), { branch_id: S.branch, source: 'خروف', weight: 20, cost: 5000, outputs: [{ variant_id: kd, weight: 21 }] })), /more than what came in/);
  // no cost said and no carcass in stock
  await assert.rejects(() => ws((c) => bt.createBreakdown(c, bctx(), { branch_id: S.branch, source: 'خروف', weight: 20, outputs: [{ variant_id: kd, weight: 10 }] })), /Say what it cost/);
});

test('a cut with no price can be priced in the breakdown itself: it becomes today\'s price and takes its share', { skip }, async () => {
  // what POST /butchery/breakdowns does when the butcher types a kilo price next to a cut that had none (Windows test 3: كندوز had
  // no price, so the whole carcass cost fell on بفتيك at 3,666 a kilo)
  const kd = await cut('كندوز'), bf = await cut('بفتيك');
  const before = await db!.tq(S.T, `SELECT id, price FROM product_variants WHERE tenant_id=$1 AND id = ANY($2)`, [S.T, [kd, bf]]);
  await ws((c) => bt.setPrices(c, bctx(), [{ variant_id: kd, price: 0 }, { variant_id: bf, price: 480 }]));
  await ws((c) => bt.setPrices(c, bctx(), [{ variant_id: kd, price: 520 }]));
  const b = await ws((c) => bt.createBreakdown(c, bctx(), { branch_id: S.branch, source: 'عجل — اختبار السعر', weight: 100, cost: 26000,
    outputs: [{ variant_id: kd, weight: 40 }, { variant_id: bf, weight: 18 }] }));
  const k = b.outputs.find((o: any) => o.variant_id === kd), f = b.outputs.find((o: any) => o.variant_id === bf);
  assert.equal(k.price, 520);
  assert.ok(k.cost > 0 && f.cost > 0, 'both cuts carry part of the cost');
  assert.equal(Math.round((k.cost + f.cost) * 100) / 100, 26000);
  // shared by what each sells for: 40×520 against 18×480
  assert.equal(Math.round(k.cost / 26000 * 1000), Math.round((40 * 520) / (40 * 520 + 18 * 480) * 1000));
  const last = await db!.tq(S.T, `SELECT new_price FROM bt_prices WHERE tenant_id=$1 AND variant_id=$2 ORDER BY at DESC, id DESC LIMIT 1`, [S.T, kd]);
  assert.equal(Number(last[0].new_price), 520, 'kept in the price history like «أسعار النهارده»');
  await ws((c) => bt.voidBreakdown(c, bctx(), b.id, 'اختبار'));
  // the prices the next tests sell at
  await ws((c) => bt.setPrices(c, bctx(), before.map((x: any) => ({ variant_id: x.id, price: Number(x.price) }))));
});

test('a carcass bought into stock leaves the shelf at its cost', { skip }, async () => {
  const kd = await cut('كندوز'), mf = await cut('لحمة مفرومة');
  const carcass = await ws(async (c) => {
    const kg = (await c.query(`SELECT id FROM units WHERE tenant_id=$1 AND code='kg'`, [S.T])).rows[0].id;
    const p = (await c.query(`INSERT INTO products(tenant_id, kind, name, base_unit_id, track_inventory, sold_by_weight, status) VALUES ($1,'product','ذبيحة عجل قايم',$2,true,true,'active') RETURNING id`, [S.T, kg])).rows[0].id;
    const v = (await c.query(`INSERT INTO product_variants(tenant_id, product_id, price, is_default) VALUES ($1,$2,0,true) RETURNING id`, [S.T, p])).rows[0].id;
    await inv!.applyMove(c, { tenantId: S.T, actor: actor(S), settings: inv!.invSettings({}) }, { warehouseId: S.wh, variantId: v, productId: p, qty: 250, unitCost: 200, reason: 'receive' });
    return v;
  });
  const b = await ws((c) => bt.createBreakdown(c, bctx(), { branch_id: S.branch, source: 'عجل من المخزن', input_variant_id: carcass, weight: 250, outputs: [{ variant_id: kd, weight: 120 }, { variant_id: mf, weight: 110 }] }));
  assert.equal(b.cost, 50000);
  assert.equal(await onHand(carcass), 0);
});

test('a breakdown whose cuts were sold cannot be voided; a fresh one can', { skip }, async () => {
  const kd = await cut('كندوز');
  await ws((c) => sales!.completeSale(c, till(S), { lines: [{ variant_id: kd, qty: 2.5 }], payments: [{ method: 'cash', amount: 1150 }] } as any));
  // the first breakdown's 40 kg of كندوز are no longer all on the shelf? they are (160 kg in all now), so sell the rest first
  const left = await onHand(kd);
  await ws((c) => sales!.completeSale(c, till(S), { lines: [{ variant_id: kd, qty: left - 10 }], payments: [{ method: 'cash', amount: Math.ceil((left - 10) * 460) }] } as any));
  await assert.rejects(() => ws((c) => bt.voidBreakdown(c, bctx(), BD.id, 'غلط في الوزن')), /were sold/);
  // a fresh one, nothing sold from it
  const p = await cut('صدور فراخ'), l = await cut('أوراك فراخ');
  const fresh = await ws((c) => bt.createBreakdown(c, bctx(), { branch_id: S.branch, source: 'فراخ 50 فرخة', heads: 50, weight: 110, cost: 9000, outputs: [{ variant_id: p, weight: 33 }, { variant_id: l, weight: 35 }] }));
  const v = await ws((c) => bt.voidBreakdown(c, bctx(), fresh.id, 'اتسجلت مرتين'));
  assert.equal(v.status, 'void');
  assert.equal(await onHand(p), 0);
  await assert.rejects(() => ws((c) => bt.voidBreakdown(c, bctx(), fresh.id, 'تاني')), /Already voided/);
});

test('tonight\'s waste leaves the shelf', { skip }, async () => {
  const mf = await cut('لحمة مفرومة');
  const before = await onHand(mf);
  const w = await ws((c) => bt.recordWaste(c, bctx(), { branch_id: S.branch, items: [{ variant_id: mf, qty: 1.25 }] }));
  assert.match(w.code, /^ADJ/);
  assert.equal(Math.round((before - (await onHand(mf))) * 1000), 1250);
});

test('another shop sees none of it', { skip }, async () => {
  const theirs = await ws(async (c) => (await c.query(`SELECT count(*)::int AS n FROM bt_breakdowns`)).rows[0].n, O);
  assert.equal(theirs, 0);
  const plans = await ws((c) => bt.plansOut(c, O.T), O);
  assert.equal(plans.length, 0);
});
