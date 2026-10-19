/**
 * Suppliers and purchasing against a real PostgreSQL (TEST_DATABASE_URL = trendora_cloud_test, wiped here): the
 * account a shop keeps with the people it buys from, the life of a purchase order from draft to received, the
 * door the supplier answers it through, and what a short delivery leaves behind.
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
const crypto = url ? require('../src/platform/crypto') as typeof import('../src/platform/crypto') : null;
const msg = url ? require('../src/modules/messaging/service') as typeof import('../src/modules/messaging/service') : null;
const provider = url ? require('../src/modules/messaging/provider') as typeof import('../src/modules/messaging/provider') : null;
const supply = url ? require('../src/modules/supply/service') as typeof import('../src/modules/supply/service') : null;
const buy = url ? require('../src/modules/supply/purchasing') as typeof import('../src/modules/supply/purchasing') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const platformActor = { type: 'platform' as const, id: null, label: 'test' };
const MODULES = new Set(['catalog', 'inventory', 'warehouses', 'batches_expiry', 'pos', 'crm', 'whatsapp', 'suppliers', 'purchasing']);
let A: any, B: any, userA: string, WH: string, BRANCH: string, piece: string;
let SUGAR: string, TEA: string, MILK: string;

const catCtx = (tenantId: string, userId: string) => ({ tenantId, userId, modules: MODULES, canPrice: true, canCost: true, settings: {}, actor: { type: 'user' as const, id: userId, label: 'owner' } });
const ctx = (tenantId: string) => ({
  tenantId, actor: { type: 'user' as const, id: userA, label: 'buyer' }, userId: userA, userLabel: 'إبراهيم',
  modules: MODULES, inv: inv!.invSettings({}),
} as any);

async function product(tenantId: string, name: string, price: number, over: any = {}): Promise<string> {
  return db!.withTenant(tenantId, async (c) => {
    const id = await cat!.writeProduct(c, catCtx(tenantId, userA) as any, {
      kind: 'product', name, base_unit_id: piece, track_inventory: true, sold_by_weight: false,
      track_expiry: !!over.track_expiry, serial_kind: 'none', status: 'active', variants: [{ price, cost: over.cost ?? price * 0.6 }],
    } as any);
    return (await db!.row<any>(c, `SELECT id FROM product_variants WHERE tenant_id=$1 AND product_id=$2 AND is_default`, [tenantId, id]))!.id as string;
  });
}
async function supplier(tenantId: string, name: string, over: any = {}): Promise<any> {
  return db!.withTenant(tenantId, async (c) => {
    const code = await supply!.nextSupplierCode(c, tenantId);
    const r = await c.query(`INSERT INTO suppliers(tenant_id, code, name, phone, terms, credit_days) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [tenantId, code, name, 'phone' in over ? over.phone : '01000000009', over.terms || 'credit', over.credit_days ?? 30]);
    return r.rows[0];
  });
}
const onHand = async (tenantId: string, variantId: string) =>
  inv!.num((await db!.tone<any>(tenantId, `SELECT coalesce(sum(on_hand),0) AS n FROM stock_levels WHERE tenant_id=$1 AND variant_id=$2`, [tenantId, variantId]))!.n);
const poRow = (tenantId: string, id: string) => db!.tone<any>(tenantId, `SELECT * FROM purchase_orders WHERE tenant_id=$1 AND id=$2`, [tenantId, id]);
const poLines = (tenantId: string, id: string) => db!.tq<any>(tenantId, `SELECT * FROM purchase_order_lines WHERE tenant_id=$1 AND purchase_order_id=$2 ORDER BY sort`, [tenantId, id]);

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'trendora_cloud_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  A = await plat!.createStore({ template: 'GROCERY', name: 'بقالة المشتريات', slug: 'sup-a', owner: { name: 'A', username: 'owner' }, branch: { name: 'الفرع الرئيسي' } }, platformActor);
  B = await plat!.createStore({ template: 'GROCERY', name: 'بقالة تانية', slug: 'sup-b', owner: { name: 'B', username: 'owner' }, branch: { name: 'الفرع الرئيسي' } }, platformActor);
  const a = await db.withTenant(A.tenant.id, async (c) => ({
    user: (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id,
    wh: (await c.query(`SELECT id FROM warehouses WHERE tenant_id=$1`, [A.tenant.id])).rows[0].id,
    branch: (await c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [A.tenant.id])).rows[0].id,
    piece: (await c.query(`SELECT id FROM units WHERE code='piece' AND tenant_id=$1`, [A.tenant.id])).rows[0].id,
  }));
  userA = a.user; WH = a.wh; BRANCH = a.branch; piece = a.piece;
  SUGAR = await product(A.tenant.id, 'سكر ١ كجم', 100, { cost: 60 });
  TEA = await product(A.tenant.id, 'شاي', 50, { cost: 30 });
  MILK = await product(A.tenant.id, 'لبن', 40, { cost: 25, track_expiry: true });
  for (const t of [A.tenant.id, B.tenant.id]) {
    for (const m of ['suppliers', 'purchasing', 'batches_expiry', 'whatsapp']) {
      await db.pq(`INSERT INTO tenant_modules(tenant_id, module, enabled) VALUES ($1,$2,true) ON CONFLICT (tenant_id, module) DO UPDATE SET enabled=true`, [t, m]);
    }
    await db.withTenant(t, async (c) => {
      await c.query(`INSERT INTO wa_connections(tenant_id, base_url, api_key_enc, api_key_hint, webhook_secret, status, sandbox)
        VALUES ($1,'http://wa.invalid','v1.x.y.z','sk_test_…aaaa','whsec','connected',true) ON CONFLICT (tenant_id) DO NOTHING`, [t]);
      await msg!.ensureTemplates(c, t);
    });
  }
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

/* ---------------------------------------------------------------- the account */

