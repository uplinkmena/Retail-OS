/**
 * Building materials and timber, against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * What matters: timber volume is length × width × thickness × count in cubic metres; the saw layout never puts a piece past
 * the sheet and counts sheets and cuts honestly; the ready list sells cement by the bag and the ton (a pack of 20); a quote
 * priced by the ton is honoured at its price when it becomes the invoice, even after the price went up, with the delivery as
 * a line and the site on it; on account it lands on the contractor's statement under that site; a trip goes out and comes
 * back with who received it; a cutting list becomes a quote of sheets and cuts; another shop sees none of it.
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
const ct = require('../src/modules/contractors/core') as typeof import('../src/modules/contractors/core');
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const TZ = 'Africa/Cairo';
const platformActor = { type: 'platform' as const, id: null, label: 'test' };
type Shop = { T: string; user: string; branch: string; wh: string; reg: string; shift: string; modules: Set<string> };
let S: Shop, W: Shop, O: Shop;
const actor = (s: Shop) => ({ type: 'user' as const, id: s.user, label: 'owner' });
const cctx = (s: Shop = S) => ({ tenantId: s.T, actor: actor(s), userId: s.user, userLabel: 'المعلم', timezone: TZ, settings: {}, modules: s.modules });
const till = (s: Shop) => ({ tenantId: s.T, actor: actor(s), userId: s.user, userLabel: 'owner', register: { id: s.reg, branch_id: s.branch, name: 'خزنة' }, branchId: s.branch, warehouseId: s.wh, shiftId: s.shift,
  settings: {}, timezone: TZ, pos: pos!.posSettings({}), inv: inv!.invSettings({}), modules: s.modules, can: () => true, authorized: null } as any);
const ws = (fn: (c: any) => Promise<any>, s: Shop = S) => db!.withTenant(s.T, fn);
const item = (name: string, s: Shop = S) => ws(async (c) => (await c.query(`SELECT v.id AS variant_id, v.product_id, (SELECT pu.id FROM product_units pu WHERE pu.tenant_id=p.tenant_id AND pu.product_id=p.id LIMIT 1) AS pack_id
    FROM products p JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id WHERE p.tenant_id=$1 AND p.name=$2`, [s.T, name])).rows[0], s);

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
  S = await store('BUILDING_MATERIALS', 'materials-a'); W = await store('TIMBER', 'timber-a'); O = await store('BUILDING_MATERIALS', 'materials-b');
});
after(async () => { if (db) await db.pool.end(); });

test('timber volume is length × width × thickness × count, in cubic metres', () => {
  assert.equal(ct.volumeM3([{ l: 400, w: 10, t: 5, n: 50 }]), 1);
  assert.equal(ct.volumeM3([{ l: 300, w: 15, t: 2.5, n: 10 }, { l: 400, w: 10, t: 5, n: 1 }]), 0.133);
});

test('the saw layout keeps every piece on the sheet and counts sheets and cuts', () => {
  const lay = ct.layoutSheets([{ label: 'جنب', w: 60, h: 200, qty: 4 }, { label: 'رف', w: 58, h: 40, qty: 10 }], 122, 244, 0.4);
  assert.equal(lay.unplaced.length, 0);
  for (const s of lay.sheets) for (const p of s.placed) { assert.ok(p.x >= 0 && p.y >= 0 && p.x + p.w <= 122.0001 && p.y + p.h <= 244.0001, JSON.stringify(p)); }
  assert.equal(lay.sheets.reduce((n, s) => n + s.placed.length, 0), 14);
  assert.ok(lay.sheets.length >= 2 && lay.sheets.length <= 3, String(lay.sheets.length));
  assert.ok(lay.cuts >= 14 && lay.used_pct > 50 && lay.used_pct <= 100);
  // no two pieces overlap on a sheet
  for (const s of lay.sheets) for (let i = 0; i < s.placed.length; i++) for (let j = i + 1; j < s.placed.length; j++) {
    const a = s.placed[i], b = s.placed[j];
    assert.ok(a.x + a.w <= b.x + 0.001 || b.x + b.w <= a.x + 0.001 || a.y + a.h <= b.y + 0.001 || b.y + b.h <= a.y + 0.001, 'overlap');
  }
  assert.deepEqual(ct.layoutSheets([{ label: 'كبيرة', w: 130, h: 250, qty: 1 }], 122, 244).unplaced, ['كبيرة']);
});

test('the ready list sells cement by the bag and by the ton, once', { skip }, async () => {
  assert.ok(S.modules.has('contractors') && S.modules.has('credit_accounts'));
  const r = await ws((c) => ct.starter(c, cctx(), 'materials'));
  assert.equal(r.products, ct.STARTER.materials.length);
  assert.deepEqual(await ws((c) => ct.starter(c, cctx(), 'materials')), { products: 0 });
  const cem = await item('أسمنت بورتلاندي');
  const pack = await ws(async (c) => (await c.query(`SELECT pu.factor, u.code FROM product_units pu JOIN units u ON u.id=pu.unit_id WHERE pu.id=$1`, [cem.pack_id])).rows[0]);
  assert.equal(Number(pack.factor), 20); assert.equal(pack.code, 'ton');
});

let MAHMOUD: string, SITE: string, Q: any;
test('a quote by the ton is honoured at its price when it becomes the invoice, with delivery and the site', { skip }, async () => {
  const cem = await item('أسمنت بورتلاندي'), steel = await item('حديد تسليح 12 مم');
  await ws(async (c) => {
    await c.query(`UPDATE product_variants SET price=150 WHERE id=$1`, [cem.variant_id]);   // a bag
    await c.query(`UPDATE product_variants SET price=38 WHERE id=$1`, [steel.variant_id]);   // a kilo
    await inv!.applyMove(c, { tenantId: S.T, actor: actor(S), settings: inv!.invSettings({}) }, { warehouseId: S.wh, variantId: cem.variant_id, productId: cem.product_id, qty: 400, unitCost: 120, reason: 'receive' });
    await inv!.applyMove(c, { tenantId: S.T, actor: actor(S), settings: inv!.invSettings({}) }, { warehouseId: S.wh, variantId: steel.variant_id, productId: steel.product_id, qty: 5000, unitCost: 30, reason: 'receive' });
  });
  MAHMOUD = await ws(async (c) => (await c.query(`INSERT INTO customers (tenant_id, code, name, phone, credit_limit) VALUES ($1,'CUS-T1','المقاول محمود','01000000001',500000) RETURNING id`, [S.T])).rows[0].id);
  SITE = (await ws((c) => ct.saveSite(c, cctx(), { customer_id: MAHMOUD, name: 'عمارة المعادي', address: 'شارع 9', contact_name: 'ريس شعبان', contact_phone: '01000000002' }))).id;
  // 2 tons of cement (40 bags at 150 = 6000) at the seller's price of 2900 a ton, and 1.5 tons of steel at the list price (38/kg)
  Q = await ws((c) => ct.saveQuote(c, cctx(), { customer_id: MAHMOUD, customer_label: 'المقاول محمود', site_id: SITE, delivery_fee: 600,
    lines: [{ variant_id: cem.variant_id, pack_id: cem.pack_id, qty: 2, unit_price: 2900 }, { variant_id: steel.variant_id, pack_id: steel.pack_id, qty: 1.5 }] }));
  assert.match(Q.code, /^Q-\d{5}$/);
  assert.equal(Q.lines[0].unit_price, 2900); assert.equal(Q.lines[0].amount, 5800);
  assert.equal(Q.lines[1].unit_price, 38000); assert.equal(Q.lines[1].amount, 57000);
  assert.equal(Q.total, 5800 + 57000 + 600);
  // the price goes up before the contractor says yes: the quote still holds
  await ws((c) => c.query(`UPDATE product_variants SET price=170 WHERE id=$1`, [cem.variant_id]));
  const r = await ws((c) => ct.convertQuote(c, cctx(), till(S), Q.id, { payments: [{ method: 'credit', amount: Q.total }], trip: { vehicle: 'نقل تقيل', driver: 'عم سيد' } }));
  assert.equal(r.sale.total, Q.total);
  const lines = await ws(async (c) => (await c.query(`SELECT name, qty, total FROM sale_lines WHERE sale_id=$1 ORDER BY sort`, [r.sale.id])).rows);
  assert.equal(lines.length, 3);
  assert.equal(Number(lines[0].qty), 40);
  assert.ok(lines.some((l: any) => l.name === ct.DELIVERY_NAME && Number(l.total) === 600));
  assert.ok(r.trip && r.trip.site_id === SITE && r.trip.fee === 600);
  await assert.rejects(() => ws((c) => ct.convertQuote(c, cctx(), till(S), Q.id, { payments: [{ method: 'cash', amount: 1 }] })), /Already invoiced/);
});

test('on account it lands on the contractor\'s statement under that site', { skip }, async () => {
  const st = await ws((c) => ct.statement(c, S.T, MAHMOUD));
  assert.equal(st.balance, Q.total);
  const site = st.sites.find((x: any) => x.id === SITE);
  assert.equal(site.bought, Q.total);
  assert.equal(st.sales[0].site, 'عمارة المعادي');
});

test('a trip goes out and comes back with who received it', { skip }, async () => {
  const tr = await ws(async (c) => (await c.query(`SELECT id FROM ct_trips WHERE tenant_id=$1`, [S.T])).rows[0].id);
  const out = await ws((c) => ct.moveTrip(c, cctx(), tr, 'on_way'));
  assert.equal(out.status, 'on_way');
  const done = await ws((c) => ct.moveTrip(c, cctx(), tr, 'delivered', { received_by: 'ريس شعبان' }));
  assert.equal(done.received_by, 'ريس شعبان'); assert.ok(done.delivered_at);
  await assert.rejects(() => ws((c) => ct.moveTrip(c, cctx(), tr, 'on_way')), /Not in that state/);
  const other = await ws(async (c) => (await c.query(`INSERT INTO customers (tenant_id, code, name) VALUES ($1,'CUS-T2','مقاول تاني') RETURNING id`, [S.T])).rows[0].id);
  const theirs = (await ws((c) => ct.saveSite(c, cctx(), { customer_id: other, name: 'فيلا التجمع' }))).id;
  await assert.rejects(() => ws((c) => ct.createTrip(c, cctx(), { customer_id: MAHMOUD, site_id: theirs })), /Another customer/);
});

test('a cutting list becomes a quote of sheets and cuts', { skip }, async () => {
  await ws((c) => ct.starter(c, cctx(W), 'timber'), W);
  const mdf = await item('MDF 18 مم', W);
  await ws((c) => c.query(`UPDATE product_variants SET price=1450 WHERE id=$1`, [mdf.variant_id]), W);
  const cl = await ws((c) => ct.saveCutList(c, cctx(W), { customer_label: 'ورشة عم حسن', sheet_variant_id: mdf.variant_id, sheet_w: 122, sheet_h: 244, pieces: [{ label: 'جنب', w: 60, h: 200, qty: 4 }, { label: 'رف', w: 58, h: 40, qty: 10 }] }), W);
  assert.match(cl.code, /^CUT-/);
  assert.equal(cl.cut_price, 5);
  const q = await ws((c) => ct.cutListQuote(c, cctx(W), cl.id), W);
  assert.equal(q.lines.length, 2);
  assert.equal(q.lines[0].qty, cl.sheets); assert.equal(q.lines[0].amount, cl.sheets * 1450);
  assert.equal(q.lines[1].amount, cl.cuts * 5);
  const again = await ws((c) => ct.cutListQuote(c, cctx(W), cl.id), W);
  assert.equal(again.id, q.id, 'one quote per list');
  await assert.rejects(() => ws((c) => ct.saveCutList(c, cctx(W), { customer_label: 'x', sheet_name: 'لوح', sheet_w: 122, sheet_h: 244, pieces: [{ label: 'باب', w: 130, h: 250, qty: 1 }] }), W), /bigger than the sheet/);
});

test('another shop sees none of it', { skip }, async () => {
  assert.equal(await ws(async (c) => (await c.query(`SELECT count(*)::int AS n FROM ct_quotes`)).rows[0].n, O), 0);
  assert.equal(await ws(async (c) => (await c.query(`SELECT count(*)::int AS n FROM ct_sites`)).rows[0].n, O), 0);
  await assert.rejects(() => ws((c) => ct.statement(c, O.T, MAHMOUD), O), /not found|Customer/i);
});
