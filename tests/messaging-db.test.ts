/**
 * WhatsApp against a real PostgreSQL (TEST_DATABASE_URL = trendora_cloud_test, wiped here): filling a template,
 * writing a phone number, what a sale puts in the outbox, and what the dispatcher does with it when the
 * carrier answers well, badly, or not at all. The carrier itself is a stand-in — no message ever leaves.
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
const shifts = url ? require('../src/modules/pos/shifts') as typeof import('../src/modules/pos/shifts') : null;
const msg = url ? require('../src/modules/messaging/service') as typeof import('../src/modules/messaging/service') : null;
const outbox = url ? require('../src/modules/messaging/outbox') as typeof import('../src/modules/messaging/outbox') : null;
const report = url ? require('../src/modules/messaging/report') as typeof import('../src/modules/messaging/report') : null;
const provider = url ? require('../src/modules/messaging/provider') as typeof import('../src/modules/messaging/provider') : null;
const crypto = require('../src/platform/crypto') as typeof import('../src/platform/crypto');
const render = require('../src/modules/messaging/render') as typeof import('../src/modules/messaging/render');
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const platformActor = { type: 'platform' as const, id: null, label: 'test' };
const MODULES = new Set(['catalog', 'inventory', 'pos', 'cash_register', 'crm', 'credit_accounts', 'whatsapp', 'owner_daily_report']);
let A: any, B: any, userA: string, WH: string, REG: string, BRANCH: string, piece: string;

const catCtx = (tenantId: string, userId: string) => ({ tenantId, userId, modules: MODULES, canPrice: true, canCost: true, settings: {}, actor: { type: 'user' as const, id: userId, label: 'owner' } });
const invCtx = (tenantId: string) => ({ tenantId, actor: { type: 'user' as const, id: null, label: 'tester' }, settings: inv!.invSettings({}) });

function ctx(tenantId: string, over: any = {}) {
  const settings = over.settings ?? {};
  return {
    tenantId, actor: { type: 'user' as const, id: userA, label: 'cashier' }, userId: over.userId ?? userA, userLabel: 'منى',
    register: over.register === null ? null : { id: REG, branch_id: BRANCH, name: 'كاشير ١' }, branchId: BRANCH,
    warehouseId: WH, shiftId: over.shiftId ?? null,
    settings, pos: pos!.posSettings(settings), inv: inv!.invSettings(settings), modules: MODULES,
    can: over.can ?? (() => true), authorized: null,
  } as any;
}
async function product(tenantId: string, name: string, price: number): Promise<string> {
  return db!.withTenant(tenantId, async (c) => {
    const id = await cat!.writeProduct(c, catCtx(tenantId, userA) as any, {
      kind: 'product', name, base_unit_id: piece, track_inventory: true, sold_by_weight: false, track_expiry: false,
      serial_kind: 'none', status: 'active', variants: [{ price, cost: price * 0.6 }],
    } as any);
    return (await db!.row<any>(c, `SELECT id FROM product_variants WHERE tenant_id=$1 AND product_id=$2 AND is_default`, [tenantId, id]))!.id as string;
  });
}
async function stockUp(tenantId: string, variantId: string, qty: number, cost: number, reorder?: number) {
  await db!.withTenant(tenantId, async (c) => {
    const d = await docs!.createAdjustment(c, invCtx(tenantId), { warehouse_id: WH, kind: 'receive', lines: [{ variant_id: variantId, qty, unit_cost: cost }], created_by: userA }, { modules: MODULES });
    await docs!.postAdjustment(c, invCtx(tenantId), d.id, { modules: MODULES, userId: userA });
    if (reorder !== undefined) await c.query(`UPDATE stock_levels SET reorder_point=$3 WHERE tenant_id=$1 AND variant_id=$2`, [tenantId, variantId, reorder]);
  });
}
const sell = (tenantId: string, input: any, over: any = {}) => db!.withTenant(tenantId, (c) => sales!.completeSale(c, ctx(tenantId, over), input));

async function customer(tenantId: string, name: string, phone: string | null, creditLimit = 0): Promise<string> {
  return db!.withTenant(tenantId, async (c) => {
    const n = (await c.query(`SELECT count(*)::int AS n FROM customers WHERE tenant_id=$1`, [tenantId])).rows[0].n;
    const r = await c.query(`INSERT INTO customers(tenant_id, code, name, phone, credit_limit) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [tenantId, `CUS-${String(n + 1).padStart(6, '0')}`, name, phone, creditLimit]);
    return r.rows[0].id as string;
  });
}
async function connect(tenantId: string, key = 'sk_test_abcdefgh1234') {
  await db!.withTenant(tenantId, async (c) => {
    await c.query(`INSERT INTO wa_connections(tenant_id, base_url, api_key_enc, api_key_hint, webhook_secret, status, sandbox)
      VALUES ($1,'http://wa.invalid',$2,$3,'whsec-test','connected',true)
      ON CONFLICT (tenant_id) DO UPDATE SET status='connected', api_key_enc=EXCLUDED.api_key_enc`, [tenantId, crypto.seal(key), `${key.slice(0, 8)}…${key.slice(-4)}`]);
    await msg!.ensureTemplates(c, tenantId);
  });
}
const settingsOf = async (tenantId: string, patch: any) => db!.withTenant(tenantId, async (c) => {
  const cur = (await c.query(`SELECT settings FROM tenants WHERE id=$1`, [tenantId])).rows[0].settings || {};
  await c.query(`UPDATE tenants SET settings=$2 WHERE id=$1`, [tenantId, JSON.stringify({ ...cur, ...patch })]);
});
const enableTemplate = (tenantId: string, event: string, on = true) =>
  db!.tq(tenantId, `UPDATE message_templates SET enabled=$3 WHERE tenant_id=$1 AND event=$2`, [tenantId, event, on]);
const outRows = (tenantId: string, event?: string) =>
  db!.tq<any>(tenantId, `SELECT * FROM message_outbox WHERE tenant_id=$1 ${event ? 'AND event=$2' : ''} ORDER BY created_at, id`, event ? [tenantId, event] : [tenantId]);
const notes = (tenantId: string, kind?: string) =>
  db!.tq<any>(tenantId, `SELECT * FROM notifications WHERE tenant_id=$1 ${kind ? 'AND kind=$2' : ''} ORDER BY created_at`, kind ? [tenantId, kind] : [tenantId]);

/** A carrier that never touches the network: the tests decide what it does with each message. */
type Behaviour = { mode: 'ok' | 'retryable' | 'permanent' | 'auth' | 'setup'; state?: any };
let behaviour: Behaviour = { mode: 'ok' };
const sentToCarrier: { to: string; text: string; key: string }[] = [];
function installFakeCarrier() {
  provider!.useProviderFactory(() => ({
    name: 'fake',
    async send(input) {
      if (behaviour.mode === 'retryable') throw new provider!.SendError('channel_unavailable', 'no connected channel', true);
      if (behaviour.mode === 'permanent') throw new provider!.SendError('invalid_phone', 'Phone number is not valid', false);
      if (behaviour.mode === 'auth') throw new provider!.SendError('unauthorized', 'Invalid or missing API key', false);
      if (behaviour.mode === 'setup') throw new provider!.SendError('service_not_enabled', 'This service is not enabled for this account', false);
      sentToCarrier.push({ to: input.to, text: input.text, key: input.idempotencyKey });
      return { providerMessageId: `wa-${randomUUID()}`, status: 'sent' as const };
    },
    async verify() { return { ok: true, accountName: 'Test', sandbox: true }; },
    async state() { return behaviour.state || { state: 'unknown' as const }; },
  }));
}

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'trendora_cloud_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  A = await plat!.createStore({ template: 'GROCERY', name: 'ماركت الرسايل', slug: 'wa-a', owner: { name: 'A', username: 'owner' }, branch: { name: 'الفرع الرئيسي' } }, platformActor);
  B = await plat!.createStore({ template: 'GROCERY', name: 'ماركت تاني', slug: 'wa-b', owner: { name: 'B', username: 'owner' }, branch: { name: 'الفرع الرئيسي' } }, platformActor);
  const a = await db.withTenant(A.tenant.id, async (c) => ({
    user: (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id,
    wh: (await c.query(`SELECT id FROM warehouses WHERE tenant_id=$1`, [A.tenant.id])).rows[0].id,
    branch: (await c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [A.tenant.id])).rows[0].id,
    piece: (await c.query(`SELECT id FROM units WHERE code='piece' AND tenant_id=$1`, [A.tenant.id])).rows[0].id,
  }));
  userA = a.user; WH = a.wh; BRANCH = a.branch; piece = a.piece;
  REG = (await db.withTenant(A.tenant.id, (c) => c.query(`INSERT INTO registers(tenant_id, branch_id, code, name) VALUES ($1,$2,'K1','كاشير ١') RETURNING id`, [A.tenant.id, BRANCH]))).rows[0].id;
  for (const t of [A.tenant.id, B.tenant.id]) {
    for (const m of ['whatsapp', 'owner_daily_report', 'crm', 'credit_accounts', 'inventory', 'pos', 'cash_register']) {
      await db.pq(`INSERT INTO tenant_modules(tenant_id, module, enabled) VALUES ($1,$2,true) ON CONFLICT (tenant_id, module) DO UPDATE SET enabled=true`, [t, m]);
    }
  }
  installFakeCarrier();
});
after(async () => { if (db) { provider!.useProviderFactory(null); await db.pool.end(); } });

