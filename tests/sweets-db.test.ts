/**
 * The sweets shop, against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * Packs: a tray sells at the tray's own price with no override, a pack of another product is refused.
 * Special orders: they need a due time in the future, carry their details, take a deposit into the drawer,
 * and the invoice on the day spends the deposit instead of counting it twice. Production: the recipe's
 * ingredients leave, the trays arrive at their real cost with a dated lot, selling a tray does not take the
 * ingredients a second time, and a production can only be undone while its trays are still on the shelf.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const plat = url ? require('../src/modules/platform/service') as typeof import('../src/modules/platform/service') : null;
const cat = url ? require('../src/modules/catalog/service') as typeof import('../src/modules/catalog/service') : null;
const inv = url ? require('../src/modules/inventory/service') as typeof import('../src/modules/inventory/service') : null;
const docs = url ? require('../src/modules/inventory/documents') as typeof import('../src/modules/inventory/documents') : null;
const pos = url ? require('../src/modules/pos/service') as typeof import('../src/modules/pos/service') : null;
const sales = url ? require('../src/modules/pos/sales') as typeof import('../src/modules/pos/sales') : null;
const shifts = url ? require('../src/modules/pos/shifts') as typeof import('../src/modules/pos/shifts') : null;
const ord = url ? require('../src/modules/orders/orders') as typeof import('../src/modules/orders/orders') : null;
const sweets = url ? require('../src/modules/sweets/service') as typeof import('../src/modules/sweets/service') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const platformActor = { type: 'platform' as const, id: null, label: 'test' };
const MODULES = new Set(['catalog', 'inventory', 'weights', 'batches_expiry', 'pos', 'cash_register', 'crm', 'recipes', 'production', 'custom_orders', 'online_store', 'pickup', 'delivery']);
let T: string, userA: string, WH: string, BRANCH: string, REG: string, piece: string, kg: string, tray: string;
const V: Record<string, string> = {}; const P: Record<string, string> = {};
let TRAY_PACK: string;

const w = <X>(fn: (c: any) => Promise<X>) => db!.withTenant(T, fn);
const actor = () => ({ type: 'user' as const, id: userA, label: 'owner' });
const till = (over: any = {}) => ({ tenantId: T, actor: actor(), userId: userA, userLabel: 'منى', register: { id: REG, branch_id: BRANCH, name: 'ك' }, branchId: BRANCH, warehouseId: WH, shiftId: over.shiftId ?? null,
  settings: {}, pos: pos!.posSettings({}), inv: inv!.invSettings({}), modules: MODULES, can: over.can ?? (() => true), authorized: null } as any);
const octx = () => ({ tenantId: T, actor: actor(), who: { type: 'user' as const, id: userA, label: 'owner' }, userId: userA, userLabel: 'منى', settings: {}, timezone: 'Africa/Cairo', modules: MODULES, inv: inv!.invSettings({}), can: () => true } as any);
const sctx = () => ({ tenantId: T, actor: actor(), userId: userA, userLabel: 'منى', inv: inv!.invSettings({}), modules: MODULES, timezone: 'Africa/Cairo' });
const onHand = async (v: string) => inv!.num((await db!.tone<any>(T, `SELECT on_hand FROM stock_levels WHERE tenant_id=$1 AND variant_id=$2 AND warehouse_id=$3`, [T, v, WH]))?.on_hand);

async function product(key: string, name: string, price: number, o: { unit?: string; expiry?: boolean; cost?: number; weighed?: boolean } = {}) {
  await w(async (c) => {
    const id = await cat!.writeProduct(c, { tenantId: T, userId: userA, modules: MODULES, canPrice: true, canCost: true, settings: {}, actor: actor() } as any,
      { kind: 'product', name, base_unit_id: o.unit || piece, track_inventory: true, sold_by_weight: !!o.weighed, track_expiry: !!o.expiry, serial_kind: 'none', status: 'active', variants: [{ price, cost: o.cost ?? price / 2 }] } as any);
    P[key] = id; V[key] = (await db!.row<any>(c, `SELECT id FROM product_variants WHERE tenant_id=$1 AND product_id=$2 AND is_default`, [T, id]))!.id;
  });
}
async function receive(key: string, qty: number, cost: number) {
  const ctx = { tenantId: T, actor: actor(), settings: inv!.invSettings({}) } as any;
  await w(async (c) => { const d = await docs!.createAdjustment(c, ctx, { warehouse_id: WH, kind: 'receive', lines: [{ variant_id: V[key], qty, unit_cost: cost }], created_by: userA }, { modules: MODULES }); await docs!.postAdjustment(c, ctx, d.id, { modules: MODULES, userId: userA }); });
}
/** Tomorrow at h o'clock on Cairo's clock — the shop's day, whatever the server's clock says (and near midnight they differ). */
const tomorrowAt = (h: number) => {
  const day = new Date(Date.now() + 86400000).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
  const guess = new Date(`${day}T${String(h).padStart(2, '0')}:00:00Z`);
  const g = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(guess).map((p) => [p.type, p.value]));
  const seen = Date.UTC(Number(g.year), Number(g.month) - 1, Number(g.day), Number(g.hour), Number(g.minute));
  return new Date(guess.getTime() - (seen - guess.getTime())).toISOString();
};

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'trendora_cloud_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  const A = await plat!.createStore({ template: 'SWEETS', name: 'حلواني الشيخ', slug: 'sweet-a', owner: { name: 'سعيد', username: 'owner' }, branch: { name: 'الرئيسي' } }, platformActor);
  T = A.tenant.id;
  for (const m of MODULES) await db.pq(`INSERT INTO tenant_modules(tenant_id, module, enabled) VALUES ($1,$2,true) ON CONFLICT (tenant_id, module) DO UPDATE SET enabled=true`, [T, m]);
  await w(async (c) => {
    userA = (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id;
    WH = (await c.query(`SELECT id FROM warehouses WHERE tenant_id=$1`, [T])).rows[0].id;
    BRANCH = (await c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [T])).rows[0].id;
    piece = (await c.query(`SELECT id FROM units WHERE code='piece' AND tenant_id=$1`, [T])).rows[0].id;
    kg = (await c.query(`SELECT id FROM units WHERE code='kg' AND tenant_id=$1`, [T])).rows[0].id;
    tray = (await c.query(`SELECT id FROM units WHERE code='tray' AND tenant_id=$1`, [T])).rows[0].id;
    REG = (await c.query(`INSERT INTO registers(tenant_id, branch_id, code, name) VALUES ($1,$2,'K1','كاشير') RETURNING id`, [T, BRANCH])).rows[0].id;
  });
  // ingredients, and harissa sold by the kilo, made in-house, lasting two days
  await product('semolina', 'سميد', 30, { unit: kg, weighed: true, cost: 30 });
  await product('sugar', 'سكر', 40, { unit: kg, weighed: true, cost: 40 });
  await product('butter', 'سمنة', 200, { unit: kg, weighed: true, cost: 200 });
  await receive('semolina', 50, 30); await receive('sugar', 50, 40); await receive('butter', 20, 200);
  await product('harissa', 'هريسة', 120, { unit: kg, weighed: true, expiry: true, cost: 0 });
  await product('cake', 'تورتة شيكولاتة', 450, { cost: 200 });
  await receive('cake', 5, 200);
  await w(async (c) => {
    await c.query(`UPDATE products SET shelf_life_days=2 WHERE tenant_id=$1 AND id=$2`, [T, P.harissa]);
    // per one kilo of harissa: 0.4 semolina, 0.3 sugar, 0.1 butter = 12 + 12 + 20 = 44
    await c.query(`INSERT INTO recipe_lines (tenant_id, product_id, ingredient_variant_id, qty) VALUES ($1,$2,$3,0.4), ($1,$2,$4,0.3), ($1,$2,$5,0.1)`, [T, P.harissa, V.semolina, V.sugar, V.butter]);
    // a tray is 2.5 kilos and sells at 280, not 300
    TRAY_PACK = (await c.query(`INSERT INTO product_units (tenant_id, product_id, unit_id, factor, price) VALUES ($1,$2,$3,2.5,280) RETURNING id`, [T, P.harissa, tray])).rows[0].id;
  });
});
after(async () => { if (db) await db.pool.end(); });

