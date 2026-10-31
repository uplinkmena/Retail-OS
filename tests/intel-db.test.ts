/**
 * The shop noticing things, against a real PostgreSQL (TEST_DATABASE_URL = retail_os_test, wiped here).
 *
 * The claims worth proving here are the ones a shop would be angry about if they were wrong: the money
 * adds up and profit is only shown to somebody allowed to see it; an automation touches a person once and
 * not twice; a risk score never accuses anybody in a shop too small to compare; an order is routed to a
 * branch that can actually fill it; and a purchase order the machine wrote stops at a draft.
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
const an = url ? require('../src/modules/intel/analytics') as typeof import('../src/modules/intel/analytics') : null;
const risk = url ? require('../src/modules/intel/risk') as typeof import('../src/modules/intel/risk') : null;
const auto = url ? require('../src/modules/intel/automation') as typeof import('../src/modules/intel/automation') : null;
const routing = url ? require('../src/modules/intel/routing') as typeof import('../src/modules/intel/routing') : null;
const buying = url ? require('../src/modules/intel/purchasing') as typeof import('../src/modules/intel/purchasing') : null;
const alerts = url ? require('../src/modules/intel/alerts') as typeof import('../src/modules/intel/alerts') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const platformActor = { type: 'platform' as const, id: null, label: 'test' };
const MODULES = new Set(['catalog', 'inventory', 'warehouses', 'pos', 'cash_register', 'crm', 'credit_accounts', 'promotions', 'loyalty',
  'suppliers', 'purchasing', 'online_store', 'analytics', 'smart_alerts', 'automation', 'auto_purchase', 'cashier_risk', 'orchestration', 'endless_aisle']);
const TZ = 'Africa/Cairo';
let A: any, userA: string, userB: string, WH: string, WH2: string, BRANCH: string, BRANCH2: string, REG: string, piece: string;
let RICE: string, OIL: string;

const catCtx = () => ({ tenantId: A.tenant.id, userId: userA, modules: MODULES, canPrice: true, canCost: true, settings: {}, actor: { type: 'user' as const, id: userA, label: 'owner' } });
const invCtx = () => ({ tenantId: A.tenant.id, actor: { type: 'user' as const, id: null, label: 'tester' }, settings: inv!.invSettings({}) });
const posCtx = (over: any = {}) => ({
  tenantId: A.tenant.id, actor: { type: 'user' as const, id: over.userId ?? userA, label: 'cashier' },
  userId: over.userId ?? userA, userLabel: 'منى',
  register: { id: REG, branch_id: BRANCH, name: 'كاشير ١' }, branchId: BRANCH, warehouseId: WH, shiftId: null,
  settings: {}, timezone: TZ, pos: pos!.posSettings({}), inv: inv!.invSettings({}), modules: MODULES,
  can: () => true, authorized: null, ...over,
} as any);
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });
const span = (over: any = {}) => ({ from: today(), to: today(), timezone: TZ, branchId: null, ...over });

/** Takes part of a sale back the way the till does: by line, with the money returned. */
async function takeBack(saleId: string, qty: number, over: any = {}) {
  return db!.withTenant(A.tenant.id, async (c) => {
    const line = await db!.row<any>(c, `SELECT id, total, qty FROM sale_lines WHERE tenant_id=$1 AND sale_id=$2 ORDER BY sort LIMIT 1`, [A.tenant.id, saleId]);
    const each = inv!.num(line!.total) / inv!.num(line!.qty);
    return sales!.returnSale(c, posCtx(over), {
      original_sale_id: saleId, lines: [{ line_id: line!.id, qty }], reason: 'مرتجع',
      refunds: [{ method: 'cash', amount: Math.round(each * qty * 100) / 100 }],
    });
  });
}

