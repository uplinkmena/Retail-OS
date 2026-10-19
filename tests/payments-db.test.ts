/**
 * Money that arrives before the goods do, against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * The claims: an intent is never money until a person at the shop says so; tapping twice makes one
 * request, not two; a confirmed transfer settles into the invoice at handover as a transfer payment the
 * drawer never sees, and the customer is not asked to pay again; a rejected one can be resubmitted; and a
 * promise nobody kept expires by itself.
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
const ord = url ? require('../src/modules/orders/orders') as typeof import('../src/modules/orders/orders') : null;
const pay = url ? require('../src/modules/payments/service') as typeof import('../src/modules/payments/service') : null;
const msg = url ? require('../src/modules/messaging/service') as typeof import('../src/modules/messaging/service') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const platformActor = { type: 'platform' as const, id: null, label: 'test' };
const MODULES = new Set(['catalog', 'inventory', 'pos', 'cash_register', 'crm', 'online_store', 'pickup', 'online_payments', 'whatsapp']);
let A: any, userA: string, WH: string, BRANCH: string, piece: string, cust: string, variant: string;
const SETTINGS = { payments: { enabled: true, expire_hours: 24, allow_orders: true, allow_deposits: true, allow_installments: false, methods: [{ key: 'instapay', label: 'إنستا باي', account: 'shop@instapay', instructions: 'اكتب رقم الطلب في الملاحظة', enabled: true }] } };

const catCtx = (tenantId: string) => ({ tenantId, userId: userA, modules: MODULES, canPrice: true, canCost: true, settings: {}, actor: { type: 'user' as const, id: userA, label: 'owner' } });
const invCtx = (tenantId: string) => ({ tenantId, actor: { type: 'user' as const, id: null, label: 'tester' }, settings: inv!.invSettings({}) });
const ctx = (tenantId: string) => ({
  tenantId, actor: { type: 'user' as const, id: userA, label: 'owner' }, who: { type: 'user' as const, id: userA, label: 'منى' },
  userId: userA, userLabel: 'منى', settings: SETTINGS, timezone: 'Africa/Cairo', modules: MODULES, inv: inv!.invSettings({}), can: () => true,
} as any);
const settle = (tenantId: string): any => ({ actor: { type: 'user', id: userA, label: 'owner' }, userId: userA, userLabel: 'منى', appointment: null, instalment: { tenantId, actor: { type: 'user', id: userA, label: 'owner' }, userId: userA, userLabel: 'منى' } });
const customerWho = () => ({ type: 'customer' as const, id: cust, label: 'أحمد' });

async function placed(): Promise<any> {
  return db!.withTenant(A.tenant.id, (c) => ord!.placeOrder(c, ctx(A.tenant.id), { type: 'pickup', branch_id: BRANCH, customer_id: cust, lines: [{ variant_id: variant, qty: 2 }] } as any));
}
const intent = (kind: any, refId: string, methodKey = 'instapay') => db!.withTenant(A.tenant.id, (c) => pay!.createIntent(c, {
  tenantId: A.tenant.id, settings: SETTINGS, currency: 'EGP', kind, refId, methodKey, customerId: cust, who: customerWho(),
}));

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'trendora_cloud_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  A = await plat!.createStore({ template: 'GROCERY', name: 'بقالة الدفع', slug: 'pay-a', owner: { name: 'منى', username: 'owner' }, branch: { name: 'الفرع الرئيسي' } }, platformActor);
  const a = await db.withTenant(A.tenant.id, async (c) => ({
    user: (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id,
    wh: (await c.query(`SELECT id FROM warehouses WHERE tenant_id=$1`, [A.tenant.id])).rows[0].id,
    branch: (await c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [A.tenant.id])).rows[0].id,
    piece: (await c.query(`SELECT id FROM units WHERE code='piece' AND tenant_id=$1`, [A.tenant.id])).rows[0].id,
  }));
  userA = a.user; WH = a.wh; BRANCH = a.branch; piece = a.piece;
  for (const m of MODULES) await db.pq(`INSERT INTO tenant_modules(tenant_id, module, enabled) VALUES ($1,$2,true) ON CONFLICT (tenant_id, module) DO UPDATE SET enabled=true`, [A.tenant.id, m]);
  await db.withTenant(A.tenant.id, (c) => c.query(`INSERT INTO registers(tenant_id, branch_id, warehouse_id, code, name) VALUES ($1,$2,$3,'K1','كاشير ١')`, [A.tenant.id, BRANCH, WH]));
  // a connected carrier and the store's templates, so a decision can be told to the customer
  await db.withTenant(A.tenant.id, async (c) => {
    await c.query(`INSERT INTO wa_connections(tenant_id, base_url, api_key_enc, api_key_hint, webhook_secret, status, sandbox) VALUES ($1,'http://wa.invalid','v1.x.y.z','sk_test_…aaaa','whsec','connected',true) ON CONFLICT (tenant_id) DO NOTHING`, [A.tenant.id]);
    await msg!.ensureTemplates(c, A.tenant.id);
  });
  cust = (await db.withTenant(A.tenant.id, (c) => c.query(`INSERT INTO customers(tenant_id, code, name, phone) VALUES ($1,'CUS-000001','أحمد','+201000000001') RETURNING id`, [A.tenant.id]))).rows[0].id;
  variant = await db.withTenant(A.tenant.id, async (c) => {
    const id = await cat!.writeProduct(c, catCtx(A.tenant.id) as any, { kind: 'product', name: 'أرز', base_unit_id: piece, track_inventory: true, sold_by_weight: false, track_expiry: false, serial_kind: 'none', status: 'active', variants: [{ price: 60, cost: 40 }] } as any);
    return (await db!.row<any>(c, `SELECT id FROM product_variants WHERE tenant_id=$1 AND product_id=$2 AND is_default`, [A.tenant.id, id]))!.id as string;
  });
  await db.withTenant(A.tenant.id, async (c) => {
    const d = await docs!.createAdjustment(c, invCtx(A.tenant.id), { warehouse_id: WH, kind: 'receive', lines: [{ variant_id: variant, qty: 100, unit_cost: 40 }], created_by: userA }, { modules: MODULES });
    await docs!.postAdjustment(c, invCtx(A.tenant.id), d.id, { modules: MODULES, userId: userA });
  });
});
after(async () => { if (db) await db.pool.end(); });

test('a payment request is a promise for exactly what is owed, and tapping twice makes one', { skip }, async () => {
  const o = await placed();
  const i1 = await intent('order', o.id);
  assert.match(i1.code, /^PAY-\d{6}$/);
  assert.equal(Number(i1.amount), 120, 'two at sixty');
  assert.equal(i1.status, 'pending');
  assert.equal(i1.instructions.account, 'shop@instapay', 'what the customer was told is frozen on the row');
  const i2 = await intent('order', o.id);
  assert.equal(i2.id, i1.id, 'the second tap reuses the first');
  assert.equal((await db!.pone<any>(`SELECT paid, prepaid_amount FROM orders WHERE id=$1`, [o.id]))!.paid, false, 'a promise is not money');

  await assert.rejects(() => intent('order', o.id, 'bank'), /Unknown payment method/);
  await assert.rejects(() => db!.withTenant(A.tenant.id, (c) => pay!.createIntent(c, { tenantId: A.tenant.id, settings: { payments: { enabled: false } }, currency: 'EGP', kind: 'order', refId: o.id, methodKey: 'instapay', customerId: cust, who: customerWho() })), /off/);
});

test('the customer says they paid; only the shop can make it true, and then the handover asks for nothing more', { skip }, async () => {
  const o = await placed();
  const i = await intent('order', o.id);
  const sub = await db!.withTenant(A.tenant.id, (c) => pay!.submitIntent(c, { tenantId: A.tenant.id, id: i.id, customerId: cust, reference: 'IP-778899', who: customerWho() }));
  assert.equal(sub.status, 'submitted');
  assert.equal((await db!.pone<any>(`SELECT count(*)::int AS n FROM notifications WHERE tenant_id=$1 AND kind='payment_submitted'`, [A.tenant.id]))!.n, 1, 'the people who can confirm are told once');
  assert.equal((await db!.pone<any>(`SELECT paid FROM orders WHERE id=$1`, [o.id]))!.paid, false, 'still not money');

  const ok = await db!.withTenant(A.tenant.id, (c) => pay!.confirmIntent(c, A.tenant.id, i.id, settle(A.tenant.id), 'اتأكدت من البنك'));
  assert.equal(ok.status, 'confirmed');
  const row = await db!.pone<any>(`SELECT paid, prepaid_amount FROM orders WHERE id=$1`, [o.id]);
  assert.equal(row!.paid, true);
  assert.equal(Number(row!.prepaid_amount), 120);

  await db!.withTenant(A.tenant.id, (c) => ord!.moveOrder(c, ctx(A.tenant.id), o.id, 'confirmed' as any));
  await db!.withTenant(A.tenant.id, (c) => ord!.moveOrder(c, ctx(A.tenant.id), o.id, 'preparing' as any));
  await db!.withTenant(A.tenant.id, (c) => ord!.moveOrder(c, ctx(A.tenant.id), o.id, 'ready' as any));
  const done = await db!.withTenant(A.tenant.id, (c) => ord!.completeOrder(c, ctx(A.tenant.id), o.id, { payments: [], pickup_code: (o as any).pickup_code }));
  assert.equal(done.order.status, 'completed');
  const pays = await db!.pq<any>(`SELECT method, amount, reference FROM sale_payments WHERE tenant_id=$1 AND sale_id=$2`, [A.tenant.id, done.sale.id]);
  assert.equal(pays.length, 1);
  assert.equal(pays[0].method, 'transfer', 'a transfer, never cash: the drawer does not see it');
  assert.equal(Number(pays[0].amount), 120);
  assert.equal(pays[0].reference, i.code, 'named after the request, so the two can be matched later');

  const events = await db!.pq<any>(`SELECT kind FROM payment_events WHERE intent_id=$1 ORDER BY at`, [i.id]);
  assert.deepEqual(events.map((e) => e.kind), ['created', 'submitted', 'confirmed']);
  await assert.rejects(() => db!.pq(`DELETE FROM payment_events WHERE intent_id=$1`, [i.id]), /append/i);
});

test('a rejected transfer can be resubmitted, and a confirmed one cannot be touched', { skip }, async () => {
  const o = await placed();
  const i = await intent('order', o.id);
  await db!.withTenant(A.tenant.id, (c) => pay!.submitIntent(c, { tenantId: A.tenant.id, id: i.id, customerId: cust, reference: 'WRONG', who: customerWho() }));
  const rej = await db!.withTenant(A.tenant.id, (c) => pay!.rejectIntent(c, A.tenant.id, i.id, { actor: { type: 'user', id: userA, label: 'owner' }, userId: userA, userLabel: 'منى' }, 'مفيش تحويل بالرقم ده'));
  assert.equal(rej.status, 'rejected');
  assert.equal((await db!.pone<any>(`SELECT paid FROM orders WHERE id=$1`, [o.id]))!.paid, false);

  const again = await db!.withTenant(A.tenant.id, (c) => pay!.submitIntent(c, { tenantId: A.tenant.id, id: i.id, customerId: cust, reference: 'IP-1', who: customerWho() }));
  assert.equal(again.status, 'submitted', 'the same request, corrected — not a second one');
  await db!.withTenant(A.tenant.id, (c) => pay!.confirmIntent(c, A.tenant.id, i.id, settle(A.tenant.id)));
  await assert.rejects(() => db!.withTenant(A.tenant.id, (c) => pay!.submitIntent(c, { tenantId: A.tenant.id, id: i.id, customerId: cust, reference: 'X', who: customerWho() })), /Already confirmed/);
  await assert.rejects(() => db!.withTenant(A.tenant.id, (c) => pay!.rejectIntent(c, A.tenant.id, i.id, { actor: { type: 'user', id: userA, label: 'owner' }, userId: userA, userLabel: 'منى' }, 'x')), /confirmed/);
});

test('a promise nobody kept expires by itself, and another customer cannot see or use it', { skip }, async () => {
  const o = await placed();
  const i = await intent('order', o.id);
  await db!.pq(`UPDATE payment_intents SET expires_at = now() - interval '1 minute' WHERE id=$1`, [i.id]);
  const n = await db!.withTenant(A.tenant.id, (c) => pay!.expireIntents(c, A.tenant.id));
  assert.equal(n, 1);
  await assert.rejects(() => db!.withTenant(A.tenant.id, (c) => pay!.submitIntent(c, { tenantId: A.tenant.id, id: i.id, customerId: cust, reference: 'late', who: customerWho() })), /expired|closed/i);

  const other = (await db!.withTenant(A.tenant.id, (c) => c.query(`INSERT INTO customers(tenant_id, code, name, phone) VALUES ($1,'CUS-000002','سعيد','+201000000002') RETURNING id`, [A.tenant.id]))).rows[0].id;
  const o2 = await placed();
  await assert.rejects(() => db!.withTenant(A.tenant.id, (c) => pay!.createIntent(c, { tenantId: A.tenant.id, settings: SETTINGS, currency: 'EGP', kind: 'order', refId: o2.id, methodKey: 'instapay', customerId: other, who: { type: 'customer', id: other, label: 'سعيد' } })), /not found/i, 'somebody else’s order is nobody’s business');
});

test('the shop\u2019s decision is told to the customer on WhatsApp, once per decision', { skip }, async () => {
  const o = await placed();
  const i = await intent('order', o.id);
  await db!.withTenant(A.tenant.id, (c) => pay!.submitIntent(c, { tenantId: A.tenant.id, id: i.id, customerId: cust, reference: 'IP-5', who: customerWho() }));
  await db!.withTenant(A.tenant.id, (c) => pay!.rejectIntent(c, A.tenant.id, i.id, { actor: { type: 'user', id: userA, label: 'owner' }, userId: userA, userLabel: 'منى' }, 'الرقم غلط'));
  let out = await db!.pq<any>(`SELECT event, body FROM message_outbox WHERE tenant_id=$1 AND doc_id=$2 ORDER BY created_at`, [A.tenant.id, i.id]);
  assert.equal(out.length, 1);
  assert.equal(out[0].event, 'payment_rejected');
  assert.match(out[0].body, /الرقم غلط/, 'the reason the shop typed is what the customer reads');

  await db!.withTenant(A.tenant.id, (c) => pay!.submitIntent(c, { tenantId: A.tenant.id, id: i.id, customerId: cust, reference: 'IP-6', who: customerWho() }));
  await db!.withTenant(A.tenant.id, (c) => pay!.confirmIntent(c, A.tenant.id, i.id, settle(A.tenant.id)));
  out = await db!.pq<any>(`SELECT event, body FROM message_outbox WHERE tenant_id=$1 AND doc_id=$2 ORDER BY created_at`, [A.tenant.id, i.id]);
  assert.deepEqual(out.map((r) => r.event), ['payment_rejected', 'payment_confirmed']);
  assert.match(out[1].body, /IP-6/, 'and the confirmation names the reference that was accepted');
  assert.match(out[1].body, new RegExp(o.code), 'and the order it paid for');
});