test('a supplier ledger explains its balance line by line', { skip }, async () => {
  const s = await supplier(A.tenant.id, 'شركة النيل');
  assert.match(s.code, /^SUP-\d{6}$/);
  await db!.withTenant(A.tenant.id, async (c) => {
    await supply!.moveSupplierBalance(c, ctx(A.tenant.id), s.id, { kind: 'opening', amount: 500, note: 'رصيد افتتاحي' });
    await supply!.moveSupplierBalance(c, ctx(A.tenant.id), s.id, { kind: 'payment', amount: -200, method: 'cash', note: 'سداد' });
  });
  const rows = await db!.tq<any>(A.tenant.id, `SELECT kind, amount, balance_after FROM supplier_ledger WHERE tenant_id=$1 AND supplier_id=$2 ORDER BY id`, [A.tenant.id, s.id]);
  assert.deepEqual(rows.map((r) => [r.kind, inv!.num(r.amount), inv!.num(r.balance_after)]), [['opening', 500, 500], ['payment', -200, 300]]);
  const now = await db!.tone<any>(A.tenant.id, `SELECT balance FROM suppliers WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, s.id]);
  assert.equal(inv!.num(now!.balance), 300, 'the column is the sum of the rows');
});

test('the supplier ledger cannot be edited or deleted', { skip }, async () => {
  const s = await supplier(A.tenant.id, 'مورد الدفتر');
  await db!.withTenant(A.tenant.id, (c) => supply!.moveSupplierBalance(c, ctx(A.tenant.id), s.id, { kind: 'opening', amount: 100 }));
  await assert.rejects(() => db!.pq(`UPDATE supplier_ledger SET amount = 1 WHERE supplier_id=$1`, [s.id]), /append-only|immutable|not allowed|cannot/i);
  await assert.rejects(() => db!.pq(`DELETE FROM supplier_ledger WHERE supplier_id=$1`, [s.id]), /append-only|immutable|not allowed|cannot/i);
});

/* ---------------------------------------------------------------- writing an order */

test('a draft adds up its own total, and refuses the same item twice', { skip }, async () => {
  const s = await supplier(A.tenant.id, 'مورد المسودة');
  const po = await db!.withTenant(A.tenant.id, (c) => buy!.createPo(c, ctx(A.tenant.id), {
    supplier_id: s.id, warehouse_id: WH, expected_on: '2026-10-01', note: 'محتاجينها الصبح',
    lines: [{ variant_id: SUGAR, qty: 20, unit_cost: 55 }, { variant_id: TEA, qty: 10, unit_cost: 28 }],
  }));
  const saved = await poRow(A.tenant.id, po.id);
  assert.match(saved!.code, /^PO-\d{6}$/);
  assert.equal(saved!.status, 'draft');
  assert.equal(inv!.num(saved!.total), 20 * 55 + 10 * 28);
  assert.equal(saved!.lines_count, 2);
  await assert.rejects(
    () => db!.withTenant(A.tenant.id, (c) => buy!.savePoLines(c, ctx(A.tenant.id), po.id, [{ variant_id: SUGAR, qty: 1 }, { variant_id: SUGAR, qty: 2 }])),
    /The same item twice/,
  );
});

test('a line with no cost takes what this supplier last charged', { skip }, async () => {
  const s = await supplier(A.tenant.id, 'مورد بسعر معروف');
  await db!.pq(`INSERT INTO supplier_products(tenant_id, supplier_id, variant_id, product_id, supplier_sku, cost)
                SELECT $1,$2,$3,product_id,'SK-9',44 FROM product_variants WHERE tenant_id=$1 AND id=$3`, [A.tenant.id, s.id, SUGAR]);
  const po = await db!.withTenant(A.tenant.id, (c) => buy!.createPo(c, ctx(A.tenant.id), { supplier_id: s.id, warehouse_id: WH, lines: [{ variant_id: SUGAR, qty: 2 }] }));
  const [l] = await poLines(A.tenant.id, po.id);
  assert.equal(inv!.num(l.unit_cost), 44);
  assert.equal(l.supplier_sku, 'SK-9');
});

/* ---------------------------------------------------------------- the supplier's door */

test('sending stores only the hash of the link, and the link opens exactly one order', { skip }, async () => {
  const s = await supplier(A.tenant.id, 'مورد اللينك');
  const po = await db!.withTenant(A.tenant.id, (c) => buy!.createPo(c, ctx(A.tenant.id), { supplier_id: s.id, warehouse_id: WH, lines: [{ variant_id: TEA, qty: 5, unit_cost: 30 }] }));
  const sent = await db!.withTenant(A.tenant.id, (c) => buy!.sendPo(c, ctx(A.tenant.id), po.id));
  const token = sent.link.split('/po/')[1];
  assert.ok(token && token.length > 20);
  const saved = await poRow(A.tenant.id, po.id);
  assert.equal(saved!.status, 'sent');
  assert.ok(saved!.sent_at);
  assert.equal(saved!.portal_token_hash, crypto!.sha256(token), 'the hash is what is kept');
  const raw = await db!.pq<any>(`SELECT 1 FROM purchase_orders WHERE portal_token_hash = $1`, [token]);
  assert.equal(raw.length, 0, 'the key itself is nowhere in the table');
  const found = await db!.pone<any>(`SELECT id, tenant_id FROM purchase_orders WHERE portal_token_hash = $1`, [crypto!.sha256(token)]);
  assert.equal(found!.id, po.id);
  assert.equal(found!.tenant_id, A.tenant.id);
  assert.equal((await db!.pq<any>(`SELECT 1 FROM purchase_orders WHERE portal_token_hash = $1`, [crypto!.sha256('not-the-token')])).length, 0);
  assert.equal(sent.messaged, true, 'the supplier has a number, so the order went out on WhatsApp');
  const out = await db!.tq<any>(A.tenant.id, `SELECT event, to_phone, body FROM message_outbox WHERE tenant_id=$1 AND doc_id=$2`, [A.tenant.id, po.id]);
  assert.equal(out.length, 1);
  assert.equal(out[0].event, 'purchase_order');
  assert.ok(out[0].body.includes(sent.link), 'the message carries the link');
});

test('a supplier with no number gets no message, and the shop still gets the link', { skip }, async () => {
  const s = await supplier(A.tenant.id, 'مورد بدون رقم', { phone: null });
  const po = await db!.withTenant(A.tenant.id, (c) => buy!.createPo(c, ctx(A.tenant.id), { supplier_id: s.id, warehouse_id: WH, lines: [{ variant_id: TEA, qty: 1, unit_cost: 30 }] }));
  const sent = await db!.withTenant(A.tenant.id, (c) => buy!.sendPo(c, ctx(A.tenant.id), po.id));
  assert.equal(sent.messaged, false);
  assert.ok(sent.link.includes('/po/'));
  assert.equal((await poRow(A.tenant.id, po.id))!.status, 'sent');
});

test('an answer keeps the supplier’s numbers beside the shop’s, never over them', { skip }, async () => {
  const s = await supplier(A.tenant.id, 'مورد الرد');
  const po = await db!.withTenant(A.tenant.id, (c) => buy!.createPo(c, ctx(A.tenant.id), {
    supplier_id: s.id, warehouse_id: WH, lines: [{ variant_id: SUGAR, qty: 20, unit_cost: 50 }, { variant_id: TEA, qty: 10, unit_cost: 30 }],
  }));
  await db!.withTenant(A.tenant.id, (c) => buy!.sendPo(c, ctx(A.tenant.id), po.id));
  const lines = await poLines(A.tenant.id, po.id);
  const sugarLine = lines.find((l) => l.variant_id === SUGAR)!;
  const teaLine = lines.find((l) => l.variant_id === TEA)!;
  await db!.withTenant(A.tenant.id, (c) => buy!.answerPo(c, A.tenant.id, po.id, {
    action: 'amend', note: 'الشاي خلص عندي', lines: [{ id: sugarLine.id, qty_confirmed: 12 }],
  }, { label: 'محمود', ip: '10.0.0.9' }));
  const after = await poRow(A.tenant.id, po.id);
  assert.equal(after!.status, 'confirmed');
  assert.equal(after!.supplier_note, 'الشاي خلص عندي');
  assert.ok(after!.responded_at);
  assert.equal(inv!.num(after!.total), 20 * 50 + 10 * 30, 'what was asked for does not change');
  assert.equal(inv!.num(after!.confirmed_total), 12 * 50, 'what was promised is its own number');
  const next = await poLines(A.tenant.id, po.id);
  assert.equal(inv!.num(next.find((l) => l.id === sugarLine.id)!.qty), 20);
  assert.equal(inv!.num(next.find((l) => l.id === sugarLine.id)!.qty_confirmed), 12);
  assert.equal(inv!.num(next.find((l) => l.id === teaLine.id)!.qty_confirmed), 0, 'a line they did not mention is a line they did not promise');
  const events = await db!.tq<any>(A.tenant.id, `SELECT status, source, actor_label, ip FROM purchase_order_events WHERE tenant_id=$1 AND purchase_order_id=$2 ORDER BY id`, [A.tenant.id, po.id]);
  const answer = events.find((e) => e.source === 'supplier');
  assert.equal(answer.status, 'confirmed');
  assert.equal(answer.actor_label, 'محمود');
  assert.equal(answer.ip, '10.0.0.9');
});

test('a supplier cannot promise more than was asked for, and a no is a no', { skip }, async () => {
  const s = await supplier(A.tenant.id, 'مورد الاعتذار');
  const po = await db!.withTenant(A.tenant.id, (c) => buy!.createPo(c, ctx(A.tenant.id), { supplier_id: s.id, warehouse_id: WH, lines: [{ variant_id: TEA, qty: 5, unit_cost: 30 }] }));
  await db!.withTenant(A.tenant.id, (c) => buy!.sendPo(c, ctx(A.tenant.id), po.id));
  const [l] = await poLines(A.tenant.id, po.id);
  await assert.rejects(
    () => db!.withTenant(A.tenant.id, (c) => buy!.answerPo(c, A.tenant.id, po.id, { action: 'amend', lines: [{ id: l.id, qty_confirmed: 50 }] }, { label: 'x' })),
    /More than was asked for/,
  );
  await db!.withTenant(A.tenant.id, (c) => buy!.answerPo(c, A.tenant.id, po.id, { action: 'decline', note: 'مش متوفر' }, { label: 'x' }));
  const after = await poRow(A.tenant.id, po.id);
  assert.equal(after!.status, 'declined');
  assert.equal(inv!.num(after!.confirmed_total), 0);
});

test('the order’s trail cannot be rewritten', { skip }, async () => {
  const s = await supplier(A.tenant.id, 'مورد السجل');
  const po = await db!.withTenant(A.tenant.id, (c) => buy!.createPo(c, ctx(A.tenant.id), { supplier_id: s.id, warehouse_id: WH, lines: [{ variant_id: TEA, qty: 1, unit_cost: 30 }] }));
  await assert.rejects(() => db!.pq(`UPDATE purchase_order_events SET note='x' WHERE purchase_order_id=$1`, [po.id]), /append-only|immutable|not allowed|cannot/i);
});

/* ---------------------------------------------------------------- the goods arriving */

test('receiving puts the goods on the shelf and the money on the account', { skip }, async () => {
  const s = await supplier(A.tenant.id, 'مورد الاستلام');
  const before = await onHand(A.tenant.id, SUGAR);
  const po = await db!.withTenant(A.tenant.id, (c) => buy!.createPo(c, ctx(A.tenant.id), {
    supplier_id: s.id, warehouse_id: WH, lines: [{ variant_id: SUGAR, qty: 10, unit_cost: 50 }, { variant_id: TEA, qty: 4, unit_cost: 25 }],
  }));
  await db!.withTenant(A.tenant.id, (c) => buy!.sendPo(c, ctx(A.tenant.id), po.id));
  await db!.withTenant(A.tenant.id, (c) => buy!.answerPo(c, A.tenant.id, po.id, { action: 'confirm' }, { label: 'x' }));
  const lines = await poLines(A.tenant.id, po.id);
  const sugarLine = lines.find((l) => l.variant_id === SUGAR)!;
  const teaLine = lines.find((l) => l.variant_id === TEA)!;

  // half of it turns up first
  const first = await db!.withTenant(A.tenant.id, (c) => buy!.receivePo(c, ctx(A.tenant.id), po.id, {
    lines: [{ line_id: sugarLine.id, qty: 6 }], reference: 'INV-7741',
  }));
  assert.equal(first.value, 300);
  assert.equal((await poRow(A.tenant.id, po.id))!.status, 'receiving');
  assert.equal(await onHand(A.tenant.id, SUGAR), before + 6);
  const bill = await db!.tone<any>(A.tenant.id, `SELECT kind, amount, balance_after, reference FROM supplier_ledger WHERE tenant_id=$1 AND supplier_id=$2 ORDER BY id DESC LIMIT 1`, [A.tenant.id, s.id]);
  assert.equal(bill!.kind, 'bill');
  assert.equal(inv!.num(bill!.amount), 300);
  assert.equal(bill!.reference, 'INV-7741');

  // then the rest, at the price actually charged on the day
  const rest = await db!.withTenant(A.tenant.id, (c) => buy!.receivePo(c, ctx(A.tenant.id), po.id, {
    lines: [{ line_id: sugarLine.id, qty: 4, unit_cost: 52 }, { line_id: teaLine.id, qty: 4 }],
  }));
  assert.equal(rest.value, 4 * 52 + 4 * 25);
  const done = await poRow(A.tenant.id, po.id);
  assert.equal(done!.status, 'received');
  assert.ok(done!.received_at);
  assert.equal(await onHand(A.tenant.id, SUGAR), before + 10);
  const sup = await db!.tone<any>(A.tenant.id, `SELECT balance, orders_count, total_purchased FROM suppliers WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, s.id]);
  assert.equal(inv!.num(sup!.balance), 300 + 4 * 52 + 4 * 25);
  assert.equal(sup!.orders_count, 1);
  // the ledger wrote what this supplier really charges, so the next order starts from the truth
  const known = await db!.tone<any>(A.tenant.id, `SELECT last_cost FROM supplier_products WHERE tenant_id=$1 AND supplier_id=$2 AND variant_id=$3`, [A.tenant.id, s.id, SUGAR]);
  assert.equal(inv!.num(known!.last_cost), 52);
  // and the stock ledger says where it came from
  const move = await db!.tone<any>(A.tenant.id, `SELECT reason, doc_type, doc_code FROM stock_moves WHERE tenant_id=$1 AND doc_id=$2 ORDER BY id DESC LIMIT 1`, [A.tenant.id, po.id]);
  assert.equal(move!.reason, 'purchase');
  assert.equal(move!.doc_type, 'purchase');
  assert.equal(move!.doc_code, done!.code);
});