test('production takes the recipe off the shelf and puts the trays on it at their cost, with a dated lot', { skip }, async () => {
  const run = await w((c) => sweets!.postProduction(c, sctx(), { branch_id: BRANCH, variant_id: V.harissa, qty: 10 }));
  assert.match(run.code, /^PRD-\d{6}$/);
  assert.equal(inv!.num(run.unit_cost), 44);
  assert.equal(inv!.num(run.total_cost), 440);
  assert.equal(await onHand(V.harissa), 10);
  assert.equal(await onHand(V.semolina), 46);
  assert.equal(await onHand(V.sugar), 47);
  assert.equal(await onHand(V.butter), 19);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
  const lot = await db!.tq<any>(T, `SELECT batch_no, produced_on, expires_on, qty FROM stock_batches WHERE tenant_id=$1 AND id=$2`, [T, run.batch_id]);
  assert.equal(lot[0].batch_no, run.code);
  assert.equal(new Date(lot[0].produced_on).toLocaleDateString('en-CA'), today);
  assert.equal(inv!.num(lot[0].qty), 10);
  // a product with no recipe cannot be "produced" out of nothing
  await assert.rejects(w((c) => sweets!.postProduction(c, sctx(), { branch_id: BRANCH, variant_id: V.cake, qty: 1 })), /No recipe/);
});

