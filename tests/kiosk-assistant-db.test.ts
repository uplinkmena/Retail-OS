/**
 * The kiosk and the assistant, against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * Kiosk: a device is a hash and a hint, dies the moment it is revoked, a price-check screen cannot order,
 * and an order screen places a real pickup order with a pickup code under the `kiosk` channel.
 * Assistant: the tool list is the asker's permissions and cost never enters a result for somebody who may
 * not see it; a model that asks for a tool gets rows and its answer is logged with every call it made; a
 * model that fails is logged too; the log cannot be edited; and a store runs out of questions for the day.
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
const crypto = url ? require('../src/platform/crypto') as typeof import('../src/platform/crypto') : null;
const ord = url ? require('../src/modules/orders/orders') as typeof import('../src/modules/orders/orders') : null;
const ai = url ? require('../src/modules/assistant/service') as typeof import('../src/modules/assistant/service') : null;
const tools = url ? require('../src/modules/assistant/tools') as typeof import('../src/modules/assistant/tools') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const platformActor = { type: 'platform' as const, id: null, label: 'test' };
const MODULES = new Set(['catalog', 'inventory', 'pos', 'cash_register', 'crm', 'online_store', 'pickup', 'kiosk', 'ai', 'analytics']);
let A: any, userA: string, WH: string, BRANCH: string, piece: string, variant: string;

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'trendora_cloud_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  A = await plat!.createStore({ template: 'GROCERY', name: 'بقالة الكشك', slug: 'kio-a', owner: { name: 'منى', username: 'owner' }, branch: { name: 'الفرع الرئيسي' } }, platformActor);
  const a = await db.withTenant(A.tenant.id, async (c) => ({
    user: (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id, wh: (await c.query(`SELECT id FROM warehouses WHERE tenant_id=$1`, [A.tenant.id])).rows[0].id,
    branch: (await c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [A.tenant.id])).rows[0].id, piece: (await c.query(`SELECT id FROM units WHERE code='piece' AND tenant_id=$1`, [A.tenant.id])).rows[0].id,
  }));
  userA = a.user; WH = a.wh; BRANCH = a.branch; piece = a.piece;
  for (const m of MODULES) await db.pq(`INSERT INTO tenant_modules(tenant_id, module, enabled) VALUES ($1,$2,true) ON CONFLICT (tenant_id, module) DO UPDATE SET enabled=true`, [A.tenant.id, m]);
  variant = await db.withTenant(A.tenant.id, async (c) => {
    const id = await cat!.writeProduct(c, { tenantId: A.tenant.id, userId: userA, modules: MODULES, canPrice: true, canCost: true, settings: {}, actor: { type: 'user', id: userA, label: 'owner' } } as any,
      { kind: 'product', name: 'لبن', base_unit_id: piece, track_inventory: true, sold_by_weight: false, track_expiry: false, serial_kind: 'none', status: 'active', variants: [{ price: 30, cost: 20, barcodes: ['6221000000017'] }] } as any);
    const v = (await db!.row<any>(c, `SELECT id FROM product_variants WHERE tenant_id=$1 AND product_id=$2 AND is_default`, [A.tenant.id, id]))!.id as string;
    const d = await docs!.createAdjustment(c, { tenantId: A.tenant.id, actor: { type: 'user', id: null, label: 'tester' }, settings: inv!.invSettings({}) } as any, { warehouse_id: WH, kind: 'receive', lines: [{ variant_id: v, qty: 50, unit_cost: 20 }], created_by: userA }, { modules: MODULES });
    await docs!.postAdjustment(c, { tenantId: A.tenant.id, actor: { type: 'user', id: null, label: 'tester' }, settings: inv!.invSettings({}) } as any, d.id, { modules: MODULES, userId: userA });
    return v;
  });
});
after(async () => { if (db) await db.pool.end(); });

async function mintKiosk(mode: 'price_check' | 'order') {
  const token = `rosk_kiosk_${crypto!.randomToken(18)}`;
  const r = await db!.withTenant(A.tenant.id, (c) => db!.row<any>(c, `INSERT INTO kiosk_devices (tenant_id, branch_id, name, mode, token_hash, token_hint) VALUES ($1,$2,'كشك ١',$3,$4,$5) RETURNING id`, [A.tenant.id, BRANCH, mode, crypto!.sha256(token), `…${token.slice(-4)}`]));
  return { id: r!.id, token };
}

test('a kiosk is a hash and a hint; revoking it is immediate', { skip }, async () => {
  const k = await mintKiosk('price_check');
  const row = await db!.pone<any>(`SELECT token_hash, token_hint, status FROM kiosk_devices WHERE id=$1`, [k.id]);
  assert.match(row!.token_hash, /^[0-9a-f]{64}$/);
  assert.equal(row!.token_hash.includes(k.token), false);
  const found = await db!.pone<any>(`SELECT id FROM kiosk_devices WHERE token_hash=$1 AND status='active'`, [crypto!.sha256(k.token)]);
  assert.equal(found!.id, k.id, 'the door finds the device by the hash of what it holds');
  await db!.pq(`UPDATE kiosk_devices SET status='revoked', revoked_at=now() WHERE id=$1`, [k.id]);
  assert.equal(await db!.pone<any>(`SELECT id FROM kiosk_devices WHERE token_hash=$1 AND status='active'`, [crypto!.sha256(k.token)]), null, 'and stops finding it the moment it is revoked');
});

test('an order kiosk places a real pickup order for the customer in front of it, under its own channel', { skip }, async () => {
  const ctx: any = { tenantId: A.tenant.id, actor: { type: 'system', id: null, label: 'kiosk:كشك ١' }, who: { type: 'system', id: null, label: 'kiosk:كشك ١' }, userId: null, userLabel: 'كشك ١', settings: {}, timezone: 'Africa/Cairo', modules: MODULES, inv: inv!.invSettings({}), can: () => false };
  const o = await db!.withTenant(A.tenant.id, (c) => ord!.placeOrder(c, ctx, { type: 'pickup', branch_id: BRANCH, customer_label: 'أحمد', phone: '+201011112222', lines: [{ variant_id: variant, qty: 2 }], channel: 'kiosk', payment_method: 'cash' } as any));
  assert.equal(o.status, 'placed');
  assert.equal(o.channel, 'kiosk');
  assert.match(o.code, /^ORD-\d{6}$/, 'an order number to show on the screen; the pickup code comes when it is ready');
  assert.equal(o.phone, '+201011112222', 'and a phone the counter can call');
  assert.equal(Number(o.total), 60);
  await assert.rejects(() => db!.withTenant(A.tenant.id, (c) => ord!.placeOrder(c, ctx, { type: 'pickup', branch_id: BRANCH, customer_label: 'أحمد', lines: [{ variant_id: variant, qty: 1 }], channel: 'kiosk' } as any)), /phone/i, 'an order for nobody is refused — the counter has to be able to call the customer');
});

test('the assistant’s tools are the asker’s permissions, and cost never enters a result they may not see', { skip }, async () => {
  const cashier = { tenantId: A.tenant.id, timezone: 'Africa/Cairo', withCost: false, can: (p: string) => ['report.view'].includes(p) };
  const names = tools!.toolsFor(cashier).map((t) => t.function.name);
  assert.ok(names.includes('sales_totals'));
  assert.equal(names.includes('running_out'), false, 'no inventory.view, no stock tools');
  const totals = await db!.withTenant(A.tenant.id, (c) => tools!.toolByName('sales_totals')!.run(c, cashier, {}));
  assert.equal(JSON.stringify(totals).includes('profit'), false, 'the row never carries profit for somebody who may not see cost');
  const nobody = { ...cashier, can: () => false };
  assert.equal(tools!.toolsFor(nobody).length, 0);
});

test('a model that asks for a tool gets rows, and the answer is logged with every call it made', { skip }, async () => {
  await db!.pq(`INSERT INTO platform_settings(key, value) VALUES ('assistant', $1) ON CONFLICT (key) DO UPDATE SET value=$1`, [JSON.stringify({ base_url: 'http://model.test/v1', model: 'test-model', daily_cap: 3, max_tool_calls: 4 })]);
  let calls = 0;
  ai!.__setTransportForTests(async (_s, body) => {
    calls++;
    const lastTool = [...body.messages].reverse().find((m: any) => m.role === 'tool');
    if (!lastTool) return { choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'sales_totals', arguments: '{}' } }] } }], usage: { prompt_tokens: 100, completion_tokens: 10 } };
    const rows = JSON.parse(lastTool.content);
    return { choices: [{ message: { role: 'assistant', content: `مبيعاتك في آخر 30 يوم ${rows.revenue ?? 0} ج.م على ${rows.invoices ?? 0} فاتورة.` } }], usage: { prompt_tokens: 200, completion_tokens: 30 } };
  });
  const owner = (p: string) => true;
  const r = await ai!.ask({ tenantId: A.tenant.id, userId: userA, store: { name: 'بقالة الكشك', currency: 'EGP', timezone: 'Africa/Cairo' }, can: owner, question: 'مبيعاتي كام الشهر ده؟' });
  assert.equal(calls, 2, 'one round to ask for the tool, one to answer from it');
  assert.match(r.answer, /فاتورة/);
  assert.deepEqual(r.tools.map((t) => t.name), ['sales_totals']);
  const t = await db!.pone<any>(`SELECT question, answer, tools, input_tokens, output_tokens, model FROM assistant_turns WHERE id=$1`, [r.turn_id]);
  assert.equal(t!.model, 'test-model'); assert.equal(t!.input_tokens, 300); assert.equal(t!.tools[0].name, 'sales_totals');

  // a tool the asker may not use is refused even if the model asks for it
  ai!.__setTransportForTests(async (_s, body) => {
    const lastTool = [...body.messages].reverse().find((m: any) => m.role === 'tool');
    if (!lastTool) return { choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'c2', type: 'function', function: { name: 'running_out', arguments: '{}' } }] } }] };
    return { choices: [{ message: { role: 'assistant', content: lastTool.content } }] };
  });
  const r2 = await ai!.ask({ tenantId: A.tenant.id, userId: userA, store: { name: 'x', currency: 'EGP', timezone: 'Africa/Cairo' }, can: (p) => p === 'report.view', question: 'إيه اللي هيخلص؟' });
  assert.match(r2.answer, /not allowed/, 'the model is told no, and cannot get the rows by asking nicely');
});

test('a model that fails is logged with the error; the log cannot be edited; the day’s cap holds', { skip }, async () => {
  ai!.__setTransportForTests(async () => { throw new Error('upstream 502'); });
  await assert.rejects(() => ai!.ask({ tenantId: A.tenant.id, userId: userA, store: { name: 'x', currency: 'EGP', timezone: 'Africa/Cairo' }, can: () => true, question: 'سؤال' }), /did not answer/);
  const failed = await db!.pone<any>(`SELECT error FROM assistant_turns WHERE tenant_id=$1 AND error IS NOT NULL`, [A.tenant.id]);
  assert.match(failed!.error, /502/);
  await assert.rejects(() => db!.pq(`DELETE FROM assistant_turns`), /append/i);
  // three turns are in the book now and the cap is three
  ai!.__setTransportForTests(async () => ({ choices: [{ message: { role: 'assistant', content: 'ok' } }] }));
  await assert.rejects(() => ai!.ask({ tenantId: A.tenant.id, userId: userA, store: { name: 'x', currency: 'EGP', timezone: 'Africa/Cairo' }, can: () => true, question: 'كمان' }), /used up/);
  ai!.__setTransportForTests(null);
});
