/**
 * Wallets and top-up, against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * What matters: each operation moves the wallet and the drawer the right way and earns the shop its fee from its own price list;
 * the drawer's share counts in the open shift, so the shift still balances; the records never spend more than a wallet holds or
 * pay out more than the drawer has; a forwarded message becomes an operation by itself, once, or joins the one someone already
 * typed; a message that is not clear waits for a person; taking an operation back puts both the wallet and the drawer back, and
 * a closed shift's are not taken back; the day's closing sets a wallet to its counted balance; a statement fills what is missing;
 * another shop sees none of it.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = url || 'postgres://invalid';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

const db = url ? require('../src/platform/db') as typeof import('../src/platform/db') : null;
const plat = url ? require('../src/modules/platform/service') as typeof import('../src/modules/platform/service') : null;
const shifts = url ? require('../src/modules/pos/shifts') as typeof import('../src/modules/pos/shifts') : null;
const wl = require('../src/modules/wallets/core') as typeof import('../src/modules/wallets/core');
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const TZ = 'Africa/Cairo';
const platformActor = { type: 'platform' as const, id: null, label: 'test' };
type Shop = { T: string; user: string; branch: string; reg: string; shift: string; modules: Set<string> };
let S: Shop, O: Shop;
const ctx = (s: Shop = S) => ({ tenantId: s.T, actor: { type: 'user' as const, id: s.user, label: 'owner' }, userId: s.user, userLabel: 'محمد', timezone: TZ });
const w = (fn: (c: any) => Promise<any>, s: Shop = S) => db!.withTenant(s.T, fn);
const cash = async (s: Shop = S) => w((c) => shifts!.shiftTotals(c, s.T, s.shift), s);
const bal = async (id: string, s: Shop = S) => w(async (c) => Number((await c.query(`SELECT balance FROM wl_wallets WHERE id=$1`, [id])).rows[0].balance), s);

async function store(slug: string): Promise<Shop> {
  const A = await plat!.createStore({ template: 'MOBILE_WALLETS', name: slug, slug, owner: { name: 'owner', username: 'owner' }, branch: { name: 'المحل' } }, platformActor);
  const T = A.tenant.id;
  const modules = new Set((await db!.pq<any>(`SELECT module FROM tenant_modules WHERE tenant_id=$1 AND enabled`, [T])).map((r) => r.module));
  return db!.withTenant(T, async (c: any) => {
    const user = (await c.query(`SELECT id FROM users LIMIT 1`)).rows[0].id;
    const branch = (await c.query(`SELECT id FROM branches WHERE tenant_id=$1`, [T])).rows[0].id;
    const reg = (await c.query(`INSERT INTO registers(tenant_id, branch_id, code, name) VALUES ($1,$2,'R1','خزنة') RETURNING id`, [T, branch])).rows[0].id;
    const shift = (await shifts!.openShift(c, { tenantId: T, actor: { type: 'user', id: user, label: 'owner' }, userId: user, userLabel: 'owner' } as any, { register_id: reg, opening_float: 1000 })).id;
    return { T, user, branch, reg, shift, modules };
  });
}
async function wallet(kind: string, name: string, number: string | null, balance: number, fees: { op: string; pct: number; fixed?: number; min_fee?: number; max_fee?: number | null; provider_pct?: number }[] = [], s: Shop = S): Promise<string> {
  return w(async (c) => {
    const id = (await c.query(`INSERT INTO wl_wallets (tenant_id, kind, name, number, balance) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [s.T, kind, name, number, balance])).rows[0].id;
    for (const f of fees) await c.query(`INSERT INTO wl_fees (tenant_id, wallet_id, op, pct, fixed, min_fee, max_fee, provider_pct) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [s.T, id, f.op, f.pct, f.fixed || 0, f.min_fee || 0, f.max_fee ?? null, f.provider_pct || 0]);
    return id;
  }, s);
}

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  S = await store('wallets-a'); O = await store('wallets-b');
});
after(async () => { if (db) await db.pool.end(); });

test('the price list: a percentage and a fixed part, between a floor and a ceiling, up to a whole pound', () => {
  assert.equal(wl.feeFor({ pct: 0.5, fixed: 0, min_fee: 5, max_fee: null }, 300), 5);
  assert.equal(wl.feeFor({ pct: 0.5, fixed: 0, min_fee: 5, max_fee: null }, 2500), 13);
  assert.equal(wl.feeFor({ pct: 1, fixed: 0, min_fee: 5, max_fee: 20 }, 5000), 20);
  assert.equal(wl.feeFor({ pct: 0, fixed: 2, min_fee: 0, max_fee: null }, 340), 2);
  assert.equal(wl.feeFor(null, 340), 0);
  assert.deepEqual(wl.effects('send', 500, 5, 1), { balance: -501, cash: 505 });
  assert.deepEqual(wl.effects('cash_out', 500, 10, 0), { balance: 500, cash: -490 });
});

let VF: string, FAWRY: string, IPA: string;
test('a phone-and-wallets shop starts with its module and its clerk role', { skip }, async () => {
  assert.ok(S.modules.has('wallets') && S.modules.has('pos') && S.modules.has('serials'));
  const roles = await w(async (c) => (await c.query(`SELECT code FROM roles WHERE tenant_id=$1`, [S.T])).rows.map((r: any) => r.code));
  assert.ok(roles.includes('wallet_clerk'), roles.join(' '));
});

test('sending for a customer: the wallet pays, the drawer takes the money and the fee, the shift counts it', { skip }, async () => {
  VF = await wallet('vodafone_cash', 'فودافون كاش 1', '01000000001', 3000, [{ op: 'send', pct: 0.5, min_fee: 5 }, { op: 'cash_out', pct: 1, min_fee: 5, provider_pct: 0.2 }]);
  const o = await w((c) => wl.recordOp(c, ctx(), { wallet_id: VF, op: 'send', amount: 2000, counterparty: '01011112222', register_id: S.reg }));
  assert.match(o.code, /^WL-\d{5}$/);
  assert.deepEqual([o.fee, o.balance_effect, o.cash_effect, o.profit], [10, -2000, 2010, 10]);
  assert.equal(await bal(VF), 1000);
  const t = await cash();
  assert.equal(t.wallet_cash, 2010); assert.equal(t.expected_cash, 3010, 'the float and the wallet desk, in one drawer');
  await assert.rejects(w((c) => wl.recordOp(c, ctx(), { wallet_id: VF, op: 'send', amount: 1500, register_id: S.reg })), /Wallet short/);
});

test('cashing out: the wallet receives, the drawer pays the amount less the fee, and never more than it holds', { skip }, async () => {
  const o = await w((c) => wl.recordOp(c, ctx(), { wallet_id: VF, op: 'cash_out', amount: 1000, register_id: S.reg }));
  assert.deepEqual([o.fee, o.commission, o.balance_effect, o.cash_effect], [10, 2, 1000, -990]);
  assert.equal(await bal(VF), 2000);
  assert.equal((await cash()).expected_cash, 2020);
  await assert.rejects(w((c) => wl.recordOp(c, ctx(), { wallet_id: VF, op: 'cash_out', amount: 5000, register_id: S.reg })), /Drawer short/);
  await assert.rejects(w((c) => wl.recordOp(c, ctx(), { wallet_id: VF, op: 'cash_out', amount: 100, fee: 100, register_id: S.reg })), /Fee/);
});

let DEV: any;
test('a forwarded message becomes an operation by itself, once; one already typed is joined, not doubled', { skip }, async () => {
  DEV = await w(async (c) => (await c.query(`INSERT INTO wl_devices (tenant_id, name, token_hash, token_hint, wallet_ids, register_id) VALUES ($1,'موبايل المحافظ','h1','…abcd',$2,$3) RETURNING *`, [S.T, [VF], S.reg])).rows[0]);
  const msg = { sender: 'VF-Cash', text: 'تم استلام مبلغ 500.00 جنيه من رقم 01033334444 المسجل باسم MONA ALI؛ رصيدك الحالي 2,500.00 جنيه. رقم العملية: 77001', at: null, sim: null };
  const r = await w((c) => wl.ingest(c, DEV, msg));
  assert.equal(r.op.op, 'cash_out'); assert.equal(r.op.source, 'message'); assert.equal(r.op.amount, 500); assert.equal(r.op.fee, 5); assert.equal(r.op.reference, '77001'); assert.equal(r.op.counterparty_name, 'MONA ALI');
  assert.equal(await bal(VF), 2500);
  const rep = await w(async (c) => Number((await c.query(`SELECT reported_balance FROM wl_wallets WHERE id=$1`, [VF])).rows[0].reported_balance));
  assert.equal(rep, 2500, 'the provider\'s own figure is kept beside the records');
  assert.equal((await w((c) => wl.ingest(c, DEV, msg))).duplicate, true, 'the same message twice is one');
  // typed first, then the message arrives: joined
  const typed = await w((c) => wl.recordOp(c, ctx(), { wallet_id: VF, op: 'send', amount: 300, counterparty: '01055556666', register_id: S.reg }));
  const r2 = await w((c) => wl.ingest(c, DEV, { sender: 'VF-Cash', text: 'تم تحويل مبلغ 300 جنيه لرقم 01055556666 مصاريف الخدمة 1 جنيه رصيد حسابك الحالي 2199 جنيه رقم العملية 77002', at: null, sim: null }));
  assert.equal(r2.op.id, typed.id);
  assert.equal(r2.op.reference, '77002'); assert.equal(r2.op.provider_fee, 1);
  assert.equal(await bal(VF), 2200, 'no second operation');
  // not clear: kept for a person
  const r3 = await w((c) => wl.ingest(c, DEV, { sender: 'Vodafone', text: 'عرض خاص: اشحن 50 جنيه واحصل على 500 ميجا', at: null, sim: null }));
  assert.equal(r3.op, undefined);
  const d = await w((c) => wl.daySummary(c, S.T, TZ));
  assert.equal(d.inbox.length, 1); assert.equal(d.totals.from_messages, 1);
  // a phone told to wait does not record by itself
  await w((c) => c.query(`UPDATE wl_devices SET auto=false WHERE id=$1`, [DEV.id]));
  const r4 = await w((c) => wl.ingest(c, { ...DEV, auto: false }, { sender: 'VF-Cash', text: 'تم استلام مبلغ 40 جنيه من رقم 01077778888. رصيدك الحالي 2240 جنيه', at: null, sim: null }));
  assert.equal(r4.op, undefined); assert.equal(await bal(VF), 2200);
});

test('taking an operation back restores the wallet and the drawer; another kind replaces it with the message kept', { skip }, async () => {
  const before_ = (await cash()).expected_cash;
  const o = await w((c) => wl.recordOp(c, ctx(), { wallet_id: VF, op: 'cash_out', amount: 200, register_id: S.reg }));
  assert.equal((await cash()).expected_cash, before_ - 195);
  await w((c) => wl.voidOp(c, ctx(), o.id, 'غلط'));
  assert.equal((await cash()).expected_cash, before_);
  assert.equal(await bal(VF), 2200);
  await assert.rejects(w((c) => wl.voidOp(c, ctx(), o.id, 'تاني')), /Voided already/);
  // the message-made cash-out was really a customer paying for a charger: no cash leaves the drawer
  const msgOp = await w(async (c) => (await c.query(`SELECT id FROM wl_ops WHERE tenant_id=$1 AND source='message' AND status='done' AND op='cash_out'`, [S.T])).rows[0].id);
  const n = await w((c) => wl.retypeOp(c, ctx(), msgOp, 'receive'));
  assert.equal(n.op, 'receive'); assert.equal(n.cash_effect, 0); assert.equal(n.reference, '77001'); assert.ok(n.inbox_id);
  assert.equal((await cash()).expected_cash, before_ + 495, 'the 495 the drawer had paid out is back');
  assert.equal(await bal(VF), 2200);
});

test('a top-up from the machine, the day\'s totals, and a closed shift keeps its operations', { skip }, async () => {
  FAWRY = await wallet('fawry', 'مكنة فوري', null, 10000, [{ op: 'topup', pct: 0, provider_pct: 2 }, { op: 'bill', pct: 0, fixed: 3 }]);
  const a = await w((c) => wl.recordOp(c, ctx(), { wallet_id: FAWRY, op: 'topup', amount: 100, register_id: S.reg }));
  assert.deepEqual([a.fee, a.commission, a.cash_effect, a.balance_effect], [0, 2, 100, -100]);
  const b = await w((c) => wl.recordOp(c, ctx(), { wallet_id: FAWRY, op: 'bill', amount: 420, register_id: S.reg }));
  assert.deepEqual([b.fee, b.cash_effect], [3, 423]);
  const d = await w((c) => wl.daySummary(c, S.T, TZ));
  assert.equal(d.by_op.topup.count, 1); assert.equal(d.by_op.bill.fees, 3);
  assert.ok(d.totals.profit > 0);
  assert.ok(d.by_wallet.find((x: any) => x.wallet_id === FAWRY).out === 520);
  await w((c) => shifts!.closeShift(c, { tenantId: S.T, actor: ctx().actor, userId: S.user, userLabel: 'owner' } as any, S.shift, { counted_cash: 0 }));
  await assert.rejects(w((c) => wl.voidOp(c, ctx(), b.id, 'غلط')), /Shift closed/);
});

test('closing the day sets each wallet to its counted balance with one adjustment', { skip }, async () => {
  const r = await w((c) => wl.closeDay(c, ctx(), { lines: [{ wallet_id: VF, counted: 2210 }, { wallet_id: FAWRY, counted: 9480 }], fix: true }));
  assert.equal(r.lines.find((l: any) => l.wallet_id === VF).diff, 10);
  assert.equal(r.lines.find((l: any) => l.wallet_id === FAWRY).diff, 0);
  assert.equal(await bal(VF), 2210);
  const adj = await w(async (c) => (await c.query(`SELECT count(*)::int AS n FROM wl_ops WHERE tenant_id=$1 AND op='adjust'`, [S.T])).rows[0].n);
  assert.equal(adj, 1, 'only the wallet that was off');
});

test('a statement: what is recorded is matched, what is missing is added from the sheet', { skip }, async () => {
  IPA = await wallet('instapay', 'انستا باي', 'shop@instapay', 0);
  await w((c) => wl.recordOp(c, ctx(), { wallet_id: IPA, op: 'receive', amount: 750, reference: 'IP-1' }));
  const dry = await w((c) => wl.importStatement(c, ctx(), IPA, [{ amount: 750, dir: 'in', reference: 'IP-1' }, { amount: 1200, dir: 'in', reference: 'IP-2' }], false));
  assert.deepEqual([dry.matched, dry.added, dry.missing.length], [1, 0, 1]);
  const r = await w((c) => wl.importStatement(c, ctx(), IPA, [{ amount: 750, dir: 'in', reference: 'IP-1' }, { amount: 1200, dir: 'in', reference: 'IP-2' }], true));
  assert.deepEqual([r.matched, r.added], [1, 1]);
  assert.equal(await bal(IPA), 1950);
  await assert.rejects(w((c) => wl.recordOp(c, ctx(), { wallet_id: IPA, op: 'receive', amount: 5, reference: 'IP-2' })), /Recorded already/);
});

test('another shop sees none of it', { skip }, async () => {
  const d = await w((c) => wl.daySummary(c, O.T, TZ), O);
  assert.equal(d.ops.length, 0); assert.equal(d.inbox.length, 0);
  assert.equal((await w((c) => wl.walletsOut(c, O.T), O)).length, 0);
  await assert.rejects(w((c) => wl.recordOp(c, ctx(O), { wallet_id: VF, op: 'receive', amount: 5 }), O), /not found/);
});
