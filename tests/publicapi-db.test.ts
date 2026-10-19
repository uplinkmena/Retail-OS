/**
 * The machine door, against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * The claims worth proving are the ones a shop would argue about: the row holds nothing that opens the
 * door, revoking is immediate because nothing is cached, offboarding the person a key acts as closes the
 * integrations they opened, a key is never more than its scopes, and a retry does the work once.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const plat = url ? require('../src/modules/platform/service') as typeof import('../src/modules/platform/service') : null;
const guard = url ? require('../src/modules/publicapi/guard') as typeof import('../src/modules/publicapi/guard') : null;
const keys = url ? require('../src/modules/publicapi/keys') as typeof import('../src/modules/publicapi/keys') : null;
const idem = url ? require('../src/modules/publicapi/idempotency') as typeof import('../src/modules/publicapi/idempotency') : null;
const scopes = url ? require('../src/catalog/api-scopes') as typeof import('../src/catalog/api-scopes') : null;
const perms = url ? require('../src/catalog/permissions') as typeof import('../src/catalog/permissions') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const platformActor = { type: 'platform' as const, id: null, label: 'test' };
let tenantId = ''; let ownerId = ''; let branchId = '';

/** Mints a key straight into the table, the way the route does. */
async function makeKey(o: { scopes: string[]; branchId?: string | null; expiresAt?: string | null; actsAs?: string } = { scopes: ['catalog.read'] }) {
  const m = keys!.mint();
  const r = await db!.pone<any>(`INSERT INTO api_keys (tenant_id, name, key_hash, key_hint, scopes, acts_as_user_id, branch_id, expires_at, created_by)
    VALUES ($1,'تجربة',$2,$3,$4,$5,$6,$7,$5) RETURNING id`,
    [tenantId, m.hash, m.hint, o.scopes, o.actsAs || ownerId, o.branchId ?? null, o.expiresAt ?? null]);
  return { id: r!.id, secret: m.key, hint: m.hint };
}

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'trendora_cloud_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  const r = await plat!.createStore({ template: 'GROCERY', name: 'محل الربط', slug: 'api-a', owner: { name: 'احمد علي', username: 'owner' }, branch: { name: 'الفرع الرئيسي' } }, platformActor);
  tenantId = r.tenant.id; ownerId = r.owner.id;
  branchId = (await db.pone<any>(`SELECT id FROM branches WHERE tenant_id=$1`, [tenantId]))!.id;
  await db.pq(`INSERT INTO tenant_modules(tenant_id, module, enabled) VALUES ($1,'api_access',true)
               ON CONFLICT (tenant_id, module) DO UPDATE SET enabled=true`, [tenantId]);
});
after(async () => { if (db) await db.pool.end(); });

test('the row holds nothing that opens the door: only a hash and a hint', { skip }, async () => {
  const k = await makeKey();
  const r = await db!.pone<any>(`SELECT key_hash, key_hint FROM api_keys WHERE id=$1`, [k.id]);
  assert.match(r!.key_hash, /^[0-9a-f]{64}$/);
  assert.equal(r!.key_hash.includes(k.secret), false, 'the key itself is nowhere in the row');
  assert.match(r!.key_hint, /^rosk_live_…[A-Za-z0-9_-]{4}$/, 'the hint tells two keys apart without being one');
  assert.equal(JSON.stringify(keys!.keyView(await db!.pone<any>(`SELECT * FROM api_keys WHERE id=$1`, [k.id]))).includes(k.secret), false);
});

