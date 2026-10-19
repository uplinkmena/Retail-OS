/**
 * The stock engine against a real PostgreSQL (TEST_DATABASE_URL = trendora_cloud_test, wiped here): balances and the
 * append-only ledger, weighted average cost, the negative-stock guard, FEFO on expiry lots, serial/IMEI tracking,
 * transfers (including a short delivery), counts posted against live stock, approvals, reservations and isolation.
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
const doc = url ? require('../src/modules/inventory/documents') as typeof import('../src/modules/inventory/documents') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const platformActor = { type: 'platform' as const, id: null, label: 'test' };
const MODULES = new Set(['catalog', 'inventory', 'warehouses', 'batches_expiry', 'serials', 'variants', 'weights']);
let A: any, B: any, userA: string, WH: string, WH2: string, pieceA: string, userB: string, whB: string, pieceB: string;

const ctx = (tenantId: string, settings: any = {}) => ({ tenantId, actor: { type: 'user' as const, id: null, label: 'tester' }, settings: inv!.invSettings(settings) });
const opts = (userId: string) => ({ modules: MODULES, userId });
const catCtx = (tenantId: string, userId: string) => ({ tenantId, userId, modules: MODULES, canPrice: true, canCost: true, settings: {}, actor: { type: 'user' as const, id: userId, label: 'owner' } });

/** Creates a product with one variant and returns that variant's id. */
async function product(tenantId: string, userId: string, unit: string, name: string, extra: any = {}): Promise<string> {
  return db!.withTenant(tenantId, async (c) => {
    const id = await cat!.writeProduct(c, catCtx(tenantId, userId) as any, {
      kind: 'product', name, base_unit_id: unit, track_inventory: true, sold_by_weight: false, track_expiry: false,
      serial_kind: 'none', status: 'active', variants: [{ price: 100, cost: 60 }], ...extra,
    } as any);
    const v = await db!.row<any>(c, `SELECT id FROM product_variants WHERE tenant_id=$1 AND product_id=$2 AND is_default`, [tenantId, id]);
    return v!.id as string;
  });
}
const level = (tenantId: string, variantId: string, warehouseId: string) =>
  db!.tone<any>(tenantId, `SELECT on_hand, reserved, avg_cost, incoming FROM stock_levels WHERE tenant_id=$1 AND variant_id=$2 AND warehouse_id=$3`, [tenantId, variantId, warehouseId]);
const moves = (tenantId: string, variantId: string) =>
  db!.tq<any>(tenantId, `SELECT qty, balance_after, unit_cost, value, reason, doc_code FROM stock_moves WHERE tenant_id=$1 AND variant_id=$2 ORDER BY id`, [tenantId, variantId]);

/** Creates an adjustment and posts it in one transaction, the way the HTTP route does. */
async function adjust(tenantId: string, userId: string, input: any, settings: any = {}) {
  return db!.withTenant(tenantId, async (c) => {
    const d = await doc!.createAdjustment(c, ctx(tenantId, settings), { ...input, created_by: userId }, opts(userId));
    return doc!.postAdjustment(c, ctx(tenantId, settings), d.id, opts(userId));
  });
}

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'trendora_cloud_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  A = await plat!.createStore({ template: 'ENTERPRISE_RETAIL', name: 'مخزن أ', slug: 'inv-a', owner: { name: 'A', username: 'owner' }, branch: { name: 'الفرع الرئيسي' } }, platformActor);
  B = await plat!.createStore({ template: 'GROCERY', name: 'مخزن ب', slug: 'inv-b', owner: { name: 'B', username: 'owner' }, branch: { name: 'الفرع الرئيسي' } }, platformActor);
  const a = await db.withTenant(A.tenant.id, async (c) => ({
    user: (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id,
    wh: (await c.query(`SELECT id FROM warehouses WHERE tenant_id=$1`, [A.tenant.id])).rows[0].id,
    piece: (await c.query(`SELECT id FROM units WHERE code='piece' AND tenant_id=$1`, [A.tenant.id])).rows[0].id,
    wh2: (await c.query(`INSERT INTO warehouses(tenant_id, code, name, kind) VALUES ($1,'WH-2','مخزن الفرع التاني','central') RETURNING id`, [A.tenant.id])).rows[0].id,
  }));
  userA = a.user; WH = a.wh; WH2 = a.wh2; pieceA = a.piece;
  const b = await db.withTenant(B.tenant.id, async (c) => ({
    user: (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id,
    wh: (await c.query(`SELECT id FROM warehouses WHERE tenant_id=$1`, [B.tenant.id])).rows[0].id,
    piece: (await c.query(`SELECT id FROM units WHERE code='piece' AND tenant_id=$1`, [B.tenant.id])).rows[0].id,
  }));
  userB = b.user; whB = b.wh; pieceB = b.piece;
});
after(async () => { if (db) await db.pool.end(); });