test('more than was ordered is refused, with the number that is actually left', { skip }, async () => {
  const s = await supplier(A.tenant.id, 'مورد الزيادة');
  const po = await db!.withTenant(A.tenant.id, (c) => buy!.createPo(c, ctx(A.tenant.id), { supplier_id: s.id, warehouse_id: WH, lines: [{ variant_id: TEA, qty: 5, unit_cost: 25 }] }));
  await db!.withTenant(A.tenant.id, (c) => buy!.sendPo(c, ctx(A.tenant.id), po.id));
  const [l] = await poLines(A.tenant.id, po.id);
  await assert.rejects(
    () => db!.withTenant(A.tenant.id, (c) => buy!.receivePo(c, ctx(A.tenant.id), po.id, { lines: [{ line_id: l.id, qty: 9 }] })),
    /More than the order asked for/,
  );
});

test('an item tracked by expiry needs its batch before it may be received', { skip }, async () => {
  const s = await supplier(A.tenant.id, 'مورد اللبن');
  const po = await db!.withTenant(A.tenant.id, (c) => buy!.createPo(c, ctx(A.tenant.id), { supplier_id: s.id, warehouse_id: WH, lines: [{ variant_id: MILK, qty: 6, unit_cost: 22 }] }));
  await db!.withTenant(A.tenant.id, (c) => buy!.sendPo(c, ctx(A.tenant.id), po.id));
  const [l] = await poLines(A.tenant.id, po.id);
  await assert.rejects(
    () => db!.withTenant(A.tenant.id, (c) => buy!.receivePo(c, ctx(A.tenant.id), po.id, { lines: [{ line_id: l.id, qty: 6 }] })),
    /Batch or expiry date required/,
  );
  await db!.withTenant(A.tenant.id, (c) => buy!.receivePo(c, ctx(A.tenant.id), po.id, { lines: [{ line_id: l.id, qty: 6, batch_no: 'L-22', expires_on: '2027-01-01' }] }));
  const batch = await db!.tone<any>(A.tenant.id, `SELECT batch_no, qty FROM stock_batches WHERE tenant_id=$1 AND variant_id=$2`, [A.tenant.id, MILK]);
  assert.equal(batch!.batch_no, 'L-22');
  assert.equal(inv!.num(batch!.qty), 6);
});