test('a key becomes a principal that is exactly its scopes, and never an owner', { skip }, async () => {
  const k = await makeKey({ scopes: ['catalog.read', 'customers.write'] });
  const { staff, tenant, key } = await guard!.authenticateKey(k.secret);
  assert.equal(tenant.id, tenantId);
  assert.equal(key.scopes.length, 2);
  assert.equal(staff.isOwner, false, 'a key is never an owner, whoever it acts as');
  assert.equal(staff.permissions.has('product.view'), true);
  assert.equal(staff.permissions.has('customer.manage'), true);
  assert.equal(staff.permissions.has('pos.sell'), false, 'the till is not reachable by any scope');
  assert.equal(staff.permissions.has('product.cost'), false, 'cost is asked for by name or not at all');
  assert.equal(staff.allBranches, true, 'a key with no branch sees the store');

  const bound = await makeKey({ scopes: ['inventory.read'], branchId });
  const b = await guard!.authenticateKey(bound.secret);
  assert.equal(b.staff.allBranches, false);
  assert.deepEqual(b.staff.branchIds, [branchId]);
});

test('an unknown key learns nothing, and a known one is told what is wrong with it', { skip }, async () => {
  await assert.rejects(() => guard!.authenticateKey('rosk_live_nothing'), /not recognised/);

  const revoked = await makeKey();
  await db!.pq(`UPDATE api_keys SET status='revoked' WHERE id=$1`, [revoked.id]);
  await assert.rejects(() => guard!.authenticateKey(revoked.secret), /revoked/i, 'revoking is immediate: nothing caches a key');

  const expired = await makeKey({ scopes: ['catalog.read'], expiresAt: new Date(Date.now() - 60_000).toISOString() });
  await assert.rejects(() => guard!.authenticateKey(expired.secret), /expired/i);
});

test('offboarding the person a key acts as closes the integrations they opened', { skip }, async () => {
  const staffRow = await db!.pone<any>(`INSERT INTO users (tenant_id, username, name, password_hash, is_owner, all_branches)
    VALUES ($1,'integrator','مسؤول الربط','x',false,true) RETURNING id`, [tenantId]);
  const k = await makeKey({ scopes: ['catalog.read'], actsAs: staffRow!.id });
  await guard!.authenticateKey(k.secret);

  await db!.pq(`UPDATE users SET status='disabled' WHERE id=$1`, [staffRow!.id]);
  await assert.rejects(() => guard!.authenticateKey(k.secret), /no longer active/);

  await db!.pq(`UPDATE users SET status='active' WHERE id=$1`, [staffRow!.id]);
  await db!.pq(`UPDATE users SET deleted_at=now() WHERE id=$1`, [staffRow!.id]);
  await assert.rejects(() => guard!.authenticateKey(k.secret), /not recognised/, 'a deleted person takes the key with them');
});

test('a suspended store cannot keep trading through a key, and a store without the module has no door', { skip }, async () => {
  const k = await makeKey();
  await db!.pq(`UPDATE tenants SET status='suspended' WHERE id=$1`, [tenantId]);
  await assert.rejects(() => guard!.authenticateKey(k.secret), /suspended/i);
  await db!.pq(`UPDATE tenants SET status='active' WHERE id=$1`, [tenantId]);

  await db!.pq(`UPDATE tenant_modules SET enabled=false WHERE tenant_id=$1 AND module='api_access'`, [tenantId]);
  await assert.rejects(() => guard!.authenticateKey(k.secret), /api_access/);
  await db!.pq(`UPDATE tenant_modules SET enabled=true WHERE tenant_id=$1 AND module='api_access'`, [tenantId]);
});

test('no scope reaches the till, the drawer, credit, staff, roles, settings, the log or WhatsApp', { skip }, async () => {
  const all = scopes!.permissionsForScopes(scopes!.SCOPE_KEYS as string[]);
  for (const p of all) {
    for (const forbidden of scopes!.NEVER_REACHABLE) {
      assert.equal(p.startsWith(forbidden), false, `scope map reaches ${p}, which is behind ${forbidden}`);
    }
  }
  const known = new Set(perms!.PERMISSIONS as string[]);
  for (const p of all) assert.equal(known.has(p), true, `${p} is not a permission that exists`);
  assert.equal(scopes!.isScope('api.manage'), false, 'there is no scope that mints a key');
});

