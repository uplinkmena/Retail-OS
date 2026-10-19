/**
 * The restaurant, against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * Modifiers: a required choice cannot be skipped, a choice that is not the dish's is refused, the server adds
 * the prices, and the chosen names travel on the line. Recipes: selling a dish takes its ingredients (and an
 * extra's) off the kitchen's stock at their cost, and a void puts them back. The floor: one open check per
 * table, rounds sent to the station that cooks them, a new item just goes while a sent one needs a manager and
 * tells the kitchen, a bill split by item, a service charge, and the check closing when nothing is left. The
 * kitchen: tickets move one step at a time, and an order the shop confirms is cooked once.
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
const rest = url ? require('../src/modules/restaurant/service') as typeof import('../src/modules/restaurant/service') : null;
const ord = url ? require('../src/modules/orders/orders') as typeof import('../src/modules/orders/orders') : null;
const auth = url ? require('../src/platform/auth') as typeof import('../src/platform/auth') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const platformActor = { type: 'platform' as const, id: null, label: 'test' };
const MODULES = new Set(['catalog', 'inventory', 'pos', 'cash_register', 'crm', 'modifiers', 'restaurant', 'kitchen', 'recipes', 'online_store', 'pickup', 'weights']);
let A: any, T: string, userA: string, WH: string, BRANCH: string, REG: string, piece: string, kg: string;
const C: Record<string, string> = {};   // categories
const V: Record<string, string> = {};   // variants
const P: Record<string, string> = {};   // products
const O: Record<string, string> = {};   // modifier options
let SIZE: string, EXTRAS: string;

const catCtx = () => ({ tenantId: T, userId: userA, modules: MODULES, canPrice: true, canCost: true, settings: {}, actor: { type: 'user' as const, id: userA, label: 'owner' } });
const invCtx = () => ({ tenantId: T, actor: { type: 'user' as const, id: null, label: 'tester' }, settings: inv!.invSettings({}) });
const settings = (over: any = {}) => ({ restaurant: { service_pct: 12 }, ...over });
const till = (over: any = {}) => ({
  tenantId: T, actor: { type: 'user' as const, id: userA, label: 'cashier' }, userId: userA, userLabel: 'منى',
  register: { id: REG, branch_id: BRANCH, name: 'كاشير ١' }, branchId: BRANCH, warehouseId: WH, shiftId: null,
  settings: settings(), pos: pos!.posSettings({}), inv: inv!.invSettings({}), modules: MODULES, can: over.can ?? (() => true), authorized: null,
} as any);
const floor = (over: any = {}) => ({ tenantId: T, actor: { type: 'user' as const, id: userA, label: 'waiter' }, userId: userA, userLabel: 'كريم', modules: MODULES, settings: settings(), timezone: 'Africa/Cairo', can: over.can ?? (() => true) } as any);
const onHand = async (v: string) => inv!.num((await db!.tone<any>(T, `SELECT on_hand FROM stock_levels WHERE tenant_id=$1 AND variant_id=$2 AND warehouse_id=$3`, [T, v, WH]))?.on_hand);
const w = <X>(fn: (c: any) => Promise<X>) => db!.withTenant(T, fn);

async function product(key: string, name: string, price: number, o: { unit?: string; track?: boolean; weighed?: boolean; category?: string; cost?: number } = {}) {
  await w(async (c) => {
    const id = await cat!.writeProduct(c, catCtx() as any, { kind: 'product', name, base_unit_id: o.unit || piece, track_inventory: o.track ?? true, sold_by_weight: !!o.weighed, track_expiry: false,
      serial_kind: 'none', status: 'active', category_id: o.category ? C[o.category] : null, variants: [{ price, cost: o.cost ?? price * 0.4 }] } as any);
    P[key] = id;
    V[key] = (await db!.row<any>(c, `SELECT id FROM product_variants WHERE tenant_id=$1 AND product_id=$2 AND is_default`, [T, id]))!.id;
  });
}
async function stockUp(key: string, qty: number, cost: number) {
  await w(async (c) => {
    const d = await docs!.createAdjustment(c, invCtx() as any, { warehouse_id: WH, kind: 'receive', lines: [{ variant_id: V[key], qty, unit_cost: cost }], created_by: userA }, { modules: MODULES });
    await docs!.postAdjustment(c, invCtx() as any, d.id, { modules: MODULES, userId: userA });
  });
}

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'trendora_cloud_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  A = await plat!.createStore({ template: 'RESTAURANT', name: 'مطعم الشاورما', slug: 'rest-a', owner: { name: 'حسام', username: 'owner' }, branch: { name: 'الفرع الرئيسي' } }, platformActor);
  T = A.tenant.id;
  for (const m of MODULES) await db.pq(`INSERT INTO tenant_modules(tenant_id, module, enabled) VALUES ($1,$2,true) ON CONFLICT (tenant_id, module) DO UPDATE SET enabled=true`, [T, m]);
  await w(async (c) => {
    userA = (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id;
    WH = (await c.query(`SELECT id FROM warehouses WHERE tenant_id=$1`, [T])).rows[0].id;
    BRANCH = (await c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [T])).rows[0].id;
    piece = (await c.query(`SELECT id FROM units WHERE code='piece' AND tenant_id=$1`, [T])).rows[0].id;
    kg = (await c.query(`SELECT id FROM units WHERE code='kg' AND tenant_id=$1`, [T])).rows[0].id;
    for (const r of (await c.query(`SELECT id, name FROM categories WHERE tenant_id=$1`, [T])).rows) C[r.name] = r.id;
    REG = (await c.query(`INSERT INTO registers(tenant_id, branch_id, code, name) VALUES ($1,$2,'K1','كاشير ١') RETURNING id`, [T, BRANCH])).rows[0].id;
  });
  // ingredients
  await product('bread', 'عيش شاورما', 3, { cost: 2 });
  await product('chicken', 'فراخ متبلة', 200, { unit: kg, weighed: true, cost: 150 });
  await product('cheese', 'جبنة موتزاريلا', 300, { unit: kg, weighed: true, cost: 240 });
  await stockUp('bread', 100, 2); await stockUp('chicken', 10, 150); await stockUp('cheese', 5, 240);
  // dishes, not stocked themselves
  await product('shawarma', 'شاورما فراخ', 60, { track: false, category: 'السندوتشات' });
  await product('grill', 'نص فرخة مشوية', 180, { track: false, category: 'المشويات' });
  await product('cola', 'كولا', 20, { track: true, category: 'المشروبات الباردة', cost: 10 });
  await stockUp('cola', 48, 10);
  // choices: a size (exactly one) and extras (up to two)
  await w(async (c) => {
    SIZE = (await c.query(`INSERT INTO modifier_groups (tenant_id, name, min_select, max_select) VALUES ($1,'الحجم',1,1) RETURNING id`, [T])).rows[0].id;
    EXTRAS = (await c.query(`INSERT INTO modifier_groups (tenant_id, name, min_select, max_select) VALUES ($1,'إضافات',0,2) RETURNING id`, [T])).rows[0].id;
    for (const [k, g, n, d] of [['regular', SIZE, 'عادي', 0], ['large', SIZE, 'كبير', 15], ['cheese', EXTRAS, 'زيادة جبنة', 10], ['nogarlic', EXTRAS, 'من غير توم', 0], ['fries', EXTRAS, 'بطاطس', 12]] as const) {
      O[k] = (await c.query(`INSERT INTO modifier_options (tenant_id, group_id, name, price_delta) VALUES ($1,$2,$3,$4) RETURNING id`, [T, g, n, d])).rows[0].id;
    }
    for (const [i, g] of [SIZE, EXTRAS].entries()) await c.query(`INSERT INTO product_modifier_groups (tenant_id, product_id, group_id, sort) VALUES ($1,$2,$3,$4)`, [T, P.shawarma, g, i]);
    // a shawarma: one bread and 150 g of chicken; «زيادة جبنة» adds 50 g of cheese
    await c.query(`INSERT INTO recipe_lines (tenant_id, product_id, ingredient_variant_id, qty) VALUES ($1,$2,$3,1), ($1,$2,$4,0.15)`, [T, P.shawarma, V.bread, V.chicken]);
    await c.query(`INSERT INTO recipe_lines (tenant_id, option_id, ingredient_variant_id, qty) VALUES ($1,$2,$3,0.05)`, [T, O.cheese, V.cheese]);
    await c.query(`INSERT INTO recipe_lines (tenant_id, product_id, ingredient_variant_id, qty) VALUES ($1,$2,$3,0.5)`, [T, P.grill, V.chicken]);
    // stations: the grill cooks grills and sandwiches; cold drinks go nowhere
    await c.query(`INSERT INTO kitchen_stations (tenant_id, branch_id, name, category_ids) VALUES ($1,$2,'الشواية',$3), ($1,$2,'السندوتشات',$4)`, [T, BRANCH, [C['المشويات']], [C['السندوتشات']]]);
  });
});
after(async () => { if (db) await db.pool.end(); });

const quote = (lines: any[], lenient = false) => w((c) => pos!.priceCart(c, { tenantId: T, tax: pos!.taxConfig({}), canOverridePrice: false, modules: MODULES, channel: 'pos', lenientModifiers: lenient }, { lines }));

test('a required choice cannot be skipped, a foreign one is refused, and the server adds the prices', { skip }, async () => {
  await assert.rejects(quote([{ variant_id: V.shawarma, qty: 1 }]), /choice is missing/);
  await assert.rejects(quote([{ variant_id: V.shawarma, qty: 1, modifiers: [O.regular, O.large] }]), /Too many choices/);
  await assert.rejects(quote([{ variant_id: V.shawarma, qty: 1, modifiers: [O.regular, O.cheese, O.nogarlic, O.fries] }]), /Too many choices/);
  await assert.rejects(quote([{ variant_id: V.cola, qty: 1, modifiers: [O.cheese] }]), /no choices/);
  const q = await quote([{ variant_id: V.shawarma, qty: 2, modifiers: [O.large, O.cheese] }]);
  assert.equal(q.lines[0].unit_price, 85);                          // 60 + 15 + 10
  assert.equal(q.total, 170);
  assert.equal(q.lines[0].name, 'شاورما فراخ (كبير، زيادة جبنة)');
  assert.deepEqual(q.lines[0].modifiers.map((m) => m.name), ['كبير', 'زيادة جبنة']);
  // a choice made where the customer stood (offline, an order agreed earlier) is not refused for a missing group
  assert.equal((await quote([{ variant_id: V.shawarma, qty: 1 }], true)).total, 60);
});

test('selling a dish takes its ingredients and its extra’s off the shelf, at their cost; a void puts them back', { skip }, async () => {
  const bread0 = await onHand(V.bread), chicken0 = await onHand(V.chicken), cheese0 = await onHand(V.cheese);
  const sale = await w((c) => sales!.completeSale(c, till(), { lines: [{ variant_id: V.shawarma, qty: 2, modifiers: [O.regular, O.cheese] }], payments: [{ method: 'cash', amount: 140 }] }));
  assert.equal(inv!.num(sale.total), 140);
  assert.equal(await onHand(V.bread), bread0 - 2);
  assert.equal(await onHand(V.chicken), chicken0 - 0.3);
  assert.equal(await onHand(V.cheese), cheese0 - 0.1);
  // 2 × (bread 2 + 0.15 kg × 150 + 0.05 kg × 240) = 2 × 36.5
  assert.equal(inv!.num(sale.cost_total), 73);
  const line = (await db!.tq<any>(T, `SELECT name, modifiers, unit_cost FROM sale_lines WHERE tenant_id=$1 AND sale_id=$2`, [T, sale.id]))[0];
  assert.equal(line.name, 'شاورما فراخ (عادي، زيادة جبنة)');
  assert.equal(line.modifiers.length, 2);
  assert.equal(inv!.num(line.unit_cost), 36.5);
  await w((c) => sales!.voidSale(c, till(), sale.id, 'غلط'));
  assert.equal(await onHand(V.bread), bread0);
  assert.equal(await onHand(V.chicken), chicken0);
  assert.equal(await onHand(V.cheese), cheese0);
});

let K: any;
test('a table has one open check; rounds go to the station that cooks them, a cold drink goes nowhere', { skip }, async () => {
  const table = await db!.tq<any>(T, `INSERT INTO dining_tables (tenant_id, branch_id, name, seats) VALUES ($1,$2,'ت 4',4) RETURNING id`, [T, BRANCH]);
  K = await w((c) => rest!.openCheck(c, floor(), { branch_id: BRANCH, table_id: table[0].id, guests: 3 }));
  const again = await w((c) => rest!.openCheck(c, floor(), { branch_id: BRANCH, table_id: table[0].id, guests: 2 }));
  assert.equal(again.id, K.id, 'the party at the table is the same check');
  await w((c) => rest!.addItems(c, floor(), K.id, [
    { variant_id: V.shawarma, qty: 2, modifiers: [O.large], seat: 1 }, { variant_id: V.grill, qty: 1, seat: 2 }, { variant_id: V.cola, qty: 3 },
  ]));
  const sent = await w((c) => rest!.sendRound(c, floor(), K.id));
  assert.equal(sent.items, 3);
  assert.equal(sent.tickets, 2, 'grill and sandwiches, the cola to nobody');
  const tickets = await db!.tq<any>(T, `SELECT k.items, s.name AS station, k.label FROM kitchen_tickets k JOIN kitchen_stations s ON s.id=k.station_id WHERE k.tenant_id=$1 AND k.source_id=$2 ORDER BY s.name`, [T, K.id]);
  assert.deepEqual(tickets.map((x: any) => [x.station, x.items.map((i: any) => i.name)]), [['السندوتشات', ['شاورما فراخ (كبير)']], ['الشواية', ['نص فرخة مشوية']]]);
  assert.equal(tickets[0].label, 'ت 4');
  await assert.rejects(w((c) => rest!.sendRound(c, floor(), K.id)), /Nothing new/);
});

test('a new item just goes; a sent one needs a manager and a reason, and tells the kitchen', { skip }, async () => {
  const [fresh] = await w((c) => rest!.addItems(c, floor(), K.id, [{ variant_id: V.cola, qty: 1 }]));
  assert.deepEqual(await w((c) => rest!.voidItem(c, floor({ can: () => false }), fresh.id, null)), { removed: true });
  const grill = (await db!.tq<any>(T, `SELECT id FROM check_items WHERE tenant_id=$1 AND check_id=$2 AND variant_id=$3`, [T, K.id, V.grill]))[0];
  await assert.rejects(w((c) => rest!.voidItem(c, floor({ can: (p: string) => p === 'table.serve' }), grill.id, 'غلط')), /needs a manager/);
  await w((c) => rest!.voidItem(c, floor(), grill.id, 'الزبون غيّر رأيه'));
  const voidTicket = await db!.tq<any>(T, `SELECT note, items FROM kitchen_tickets WHERE tenant_id=$1 AND source_id=$2 AND note LIKE 'إلغاء%'`, [T, K.id]);
  assert.equal(voidTicket.length, 1);
  assert.equal(voidTicket[0].items[0].void, true);
});

test('the bill splits by item, carries the service charge, and the check closes when nothing is left', { skip }, async () => {
  const view = await w((c) => rest!.checkView(c, floor(), K.id));
  // 2 × 75 + 3 × 20 = 210, service 12% = 25.20
  assert.equal(view.bill.subtotal, 210);
  assert.equal(view.bill.service, 25.2);
  assert.equal(view.bill.total, 235.2);
  const shawarma = view.items.find((i: any) => i.variant_id === V.shawarma && i.status === 'sent');
  const first = await w((c) => rest!.payCheck(c, floor(), till({ can: (p: string) => p !== 'pos.price_override' }), K.id, { item_ids: [shawarma.id], payments: [{ method: 'cash', amount: 200 }] }));
  assert.equal(first.closed, false);
  assert.equal(inv!.num(first.sale.total), 168);                     // 150 + 18 service
  const lines = await db!.tq<any>(T, `SELECT name, total FROM sale_lines WHERE tenant_id=$1 AND sale_id=$2 ORDER BY sort`, [T, first.sale.id]);
  assert.deepEqual(lines.map((l: any) => [l.name, inv!.num(l.total)]), [['شاورما فراخ (كبير)', 150], ['خدمة الصالة', 18]]);
  await assert.rejects(w((c) => rest!.payCheck(c, floor(), till(), K.id, { item_ids: [shawarma.id], payments: [{ method: 'cash', amount: 200 }] })), /already paid/);
  const colaBefore = await onHand(V.cola);
  const rest2 = await w((c) => rest!.payCheck(c, floor(), till(), K.id, { payments: [{ method: 'card', amount: 67.2 }] }));
  assert.equal(rest2.closed, true);
  assert.equal(await onHand(V.cola), colaBefore - 3);
  const k = await db!.tq<any>(T, `SELECT status FROM table_checks WHERE id=$1`, [K.id]);
  assert.equal(k[0].status, 'paid');
  await assert.rejects(w((c) => rest!.addItems(c, floor(), K.id, [{ variant_id: V.cola, qty: 1 }])), /closed/);
});

test('a check moves to a free table, never onto a taken one; a check the kitchen has needs a manager to void', { skip }, async () => {
  const [t1, t2] = await db!.tq<any>(T, `INSERT INTO dining_tables (tenant_id, branch_id, name) VALUES ($1,$2,'ت 7'), ($1,$2,'ت 8') RETURNING id`, [T, BRANCH]);
  const a = await w((c) => rest!.openCheck(c, floor(), { branch_id: BRANCH, table_id: t1.id }));
  const b = await w((c) => rest!.openCheck(c, floor(), { branch_id: BRANCH, table_id: t2.id }));
  await assert.rejects(w((c) => rest!.moveCheck(c, floor(), a.id, t2.id)), /taken/);
  await w((c) => rest!.voidCheck(c, floor(), b.id, 'مشيوا'));
  const moved = await w((c) => rest!.moveCheck(c, floor(), a.id, t2.id));
  assert.equal(moved.table_id, t2.id);
  await w((c) => rest!.addItems(c, floor(), a.id, [{ variant_id: V.grill, qty: 1 }]));
  await w((c) => rest!.sendRound(c, floor(), a.id));
  await assert.rejects(w((c) => rest!.voidCheck(c, floor({ can: () => false }), a.id, 'مشيوا')), /needs a manager/);
  await w((c) => rest!.voidCheck(c, floor(), a.id, 'مشيوا'));
  const t = await db!.tq<any>(T, `SELECT status FROM kitchen_tickets WHERE tenant_id=$1 AND source_id=$2`, [T, a.id]);
  assert.deepEqual(t.map((x: any) => x.status), ['void']);
});

test('the kitchen moves a ticket one step at a time; a confirmed order is cooked once; a counter sale is a takeaway', { skip }, async () => {
  const k = await db!.tq<any>(T, `SELECT id FROM kitchen_tickets WHERE tenant_id=$1 AND status='new' ORDER BY created_at LIMIT 1`, [T]);
  await assert.rejects(w((c) => rest!.bumpTicket(c, T, k[0].id, 'served')), /Cannot go/);
  assert.equal((await w((c) => rest!.bumpTicket(c, T, k[0].id, 'preparing'))).status, 'preparing');
  const ready = await w((c) => rest!.bumpTicket(c, T, k[0].id, 'ready'));
  assert.ok(ready.ready_at);
  assert.equal((await w((c) => rest!.bumpTicket(c, T, k[0].id, 'served'))).status, 'served');

  const o = await w(async (c) => {
    const t = (await auth!.tenantCtxIn(c, T))!;
    const ctx = { tenantId: T, actor: { type: 'user', id: userA, label: 'owner' }, who: { type: 'user', id: userA, label: 'owner' }, userId: userA, userLabel: 'owner',
      settings: t.settings, timezone: t.timezone, modules: MODULES, inv: inv!.invSettings({}), can: () => true } as any;
    const placed = await ord!.placeOrder(c, ctx, { type: 'pickup', branch_id: BRANCH, customer_label: 'سارة', phone: '+201000000001', lines: [{ variant_id: V.shawarma, qty: 1, modifiers: [O.regular] }] });
    await ord!.moveOrder(c, ctx, placed.id, 'confirmed');
    return placed;
  });
  const orderTickets = await db!.tq<any>(T, `SELECT label, items FROM kitchen_tickets WHERE tenant_id=$1 AND source='order' AND source_id=$2`, [T, o.id]);
  assert.equal(orderTickets.length, 1);
  assert.match(orderTickets[0].label, /^ORD-\d+ · استلام$/);
  assert.equal(orderTickets[0].items[0].name, 'شاورما فراخ (عادي)');
  const kitchen = await w((c) => rest!.ticketForSale(c, T, { id: '00000000-0000-0000-0000-000000000000', code: 'X', branch_id: BRANCH }));
  assert.deepEqual(kitchen, [], 'nothing on a sale that is not there');
});