test('an order with goods in it is closed, not cancelled', { skip }, async () => {
  const s = await supplier(A.tenant.id, 'مورد القفل');
  const po = await db!.withTenant(A.tenant.id, (c) => buy!.createPo(c, ctx(A.tenant.id), { supplier_id: s.id, warehouse_id: WH, lines: [{ variant_id: TEA, qty: 10, unit_cost: 25 }] }));
  await db!.withTenant(A.tenant.id, (c) => buy!.sendPo(c, ctx(A.tenant.id), po.id));
  const [l] = await poLines(A.tenant.id, po.id);
  await db!.withTenant(A.tenant.id, (c) => buy!.receivePo(c, ctx(A.tenant.id), po.id, { lines: [{ line_id: l.id, qty: 4 }] }));
  await assert.rejects(() => db!.withTenant(A.tenant.id, (c) => buy!.cancelPo(c, ctx(A.tenant.id), po.id, 'غيّرنا رأينا')), /Part of it already arrived/);
  await db!.withTenant(A.tenant.id, (c) => buy!.closePo(c, ctx(A.tenant.id), po.id, 'الباقي مش جاي'));
  const done = await poRow(A.tenant.id, po.id);
  assert.equal(done!.status, 'closed');
  assert.equal(done!.portal_token_hash, null, 'the door is shut behind it');
  assert.equal(inv!.num(done!.received_total), 100);
});