/* ---------------------------------------------------------------- the text itself */

test('a template line whose variables are all empty disappears', { skip: false }, () => {
  const body = 'الإجمالي: {{total}}\nالخصم: {{discount}}\nشكرًا';
  assert.equal(render.render(body, { total: '100', discount: '' }), 'الإجمالي: 100\nشكرًا');
  assert.equal(render.render(body, { total: '100', discount: '10' }), 'الإجمالي: 100\nالخصم: 10\nشكرًا');
  assert.equal(render.render('الإجمالي: {{total}} {{currency}}\nتمام', { total: '', currency: 'ج.م' }), 'تمام', 'one empty variable takes the whole line, label and unit included');
});

test('a phone is written the way WhatsApp addresses it', { skip: false }, () => {
  assert.equal(render.waPhone('01012345678', 'EG'), '+201012345678');
  assert.equal(render.waPhone('+20 101 234 5678', 'EG'), '+201012345678');
  assert.equal(render.waPhone('00201012345678', 'EG'), '+201012345678');
  assert.equal(render.waPhone('0551234567', 'SA'), '+966551234567');
  assert.equal(render.waPhone('123', 'EG'), null);
  assert.equal(render.waPhone('', 'EG'), null);
});

test('the WhatsApp key is sealed, not stored', { skip: false }, () => {
  const sealed = crypto.seal('sk_live_secret_key_value');
  assert.notEqual(sealed, 'sk_live_secret_key_value');
  assert.ok(!sealed.includes('secret_key_value'));
  assert.equal(crypto.unseal(sealed), 'sk_live_secret_key_value');
  assert.throws(() => crypto.unseal(sealed.slice(0, -4) + 'aaaa'), /./, 'a tampered value never opens');
});

