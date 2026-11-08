/**
 * The gaming lounge, against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * What matters: time is each stretch at its own hourly rate, rounded up to the step and never under the minimum; a console
 * runs one session at a time; switching from single to double charges each stretch at its rate; the tab keeps the price a
 * drink had when ordered; closing makes one invoice with the time as a line and the drinks leave the shelf; a session with
 * orders cannot be cancelled; another lounge sees none of it.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const plat = url ? require('../src/modules/platform/service') as typeof import('../src/modules/platform/service') : null;
const inv = url ? require('../src/modules/inventory/service') as typeof import('../src/modules/inventory/service') : null;
const pos = url ? require('../src/modules/pos/service') as typeof import('../src/modules/pos/service') : null;
const shifts = url ? require('../src/modules/pos/shifts') as typeof import('../src/modules/pos/shifts') : null;
const gm = require('../src/modules/gaming/core') as typeof import('../src/modules/gaming/core');
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const TZ = 'Africa/Cairo';
const platformActor = { type: 'platform' as const, id: null, label: 'test' };
type Shop = { T: string; user: string; branch: string; wh: string; reg: string; shift: string; modules: Set<string> };
let S: Shop, O: Shop;
const actor = (s: Shop) => ({ type: 'user' as const, id: s.user, label: 'owner' });
const gctx = (s: Shop = S) => ({ tenantId: s.T, actor: actor(s), userId: s.user, userLabel: 'كابتن', timezone: TZ, settings: {} });
const till = (s: Shop) => ({ tenantId: s.T, actor: actor(s), userId: s.user, userLabel: 'owner', register: { id: s.reg, branch_id: s.branch, name: 'خزنة' }, branchId: s.branch, warehouseId: s.wh, shiftId: s.shift,
  settings: {}, timezone: TZ, pos: pos!.posSettings({}), inv: inv!.invSettings({}), modules: s.modules, can: () => true, authorized: null } as any);
const w = (fn: (c: any) => Promise<any>, s: Shop = S) => db!.withTenant(s.T, fn);

async function store(template: string, slug: string): Promise<Shop> {
  const A = await plat!.createStore({ template, name: slug, slug, owner: { name: 'owner', username: 'owner' }, branch: { name: 'الصالة' } }, platformActor);
  const T = A.tenant.id;
  const modules = new Set((await db!.pq<any>(`SELECT module FROM tenant_modules WHERE tenant_id=$1 AND enabled`, [T])).map((r) => r.module));
  return db!.withTenant(T, async (c: any) => {
    const user = (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id;
    const wh = (await c.query(`SELECT id FROM warehouses WHERE tenant_id=$1`, [T])).rows[0].id;
    const branch = (await c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [T])).rows[0].id;
    const reg = (await c.query(`INSERT INTO registers(tenant_id, branch_id, code, name) VALUES ($1,$2,'R1','خزنة') RETURNING id`, [T, branch])).rows[0].id;
    const shift = (await shifts!.openShift(c, { tenantId: T, actor: { type: 'user', id: user, label: 'owner' }, userId: user, userLabel: 'owner' } as any, { register_id: reg, opening_float: 500 })).id;
    return { T, user, branch, wh, reg, shift, modules };
  });
}

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  S = await store('GAMING', 'lounge-a'); O = await store('GAMING', 'lounge-b');
});
after(async () => { if (db) await db.pool.end(); });

const at = (min: number) => new Date(Date.UTC(2026, 10, 14, 18, 0) + min * 60000).toISOString();
test('time is each stretch at its own rate, rounded up to the step, never under the minimum', () => {
  const set = { min_minutes: 15, round_to: 5 };
  // 40 minutes single at 60/hour, then 20 double at 90/hour = 40 + 30
  assert.deepEqual(gm.timeCharge([{ mode: 'single', rate: 60, from: at(0), to: at(40) }, { mode: 'double', rate: 90, from: at(40), to: at(60) }], set), { minutes: 60, billed: 60, amount: 70 });
  // 7 minutes: the minimum 15, at the rate
  assert.deepEqual(gm.timeCharge([{ mode: 'single', rate: 60, from: at(0), to: at(7) }], set), { minutes: 7, billed: 15, amount: 15 });
  // 61 minutes rounds to 65
  assert.equal(gm.timeCharge([{ mode: 'single', rate: 60, from: at(0), to: at(61) }], set).billed, 65);
});

let PS5: string, PEPSI: any, SID: string;
test('one session per console; switching mode, a tab at the price ordered, one invoice at close', { skip }, async () => {
  assert.ok(S.modules.has('gaming'));
  PS5 = (await w((c) => c.query(`INSERT INTO gm_devices (tenant_id, name, rates) VALUES ($1,'PS5 — 1','{"single":60,"double":90,"multi":120}') RETURNING id`, [S.T]))).rows[0].id;
  PEPSI = await w(async (c) => {
    const unit = (await c.query(`SELECT id FROM units WHERE tenant_id=$1 AND code='piece'`, [S.T])).rows[0].id;
    const p = (await c.query(`INSERT INTO products(tenant_id, kind, name, base_unit_id, track_inventory, status) VALUES ($1,'product','بيبسي',$2,true,'active') RETURNING id`, [S.T, unit])).rows[0].id;
    const v = (await c.query(`INSERT INTO product_variants(tenant_id, product_id, price, is_default) VALUES ($1,$2,15,true) RETURNING id`, [S.T, p])).rows[0].id;
    await inv!.applyMove(c, { tenantId: S.T, actor: actor(S), settings: inv!.invSettings({}) }, { warehouseId: S.wh, variantId: v, productId: p, qty: 24, unitCost: 10, reason: 'receive' });
    return { v, p };
  });
  const s = await w((c) => gm.start(c, gctx(), { device_id: PS5, mode: 'single', label: 'كريم' }));
  SID = s.id;
  await assert.rejects(() => w((c) => gm.start(c, gctx(), { device_id: PS5, mode: 'single' })), /Already running/);
  // pretend the first stretch began 40 minutes ago
  await w((c) => c.query(`UPDATE gm_sessions SET started_at=now() - interval '40 minutes', segments=jsonb_set(segments, '{0,from}', to_jsonb((now() - interval '40 minutes')::text)) WHERE id=$1`, [SID]));
  const sw = await w((c) => gm.switchMode(c, gctx(), SID, 'double'));
  assert.equal(sw.segments.length, 2); assert.equal(sw.segments[0].to != null, true); assert.equal(sw.segments[1].rate, 90);
  await w((c) => gm.addItem(c, gctx(), SID, { variant_id: PEPSI.v, qty: 2 }));
  await w((c) => c.query(`UPDATE product_variants SET price=20 WHERE id=$1`, [PEPSI.v]));   // the price rises after the order
  const tab = await w((c) => gm.addItem(c, gctx(), SID, { variant_id: PEPSI.v, qty: 1 }));
  assert.equal(tab.items[0].qty, 3); assert.equal(tab.items[0].unit_price, 15, 'the price when first ordered holds');
  await assert.rejects(() => w((c) => gm.cancel(c, gctx(), SID, 'غلط')), /Has orders/);
  const total = Math.ceil(tab.total) + 5;
  const r = await w((c) => gm.close(c, gctx(), till(S), SID, { payments: [{ method: 'cash', amount: total }] }));
  assert.equal(r.session.status, 'closed');
  assert.ok(r.session.minutes >= 40 && r.session.time_amount >= 40, JSON.stringify(r.session));
  assert.equal(r.session.items_amount, 45);
  const lines = await w(async (c) => (await c.query(`SELECT name, qty, total FROM sale_lines WHERE sale_id=$1 ORDER BY sort`, [r.sale.id])).rows);
  assert.equal(lines.length, 2); assert.equal(lines[0].name, 'وقت لعب');
  const left = await w(async (c) => Number((await c.query(`SELECT on_hand FROM stock_levels WHERE tenant_id=$1 AND variant_id=$2`, [S.T, PEPSI.v])).rows[0].on_hand));
  assert.equal(left, 21, 'the drinks left the shelf');
  // the console is free again
  const again = await w((c) => gm.start(c, gctx(), { device_id: PS5, mode: 'multi' }));
  const cancelled = await w((c) => gm.cancel(c, gctx(), again.id, 'اتفتحت غلط'));
  assert.equal(cancelled.status, 'cancelled');
});

test('another lounge sees none of it', { skip }, async () => {
  assert.deepEqual(await w((c) => gm.board(c, gctx(O)), O), []);
  await assert.rejects(() => w((c) => gm.switchMode(c, gctx(O), SID, 'single'), O), /not found/i);
});