test('receiving stock writes one ledger row and sets the balance', { skip }, async () => {
  const v = await product(A.tenant.id, userA, pieceA, 'شاحن سريع');
  await adjust(A.tenant.id, userA, { warehouse_id: WH, kind: 'receive', reason: 'أول استلام', lines: [{ variant_id: v, qty: 10, unit_cost: 8 }] });
  const l = await level(A.tenant.id, v, WH);
  assert.equal(Number(l.on_hand), 10);
  assert.equal(Number(l.avg_cost), 8);
  const m = await moves(A.tenant.id, v);
  assert.equal(m.length, 1);
  assert.equal(Number(m[0].qty), 10);
  assert.equal(Number(m[0].balance_after), 10);
  assert.match(m[0].doc_code, /^ADJ-\d{6}$/);
});

test('cost is a weighted average, and an outgoing move is valued at it', { skip }, async () => {
  const v = await product(A.tenant.id, userA, pieceA, 'كابل USB');
  await adjust(A.tenant.id, userA, { warehouse_id: WH, kind: 'receive', lines: [{ variant_id: v, qty: 10, unit_cost: 8 }] });
  await adjust(A.tenant.id, userA, { warehouse_id: WH, kind: 'receive', lines: [{ variant_id: v, qty: 10, unit_cost: 12 }] });
  assert.equal(Number((await level(A.tenant.id, v, WH)).avg_cost), 10);
  await adjust(A.tenant.id, userA, { warehouse_id: WH, kind: 'damage', reason: 'اتكسر', lines: [{ variant_id: v, qty: 5 }] });
  const l = await level(A.tenant.id, v, WH);
  assert.equal(Number(l.on_hand), 15);
  assert.equal(Number(l.avg_cost), 10, 'issuing stock does not change the average');
  const m = await moves(A.tenant.id, v);
  assert.equal(Number(m[2].qty), -5);
  assert.equal(Number(m[2].value), -50);
});

test('stock cannot go negative unless the store allows it', { skip }, async () => {
  const v = await product(A.tenant.id, userA, pieceA, 'ماوس لاسلكي');
  await adjust(A.tenant.id, userA, { warehouse_id: WH, kind: 'receive', lines: [{ variant_id: v, qty: 3, unit_cost: 50 }] });
  await assert.rejects(() => adjust(A.tenant.id, userA, { warehouse_id: WH, kind: 'loss', lines: [{ variant_id: v, qty: 5 }] }), /Not enough stock/);
  assert.equal(Number((await level(A.tenant.id, v, WH)).on_hand), 3, 'the failed document changed nothing');
  await adjust(A.tenant.id, userA, { warehouse_id: WH, kind: 'loss', lines: [{ variant_id: v, qty: 5 }] }, { inventory: { allow_negative: true } });
  assert.equal(Number((await level(A.tenant.id, v, WH)).on_hand), -2);
});

test('the ledger is append-only', { skip }, async () => {
  const v = await product(A.tenant.id, userA, pieceA, 'سماعة');
  await adjust(A.tenant.id, userA, { warehouse_id: WH, kind: 'receive', lines: [{ variant_id: v, qty: 1, unit_cost: 5 }] });
  await assert.rejects(() => db!.tq(A.tenant.id, `UPDATE stock_moves SET qty = 99 WHERE tenant_id=$1 AND variant_id=$2`, [A.tenant.id, v]), /append-only/);
  await assert.rejects(() => db!.tq(A.tenant.id, `DELETE FROM stock_moves WHERE tenant_id=$1 AND variant_id=$2`, [A.tenant.id, v]), /append-only/);
});

test('FEFO: the lot that expires first goes out first', { skip }, async () => {
  const v = await product(A.tenant.id, userA, pieceA, 'زبادي', { track_expiry: true });
  await adjust(A.tenant.id, userA, { warehouse_id: WH, kind: 'receive', lines: [
    { variant_id: v, qty: 10, unit_cost: 5, batch_no: 'L-MARCH', expires_on: '2026-12-01' },
    { variant_id: v, qty: 10, unit_cost: 6, batch_no: 'L-JAN', expires_on: '2026-10-01' },
  ] });
  assert.equal(Number((await level(A.tenant.id, v, WH)).on_hand), 20);
  await adjust(A.tenant.id, userA, { warehouse_id: WH, kind: 'consume', lines: [{ variant_id: v, qty: 12 }] });
  const lots = await db!.tq<any>(A.tenant.id, `SELECT batch_no, qty FROM stock_batches WHERE tenant_id=$1 AND variant_id=$2 ORDER BY expires_on`, [A.tenant.id, v]);
  assert.deepEqual(lots.map((x) => [x.batch_no, Number(x.qty)]), [['L-JAN', 0], ['L-MARCH', 8]]);
  assert.equal(Number((await level(A.tenant.id, v, WH)).on_hand), 8);
});

