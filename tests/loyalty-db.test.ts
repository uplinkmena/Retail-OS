/**
 * Loyalty against a real PostgreSQL (TEST_DATABASE_URL = trendora_cloud_test, wiped here): points earned and spent
 * like money, tiers that move on their own, coupons with limits that actually hold, referrals that cannot be
 * gamed, and what a void or a return does to all of it.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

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
const provider = url ? require('../src/modules/messaging/provider') as typeof import('../src/modules/messaging/provider') : null;
const msg = url ? require('../src/modules/messaging/service') as typeof import('../src/modules/messaging/service') : null;
const loy = url ? require('../src/modules/loyalty/service') as typeof import('../src/modules/loyalty/service') : null;
const coup = url ? require('../src/modules/loyalty/coupons') as typeof import('../src/modules/loyalty/coupons') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const platformActor = { type: 'platform' as const, id: null, label: 'test' };
const MODULES = new Set(['catalog', 'inventory', 'pos', 'cash_register', 'crm', 'credit_accounts', 'whatsapp', 'loyalty', 'promotions', 'referrals', 'reviews', 'customer_requests', 'back_in_stock']);
let A: any, B: any, userA: string, WH: string, BRANCH: string, piece: string, REG: string, V: string;

/** A store that gives a point per pound, a point is worth 10 piastres, and gold gives 5% off. */
const LOYALTY = {
  enabled: true, earn_per_currency: 1, point_value: 0.1, min_redeem: 100, max_redeem_pct: 50, expiry_months: 12,
  tiers: [
    { key: 'bronze', name: 'برونزي', min_points: 0, earn_multiplier: 1, discount_pct: 0 },
    { key: 'gold', name: 'ذهبي', min_points: 500, earn_multiplier: 2, discount_pct: 5 },
  ],
  referral: { enabled: true, referrer_points: 200, referee_points: 100, min_first_order: 50 },
};
const settings = (over: any = {}) => ({ loyalty: LOYALTY, ...over });

const catCtx = (tenantId: string, userId: string) => ({ tenantId, userId, modules: MODULES, canPrice: true, canCost: true, settings: {}, actor: { type: 'user' as const, id: userId, label: 'owner' } });
const invCtx = (tenantId: string) => ({ tenantId, actor: { type: 'user' as const, id: null, label: 'tester' }, settings: inv!.invSettings({}) });
const loyCtx = (tenantId: string, over: any = {}) => ({ tenantId, actor: { type: 'user' as const, id: userA, label: 'owner' }, userId: userA, userLabel: 'منى', settings: over.settings ?? settings() });

function ctx(tenantId: string, over: any = {}) {
  const s = over.settings ?? settings();
  return {
    tenantId, actor: { type: 'user' as const, id: userA, label: 'cashier' }, userId: userA, userLabel: 'منى',
    register: { id: REG, branch_id: BRANCH, name: 'كاشير ١' }, branchId: BRANCH,
    warehouseId: WH, shiftId: null, settings: s, pos: pos!.posSettings(s), inv: inv!.invSettings(s), modules: MODULES,
    can: over.can ?? (() => true), authorized: null,
  } as any;
}
const sell = (tenantId: string, input: any, over: any = {}) => db!.withTenant(tenantId, (c) => sales!.completeSale(c, ctx(tenantId, over), input));

