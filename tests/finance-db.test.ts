/**
 * The three promises M9 kept from earlier milestones, against a real PostgreSQL (TEST_DATABASE_URL =
 * trendora_cloud_test, wiped here): paying over months, sending goods back to a supplier, and the basket that
 * repeats every week.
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
const msg = url ? require('../src/modules/messaging/service') as typeof import('../src/modules/messaging/service') : null;
const provider = url ? require('../src/modules/messaging/provider') as typeof import('../src/modules/messaging/provider') : null;
const supply = url ? require('../src/modules/supply/service') as typeof import('../src/modules/supply/service') : null;
const returns = url ? require('../src/modules/supply/returns') as typeof import('../src/modules/supply/returns') : null;
const fin = url ? require('../src/modules/finance/installments') as typeof import('../src/modules/finance/installments') : null;
const recur = url ? require('../src/modules/orders/recurring') as typeof import('../src/modules/orders/recurring') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const platformActor = { type: 'platform' as const, id: null, label: 'test' };
const MODULES = new Set(['catalog', 'inventory', 'pos', 'cash_register', 'crm', 'credit_accounts', 'installments', 'whatsapp', 'online_store', 'recurring_orders', 'suppliers', 'purchasing']);
const TZ = 'Africa/Cairo';
let A: any, userA: string, WH: string, BRANCH: string, piece: string, SUGAR: string, TEA: string;

const catCtx = (tenantId: string, userId: string) => ({ tenantId, userId, modules: MODULES, canPrice: true, canCost: true, settings: {}, actor: { type: 'user' as const, id: userId, label: 'owner' } });
const invCtx = (tenantId: string) => ({ tenantId, actor: { type: 'user' as const, id: null, label: 'tester' }, settings: inv!.invSettings({}) });
const ctx = () => ({
  tenantId: A.tenant.id, actor: { type: 'user' as const, id: userA, label: 'owner' }, userId: userA, userLabel: 'إبراهيم',
  modules: MODULES, inv: inv!.invSettings({}),
} as any);

async function product(name: string, price: number): Promise<string> {
  return db!.withTenant(A.tenant.id, async (c) => {
    const id = await cat!.writeProduct(c, catCtx(A.tenant.id, userA) as any, {
      kind: 'product', name, base_unit_id: piece, track_inventory: true, sold_by_weight: false, track_expiry: false,
      serial_kind: 'none', status: 'active', variants: [{ price, cost: price * 0.7 }],
    } as any);
    return (await db!.row<any>(c, `SELECT id FROM product_variants WHERE tenant_id=$1 AND product_id=$2 AND is_default`, [A.tenant.id, id]))!.id as string;
  });
}
async function stockUp(variantId: string, qty: number, cost = 10) {
  await db!.withTenant(A.tenant.id, async (c) => {
    const d = await docs!.createAdjustment(c, invCtx(A.tenant.id), { warehouse_id: WH, kind: 'receive', lines: [{ variant_id: variantId, qty, unit_cost: cost }], created_by: userA }, { modules: MODULES });
    await docs!.postAdjustment(c, invCtx(A.tenant.id), d.id, { modules: MODULES, userId: userA });
  });
}
async function customer(name: string, phone: string, limit = 50000): Promise<string> {
  return db!.withTenant(A.tenant.id, async (c) => {
    const n = (await c.query(`SELECT count(*)::int AS n FROM customers WHERE tenant_id=$1`, [A.tenant.id])).rows[0].n;
    const r = await c.query(`INSERT INTO customers(tenant_id, code, name, phone, credit_limit) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [A.tenant.id, `CUS-${String(n + 1).padStart(6, '0')}`, name, phone, limit]);
    return r.rows[0].id as string;
  });
}
const owe = async (id: string) => inv!.num((await db!.tone<any>(A.tenant.id, `SELECT balance FROM customers WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, id]))!.balance);

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'trendora_cloud_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  A = await plat!.createStore({ template: 'GROCERY', name: 'محل التقسيط', slug: 'fin-a', owner: { name: 'A', username: 'owner' }, branch: { name: 'الفرع الرئيسي' } }, platformActor);
  const a = await db.withTenant(A.tenant.id, async (c) => ({
    user: (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id,
    wh: (await c.query(`SELECT id FROM warehouses WHERE tenant_id=$1`, [A.tenant.id])).rows[0].id,
    branch: (await c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [A.tenant.id])).rows[0].id,
    piece: (await c.query(`SELECT id FROM units WHERE code='piece' AND tenant_id=$1`, [A.tenant.id])).rows[0].id,
  }));
  userA = a.user; WH = a.wh; BRANCH = a.branch; piece = a.piece;
  for (const m of [...MODULES]) {
    await db.pq(`INSERT INTO tenant_modules(tenant_id, module, enabled) VALUES ($1,$2,true) ON CONFLICT (tenant_id, module) DO UPDATE SET enabled=true`, [A.tenant.id, m]);
  }
  await db.pq(`UPDATE tenants SET timezone=$2 WHERE id=$1`, [A.tenant.id, TZ]);
  SUGAR = await product('سكر ١ كجم', 40);
  TEA = await product('شاي', 60);
  await stockUp(SUGAR, 100, 28);
  await stockUp(TEA, 50, 40);
  await db.withTenant(A.tenant.id, async (c) => {
    await c.query(`INSERT INTO wa_connections(tenant_id, base_url, api_key_enc, api_key_hint, webhook_secret, status, sandbox)
      VALUES ($1,'http://wa.invalid','v1.x.y.z','sk_test_…aaaa','whsec','connected',true) ON CONFLICT (tenant_id) DO NOTHING`, [A.tenant.id]);
    await msg!.ensureTemplates(c, A.tenant.id);
  });
  provider!.useProviderFactory(() => ({
    name: 'fake',
    async send() { return { providerMessageId: 'wa-1', status: 'sent' as const }; },
    async verify() { return { ok: true, sandbox: true }; },
    async state() { return { state: 'sent' as const }; },
    async sendOtp() { return { requestId: 'r', expiresIn: 300 }; },
    async verifyOtp() { return { verified: true }; },
  }));
});
after(async () => { if (db) { provider!.useProviderFactory(null); await db.pool.end(); } });

/* ---------------------------------------------------------------- paying over months */