/* ---------------------------------------------------------------- queueing rules */

test('every event gets a template, and the noisy one starts switched off', { skip }, async () => {
  await connect(A.tenant.id);
  const rows = await db!.tq<any>(A.tenant.id, `SELECT event, enabled FROM message_templates WHERE tenant_id=$1`, [A.tenant.id]);
  assert.ok(rows.length >= 12);
  assert.equal(rows.find((r) => r.event === 'sale_receipt')!.enabled, true);
  assert.equal(rows.find((r) => r.event === 'credit_charge')!.enabled, false, 'the receipt already says what went on the account');
});

test('nothing is queued while the module is off or no number is linked', { skip }, async () => {
  await db!.pq(`UPDATE tenant_modules SET enabled=false WHERE tenant_id=$1 AND module='whatsapp'`, [B.tenant.id]);
  let r = await db!.withTenant(B.tenant.id, (c) => msg!.queueMessage(c, B.tenant.id, { event: 'test', phone: '01000000000', force: true }));
  assert.deepEqual(r, { ok: false, skip: 'module_off' });
  await db!.pq(`UPDATE tenant_modules SET enabled=true WHERE tenant_id=$1 AND module='whatsapp'`, [B.tenant.id]);
  r = await db!.withTenant(B.tenant.id, (c) => msg!.queueMessage(c, B.tenant.id, { event: 'test', phone: '01000000000', force: true }));
  assert.deepEqual(r, { ok: false, skip: 'not_connected' });
  await connect(B.tenant.id);
  r = await db!.withTenant(B.tenant.id, (c) => msg!.queueMessage(c, B.tenant.id, { event: 'test', phone: 'not a phone', force: true }));
  assert.deepEqual(r, { ok: false, skip: 'no_phone' });
});

test('a switched-off template stops the system but not a person', { skip }, async () => {
  await enableTemplate(B.tenant.id, 'customer_welcome', false);
  const cid = await customer(B.tenant.id, 'زبون', '01111111111');
  const auto = await db!.withTenant(B.tenant.id, (c) => msg!.queueMessage(c, B.tenant.id, { event: 'customer_welcome', customerId: cid }));
  assert.deepEqual(auto, { ok: false, skip: 'template_off' });
  const byHand = await db!.withTenant(B.tenant.id, (c) => msg!.queueMessage(c, B.tenant.id, { event: 'customer_welcome', customerId: cid, force: true }));
  assert.equal(byHand.ok, true);
});

