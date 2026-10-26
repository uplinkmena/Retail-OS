/**
 * The laundry, against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * What matters: a ticket is priced from the shop's list (express on what the customer pays); each piece gets
 * its own tag; pieces move through the work and skip the steps their service does not need; the ticket is ready
 * when the last piece is, and the customer is told once; collecting writes one invoice paid from what was held;
 * a subscription pays for whole pieces and gives them back if the ticket is cancelled; money goes back from the
 * drawer; another shop sees none of it.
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
const ln = url ? require('../src/modules/laundry/core') as typeof import('../src/modules/laundry/core') : null;
const lt = url ? require('../src/modules/laundry/ticks') as typeof import('../src/modules/laundry/ticks') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const TZ = 'Africa/Cairo';
const platformActor = { type: 'platform' as const, id: null, label: 'test' };
type Shop = { T: string; user: string; branch: string; wh: string; reg: string; shift: string; modules: Set<string> };
let L: Shop, O: Shop;
let SHIRT: string, SUIT: string, RUG: string, CUST: string, PLAN: string;

const actor = (s: Shop) => ({ type: 'user' as const, id: s.user, label: 'owner' });
const lctx = (s: Shop = L) => ({ tenantId: s.T, actor: actor(s), userId: s.user, userLabel: 'منى', timezone: TZ, settings: { ...ln!.LAUNDRY_DEFAULTS } });
const till = (s: Shop) => ({ tenantId: s.T, actor: actor(s), userId: s.user, userLabel: 'owner', register: { id: s.reg, branch_id: s.branch, name: 'خزنة' }, branchId: s.branch, warehouseId: s.wh, shiftId: s.shift,
  settings: {}, timezone: TZ, pos: pos!.posSettings({}), inv: inv!.invSettings({}), modules: s.modules, can: () => true, authorized: null } as any);
const tq = (s: Shop, q: string, p: any[] = []) => db!.tq<any>(s.T, q, p);
const wl = (fn: (c: any) => Promise<any>, s: Shop = L) => db!.withTenant(s.T, fn);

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
  L = await store('LAUNDRY', 'laundry-a'); O = await store('LAUNDRY', 'laundry-b');
  await wl(async (c) => {
    await ln!.seedPrices(c, L.T);
    const id = async (n: string) => (await c.query(`SELECT id FROM laundry_items WHERE tenant_id=$1 AND name=$2`, [L.T, n])).rows[0].id;
    SHIRT = await id('قميص'); SUIT = await id('بدلة'); RUG = await id('سجادة');
    CUST = (await c.query(`INSERT INTO customers (tenant_id, code, name, phone) VALUES ($1,'C-1','أحمد سمير','+201011112222') RETURNING id`, [L.T])).rows[0].id;
    PLAN = (await c.query(`INSERT INTO laundry_plans (tenant_id, name, pieces, price, days) VALUES ($1,'اشتراك 10 قطع',10,250,30) RETURNING id`, [L.T])).rows[0].id;
  });
});
after(async () => { if (db) await db.pool.end(); });

const ticket = (o: any = {}) => ({ customer_id: CUST, customer_label: 'أحمد سمير', phone: '01011112222', pieces: [
  { item_id: SHIRT, service: 'wash_iron' as const, color: 'أبيض', defects: ['بقعة'] }, { item_id: SHIRT, service: 'iron' as const }, { item_id: SUIT, service: 'dry' as const }, { item_id: RUG, service: 'wash' as const, qty: 6 },
], use_sub: true, ...o });

test('the template opens a laundry with its own price list and nothing it does not need', { skip }, async () => {
  assert.ok(L.modules.has('laundry'));
  for (const m of ['restaurant', 'nursery', 'events_hall', 'rental', 'mall']) assert.ok(!L.modules.has(m), m);
  const n = await tq(L, `SELECT count(*)::int AS n FROM laundry_items WHERE tenant_id=$1`, [L.T]);
  assert.ok(n[0].n >= 15);
  await wl((c) => ln!.seedPrices(c, L.T));
  assert.equal((await tq(L, `SELECT count(*)::int AS n FROM laundry_items WHERE tenant_id=$1`, [L.T]))[0].n, n[0].n, 'seeding twice adds nothing');
});

test('the price: the list per service, metres for a rug, express on what is paid; a service not offered is refused', { skip }, async () => {
  const q = await wl((c) => ln!.quote(c, lctx(), ticket({ use_sub: false })));
  assert.equal(q.subtotal, 35 + 15 + 180 + 60 * 6);
  const ex = await wl((c) => ln!.quote(c, lctx(), ticket({ use_sub: false, express: true })));
  assert.equal(ex.express_fee, Math.ceil(q.subtotal * 0.5));
  assert.equal(ex.total, q.subtotal + ex.express_fee);
  await assert.rejects(() => wl((c) => ln!.quote(c, lctx(), { pieces: [{ item_id: SUIT, service: 'wash' }] })), /not offered/i);
});

let T1: any;
test('a ticket: one tag per piece, the promise made, money held in the drawer', { skip }, async () => {
  T1 = await wl((c) => ln!.createTicket(c, lctx(), L.branch, ticket({ use_sub: false }), { amount: 100, method: 'cash' }));
  assert.match(T1.code, /^L-\d{5}$/);
  const tags = await tq(L, `SELECT tag, defects, stage FROM laundry_pieces WHERE tenant_id=$1 AND order_id=$2 ORDER BY sort`, [L.T, T1.id]);
  assert.deepEqual(tags.map((t) => t.tag), [1, 2, 3, 4].map((i) => `L${T1.code.slice(2)}-${i}`));
  assert.deepEqual(tags[0].defects, ['بقعة']);
  assert.ok(new Date(T1.due_at).getTime() > Date.now() + 47 * 3600000, 'two days by default');
  assert.equal(Number(T1.paid), 100);
  const mv = await tq(L, `SELECT kind, amount FROM cash_movements WHERE tenant_id=$1 AND shift_id=$2`, [L.T, L.shift]);
  assert.deepEqual(mv.map((m) => [m.kind, Number(m.amount)]), [['in', 100]]);
});

test('the work: each piece moves on, skipping what its service does not need; the last one makes the ticket ready, told once', { skip }, async () => {
  assert.equal(ln!.nextStage('received', 'iron'), 'ironing');
  assert.equal(ln!.nextStage('washing', 'wash'), 'ready');
  assert.equal(ln!.nextStage('received', 'dry'), 'washing');
  const tags = (await tq(L, `SELECT tag FROM laundry_pieces WHERE tenant_id=$1 AND order_id=$2 ORDER BY sort`, [L.T, T1.id])).map((t) => t.tag);
  let r = await wl((c) => ln!.movePieces(c, lctx(), { tags }));
  assert.deepEqual(r.moved.map((m: any) => m.to), ['washing', 'ironing', 'washing', 'washing']);
  assert.equal(r.ready.length, 0);
  r = await wl((c) => ln!.movePieces(c, lctx(), { tags: tags.map((t) => t.toLowerCase()) }));
  assert.deepEqual(r.moved.map((m: any) => m.to), ['ironing', 'ready', 'ready', 'ready']);
  assert.equal(r.ready.length, 0, 'one piece still at the iron');
  r = await wl((c) => ln!.movePieces(c, lctx(), { tags: [tags[0]] }));
  assert.equal(r.ready.length, 1);
  const o = (await tq(L, `SELECT status, told_ready_at, ready_at FROM laundry_orders WHERE tenant_id=$1 AND id=$2`, [L.T, T1.id]))[0];
  assert.equal(o.status, 'ready'); assert.ok(o.told_ready_at && o.ready_at);
  r = await wl((c) => ln!.movePieces(c, lctx(), { tags: [tags[0]], stage: 'ready' }));
  assert.equal(r.ready.length, 0, 'told once');
});

test('collecting: one invoice for the ticket, paid first from what was held — once', { skip }, async () => {
  const o = (await tq(L, `SELECT * FROM laundry_orders WHERE tenant_id=$1 AND id=$2`, [L.T, T1.id]))[0];
  const left = Number(o.total) - Number(o.paid);
  await assert.rejects(() => wl((c) => ln!.deliver(c, lctx(), till(L), T1.id, [])), /paid/i);
  const r = await wl((c) => ln!.deliver(c, lctx(), till(L), T1.id, [{ method: 'cash', amount: left }]));
  assert.equal(Number(r.sale.total), Number(o.total));
  const pays = await tq(L, `SELECT method, amount FROM sale_payments WHERE tenant_id=$1 AND sale_id=$2 ORDER BY method`, [L.T, r.sale.id]);
  assert.deepEqual(pays.map((p) => [p.method, Number(p.amount)]), [['cash', left], ['deposit', 100]]);
  assert.equal(r.order.status, 'delivered');
  assert.equal((await tq(L, `SELECT count(*)::int AS n FROM laundry_pieces WHERE tenant_id=$1 AND order_id=$2 AND stage='delivered'`, [L.T, T1.id]))[0].n, 4);
  await assert.rejects(() => wl((c) => ln!.deliver(c, lctx(), till(L), T1.id, [{ method: 'cash', amount: 1 }])), /ready|Closed/i);
});

test('a subscription pays for whole pieces (the dearest first), and cancelling gives them back', { skip }, async () => {
  const sold = await wl((c) => ln!.sellSub(c, lctx(), till(L), { customer_id: CUST, plan_id: PLAN, payments: [{ method: 'cash', amount: 250 }] }));
  assert.equal(Number(sold.sale.total), 250);
  assert.equal(sold.sub.pieces_left, 10);
  const q = await wl((c) => ln!.quote(c, lctx(), ticket()));
  assert.equal(q.covered_pieces, 3, 'the rug is by the metre — not a piece the subscription counts');
  assert.equal(q.covered, 180 + 35 + 15);
  assert.equal(q.total, 360);
  const t = await wl((c) => ln!.createTicket(c, lctx(), L.branch, ticket(), { amount: 50, method: 'cash' }));
  assert.equal((await tq(L, `SELECT pieces_left FROM laundry_subs WHERE tenant_id=$1 AND id=$2`, [L.T, sold.sub.id]))[0].pieces_left, 7);
  const r = await wl((c) => ln!.cancelTicket(c, lctx(), t.id, { reason: 'العميل رجع في كلامه', method: 'cash' }));
  assert.equal(r.refund, 50);
  assert.equal((await tq(L, `SELECT pieces_left FROM laundry_subs WHERE tenant_id=$1 AND id=$2`, [L.T, sold.sub.id]))[0].pieces_left, 10);
  const out = await tq(L, `SELECT kind, amount FROM cash_movements WHERE tenant_id=$1 AND shift_id=$2 AND kind='out'`, [L.T, L.shift]);
  assert.deepEqual(out.map((m) => Number(m.amount)), [50]);
  assert.equal((await tq(L, `SELECT count(*)::int AS n FROM laundry_pieces WHERE tenant_id=$1 AND order_id=$2 AND stage='cancelled'`, [L.T, t.id]))[0].n, 4);
});

test('a ticket fully covered by the subscription is collected with no invoice at all', { skip }, async () => {
  const t = await wl((c) => ln!.createTicket(c, lctx(), L.branch, ticket({ pieces: [{ item_id: SHIRT, service: 'wash_iron' }, { item_id: SHIRT, service: 'iron' }] })));
  assert.equal(Number(t.total), 0);
  const ids = (await tq(L, `SELECT id FROM laundry_pieces WHERE tenant_id=$1 AND order_id=$2`, [L.T, t.id])).map((p) => p.id);
  await wl((c) => ln!.movePieces(c, lctx(), { ids, stage: 'ready' }));
  const r = await wl((c) => ln!.deliver(c, lctx(), null, t.id, []));
  assert.equal(r.sale, null);
  assert.equal(r.order.status, 'delivered');
});

test('a ready ticket nobody collects gets one reminder; a late one is flagged to the staff once', { skip }, async () => {
  const ready = await wl((c) => ln!.createTicket(c, lctx(), L.branch, ticket({ use_sub: false, pieces: [{ item_id: SHIRT, service: 'iron' }] })));
  const ids = (await tq(L, `SELECT id FROM laundry_pieces WHERE tenant_id=$1 AND order_id=$2`, [L.T, ready.id])).map((p) => p.id);
  await wl((c) => ln!.movePieces(c, lctx(), { ids, stage: 'ready' }));
  await wl((c) => c.query(`UPDATE laundry_orders SET ready_at=now() - interval '4 days' WHERE tenant_id=$1 AND id=$2`, [L.T, ready.id]));
  const late = await wl((c) => ln!.createTicket(c, lctx(), L.branch, ticket({ use_sub: false, pieces: [{ item_id: SHIRT, service: 'iron' }], due_at: new Date(Date.now() - 3600000).toISOString() })));
  await lt!.laundryTick(true); await lt!.laundryTick(true);
  assert.ok((await tq(L, `SELECT reminded_at FROM laundry_orders WHERE tenant_id=$1 AND id=$2`, [L.T, ready.id]))[0].reminded_at);
  assert.equal((await tq(L, `SELECT count(*)::int AS n FROM notifications WHERE tenant_id=$1 AND kind='laundry_late' AND link=$2`, [L.T, `/laundry/${late.id}`]))[0].n, 1);
});

test('another laundry sees none of it', { skip }, async () => {
  assert.equal((await tq(O, `SELECT count(*)::int AS n FROM laundry_orders`))[0].n, 0);
  assert.equal((await tq(O, `SELECT count(*)::int AS n FROM laundry_pieces`))[0].n, 0);
  await assert.rejects(() => wl((c) => ln!.movePieces(c, lctx(O), { ids: [T1.id] }), O), /not found/i);
});

test('the home screen answers (every list, every count)', { skip }, async () => {
  const Fastify = require('fastify');
  const app = Fastify();
  app.decorateRequest('tenant', null); app.decorateRequest('staff', null);
  app.addHook('preHandler', async (req: any) => {
    req.tenant = { id: L.T, timezone: TZ, settings: {}, modules: L.modules, country: 'EG', slug: 'laundry-a', template: 'LAUNDRY' };
    req.staff = { id: L.user, name: 'owner', permissions: new Set(['laundry.view']), allBranches: true, branchIds: [] };
  });
  await app.register(require('../src/modules/laundry/routes').laundryRoutes, { prefix: '/api/v1' });
  const r = await app.inject({ url: '/api/v1/laundry/home' });
  assert.equal(r.statusCode, 200, r.body);
  const d = r.json();
  for (const k of ['due_today', 'late', 'waiting', 'requests', 'deliveries']) assert.ok(Array.isArray(d[k]), k);
  await app.close();
});