test('an instalment schedule adds up to exactly what was agreed', { skip }, async () => {
  const cust = await customer('أبو يوسف', '01066600001');
  const plan = await db!.withTenant(A.tenant.id, (c) => fin!.createPlan(c, ctx(), {
    customer_id: cust, total: 10000, down_payment: 2000, months: 7, fee_pct: 3, first_due_on: '2026-11-01',
    guarantor: { name: 'عم رجب', phone: '01066600002' },
  }));
  assert.match(plan.code, /^INS-\d{6}$/);
  assert.equal(inv!.num(plan.total), 10300, 'the fee is part of what is being paid off');
  const dues = await db!.tq<any>(A.tenant.id, `SELECT no, amount, to_char(due_on,'YYYY-MM-DD') AS due FROM installment_dues WHERE tenant_id=$1 AND plan_id=$2 ORDER BY no`, [A.tenant.id, plan.id]);
  assert.equal(dues.length, 7);
  assert.equal(dues[0].due, '2026-11-01');
  assert.equal(dues[6].due, '2027-05-01', 'one a month, not one every thirty days');
  const sum = dues.reduce((n, d) => n + inv!.num(d.amount), 0);
  assert.equal(Math.round(sum * 100) / 100, 10300, 'the months add up to the plan exactly');
  assert.equal(inv!.num(dues[0].amount), 1471.43);
  assert.equal(inv!.num(dues[6].amount), 1471.42, 'and the last month carries the rounding, to the piastre');
});

