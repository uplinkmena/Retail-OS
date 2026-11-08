/**
 * «صفّر بيانات المحل» (src/modules/platform/reset-data.ts) against a real PostgreSQL (TEST_DATABASE_URL, wiped here), as the Windows
 * program.
 *
 * Claims: the plan names every table of a shop as kept or wiped, empties children before parents, and never touches a kept one;
 * a wrong word or a wrong password wipes nothing; a backup that fails wipes nothing; a reset empties everything this shop keeps as it
 * works and nothing of another shop, keeps its staff, branches, tills, licence and settings, brings the template's categories back,
 * starts every number from 1 again, and writes itself in the audit log.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const url = process.env.TEST_DATABASE_URL;
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ros-reset-'));
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.REDIS_URL = process.env.REDIS_URL || 'memory';
process.env.EDITION = 'desktop';
process.env.MEDIA_DIR = path.join(work, 'media');
process.env.BACKUP_DIR = path.join(work, 'backups');
fs.mkdirSync(process.env.MEDIA_DIR, { recursive: true });
const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const plat = url ? require('../src/modules/platform/service') as typeof import('../src/modules/platform/service') : null;
const cat = url ? require('../src/modules/catalog/service') as typeof import('../src/modules/catalog/service') : null;
const inv = url ? require('../src/modules/inventory/service') as typeof import('../src/modules/inventory/service') : null;
const pos = url ? require('../src/modules/pos/service') as typeof import('../src/modules/pos/service') : null;
const sales = url ? require('../src/modules/pos/sales') as typeof import('../src/modules/pos/sales') : null;
const auth = url ? require('../src/platform/auth') as typeof import('../src/platform/auth') : null;
const crypto = url ? require('../src/platform/crypto') as typeof import('../src/platform/crypto') : null;
const reset = url ? require('../src/modules/platform/reset-data') as typeof import('../src/modules/platform/reset-data') : null;
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const MODULES = new Set(['catalog', 'inventory', 'warehouses', 'pos', 'cash_register', 'crm']);
type Shop = { tid: string; user: string; wh: string; branch: string; reg: string; piece: string; tea: string };
const A = {} as Shop, B = {} as Shop;
let app: any;

const ctx = (s: Shop) => ({
  tenantId: s.tid, actor: { type: 'user' as const, id: s.user, label: 'owner' }, userId: s.user, userLabel: 'المالك',
  register: { id: s.reg, branch_id: s.branch, name: 'كاشير ١' }, branchId: s.branch, warehouseId: s.wh, shiftId: null,
  settings: {}, pos: pos!.posSettings({}), inv: inv!.invSettings({}), modules: MODULES, can: () => true, authorized: null,
} as any);
const sell = (s: Shop) => db!.withTenant(s.tid, (c) => sales!.completeSale(c, ctx(s), { lines: [{ variant_id: s.tea, qty: 2 }], payments: [{ method: 'cash', amount: 40 }] } as any));
/** Rows of this shop, table by table (the tables a shop owns: every one with a tenant_id). */
async function counts(tid: string): Promise<Record<string, number>> {
  const tables = (await db!.pool.query(`SELECT k.table_name AS t FROM information_schema.columns k JOIN pg_class r ON r.relname=k.table_name AND r.relkind='r'
     WHERE k.table_schema='public' AND k.column_name='tenant_id' ORDER BY 1`)).rows.map((r: any) => r.t);
  const out: Record<string, number> = {};
  await db!.asPlatform(async (c) => { for (const t of tables) out[t] = Number((await c.query(`SELECT count(*)::int AS n FROM "${t}" WHERE tenant_id=$1`, [tid])).rows[0].n); });
  return out;
}