async function product(tenantId: string, name: string, price: number): Promise<string> {
  return db!.withTenant(tenantId, async (c) => {
    const id = await cat!.writeProduct(c, catCtx(tenantId, userA) as any, {
      kind: 'product', name, base_unit_id: piece, track_inventory: true, sold_by_weight: false, track_expiry: false,
      serial_kind: 'none', status: 'active', variants: [{ price, cost: price * 0.5 }],
    } as any);
    return (await db!.row<any>(c, `SELECT id FROM product_variants WHERE tenant_id=$1 AND product_id=$2 AND is_default`, [tenantId, id]))!.id as string;
  });
}
async function stockUp(tenantId: string, variantId: string, qty: number) {
  await db!.withTenant(tenantId, async (c) => {
    const d = await docs!.createAdjustment(c, invCtx(tenantId), { warehouse_id: WH, kind: 'receive', lines: [{ variant_id: variantId, qty, unit_cost: 1 }], created_by: userA }, { modules: MODULES });
    await docs!.postAdjustment(c, invCtx(tenantId), d.id, { modules: MODULES, userId: userA });
  });
}
async function customer(tenantId: string, name: string, phone: string): Promise<string> {
  return db!.withTenant(tenantId, async (c) => {
    const n = (await c.query(`SELECT count(*)::int AS n FROM customers WHERE tenant_id=$1`, [tenantId])).rows[0].n;
    const r = await c.query(`INSERT INTO customers(tenant_id, code, name, phone) VALUES ($1,$2,$3,$4) RETURNING id`, [tenantId, `CUS-${String(n + 1).padStart(6, '0')}`, name, phone]);
    return r.rows[0].id as string;
  });
}
const cust = (tenantId: string, id: string) => db!.tone<any>(tenantId, `SELECT points, lifetime_points, tier, referred_by, referral_rewarded_at FROM customers WHERE tenant_id=$1 AND id=$2`, [tenantId, id]);
const ledger = (tenantId: string, id: string) => db!.tq<any>(tenantId, `SELECT kind, points, balance_after, note FROM loyalty_ledger WHERE tenant_id=$1 AND customer_id=$2 ORDER BY id`, [tenantId, id]);
async function coupon(tenantId: string, over: any = {}) {
  return db!.withTenant(tenantId, async (c) => {
    const r = await c.query(`
      INSERT INTO coupons(tenant_id, code, kind, value, max_discount, min_order, usage_limit, per_customer_limit, customer_id, channels, status)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [tenantId, over.code || `C${Math.random().toString(36).slice(2, 8).toUpperCase()}`, over.kind || 'percent', over.value ?? 10,
       over.max_discount ?? null, over.min_order ?? 0, over.usage_limit ?? null, over.per_customer_limit ?? 1, over.customer_id ?? null,
       over.channels || ['pos', 'online'], over.status || 'active']);
    return r.rows[0];
  });
}

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'trendora_cloud_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  A = await plat!.createStore({ template: 'GROCERY', name: 'بقالة الولاء', slug: 'loy-a', owner: { name: 'A', username: 'owner' }, branch: { name: 'الفرع الرئيسي' } }, platformActor);
  B = await plat!.createStore({ template: 'GROCERY', name: 'بقالة تانية', slug: 'loy-b', owner: { name: 'B', username: 'owner' }, branch: { name: 'الفرع الرئيسي' } }, platformActor);
  const a = await db.withTenant(A.tenant.id, async (c) => ({
    user: (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id,
    wh: (await c.query(`SELECT id FROM warehouses WHERE tenant_id=$1`, [A.tenant.id])).rows[0].id,
    branch: (await c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [A.tenant.id])).rows[0].id,
    piece: (await c.query(`SELECT id FROM units WHERE code='piece' AND tenant_id=$1`, [A.tenant.id])).rows[0].id,
  }));
  userA = a.user; WH = a.wh; BRANCH = a.branch; piece = a.piece;
  REG = (await db.withTenant(A.tenant.id, (c) => c.query(`INSERT INTO registers(tenant_id, branch_id, warehouse_id, code, name) VALUES ($1,$2,$3,'K1','كاشير ١') RETURNING id`, [A.tenant.id, BRANCH, WH]))).rows[0].id;
  V = await product(A.tenant.id, 'سكر ١ كجم', 100);
  await stockUp(A.tenant.id, V, 500);
  for (const t of [A.tenant.id, B.tenant.id]) {
    for (const m of ['whatsapp', 'crm', 'loyalty', 'promotions', 'referrals', 'reviews', 'customer_requests', 'back_in_stock']) {
      await db.pq(`INSERT INTO tenant_modules(tenant_id, module, enabled) VALUES ($1,$2,true) ON CONFLICT (tenant_id, module) DO UPDATE SET enabled=true`, [t, m]);
    }
    await db.withTenant(t, async (c) => {
      await c.query(`INSERT INTO wa_connections(tenant_id, base_url, api_key_enc, api_key_hint, webhook_secret, status, sandbox)
        VALUES ($1,'http://wa.invalid','v1.x.y.z','sk_test_…aaaa','whsec','connected',true) ON CONFLICT (tenant_id) DO NOTHING`, [t]);
      await msg!.ensureTemplates(c, t);
      await c.query(`UPDATE tenants SET settings=$2 WHERE id=$1`, [t, JSON.stringify(settings())]);
    });
  }
  provider!.useProviderFactory(() => ({
    name: 'fake',
    async send() { return { providerMessageId: `wa-${randomUUID()}`, status: 'sent' as const }; },
    async verify() { return { ok: true, sandbox: true }; },
    async state() { return { state: 'sent' as const }; },
    async sendOtp() { return { requestId: 'r', expiresIn: 300 }; },
    async verifyOtp() { return { verified: true }; },
  }));
});
after(async () => { if (db) { provider!.useProviderFactory(null); await db.pool.end(); } });

/* ---------------------------------------------------------------- earning */

test('a sale earns points on the goods, never on the tax', { skip }, async () => {
  const id = await customer(A.tenant.id, 'أم أحمد', '01000000001');
  const sale = await sell(A.tenant.id, { lines: [{ variant_id: V, qty: 2 }], customer_id: id, payments: [{ method: 'cash', amount: 200 }] });
  assert.equal(inv!.num(sale.total), 200);
  assert.equal(sale.points_earned, 200, 'a point a pound');
  const c1 = await cust(A.tenant.id, id);
  assert.equal(c1!.points, 200);
  assert.equal(c1!.lifetime_points, 200);

  const taxed = await sell(A.tenant.id, { lines: [{ variant_id: V, qty: 1 }], customer_id: id, payments: [{ method: 'cash', amount: 114 }] },
    { settings: settings({ tax: { enabled: true, rate: 14, inclusive: false } }) });
  assert.equal(inv!.num(taxed.total), 114);
  assert.equal(taxed.points_earned, 100, 'the tax is the state’s, so it earns nothing');
});

test('a walk-in earns nothing and nothing breaks', { skip }, async () => {
  const sale = await sell(A.tenant.id, { lines: [{ variant_id: V, qty: 1 }], payments: [{ method: 'cash', amount: 100 }] });
  assert.equal(sale.points_earned, 0);
});

test('crossing a tier moves the customer and tells them once', { skip }, async () => {
  const id = await customer(A.tenant.id, 'صاعد', '01000000002');
  await sell(A.tenant.id, { lines: [{ variant_id: V, qty: 4 }], customer_id: id, payments: [{ method: 'cash', amount: 400 }] });
  assert.equal((await cust(A.tenant.id, id))!.tier, 'bronze', 'everybody starts at the tier that begins at zero');
  await sell(A.tenant.id, { lines: [{ variant_id: V, qty: 2 }], customer_id: id, payments: [{ method: 'cash', amount: 200 }] });
  const after = await cust(A.tenant.id, id);
  assert.equal(after!.tier, 'gold');
  const told = await db!.tq<any>(A.tenant.id, `SELECT body FROM message_outbox WHERE tenant_id=$1 AND event='tier_up' AND customer_id=$2 ORDER BY created_at`, [A.tenant.id, id]);
  assert.equal(told.length, 2, 'they climbed twice, and heard about each one');
  assert.equal(told.filter((m) => /ذهبي/.test(m.body)).length, 1, 'and gold was announced exactly once');
});

test('a gold customer earns at their own rate and gets their standing discount', { skip }, async () => {
  const id = (await db!.tone<any>(A.tenant.id, `SELECT id FROM customers WHERE tenant_id=$1 AND tier='gold' LIMIT 1`, [A.tenant.id]))!.id;
  const before = await cust(A.tenant.id, id);
  const sale = await sell(A.tenant.id, { lines: [{ variant_id: V, qty: 1 }], customer_id: id, payments: [{ method: 'cash', amount: 95 }] });
  assert.equal(inv!.num(sale.total), 95, 'five per cent off, without anyone deciding it');
  assert.equal(inv!.num(sale.allowance_total), 5);
  assert.equal(sale.points_earned, 190, 'and points at double speed on what they paid');
  assert.equal((await cust(A.tenant.id, id))!.points, before!.points + 190);
});

/* ---------------------------------------------------------------- spending */

test('points are spent like money, inside the store’s own limits', { skip }, async () => {
  const id = await customer(A.tenant.id, 'مستبدل', '01000000003');
  await sell(A.tenant.id, { lines: [{ variant_id: V, qty: 4 }], customer_id: id, payments: [{ method: 'cash', amount: 400 }] });
  assert.equal((await cust(A.tenant.id, id))!.points, 400);

  await assert.rejects(() => sell(A.tenant.id, { lines: [{ variant_id: V, qty: 1 }], customer_id: id, redeem_points: 50, payments: [{ method: 'cash', amount: 95 }] }), /minimum redemption/i);
  await assert.rejects(() => sell(A.tenant.id, { lines: [{ variant_id: V, qty: 1 }], customer_id: id, redeem_points: 9999, payments: [{ method: 'cash', amount: 1 }] }), /Not enough points/);

  // 300 points is 30 pounds, but half of a 100 basket is the ceiling
  const capped = await sell(A.tenant.id, { lines: [{ variant_id: V, qty: 1 }], customer_id: id, redeem_points: 300, payments: [{ method: 'cash', amount: 70 }] });
  assert.equal(inv!.num(capped.total), 70, 'three hundred points is thirty pounds, but half the basket is the ceiling');
  assert.equal(capped.points_spent, 300);
  const rows = await ledger(A.tenant.id, id);
  assert.ok(rows.some((r) => r.kind === 'redeem' && r.points === -300));
  const after = await cust(A.tenant.id, id);
  assert.equal(after!.points, 400 - 300 + capped.points_earned);
  assert.equal(after!.lifetime_points, 400 + capped.points_earned, 'spending points never undoes the climb: only earning moves it');
});

test('a cashier’s own discount is still judged on its own, with an offer on top', { skip }, async () => {
  const id = await customer(A.tenant.id, 'خصمين', '01000000004');
  await sell(A.tenant.id, { lines: [{ variant_id: V, qty: 4 }], customer_id: id, payments: [{ method: 'cash', amount: 400 }] });
  const cashier = (p: string) => ['pos.sell', 'pos.discount'].includes(p);
  // 40% typed by a cashier is past the store's 10% limit even though the rest is the shop's own offer
  await assert.rejects(
    () => sell(A.tenant.id, { lines: [{ variant_id: V, qty: 1 }], customer_id: id, discount_pct: 40, redeem_points: 100, payments: [{ method: 'cash', amount: 50 }] },
      { can: cashier, settings: settings({ pos: { max_discount_pct: 10 } }) }),
    /above the 10% limit/);
  const ok = await sell(A.tenant.id, { lines: [{ variant_id: V, qty: 1 }], customer_id: id, discount_pct: 10, redeem_points: 100, payments: [{ method: 'cash', amount: 80 }] },
    { can: cashier, settings: settings({ pos: { max_discount_pct: 10 } }) });
  assert.equal(inv!.num(ok.total), 80, '10 off by hand, 10 more from points');
  assert.equal(ok.points_spent, 100);
});

/* ---------------------------------------------------------------- coupons */

test('a coupon takes off what it says, and only what it says', { skip }, async () => {
  const id = await customer(A.tenant.id, 'كوبون', '01000000005');
  const cp = await coupon(A.tenant.id, { code: 'KHOSM10', kind: 'percent', value: 10, max_discount: 15, min_order: 150 });
  await assert.rejects(
    () => sell(A.tenant.id, { lines: [{ variant_id: V, qty: 1 }], customer_id: id, coupon_code: 'KHOSM10', payments: [{ method: 'cash', amount: 90 }] }),
    /Below the coupon minimum/);
  const sale = await sell(A.tenant.id, { lines: [{ variant_id: V, qty: 3 }], customer_id: id, coupon_code: 'khosm10', payments: [{ method: 'cash', amount: 285 }] });
  assert.equal(inv!.num(sale.total), 285, 'ten per cent of 300 is 30, but the cap is 15');
  assert.equal(inv!.num(sale.allowance_total), 15);
  assert.equal(sale.coupon_id, cp.id);
  const used = await db!.tone<any>(A.tenant.id, `SELECT used_count FROM coupons WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, cp.id]);
  assert.equal(used!.used_count, 1);
  await assert.rejects(
    () => sell(A.tenant.id, { lines: [{ variant_id: V, qty: 3 }], customer_id: id, coupon_code: 'KHOSM10', payments: [{ method: 'cash', amount: 285 }] }),
    /Already used/, 'one per customer means one');
});

