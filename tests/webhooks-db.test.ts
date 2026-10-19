/**
 * Outgoing webhooks, against a real PostgreSQL (TEST_DATABASE_URL, wiped here). The network is replaced by
 * a stand-in receiver so the claims can be about what this system does, not about somebody's server.
 *
 * The claims: nothing is written for a topic nobody subscribed to; the payload is frozen and carries no
 * phone; every attempt is signed over the same bytes; a receiver that keeps failing is retried on the
 * ladder and then declared dead without taking the shop's other endpoints with it; and an address that
 * points inside our own network is refused before anything is saved.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'crypto';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const plat = url ? require('../src/modules/platform/service') as typeof import('../src/modules/platform/service') : null;
const crypto = url ? require('../src/platform/crypto') as typeof import('../src/platform/crypto') : null;
const outbound = url ? require('../src/modules/webhooks/outbound') as typeof import('../src/modules/webhooks/outbound') : null;
const svc = url ? require('../src/modules/webhooks/service') as typeof import('../src/modules/webhooks/service') : null;
const hooks = url ? require('../src/modules/messaging/hooks') as typeof import('../src/modules/messaging/hooks') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const platformActor = { type: 'platform' as const, id: null, label: 'test' };
let tenantId = '';
const SECRET = 'whsec_test_secret_value_0001';

/** What the stand-in receiver saw, and what it will answer next. */
const seen: { url: string; headers: Record<string, string>; body: string }[] = [];
let answer: { status: number } = { status: 200 };

async function endpoint(topics: string[], status = 'active'): Promise<string> {
  const r = await db!.pone<any>(`INSERT INTO webhook_endpoints (tenant_id, url, topics, status, secret_enc, secret_hint)
    VALUES ($1,$2,$3,$4,$5,'whsec_…0001') RETURNING id`, [tenantId, `https://receiver.example/${crypto!.randomToken(4)}`, topics, status, crypto!.seal(SECRET)]);
  return r!.id;
}
const emitSale = (sale: any) => db!.withTenant(tenantId, (c) => svc!.emitEvent(c, tenantId, {
  topic: 'sale.completed', subject: { type: 'sale', id: sale.id, label: sale.code }, branchId: null,
  payload: { id: sale.id, code: sale.code, total: sale.total },
}));

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'trendora_cloud_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  const r = await plat!.createStore({ template: 'GROCERY', name: 'محل الإشعارات', slug: 'wh-a', owner: { name: 'احمد علي', username: 'owner' }, branch: { name: 'الفرع الرئيسي' } }, platformActor);
  tenantId = r.tenant.id;
  await db.pq(`INSERT INTO tenant_modules(tenant_id, module, enabled) VALUES ($1,'api_access',true) ON CONFLICT (tenant_id, module) DO UPDATE SET enabled=true`, [tenantId]);
  // the network, replaced through the one seam the service offers for exactly this
  svc!.__setTransportForTests(async (u: URL, body: string, headers: Record<string, string>) => {
    seen.push({ url: u.toString(), headers, body });
    return { status: answer.status, ms: 3, ...(answer.status === 0 ? { error: 'ECONNREFUSED' } : {}) };
  });
});
after(async () => { if (db) await db.pool.end(); });

test('nothing is written for a topic nobody subscribed to, and a paused endpoint gets the record but no delivery', { skip }, async () => {
  assert.equal(await emitSale({ id: '00000000-0000-0000-0000-000000000001', code: 'S-1', total: 10 }), null);
  assert.equal((await db!.pone<any>(`SELECT count(*)::int AS n FROM webhook_events`))!.n, 0, 'no listener, no row');

  const paused = await endpoint(['sale.completed'], 'paused');
  const ev = await emitSale({ id: '00000000-0000-0000-0000-000000000002', code: 'S-2', total: 20 });
  assert.ok(ev, 'a paused endpoint still counts as a listener for the record');
  assert.equal((await db!.pone<any>(`SELECT count(*)::int AS n FROM webhook_deliveries WHERE endpoint_id=$1`, [paused]))!.n, 0, 'but nothing queues up behind it');
  await db!.pq(`UPDATE webhook_endpoints SET status='deleted' WHERE id=$1`, [paused]);
});