async function product(name: string, price: number, cost: number): Promise<string> {
  return db!.withTenant(A.tenant.id, async (c) => {
    const id = await cat!.writeProduct(c, catCtx() as any, {
      kind: 'product', name, base_unit_id: piece, track_inventory: true, sold_by_weight: false, track_expiry: false,
      serial_kind: 'none', status: 'active', variants: [{ price, cost }],
    } as any);
    return (await db!.row<any>(c, `SELECT id FROM product_variants WHERE tenant_id=$1 AND product_id=$2 AND is_default`, [A.tenant.id, id]))!.id as string;
  });
}
async function stockUp(variantId: string, qty: number, cost: number, warehouse = '') {
  await db!.withTenant(A.tenant.id, async (c) => {
    const d = await docs!.createAdjustment(c, invCtx(), { warehouse_id: warehouse || WH, kind: 'receive', lines: [{ variant_id: variantId, qty, unit_cost: cost }], created_by: userA }, { modules: MODULES });
    await docs!.postAdjustment(c, invCtx(), d.id, { modules: MODULES, userId: userA });
  });
}
const sell = (input: any, over: any = {}) => db!.withTenant(A.tenant.id, (c) => sales!.completeSale(c, posCtx(over), input));

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  A = await plat!.createStore({ template: 'SUPERMARKET', name: 'ماركت الذكاء', slug: 'intel-a', owner: { name: 'A', username: 'owner' }, branch: { name: 'الفرع الرئيسي' } }, platformActor);
  const a = await db.withTenant(A.tenant.id, async (c) => ({
    user: (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id,
    wh: (await c.query(`SELECT id FROM warehouses WHERE tenant_id=$1`, [A.tenant.id])).rows[0].id,
    branch: (await c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [A.tenant.id])).rows[0].id,
    piece: (await c.query(`SELECT id FROM units WHERE code='piece' AND tenant_id=$1`, [A.tenant.id])).rows[0].id,
  }));
  userA = a.user; WH = a.wh; BRANCH = a.branch; piece = a.piece;
  userB = (await db.withTenant(A.tenant.id, (c) => c.query(
    `INSERT INTO users(tenant_id, username, name, password_hash, all_branches, status) VALUES ($1,'sara','سارة','x',true,'active') RETURNING id`, [A.tenant.id]))).rows[0].id;
  REG = (await db.withTenant(A.tenant.id, (c) => c.query(
    `INSERT INTO registers(tenant_id, branch_id, warehouse_id, code, name) VALUES ($1,$2,$3,'K1','كاشير ١') RETURNING id`, [A.tenant.id, BRANCH, WH]))).rows[0].id;
  BRANCH2 = (await db.withTenant(A.tenant.id, (c) => c.query(
    `INSERT INTO branches(tenant_id, code, name, status) VALUES ($1,'B2','فرع تاني','active') RETURNING id`, [A.tenant.id]))).rows[0].id;
  WH2 = (await db.withTenant(A.tenant.id, (c) => c.query(
    `INSERT INTO warehouses(tenant_id, branch_id, code, name, kind, status) VALUES ($1,$2,'W2','مخزن الفرع التاني','store','active') RETURNING id`, [A.tenant.id, BRANCH2]))).rows[0].id;
  for (const m of [...MODULES]) {
    await db.pq(`INSERT INTO tenant_modules(tenant_id, module, enabled) VALUES ($1,$2,true) ON CONFLICT (tenant_id, module) DO UPDATE SET enabled=true`, [A.tenant.id, m]);
  }
  await db.pq(`UPDATE tenants SET timezone=$2 WHERE id=$1`, [A.tenant.id, TZ]);
  RICE = await product('أرز ١ كجم', 40, 25);
  OIL = await product('زيت ٨٠٠ مل', 90, 70);
  await stockUp(RICE, 100, 25);
  await stockUp(OIL, 40, 70);
});
after(async () => { if (db) await db.pool.end(); });

/* ---------------------------------------------------------------- the numbers */

test('the headline numbers are the invoices added up, and profit only for whoever may see it', { skip }, async () => {
  await sell({ lines: [{ variant_id: RICE, qty: 2 }], payments: [{ method: 'cash', amount: 80 }] });
  await sell({ lines: [{ variant_id: OIL, qty: 1 }, { variant_id: RICE, qty: 1 }], payments: [{ method: 'cash', amount: 130 }] });

  const withCost = await db!.withTenant(A.tenant.id, (c) => an!.totals(c, A.tenant.id, span(), true));
  assert.equal(withCost.revenue, 210, 'two baskets, eighty and a hundred and thirty');
  assert.equal(withCost.invoices, 2);
  assert.equal(withCost.basket, 105, 'and the average is the one a person would work out by hand');
  assert.equal(withCost.profit, 210 - (3 * 25 + 70), 'profit is what was charged less what it cost to buy');

  const without = await db!.withTenant(A.tenant.id, (c) => an!.totals(c, A.tenant.id, span(), false));
  assert.equal(without.revenue, 210);
  assert.equal(without.profit, undefined, 'and somebody who may not see cost is not handed it anyway');
  assert.equal(without.margin, undefined);
});