test('an expiry-tracked product cannot be received without a lot or a date', { skip }, async () => {
  const v = await product(A.tenant.id, userA, pieceA, 'لبن طازة', { track_expiry: true });
  await assert.rejects(() => adjust(A.tenant.id, userA, { warehouse_id: WH, kind: 'receive', lines: [{ variant_id: v, qty: 5, unit_cost: 10 }] }), /Batch or expiry/);
});

test('serials: each piece is tracked, and the same IMEI cannot be received twice', { skip }, async () => {
  const v = await product(A.tenant.id, userA, pieceA, 'موبايل', { serial_kind: 'imei' });
  await adjust(A.tenant.id, userA, { warehouse_id: WH, kind: 'receive', lines: [{ variant_id: v, qty: 2, unit_cost: 9000, serials: ['356938035643809', '356938035643810'] }] });
  assert.equal(Number((await level(A.tenant.id, v, WH)).on_hand), 2);
  const m = await moves(A.tenant.id, v);
  assert.equal(m.length, 2, 'one ledger row per piece');
  await assert.rejects(() => adjust(A.tenant.id, userA, { warehouse_id: WH, kind: 'receive', lines: [{ variant_id: v, qty: 1, unit_cost: 9000, serials: ['356938035643809'] }] }), /already in stock/);
  await assert.rejects(() => adjust(A.tenant.id, userA, { warehouse_id: WH, kind: 'receive', lines: [{ variant_id: v, qty: 2, unit_cost: 9000, serials: ['111111111111111'] }] }), /Serial count must equal/);
  await adjust(A.tenant.id, userA, { warehouse_id: WH, kind: 'damage', lines: [{ variant_id: v, qty: 1, serials: ['356938035643810'] }] });
  const s = await db!.tq<any>(A.tenant.id, `SELECT serial, status, warehouse_id FROM stock_serials WHERE tenant_id=$1 AND variant_id=$2 ORDER BY serial`, [A.tenant.id, v]);
  assert.deepEqual(s.map((x) => [x.serial, x.status]), [['356938035643809', 'in_stock'], ['356938035643810', 'scrapped']]);
  assert.equal(Number((await level(A.tenant.id, v, WH)).on_hand), 1);
});

test('transfer: stock leaves the source, shows as incoming, then arrives', { skip }, async () => {
  const v = await product(A.tenant.id, userA, pieceA, 'علبة شاي');
  await adjust(A.tenant.id, userA, { warehouse_id: WH, kind: 'receive', lines: [{ variant_id: v, qty: 40, unit_cost: 25 }] });
  const t = await db!.withTenant(A.tenant.id, async (c) => {
    const d = await doc!.createTransfer(c, ctx(A.tenant.id), { from_warehouse_id: WH, to_warehouse_id: WH2, lines: [{ variant_id: v, qty: 15 }], created_by: userA }, opts(userA));
    await doc!.sendTransfer(c, ctx(A.tenant.id), d.id, opts(userA));
    return d;
  });
  assert.equal(Number((await level(A.tenant.id, v, WH)).on_hand), 25);
  assert.equal(Number((await level(A.tenant.id, v, WH2)).incoming), 15);
  assert.equal(Number((await level(A.tenant.id, v, WH2)).on_hand), 0, 'goods in transit are not on the destination shelf yet');
  await db!.withTenant(A.tenant.id, (c) => doc!.receiveTransfer(c, ctx(A.tenant.id), t.id, [], opts(userA)));
  const dest = await level(A.tenant.id, v, WH2);
  assert.equal(Number(dest.on_hand), 15);
  assert.equal(Number(dest.incoming), 0);
  assert.equal(Number(dest.avg_cost), 25, 'the cost travels with the goods');
});