test('a delivery is signed over exactly the bytes sent, and the payload carries no phone', { skip }, async () => {
  const ep = await endpoint(['sale.completed', 'customer.created']);
  seen.length = 0; answer = { status: 200 };
  await emitSale({ id: '00000000-0000-0000-0000-000000000003', code: 'S-3', total: 30 });
  await db!.withTenant(tenantId, (c) => hooks!.onCustomerCreated(c, tenantId, { id: '00000000-0000-0000-0000-000000000009', name: '01012345678', phone: '+201012345678' }));
  await svc!.webhookTick();

  assert.equal(seen.length, 2, 'both were sent in one round');
  const sale = seen.find((s) => s.headers['x-uplink-topic'] === 'sale.completed')!;
  const ts = Number(sale.headers['x-uplink-timestamp']);
  const expect = `sha256=${createHmac('sha256', SECRET).update(`${ts}.${sale.body}`).digest('hex')}`;
  assert.equal(sale.headers['x-uplink-signature'], expect, 'the receiver can verify it with the secret and nothing else');
  const parsed = JSON.parse(sale.body);
  assert.equal(parsed.topic, 'sale.completed');
  assert.equal(typeof parsed.seq, 'number', 'a per-shop sequence a receiver can sort by');
  assert.equal(parsed.data.total, 30);

  const cust = seen.find((s) => s.headers['x-uplink-topic'] === 'customer.created')!;
  assert.equal(cust.body.includes('0101234'), false, 'a customer named by their phone is not named at all');

  const rows = await db!.pq<any>(`SELECT status, attempts, response_status FROM webhook_deliveries WHERE endpoint_id=$1`, [ep]);
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.status === 'sent' && r.attempts === 1 && r.response_status === 200));
  await db!.pq(`UPDATE webhook_endpoints SET status='deleted' WHERE id=$1`, [ep]);
});

test('a failing receiver climbs the ladder, then the delivery fails; ten in a row and the endpoint is dead', { skip }, async () => {
  const ep = await endpoint(['sale.completed']);
  const other = await endpoint(['sale.completed']);
  answer = { status: 500 };

  // one delivery, driven through every rung by moving its next attempt into the past between rounds
  await emitSale({ id: '00000000-0000-0000-0000-000000000010', code: 'S-10', total: 1 });
  for (let i = 0; i < svc!.MAX_ATTEMPTS; i++) {
    await db!.pq(`UPDATE webhook_deliveries SET next_attempt_at=now() WHERE endpoint_id=$1 AND status='queued'`, [ep]);
    await svc!.webhookTick();
  }
  const d = await db!.pone<any>(`SELECT status, attempts, error FROM webhook_deliveries WHERE endpoint_id=$1`, [ep]);
  assert.equal(d!.attempts, svc!.MAX_ATTEMPTS, 'every rung was tried');
  assert.equal(d!.status, 'failed');
  assert.match(d!.error, /HTTP 500/);
  const e1 = await db!.pone<any>(`SELECT status, consecutive_failures FROM webhook_endpoints WHERE id=$1`, [ep]);
  assert.equal(e1!.status, 'active', 'one failed delivery is a bad afternoon, not a dead server');
  assert.equal(e1!.consecutive_failures, 1);

  // nine more, quickly: each runs its ladder and fails
  for (let n = 0; n < svc!.DEAD_AFTER - 1; n++) {
    await emitSale({ id: `00000000-0000-0000-0000-0000000000${String(20 + n).padStart(2, '0')}`, code: `S-${20 + n}`, total: 1 });
    for (let i = 0; i < svc!.MAX_ATTEMPTS; i++) {
      await db!.pq(`UPDATE webhook_deliveries SET next_attempt_at=now() WHERE status='queued'`);
      await svc!.webhookTick();
    }
  }
  const e2 = await db!.pone<any>(`SELECT status FROM webhook_endpoints WHERE id=$1`, [ep]);
  assert.equal(e2!.status, 'dead');
  const o = await db!.pone<any>(`SELECT status FROM webhook_endpoints WHERE id=$1`, [other]);
  assert.equal(o!.status, 'dead', 'the stand-in answered 500 to both, so both are dead — one endpoint never decides for another');
  const note = await db!.pone<any>(`SELECT count(*)::int AS n FROM notifications WHERE tenant_id=$1 AND kind='webhook_dead'`, [tenantId]);
  assert.equal(note!.n, 2, 'and the shop was told, once per endpoint');

  // a dead endpoint still gets the event on the record and nothing in its queue
  const before = (await db!.pone<any>(`SELECT count(*)::int AS n FROM webhook_events WHERE tenant_id=$1`, [tenantId]))!.n;
  await emitSale({ id: '00000000-0000-0000-0000-000000000099', code: 'S-99', total: 1 });
  assert.equal((await db!.pone<any>(`SELECT count(*)::int AS n FROM webhook_events WHERE tenant_id=$1`, [tenantId]))!.n, before + 1);
  assert.equal((await db!.pone<any>(`SELECT count(*)::int AS n FROM webhook_deliveries WHERE endpoint_id=$1 AND status='queued'`, [ep]))!.n, 0);
  await db!.pq(`UPDATE webhook_endpoints SET status='deleted' WHERE id IN ($1,$2)`, [ep, other]);
  answer = { status: 200 };
});

