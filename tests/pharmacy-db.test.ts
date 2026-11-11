/**
 * The pharmacy, against a real PostgreSQL (TEST_DATABASE_URL, wiped here).
 *
 * What matters: a medicine is found by the name on its box or by its active ingredient, Arabic digits or not; when it runs out
 * the alternatives with the same ingredient come first when they are on the shelf and of the same strength; a sheet of drug
 * data updates what it matches and adds what it does not only with a price; a chronic prescription comes back on its day after
 * each dispense, as an invoice; a shortage shows as arrived once the item is on the shelf; a controlled item sold waits in the
 * register's pending list until it is written, and is written once; another pharmacy sees none of it.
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
const sales = url ? require('../src/modules/pos/sales') as typeof import('../src/modules/pos/sales') : null;
const shifts = url ? require('../src/modules/pos/shifts') as typeof import('../src/modules/pos/shifts') : null;
const ph = require('../src/modules/pharmacy/core') as typeof import('../src/modules/pharmacy/core');
const skip = !url ? 'TEST_DATABASE_URL not set' : false;

const TZ = 'Africa/Cairo';
const platformActor = { type: 'platform' as const, id: null, label: 'test' };
type Shop = { T: string; user: string; branch: string; wh: string; reg: string; shift: string; modules: Set<string> };
let S: Shop, O: Shop;
const actor = (s: Shop) => ({ type: 'user' as const, id: s.user, label: 'owner' });
const pctx = (s: Shop = S) => ({ tenantId: s.T, actor: actor(s), userId: s.user, userLabel: 'د. سارة', timezone: TZ, settings: {}, modules: s.modules });
const till = (s: Shop) => ({ tenantId: s.T, actor: actor(s), userId: s.user, userLabel: 'owner', register: { id: s.reg, branch_id: s.branch, name: 'خزنة' }, branchId: s.branch, warehouseId: s.wh, shiftId: s.shift,
  settings: {}, timezone: TZ, pos: pos!.posSettings({}), inv: inv!.invSettings({}), modules: s.modules, can: () => true, authorized: null } as any);
const w = (fn: (c: any) => Promise<any>, s: Shop = S) => db!.withTenant(s.T, fn);
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });

async function store(template: string, slug: string): Promise<Shop> {
  const A = await plat!.createStore({ template, name: slug, slug, owner: { name: 'owner', username: 'owner' }, branch: { name: 'الصيدلية' } }, platformActor);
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
async function drug(name: string, price: number, stock: number, d: { ingredient?: string; strength?: string; form?: string; rx?: boolean; controlled?: boolean } = {}, s: Shop = S): Promise<{ variant: string; product: string }> {
  return w(async (c) => {
    const unit = (await c.query(`SELECT id FROM units WHERE tenant_id=$1 AND code='box'`, [s.T])).rows[0].id;
    const p = (await c.query(`INSERT INTO products(tenant_id, kind, name, base_unit_id, track_inventory, status) VALUES ($1,'product',$2,$3,true,'active') RETURNING id`, [s.T, name, unit])).rows[0].id;
    const v = (await c.query(`INSERT INTO product_variants(tenant_id, product_id, price, is_default) VALUES ($1,$2,$3,true) RETURNING id`, [s.T, p, price])).rows[0].id;
    if (stock) await inv!.applyMove(c, { tenantId: s.T, actor: actor(s), settings: inv!.invSettings({}) }, { warehouseId: s.wh, variantId: v, productId: p, qty: stock, unitCost: price * 0.8, reason: 'receive' });
    if (d.ingredient) await ph.saveDrug(c, pctx(s), p, d);
    return { variant: v, product: p };
  }, s);
}

before(async () => {
  if (!db) return;
  assert.equal((await db.pool.query('SELECT current_database() AS d')).rows[0].d, 'retail_os_test');
  await db.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  S = await store('PHARMACY', 'pharma-a'); O = await store('PHARMACY', 'pharma-b');
});
after(async () => { if (db) await db.pool.end(); });

test('the keys: an ingredient in any order and case, a strength in any digits and units', () => {
  assert.equal(ph.ingredientKey('Paracetamol + Caffeine'), ph.ingredientKey(' caffeine ,  PARACETAMOL'));
  assert.equal(ph.ingredientKey('باراسيتامول'), 'باراسيتامول');
  assert.equal(ph.ingredientKey(''), null);
  assert.equal(ph.strengthKey('500 مجم'), '500');
  assert.equal(ph.strengthKey('٥٠٠ ملجم'), '500');
  assert.equal(ph.strengthKey('500mg'), '500');
  assert.equal(ph.strengthKey('5 mg / 5 ml'), '5/5');
  assert.equal(ph.strengthKey('0,5 mg'), '0.5');
});

let PANADOL: any, CETAL: any, ABIMOL: any, CETAL_SYRUP: any;
test('a pharmacy starts with its own units, roles and decor-ready template', { skip }, async () => {
  assert.ok(S.modules.has('pharmacy') && S.modules.has('batches_expiry') && S.modules.has('inventory'));
  const units = await w(async (c) => (await c.query(`SELECT code FROM units WHERE tenant_id=$1`, [S.T])).rows.map((r: any) => r.code));
  for (const u of ['strip', 'box', 'tube', 'ampoule']) assert.ok(units.includes(u), u);
  const roles = await w(async (c) => (await c.query(`SELECT code FROM roles WHERE tenant_id=$1`, [S.T])).rows.map((r: any) => r.code));
  assert.ok(roles.includes('pharmacist') && roles.includes('pharmacy_assistant'), roles.join(' '));
});

test('found by the name on the box or the ingredient; out of stock it offers what has the same ingredient', { skip }, async () => {
  PANADOL = await drug('بانادول 500 مجم 24 قرص', 45, 0, { ingredient: 'Paracetamol', strength: '500 mg', form: 'أقراص' });
  CETAL = await drug('سيتال 500 مجم 20 قرص', 30, 12, { ingredient: 'paracetamol', strength: '٥٠٠ مجم', form: 'أقراص' });
  ABIMOL = await drug('أبيمول 325 مجم', 20, 5, { ingredient: 'Paracetamol', strength: '325 مجم', form: 'أقراص' });
  CETAL_SYRUP = await drug('سيتال شراب 120 مل', 25, 3, { ingredient: 'Paracetamol', strength: '250mg/5ml', form: 'شراب' });
  await drug('بروفين 400', 40, 10, { ingredient: 'Ibuprofen', strength: '400 mg' });
  const byName = await w((c) => ph.lookup(c, S.T, 'بانادول'));
  assert.equal(byName[0].name, 'بانادول 500 مجم 24 قرص');
  assert.equal(byName[0].available, 0);
  assert.equal(byName[0].alternatives, 3, 'three others with paracetamol are on the shelf');
  const byIngredient = await w((c) => ph.lookup(c, S.T, 'paracet'));
  assert.equal(byIngredient.length, 4);
  assert.ok(byIngredient[0].available > 0, 'what is on the shelf first');
  const alt = await w((c) => ph.alternatives(c, S.T, PANADOL.product));
  assert.deepEqual(alt.items.map((i: any) => i.name), ['سيتال 500 مجم 20 قرص', 'أبيمول 325 مجم', 'سيتال شراب 120 مل'], 'same strength and form first, then the rest');
  assert.equal(alt.items[0].same_strength, true);
  assert.equal(alt.items[1].same_strength, false);
  assert.equal(alt.items[1].same_form, true);
  assert.equal(alt.items[2].same_form, false);
  const other = await w((c) => ph.lookup(c, O.T, 'paracet'), O);
  assert.equal(other.length, 0, 'another pharmacy sees none of it');
});

test('the till finds a medicine by its ingredient and shows whether it needs a prescription', { skip }, async () => {
  await w((c) => ph.saveDrug(c, pctx(), CETAL.product, { ingredient: 'Paracetamol', strength: '500 مجم', form: 'أقراص', rx: true, shelf: 'درج 4' }));
  const hits = await w(async (c) => (await c.query(`SELECT p.name FROM products p JOIN ph_drugs d ON d.product_id=p.id AND d.tenant_id=p.tenant_id WHERE p.tenant_id=$1 AND d.ingredient ILIKE '%paracet%'`, [S.T])).rows);
  assert.equal(hits.length, 4);
  const d = await w(async (c) => (await c.query(`SELECT rx, shelf, strength_key FROM ph_drugs WHERE tenant_id=$1 AND product_id=$2`, [S.T, CETAL.product])).rows[0]);
  assert.deepEqual([d.rx, d.shelf, d.strength_key], [true, 'درج 4', '500']);
});

test('a sheet of drug data: matched rows are updated, new ones need a price, nothing is half-written', { skip }, async () => {
  const r = await w((c) => ph.importDrugs(c, pctx(), [
    { name: 'بروفين 400', ingredient: 'Ibuprofen', strength: '400 مجم', company: 'أبوت', rx: false },
    { name: 'كونجستال', ingredient: 'Paracetamol + Pseudoephedrine + Chlorpheniramine', strength: '', form: 'أقراص', price: 36 },
    { name: 'دوا من غير سعر', ingredient: 'X' },
    { name: '' },
  ], true));
  assert.equal(r.updated, 1); assert.equal(r.created, 1);
  assert.deepEqual(r.skipped.map((s) => s.why), ['صنف جديد من غير سعر', 'من غير اسم']);
  const made = await w(async (c) => (await c.query(`SELECT p.name, v.price, d.ingredient_key FROM products p JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id JOIN ph_drugs d ON d.product_id=p.id AND d.tenant_id=p.tenant_id WHERE p.tenant_id=$1 AND p.name='كونجستال'`, [S.T])).rows[0]);
  assert.equal(Number(made.price), 36);
  assert.equal(made.ingredient_key, 'chlorpheniramine + paracetamol + pseudoephedrine');
  const brufen = await w(async (c) => (await c.query(`SELECT d.company, d.form FROM ph_drugs d JOIN products p ON p.id=d.product_id AND p.tenant_id=d.tenant_id WHERE p.tenant_id=$1 AND p.name='بروفين 400'`, [S.T])).rows[0]);
  assert.equal(brufen.company, 'أبوت');
  const off = await w((c) => ph.importDrugs(c, pctx(), [{ name: 'صنف مش موجود', price: 10 }], false));
  assert.deepEqual(off.skipped.map((s) => s.why), ['مش موجود في الأصناف']);
});

let RX: any;
test('a chronic prescription is dispensed as one invoice and comes back on its day', { skip }, async () => {
  await assert.rejects(w((c) => ph.saveRx(c, pctx(), { patient_name: 'الحاج محمود', items: [{ variant_id: CETAL.variant, qty: 2 }], chronic: true })), /Every how many days/);
  RX = await w((c) => ph.saveRx(c, pctx(), { patient_name: 'الحاج محمود', phone: '01011112222', doctor: 'د. هشام', items: [{ variant_id: CETAL.variant, qty: 2, dose: 'قرص بعد الأكل 3 مرات' }], chronic: true, refill_days: 30 }));
  assert.match(RX.code, /^RX-\d{5}$/);
  assert.equal(RX.next_refill_on, null, 'nothing is due before the first dispense');
  const r = await w((c) => ph.dispense(c, pctx(), till(S), RX.id, { lines: [{ variant_id: CETAL.variant, qty: 2 }], payments: [{ method: 'cash', amount: 60 }] }));
  assert.equal(r.sale.total, 60);
  assert.equal(r.prescription.last_dispensed_on, today());
  assert.equal(r.prescription.next_refill_on, ph.addDays(today(), 30));
  assert.equal(r.prescription.status, 'open', 'a chronic one stays open for next month');
  const left = await w(async (c) => Number((await c.query(`SELECT on_hand FROM stock_levels WHERE tenant_id=$1 AND variant_id=$2`, [S.T, CETAL.variant])).rows[0].on_hand));
  assert.equal(left, 10);
  // the board shows it when its day comes close
  await w((c) => c.query(`UPDATE ph_prescriptions SET next_refill_on=$3::date WHERE tenant_id=$1 AND id=$2`, [S.T, RX.id, ph.addDays(today(), 2)]));
  const d = await w((c) => ph.today(c, pctx(), 60));
  assert.equal(d.refills.length, 1); assert.equal(d.counts.refills_due, 0); assert.equal(d.counts.rx_today, 1);
  await w((c) => c.query(`UPDATE ph_prescriptions SET next_refill_on=$3::date WHERE tenant_id=$1 AND id=$2`, [S.T, RX.id, ph.addDays(today(), -1)]));
  assert.equal((await w((c) => ph.today(c, pctx(), 60))).counts.refills_due, 1);
  // a one-off prescription closes when dispensed
  const once = await w((c) => ph.saveRx(c, pctx(), { patient_name: 'منى', items: [{ variant_id: ABIMOL.variant, qty: 1 }] }));
  const r2 = await w((c) => ph.dispense(c, pctx(), till(S), once.id, { lines: [{ variant_id: ABIMOL.variant, qty: 1 }], payments: [{ method: 'cash', amount: 20 }] }));
  assert.equal(r2.prescription.status, 'dispensed'); assert.equal(r2.prescription.next_refill_on, null);
  // stopped means no more
  await w((c) => ph.saveRx(c, pctx(), { id: RX.id, patient_name: 'الحاج محمود', items: [{ variant_id: CETAL.variant, qty: 2 }], chronic: true, refill_days: 30, status: 'stopped' }));
  await assert.rejects(w((c) => ph.dispense(c, pctx(), till(S), RX.id, { lines: [{ variant_id: CETAL.variant, qty: 1 }], payments: [{ method: 'cash', amount: 30 }] })), /Stopped/);
});

test('a shortage shows as arrived once the item is on the shelf, and is told once', { skip }, async () => {
  const s = await w((c) => ph.addShortage(c, pctx(), { name: '', product_id: PANADOL.product, qty: 2, customer_name: 'أم يوسف', phone: '01055556666' }));
  assert.equal(s.name, 'بانادول 500 مجم 24 قرص');
  const free = await w((c) => ph.addShortage(c, pctx(), { name: 'لبوس أطفال ماركة معينة', customer_name: 'أحمد' }));
  let open = await w((c) => ph.openShortages(c, S.T));
  assert.equal(open.length, 2); assert.equal(open.find((x) => x.id === s.id)!.arrived, false);
  await w((c) => inv!.applyMove(c, { tenantId: S.T, actor: actor(S), settings: inv!.invSettings({}) }, { warehouseId: S.wh, variantId: PANADOL.variant, productId: PANADOL.product, qty: 6, unitCost: 36, reason: 'receive' }));
  open = await w((c) => ph.openShortages(c, S.T));
  assert.equal(open.find((x) => x.id === s.id)!.arrived, true, 'it came in: no one had to mark it');
  assert.equal(open.find((x) => x.id === free.id)!.arrived, false, 'a free-text one waits to be closed by hand');
  assert.equal((await w((c) => ph.today(c, pctx(), 60))).counts.arrived, 1);
  await w((c) => ph.moveShortage(c, pctx(), s.id, 'notified'));
  await assert.rejects(w((c) => ph.moveShortage(c, pctx(), s.id, 'ordered')), /Not in that state/);
  assert.equal((await w((c) => ph.today(c, pctx(), 60))).counts.arrived, 0);
  assert.equal((await w((c) => ph.openShortages(c, O.T), O)).length, 0);
});

test('a controlled item sold waits in the register until it is written, once', { skip }, async () => {
  const TRAM = await drug('ترامادول 50 مجم', 50, 10, { ingredient: 'Tramadol', strength: '50 mg', rx: true, controlled: true });
  const sale = await w((c) => sales!.completeSale(c, till(S), { lines: [{ variant_id: TRAM.variant, qty: 1 }], payments: [{ method: 'cash', amount: 50 }] } as any));
  let pending = await w((c) => ph.controlledPending(c, S.T, TZ));
  assert.equal(pending.length, 1); assert.equal(pending[0].sale_code, sale.code);
  await assert.rejects(w((c) => ph.writeControlled(c, pctx(), { sale_id: sale.id, product_id: TRAM.product, patient_name: 'كريم', national_id: '123' })), /National ID/);
  const k = await w((c) => ph.writeControlled(c, pctx(), { sale_id: sale.id, product_id: TRAM.product, patient_name: 'كريم سعيد', national_id: '٢٩٠٠١٠١٠١٢٣٤٥٦', doctor: 'د. نادر', rx_ref: 'روشتة 77' }));
  assert.equal(k.national_id, '29001010123456');
  assert.equal(k.qty, 1);
  await assert.rejects(w((c) => ph.writeControlled(c, pctx(), { sale_id: sale.id, product_id: TRAM.product, patient_name: 'كريم سعيد' })), /Already written/);
  pending = await w((c) => ph.controlledPending(c, S.T, TZ));
  assert.equal(pending.length, 0);
  // a line that is not controlled cannot be written
  const s2 = await w((c) => sales!.completeSale(c, till(S), { lines: [{ variant_id: ABIMOL.variant, qty: 1 }], payments: [{ method: 'cash', amount: 20 }] } as any));
  await assert.rejects(w((c) => ph.writeControlled(c, pctx(), { sale_id: s2.id, product_id: ABIMOL.product, patient_name: 'حد' })));
  assert.equal((await w((c) => ph.controlledPending(c, O.T, TZ), O)).length, 0);
});

test('the first screen counts what is about to expire and what has gone', { skip }, async () => {
  await w(async (c) => {
    const at = { warehouseId: S.wh, variantId: ABIMOL.variant, productId: ABIMOL.product };
    await inv!.receiveBatch(c, S.T, at, { batch_no: 'L-9', expires_on: ph.addDays(today(), 20) }, 4, 16);
    await inv!.receiveBatch(c, S.T, at, { batch_no: 'L-1', expires_on: ph.addDays(today(), -3) }, 1, 16);
    await inv!.receiveBatch(c, S.T, at, { batch_no: 'L-50', expires_on: ph.addDays(today(), 400) }, 9, 16);
  });
  const d = await w((c) => ph.today(c, pctx(), 60));
  assert.equal(d.counts.expiring, 1); assert.equal(d.counts.expired, 1);
  assert.deepEqual(d.expiring.map((e: any) => e.batch_no), ['L-1', 'L-9'], 'the gone one first, then the nearest');
  assert.equal(d.expiring[1].days_left, 20);
  assert.ok(d.counts.no_data >= 0);
});