test('a return comes off the day it was taken, not off the day of the sale', { skip }, async () => {
  const sale = await sell({ lines: [{ variant_id: RICE, qty: 5 }], payments: [{ method: 'cash', amount: 200 }] });
  await takeBack(sale.id, 2);
  const t = await db!.withTenant(A.tenant.id, (c) => an!.totals(c, A.tenant.id, span(), true));
  assert.equal(t.returns, 80, 'two kilos back at forty');
  assert.equal(t.returns_count, 1);
  assert.equal(t.revenue, 410, 'and the sale itself still stands at what it was');
});

test('the series has a row for every day, including the ones nothing happened on', { skip }, async () => {
  // four CALENDAR days back in the store's zone — not 4 × 86400000 ms, which lands a day off across Egypt's DST change
  const today = new Date().toLocaleDateString('en-CA', { timeZone: TZ }); const [y, m, d] = today.split('-').map(Number);
  const from = new Date(Date.UTC(y, m - 1, d - 4)).toISOString().slice(0, 10);
  const s = await db!.withTenant(A.tenant.id, (c) => an!.series(c, A.tenant.id, span({ from }), false));
  assert.equal(s.length, 5, 'five days asked for, five rows back — a chart with holes in it lies');
  assert.equal(inv!.num(s[0].revenue), 0);
  assert.ok(inv!.num(s[4].revenue) > 0, 'and today carries what today took');
});

test('what sells is ranked by money, and what does not is found by what it ties up', { skip }, async () => {
  const top = await db!.withTenant(A.tenant.id, (c) => an!.topItems(c, A.tenant.id, span(), true, 10));
  assert.ok(top.length >= 2);
  assert.equal(top[0].name, 'أرز ١ كجم', 'the rice outsold the oil in money');
  assert.equal(inv!.num(top.find((x: any) => x.variant_id === RICE)!.qty), 6, 'and the return is already off the count');

  const idle = await product('صنف واقف', 500, 300);
  await stockUp(idle, 10, 300);
  const dead = await db!.withTenant(A.tenant.id, (c) => an!.deadStock(c, A.tenant.id, { days: 1, limit: 20 }));
  assert.ok(dead.some((x: any) => x.variant_id === idle), 'something never sold is money standing still');
});

test('how long the shelf lasts is read from how fast the thing actually sells', { skip }, async () => {
  const speed = await db!.withTenant(A.tenant.id, (c) => an!.velocity(c, A.tenant.id, [RICE], 30));
  assert.ok((speed.get(RICE) || 0) > 0, 'six kilos in one open day is six a day');
  const soon = await db!.withTenant(A.tenant.id, (c) => an!.cover(c, A.tenant.id, { days: 30, within: 1000, limit: 50 }));
  const rice = soon.find((x: any) => x.variant_id === RICE);
  assert.ok(rice, 'the rice is in the list');
  assert.ok(rice.days_left > 0 && rice.days_left < 100, `and the cover is a believable number (${rice?.days_left})`);
});

/* ---------------------------------------------------------------- who is unlike the rest */

test('nobody is flagged in a shop too small to have a normal', { skip }, async () => {
  const board = await db!.withTenant(A.tenant.id, (c) => risk!.riskBoard(c, A.tenant.id, { from: today(), to: today(), timezone: TZ }));
  assert.equal(board.comparable, false, 'one cashier is not a crowd to stand out from');
  assert.ok(board.items.every((x) => x.flags.length === 0), 'so nothing is said about anybody');
});