test('the same Idempotency-Key replays the first answer; a different body is a conflict', { skip }, async () => {
  const k = await makeKey({ scopes: ['customers.write'] });
  await db!.withTenant(tenantId, async (c) => {
    const key = 'retry-0001-abcd';
    const first = { tenantId, keyId: k.id, key, bodySha: idem!.bodySha({ name: 'أحمد' }) };
    assert.equal(await idem!.priorAnswer(c, first), null, 'nothing yet');
    await idem!.writeReceipt(c, { ...first, method: 'POST', path: '/customers', status: 201, response: { id: 'x', name: 'أحمد' } });

    const replay = await idem!.priorAnswer(c, first);
    assert.equal(replay!.status, 201);
    assert.equal(replay!.response.name, 'أحمد', 'the same answer, not a second customer');

    await assert.rejects(() => idem!.priorAnswer(c, { ...first, bodySha: idem!.bodySha({ name: 'محمد' }) }),
      /different body/, 'the client changed its mind; we did not');
  });
});

test('two concurrent replays cannot both do the work — the unique index decides', { skip }, async () => {
  const k = await makeKey({ scopes: ['customers.write'] });
  const key = 'race-0002-abcd';
  const one = db!.withTenant(tenantId, (c) => idem!.writeReceipt(c, { tenantId, keyId: k.id, key, method: 'POST', path: '/customers', bodySha: 'a', status: 201, response: { n: 1 } }));
  const two = db!.withTenant(tenantId, (c) => idem!.writeReceipt(c, { tenantId, keyId: k.id, key, method: 'POST', path: '/customers', bodySha: 'a', status: 201, response: { n: 2 } }));
  const settled = await Promise.allSettled([one, two]);
  assert.equal(settled.filter((s) => s.status === 'fulfilled').length, 1, 'exactly one wins');
  const n = await db!.pone<any>(`SELECT count(*)::int AS n FROM api_idempotency WHERE key=$1`, [key]);
  assert.equal(n!.n, 1);
});

test('a receipt can be swept, which is exactly why it is not append-only', { skip }, async () => {
  const k = await makeKey({ scopes: ['customers.write'] });
  await db!.withTenant(tenantId, (c) => idem!.writeReceipt(c, { tenantId, keyId: k.id, key: 'old-0003-abcd', method: 'POST', path: '/x', bodySha: 'a', status: 201, response: {} }));
  await db!.pq(`UPDATE api_idempotency SET at = now() - interval '30 days' WHERE key='old-0003-abcd'`);
  await db!.pq(`DELETE FROM api_idempotency WHERE at < now() - make_interval(days => 7)`);
  assert.equal((await db!.pone<any>(`SELECT count(*)::int AS n FROM api_idempotency WHERE key='old-0003-abcd'`))!.n, 0);
});

test('one store cannot see another store keys', { skip }, async () => {
  const other = await plat!.createStore({ template: 'GROCERY', name: 'محل تاني', slug: 'api-b', owner: { name: 'سعيد محمد', username: 'owner' }, branch: { name: 'الفرع الرئيسي' } }, platformActor);
  await makeKey();
  const seen = await db!.withTenant(other.tenant.id, (c) => db!.rows<any>(c, `SELECT id FROM api_keys`));
  assert.equal(seen.length, 0, 'RLS, not a WHERE clause we remembered to write');
});