test('a plan written for somebody who owes nothing opens that debt once, and can then be collected', { skip }, async () => {
  const cust = await customer('حسن الجديد', '01066600005');
  assert.equal(await owe(cust), 0);
  const plan = await db!.withTenant(A.tenant.id, (c) => fin!.createPlan(c, ctx(), { customer_id: cust, total: 3000, months: 3, first_due_on: '2026-10-05' }));
  assert.equal(await owe(cust), 3000, 'the money has to be owed somewhere before a month can be collected');
  const opened = await db!.tq<any>(A.tenant.id, `SELECT kind, amount, note FROM customer_ledger WHERE tenant_id=$1 AND customer_id=$2`, [A.tenant.id, cust]);
  assert.equal(opened.length, 1, 'as one line, not a second parallel debt');
  assert.equal(opened[0].kind, 'opening');
  assert.match(opened[0].note, /INS-/, 'and the line says which plan opened it');
  const paid = await db!.withTenant(A.tenant.id, (c) => fin!.payDue(c, ctx(), { plan_id: plan.id, amount: 1000, method: 'cash' }));
  assert.equal(paid.balance, 2000);
  assert.equal(paid.paid[0].no, 1);

  // and a plan written against a debt the till already rang up adds nothing on top of it
  const her = await customer('سعاد', '01066600006');
  await db!.withTenant(A.tenant.id, async (c) => {
    await c.query(`UPDATE customers SET balance=5000 WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, her]);
    await c.query(`INSERT INTO customer_ledger(tenant_id, customer_id, kind, amount, balance_after, note) VALUES ($1,$2,'sale',5000,5000,'تلاجة')`, [A.tenant.id, her]);
  });
  await db!.withTenant(A.tenant.id, (c) => fin!.createPlan(c, ctx(), { customer_id: her, total: 5000, months: 5, first_due_on: '2026-10-05' }));
  assert.equal(await owe(her), 5000, 'the debt is counted once, never twice');
});

test('a payment comes off the balance and ticks off the months it was for', { skip }, async () => {
  const cust = await customer('أم كريم', '01066600010');
  // the debt itself is the credit book, the way it has been since the till was built
  await db!.withTenant(A.tenant.id, async (c) => {
    await c.query(`UPDATE customers SET balance=1200 WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, cust]);
    await c.query(`INSERT INTO customer_ledger(tenant_id, customer_id, kind, amount, balance_after, note) VALUES ($1,$2,'opening',1200,1200,'جهاز بالتقسيط')`, [A.tenant.id, cust]);
  });
  const plan = await db!.withTenant(A.tenant.id, (c) => fin!.createPlan(c, ctx(), { customer_id: cust, total: 1200, months: 3, first_due_on: '2026-10-01' }));

  const first = await db!.withTenant(A.tenant.id, (c) => fin!.payDue(c, ctx(), { plan_id: plan.id, amount: 400, method: 'cash' }));
  assert.equal(first.balance, 800, 'the credit book is the one place the debt lives');
  assert.equal(first.paid[0].no, 1);
  assert.equal(first.paid[0].status, 'paid');

  // a part payment marks the month partial and stops there
  const part = await db!.withTenant(A.tenant.id, (c) => fin!.payDue(c, ctx(), { plan_id: plan.id, amount: 150, method: 'cash' }));
  assert.equal(part.paid[0].no, 2);
  assert.equal(part.paid[0].status, 'partial');
  assert.equal(inv!.num(part.paid[0].paid_amount), 150);

  const rest = await db!.withTenant(A.tenant.id, (c) => fin!.payDue(c, ctx(), { plan_id: plan.id, amount: 650, method: 'transfer' }));
  assert.equal(rest.settled, true, 'the last month settles the plan');
  assert.equal(await owe(cust), 0);
  const p = await db!.tone<any>(A.tenant.id, `SELECT status FROM installment_plans WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, plan.id]);
  assert.equal(p!.status, 'settled');
  const ledger = await db!.tq<any>(A.tenant.id, `SELECT kind, amount, balance_after FROM customer_ledger WHERE tenant_id=$1 AND customer_id=$2 ORDER BY id`, [A.tenant.id, cust]);
  assert.deepEqual(ledger.map((l) => inv!.num(l.balance_after)), [1200, 800, 650, 0], 'every line explains the balance it left');
});

test('nobody can pay off more than is owed', { skip }, async () => {
  const cust = await customer('أبو العلا', '01066600020');
  const plan = await db!.withTenant(A.tenant.id, (c) => fin!.createPlan(c, ctx(), { customer_id: cust, total: 600, months: 2, first_due_on: '2026-10-01' }));
  await assert.rejects(
    () => db!.withTenant(A.tenant.id, (c) => fin!.payDue(c, ctx(), { plan_id: plan.id, amount: 900, method: 'cash' })),
    /More than what is owed/, 'the schedule is not a second debt: the credit book decides what may be collected');
  await db!.withTenant(A.tenant.id, (c) => fin!.payDue(c, ctx(), { plan_id: plan.id, amount: 600, method: 'cash' }));
  assert.equal(await owe(cust), 0, 'and paying it all off leaves nothing behind');
  await assert.rejects(
    () => db!.withTenant(A.tenant.id, (c) => fin!.payDue(c, ctx(), { plan_id: plan.id, amount: 1, method: 'cash' })),
    /Plan is settled|settled/, 'a settled plan takes no more money');
});

/* ---------------------------------------------------------------- goods going back */

test('a return takes the goods off the shelf and the debt off the supplier', { skip }, async () => {
  const sup = await db!.withTenant(A.tenant.id, async (c) => {
    const code = await supply!.nextSupplierCode(c, A.tenant.id);
    return (await c.query(`INSERT INTO suppliers(tenant_id, code, name, phone) VALUES ($1,$2,'شركة النيل','01099001122') RETURNING *`, [A.tenant.id, code])).rows[0];
  });
  await db!.withTenant(A.tenant.id, (c) => supply!.moveSupplierBalance(c, ctx(), sup.id, { kind: 'bill', amount: 2000, note: 'فاتورة' }));
  const before = inv!.num((await db!.tone<any>(A.tenant.id, `SELECT coalesce(sum(on_hand),0) n FROM stock_levels WHERE tenant_id=$1 AND variant_id=$2`, [A.tenant.id, SUGAR]))!.n);

  const doc = await db!.withTenant(A.tenant.id, (c) => returns!.createReturn(c, ctx(), {
    supplier_id: sup.id, warehouse_id: WH, reason: 'الكرتونة مضروبة', lines: [{ variant_id: SUGAR, qty: 10, unit_cost: 28 }],
  }));
  assert.match(doc.code, /^SRT-\d{6}$/);
  assert.equal(doc.status, 'draft');
  assert.equal(before, inv!.num((await db!.tone<any>(A.tenant.id, `SELECT coalesce(sum(on_hand),0) n FROM stock_levels WHERE tenant_id=$1 AND variant_id=$2`, [A.tenant.id, SUGAR]))!.n),
    'a draft moves nothing');

  const sent = await db!.withTenant(A.tenant.id, (c) => returns!.sendReturn(c, ctx(), doc.id));
  assert.equal(sent.status, 'sent');
  assert.equal(inv!.num(sent.total), 280);
  assert.equal(inv!.num((await db!.tone<any>(A.tenant.id, `SELECT coalesce(sum(on_hand),0) n FROM stock_levels WHERE tenant_id=$1 AND variant_id=$2`, [A.tenant.id, SUGAR]))!.n), before - 10);
  const owed = await db!.tone<any>(A.tenant.id, `SELECT balance FROM suppliers WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, sup.id]);
  assert.equal(inv!.num(owed!.balance), 1720, 'and what the shop owes them came down by the same money');
  const led = await db!.tone<any>(A.tenant.id, `SELECT kind, amount, balance_after FROM supplier_ledger WHERE tenant_id=$1 AND supplier_id=$2 ORDER BY id DESC LIMIT 1`, [A.tenant.id, sup.id]);
  assert.equal(led!.kind, 'return');
  assert.equal(inv!.num(led!.amount), -280);
  const move = await db!.tone<any>(A.tenant.id, `SELECT reason, doc_type, qty FROM stock_moves WHERE tenant_id=$1 AND doc_id=$2 ORDER BY id DESC LIMIT 1`, [A.tenant.id, doc.id]);
  assert.equal(move!.reason, 'purchase_return', 'and the stock book says where it went, not just that it left');
  assert.equal(inv!.num(move!.qty), -10);

  await assert.rejects(() => db!.withTenant(A.tenant.id, (c) => returns!.sendReturn(c, ctx(), doc.id)), /Return is sent/, 'and goods cannot go back twice');
});