test('a tray sells at the tray’s price with no override, and does not take the ingredients again', { skip }, async () => {
  const semolina = await onHand(V.semolina);
  const cashier = (p: string) => p !== 'pos.price_override';
  const sale = await w((c) => sales!.completeSale(c, till({ can: cashier }), { lines: [{ variant_id: V.harissa, qty: 2.5, pack_id: TRAY_PACK }], payments: [{ method: 'cash', amount: 300 }] }));
  assert.equal(inv!.num(sale.total), 280);
  const line = (await db!.tq<any>(T, `SELECT name, pack_id, qty, unit_cost FROM sale_lines WHERE tenant_id=$1 AND sale_id=$2`, [T, sale.id]))[0];
  assert.equal(line.name, 'هريسة — صينية');
  assert.equal(line.pack_id, TRAY_PACK);
  assert.equal(inv!.num(line.unit_cost), 44, 'the tray costs what its production cost');
  assert.equal(await onHand(V.harissa), 7.5);
  assert.equal(await onHand(V.semolina), semolina, 'a tray made this morning already took its semolina');
  // a pack belongs to its product
  await assert.rejects(w((c) => sales!.completeSale(c, till(), { lines: [{ variant_id: V.cake, qty: 1, pack_id: TRAY_PACK }], payments: [{ method: 'cash', amount: 500 }] })), /not sold for this item/);
  // by the kilo it is the kilo price
  const kilo = await w((c) => pos!.priceCart(c, { tenantId: T, tax: pos!.taxConfig({}), canOverridePrice: false, modules: MODULES }, { lines: [{ variant_id: V.harissa, qty: 1 }] }));
  assert.equal(kilo.total, 120);
});

test('a production is undone only while its trays are all on the shelf', { skip }, async () => {
  const first = (await db!.tq<any>(T, `SELECT id FROM production_runs WHERE tenant_id=$1 ORDER BY produced_at LIMIT 1`, [T]))[0];
  await assert.rejects(w((c) => sweets!.voidProduction(c, sctx(), first.id, 'غلط في العدد')), /Some of it is sold/);
  const second = await w((c) => sweets!.postProduction(c, sctx(), { branch_id: BRANCH, variant_id: V.harissa, qty: 5 }));
  const sugar = await onHand(V.sugar);
  await w((c) => sweets!.voidProduction(c, sctx(), second.id, 'اتسجّل مرتين'));
  assert.equal(await onHand(V.harissa), 7.5);
  assert.equal(await onHand(V.sugar), sugar + 1.5, 'the sugar went back');
  const lot = await db!.tq<any>(T, `SELECT qty FROM stock_batches WHERE tenant_id=$1 AND id=$2`, [T, second.batch_id]);
  assert.equal(inv!.num(lot[0].qty), 0);
});