test('an address inside our own network is refused before anything is saved', { skip }, async () => {
  delete process.env.WEBHOOKS_ALLOW_PRIVATE;
  await assert.rejects(() => outbound!.vetUrl('https://127.0.0.1/hook'), /inside a network/);
  await assert.rejects(() => outbound!.vetUrl('https://169.254.169.254/latest/meta-data'), /inside a network/, 'the cloud metadata address, always');
  await assert.rejects(() => outbound!.vetUrl('https://10.0.0.5/hook'), /private_network/);
  await assert.rejects(() => outbound!.vetUrl('https://192.168.1.100/hook'), /private_network/);
  await assert.rejects(() => outbound!.vetUrl('http://example.com/hook'), /https/, 'cleartext is not an option on the shared service');
  await assert.rejects(() => outbound!.vetUrl('https://user:pw@example.com/hook'), /Credentials/);

  process.env.WEBHOOKS_ALLOW_PRIVATE = '1';
  const u = await outbound!.vetUrl('http://192.168.1.100/hook');
  assert.equal(u.hostname, '192.168.1.100', 'a copy on a shop’s own network may talk to that network');
  await assert.rejects(() => outbound!.vetUrl('https://127.0.0.1/hook'), /inside a network/, 'but never to itself');
  delete process.env.WEBHOOKS_ALLOW_PRIVATE;
});

test('the record of what the shop told the world cannot be edited, and another shop cannot see it', { skip }, async () => {
  await assert.rejects(() => db!.pq(`UPDATE webhook_events SET payload='{}'`), /append/i);
  await assert.rejects(() => db!.pq(`DELETE FROM webhook_events`), /append/i);
  const other = await plat!.createStore({ template: 'GROCERY', name: 'محل تاني', slug: 'wh-b', owner: { name: 'سعيد محمد', username: 'owner' }, branch: { name: 'الفرع الرئيسي' } }, platformActor);
  const seenByOther = await db!.withTenant(other.tenant.id, (c) => db!.rows<any>(c, `SELECT id FROM webhook_events`));
  assert.equal(seenByOther.length, 0);
  const seqs = await db!.pq<any>(`SELECT seq FROM webhook_events WHERE tenant_id=$1 ORDER BY seq`, [tenantId]);
  assert.equal(seqs[0].seq, '1', 'the sequence starts at one for each shop');
  assert.equal(new Set(seqs.map((s) => s.seq)).size, seqs.length, 'and never repeats');
});