test('a coupon that belongs to somebody, is paused, or has ended, is refused out loud', { skip }, async () => {
  const mine = await customer(A.tenant.id, 'صاحب الكوبون', '01000000006');
  const other = await customer(A.tenant.id, 'حد تاني', '01000000007');
  await coupon(A.tenant.id, { code: 'MINEONLY', kind: 'amount', value: 20, customer_id: mine });
  await assert.rejects(() => sell(A.tenant.id, { lines: [{ variant_id: V, qty: 1 }], customer_id: other, coupon_code: 'MINEONLY', payments: [{ method: 'cash', amount: 80 }] }), /belongs to someone else/);
  const ok = await sell(A.tenant.id, { lines: [{ variant_id: V, qty: 1 }], customer_id: mine, coupon_code: 'MINEONLY', payments: [{ method: 'cash', amount: 80 }] });
  assert.equal(inv!.num(ok.total), 80);

  await coupon(A.tenant.id, { code: 'PAUSED', kind: 'amount', value: 10, status: 'paused' });
  await assert.rejects(() => sell(A.tenant.id, { lines: [{ variant_id: V, qty: 1 }], customer_id: other, coupon_code: 'PAUSED', payments: [{ method: 'cash', amount: 90 }] }), /not active/);
  await coupon(A.tenant.id, { code: 'ONLINEONLY', kind: 'amount', value: 10, channels: ['online'] });
  await assert.rejects(() => sell(A.tenant.id, { lines: [{ variant_id: V, qty: 1 }], customer_id: other, coupon_code: 'ONLINEONLY', payments: [{ method: 'cash', amount: 90 }] }), /Not usable here/);
  await assert.rejects(() => sell(A.tenant.id, { lines: [{ variant_id: V, qty: 1 }], customer_id: other, coupon_code: 'NOSUCH', payments: [{ method: 'cash', amount: 90 }] }), /not found/i);
});

