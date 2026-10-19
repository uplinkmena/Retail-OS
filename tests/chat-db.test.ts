/**
 * Chat ordering against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * A message is written down once by its provider id; a shop without the feature keeps no copy of the text;
 * conversation is ignored; a clear order goes back to the customer at once with a link; an unclear one waits
 * for a person, who fixes it and sends it; the link signs the customer in as that number and hands back the
 * basket; the order it leads to is a `chat` order tied back to its chat; a flood from one number is cut off;
 * and the model, when there is one, is only allowed to choose products the shop sells.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const plat = url ? require('../src/modules/platform/service') as typeof import('../src/modules/platform/service') : null;
const cat = url ? require('../src/modules/catalog/service') as typeof import('../src/modules/catalog/service') : null;
const crypto = url ? require('../src/platform/crypto') as typeof import('../src/platform/crypto') : null;
const msg = url ? require('../src/modules/messaging/service') as typeof import('../src/modules/messaging/service') : null;
const chat = url ? require('../src/modules/chat/service') as typeof import('../src/modules/chat/service') : null;
const ai = url ? require('../src/modules/assistant/service') as typeof import('../src/modules/assistant/service') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const platformActor = { type: 'platform' as const, id: null, label: 'test' };
const MODULES = ['catalog', 'inventory', 'weights', 'crm', 'online_store', 'pickup', 'whatsapp', 'chat_ordering'];
let A: any, B: any, userA: string;
const V: Record<string, string> = {};
let seq = 0;
const inbound = async (tenantId: string, phone: string, text: string, type = 'text') => {
  const id = `wamid.${++seq}`;
  const r = await chat!.recordInbound(tenantId, { message_id: id, phone, type, text });
  const m = await db!.tq(tenantId, `SELECT id FROM chat_messages WHERE tenant_id=$1 AND provider_message_id=$2`, [tenantId, id]);
  return { r, id, rowId: Number(m[0]?.id) };
};
const outbox = (tenantId: string, event: string) => db!.tq(tenantId, `SELECT to_phone, body FROM message_outbox WHERE tenant_id=$1 AND event=$2 ORDER BY created_at`, [tenantId, event]);

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'trendora_cloud_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  A = await plat!.createStore({ template: 'GROCERY', name: 'بقالة الشات', slug: 'chat-a', owner: { name: 'منى', username: 'owner' }, branch: { name: 'الرئيسي' } }, platformActor);
  B = await plat!.createStore({ template: 'GROCERY', name: 'بقالة من غير شات', slug: 'chat-b', owner: { name: 'سيد', username: 'owner' }, branch: { name: 'الرئيسي' } }, platformActor);
  for (const t of [A, B]) {
    for (const m of MODULES) if (t === A || m !== 'chat_ordering') await db.pq(`INSERT INTO tenant_modules(tenant_id, module, enabled) VALUES ($1,$2,true) ON CONFLICT (tenant_id, module) DO UPDATE SET enabled=true`, [t.tenant.id, m]);
    await db.withTenant(t.tenant.id, async (c) => {
      const key = 'uplk_test_0123456789abcdef';
      await c.query(`INSERT INTO wa_connections(tenant_id, base_url, api_key_enc, api_key_hint, webhook_secret, status, sandbox) VALUES ($1,'http://wa.invalid',$2,'uplk…cdef','whsec-test','connected',true)`, [t.tenant.id, crypto!.seal(key)]);
      await msg!.ensureTemplates(c, t.tenant.id);
    });
  }
  await db.withTenant(A.tenant.id, async (c) => {
    userA = (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id;
    const piece = (await c.query(`SELECT id FROM units WHERE code='piece' AND tenant_id=$1`, [A.tenant.id])).rows[0].id;
    const kg = (await c.query(`SELECT id FROM units WHERE code='kg' AND tenant_id=$1`, [A.tenant.id])).rows[0]?.id || piece;
    const ctx = { tenantId: A.tenant.id, userId: userA, modules: new Set(MODULES), canPrice: true, canCost: true, settings: {}, actor: { type: 'user', id: userA, label: 'owner' } } as any;
    for (const [key, name, price, weighed] of [['rice', 'أرز مصري', 35, true], ['pepsi-can', 'بيبسي كانز 330 مل', 15, false], ['pepsi-l', 'بيبسي 1 لتر', 25, false], ['bread', 'عيش فينو', 2, false], ['oil', 'زيت عافية 1 لتر', 92.5, false]] as const) {
      const id = await cat!.writeProduct(c, ctx, { kind: 'product', name, base_unit_id: weighed ? kg : piece, track_inventory: false, sold_by_weight: weighed, track_expiry: false, serial_kind: 'none', status: 'active', variants: [{ price, cost: price / 2, barcodes: [] }] } as any);
      V[key] = (await db!.row<any>(c, `SELECT id FROM product_variants WHERE tenant_id=$1 AND product_id=$2 AND is_default`, [A.tenant.id, id]))!.id;
    }
  });
  chat!.__clearCatalogCache();
});
after(async () => { ai?.__setTransportForTests(null); if (db) await db.pool.end(); });

test('each message is written down once; a shop without the feature keeps no copy of the text', { skip }, async () => {
  const a = await inbound(A.tenant.id, '01011110000', 'مرحبا');
  assert.equal(a.r, 'pending');
  assert.equal(await chat!.recordInbound(A.tenant.id, { message_id: a.id, phone: '01011110000', text: 'مرحبا' }), 'duplicate');
  const b = await inbound(B.tenant.id, '01011110000', '2 كيلو رز');
  assert.equal(b.r, 'off');
  const kept = await db!.tq(B.tenant.id, `SELECT text, outcome FROM chat_messages WHERE tenant_id=$1`, [B.tenant.id]);
  assert.deepEqual(kept.map((k: any) => [k.text, k.outcome]), [[null, 'off']]);
  // a picture is not read as text
  assert.equal((await inbound(A.tenant.id, '01011110000', '', 'image')).r, 'off');
});

test('conversation is ignored and leaves no cart', { skip }, async () => {
  const m = await inbound(A.tenant.id, '01011112222', 'السلام عليكم، الطلب اتأخر ليه؟');
  assert.equal(await chat!.processMessage(A.tenant.id, m.rowId), null);
  const r = await db!.tq(A.tenant.id, `SELECT outcome FROM chat_messages WHERE id=$1`, [m.rowId]);
  assert.equal(r[0].outcome, 'ignored');
  assert.equal((await db!.tq(A.tenant.id, `SELECT 1 FROM chat_carts WHERE tenant_id=$1`, [A.tenant.id])).length, 0);
});

let CLEAR: any;
test('a clear order goes straight back with the basket and a link', { skip }, async () => {
  const m = await inbound(A.tenant.id, '01033334444', 'عايز 2 كيلو رز و5 عيش فينو وزيت عافيه');
  CLEAR = await chat!.processMessage(A.tenant.id, m.rowId);
  assert.equal(CLEAR.status, 'sent');
  assert.match(CLEAR.code, /^CHAT-\d{6}$/);
  assert.deepEqual(CLEAR.lines.map((l: any) => [l.variant_id, Number(l.qty)]), [[V.rice, 2], [V.bread, 5], [V.oil, 1]]);
  const sent = await outbox(A.tenant.id, 'chat_cart');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to_phone, '+201033334444');
  assert.match(sent[0].body, /أرز مصري/);
  assert.match(sent[0].body, /172\.50/);                       // 70 + 10 + 92.50
  assert.match(sent[0].body, /\/s\/chat-a\/c\/[A-Za-z0-9_-]{20,}/);
});

let UNCLEAR: any;
test('an unclear order waits for a person; the customer is told it is being looked at', { skip }, async () => {
  const m = await inbound(A.tenant.id, '01055556666', '3 بيبسي و2 كيلو رز');
  UNCLEAR = await chat!.processMessage(A.tenant.id, m.rowId);
  assert.equal(UNCLEAR.status, 'review');
  assert.equal(UNCLEAR.review_reason, 'unclear_items');
  assert.deepEqual(UNCLEAR.lines.map((l: any) => l.variant_id), [V.rice]);
  assert.deepEqual(UNCLEAR.unresolved[0].candidates.map((c: any) => c.variant_id).sort(), [V['pepsi-can'], V['pepsi-l']].sort());
  assert.equal((await outbox(A.tenant.id, 'chat_received')).length, 1);
  assert.equal((await outbox(A.tenant.id, 'chat_cart')).length, 1, 'nothing priced goes out before a person looks');
  const note = await db!.tq(A.tenant.id, `SELECT title FROM notifications WHERE tenant_id=$1 AND kind='chat_order'`, [A.tenant.id]);
  assert.equal(note.length, 1);
});

test('the person fixes it from the catalogue, never from the request, and sends it', { skip }, async () => {
  const fixed = await db!.withTenant(A.tenant.id, (c) => chat!.setLines(c, A.tenant.id, UNCLEAR.id, [{ variant_id: V.rice, qty: 2 }, { variant_id: V['pepsi-can'], qty: 3 }], false));
  assert.deepEqual(fixed.unresolved, []);
  assert.equal(fixed.lines.find((l: any) => l.variant_id === V['pepsi-can'])!.price, 15);
  await assert.rejects(db!.withTenant(A.tenant.id, (c) => chat!.setLines(c, A.tenant.id, UNCLEAR.id, [{ variant_id: '00000000-0000-0000-0000-000000000000', qty: 1 }], false)), /no longer sold/);
  const sent = await db!.withTenant(A.tenant.id, async (c) => chat!.sendCart(c, A.tenant.id, await db!.row(c, `SELECT * FROM chat_carts WHERE id=$1`, [UNCLEAR.id]), 'owner'));
  assert.equal(sent.status, 'sent');
  assert.equal((await outbox(A.tenant.id, 'chat_cart')).length, 2);
});

test('the link signs the customer in as that number and hands back the basket; a sent-again link replaces it', { skip }, async () => {
  const body = (await outbox(A.tenant.id, 'chat_cart'))[0].body as string;
  const token = /\/c\/([A-Za-z0-9_-]+)/.exec(body)![1];
  const out = await db!.withTenant(A.tenant.id, (c) => chat!.claimCart(c, A.tenant.id, token));
  assert.equal(out.customer.phone, '+201033334444');
  assert.deepEqual(out.lines.map((l: any) => [l.variant_id, l.qty]), [[V.rice, 2], [V.bread, 5], [V.oil, 1]]);
  const again = await db!.withTenant(A.tenant.id, (c) => chat!.claimCart(c, A.tenant.id, token));
  assert.equal(again.customer.id, out.customer.id, 'opening twice is the same person');
  await assert.rejects(db!.withTenant(A.tenant.id, (c) => chat!.claimCart(c, A.tenant.id, 'not-a-real-token-at-all-xx')), /not found/i);
  // resending mints a new link and the old one stops working
  await db!.withTenant(A.tenant.id, async (c) => chat!.sendCart(c, A.tenant.id, await db!.row(c, `SELECT * FROM chat_carts WHERE id=$1`, [CLEAR.id]), 'owner'));
  await assert.rejects(db!.withTenant(A.tenant.id, (c) => chat!.claimCart(c, A.tenant.id, token)), /not found/i);
  // an expired link says so
  const fresh = (await outbox(A.tenant.id, 'chat_cart')).at(-1)!.body as string;
  const t2 = /\/c\/([A-Za-z0-9_-]+)/.exec(fresh)![1];
  await db!.pq(`SELECT set_config('app.bypass_rls','on',false)`);
  await db!.withTenant(A.tenant.id, (c) => c.query(`UPDATE chat_carts SET token_expires_at=now() - interval '1 minute' WHERE id=$1`, [CLEAR.id]));
  await assert.rejects(db!.withTenant(A.tenant.id, (c) => chat!.claimCart(c, A.tenant.id, t2)), /expired/);
  await db!.withTenant(A.tenant.id, (c) => c.query(`UPDATE chat_carts SET token_expires_at=now() + interval '1 hour' WHERE id=$1`, [CLEAR.id]));
});

test('the order the link leads to is a chat order, and only for the customer it was sent to', { skip }, async () => {
  const cust = await db!.tq(A.tenant.id, `SELECT id FROM customers WHERE tenant_id=$1 AND phone='+201033334444'`, [A.tenant.id]);
  const other = await db!.tq(A.tenant.id, `INSERT INTO customers(tenant_id, code, name, phone) VALUES ($1,'CUS-X','غريب','+201099990000') RETURNING id`, [A.tenant.id]);
  assert.equal(await db!.withTenant(A.tenant.id, (c) => chat!.lockCartForOrder(c, A.tenant.id, CLEAR.id, other[0].id)), false);
  assert.equal(await db!.withTenant(A.tenant.id, (c) => chat!.lockCartForOrder(c, A.tenant.id, CLEAR.id, cust[0].id)), true);
  await db!.withTenant(A.tenant.id, (c) => chat!.markOrdered(c, A.tenant.id, CLEAR.id, '00000000-0000-0000-0000-00000000abcd'));
  const k = await db!.tq(A.tenant.id, `SELECT status FROM chat_carts WHERE id=$1`, [CLEAR.id]);
  assert.equal(k[0].status, 'ordered');
  assert.equal(await db!.withTenant(A.tenant.id, (c) => chat!.lockCartForOrder(c, A.tenant.id, CLEAR.id, cust[0].id)), false, 'an ordered basket cannot make a second order');
});

test('a flood from one number is cut off', { skip }, async () => {
  const phone = '01077778888';
  const outcomes: (any | null)[] = [];
  for (let i = 0; i < 8; i++) { const m = await inbound(A.tenant.id, phone, `${i + 1} عيش فينو`); outcomes.push(await chat!.processMessage(A.tenant.id, m.rowId)); }
  assert.equal(outcomes.filter(Boolean).length, 6);
  const limited = await db!.tq(A.tenant.id, `SELECT count(*)::int AS n FROM chat_messages WHERE tenant_id=$1 AND phone='+201077778888' AND outcome='rate_limited'`, [A.tenant.id]);
  assert.equal(limited[0].n, 2);
});

test('the model settles only what it is offered; an invented product is thrown away', { skip }, async () => {
  await db!.pq(`INSERT INTO platform_settings(key, value) VALUES ('assistant', $1) ON CONFLICT (key) DO UPDATE SET value=$1`, [JSON.stringify({ base_url: 'http://model.invalid/v1', model: 'stub', daily_cap: 50 })]);
  await db!.pq(`INSERT INTO tenant_modules(tenant_id, module, enabled) VALUES ($1,'ai',true) ON CONFLICT (tenant_id, module) DO UPDATE SET enabled=true`, [A.tenant.id]);
  let offered = '';
  ai!.__setTransportForTests(async (_s, body) => {
    offered = body.messages[1].content;
    const list: string[] = offered.split('\n').filter((l: string) => /^\d+: /.test(l));
    const can = list.findIndex((l) => l.includes('كانز'));
    return { choices: [{ message: { content: JSON.stringify({ lines: [{ i: can, qty: 3 }, { i: 999, qty: 50 }], unclear: [] }) } }], usage: { prompt_tokens: 50, completion_tokens: 10 } };
  });
  const m = await inbound(A.tenant.id, '01012121212', '3 بيبسي');
  const k: any = await chat!.processMessage(A.tenant.id, m.rowId);
  assert.equal(k.parser, 'ai');
  assert.equal(k.status, 'sent');
  assert.deepEqual(k.lines.map((l: any) => [l.variant_id, Number(l.qty), l.source]), [[V['pepsi-can'], 3, 'ai']]);
  assert.match(offered, /بيبسي كانز/);
  const turns = await db!.tq(A.tenant.id, `SELECT question FROM assistant_turns WHERE tenant_id=$1`, [A.tenant.id]);
  assert.match(turns[0].question, /^chat-order:/);
  // a model that fails leaves the cart for a person, it does not lose the message
  ai!.__setTransportForTests(async () => { throw new Error('down'); });
  const m2 = await inbound(A.tenant.id, '01013131313', '2 بيبسي');
  const k2: any = await chat!.processMessage(A.tenant.id, m2.rowId);
  assert.equal(k2.status, 'review');
  assert.equal(k2.parser, 'rules');
});