test('a short delivery is recorded as received-less, not silently balanced', { skip }, async () => {
  const v = await product(A.tenant.id, userA, pieceA, 'كرتونة مياه');
  await adjust(A.tenant.id, userA, { warehouse_id: WH, kind: 'receive', lines: [{ variant_id: v, qty: 20, unit_cost: 30 }] });
  const t = await db!.withTenant(A.tenant.id, async (c) => {
    const d = await doc!.createTransfer(c, ctx(A.tenant.id), { from_warehouse_id: WH, to_warehouse_id: WH2, lines: [{ variant_id: v, qty: 10 }], created_by: userA }, opts(userA));
    await doc!.sendTransfer(c, ctx(A.tenant.id), d.id, opts(userA));
    return d;
  });
  const line = await db!.tone<any>(A.tenant.id, `SELECT id FROM stock_transfer_lines WHERE tenant_id=$1 AND transfer_id=$2`, [A.tenant.id, t.id]);
  await db!.withTenant(A.tenant.id, (c) => doc!.receiveTransfer(c, ctx(A.tenant.id), t.id, [{ line_id: line.id, qty_received: 8 }], opts(userA)));
  assert.equal(Number((await level(A.tenant.id, v, WH)).on_hand), 10);
  assert.equal(Number((await level(A.tenant.id, v, WH2)).on_hand), 8);
  const l = await db!.tone<any>(A.tenant.id, `SELECT qty_sent, qty_received FROM stock_transfer_lines WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, line.id]);
  assert.equal(Number(l.qty_sent) - Number(l.qty_received), 2, 'the missing two stay visible on the line');
});

test('count: the difference is measured against live stock, not the printed sheet', { skip }, async () => {
  const v = await product(A.tenant.id, userA, pieceA, 'دفتر');
  await adjust(A.tenant.id, userA, { warehouse_id: WH, kind: 'receive', lines: [{ variant_id: v, qty: 100, unit_cost: 7 }] });
  const count = await db!.withTenant(A.tenant.id, async (c) => {
    const code = await inv!.nextCode(c, A.tenant.id, 'count', 'CNT');
    const d = await db!.row<any>(c, `INSERT INTO stock_counts(tenant_id, code, warehouse_id, scope, created_by) VALUES ($1,$2,$3,'selection',$4) RETURNING id`, [A.tenant.id, code, WH, userA]);
    await doc!.buildCountLines(c, A.tenant.id, d!.id, WH, { scope: 'selection', variant_ids: [v] });
    return d!.id as string;
  });
  const snap = await db!.tone<any>(A.tenant.id, `SELECT expected FROM stock_count_lines WHERE tenant_id=$1 AND count_id=$2`, [A.tenant.id, count]);
  assert.equal(Number(snap.expected), 100);
  // ten pieces go out while the shelf is being counted
  await adjust(A.tenant.id, userA, { warehouse_id: WH, kind: 'consume', lines: [{ variant_id: v, qty: 10 }] });
  await db!.tq(A.tenant.id, `UPDATE stock_count_lines SET counted=88, counted_at=now() WHERE tenant_id=$1 AND count_id=$2`, [A.tenant.id, count]);
  const posted = await db!.withTenant(A.tenant.id, (c) => doc!.postCount(c, ctx(A.tenant.id), count, opts(userA)));
  assert.equal(Number((await level(A.tenant.id, v, WH)).on_hand), 88);
  assert.equal(Number(posted.diff_qty), -2, 'the difference is 90 → 88, not 100 → 88');
});

test('only one count can be open per warehouse', { skip }, async () => {
  await db!.withTenant(A.tenant.id, async (c) => {
    const code = await inv!.nextCode(c, A.tenant.id, 'count', 'CNT');
    await c.query(`INSERT INTO stock_counts(tenant_id, code, warehouse_id, scope, created_by) VALUES ($1,$2,$3,'full',$4)`, [A.tenant.id, code, WH2, userA]);
  });
  await assert.rejects(() => db!.withTenant(A.tenant.id, async (c) => {
    const code = await inv!.nextCode(c, A.tenant.id, 'count', 'CNT');
    await c.query(`INSERT INTO stock_counts(tenant_id, code, warehouse_id, scope, created_by) VALUES ($1,$2,$3,'full',$4)`, [A.tenant.id, code, WH2, userA]);
  }), /stock_counts_one_open/);
});

test('an adjustment waiting for approval changes nothing until it is approved', { skip }, async () => {
  const v = await product(A.tenant.id, userA, pieceA, 'تليفزيون');
  await adjust(A.tenant.id, userA, { warehouse_id: WH, kind: 'receive', lines: [{ variant_id: v, qty: 5, unit_cost: 20000 }] });
  const d = await db!.withTenant(A.tenant.id, async (c) => {
    const made = await doc!.createAdjustment(c, ctx(A.tenant.id), { warehouse_id: WH, kind: 'loss', reason: 'سرقة', lines: [{ variant_id: v, qty: 3 }], created_by: userA }, opts(userA));
    const value = await doc!.adjustmentValue(c, A.tenant.id, made.id);
    await c.query(`UPDATE stock_adjustments SET status='pending', approval_required=true, total_value=$3 WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, made.id, value.value]);
    return { ...made, value: value.value };
  });
  assert.equal(d.value, 60000, 'the value uses the running average cost');
  assert.equal(Number((await level(A.tenant.id, v, WH)).on_hand), 5, 'nothing moved while it waits');
  await db!.withTenant(A.tenant.id, (c) => doc!.postAdjustment(c, ctx(A.tenant.id), d.id, opts(userA)));
  assert.equal(Number((await level(A.tenant.id, v, WH)).on_hand), 2);
});