async function shop(s: Shop, slug: string, template: string) {
  const made = await plat!.createStore({ template, name: `محل ${slug}`, slug, owner: { name: 'المالك', username: 'owner', password: 'Owner-Pass-1' } as any, branch: { name: 'الرئيسي' } }, { type: 'platform', id: null, label: 'test' });
  s.tid = made.tenant.id;
  const a = await db!.withTenant(s.tid, async (c) => ({
    user: (await c.query(`SELECT id FROM users WHERE tenant_id=$1 AND is_owner LIMIT 1`, [s.tid])).rows[0].id,
    wh: (await c.query(`SELECT id FROM warehouses WHERE tenant_id=$1`, [s.tid])).rows[0].id,
    branch: (await c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [s.tid])).rows[0].id,
    piece: (await c.query(`SELECT id FROM units WHERE code='piece' AND tenant_id=$1`, [s.tid])).rows[0].id,
  }));
  Object.assign(s, a);
  // the owner's password, known here (whatever the store creation set)
  await db!.tq(s.tid, `UPDATE users SET password_hash=$2 WHERE id=$1`, [s.user, crypto!.hashPassword('Owner-Pass-1')]);
  s.reg = (await db!.tq(s.tid, `INSERT INTO registers(tenant_id, branch_id, code, name, warehouse_id) VALUES ($1,$2,'R1','كاشير ١',$3) RETURNING id`, [s.tid, s.branch, s.wh]))[0].id;
  const catCtx = { tenantId: s.tid, userId: s.user, modules: MODULES, canPrice: true, canCost: true, settings: {}, actor: { type: 'user' as const, id: s.user, label: 'owner' } };
  const pid = await db!.withTenant(s.tid, (c) => cat!.writeProduct(c, catCtx as any, { kind: 'product', name: 'شاي', base_unit_id: s.piece, track_inventory: false, sold_by_weight: false, track_expiry: false, serial_kind: 'none', status: 'active', variants: [{ price: 20 }] } as any));
  s.tea = (await db!.tq(s.tid, `SELECT id FROM product_variants WHERE tenant_id=$1 AND product_id=$2 AND is_default`, [s.tid, pid]))[0].id;
  await db!.tq(s.tid, `INSERT INTO customers(tenant_id, code, name, phone) VALUES ($1,'C-TEST','زبون تجربة','01000000001')`, [s.tid]);
  await db!.tq(s.tid, `INSERT INTO categories(tenant_id, name, sort) VALUES ($1,'قسم تجربة',99)`, [s.tid]);
  await sell(s); await sell(s);
  // what a shop that really sold has in the tables written once (a real PC's reset failed on these: migration 041): an item with
  // stock given an opening balance and sold (stock moves), a sale kept on the PC and sent later, and a customer's opening balance
  const sugarId = await db!.withTenant(s.tid, (c) => cat!.writeProduct(c, catCtx as any, { kind: 'product', name: 'سكر', base_unit_id: s.piece, track_inventory: true, sold_by_weight: false, track_expiry: false, serial_kind: 'none', status: 'active', variants: [{ price: 30, cost: 20 }] } as any));
  const sugar = (await db!.tq(s.tid, `SELECT id FROM product_variants WHERE tenant_id=$1 AND product_id=$2 AND is_default`, [s.tid, sugarId]))[0].id;
  const docs = require('../src/modules/inventory/documents') as typeof import('../src/modules/inventory/documents');
  await db!.withTenant(s.tid, async (c) => {
    const ictx = { tenantId: s.tid, actor: { type: 'user' as const, id: s.user, label: 'owner' }, settings: inv!.invSettings({}) };
    const d = await docs.createAdjustment(c, ictx as any, { warehouse_id: s.wh, kind: 'opening', lines: [{ variant_id: sugar, qty: 5 }] }, { modules: MODULES });
    await docs.postAdjustment(c, ictx as any, d.id, { modules: MODULES, userId: s.user });
  });
  await db!.withTenant(s.tid, (c) => sales!.completeSale(c, ctx(s), { lines: [{ variant_id: sugar, qty: 1 }], payments: [{ method: 'cash', amount: 30 }] } as any));
  await db!.tq(s.tid, `INSERT INTO offline_actions(tenant_id, client_id, kind, register_id, user_id, taken_at, status, payload) VALUES ($1,$2,'sale',$3,$4,now(),'applied','{}')`, [s.tid, `kept-${slug}`, s.reg, s.user]);
  const cust = (await db!.tq(s.tid, `SELECT id FROM customers WHERE tenant_id=$1 LIMIT 1`, [s.tid]))[0].id;
  await db!.tq(s.tid, `INSERT INTO customer_ledger(tenant_id, customer_id, kind, amount, balance_after) VALUES ($1,$2,'opening',50,50)`, [s.tid, cust]);
}

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  await shop(A, 'reset-a', 'GROCERY');
  await shop(B, 'reset-b', 'GROCERY');
  const T = await auth!.loadTenantCtx(A.tid);
  const Fastify = require('fastify');
  app = Fastify();
  app.addHook('preHandler', async (req: any) => {
    req.staff = { id: A.user, tenantId: A.tid, username: 'owner', name: 'المالك', isOwner: true, allBranches: true, branchIds: [A.branch], roles: [], permissions: new Set(['settings.manage']), mustChangePassword: false, preferences: {} };
    req.tenant = T;
  });
  app.setErrorHandler((e: any, _req: any, reply: any) => reply.code(e?.name === 'ZodError' ? 400 : e.status || e.statusCode || 500).send({ error: e.code || e.message, message_ar: e.messageAr }));
  await app.register(reset!.resetDataRoutes, { prefix: '/api/v1' });
  await app.ready();
});
after(async () => { if (app) await app.close(); if (db) await db.pool.end(); fs.rmSync(work, { recursive: true, force: true }); });

