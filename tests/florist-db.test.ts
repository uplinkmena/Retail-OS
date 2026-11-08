/**
 * The florist, against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * What matters: an order is paid when it is taken, as one invoice with the delivery as its own line, and a bouquet's recipe
 * takes its roses off the shelf; it is delivered on its day in its slot and comes back with who received it; a pickup order
 * never goes out on the road; a day already gone is refused; occasions come back every year, soonest first; another shop
 * sees none of it.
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
const fl = url ? require('../src/modules/florist/core') as typeof import('../src/modules/florist/core') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const TZ = 'Africa/Cairo';
const platformActor = { type: 'platform' as const, id: null, label: 'test' };
type Shop = { T: string; user: string; branch: string; wh: string; reg: string; shift: string; modules: Set<string> };
let S: Shop, O: Shop;
const actor = (s: Shop) => ({ type: 'user' as const, id: s.user, label: 'owner' });
const fctx = (s: Shop = S) => ({ tenantId: s.T, actor: actor(s), userId: s.user, userLabel: 'منسّقة', timezone: TZ, settings: {}, modules: s.modules });
const till = (s: Shop) => ({ tenantId: s.T, actor: actor(s), userId: s.user, userLabel: 'owner', register: { id: s.reg, branch_id: s.branch, name: 'خزنة' }, branchId: s.branch, warehouseId: s.wh, shiftId: s.shift,
  settings: {}, timezone: TZ, pos: pos!.posSettings({}), inv: inv!.invSettings({}), modules: s.modules, can: () => true, authorized: null } as any);
const w = (fn: (c: any) => Promise<any>, s: Shop = S) => db!.withTenant(s.T, fn);
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });

async function store(template: string, slug: string): Promise<Shop> {
  const A = await plat!.createStore({ template, name: slug, slug, owner: { name: 'owner', username: 'owner' }, branch: { name: 'المحل' } }, platformActor);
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
async function product(name: string, price: number, stock: number, track = true): Promise<{ variant: string; product: string }> {
  return w(async (c) => {
    const unit = (await c.query(`SELECT id FROM units WHERE tenant_id=$1 AND code='piece'`, [S.T])).rows[0].id;
    const p = (await c.query(`INSERT INTO products(tenant_id, kind, name, base_unit_id, track_inventory, status) VALUES ($1,'product',$2,$3,$4,'active') RETURNING id`, [S.T, name, unit, track])).rows[0].id;
    const v = (await c.query(`INSERT INTO product_variants(tenant_id, product_id, price, is_default) VALUES ($1,$2,$3,true) RETURNING id`, [S.T, p, price])).rows[0].id;
    if (stock) await inv!.applyMove(c, { tenantId: S.T, actor: actor(S), settings: inv!.invSettings({}) }, { warehouseId: S.wh, variantId: v, productId: p, qty: stock, unitCost: price / 3, reason: 'receive' });
    return { variant: v, product: p };
  });
}

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  S = await store('FLORIST', 'florist-a'); O = await store('FLORIST', 'florist-b');
});
after(async () => { if (db) await db.pool.end(); });

let ROSE: any, BOUQUET: any, ORDER: any;
test('an order is one paid invoice with the delivery as a line, and the bouquet takes its roses', { skip }, async () => {
  assert.ok(S.modules.has('florist') && S.modules.has('recipes'));
  ROSE = await product('وردة حمرا', 15, 100);
  BOUQUET = await product('بوكيه 12 وردة حمرا', 450, 0, false);
  await w((c) => c.query(`INSERT INTO recipe_lines (tenant_id, product_id, ingredient_variant_id, qty) VALUES ($1,$2,$3,12)`, [S.T, BOUQUET.product, ROSE.variant]));
  const r = await w((c) => fl!.createOrder(c, fctx(), till(S), { customer_label: 'أستاذ وليد', phone: '01033334444', recipient_name: 'مدام منى', address: 'المعادي، شارع 9', deliver_on: today(), slot: '6 – 9',
    card_message: 'كل سنة وإنتي طيبة', card_from: 'وليد', items: [{ variant_id: BOUQUET.variant, qty: 1 }], delivery_fee: 50, payments: [{ method: 'cash', amount: 500 }] }));
  ORDER = r.order;
  assert.match(ORDER.code, /^FL-\d{5}$/);
  assert.equal(r.sale.total, 500);
  assert.equal(ORDER.items.length, 1); assert.equal(ORDER.items[0].name, 'بوكيه 12 وردة حمرا');
  const roses = await w(async (c) => Number((await c.query(`SELECT on_hand FROM stock_levels WHERE tenant_id=$1 AND variant_id=$2`, [S.T, ROSE.variant])).rows[0].on_hand));
  assert.equal(roses, 88, 'twelve roses left the shelf');
});

test('delivered on its day with who received it; a pickup never goes out; a day gone is refused', { skip }, async () => {
  await w((c) => fl!.moveOrder(c, fctx(), ORDER.id, 'preparing'));
  await w((c) => fl!.moveOrder(c, fctx(), ORDER.id, 'ready'));
  await w((c) => fl!.moveOrder(c, fctx(), ORDER.id, 'out', { driver: 'كريم' }));
  const done = await w((c) => fl!.moveOrder(c, fctx(), ORDER.id, 'delivered', { received_by: 'مدام منى' }));
  assert.equal(done.received_by, 'مدام منى'); assert.ok(done.delivered_at);
  await assert.rejects(() => w((c) => fl!.moveOrder(c, fctx(), ORDER.id, 'cancelled')), /Not in that state/);
  const pick = await w((c) => fl!.createOrder(c, fctx(), till(S), { customer_label: 'سارة', recipient_name: 'سارة', pickup: true, deliver_on: today(), items: [{ variant_id: ROSE.variant, qty: 5 }], delivery_fee: 50, payments: [{ method: 'cash', amount: 75 }] }));
  assert.equal(pick.order.delivery_fee, 0, 'no delivery on a pickup');
  await assert.rejects(() => w((c) => fl!.moveOrder(c, fctx(), pick.order.id, 'out')), /Picked up/);
  await assert.rejects(() => w((c) => fl!.createOrder(c, fctx(), till(S), { customer_label: 'x', recipient_name: 'y', address: 'z', deliver_on: '2020-01-01', items: [{ variant_id: ROSE.variant, qty: 1 }], payments: [{ method: 'cash', amount: 15 }] })), /A day gone/);
  await assert.rejects(() => w((c) => fl!.createOrder(c, fctx(), till(S), { customer_label: 'x', recipient_name: 'y', deliver_on: today(), items: [{ variant_id: ROSE.variant, qty: 1 }], payments: [{ method: 'cash', amount: 15 }] })), /Where to/);
});

test('occasions come back every year, soonest first', { skip }, async () => {
  const cust = await w(async (c) => (await c.query(`INSERT INTO customers (tenant_id, code, name, phone) VALUES ($1,'CUS-F1','أستاذ وليد','01033334444') RETURNING id`, [S.T])).rows[0].id);
  const [y, m, d] = today().split('-').map(Number);
  const in3 = new Date(Date.UTC(y, m - 1, d + 3)); const ago = new Date(Date.UTC(y, m - 1, d - 2));
  await w((c) => fl!.saveOccasion(c, fctx(), { customer_id: cust, title: 'عيد جواز', month: in3.getUTCMonth() + 1, day: in3.getUTCDate() }));
  await w((c) => fl!.saveOccasion(c, fctx(), { customer_id: cust, title: 'عيد ميلاد منى', month: ago.getUTCMonth() + 1, day: ago.getUTCDate() }));
  const up = await w((c) => fl!.upcoming(c, S.T, TZ, 14));
  assert.equal(up.length, 1, 'two days ago is next year, not soon');
  assert.equal(up[0].title, 'عيد جواز'); assert.equal(up[0].days_left, 3);
  const year = await w((c) => fl!.upcoming(c, S.T, TZ, 366));
  assert.equal(year[1].title, 'عيد ميلاد منى'); assert.ok(year[1].days_left >= 360);
  await assert.rejects(() => w((c) => fl!.saveOccasion(c, fctx(), { customer_id: cust, title: 'x', month: 2, day: 31 })), /No such day/);
});

test('another shop sees none of it', { skip }, async () => {
  assert.equal(await w(async (c) => (await c.query(`SELECT count(*)::int AS n FROM fl_orders`)).rows[0].n, O), 0);
  assert.deepEqual(await w((c) => fl!.upcoming(c, O.T, TZ, 366), O), []);
});
