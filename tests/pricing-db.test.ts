/**
 * Wholesale prices and automatic offers against a real PostgreSQL (TEST_DATABASE_URL = trendora_cloud_test, wiped
 * here): the price a particular buyer is entitled to, the four shapes of offer, the windows that switch them
 * on and off, and what a sale and a void do to the count of who has had one.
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
const orders = url ? require('../src/modules/orders/service') as typeof import('../src/modules/orders/service') : null;
const lists = url ? require('../src/modules/pricing/lists') as typeof import('../src/modules/pricing/lists') : null;
const promos = url ? require('../src/modules/pricing/promotions') as typeof import('../src/modules/pricing/promotions') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const platformActor = { type: 'platform' as const, id: null, label: 'test' };
const MODULES = new Set(['catalog', 'inventory', 'pos', 'crm', 'promotions', 'wholesale', 'loyalty']);
const TZ = 'Africa/Cairo';
let A: any, userA: string, WH: string, BRANCH: string, piece: string, REG: string;
let SUGAR: string, TEA: string, SOAP: string, DRINKS: string;

const catCtx = (tenantId: string, userId: string) => ({ tenantId, userId, modules: MODULES, canPrice: true, canCost: true, settings: {}, actor: { type: 'user' as const, id: userId, label: 'owner' } });
const invCtx = (tenantId: string) => ({ tenantId, actor: { type: 'user' as const, id: null, label: 'tester' }, settings: inv!.invSettings({}) });

function ctx(tenantId: string, over: any = {}) {
  const s = over.settings ?? {};
  return {
    tenantId, actor: { type: 'user' as const, id: userA, label: 'cashier' }, userId: userA, userLabel: 'منى',
    register: { id: REG, branch_id: BRANCH, name: 'كاشير ١' }, branchId: BRANCH,
    warehouseId: WH, shiftId: null, settings: s, timezone: TZ, pos: pos!.posSettings(s), inv: inv!.invSettings(s), modules: MODULES,
    can: over.can ?? (() => true), authorized: null,
  } as any;
}
const sell = (tenantId: string, input: any, over: any = {}) => db!.withTenant(tenantId, (c) => sales!.completeSale(c, ctx(tenantId, over), input));

/** Prices a basket exactly the way the till does, for whoever is standing there. */
async function price(tenantId: string, lines: any[], over: any = {}) {
  const modules: Set<string> = over.modules || MODULES;
  return db!.withTenant(tenantId, async (c) => {
    const buyer = await lists!.buyerFor(c, tenantId, over.customer_id ?? null, modules);
    return pos!.priceCart(c, {
      tenantId, tax: pos!.taxConfig(over.settings || {}), canOverridePrice: true, modules,
      buyer, branchId: over.branch_id === undefined ? BRANCH : over.branch_id, channel: over.channel || 'pos', timezone: TZ,
      offers: over.offers,
    }, { lines, discount_amount: over.discount_amount ?? null, discount_pct: over.discount_pct ?? null });
  });
}

