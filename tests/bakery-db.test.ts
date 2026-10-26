/**
 * The bakery's daily supply, against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * What matters: standing quantities per weekday become one sheet per account per morning, made once; the price
 * is the contract price or the list price less the account's discount; delivered, it is one invoice on the
 * account within its credit limit; unsold bread comes back once, never more than went, onto the account and
 * not the shelf; the production plan bakes for the supply and does not count supply invoices as counter sales.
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
const sp = url ? require('../src/modules/bakery/supply') as typeof import('../src/modules/bakery/supply') : null;
const sw = url ? require('../src/modules/sweets/service') as typeof import('../src/modules/sweets/service') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const TZ = 'Africa/Cairo';
const platformActor = { type: 'platform' as const, id: null, label: 'test' };
type Shop = { T: string; user: string; branch: string; wh: string; reg: string; shift: string; modules: Set<string> };
let B: Shop, O: Shop;
let FINO: string, BALADI: string, CAFE: string, ACC: string, GROCER: string, ACC2: string;

const actor = (s: Shop) => ({ type: 'user' as const, id: s.user, label: 'owner' });
const sctx = (s: Shop = B) => ({ tenantId: s.T, actor: actor(s), userId: s.user, userLabel: 'سعيد', timezone: TZ });
const till = (s: Shop) => ({ tenantId: s.T, actor: actor(s), userId: s.user, userLabel: 'owner', register: { id: s.reg, branch_id: s.branch, name: 'خزنة' }, branchId: s.branch, warehouseId: s.wh, shiftId: s.shift,
  settings: {}, timezone: TZ, pos: pos!.posSettings({}), inv: inv!.invSettings({}), modules: s.modules, can: () => true, authorized: null } as any);
const tq = (s: Shop, q: string, p: any[] = []) => db!.tq<any>(s.T, q, p);
const wb = (fn: (c: any) => Promise<any>, s: Shop = B) => db!.withTenant(s.T, fn);
const day = (plus = 0) => { const [y, m, d] = new Date().toLocaleDateString('en-CA', { timeZone: TZ }).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + plus)).toISOString().slice(0, 10); };
const every = (n: number) => Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [String(d), n]));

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

async function product(s: Shop, name: string, price: number): Promise<string> {
  return wb(async (c) => {
    const unit = (await c.query(`SELECT id FROM units WHERE tenant_id=$1 AND code='piece'`, [s.T])).rows[0].id;
    const p = (await c.query(`INSERT INTO products(tenant_id, kind, name, base_unit_id, track_inventory, status) VALUES ($1,'product',$2,$3,false,'active') RETURNING id`, [s.T, name, unit])).rows[0].id;
    return (await c.query(`INSERT INTO product_variants(tenant_id, product_id, price, cost, is_default) VALUES ($1,$2,$3,0,true) RETURNING id`, [s.T, p, price])).rows[0].id;
  }, s);
}

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  B = await store('BAKERY', 'bakery-a'); O = await store('BAKERY', 'bakery-b');
  FINO = await product(B, 'عيش فينو', 2); BALADI = await product(B, 'عيش بلدي', 1);
  await wb(async (c) => {
    CAFE = (await c.query(`INSERT INTO customers (tenant_id, code, name, phone, credit_limit) VALUES ($1,'C-1','كافيه النيل','+201011112222',1000) RETURNING id`, [B.T])).rows[0].id;
    ACC = (await c.query(`INSERT INTO supply_accounts (tenant_id, branch_id, customer_id, route, discount_pct) VALUES ($1,$2,$3,'خط المعادي',10) RETURNING id`, [B.T, B.branch, CAFE])).rows[0].id;
    await c.query(`INSERT INTO supply_lines (tenant_id, account_id, variant_id, qty, price, sort) VALUES ($1,$2,$3,$4,NULL,0),($1,$2,$5,$6,0.8,1)`, [B.T, ACC, FINO, JSON.stringify(every(100)), BALADI, JSON.stringify({ ...every(200), [String(sp!.dow(day(0)))]: 300 })]);
    GROCER = (await c.query(`INSERT INTO customers (tenant_id, code, name, phone, credit_limit) VALUES ($1,'C-2','بقالة الأمل','+201022223333',50) RETURNING id`, [B.T])).rows[0].id;
    ACC2 = (await c.query(`INSERT INTO supply_accounts (tenant_id, branch_id, customer_id, takes_returns) VALUES ($1,$2,$3,false) RETURNING id`, [B.T, B.branch, GROCER])).rows[0].id;
    await c.query(`INSERT INTO supply_lines (tenant_id, account_id, variant_id, qty) VALUES ($1,$2,$3,$4)`, [B.T, ACC2, FINO, JSON.stringify(every(40))]);
  });
});
after(async () => { if (db) await db.pool.end(); });

test('the bakery template comes with supply, production, credit and pre-orders', { skip }, async () => {
  for (const m of ['bakery_supply', 'production', 'credit_accounts', 'custom_orders', 'pos']) assert.ok(B.modules.has(m), m);
});

test('the production plan bakes for the supply too', { skip }, async () => {
  const plan = await wb((c) => sw!.productionPlan(c, B.T, B.branch, TZ));
  const fino = plan.find((p: any) => p.variant_id === FINO); const baladi = plan.find((p: any) => p.variant_id === BALADI);
  assert.equal(fino.supply, 140, 'from the standing orders before any sheet is made');
  assert.equal(baladi.supply, 300, "today's own quantity");
  assert.ok(fino.suggest >= 140);
});

let RUN: any;
test("the morning's sheets: one per account, today's quantities, contract price or list less discount — made once", { skip }, async () => {
  const runs = await wb((c) => sp!.dayRuns(c, sctx(), day(0), null));
  assert.equal(runs.length, 2);
  RUN = runs.find((r: any) => r.account_id === ACC);
  const byName = Object.fromEntries(RUN.lines.map((l: any) => [l.variant_id, l]));
  assert.deepEqual([byName[FINO].qty, byName[FINO].unit_price], [100, 1.8]);
  assert.deepEqual([byName[BALADI].qty, byName[BALADI].unit_price], [300, 0.8]);
  assert.equal(Number(RUN.total), 180 + 240);
  assert.equal((await wb((c) => sp!.dayRuns(c, sctx(), day(0), null))).length, 2, 'asking again makes nothing new');
});

test('a sheet can change before it goes out; delivered, it is one invoice on the account', { skip }, async () => {
  await wb((c) => sp!.editRun(c, sctx(), RUN.id, [{ variant_id: FINO, qty: 120 }, { variant_id: BALADI, qty: 300 }]));
  const r = await wb((c) => sp!.deliverRun(c, sctx(), till(B), RUN.id));
  assert.equal(Number(r.sale.total), 120 * 1.8 + 300 * 0.8);
  const pays = await tq(B, `SELECT method, amount FROM sale_payments WHERE tenant_id=$1 AND sale_id=$2`, [B.T, r.sale.id]);
  assert.deepEqual(pays.map((p) => [p.method, Number(p.amount)]), [['credit', 456]]);
  assert.equal(Number((await tq(B, `SELECT balance FROM customers WHERE tenant_id=$1 AND id=$2`, [B.T, CAFE]))[0].balance), 456);
  await assert.rejects(() => wb((c) => sp!.deliverRun(c, sctx(), till(B), RUN.id)), /Already out/i);
  await assert.rejects(() => wb((c) => sp!.editRun(c, sctx(), RUN.id, [{ variant_id: FINO, qty: 1 }])), /Already out/i);
});

test('the credit limit holds: a sheet worth more than the account may owe does not go out', { skip }, async () => {
  const other = (await tq(B, `SELECT id FROM supply_runs WHERE tenant_id=$1 AND account_id=$2 AND day=$3::date`, [B.T, ACC2, day(0)]))[0];
  await assert.rejects(() => wb((c) => sp!.deliverRun(c, sctx(), till(B), other.id)), /credit limit/i);
  assert.equal((await tq(B, `SELECT status FROM supply_runs WHERE tenant_id=$1 AND id=$2`, [B.T, other.id]))[0].status, 'planned');
  await wb((c) => sp!.skipRun(c, sctx(), other.id, 'مقفولين النهارده'));
});

test('unsold bread comes back once, never more than went, onto the account and not the shelf', { skip }, async () => {
  await assert.rejects(() => wb((c) => sp!.takeReturns(c, sctx(), till(B), RUN.id, [{ variant_id: FINO, qty: 121 }])), /delivered/i);
  const r = await wb((c) => sp!.takeReturns(c, sctx(), till(B), RUN.id, [{ variant_id: FINO, qty: 10 }, { variant_id: BALADI, qty: 20 }]));
  assert.equal(Number(r.sale.total), 10 * 1.8 + 20 * 0.8);
  assert.equal(Number((await tq(B, `SELECT balance FROM customers WHERE tenant_id=$1 AND id=$2`, [B.T, CAFE]))[0].balance), 456 - 34);
  const notes = await tq(B, `SELECT note FROM sale_lines WHERE tenant_id=$1 AND sale_id=$2`, [B.T, r.sale.id]);
  assert.ok(notes.every((n) => /مش راجع للرف/.test(n.note)), 'returned bread is waste');
  await assert.rejects(() => wb((c) => sp!.takeReturns(c, sctx(), till(B), RUN.id, [{ variant_id: FINO, qty: 1 }])), /Already taken/i);
});

test("supply invoices do not count as what the counter usually sells, and the month's statement adds up", { skip }, async () => {
  const plan = await wb((c) => sw!.productionPlan(c, B.T, B.branch, TZ));
  assert.equal(plan.find((p: any) => p.variant_id === FINO).usual, 0);
  const st = await wb((c) => sp!.statement(c, B.T, ACC, day(0).slice(0, 7)));
  assert.deepEqual([st.totals.delivered, st.totals.returned, st.totals.days], [456, 34, 1]);
  assert.equal(st.account.balance, 422);
});

test('another bakery sees none of it', { skip }, async () => {
  assert.equal((await tq(O, `SELECT count(*)::int AS n FROM supply_runs`))[0].n, 0);
  assert.equal((await tq(O, `SELECT count(*)::int AS n FROM supply_accounts`))[0].n, 0);
  assert.equal((await wb((c) => sp!.dayRuns(c, sctx(O), day(0), null), O)).length, 0);
});
