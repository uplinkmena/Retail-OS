/**
 * The auto parts shop, against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * What matters: the shop opens with the common cars and a mechanic's price list, once; a part number matches
 * however it is written; by car the finder shows what fits (and what fits anything), by number it finds the part
 * even for another car and says it does not fit; a part's alternatives are the items sharing a number, best origin
 * first; a mechanic sees and pays the mechanic's price, on account; the car is written on the invoice and its
 * history; a part asked for is ordered, arrives, and is sold; another shop sees none of it.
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
const ap = url ? require('../src/modules/autoparts/core') as typeof import('../src/modules/autoparts/core') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const TZ = 'Africa/Cairo';
const platformActor = { type: 'platform' as const, id: null, label: 'test' };
type Shop = { T: string; user: string; branch: string; wh: string; reg: string; shift: string; modules: Set<string> };
let S: Shop, O: Shop; let SET: any;
const actor = (s: Shop) => ({ type: 'user' as const, id: s.user, label: 'owner' });
const actx = (s: Shop = S) => ({ tenantId: s.T, actor: actor(s), userId: s.user, userLabel: 'أ. سيد', timezone: TZ, country: 'EG', modules: s.modules });
const till = (s: Shop) => ({ tenantId: s.T, actor: actor(s), userId: s.user, userLabel: 'owner', register: { id: s.reg, branch_id: s.branch, name: 'خزنة' }, branchId: s.branch, warehouseId: s.wh, shiftId: s.shift,
  settings: {}, timezone: TZ, pos: pos!.posSettings({}), inv: inv!.invSettings({}), modules: s.modules, can: () => true, authorized: null } as any);
const tq = (s: Shop, q: string, p: any[] = []) => db!.tq<any>(s.T, q, p);
const ws = (fn: (c: any) => Promise<any>, s: Shop = S) => db!.withTenant(s.T, fn);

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
async function part(name: string, price: number, stock: number): Promise<string> {
  return ws(async (c) => {
    const unit = (await c.query(`SELECT id FROM units WHERE tenant_id=$1 AND code='piece'`, [S.T])).rows[0].id;
    const p = (await c.query(`INSERT INTO products(tenant_id, kind, name, base_unit_id, track_inventory, status) VALUES ($1,'product',$2,$3,true,'active') RETURNING id`, [S.T, name, unit])).rows[0].id;
    const v = (await c.query(`INSERT INTO product_variants(tenant_id, product_id, price, cost, is_default) VALUES ($1,$2,$3,$4,true) RETURNING id`, [S.T, p, price, price * 0.6])).rows[0].id;
    if (stock) await inv!.applyMove(c, { tenantId: S.T, actor: actor(S), settings: inv!.invSettings({}) }, { warehouseId: S.wh, variantId: v, productId: p, qty: stock, unitCost: price * 0.6, reason: 'receive' });
    return v;
  });
}

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  S = await store('AUTO_PARTS', 'parts-a'); O = await store('AUTO_PARTS', 'parts-b');
});
after(async () => { if (db) await db.pool.end(); });

let VERNA: any, COROLLA: any;
test('the shop opens with the common cars and a mechanic\'s price list — once', { skip }, async () => {
  assert.ok(S.modules.has('auto_parts') && S.modules.has('wholesale') && S.modules.has('credit_accounts'));
  SET = await ws((c) => ap!.ensureSetup(c, S.T, {}));
  const again = await ws((c) => ap!.ensureSetup(c, S.T, { autoparts: SET }));
  assert.equal(again.mechanic_list_id, SET.mechanic_list_id);
  const n = (await tq(S, `SELECT count(*)::int AS n FROM ap_vehicles WHERE tenant_id=$1`, [S.T]))[0].n;
  assert.ok(n >= 30);
  assert.equal(Number((await tq(S, `SELECT discount_pct FROM price_lists WHERE tenant_id=$1 AND id=$2`, [S.T, SET.mechanic_list_id]))[0].discount_pct), 10);
  VERNA = (await tq(S, `SELECT * FROM ap_vehicles WHERE tenant_id=$1 AND model='فيرنا'`, [S.T]))[0];
  COROLLA = (await tq(S, `SELECT * FROM ap_vehicles WHERE tenant_id=$1 AND model='كورولا' ORDER BY year_from LIMIT 1`, [S.T]))[0];
});

let PAD_ORIG: string, PAD_TW: string, PAD_COROLLA: string, OIL: string;
test('a part number matches however it is written; by car the finder shows what fits, by number it says when it does not', { skip }, async () => {
  PAD_ORIG = await part('تيل فرامل قدام فيرنا — أصلي', 1200, 4);
  PAD_TW = await part('تيل فرامل قدام فيرنا — تايواني', 650, 10);
  PAD_COROLLA = await part('تيل فرامل قدام كورولا', 900, 3);
  OIL = await part('زيت موتور 5W-30 4 لتر', 1100, 8);
  await ws(async (c) => {
    await ap!.savePart(c, actx(), PAD_ORIG, { brand: 'Hyundai Mobis', origin: 'original', position: 'قدام', numbers: [{ number: '58101-1RA00', kind: 'oem' }], vehicle_ids: [VERNA.id] });
    await ap!.savePart(c, actx(), PAD_TW, { brand: 'Hi-Q', origin: 'taiwan', position: 'قدام', numbers: [{ number: '58101 1ra00', kind: 'oem' }, { number: 'SP1401', kind: 'brand' }], vehicle_ids: [VERNA.id] });
    await ap!.savePart(c, actx(), PAD_COROLLA, { brand: 'Toyota', origin: 'original', numbers: [{ number: '04465-0D010', kind: 'oem' }], vehicle_ids: [COROLLA.id] });
    await ap!.savePart(c, actx(), OIL, { brand: 'Mobil', origin: 'europe', universal: true, numbers: [], vehicle_ids: [] });
  });
  const byCar = await ws((c) => ap!.findParts(c, actx(), { vehicle_id: VERNA.id }));
  assert.deepEqual(byCar.map((x: any) => x.variant_id).sort(), [PAD_ORIG, PAD_TW, OIL].sort(), 'what fits the Verna, and the oil that fits anything');
  assert.ok(byCar.every((x: any) => x.fits === 'yes'));
  const byNo = await ws((c) => ap!.findParts(c, actx(), { q: '044650d010', vehicle_id: VERNA.id }));
  assert.equal(byNo.length, 1); assert.equal(byNo[0].variant_id, PAD_COROLLA);
  assert.equal(byNo[0].fits, 'no', 'found by its number, but it is not on the Verna\'s list');
  assert.equal((await ws((c) => ap!.findParts(c, actx(), { q: 'sp-1401' })))[0].variant_id, PAD_TW);
  assert.equal(byCar.find((x: any) => x.variant_id === PAD_ORIG).alternatives, 1);
});

test('a part\'s alternatives are the items sharing its numbers, the original first', { skip }, async () => {
  const a = await ws((c) => ap!.alternatives(c, actx(), PAD_TW));
  assert.equal(a.part.origin, 'taiwan');
  assert.deepEqual(a.alternatives.map((x: any) => x.variant_id), [PAD_ORIG]);
  assert.deepEqual(a.vehicles.map((v: any) => v.id), [VERNA.id]);
});

let MECH: string, CAR: any;
test('a mechanic sees and pays the mechanic\'s price, on account; the car is written on the invoice and its history', { skip }, async () => {
  MECH = await ws((c) => ap!.customerByPhone(c, actx(), 'الأسطى رضا', '01011112222'));
  await ws((c) => ap!.makeMechanic(c, actx(), MECH, true, 20000, SET));
  const seen = await ws((c) => ap!.findParts(c, actx(), { vehicle_id: VERNA.id, customer_id: MECH }));
  assert.equal(seen.find((x: any) => x.variant_id === PAD_TW).your_price, 585, '650 less 10%');
  CAR = (await tq(S, `INSERT INTO ap_cars (tenant_id, customer_id, vehicle_id, year, plate_letters, plate_numbers) VALUES ($1,$2,$3,2015,'ر ق ب','4567') RETURNING *`, [S.T, MECH, VERNA.id]))[0];
  const sale = await ws((c) => ap!.sellParts(c, actx(), till(S), { lines: [{ variant_id: PAD_TW, qty: 1 }, { variant_id: OIL, qty: 1 }], customer_id: MECH, car_id: CAR.id, payments: [{ method: 'credit', amount: 585 + 990 }] }));
  assert.equal(Number(sale.total), 1575);
  assert.equal(Number((await tq(S, `SELECT balance FROM customers WHERE tenant_id=$1 AND id=$2`, [S.T, MECH]))[0].balance), 1575, 'on his account');
  const h = await ws((c) => ap!.carHistory(c, S.T, CAR.id));
  assert.equal(h.length, 1); assert.equal(h[0].lines.length, 2);
  assert.match(String((await tq(S, `SELECT note FROM sales WHERE tenant_id=$1 AND id=$2`, [S.T, sale.id]))[0].note), /فيرنا 2015/);
  const other = await ws((c) => ap!.customerByPhone(c, actx(), 'عميل تاني', '01099990000'));
  await assert.rejects(() => ws((c) => ap!.sellParts(c, actx(), till(S), { lines: [{ variant_id: OIL, qty: 1 }], customer_id: other, car_id: CAR.id, payments: [{ method: 'cash', amount: 1100 }] })), /Another customer/);
});

test('a part asked for: ordered, arrives, sold — and it cannot skip back', { skip }, async () => {
  const r = await ws((c) => ap!.createRequest(c, actx(), { customer_id: MECH, customer_label: 'الأسطى رضا', car_id: CAR.id, part_text: 'طقم دبرياج', source: 'counter' }));
  assert.match(r.code, /^R-\d{5}$/); assert.match(r.vehicle_label, /فيرنا 2015/);
  await ws((c) => ap!.moveRequest(c, actx(), r.id, 'ordered'));
  const clutch = await part('طقم دبرياج فيرنا', 2400, 1);
  await ws((c) => ap!.moveRequest(c, actx(), r.id, 'arrived', clutch));
  await assert.rejects(() => ws((c) => ap!.moveRequest(c, actx(), r.id, 'ordered')), /Not in that state/);
  await ws((c) => ap!.sellParts(c, actx(), till(S), { lines: [{ variant_id: clutch, qty: 1 }], customer_id: MECH, car_id: CAR.id, request_id: r.id, payments: [{ method: 'credit', amount: 2160 }] }));
  const done = (await tq(S, `SELECT status, sale_id, variant_id FROM ap_requests WHERE tenant_id=$1 AND id=$2`, [S.T, r.id]))[0];
  assert.equal(done.status, 'done'); assert.ok(done.sale_id); assert.equal(done.variant_id, clutch);
});

test('another parts shop sees none of it', { skip }, async () => {
  assert.equal((await tq(O, `SELECT count(*)::int AS n FROM ap_cars`))[0].n, 0);
  assert.equal((await tq(O, `SELECT count(*)::int AS n FROM ap_part_numbers`))[0].n, 0);
  assert.equal((await tq(O, `SELECT count(*)::int AS n FROM ap_requests`))[0].n, 0);
  await assert.rejects(() => ws((c) => ap!.alternatives(c, actx(O), PAD_TW), O), /not found/i);
});