async function product(tenantId: string, name: string, price: number, over: any = {}): Promise<string> {
  return db!.withTenant(tenantId, async (c) => {
    const id = await cat!.writeProduct(c, catCtx(tenantId, userA) as any, {
      kind: 'product', name, base_unit_id: piece, track_inventory: true, sold_by_weight: false, track_expiry: false,
      serial_kind: 'none', status: 'active', category_id: over.category_id ?? null, variants: [{ price, cost: price * 0.5 }],
    } as any);
    const v = (await db!.row<any>(c, `SELECT id FROM product_variants WHERE tenant_id=$1 AND product_id=$2 AND is_default`, [tenantId, id]))!.id as string;
    if (over.wholesale_price) await c.query(`UPDATE product_variants SET wholesale_price=$3 WHERE tenant_id=$1 AND id=$2`, [tenantId, v, over.wholesale_price]);
    return v;
  });
}
async function stockUp(tenantId: string, variantId: string, qty: number) {
  await db!.withTenant(tenantId, async (c) => {
    const d = await docs!.createAdjustment(c, invCtx(tenantId), { warehouse_id: WH, kind: 'receive', lines: [{ variant_id: variantId, qty, unit_cost: 1 }], created_by: userA }, { modules: MODULES });
    await docs!.postAdjustment(c, invCtx(tenantId), d.id, { modules: MODULES, userId: userA });
  });
}
async function customer(tenantId: string, name: string, over: any = {}): Promise<string> {
  return db!.withTenant(tenantId, async (c) => {
    const n = (await c.query(`SELECT count(*)::int AS n FROM customers WHERE tenant_id=$1`, [tenantId])).rows[0].n;
    const r = await c.query(`INSERT INTO customers(tenant_id, code, name, kind, price_list_id, tier) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [tenantId, `CUS-${String(n + 1).padStart(6, '0')}`, name, over.kind || 'retail', over.price_list_id ?? null, over.tier ?? null]);
    return r.rows[0].id as string;
  });
}
async function priceList(tenantId: string, code: string, over: any = {}): Promise<string> {
  return db!.withTenant(tenantId, async (c) => {
    const r = await c.query(`INSERT INTO price_lists(tenant_id, code, name, discount_pct) VALUES ($1,$2,$3,$4) RETURNING id`,
      [tenantId, code, over.name || code, over.discount_pct ?? null]);
    const id = r.rows[0].id as string;
    for (const it of over.items || []) {
      const v = (await c.query(`SELECT product_id FROM product_variants WHERE tenant_id=$1 AND id=$2`, [tenantId, it.variant_id])).rows[0];
      await c.query(`INSERT INTO price_list_items(tenant_id, price_list_id, variant_id, product_id, min_qty, price) VALUES ($1,$2,$3,$4,$5,$6)`,
        [tenantId, id, it.variant_id, v.product_id, it.min_qty ?? 1, it.price]);
    }
    return id;
  });
}
let promoSeq = 0;
async function promo(tenantId: string, over: any = {}): Promise<any> {
  return db!.withTenant(tenantId, async (c) => {
    const r = await c.query(`
      INSERT INTO promotions(tenant_id, code, name, kind, scope, scope_ids, value, buy_qty, get_qty, get_discount_pct, bundle_qty, bundle_price,
                             min_qty, min_amount, starts_at, ends_at, days, time_from, time_to, branch_ids, channels, tiers, priority, exclusive, usage_limit, status)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26) RETURNING *`,
      [tenantId, over.code || `P${++promoSeq}`, over.name || 'عرض', over.kind || 'percent', over.scope || 'all', over.scope_ids || [],
       over.value ?? null, over.buy_qty ?? null, over.get_qty ?? null, over.get_discount_pct ?? null, over.bundle_qty ?? null, over.bundle_price ?? null,
       over.min_qty ?? null, over.min_amount ?? null, over.starts_at ?? null, over.ends_at ?? null, over.days || [], over.time_from ?? null, over.time_to ?? null,
       over.branch_ids || [], over.channels || ['pos', 'online'], over.tiers || [], over.priority ?? 100, over.exclusive ?? false, over.usage_limit ?? null, over.status || 'active']);
    return r.rows[0];
  });
}
const clearPromos = (tenantId: string) => db!.pq(`DELETE FROM promotions WHERE tenant_id=$1`, [tenantId]);

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'trendora_cloud_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  A = await plat!.createStore({ template: 'GROCERY', name: 'بقالة الجملة', slug: 'pr-a', owner: { name: 'A', username: 'owner' }, branch: { name: 'الفرع الرئيسي' } }, platformActor);
  const a = await db.withTenant(A.tenant.id, async (c) => ({
    user: (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id,
    wh: (await c.query(`SELECT id FROM warehouses WHERE tenant_id=$1`, [A.tenant.id])).rows[0].id,
    branch: (await c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [A.tenant.id])).rows[0].id,
    piece: (await c.query(`SELECT id FROM units WHERE code='piece' AND tenant_id=$1`, [A.tenant.id])).rows[0].id,
  }));
  userA = a.user; WH = a.wh; BRANCH = a.branch; piece = a.piece;
  REG = (await db.withTenant(A.tenant.id, (c) => c.query(`INSERT INTO registers(tenant_id, branch_id, warehouse_id, code, name) VALUES ($1,$2,$3,'K1','كاشير ١') RETURNING id`, [A.tenant.id, BRANCH, WH]))).rows[0].id;
  DRINKS = (await db.withTenant(A.tenant.id, (c) => c.query(`INSERT INTO categories(tenant_id, name) VALUES ($1,'مشروبات ساخنة') RETURNING id`, [A.tenant.id]))).rows[0].id;
  SUGAR = await product(A.tenant.id, 'سكر ١ كجم', 100, { wholesale_price: 85 });
  TEA = await product(A.tenant.id, 'شاي', 50, { category_id: DRINKS });
  SOAP = await product(A.tenant.id, 'صابون', 30);
  for (const v of [SUGAR, TEA, SOAP]) await stockUp(A.tenant.id, v, 1000);
  for (const m of ['crm', 'promotions', 'wholesale', 'loyalty']) {
    await db.pq(`INSERT INTO tenant_modules(tenant_id, module, enabled) VALUES ($1,$2,true) ON CONFLICT (tenant_id, module) DO UPDATE SET enabled=true`, [A.tenant.id, m]);
  }
  await db.pq(`UPDATE tenants SET timezone=$2 WHERE id=$1`, [A.tenant.id, TZ]);
});
after(async () => { if (db) await db.pool.end(); });

/* ---------------------------------------------------------------- wholesale prices */

test('a price list charges its own price, and its quantity step', { skip }, async () => {
  const list = await priceList(A.tenant.id, 'W1', { items: [{ variant_id: SUGAR, min_qty: 1, price: 90 }, { variant_id: SUGAR, min_qty: 10, price: 80 }] });
  const id = await customer(A.tenant.id, 'محل النور', { kind: 'wholesale', price_list_id: list });
  const five = await price(A.tenant.id, [{ variant_id: SUGAR, qty: 5 }], { customer_id: id });
  assert.equal(five.total, 450, 'five at the list price');
  assert.equal(five.lines[0].list_price, 100, 'the shelf price is still shown next to it');
  assert.equal(five.lines[0].price_source, 'list');
  assert.equal(five.price_list!.code, 'W1');
  const ten = await price(A.tenant.id, [{ variant_id: SUGAR, qty: 10 }], { customer_id: id });
  assert.equal(ten.total, 800, 'from ten up it is cheaper');
});

test('a list with a blanket cut prices everything it does not name', { skip }, async () => {
  const list = await priceList(A.tenant.id, 'W2', { discount_pct: 20 });
  const id = await customer(A.tenant.id, 'محل الأمل', { kind: 'wholesale', price_list_id: list });
  const cart = await price(A.tenant.id, [{ variant_id: TEA, qty: 2 }], { customer_id: id });
  assert.equal(cart.total, 80);
  assert.equal(cart.lines[0].price_source, 'list_pct');
});

test('a wholesale customer with no list falls back to the item’s wholesale price', { skip }, async () => {
  const id = await customer(A.tenant.id, 'محل السلام', { kind: 'wholesale' });
  const cart = await price(A.tenant.id, [{ variant_id: SUGAR, qty: 2 }], { customer_id: id });
  assert.equal(cart.total, 170);
  assert.equal(cart.lines[0].price_source, 'wholesale');
  // and an item with no wholesale price of its own stays at the shelf price
  const tea = await price(A.tenant.id, [{ variant_id: TEA, qty: 1 }], { customer_id: id });
  assert.equal(tea.total, 50);
  assert.equal(tea.lines[0].price_source, 'retail');
});

test('a retail customer, and a walk-in, pay the shelf price', { skip }, async () => {
  const id = await customer(A.tenant.id, 'أم أحمد');
  assert.equal((await price(A.tenant.id, [{ variant_id: SUGAR, qty: 2 }], { customer_id: id })).total, 200);
  assert.equal((await price(A.tenant.id, [{ variant_id: SUGAR, qty: 2 }])).total, 200);
});

test('wholesale switched off puts everyone back on the shelf price', { skip }, async () => {
  const list = await priceList(A.tenant.id, 'W3', { items: [{ variant_id: SOAP, min_qty: 1, price: 20 }] });
  const id = await customer(A.tenant.id, 'محل بدون خاصية', { kind: 'wholesale', price_list_id: list });
  const off = new Set(['catalog', 'inventory', 'pos', 'crm']);
  const cart = await price(A.tenant.id, [{ variant_id: SOAP, qty: 1 }], { customer_id: id, modules: off });
  assert.equal(cart.total, 30);
});

/* ---------------------------------------------------------------- the four shapes */

test('a percentage off everything', { skip }, async () => {
  await clearPromos(A.tenant.id);
  await promo(A.tenant.id, { kind: 'percent', value: 10, name: 'خصم الافتتاح' });
  const cart = await price(A.tenant.id, [{ variant_id: SUGAR, qty: 2 }]);
  assert.equal(cart.promotions_total, 20);
  assert.equal(cart.total, 180);
  assert.equal(cart.discount_total, 20);
  assert.equal(cart.line_discounts, 0, 'nobody chose this discount');
  assert.equal(cart.promotions[0].text, 'خصم الافتتاح');
});

test('an amount off a basket, only once it is big enough', { skip }, async () => {
  await clearPromos(A.tenant.id);
  await promo(A.tenant.id, { kind: 'amount', value: 25, min_amount: 200 });
  assert.equal((await price(A.tenant.id, [{ variant_id: SUGAR, qty: 1 }])).promotions_total, 0, 'a 100 basket is below the floor');
  const big = await price(A.tenant.id, [{ variant_id: SUGAR, qty: 2 }]);
  assert.equal(big.promotions_total, 25);
  assert.equal(big.total, 175);
});

test('buy two get one — the free piece is the cheapest one', { skip }, async () => {
  await clearPromos(A.tenant.id);
  await promo(A.tenant.id, { kind: 'buy_x_get_y', buy_qty: 2, get_qty: 1, scope: 'variant', scope_ids: [SUGAR] });
  assert.equal((await price(A.tenant.id, [{ variant_id: SUGAR, qty: 2 }])).promotions_total, 0, 'two is not three');
  assert.equal((await price(A.tenant.id, [{ variant_id: SUGAR, qty: 3 }])).total, 200);
  assert.equal((await price(A.tenant.id, [{ variant_id: SUGAR, qty: 6 }])).total, 400, 'two groups, two free');
  assert.equal((await price(A.tenant.id, [{ variant_id: SUGAR, qty: 7 }])).total, 500, 'the seventh is not a group');
});

test('buy one get one at half price', { skip }, async () => {
  await clearPromos(A.tenant.id);
  await promo(A.tenant.id, { kind: 'buy_x_get_y', buy_qty: 1, get_qty: 1, get_discount_pct: 50, scope: 'variant', scope_ids: [TEA] });
  const cart = await price(A.tenant.id, [{ variant_id: TEA, qty: 2 }]);
  assert.equal(cart.promotions_total, 25);
  assert.equal(cart.total, 75);
});

test('any three for two hundred, over a whole category', { skip }, async () => {
  await clearPromos(A.tenant.id);
  await promo(A.tenant.id, { kind: 'bundle', bundle_qty: 3, bundle_price: 100, scope: 'category', scope_ids: [DRINKS] });
  const cart = await price(A.tenant.id, [{ variant_id: TEA, qty: 3 }]);
  assert.equal(cart.total, 100, '3 × 50 = 150, the bundle says 100');
  assert.equal(cart.promotions_total, 50);
  const four = await price(A.tenant.id, [{ variant_id: TEA, qty: 4 }]);
  assert.equal(four.total, 150, 'one group of three, then one at its own price');
  // the sugar is not in that category, so nothing happens to it
  assert.equal((await price(A.tenant.id, [{ variant_id: SUGAR, qty: 3 }])).promotions_total, 0);
});

/* ---------------------------------------------------------------- when an offer stands */

test('an offer that has ended, or has not started, does not apply', { skip }, async () => {
  await clearPromos(A.tenant.id);
  await promo(A.tenant.id, { kind: 'percent', value: 50, ends_at: new Date(Date.now() - 3600e3).toISOString() });
  await promo(A.tenant.id, { kind: 'percent', value: 50, starts_at: new Date(Date.now() + 3600e3).toISOString() });
  assert.equal((await price(A.tenant.id, [{ variant_id: SUGAR, qty: 1 }])).promotions_total, 0);
});

test('an offer is tied to its days, its branches, its channels and its tiers', { skip }, async () => {
  await clearPromos(A.tenant.id);
  const dow = Number((await db!.pool.query(`SELECT extract(dow FROM (now() AT TIME ZONE $1))::int AS d`, [TZ])).rows[0].d);
  await promo(A.tenant.id, { code: 'OTHERDAY', kind: 'percent', value: 50, days: [(dow + 3) % 7] });
  assert.equal((await price(A.tenant.id, [{ variant_id: SUGAR, qty: 1 }])).promotions_total, 0, 'not today');
  await clearPromos(A.tenant.id);
  await promo(A.tenant.id, { code: 'TODAY', kind: 'percent', value: 50, days: [dow] });
  assert.equal((await price(A.tenant.id, [{ variant_id: SUGAR, qty: 1 }])).promotions_total, 50, 'today');

  await clearPromos(A.tenant.id);
  await promo(A.tenant.id, { code: 'ONLINE', kind: 'percent', value: 50, channels: ['online'] });
  assert.equal((await price(A.tenant.id, [{ variant_id: SUGAR, qty: 1 }], { channel: 'pos' })).promotions_total, 0);
  assert.equal((await price(A.tenant.id, [{ variant_id: SUGAR, qty: 1 }], { channel: 'online' })).promotions_total, 50);

  await clearPromos(A.tenant.id);
  const other = (await db!.pool.query(`SELECT gen_random_uuid() AS id`)).rows[0].id;
  await promo(A.tenant.id, { code: 'OTHERBRANCH', kind: 'percent', value: 50, branch_ids: [other] });
  assert.equal((await price(A.tenant.id, [{ variant_id: SUGAR, qty: 1 }])).promotions_total, 0);

  await clearPromos(A.tenant.id);
  await promo(A.tenant.id, { code: 'GOLDONLY', kind: 'percent', value: 50, tiers: ['gold'] });
  const plain = await customer(A.tenant.id, 'عميل عادي');
  const gold = await customer(A.tenant.id, 'عميل ذهبي', { tier: 'gold' });
  assert.equal((await price(A.tenant.id, [{ variant_id: SUGAR, qty: 1 }], { customer_id: plain })).promotions_total, 0);
  assert.equal((await price(A.tenant.id, [{ variant_id: SUGAR, qty: 1 }], { customer_id: gold })).promotions_total, 50);
});

test('an exclusive offer closes the lines it touched', { skip }, async () => {
  await clearPromos(A.tenant.id);
  await promo(A.tenant.id, { code: 'FIRST', kind: 'percent', value: 10, priority: 1, exclusive: true });
  await promo(A.tenant.id, { code: 'SECOND', kind: 'percent', value: 10, priority: 2 });
  const cart = await price(A.tenant.id, [{ variant_id: SUGAR, qty: 1 }]);
  assert.equal(cart.promotions.length, 1);
  assert.equal(cart.promotions_total, 10, 'the second one never got to take its ten percent of ninety');
});

test('two offers stack, the second on what is left', { skip }, async () => {
  await clearPromos(A.tenant.id);
  await promo(A.tenant.id, { code: 'A10', kind: 'percent', value: 10, priority: 1 });
  await promo(A.tenant.id, { code: 'B10', kind: 'percent', value: 10, priority: 2 });
  const cart = await price(A.tenant.id, [{ variant_id: SUGAR, qty: 1 }]);
  assert.equal(cart.promotions_total, 19, '10 then 9');
  assert.equal(cart.total, 81);
});

test('no offer may take more than the basket holds', { skip }, async () => {
  await clearPromos(A.tenant.id);
  await promo(A.tenant.id, { kind: 'amount', value: 100000 });
  const cart = await price(A.tenant.id, [{ variant_id: SOAP, qty: 1 }]);
  assert.equal(cart.total, 0);
  assert.equal(cart.promotions_total, 30);
});

test('a delivery fee is never discounted by an offer', { skip }, async () => {
  await clearPromos(A.tenant.id);
  await promo(A.tenant.id, { kind: 'percent', value: 50 });
  const fee = await db!.withTenant(A.tenant.id, (c) => orders!.deliveryFeeVariant(c, A.tenant.id));
  const cart = await price(A.tenant.id, [{ variant_id: SUGAR, qty: 1 }, { variant_id: fee, qty: 1, unit_price: 20 }]);
  assert.equal(cart.promotions_total, 50, 'half the sugar and none of the trip');
  assert.equal(cart.total, 70);
});

test('offers turned off for a caller leave the basket alone', { skip }, async () => {
  await clearPromos(A.tenant.id);
  await promo(A.tenant.id, { kind: 'percent', value: 50 });
  assert.equal((await price(A.tenant.id, [{ variant_id: SUGAR, qty: 1 }], { offers: false })).promotions_total, 0);
  const off = new Set(['catalog', 'inventory', 'pos', 'crm']);
  assert.equal((await price(A.tenant.id, [{ variant_id: SUGAR, qty: 1 }], { modules: off })).promotions_total, 0);
});

/* ---------------------------------------------------------------- what a sale does with one */

test('an offer is not the cashier’s discount: it does not need their permission or their limit', { skip }, async () => {
  await clearPromos(A.tenant.id);
  await promo(A.tenant.id, { code: 'HALF', kind: 'percent', value: 50 });
  const settings = { pos: { max_discount_pct: 5 } };
  const seller = (p: string) => p === 'pos.sell';           // may sell, may not discount at all
  const sale = await sell(A.tenant.id, { lines: [{ variant_id: SUGAR, qty: 2 }], payments: [{ method: 'cash', amount: 100 }] }, { settings, can: seller });
  assert.equal(inv!.num(sale.total), 100);
  assert.equal(inv!.num(sale.promotions_total), 100);
  assert.equal(inv!.num(sale.allowance_total), 0, 'an offer is not an allowance, it is the price');
  const uses = await db!.tq<any>(A.tenant.id, `SELECT amount FROM promotion_redemptions WHERE tenant_id=$1 AND sale_id=$2`, [A.tenant.id, sale.id]);
  assert.equal(uses.length, 1);
  assert.equal(inv!.num(uses[0].amount), 100);
  const p = await db!.tone<any>(A.tenant.id, `SELECT used_count FROM promotions WHERE tenant_id=$1 AND code='HALF'`, [A.tenant.id]);
  assert.equal(p!.used_count, 1);
});

test('the cashier’s own discount is still measured on its own', { skip }, async () => {
  await clearPromos(A.tenant.id);
  await promo(A.tenant.id, { kind: 'percent', value: 50 });
  const settings = { pos: { max_discount_pct: 5 } };
  const limited = (p: string) => p === 'pos.sell' || p === 'pos.discount';
  await assert.rejects(
    () => sell(A.tenant.id, { lines: [{ variant_id: SUGAR, qty: 2 }], discount_amount: 50, payments: [{ method: 'cash', amount: 50 }] }, { settings, can: limited }),
    /above the 5% limit/,
  );
});

test('a used-up offer stops applying', { skip }, async () => {
  await clearPromos(A.tenant.id);
  await promo(A.tenant.id, { code: 'ONCE', kind: 'amount', value: 10, usage_limit: 1 });
  const first = await sell(A.tenant.id, { lines: [{ variant_id: SUGAR, qty: 1 }], payments: [{ method: 'cash', amount: 90 }] });
  assert.equal(inv!.num(first.total), 90);
  const second = await price(A.tenant.id, [{ variant_id: SUGAR, qty: 1 }]);
  assert.equal(second.promotions_total, 0);
});

test('voiding a sale gives the offer back to the next customer', { skip }, async () => {
  await clearPromos(A.tenant.id);
  await promo(A.tenant.id, { code: 'BACK', kind: 'amount', value: 10, usage_limit: 1 });
  const sale = await sell(A.tenant.id, { lines: [{ variant_id: SUGAR, qty: 1 }], payments: [{ method: 'cash', amount: 90 }] });
  await db!.withTenant(A.tenant.id, (c) => sales!.voidSale(c, ctx(A.tenant.id), sale.id, 'تجربة'));
  const p = await db!.tone<any>(A.tenant.id, `SELECT used_count FROM promotions WHERE tenant_id=$1 AND code='BACK'`, [A.tenant.id]);
  assert.equal(p!.used_count, 0);
  const left = await db!.tq<any>(A.tenant.id, `SELECT 1 FROM promotion_redemptions WHERE tenant_id=$1 AND sale_id=$2`, [A.tenant.id, sale.id]);
  assert.equal(left.length, 0);
  assert.equal((await price(A.tenant.id, [{ variant_id: SUGAR, qty: 1 }])).promotions_total, 10);
});

test('an offer and a price list meet on the same line without eating each other', { skip }, async () => {
  await clearPromos(A.tenant.id);
  await promo(A.tenant.id, { kind: 'percent', value: 10 });
  const list = await priceList(A.tenant.id, 'W4', { items: [{ variant_id: SOAP, min_qty: 1, price: 20 }] });
  const id = await customer(A.tenant.id, 'محل الوفاء', { kind: 'wholesale', price_list_id: list });
  const cart = await price(A.tenant.id, [{ variant_id: SOAP, qty: 1 }], { customer_id: id });
  assert.equal(cart.lines[0].unit_price, 20, 'the list sets the price');
  assert.equal(cart.promotions_total, 2, 'the offer comes off that price, not off the shelf price');
  assert.equal(cart.total, 18);
});

test('the engine decides nothing on its own with no offers loaded', { skip }, async () => {
  const res = promos!.applyPromotions([{ variant_id: 'v', product_id: 'p', category_id: null, parent_category_id: null, brand_id: null, qty: 2, amount: 100 }], []);
  assert.equal(res.total, 0);
  assert.equal(res.hits.length, 0);
});

/* ---------------------------------------------------------------- an order keeps the deal it was placed with */

test('a driver hands over an order with an offer on it, at the price agreed, without any discount permission', { skip }, async () => {
  const ord = require('../src/modules/orders/orders') as typeof import('../src/modules/orders/orders');
  await clearPromos(A.tenant.id);
  for (const m of ['online_store', 'pickup']) {
    await db!.pq(`INSERT INTO tenant_modules(tenant_id, module, enabled) VALUES ($1,$2,true) ON CONFLICT (tenant_id, module) DO UPDATE SET enabled=true`, [A.tenant.id, m]);
  }
  const mods = new Set([...MODULES, 'online_store', 'pickup']);
  const octx = (can: (p: string) => boolean) => ({
    tenantId: A.tenant.id, actor: { type: 'user' as const, id: userA, label: 'staff' }, who: { type: 'user' as const, id: userA, label: 'staff' },
    userId: userA, userLabel: 'staff', settings: {}, timezone: TZ, modules: mods, inv: inv!.invSettings({}), can,
  });
  await promo(A.tenant.id, { code: 'HALFSOAP', kind: 'percent', value: 50, scope: 'variant', scope_ids: [SOAP] });
  const cust = await customer(A.tenant.id, 'عميلة الطلب');
  const placed = await db!.withTenant(A.tenant.id, (c) => ord.placeOrder(c, octx(() => true), { type: 'pickup', branch_id: BRANCH, customer_id: cust, phone: '01000000456', lines: [{ variant_id: SOAP, qty: 2 }] }));
  assert.equal(inv!.num(placed.total), 30, 'half off 60, worked out when the order was placed');
  await db!.withTenant(A.tenant.id, (c) => ord.moveOrder(c, octx(() => true), placed.id, 'confirmed'));
  await db!.withTenant(A.tenant.id, (c) => ord.moveOrder(c, octx(() => true), placed.id, 'ready'));

  // the offer ends before the customer arrives — the order still keeps its deal
  await db!.pq(`UPDATE promotions SET status='paused' WHERE tenant_id=$1 AND code='HALFSOAP'`, [A.tenant.id]);
  const driver = (p: string) => p === 'order.view' || p === 'delivery.perform';
  const out = await db!.withTenant(A.tenant.id, (c) => ord.completeOrder(c, octx(driver), placed.id, { payments: [{ method: 'cash', amount: 30 }] }));
  assert.equal(out.order.status, 'completed');
  assert.equal(inv!.num(out.sale.total), 30, 'the invoice is the order, to the piastre');
  const uses = await db!.tq<any>(A.tenant.id, `SELECT order_id, sale_id FROM promotion_redemptions WHERE tenant_id=$1 AND promotion_id=(SELECT id FROM promotions WHERE tenant_id=$1 AND code='HALFSOAP')`, [A.tenant.id]);
  assert.equal(uses.length, 1, 'the offer was used once — when the order was placed — not a second time at the door');
  assert.equal(uses[0].order_id, placed.id);
});

test('cancelling an order gives its offer back', { skip }, async () => {
  const ord = require('../src/modules/orders/orders') as typeof import('../src/modules/orders/orders');
  await clearPromos(A.tenant.id);
  const mods = new Set([...MODULES, 'online_store', 'pickup']);
  const octx = {
    tenantId: A.tenant.id, actor: { type: 'user' as const, id: userA, label: 'staff' }, who: { type: 'user' as const, id: userA, label: 'staff' },
    userId: userA, userLabel: 'staff', settings: {}, timezone: TZ, modules: mods, inv: inv!.invSettings({}), can: () => true,
  };
  await promo(A.tenant.id, { code: 'ONEORDER', kind: 'amount', value: 5, usage_limit: 1 });
  const placed = await db!.withTenant(A.tenant.id, (c) => ord.placeOrder(c, octx, { type: 'pickup', branch_id: BRANCH, customer_label: 'زبون', phone: '01000000123', lines: [{ variant_id: SOAP, qty: 1 }] }));
  assert.equal(inv!.num(placed.total), 25);
  assert.equal((await db!.tone<any>(A.tenant.id, `SELECT used_count FROM promotions WHERE tenant_id=$1 AND code='ONEORDER'`, [A.tenant.id]))!.used_count, 1);
  await db!.withTenant(A.tenant.id, (c) => ord.cancelOrder(c, octx, placed.id, 'العميل لغى'));
  assert.equal((await db!.tone<any>(A.tenant.id, `SELECT used_count FROM promotions WHERE tenant_id=$1 AND code='ONEORDER'`, [A.tenant.id]))!.used_count, 0);
});