test('a draft nobody has seen can simply be cancelled', { skip }, async () => {
  const s = await supplier(A.tenant.id, 'مورد الإلغاء');
  const po = await db!.withTenant(A.tenant.id, (c) => buy!.createPo(c, ctx(A.tenant.id), { supplier_id: s.id, warehouse_id: WH, lines: [{ variant_id: TEA, qty: 3, unit_cost: 25 }] }));
  await db!.withTenant(A.tenant.id, (c) => buy!.cancelPo(c, ctx(A.tenant.id), po.id, 'مش محتاجينه'));
  assert.equal((await poRow(A.tenant.id, po.id))!.status, 'cancelled');
});

test('an order that has been sent is no longer editable', { skip }, async () => {
  const s = await supplier(A.tenant.id, 'مورد التعديل');
  const po = await db!.withTenant(A.tenant.id, (c) => buy!.createPo(c, ctx(A.tenant.id), { supplier_id: s.id, warehouse_id: WH, lines: [{ variant_id: TEA, qty: 3, unit_cost: 25 }] }));
  await db!.withTenant(A.tenant.id, (c) => buy!.sendPo(c, ctx(A.tenant.id), po.id));
  await assert.rejects(
    () => db!.withTenant(A.tenant.id, (c) => buy!.savePoLines(c, ctx(A.tenant.id), po.id, [{ variant_id: TEA, qty: 99 }])),
    /Purchase order is sent/,
  );
});