test('a score names the measure, the shop’s own median, and the invoices behind it', { skip }, async () => {
  // three people serving, one of them returning far more than the rest
  const users: string[] = [userA, userB];
  users.push((await db!.withTenant(A.tenant.id, (c) => c.query(
    `INSERT INTO users(tenant_id, username, name, password_hash, all_branches, status) VALUES ($1,'omar','عمر','x',true,'active') RETURNING id`, [A.tenant.id]))).rows[0].id);
  await stockUp(RICE, 400, 25);
  for (const u of users) for (let i = 0; i < 22; i++) await sell({ lines: [{ variant_id: RICE, qty: 1 }], payments: [{ method: 'cash', amount: 40 }] }, { userId: u });
  // the third one takes a quarter of them back
  const theirs = await db!.tq<any>(A.tenant.id, `SELECT id FROM sales WHERE tenant_id=$1 AND sold_by=$2 AND kind='sale' ORDER BY completed_at DESC LIMIT 6`, [A.tenant.id, users[2]]);
  for (const s of theirs) await takeBack(s.id, 1, { userId: users[2] });
  const board = await db!.withTenant(A.tenant.id, (c) => risk!.riskBoard(c, A.tenant.id, { from: today(), to: today(), timezone: TZ }));
  assert.equal(board.comparable, true, 'three busy cashiers is enough to have a normal');
  const worst = board.items[0];
  assert.equal(worst.user_id, users[2], 'the one unlike the rest is at the top');
  assert.ok(worst.score > 0);
  const flag = worst.flags.find((f) => f.key === 'return_rate');
  assert.ok(flag, 'and the reason is named');
  assert.ok(flag!.value > flag!.median, 'against the shop’s own median, not a number we invented');
  const evidence = await db!.withTenant(A.tenant.id, (c) => risk!.riskEvidence(c, A.tenant.id, { from: today(), to: today(), timezone: TZ, userId: users[2], flag: 'return_rate' }));
  assert.ok(evidence.length >= 6, 'with the invoices to open instead of an accusation');
});

/* ---------------------------------------------------------------- if this, then that */

const ruleCtx = () => ({
  tenantId: A.tenant.id, actor: { type: 'user' as const, id: userA, label: 'owner' }, userId: userA, userLabel: 'المالك',
  timezone: TZ, modules: MODULES,
} as any);

async function rule(over: any = {}): Promise<any> {
  return db!.withTenant(A.tenant.id, async (c) => (await c.query(`
    INSERT INTO automation_rules(tenant_id, code, name, trigger, params, action, action_params, cooldown_days, max_per_run, status)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'active') RETURNING *`,
    [A.tenant.id, over.code || `R${Math.random().toString(36).slice(2, 8)}`, over.name || 'قاعدة', over.trigger || 'customer_quiet',
     JSON.stringify(over.params || {}), over.action || 'notify', JSON.stringify(over.action_params || {}),
     over.cooldown_days ?? 0, over.max_per_run ?? 25])).rows[0]);
}