test('a reservation holds stock without moving it', { skip }, async () => {
  const v = await product(A.tenant.id, userA, pieceA, 'مروحة');
  await adjust(A.tenant.id, userA, { warehouse_id: WH, kind: 'receive', lines: [{ variant_id: v, qty: 6, unit_cost: 400 }] });
  const pid = (await db!.tone<any>(A.tenant.id, `SELECT product_id FROM product_variants WHERE tenant_id=$1 AND id=$2`, [A.tenant.id, v])).product_id;
  await db!.withTenant(A.tenant.id, async (c) => {
    await c.query(`INSERT INTO stock_reservations(tenant_id, warehouse_id, variant_id, product_id, qty, customer_label) VALUES ($1,$2,$3,$4,2,'أم محمد')`, [A.tenant.id, WH, v, pid]);
    await inv!.syncReserved(c, A.tenant.id, WH, v);
  });
  const l = await level(A.tenant.id, v, WH);
  assert.equal(Number(l.on_hand), 6);
  assert.equal(Number(l.reserved), 2);
});

test('lots written off as expired leave the shelf and the lot empty', { skip }, async () => {
  const v = await product(A.tenant.id, userA, pieceA, 'عصير', { track_expiry: true });
  await adjust(A.tenant.id, userA, { warehouse_id: WH, kind: 'receive', lines: [{ variant_id: v, qty: 24, unit_cost: 9, batch_no: 'J-1', expires_on: '2026-01-01' }] });
  await adjust(A.tenant.id, userA, { warehouse_id: WH, kind: 'expired', reason: 'انتهت الصلاحية', lines: [{ variant_id: v, qty: 24, batch_no: 'J-1', expires_on: '2026-01-01' }] });
  assert.equal(Number((await level(A.tenant.id, v, WH)).on_hand), 0);
  const lot = await db!.tone<any>(A.tenant.id, `SELECT qty FROM stock_batches WHERE tenant_id=$1 AND variant_id=$2`, [A.tenant.id, v]);
  assert.equal(Number(lot.qty), 0);
});

test('one store never sees another store\'s stock', { skip }, async () => {
  const vb = await product(B.tenant.id, userB, pieceB, 'سكر');
  await adjust(B.tenant.id, userB, { warehouse_id: whB, kind: 'receive', lines: [{ variant_id: vb, qty: 50, unit_cost: 20 }] });
  assert.equal((await db!.tq(A.tenant.id, `SELECT 1 FROM stock_levels WHERE variant_id=$1`, [vb])).length, 0);
  assert.equal((await db!.tq(A.tenant.id, `SELECT 1 FROM stock_moves WHERE variant_id=$1`, [vb])).length, 0);
  assert.equal((await db!.tq(B.tenant.id, `SELECT 1 FROM stock_levels WHERE warehouse_id=$1`, [WH])).length, 0);
  const anon = await db!.pool.query(`SELECT count(*)::int AS n FROM stock_levels`); // no tenant set at all
  assert.equal(anon.rows[0].n, 0, 'without a tenant in the session, RLS shows nothing');
});

test('a store with the inventory module off is refused at the door', { skip }, async () => {
  const v = await product(B.tenant.id, userB, pieceB, 'دقيق', { track_expiry: true });
  await assert.rejects(
    () => db!.withTenant(B.tenant.id, (c) => doc!.createAdjustment(c, ctx(B.tenant.id), { warehouse_id: whB, kind: 'receive', lines: [{ variant_id: v, qty: 1, unit_cost: 1, batch_no: 'x' }], created_by: userB }, { modules: new Set(['inventory']) })),
    /batches_expiry/,
  );
});