test('a shared coupon stops when its total runs out', { skip }, async () => {
  const one = await customer(A.tenant.id, 'أول', '01000000008');
  const two = await customer(A.tenant.id, 'تاني', '01000000009');
  await coupon(A.tenant.id, { code: 'FIRSTONE', kind: 'amount', value: 10, usage_limit: 1 });
  await sell(A.tenant.id, { lines: [{ variant_id: V, qty: 1 }], customer_id: one, coupon_code: 'FIRSTONE', payments: [{ method: 'cash', amount: 90 }] });
  await assert.rejects(() => sell(A.tenant.id, { lines: [{ variant_id: V, qty: 1 }], customer_id: two, coupon_code: 'FIRSTONE', payments: [{ method: 'cash', amount: 90 }] }), /Fully used/);
});

/* ---------------------------------------------------------------- undoing */

test('cancelling a sale cancels what it earned, gives back what it spent, and frees the coupon', { skip }, async () => {
  const id = await customer(A.tenant.id, 'ملغي', '01000000010');
  await sell(A.tenant.id, { lines: [{ variant_id: V, qty: 4 }], customer_id: id, payments: [{ method: 'cash', amount: 400 }] });
  const cp = await coupon(A.tenant.id, { code: 'GIVEBACK', kind: 'amount', value: 20 });
  const sale = await sell(A.tenant.id, { lines: [{ variant_id: V, qty: 2 }], customer_id: id, coupon_code: 'GIVEBACK', redeem_points: 200, payments: [{ method: 'cash', amount: 160 }] });
  assert.equal(inv!.num(sale.total), 160);
  const spent = await cust(A.tenant.id, id);
  assert.equal(spent!.points, 400 - 200 + sale.points_earned);

  await db!.withTenant(A.tenant.id, (c) => sales!.voidSale(c, ctx(A.tenant.id), sale.id, 'اتسجلت بالغلط'));
  const back = await cust(A.tenant.id, id);
  assert.equal(back!.points, 400, 'exactly where they were before the sale');
  const cpAfter = await db!.tone<any>(A.tenant.id, `SELECT used_count FROM coupons WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, cp.id]);
  assert.equal(cpAfter!.used_count, 0, 'the coupon can be used again');
  const rows = await ledger(A.tenant.id, id);
  assert.equal(rows.filter((r) => r.kind === 'reverse').length, 2, 'one row for the points taken back, one for the points returned');
});

test('a return takes back the points the returned goods earned', { skip }, async () => {
  const id = await customer(A.tenant.id, 'مرتجع', '01000000011');
  const sale = await sell(A.tenant.id, { lines: [{ variant_id: V, qty: 4 }], customer_id: id, payments: [{ method: 'cash', amount: 400 }] });
  assert.equal(sale.points_earned, 400);
  const line = (await db!.tq<any>(A.tenant.id, `SELECT id FROM sale_lines WHERE tenant_id=$1 AND sale_id=$2`, [A.tenant.id, sale.id]))[0];
  await db!.withTenant(A.tenant.id, (c) => sales!.returnSale(c, ctx(A.tenant.id), { original_sale_id: sale.id, lines: [{ line_id: line.id, qty: 1 }], refunds: [{ method: 'cash', amount: 100 }] }));
  assert.equal((await cust(A.tenant.id, id))!.points, 300, 'a quarter came back, so a quarter of the points went');
});

/* ---------------------------------------------------------------- referrals */

test('a referral pays both sides once, and only after a real first purchase', { skip }, async () => {
  const host = await customer(A.tenant.id, 'الداعي', '01000000012');
  const code = await db!.withTenant(A.tenant.id, (c) => loy!.ensureReferralCode(c, A.tenant.id, host));
  assert.match(code, /^[A-Z2-9]{6}$/);

  const friend = await customer(A.tenant.id, 'المدعو', '01000000013');
  const self = await db!.withTenant(A.tenant.id, (c) => loy!.attachReferrer(c, loyCtx(A.tenant.id), host, code));
  assert.deepEqual(self, { ok: false, reason: 'self' });
  const bad = await db!.withTenant(A.tenant.id, (c) => loy!.attachReferrer(c, loyCtx(A.tenant.id), friend, 'ZZZZZZ'));
  assert.deepEqual(bad, { ok: false, reason: 'unknown_code' });
  const ok = await db!.withTenant(A.tenant.id, (c) => loy!.attachReferrer(c, loyCtx(A.tenant.id), friend, code.toLowerCase()));
  assert.equal(ok.ok, true);
  assert.equal((await cust(A.tenant.id, host))!.points, 0, 'nobody is paid for an invitation alone');

  // a tiny first basket is under the store's minimum, so still nothing
  await sell(A.tenant.id, { lines: [{ variant_id: V, qty: 1 }], customer_id: friend, redeem_points: 0, payments: [{ method: 'cash', amount: 100 }] });
  assert.equal((await cust(A.tenant.id, host))!.points, 200, 'a hundred pounds clears the fifty minimum, so both are paid');
  assert.equal((await cust(A.tenant.id, friend))!.points, 100 + 100, 'the friend keeps their own earned points too');
  assert.ok((await cust(A.tenant.id, friend))!.referral_rewarded_at);

  await sell(A.tenant.id, { lines: [{ variant_id: V, qty: 1 }], customer_id: friend, payments: [{ method: 'cash', amount: 100 }] });
  assert.equal((await cust(A.tenant.id, host))!.points, 200, 'a referral pays once, not on every purchase');
  const already = await db!.withTenant(A.tenant.id, (c) => loy!.attachReferrer(c, loyCtx(A.tenant.id), friend, code));
  assert.deepEqual(already, { ok: false, reason: 'already_referred' });
});

test('a code cannot be used by somebody who has already bought', { skip }, async () => {
  const host = await customer(A.tenant.id, 'داعي تاني', '01000000014');
  const code = await db!.withTenant(A.tenant.id, (c) => loy!.ensureReferralCode(c, A.tenant.id, host));
  const old = await customer(A.tenant.id, 'زبون قديم', '01000000015');
  await sell(A.tenant.id, { lines: [{ variant_id: V, qty: 1 }], customer_id: old, payments: [{ method: 'cash', amount: 100 }] });
  const r = await db!.withTenant(A.tenant.id, (c) => loy!.attachReferrer(c, loyCtx(A.tenant.id), old, code));
  assert.deepEqual(r, { ok: false, reason: 'not_new' });
});

/* ---------------------------------------------------------------- expiry and the books */

test('points that were never spent die on their day, oldest first', { skip }, async () => {
  const id = await customer(A.tenant.id, 'منتهي', '01000000016');
  // points earned a year ago: written straight into the ledger, because the ledger cannot be edited afterwards
  await db!.withTenant(A.tenant.id, async (c) => {
    await c.query(`INSERT INTO loyalty_ledger(tenant_id, customer_id, kind, points, balance_after, expires_on, note)
      VALUES ($1,$2,'earn',300,300, current_date - 1, 'نقط قديمة')`, [A.tenant.id, id]);
    await c.query(`UPDATE customers SET points=300, lifetime_points=300, tier='bronze' WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, id]);
  });
  assert.equal((await cust(A.tenant.id, id))!.points, 300);
  const n = await db!.withTenant(A.tenant.id, (c) => loy!.expireDuePoints(c, loyCtx(A.tenant.id)));
  assert.equal(n, 1);
  assert.equal((await cust(A.tenant.id, id))!.points, 0);
  const rows = await ledger(A.tenant.id, id);
  assert.equal(rows[rows.length - 1].kind, 'expire');
  assert.equal(rows[rows.length - 1].points, -300);
  assert.equal(await db!.withTenant(A.tenant.id, (c) => loy!.expireDuePoints(c, loyCtx(A.tenant.id))), 0, 'nothing expires twice');
});