let ORDER: any;
test('a special order needs a future due time, keeps its details, and takes a deposit into the drawer', { skip }, async () => {
  const base = { type: 'pickup' as const, branch_id: BRANCH, customer_label: 'مريم', phone: '+201011112222', lines: [{ variant_id: V.cake, qty: 1 }], kind: 'custom' as const };
  await assert.rejects(w((c) => ord!.placeOrder(c, octx(), { ...base })), /When is it due/);
  await assert.rejects(w((c) => ord!.placeOrder(c, octx(), { ...base, due_at: new Date(Date.now() - 3600_000).toISOString() })), /passed/);
  ORDER = await w((c) => ord!.placeOrder(c, octx(), { ...base, due_at: tomorrowAt(17), details: { writing: 'كل سنة وانتي طيبة يا مريم', servings: 12, flavor: 'شيكولاتة', photos: ['not-a-uuid'] } }));
  assert.equal(ORDER.kind, 'custom');
  assert.equal(ORDER.details.writing, 'كل سنة وانتي طيبة يا مريم');
  assert.equal(ORDER.details.servings, 12);
  assert.deepEqual(ORDER.details.photos, [], 'only real media ids');
  assert.equal(new Date(ORDER.promised_at).toISOString(), new Date(ORDER.due_at).toISOString());
  const sh = await w((c) => shifts!.openShift(c, { tenantId: T, actor: actor(), userId: userA, userLabel: 'منى' } as any, { register_id: REG, opening_float: 0 }));
  await w((c) => sweets!.takeOrderDeposit(c, sctx(), ORDER.id, { amount: 150, shift_id: sh.id }));
  await assert.rejects(w((c) => sweets!.takeOrderDeposit(c, sctx(), ORDER.id, { amount: 400 })), /More than the order/);
  const mv = await db!.tq<any>(T, `SELECT kind, amount, reason FROM cash_movements WHERE tenant_id=$1 AND shift_id=$2`, [T, sh.id]);
  assert.deepEqual(mv.map((m: any) => [m.kind, inv!.num(m.amount)]), [['in', 150]]);
  assert.match(mv[0].reason, /عربون طلبية ORD-/);
  // the board shows it tomorrow, with what is left
  const tomorrow = new Date(Date.now() + 86400000).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
  const bounds = await db!.pone<any>(`SELECT ($1::date::timestamp AT TIME ZONE 'Africa/Cairo') AS a, (($1::date + 1)::timestamp AT TIME ZONE 'Africa/Cairo') AS b`, [tomorrow]);
  const board = await w((c) => sweets!.customBoard(c, T, { from: bounds!.a, to: bounds!.b }));
  assert.equal(board.length, 1);
  assert.equal(board[0].remaining, 300);
});

test('the invoice on the day spends the deposit instead of counting it twice', { skip }, async () => {
  for (const s of ['confirmed', 'preparing', 'ready'] as const) await w((c) => ord!.moveOrder(c, octx(), ORDER.id, s));
  const out = await w((c) => ord!.completeOrder(c, octx(), ORDER.id, { payments: [{ method: 'cash', amount: 300 }] }));
  const pays = await db!.tq<any>(T, `SELECT method, amount FROM sale_payments WHERE tenant_id=$1 AND sale_id=$2 ORDER BY method`, [T, out.sale.id]);
  assert.deepEqual(pays.map((p: any) => [p.method, inv!.num(p.amount)]), [['cash', 300], ['deposit', 150]]);
  assert.equal(inv!.num(out.sale.total), 450);
  // the deposit was cash in the drawer the day it was taken; today's drawer counts only today's 300
  assert.equal(inv!.num(out.sale.paid_total), 450);
});

test('the plan: what usually sells today plus what is ordered, minus the shelf', { skip }, async () => {
  const plan = await w((c) => sweets!.productionPlan(c, T, BRANCH, 'Africa/Cairo'));
  const h = plan.find((x: any) => x.variant_id === V.harissa);
  assert.ok(h, 'harissa has a recipe and is stocked, so it is planned');
  assert.equal(h.on_hand, 7.5);
  assert.equal(h.made_today, 10);
  assert.equal(h.suggest, 0, 'the shelf already covers today');
  assert.ok(!plan.some((x: any) => x.variant_id === V.cake), 'a product with no recipe is bought, not made');
  const left = await w((c) => sweets!.leftovers(c, T, BRANCH, 'Africa/Cairo'));
  assert.equal(left.items.length, 0, 'nothing expires by tomorrow yet');
  await db!.pq(`SELECT set_config('app.bypass_rls','on',false)`);
  await w((c) => c.query(`UPDATE stock_batches SET expires_on = (now() AT TIME ZONE 'Africa/Cairo')::date WHERE tenant_id=$1 AND variant_id=$2 AND qty > 0`, [T, V.harissa]));
  const tonight = await w((c) => sweets!.leftovers(c, T, BRANCH, 'Africa/Cairo'));
  assert.equal(tonight.items.length, 1);
  assert.equal(tonight.items[0].qty, 7.5);
  assert.equal(tonight.items[0].value, 330);
});