test('the plan names every table of a shop as kept or wiped, and empties children before parents', { skip }, async () => {
  const plan = await db!.withTenant(A.tid, (c) => reset!.resetPlan(c));
  const all = Object.keys(await counts(A.tid));
  for (const t of all) assert.ok(reset!.KEEP.has(t) !== plan.order.includes(t), `${t} is either kept or wiped, never both or neither`);
  for (const k of ['users', 'branches', 'registers', 'licenses', 'audit_log', 'roles', 'units', 'tax_rates']) assert.ok(!plan.order.includes(k), `${k} is kept`);
  const before = (child: string, parent: string) => assert.ok(plan.order.indexOf(child) < plan.order.indexOf(parent), `${child} goes before ${parent}`);
  before('sale_lines', 'sales'); before('sale_payments', 'sales'); before('product_variants', 'products'); before('barcodes', 'product_variants');
  assert.ok(plan.order.includes('tenant_counters'), 'the numbering is wiped too');
});

test('a wrong word or a wrong password wipes nothing', { skip }, async () => {
  const was = await counts(A.tid);
  const word = await app.inject({ method: 'POST', url: '/api/v1/settings/reset-data', payload: { password: 'Owner-Pass-1', confirm: 'نعم' } });
  assert.equal(word.statusCode, 400, word.body);
  const pw = await app.inject({ method: 'POST', url: '/api/v1/settings/reset-data', payload: { password: 'wrong', confirm: 'صفّر' } });
  assert.equal(pw.statusCode, 403, pw.body);
  const now = await counts(A.tid);
  for (const t of Object.keys(was)) if (t !== 'audit_log') assert.equal(now[t], was[t], t);
  assert.equal(now.audit_log, was.audit_log + 1, 'the refused try is in the audit log');
});

test('a backup that fails wipes nothing', { skip }, async () => {
  // the place the owner picked does not work, and neither does the program's own folder it falls back to (a file sits in its place)
  await db!.pool.query(`INSERT INTO platform_settings(key, value) VALUES ('backup', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`,
    [JSON.stringify({ enabled: true, local_dir: '/proc/no-backups-here', removable: { enabled: false }, remote: { kind: 'none' } })]);
  fs.rmSync(process.env.BACKUP_DIR!, { recursive: true, force: true });
  fs.writeFileSync(process.env.BACKUP_DIR!, 'not a folder');
  const was = await counts(A.tid);
  try {
    const r = await app.inject({ method: 'POST', url: '/api/v1/settings/reset-data', payload: { password: 'Owner-Pass-1', confirm: 'صفر' } });
    assert.equal(r.statusCode, 409, r.body);
    assert.match(r.json().message_ar, /مامسحناش حاجة/);
  } finally { fs.rmSync(process.env.BACKUP_DIR!, { force: true }); }
  const now = await counts(A.tid);
  for (const t of Object.keys(was)) assert.equal(now[t], was[t], t);
});