test('a rule touches somebody once, and the second pass says why it did not', { skip }, async () => {
  const cust = (await db!.withTenant(A.tenant.id, (c) => c.query(
    `INSERT INTO customers(tenant_id, code, name, phone, last_order_at, total_spent) VALUES ($1,'CUS-000900','عميل غايب','01099990000', now() - interval '90 days', 5000) RETURNING id`,
    [A.tenant.id]))).rows[0].id;
  const r = await rule({ trigger: 'customer_quiet', params: { days: 60 }, action: 'tag', action_params: { tag: 'غايب' } });

  const dry = await db!.withTenant(A.tenant.id, (c) => auto!.runRule(c, ruleCtx(), r, { dryRun: true }));
  assert.equal(dry.found, 1, 'the preview finds them');
  assert.equal((await db!.tq<any>(A.tenant.id, `SELECT id FROM automation_runs WHERE tenant_id=$1 AND rule_id=$2`, [A.tenant.id, r.id])).length, 0,
    'and touches nobody — that is what a preview is');

  const first = await db!.withTenant(A.tenant.id, (c) => auto!.runRule(c, ruleCtx(), r));
  assert.equal(first.fired, 1);
  const tagged = await db!.tone<any>(A.tenant.id, `SELECT tags FROM customers WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, cust]);
  assert.ok(tagged!.tags.includes('غايب'), 'the action really happened');

  const again = await db!.withTenant(A.tenant.id, (c) => auto!.runRule(c, ruleCtx(), r));
  assert.equal(again.fired, 0, 'and a second pass does not do it twice');
  assert.equal(again.skipped, 1);
  assert.match(again.results[0].detail, /قبل كده/);
  const log = await db!.tq<any>(A.tenant.id, `SELECT outcome, subject_label FROM automation_runs WHERE tenant_id=$1 AND rule_id=$2 ORDER BY at`, [A.tenant.id, r.id]);
  assert.deepEqual(log.map((x) => x.outcome), ['done'],
    'the log records what a rule did, once — a row for every time it declined to repeat itself would bury the ones that matter');
  assert.equal(log[0].subject_label, 'عميل غايب', 'and it names who it was done to');
  await assert.rejects(() => db!.pq(`UPDATE automation_runs SET outcome='done' WHERE tenant_id=$1`, [A.tenant.id]), /append-only|immutable|not allowed|cannot/i);
});

test('a rule cannot text a whole town: the ceiling is its own', { skip }, async () => {
  for (let i = 0; i < 6; i++) {
    await db!.withTenant(A.tenant.id, (c) => c.query(
      `INSERT INTO customers(tenant_id, code, name, phone, last_order_at, total_spent) VALUES ($1,$2,$3,$4, now() - interval '200 days', 900)`,
      [A.tenant.id, `CUS-0009${10 + i}`, `غايب ${i}`, `0109999${1000 + i}`]));
  }
  const r = await rule({ trigger: 'customer_quiet', params: { days: 60 }, action: 'notify', max_per_run: 2 });
  const out = await db!.withTenant(A.tenant.id, (c) => auto!.runRule(c, ruleCtx(), r));
  assert.equal(out.found, 2, 'two is what it was allowed to look at');
});

test('a rule whose feature is switched off does nothing and says so', { skip }, async () => {
  const r = await rule({ trigger: 'membership_ending', action: 'notify' });
  const ctx = { ...ruleCtx(), modules: new Set(['analytics']) };
  const out = await db!.withTenant(A.tenant.id, (c) => auto!.runRule(c, ctx, r));
  assert.equal(out.fired, 0);
  assert.match(out.results[0].detail, /مقفولة/);
});

test('an action that needs a customer is refused on a trigger that does not produce one', { skip }, () => {
  // assert.throws matches the English message; the Arabic one travels beside it as messageAr
  assert.throws(() => auto!.assertRule({ trigger: 'stock_cover', action: 'coupon', action_params: { value: 10 } }), /needs a customer/);
  assert.throws(() => auto!.assertRule({ trigger: 'customer_quiet', action: 'whatsapp', action_params: {} }), /needs words/);
  assert.doesNotThrow(() => auto!.assertRule({ trigger: 'stock_cover', action: 'notify', action_params: {} }));
});

/* ---------------------------------------------------------------- where it comes from */

test('an order goes to a branch that can actually fill it', { skip }, async () => {
  const only2 = await product('صنف في الفرع التاني بس', 60, 40);
  await stockUp(only2, 20, 40, WH2);
  const lines = [{ variant_id: only2, qty: 3 }];

  const r = await db!.withTenant(A.tenant.id, (c) => routing!.route(c, A.tenant.id, lines));
  assert.equal(r!.branch_id, BRANCH2, 'the branch that has it wins over the one that does not');
  assert.equal(r!.complete, true);
  assert.match(r!.reason, /كامل/);

  // and asking for the branch that cannot fill it does not silently get you a broken promise
  const asked = await db!.withTenant(A.tenant.id, (c) => routing!.route(c, A.tenant.id, lines, BRANCH));
  assert.equal(asked!.branch_id, BRANCH2, 'a preference is honoured only when it can be kept');

  const both = await db!.withTenant(A.tenant.id, (c) => routing!.route(c, A.tenant.id, [{ variant_id: RICE, qty: 1 }], BRANCH));
  assert.equal(both!.branch_id, BRANCH, 'and when it can be kept, it is');
});

test('nothing can fill it: the answer is the closest thing to the truth, with what is missing named', { skip }, async () => {
  const scarce = await product('صنف نادر', 900, 600);
  await stockUp(scarce, 1, 600);
  const r = await db!.withTenant(A.tenant.id, (c) => routing!.route(c, A.tenant.id, [{ variant_id: scarce, qty: 5 }]));
  assert.equal(r!.complete, false);
  assert.match(r!.reason, /مفيش فرع/);
  const best = (await db!.withTenant(A.tenant.id, (c) => routing!.candidates(c, A.tenant.id, [{ variant_id: scarce, qty: 5 }])))
    .find((x) => x.branch_id === r!.branch_id)!;
  assert.equal(best.missing[0].short, 4, 'and the shortfall is a number, not a shrug');
});

test('the endless aisle holds one somewhere else, and only what is really there', { skip }, async () => {
  const far = await product('موبايل في فرع تاني', 8000, 6000);
  await stockUp(far, 2, 6000, WH2);
  const where = await db!.withTenant(A.tenant.id, (c) => routing!.findAcross(c, A.tenant.id, far, WH));
  assert.equal(where.length, 1);
  assert.equal(where[0].warehouse_id, WH2);

  await db!.withTenant(A.tenant.id, (c) => routing!.holdAcross(c, A.tenant.id, { variant_id: far, warehouse_id: WH2, qty: 1, customer_label: 'أبو حميد' }));
  const lvl = await db!.tone<any>(A.tenant.id, `SELECT on_hand, reserved FROM stock_levels WHERE tenant_id=$1 AND warehouse_id=$2 AND variant_id=$3`, [A.tenant.id, WH2, far]);
  assert.equal(inv!.num(lvl!.on_hand), 2, 'nothing moved');
  assert.equal(inv!.num(lvl!.reserved), 1, 'but one of them is spoken for');

  await assert.rejects(
    () => db!.withTenant(A.tenant.id, (c) => routing!.holdAcross(c, A.tenant.id, { variant_id: far, warehouse_id: WH2, qty: 5, customer_label: 'حد تاني' })),
    /Not enough there/, 'and a promise bigger than the shelf is refused');
});

/* ---------------------------------------------------------------- the order that writes itself */

test('the machine writes a draft, never an order, and never a second one on top of an open draft', { skip }, async () => {
  const sup = (await db!.withTenant(A.tenant.id, (c) => c.query(
    `INSERT INTO suppliers(tenant_id, code, name, phone, lead_time_days, status) VALUES ($1,'SUP-000900','مورد الأرز','01000000000',2,'active') RETURNING id`,
    [A.tenant.id]))).rows[0].id;
  await db!.withTenant(A.tenant.id, (c) => c.query(
    `INSERT INTO supplier_products(tenant_id, supplier_id, variant_id, product_id, cost, pack_size, is_preferred)
     SELECT $1,$2,$3, v.product_id, 20, 12, true FROM product_variants v WHERE v.tenant_id=$1 AND v.id=$3`,
    [A.tenant.id, sup, RICE]));
  // sell the shelf down to a few days of cover
  await db!.pq(`UPDATE stock_levels SET on_hand = 20 WHERE tenant_id=$1 AND variant_id=$2 AND warehouse_id=$3`, [A.tenant.id, RICE, WH]);

  const s = buying!.autoPurchaseSettings({ auto_purchase: { enabled: true, horizon_days: 7 } });
  const groups = await db!.withTenant(A.tenant.id, (c) => buying!.plan(c, A.tenant.id, s));
  const mine = groups.find((g: any) => g.supplier_id === sup);
  assert.ok(mine, 'the supplier who actually sells it is the one asked');
  assert.equal(mine.lines[0].qty % 12, 0, 'and the quantity is a whole number of the boxes they sell');

  const first = await db!.withTenant(A.tenant.id, (c) => buying!.draftFromPlan(c, A.tenant.id, s, userA));
  assert.ok(first.created.length >= 1);
  const po = await db!.tone<any>(A.tenant.id, `SELECT status, note FROM purchase_orders WHERE tenant_id=$1 AND supplier_id=$2`, [A.tenant.id, sup]);
  assert.equal(po!.status, 'draft', 'it stops at a draft: sending commits the shop’s money, and that is a person’s job');
  assert.match(po!.note, /لوحده/);

  const second = await db!.withTenant(A.tenant.id, (c) => buying!.draftFromPlan(c, A.tenant.id, s, userA));
  assert.equal(second.created.length, 0);
  assert.match(second.skipped.find((x: any) => x.supplier === 'مورد الأرز')!.why, /مسودة مفتوحة/);
});

/* ---------------------------------------------------------------- the alerts */

test('an alert about what will run out is written once a day, not once a tick', { skip }, async () => {
  const s = alerts!.alertSettings({ alerts: { cover_days: 30 } });
  const first = await db!.withTenant(A.tenant.id, (c) => alerts!.runningOut(c, A.tenant.id, TZ, s));
  assert.equal(first, 1, 'the first look says something');
  const second = await db!.withTenant(A.tenant.id, (c) => alerts!.runningOut(c, A.tenant.id, TZ, s));
  assert.equal(second, 0, 'the second one today says nothing');
  const n = await db!.tone<any>(A.tenant.id, `SELECT title, body FROM notifications WHERE tenant_id=$1 AND kind='stock_cover'`, [A.tenant.id]);
  assert.match(n!.title, /هيخلص/);
  assert.match(n!.body, /يوم/, 'and it says how long there is, which is the whole point');
});
