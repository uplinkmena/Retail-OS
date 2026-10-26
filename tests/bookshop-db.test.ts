/**
 * The bookshop, against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * What matters: a list is priced and counted in bags from the shelf; sold at the counter with the list discount;
 * an order prepared holds its items so nobody else sells them, and a second one cannot hold what is not there;
 * picked up it is sold, cancelled it is let go; an outside book's copies go to the queue in order, a cancelled or
 * expired hold passes to the next; a copy job is priced by the face and binding and takes its paper from stock;
 * another shop sees none of it.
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
const bk = url ? require('../src/modules/bookshop/core') as typeof import('../src/modules/bookshop/core') : null;
const ticks = url ? require('../src/modules/bookshop/ticks') as typeof import('../src/modules/bookshop/ticks') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const TZ = 'Africa/Cairo';
const platformActor = { type: 'platform' as const, id: null, label: 'test' };
type Shop = { T: string; user: string; branch: string; wh: string; reg: string; shift: string; modules: Set<string> };
let S: Shop, O: Shop; let SET: any;

const actor = (s: Shop) => ({ type: 'user' as const, id: s.user, label: 'owner' });
const bctx = (s: Shop = S, settings = SET) => ({ tenantId: s.T, actor: actor(s), userId: s.user, userLabel: 'أ. سامي', timezone: TZ, settings, inv: inv!.invSettings({}) });
const till = (s: Shop) => ({ tenantId: s.T, actor: actor(s), userId: s.user, userLabel: 'owner', register: { id: s.reg, branch_id: s.branch, name: 'خزنة' }, branchId: s.branch, warehouseId: s.wh, shiftId: s.shift,
  settings: {}, timezone: TZ, pos: pos!.posSettings({}), inv: inv!.invSettings({}), modules: s.modules, can: () => true, authorized: null } as any);
const tq = (s: Shop, q: string, p: any[] = []) => db!.tq<any>(s.T, q, p);
const ws = (fn: (c: any) => Promise<any>, s: Shop = S) => db!.withTenant(s.T, fn);
const onHand = async (v: string) => Number((await tq(S, `SELECT coalesce(sum(on_hand),0) AS n FROM stock_levels WHERE tenant_id=$1 AND variant_id=$2`, [S.T, v]))[0].n);
const reserved = async (v: string) => Number((await tq(S, `SELECT coalesce(sum(reserved),0) AS n FROM stock_levels WHERE tenant_id=$1 AND variant_id=$2`, [S.T, v]))[0].n);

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
async function product(name: string, price: number, stock: number): Promise<string> {
  return ws(async (c) => {
    const unit = (await c.query(`SELECT id FROM units WHERE tenant_id=$1 AND code='piece'`, [S.T])).rows[0].id;
    const p = (await c.query(`INSERT INTO products(tenant_id, kind, name, base_unit_id, track_inventory, status) VALUES ($1,'product',$2,$3,true,'active') RETURNING id`, [S.T, name, unit])).rows[0].id;
    const v = (await c.query(`INSERT INTO product_variants(tenant_id, product_id, price, cost, is_default) VALUES ($1,$2,$3,$4,true) RETURNING id`, [S.T, p, price, price / 2])).rows[0].id;
    if (stock) await inv!.applyMove(c, { tenantId: S.T, actor: actor(S), settings: inv!.invSettings({}) }, { warehouseId: S.wh, variantId: v, productId: p, qty: stock, unitCost: price / 2, reason: 'receive' });
    return v;
  });
}
async function receive(v: string, qty: number) {
  await ws(async (c) => { const p = (await c.query(`SELECT product_id FROM product_variants WHERE tenant_id=$1 AND id=$2`, [S.T, v])).rows[0].product_id;
    await inv!.applyMove(c, { tenantId: S.T, actor: actor(S), settings: inv!.invSettings({}) }, { warehouseId: S.wh, variantId: v, productId: p, qty, unitCost: 50, reason: 'receive' }); });
}

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  S = await store('BOOKSHOP', 'books-a'); O = await store('BOOKSHOP', 'books-b');
});
after(async () => { if (db) await db.pool.end(); });

let NOTE: string, PEN: string, SKETCH: string, LIST: any;
test('a bookshop opens ready: the copier paper as stock, once', { skip }, async () => {
  assert.ok(S.modules.has('bookshop'));
  SET = await ws((c) => bk!.ensureSetup(c, S.T, {}));
  const again = await ws((c) => bk!.ensureSetup(c, S.T, { bookshop: SET }));
  assert.ok(SET.paper_variant_id); assert.equal(again.paper_variant_id, SET.paper_variant_id);
  assert.equal((await tq(S, `SELECT count(*)::int AS n FROM products WHERE tenant_id=$1 AND name='ورق تصوير A4 (فرخ)'`, [S.T]))[0].n, 1);
});

test('a list is priced and counted in complete bags from the shelf', { skip }, async () => {
  NOTE = await product('كشكول 80 ورقة مسطر', 25, 30); PEN = await product('قلم جاف أزرق', 5, 100); SKETCH = await product('كراسة رسم', 15, 4);
  const colors = await product('ألوان خشب 12 لون', 60, 1);
  LIST = await ws(async (c) => {
    const l = (await c.query(`INSERT INTO book_lists (tenant_id, school, grade, year) VALUES ($1,'مدرسة النصر','تالتة ابتدائي','2026/2027') RETURNING *`, [S.T])).rows[0];
    for (const [i, [label, v, qty, opt]] of ([['كشكول 80 ورقة', NOTE, 10, false], ['قلم جاف أزرق', PEN, 6, false], ['كراسة رسم', SKETCH, 2, false], ['جلاد أزرق', null, 1, false], ['ألوان خشب', colors, 1, true]] as const).entries())
      await c.query(`INSERT INTO book_list_items (tenant_id, list_id, label, variant_id, qty, optional, sort) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [S.T, l.id, label, v, qty, opt, i]);
    return l;
  });
  const v = await ws((c) => bk!.listView(c, S.T, LIST.id));
  assert.equal(v.total, 310, '10×25 + 6×5 + 2×15; the optional colours are not in it');
  assert.equal(v.bags, 2, 'the sketchbooks allow two');
  assert.equal(v.unmapped, 1);
  assert.equal(v.lines.find((l: any) => l.label === 'جلاد أزرق').state, 'unmapped');
});

test('sold at the counter with the list discount, on one invoice', { skip }, async () => {
  const sale = await ws((c) => bk!.sellList(c, bctx(S, { ...SET, list_discount_pct: 10 }), till(S), { list_id: LIST.id, lines: [{ variant_id: NOTE, qty: 10 }, { variant_id: PEN, qty: 6 }, { variant_id: SKETCH, qty: 2 }], payments: [{ method: 'cash', amount: 279 }] }));
  assert.equal(Number(sale.total), 279);
  assert.equal(await onHand(SKETCH), 2);
});

let Q1: any, Q2: any;
test('a list prepared holds its items; a second cannot hold what is not there; picked up it is sold, cancelled it is let go', { skip }, async () => {
  Q1 = await ws((c) => bk!.orderList(c, bctx(), { list_id: LIST.id, customer_label: 'منى', phone: '01011112222', source: 'online' }));
  Q2 = await ws((c) => bk!.orderList(c, bctx(), { list_id: LIST.id, customer_label: 'هاني', source: 'counter' }));
  assert.equal(Q1.lines.length, 3); assert.equal(Number(Q1.total), 310);
  await ws((c) => bk!.readyListOrder(c, bctx(), Q1.id, { warehouse_id: S.wh }));
  assert.equal(await reserved(SKETCH), 2);
  assert.equal((await ws((c) => bk!.listView(c, S.T, LIST.id))).bags, 0, 'held items are not on offer');
  await assert.rejects(() => ws((c) => bk!.readyListOrder(c, bctx(), Q2.id, { warehouse_id: S.wh })), /Not enough/);
  const out = await ws((c) => bk!.pickupListOrder(c, bctx(), till(S), Q1.id, [{ method: 'cash', amount: 310 }]));
  assert.equal(Number(out.sale.total), 310); assert.equal(out.order.status, 'done');
  assert.equal(await reserved(SKETCH), 0); assert.equal(await onHand(SKETCH), 0);
  // the second, prepared without the sketchbooks, then let go
  await ws((c) => bk!.readyListOrder(c, bctx(), Q2.id, { warehouse_id: S.wh, lines: [{ variant_id: NOTE, qty: 10 }, { variant_id: PEN, qty: 6 }] }));
  assert.equal(await reserved(NOTE), 10);
  await ws((c) => bk!.cancelListOrder(c, bctx(), Q2.id));
  assert.equal(await reserved(NOTE), 0);
});

let TITLE: any, BOOK: string, H: any[] = [];
test('an outside book: the copies go to the queue in order; a cancelled or expired hold passes to the next', { skip }, async () => {
  BOOK = await product('الأضواء رياضيات تالتة إعدادي ترم أول', 120, 0);
  TITLE = (await tq(S, `INSERT INTO book_titles (tenant_id, variant_id, grade, subject, term, publisher) VALUES ($1,$2,'تالتة إعدادي','رياضيات','1','الأضواء') RETURNING *`, [S.T, BOOK]))[0];
  for (const n of ['أحمد', 'سارة', 'كريم']) H.push(await ws((c) => bk!.holdBook(c, bctx(), { title_id: TITLE.id, customer_label: n, source: 'counter' })));
  await receive(BOOK, 2);
  const r = await ws((c) => bk!.allocate(c, bctx(), BOOK, S.wh));
  assert.deepEqual(r, { held: 2, waiting: 1 });
  const st = async () => (await tq(S, `SELECT customer_label, status FROM book_holds WHERE tenant_id=$1 ORDER BY created_at`, [S.T])).map((x) => x.status);
  assert.deepEqual(await st(), ['held', 'held', 'waiting']);
  assert.equal(await reserved(BOOK), 2);
  // Sara cancels: Karim gets her copy
  await ws((c) => bk!.cancelHold(c, bctx(), H[1].id));
  await ws((c) => bk!.allocate(c, bctx(), BOOK, S.wh));
  assert.deepEqual(await st(), ['held', 'cancelled', 'held']);
  // Ahmed picks his up
  const p = await ws((c) => bk!.pickupHold(c, bctx(), till(S), H[0].id, [{ method: 'cash', amount: 120 }]));
  assert.equal(Number(p.sale.total), 120);
  // Karim never comes: expired, the copy is free again
  await tq(S, `UPDATE book_holds SET held_until=now() - interval '1 hour' WHERE tenant_id=$1 AND id=$2`, [S.T, H[2].id]);
  await tq(S, `UPDATE tenants SET settings = jsonb_set(coalesce(settings,'{}'), '{bookshop}', $2::jsonb, true) WHERE id=$1`, [S.T, JSON.stringify(SET)]);
  await ticks!.bookshopTick(true);
  assert.deepEqual(await st(), ['done', 'cancelled', 'expired']);
  assert.equal(await reserved(BOOK), 0); assert.equal(await onHand(BOOK), 1);
});

test('a copy job: priced by the face, the sides and the binding; the paper leaves the stock', { skip }, async () => {
  const spec = { pages: 10, copies: 3, color: false, sides: 2 as const, size: 'A4' as const, binding: 'spiral' as const, lamination: false };
  const q = bk!.printQuote(SET.print, spec);
  assert.deepEqual([q.faces, q.sheets, q.per_copy, q.total], [30, 15, 35, 105]);
  await receive(SET.paper_variant_id, 500);
  const job = await ws((c) => bk!.printJob(c, bctx(), { spec, branch_id: S.branch, customer_label: 'طالب' }));
  const out = await ws((c) => bk!.chargePrint(c, bctx(), till(S), job.id, [{ method: 'cash', amount: 105 }]));
  assert.equal(Number(out.sale.total), 105); assert.equal(out.job.status, 'done');
  assert.equal(await onHand(SET.paper_variant_id), 485);
});

test('another bookshop sees none of it', { skip }, async () => {
  assert.equal((await tq(O, `SELECT count(*)::int AS n FROM book_lists`))[0].n, 0);
  assert.equal((await tq(O, `SELECT count(*)::int AS n FROM book_holds`))[0].n, 0);
  await assert.rejects(() => ws((c) => bk!.listView(c, O.T, LIST.id), O), /not found/i);
});