test('the ledger cannot be rewritten, and one store never sees another’s points', { skip }, async () => {
  const id = (await db!.tone<any>(A.tenant.id, `SELECT customer_id FROM loyalty_ledger WHERE tenant_id=$1 LIMIT 1`, [A.tenant.id]))!.customer_id;
  await assert.rejects(() => db!.tq(A.tenant.id, `UPDATE loyalty_ledger SET points=999 WHERE tenant_id=$1 AND customer_id=$2`, [A.tenant.id, id]), /append-only/);
  const theirs = await db!.tq<any>(B.tenant.id, `SELECT count(*)::int AS n FROM loyalty_ledger`, []);
  assert.equal(theirs[0].n, 0);
  const none = await db!.pool.query(`SELECT count(*)::int AS n FROM loyalty_ledger`);
  assert.equal(none.rows[0].n, 0, 'no store context, no rows at all');
});

test('the whole allowance is worked out in one place and never exceeds the goods', { skip }, async () => {
  const id = await customer(A.tenant.id, 'كله مرة', '01000000017');
  await sell(A.tenant.id, { lines: [{ variant_id: V, qty: 6 }], customer_id: id, payments: [{ method: 'cash', amount: 600 }] });
  await coupon(A.tenant.id, { code: 'BIGONE', kind: 'percent', value: 90 });
  const a = await db!.withTenant(A.tenant.id, (c) => coup!.allowanceFor(c, A.tenant.id, settings(), {
    goods: 100, customerId: id, branchId: BRANCH, channel: 'pos', couponCode: 'BIGONE', redeemPoints: 500,
  }));
  assert.ok(a.total <= 100, 'three ways to pay less can never add up to more than the basket');
  assert.equal(a.coupon?.amount, 85.5, '90% of what is left after the gold discount');
  assert.equal(a.tier?.pct, 5);
  assert.ok(a.points === null || a.points.amount <= 100 - 5 - 85.5);
});