/* ---------------------------------------------------------------- what a sale sends */

test('a sale to a customer with a number queues one receipt that adds up', { skip }, async () => {
  const v = await product(A.tenant.id, 'أرز ١ كجم', 38);
  await stockUp(A.tenant.id, v, 50, 30);
  const cid = await customer(A.tenant.id, 'أحمد محمود', '01098765432');
  const sale = await sell(A.tenant.id, { lines: [{ variant_id: v, qty: 2 }], customer_id: cid, payments: [{ method: 'cash', amount: 100 }] });
  const rows = await outRows(A.tenant.id, 'sale_receipt');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].to_phone, '+201098765432');
  assert.equal(rows[0].status, 'queued');
  assert.equal(rows[0].doc_code, sale.code);
  assert.match(rows[0].body, /أرز ١ كجم ×2 — 76\.00/);
  assert.match(rows[0].body, /الإجمالي: 76\.00/);
  assert.match(rows[0].body, /الباقي: 24\.00/);
  assert.ok(!rows[0].body.includes('الخصم:'), 'a sale without a discount does not print an empty discount line');
});

test('a walk-in sale and a customer without a number send nothing', { skip }, async () => {
  const v = await product(A.tenant.id, 'سكر ١ كجم', 36);
  await stockUp(A.tenant.id, v, 50, 28);
  const before = (await outRows(A.tenant.id)).length;
  await sell(A.tenant.id, { lines: [{ variant_id: v, qty: 1 }], payments: [{ method: 'cash', amount: 36 }] });
  const noPhone = await customer(A.tenant.id, 'عميل بدون رقم', null);
  await sell(A.tenant.id, { lines: [{ variant_id: v, qty: 1 }], customer_id: noPhone, payments: [{ method: 'cash', amount: 36 }] });
  assert.equal((await outRows(A.tenant.id)).length, before);
});

test('the same sale can never queue its receipt twice', { skip }, async () => {
  const rows = await outRows(A.tenant.id, 'sale_receipt');
  const sale = rows[0];
  const again = await db!.withTenant(A.tenant.id, (c) => msg!.queueMessage(c, A.tenant.id, {
    event: 'sale_receipt', customerId: sale.customer_id, vars: { code: sale.doc_code }, dedupeKey: `sale_receipt:${sale.doc_id}`,
  }));
  assert.deepEqual(again, { ok: false, skip: 'duplicate' });
  assert.equal((await outRows(A.tenant.id, 'sale_receipt')).length, rows.length);
});

test('a credit sale also tells the customer what went on the book', { skip }, async () => {
  await enableTemplate(A.tenant.id, 'credit_charge', true);
  const v = await product(A.tenant.id, 'زيت ٨٠٠ مل', 100);
  await stockUp(A.tenant.id, v, 20, 70);
  const cid = await customer(A.tenant.id, 'حسن الآجل', '01277777777', 500);
  await sell(A.tenant.id, { lines: [{ variant_id: v, qty: 1 }], customer_id: cid, payments: [{ method: 'cash', amount: 40 }, { method: 'credit', amount: 60 }] });
  const charge = (await outRows(A.tenant.id, 'credit_charge')).filter((r) => r.customer_id === cid);
  assert.equal(charge.length, 1);
  assert.match(charge[0].body, /60\.00/);
  assert.match(charge[0].body, /إجمالي المستحق دلوقتي: \*60\.00/);
});

test('a return sends its own receipt', { skip }, async () => {
  const v = await product(A.tenant.id, 'شاي ٢٥٠ جم', 50);
  await stockUp(A.tenant.id, v, 20, 30);
  const cid = await customer(A.tenant.id, 'سامي', '01233333333');
  const sale = await sell(A.tenant.id, { lines: [{ variant_id: v, qty: 2 }], customer_id: cid, payments: [{ method: 'cash', amount: 100 }] });
  const line = (await db!.tq<any>(A.tenant.id, `SELECT id FROM sale_lines WHERE tenant_id=$1 AND sale_id=$2`, [A.tenant.id, sale.id]))[0];
  await db!.withTenant(A.tenant.id, (c) => sales!.returnSale(c, ctx(A.tenant.id), { original_sale_id: sale.id, lines: [{ line_id: line.id, qty: 1 }], refunds: [{ method: 'cash', amount: 50 }] }));
  const ret = (await outRows(A.tenant.id, 'sale_return')).filter((r) => r.customer_id === cid);
  assert.equal(ret.length, 1);
  assert.match(ret[0].body, /المبلغ المسترد: \*50\.00/);
  assert.match(ret[0].body, new RegExp(sale.code));
});