/* ---------------------------------------------------------------- the weekly basket */

test('a weekly basket asks once on its day, and moves on a week whether or not anybody answers', { skip }, async () => {
  const cust = await customer('أم البيت', '01066600030');
  const bctx = { ...ctx(), timezone: TZ, slug: A.tenant.slug };
  const b = await db!.withTenant(A.tenant.id, (c) => recur!.saveBasket(c, bctx, {
    customer_id: cust, branch_id: BRANCH, name: 'طلب البيت', type: 'pickup',
    lines: [{ variant_id: SUGAR, qty: 2 }, { variant_id: TEA, qty: 1 }], weekday: 3, at_time: '10:00',
  }));
  assert.ok(new Date(b.next_ask_at).getTime() > Date.now(), 'the first ask is in the future, never in the past');
  const items = await db!.withTenant(A.tenant.id, (c) => recur!.basketItems(c, A.tenant.id, b));
  assert.equal(items.length, 2);
  assert.equal(items[0].name, 'سكر ١ كجم');

  // its day arrives
  await db!.pq(`UPDATE recurring_baskets SET next_ask_at = now() - interval '1 minute' WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, b.id]);
  const sent = await db!.withTenant(A.tenant.id, (c) => recur!.askDueBaskets(c, bctx));
  assert.equal(sent, 1);
  const out = await db!.tone<any>(A.tenant.id, `SELECT body FROM message_outbox WHERE tenant_id=$1 AND event='recurring_basket' ORDER BY id DESC LIMIT 1`, [A.tenant.id]);
  assert.match(out!.body, /سكر/, 'the message lists what is in it');
  assert.match(out!.body, new RegExp(`/s/${A.tenant.slug}/cart\\?basket=${b.id}`), 'and carries the link that fills their cart');

  const again = await db!.withTenant(A.tenant.id, (c) => recur!.askDueBaskets(c, bctx));
  assert.equal(again, 0, 'asking twice on the same day is nagging, not service');
  const next = await db!.tone<any>(A.tenant.id, `SELECT next_ask_at FROM recurring_baskets WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, b.id]);
  assert.ok(new Date(next!.next_ask_at).getTime() > Date.now(), 'and the next one is a week away');

  // an item the shop archived quietly drops out instead of breaking the basket
  await db!.pq(`UPDATE product_variants SET status='archived' WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, TEA]);
  const left = await db!.withTenant(A.tenant.id, (c) => recur!.basketItems(c, A.tenant.id, b));
  assert.equal(left.length, 1);
  await db!.pq(`UPDATE product_variants SET status='active' WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, TEA]);
});

test('a basket belongs to one store and one customer', { skip }, async () => {
  const B = await plat!.createStore({ template: 'GROCERY', name: 'محل تاني', slug: 'fin-b', owner: { name: 'B', username: 'owner' }, branch: { name: 'الفرع' } }, platformActor);
  for (const table of ['recurring_baskets', 'installment_plans', 'installment_dues', 'supplier_returns']) {
    assert.equal((await db!.tq<any>(B.tenant.id, `SELECT 1 FROM ${table}`, [])).length, 0, `${table} leaked`);
  }
});