test('updating a product through the API is a merge: an unmentioned variant or unit survives', { skip }, async () => {
  const cat = require('../src/modules/catalog/service') as typeof import('../src/modules/catalog/service');
  const piece = (await db!.pone<any>(`SELECT id FROM units WHERE code='piece' AND tenant_id=$1`, [tenantId]))!.id;
  const carton = (await db!.pone<any>(`SELECT id FROM units WHERE code='carton' AND tenant_id=$1`, [tenantId]))?.id
    || (await db!.pone<any>(`INSERT INTO units(tenant_id, code, name, symbol, kind) VALUES ($1,'carton','كرتونة','ctn','count') RETURNING id`, [tenantId]))!.id;
  await db!.pq(`INSERT INTO tenant_modules(tenant_id, module, enabled) VALUES ($1,'variants',true) ON CONFLICT (tenant_id, module) DO UPDATE SET enabled=true`, [tenantId]);
  const ctx = { tenantId, userId: ownerId, modules: new Set(['catalog', 'inventory', 'pos', 'variants']), canPrice: true, canCost: true, settings: {}, actor: { type: 'user' as const, id: ownerId, label: 'owner' } };
  const id = await db!.withTenant(tenantId, (c) => cat.writeProduct(c, ctx as any, {
    kind: 'product', name: 'زيت', base_unit_id: piece, track_inventory: true, sold_by_weight: false, track_expiry: false, serial_kind: 'none', status: 'active',
    variant_options: [{ name: 'الحجم', values: ['1ل', '2ل'] }],
    variants: [{ name: '1ل', options: { 'الحجم': '1ل' }, price: 60, cost: 40 }, { name: '2ل', options: { 'الحجم': '2ل' }, price: 110, cost: 80 }],
    units: [{ unit_id: carton, factor: 12, price: 650 }],
  } as any));
  const before = await db!.withTenant(tenantId, (c) => cat.productView(c, tenantId, id, true));
  assert.equal(before.variants.length, 2); assert.equal(before.units.length, 1);
  const two = before.variants.find((v: any) => v.name === '2ل');

  // the merge helper is what the route calls; it is exercised here without HTTP
  const routes = require('../src/modules/publicapi/routes') as any;
  const merged = routes.mergeProductForTests(before, { name: 'زيت عباد الشمس', variants: [{ id: two.id, price: 120 }] });
  await db!.withTenant(tenantId, (c) => cat.writeProduct(c, ctx as any, merged, id));
  const after = await db!.withTenant(tenantId, (c) => cat.productView(c, tenantId, id, true));
  assert.equal(after.name, 'زيت عباد الشمس');
  assert.equal(after.variants.length, 2, 'the variant the caller did not mention is still there — the staff route would have archived it');
  assert.equal(Number(after.variants.find((v: any) => v.name === '2ل').price), 120);
  assert.equal(Number(after.variants.find((v: any) => v.name === '1ل').price), 60, 'and untouched');
  assert.equal(after.units.length, 1, 'the carton survived too');
});

test('the order and sale detail queries run against the real schema (the columns a typo would invent)', { skip }, async () => {
  // no rows are needed: an unknown column fails at parse time, an empty result does not
  await db!.withTenant(tenantId, async (c) => {
    await db!.rows<any>(c, `SELECT id, variant_id, name, qty, unit_price, total FROM order_lines WHERE order_id=$1 AND tenant_id=$2 ORDER BY sort`, ['00000000-0000-0000-0000-000000000000', tenantId]);
    await db!.rows<any>(c, `SELECT at, status, note, actor_label FROM order_events WHERE order_id=$1 AND tenant_id=$2 ORDER BY at`, ['00000000-0000-0000-0000-000000000000', tenantId]);
    await db!.rows<any>(c, `SELECT id, variant_id, name, qty, unit_price, discount_amount AS discount, total, unit_cost FROM sale_lines WHERE sale_id=$1 AND tenant_id=$2 ORDER BY sort`, ['00000000-0000-0000-0000-000000000000', tenantId]);
    await db!.rows<any>(c, `SELECT method, amount, at FROM sale_payments WHERE sale_id=$1 AND tenant_id=$2 ORDER BY at`, ['00000000-0000-0000-0000-000000000000', tenantId]);
    await db!.rows<any>(c, `SELECT s.id, s.code AS number, s.status, s.branch_id, s.register_id, s.customer_id, s.total, s.tax_total, s.discount_total, s.cost_total, s.completed_at FROM sales s WHERE s.tenant_id=$1 LIMIT 1`, [tenantId]);
  });
});