/* ---------------------------------------------------------------- what to order */

test('what has fallen to its reorder point, and who we buy it from', { skip }, async () => {
  const s = await supplier(A.tenant.id, 'المورد المفضّل');
  await db!.pq(`INSERT INTO supplier_products(tenant_id, supplier_id, variant_id, product_id, cost, is_preferred)
                SELECT $1,$2,$3,product_id,27,true FROM product_variants WHERE tenant_id=$1 AND id=$3`, [A.tenant.id, s.id, TEA]);
  await db!.pq(`UPDATE stock_levels SET reorder_point=200, reorder_qty=50 WHERE tenant_id=$1 AND variant_id=$2`, [A.tenant.id, TEA]);
  const out = await db!.withTenant(A.tenant.id, (c) => supply!.suggestions(c, A.tenant.id, { warehouseId: WH }));
  const tea = out.find((x) => x.variant_id === TEA);
  assert.ok(tea, 'the tea is short');
  assert.equal(tea!.supplier_id, s.id);
  assert.equal(tea!.suggested, 50);
  assert.equal(tea!.cost, 27);
});

/* ---------------------------------------------------------------- isolation */

test('one store never sees another store’s suppliers or orders', { skip }, async () => {
  const s = await supplier(A.tenant.id, 'مورد سري');
  const po = await db!.withTenant(A.tenant.id, (c) => buy!.createPo(c, ctx(A.tenant.id), { supplier_id: s.id, warehouse_id: WH, lines: [{ variant_id: TEA, qty: 1, unit_cost: 25 }] }));
  assert.equal((await db!.tq<any>(B.tenant.id, `SELECT 1 FROM suppliers WHERE id=$1`, [s.id])).length, 0);
  assert.equal((await db!.tq<any>(B.tenant.id, `SELECT 1 FROM purchase_orders WHERE id=$1`, [po.id])).length, 0);
  assert.equal((await db!.tq<any>(B.tenant.id, `SELECT 1 FROM supplier_ledger WHERE supplier_id=$1`, [s.id])).length, 0);
  // and a purchase order of B's can never point at A's supplier
  const bWh = (await db!.tq<any>(B.tenant.id, `SELECT id FROM warehouses WHERE tenant_id=$1`, [B.tenant.id]))[0].id;
  await assert.rejects(
    () => db!.withTenant(B.tenant.id, (c) => buy!.createPo(c, { ...ctx(B.tenant.id), tenantId: B.tenant.id }, { supplier_id: s.id, warehouse_id: bWh, lines: [{ variant_id: TEA, qty: 1 }] })),
    /not found/i,
  );
});