test('a reset empties this shop and nothing of another, keeps the people and settings, and starts the numbers again', { skip }, async () => {
  await db!.pool.query(`UPDATE platform_settings SET value=$1 WHERE key='backup'`, [JSON.stringify({ enabled: true, local_dir: process.env.BACKUP_DIR, removable: { enabled: false }, remote: { kind: 'none' } })]);
  const was = await counts(A.tid), other = await counts(B.tid);
  assert.ok(was.sales >= 2 && was.products >= 1 && was.customers >= 1 && was.tenant_counters >= 1, 'the shop has something to wipe');
  assert.ok(was.stock_moves >= 2 && was.offline_actions >= 1 && was.customer_ledger >= 1, 'and records written once, which only the reset may empty');
  const r = await app.inject({ method: 'POST', url: '/api/v1/settings/reset-data', payload: { password: 'Owner-Pass-1', confirm: ' صفّر ' } });
  assert.equal(r.statusCode, 200, r.body);
  const v = r.json();
  assert.ok(v.backup && v.rows > 0, 'a backup was taken and rows were wiped');
  assert.ok(fs.readdirSync(process.env.BACKUP_DIR!).some((f) => f.includes(v.backup)), 'the backup file is on disk');

  const now = await counts(A.tid);
  const tpl = require('../src/catalog/templates').templateByCode('GROCERY');
  for (const t of Object.keys(now)) {
    if (reset!.KEEP.has(t)) {
      if (t === 'audit_log') assert.equal(now[t], was[t] + 1, 'the reset is written in the audit log');
      else assert.equal(now[t], was[t], `${t} is kept as it was`);
    } else if (t === 'categories') assert.equal(now[t], tpl.categories.length, "the template's categories are back, the test one is gone");
    else assert.equal(now[t], 0, `${t} is empty`);
  }
  assert.deepEqual(await counts(B.tid), other, 'the other shop is untouched');

  // the shop works on: its owner, its till, and its numbers from 1
  const owner = (await db!.tq(A.tid, `SELECT password_hash FROM users WHERE id=$1`, [A.user]))[0];
  assert.ok(crypto!.verifyPassword('Owner-Pass-1', owner.password_hash), 'the owner signs in as before');
  const catCtx = { tenantId: A.tid, userId: A.user, modules: MODULES, canPrice: true, canCost: true, settings: {}, actor: { type: 'user' as const, id: A.user, label: 'owner' } };
  const pid = await db!.withTenant(A.tid, (c) => cat!.writeProduct(c, catCtx as any, { kind: 'product', name: 'قهوة', base_unit_id: A.piece, track_inventory: false, sold_by_weight: false, track_expiry: false, serial_kind: 'none', status: 'active', variants: [{ price: 20 }] } as any));
  A.tea = (await db!.tq(A.tid, `SELECT id FROM product_variants WHERE tenant_id=$1 AND product_id=$2 AND is_default`, [A.tid, pid]))[0].id;
  await sell(A);
  const counters = await db!.tq(A.tid, `SELECT key, value FROM tenant_counters WHERE tenant_id=$1`, [A.tid]);
  assert.ok(counters.length > 0 && counters.every((c: any) => Number(c.value) === 1), `every number starts at 1 again: ${JSON.stringify(counters)}`);
  const audit = await db!.tq(A.tid, `SELECT action, result FROM audit_log WHERE tenant_id=$1 AND action='shop.data_reset' ORDER BY id`, [A.tid]);
  assert.deepEqual(audit.map((a: any) => a.result), ['denied', 'ok']);
});

test('outside the reset the records written once stay so, and one shop\'s reset never opens another\'s', { skip }, async () => {
  await assert.rejects(db!.tq(B.tid, `DELETE FROM stock_moves WHERE tenant_id=$1`, [B.tid]), /append-only/);
  await assert.rejects(db!.tq(B.tid, `UPDATE customer_ledger SET note='x' WHERE tenant_id=$1`, [B.tid]), /append-only/);
  await assert.rejects(db!.withTenant(B.tid, async (c) => {
    await c.query(`SELECT set_config('app.reset_tenant', $1, true)`, [A.tid]);
    await c.query(`DELETE FROM stock_moves WHERE tenant_id=$1`, [B.tid]);
  }), /append-only/, 'the reset of shop A does not let shop B\'s records go');
});