test('money taken off the book gets a receipt with the new balance', { skip }, async () => {
  const cid = await customer(A.tenant.id, 'مدين', '01255555555', 1000);
  await db!.withTenant(A.tenant.id, async (c) => {
    await c.query(`UPDATE customers SET balance=300 WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, cid]);
    const e = await c.query(`INSERT INTO customer_ledger(tenant_id, customer_id, kind, amount, balance_after, method) VALUES ($1,$2,'payment',-100,200,'cash') RETURNING id`, [A.tenant.id, cid]);
    const hooks = require('../src/modules/messaging/hooks') as typeof import('../src/modules/messaging/hooks');
    await hooks.onCreditPayment(c, A.tenant.id, { customerId: cid, customerName: 'مدين', amount: 100, balance: 200, method: 'cash', entryId: e.rows[0].id });
  });
  const rows = (await outRows(A.tenant.id, 'credit_payment')).filter((r) => r.customer_id === cid);
  assert.equal(rows.length, 1);
  assert.match(rows[0].body, /استلمنا منك \*100\.00/);
  assert.match(rows[0].body, /الباقي عليك: \*200\.00/);
});

/* ---------------------------------------------------------------- quiet hours */

test('quiet hours hold a calm message back and let an urgent one through', { skip }, async () => {
  const localHour = async () => Number((await db!.tone<any>(A.tenant.id, `SELECT to_char(now() AT TIME ZONE 'Africa/Cairo', 'HH24') AS h`))!.h);
  const h = await localHour();
  const pad = (n: number) => String(((n % 24) + 24) % 24).padStart(2, '0');
  await settingsOf(A.tenant.id, { messaging: { owner_phones: [], quiet: { enabled: true, from: `${pad(h - 1)}:00`, to: `${pad(h + 2)}:00` }, daily_report: { enabled: false, time: '21:00' }, alerts: { low_stock: true, expiry: true, shift_variance: true } } });
  const cid = await customer(A.tenant.id, 'هادي', '01266666666');
  const calm = await db!.withTenant(A.tenant.id, (c) => msg!.queueMessage(c, A.tenant.id, { event: 'customer_welcome', customerId: cid }));
  assert.equal(calm.ok, true);
  const row = (await db!.tq<any>(A.tenant.id, `SELECT next_attempt_at > now() + interval '5 minutes' AS later FROM message_outbox WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, (calm as any).id]))[0];
  assert.equal(row.later, true, 'a welcome waits for the morning');

  const urgent = await db!.withTenant(A.tenant.id, (c) => msg!.queueMessage(c, A.tenant.id, { event: 'credit_payment', customerId: cid, vars: { amount: '1', balance: '0', method: 'كاش' } }));
  const now = (await db!.tq<any>(A.tenant.id, `SELECT next_attempt_at <= now() AS now FROM message_outbox WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, (urgent as any).id]))[0];
  assert.equal(now.now, true, 'the customer is standing at the counter');
  await settingsOf(A.tenant.id, { messaging: { owner_phones: [], quiet: { enabled: false, from: '22:00', to: '09:00' }, daily_report: { enabled: false, time: '21:00' }, alerts: { low_stock: true, expiry: true, shift_variance: true } } });
});

/* ---------------------------------------------------------------- the dispatcher */

test('the dispatcher sends what is waiting and records the carrier’s id', { skip }, async () => {
  behaviour = { mode: 'ok' };
  sentToCarrier.length = 0;
  await db!.pq(`UPDATE message_outbox SET next_attempt_at=now() WHERE status='queued'`);
  const handled = await outbox!.dispatchOnce(100);
  assert.ok(handled > 0);
  const rows = await db!.pq<any>(`SELECT status, provider_message_id, sent_at FROM message_outbox WHERE status='sent'`);
  assert.ok(rows.length > 0);
  assert.ok(rows.every((r) => r.provider_message_id && r.sent_at));
  assert.equal(sentToCarrier.length, rows.length);
  assert.ok(sentToCarrier.every((s) => s.key.startsWith('ros-')), 'the same message can never become two WhatsApp messages');
});

test('a hiccup waits and tries again; the same hiccup five times gives up and says so', { skip }, async () => {
  behaviour = { mode: 'retryable' };
  const cid = await customer(A.tenant.id, 'صابر', '01299999999');
  const q = await db!.withTenant(A.tenant.id, (c) => msg!.queueMessage(c, A.tenant.id, { event: 'test', customerId: cid, vars: { user: 'اختبار' }, force: true }));
  const id = (q as any).id;
  await outbox!.dispatchOnce(100);
  let row = (await db!.pq<any>(`SELECT status, attempts, error_code, next_attempt_at > now() AS later FROM message_outbox WHERE id=$1`, [id]))[0];
  assert.equal(row.status, 'queued');
  assert.equal(row.attempts, 1);
  assert.equal(row.error_code, 'channel_unavailable');
  assert.equal(row.later, true, 'it backs off instead of hammering the carrier');

  for (let i = 0; i < outbox!.MAX_ATTEMPTS; i++) {
    await db!.pq(`UPDATE message_outbox SET next_attempt_at=now() WHERE id=$1`, [id]);
    await outbox!.dispatchOnce(100);
  }
  row = (await db!.pq<any>(`SELECT status, attempts FROM message_outbox WHERE id=$1`, [id]))[0];
  assert.equal(row.status, 'failed');
  assert.equal(row.attempts, outbox!.MAX_ATTEMPTS);
  const n = await notes(A.tenant.id, 'message_failed');
  assert.ok(n.some((x) => x.data.outbox_id === id), 'the store is told, in the app, that a message did not arrive');
});

test('a wrong number fails at once instead of trying five times', { skip }, async () => {
  behaviour = { mode: 'permanent' };
  const cid = await customer(A.tenant.id, 'غلط', '01288888888');
  const q = await db!.withTenant(A.tenant.id, (c) => msg!.queueMessage(c, A.tenant.id, { event: 'test', customerId: cid, vars: { user: 'اختبار' }, force: true }));
  await outbox!.dispatchOnce(100);
  const row = (await db!.pq<any>(`SELECT status, attempts, error_code FROM message_outbox WHERE id=$1`, [(q as any).id]))[0];
  assert.equal(row.status, 'failed');
  assert.equal(row.attempts, 1);
  assert.equal(row.error_code, 'invalid_phone');
});

test('a refused key stops the store and says so out loud', { skip }, async () => {
  behaviour = { mode: 'auth' };
  const cid = await customer(A.tenant.id, 'مفتاح', '01244444444');
  const q = await db!.withTenant(A.tenant.id, (c) => msg!.queueMessage(c, A.tenant.id, { event: 'test', customerId: cid, vars: { user: 'اختبار' }, force: true }));
  await outbox!.dispatchOnce(100);
  const conn = (await db!.tq<any>(A.tenant.id, `SELECT status, last_error FROM wa_connections WHERE tenant_id=$1`, [A.tenant.id]))[0];
  assert.equal(conn.status, 'error');
  assert.match(conn.last_error, /المفتاح مرفوض/, 'the reason is written for the shop, not copied from the provider');
  assert.ok((await notes(A.tenant.id, 'whatsapp_down')).length > 0);
  const row = (await db!.pq<any>(`SELECT status FROM message_outbox WHERE id=$1`, [(q as any).id]))[0];
  assert.equal(row.status, 'failed');
  await db!.tq(A.tenant.id, `UPDATE wa_connections SET status='connected', last_error=NULL WHERE tenant_id=$1`, [A.tenant.id]);
  behaviour = { mode: 'ok' };
});

test('a message waiting on a store that disconnected is cancelled, not retried forever', { skip }, async () => {
  const cid = await customer(A.tenant.id, 'مقطوع', '01222222222');
  const q = await db!.withTenant(A.tenant.id, (c) => msg!.queueMessage(c, A.tenant.id, { event: 'test', customerId: cid, vars: { user: 'اختبار' }, force: true }));
  await db!.tq(A.tenant.id, `UPDATE wa_connections SET status='disabled' WHERE tenant_id=$1`, [A.tenant.id]);
  await outbox!.dispatchOnce(100);
  const row = (await db!.pq<any>(`SELECT status, error_code FROM message_outbox WHERE id=$1`, [(q as any).id]))[0];
  assert.equal(row.status, 'cancelled');
  assert.equal(row.error_code, 'not_connected');
  await db!.tq(A.tenant.id, `UPDATE wa_connections SET status='connected' WHERE tenant_id=$1`, [A.tenant.id]);
});

test('a delivery receipt moves a message forward and never backwards', { skip }, async () => {
  const sent = (await db!.pq<any>(`SELECT id, tenant_id, provider_message_id FROM message_outbox WHERE tenant_id=$1 AND status='sent' AND provider_message_id IS NOT NULL LIMIT 1`, [A.tenant.id]))[0];
  assert.ok(sent, 'there is a sent message to report on');
  assert.equal(await outbox!.applyReceipt(sent.tenant_id, { providerMessageId: sent.provider_message_id, state: 'delivered' }), true);
  assert.equal(await outbox!.applyReceipt(sent.tenant_id, { providerMessageId: sent.provider_message_id, state: 'read' }), true);
  assert.equal(await outbox!.applyReceipt(sent.tenant_id, { providerMessageId: sent.provider_message_id, state: 'delivered' }), false, 'a late receipt is late, not new');
  const row = (await db!.pq<any>(`SELECT status, delivered_at, read_at FROM message_outbox WHERE id=$1`, [sent.id]))[0];
  assert.equal(row.status, 'read');
  assert.ok(row.delivered_at && row.read_at);
  assert.equal(await outbox!.applyReceipt(B.tenant.id, { providerMessageId: sent.provider_message_id, state: 'failed' }), false, 'another store cannot touch this message');
  assert.equal((await db!.pq<any>(`SELECT status FROM message_outbox WHERE id=$1`, [sent.id]))[0].status, 'read');
});

test('asking the carrier catches the receipts a webhook never carries', { skip }, async () => {
  behaviour = { mode: 'ok', state: { state: 'delivered' } };
  const cid = await customer(A.tenant.id, 'وصلت', '01211111111');
  await db!.withTenant(A.tenant.id, (c) => msg!.queueMessage(c, A.tenant.id, { event: 'test', customerId: cid, vars: { user: 'اختبار' }, force: true }));
  await outbox!.dispatchOnce(100);
  const changed = await outbox!.pollReceiptsTick(60, true);
  assert.ok(changed > 0);
  const row = (await db!.tq<any>(A.tenant.id, `SELECT status FROM message_outbox WHERE tenant_id=$1 AND customer_id=$2`, [A.tenant.id, cid]))[0];
  assert.equal(row.status, 'delivered');
  behaviour = { mode: 'ok' };
});

test('a linked account that is not allowed to send is read off the account itself', { skip: false }, () => {
  const ok = { client: { billing_mode: 'subscription' }, services: [{ code: 'whatsapp_notify' }], subscription: { remaining: 500 } };
  assert.deepEqual(msg!.accountIssues(ok), []);
  const noService = msg!.accountIssues({ ...ok, services: [] });
  assert.equal(noService.length, 1);
  assert.equal(noService[0].code, 'service_not_enabled');
  assert.match(noService[0].ar, /whatsapp_notify/);
  assert.equal(msg!.accountIssues({ ...ok, subscription: null })[0].code, 'subscription_expired');
  assert.equal(msg!.accountIssues({ ...ok, subscription: { remaining: 0 } })[0].code, 'quota_exceeded');
  assert.equal(msg!.accountIssues({ client: { billing_mode: 'prepaid' }, services: ok.services, wallet: { balance: 0 } })[0].code, 'insufficient_credits');
  assert.deepEqual(msg!.accountIssues(null), [], 'an account we have never read yet complains about nothing');
});

test('an account that may not send is a different complaint from a refused key', { skip }, async () => {
  behaviour = { mode: 'setup' };
  await db!.tq(A.tenant.id, `UPDATE wa_connections SET status='connected', last_error=NULL WHERE tenant_id=$1`, [A.tenant.id]);
  const cid = await customer(A.tenant.id, 'مش مفعّل', '01277000111');
  await db!.withTenant(A.tenant.id, (c) => msg!.queueMessage(c, A.tenant.id, { event: 'test', customerId: cid, vars: { user: 'اختبار' }, force: true }));
  await outbox!.dispatchOnce(100);
  const conn = (await db!.tq<any>(A.tenant.id, `SELECT status, last_error FROM wa_connections WHERE tenant_id=$1`, [A.tenant.id]))[0];
  assert.equal(conn.status, 'error');
  assert.match(conn.last_error, /مش مفعّلة/, 'the reason is written in words the shop can act on');
  const setup = await notes(A.tenant.id, 'whatsapp_setup');
  assert.equal(setup.length, 1);
  assert.match(setup[0].title, /UPLINK WA/);
  assert.equal((await notes(A.tenant.id, 'whatsapp_down')).length, 1, 'and it did not add another "the key was refused" alert');
  await db!.tq(A.tenant.id, `UPDATE wa_connections SET status='connected', last_error=NULL WHERE tenant_id=$1`, [A.tenant.id]);
  behaviour = { mode: 'ok' };
});

/* ---------------------------------------------------------------- the owner's messages */

test('a drawer that did not balance reaches the owner twice: in the app and on WhatsApp', { skip }, async () => {
  await settingsOf(A.tenant.id, { messaging: { owner_phones: ['+201000000001'], quiet: { enabled: false, from: '22:00', to: '09:00' }, daily_report: { enabled: false, time: '21:00' }, alerts: { low_stock: true, expiry: true, shift_variance: true } } });
  const shiftCtx = { tenantId: A.tenant.id, actor: { type: 'user' as const, id: userA, label: 'منى' }, userId: userA, userLabel: 'منى' };
  const sh = await db!.withTenant(A.tenant.id, (c) => shifts!.openShift(c, shiftCtx, { register_id: REG, opening_float: 500 }));
  const closed = await db!.withTenant(A.tenant.id, (c) => shifts!.closeShift(c, shiftCtx, sh.id, { counted_cash: 485 }));
  assert.equal(inv!.num(closed.variance), -15);
  const n = await notes(A.tenant.id, 'shift_variance');
  assert.equal(n.length, 1);
  assert.match(n[0].title, /−15\.00/);
  const wa = (await outRows(A.tenant.id, 'shift_closed'));
  assert.equal(wa.length, 1);
  assert.equal(wa[0].to_phone, '+201000000001');
  assert.match(wa[0].body, /الفرق: −15\.00/);
});

test('the daily report counts the same day the home screen counts, and goes out once', { skip }, async () => {
  const store = await db!.withTenant(A.tenant.id, (c) => msg!.storeInfo(c, A.tenant.id));
  const f = await db!.withTenant(A.tenant.id, (c) => report!.dayFigures(c, A.tenant.id, store!.timezone, 0));
  const live = await db!.tone<any>(A.tenant.id, `
    SELECT coalesce(sum(total) FILTER (WHERE kind='sale'),0) AS sales, count(*) FILTER (WHERE kind='sale') AS invoices
      FROM sales WHERE tenant_id=$1 AND status='completed' AND completed_at >= date_trunc('day', now() AT TIME ZONE $2) AT TIME ZONE $2`, [A.tenant.id, store!.timezone]);
  assert.equal(f.sales, Number(live!.sales));
  assert.equal(f.invoices, Number(live!.invoices));
  // the shop's day can roll over mid-test: what must hold is that the two agree, not that today had sales
  assert.equal(f.top.length > 0, f.invoices > 0, 'the best sellers list matches whether the day has any invoices at all');

  await settingsOf(A.tenant.id, { messaging: { owner_phones: ['+201000000001'], quiet: { enabled: false, from: '22:00', to: '09:00' }, daily_report: { enabled: true, time: '00:01' }, alerts: { low_stock: true, expiry: true, shift_variance: true } } });
  assert.equal(await report!.dailyReportTick(true), 1);
  assert.equal(await report!.dailyReportTick(true), 0, 'the same day never goes out twice');
  const rows = await outRows(A.tenant.id, 'owner_daily_report');
  assert.equal(rows.length, 1);
  assert.match(rows[0].body, /تقرير/);
  assert.match(rows[0].body, /المبيعات/);
});

test('the shelf that ran short warns the owner once a day', { skip }, async () => {
  const v = await product(A.tenant.id, 'ملح', 10);
  await stockUp(A.tenant.id, v, 5, 6, 20);
  const n = await report!.stockSweepTick(true);
  assert.ok(n >= 1);
  const note = await notes(A.tenant.id, 'low_stock');
  assert.equal(note.length, 1);
  assert.match(note[0].body, /ملح/);
  const wa = await outRows(A.tenant.id, 'low_stock');
  assert.equal(wa.length, 1);
  assert.match(wa[0].body, /ملح — باقي 5 \(الحد 20\)/);
  assert.equal(await report!.stockSweepTick(true), 0, 'the same warning is not repeated all day');
});

/* ---------------------------------------------------------------- isolation */

test('one store never sees another store’s messages or notifications', { skip }, async () => {
  const mine = await outRows(A.tenant.id);
  const theirs = await outRows(B.tenant.id);
  assert.ok(mine.length > 0 && theirs.length > 0);
  assert.equal(mine.filter((r) => theirs.some((t) => t.id === r.id)).length, 0);
  const leak = await db!.tq<any>(B.tenant.id, `SELECT count(*)::int AS n FROM message_outbox WHERE tenant_id=$1`, [A.tenant.id]);
  assert.equal(leak[0].n, 0, 'row-level security answers with nothing, not with somebody else’s rows');
  const noSession = await db!.pool.query(`SELECT count(*)::int AS n FROM message_outbox`);
  assert.equal(noSession.rows[0].n, 0, 'a query with no store and no platform rights sees nothing at all');
});
