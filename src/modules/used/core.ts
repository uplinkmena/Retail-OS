import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor, auditIn } from '../../platform/audit';
import { nextCounter } from '../catalog/service';
import { num } from '../inventory/service';
import { m2 } from '../pos/service';
import { waPhone } from '../messaging/render';

/**
 * Used goods with books of their own (docs/USED_GOODS.md, migration 053).
 *
 * A second business in the same shop. A used device is bought from a person on a purchase invoice, inspected, maybe repaired, priced,
 * and sold on a sale invoice of its own numbers. Its money goes through the used-goods cash box, and what a seller or a buyer is
 * still owed or owes sits on their used-goods account. Nothing here writes to shop stock, till sales, shop drawers or the shop's
 * credit book — the one exception is a transfer of cash between this box and a shop drawer, which the person asks for by name and
 * which is written on both sides.
 *
 * Nothing is overwritten: a device's purchase price never changes, each cost is a row of its own, a cancelled invoice keeps its rows
 * and gets reversals beside them, and the box's balance is the sum of its movements.
 */

export type UgCtx = { tenantId: string; actor: Actor; userId: string | null; userLabel: string; timezone: string; country: string };

export const CATEGORIES = ['phone', 'tablet', 'laptop', 'watch', 'console', 'other'] as const;
export const GRADES = ['excellent', 'very_good', 'good', 'fair', 'damaged', 'parts'] as const;
export const STATUSES = ['purchased', 'inspection', 'maintenance', 'ready', 'reserved', 'sold', 'returned', 'written_off'] as const;
export const METHODS = ['cash', 'transfer', 'card', 'wallet'] as const;
export const COST_KINDS = ['repair', 'parts', 'accessories', 'cleaning', 'transport', 'other'] as const;
export type Status = typeof STATUSES[number];
export type Method = typeof METHODS[number];

const STATUS_AR: Record<string, string> = {
  purchased: 'اتشترى', inspection: 'تحت الفحص', maintenance: 'في الصيانة', ready: 'جاهز للبيع', reserved: 'محجوز',
  sold: 'اتباع', returned: 'رجع لصاحبه', written_off: 'اتشطب',
};
/** Still in the shop. */
export const ACTIVE: Status[] = ['purchased', 'inspection', 'maintenance', 'ready', 'reserved'];
const SELLABLE: Status[] = ['ready', 'reserved'];
/**
 * The moves a person makes by hand. Buying, selling and cancelling an invoice move a device through their own doors, so «sold» and
 * «returned» are never reached from here, and a device that left the shop stays gone.
 */
export const MOVES: Record<string, Status[]> = {
  purchased: ['inspection', 'maintenance', 'ready', 'written_off'],
  inspection: ['maintenance', 'ready', 'written_off'],
  maintenance: ['inspection', 'ready', 'written_off'],
  ready: ['reserved', 'inspection', 'maintenance', 'written_off'],
  reserved: ['ready'],
};

/** The Luhn check every real IMEI passes: the 15th digit is worked out from the other fourteen. */
export function imeiValid(imei: string): boolean {
  if (!/^\d{15}$/.test(imei)) return false;
  let sum = 0;
  for (let i = 0; i < 15; i++) { let d = Number(imei[i]); if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; } sum += d; }
  return sum % 10 === 0;
}
const cleanImei = (v: string | null | undefined) => { const s = String(v ?? '').replace(/[\s-]/g, ''); return s || null; };
const cleanText = (v: string | null | undefined) => { const s = String(v ?? '').trim(); return s || null; };

async function nextCode(c: PoolClient, tenantId: string, key: string, prefix: string): Promise<string> {
  return `${prefix}-${String(await nextCounter(c, tenantId, key)).padStart(6, '0')}`;
}
async function branchOf(c: PoolClient, tenantId: string, id: string): Promise<{ id: string; name: string }> {
  const b = await row<any>(c, `SELECT id, name, status FROM branches WHERE tenant_id=$1 AND id=$2`, [tenantId, id]);
  if (!b || b.status !== 'active') throw errors.notFound('Branch');
  return b;
}

/* ================================================================ people and their accounts */

export type PersonIn = { account_id?: string | null; name?: string | null; phone?: string | null; national_id?: string | null; id_photos?: string[] };
/** Photos given with a purchase must be this store's own, of the right kind: nobody hangs another shop's picture on a device. */
async function ownPhotos(c: PoolClient, tenantId: string, ids: string[] | undefined, kind: 'used' | 'id_card'): Promise<string[]> {
  const list = [...new Set((ids || []).filter(Boolean))];
  if (!list.length) return [];
  const n = (await row<any>(c, `SELECT count(*)::int AS n FROM media_assets WHERE tenant_id=$1 AND id = ANY($2::uuid[]) AND kind=$3 AND status='active'`, [tenantId, list, kind]))!.n;
  if (n !== list.length) throw errors.notFound('Photo');
  return list;
}
/**
 * Who a person is, in the used-goods business's own list of people — never the shop's customers: a seller of a used phone does not
 * become a shop customer, and nothing the shop does with its customers (its list, its messages, its credit book) reaches them. One
 * phone number is one person in this list, so a seller who comes back is found, not made twice.
 */
export async function personAccount(c: PoolClient, ctx: UgCtx, p: PersonIn): Promise<{ account: any }> {
  let acc: any = null;
  if (p.account_id) {
    acc = await row<any>(c, `SELECT * FROM ug_accounts WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, p.account_id]);
    if (!acc) throw errors.notFound('Account');
  } else {
    const phone = p.phone ? waPhone(p.phone, ctx.country) || p.phone.replace(/[^\d+]/g, '') : null;
    if (phone) acc = await row<any>(c, `SELECT * FROM ug_accounts WHERE tenant_id=$1 AND phone=$2 FOR UPDATE`, [ctx.tenantId, phone]);
    if (!acc) {
      const name = cleanText(p.name);
      if (!name || name.length < 2) throw errors.validation('Who is it?', 'اكتب اسم الشخص');
      acc = await row<any>(c, `INSERT INTO ug_accounts(tenant_id, name, phone, national_id, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [ctx.tenantId, name, phone, cleanText(p.national_id), ctx.userId]);
    }
  }
  if (cleanText(p.national_id) && cleanText(p.national_id) !== acc.national_id) {
    acc = await row<any>(c, `UPDATE ug_accounts SET national_id=$3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, acc.id, cleanText(p.national_id)]);
  }
  return { account: acc };
}

/** One change to what a person owes (+) or is owed (−), with the balance after it. */
async function ledger(c: PoolClient, ctx: UgCtx, accountId: string, kind: string, amount: number, doc: { type: string; id: string; code: string }, note?: string | null) {
  if (Math.abs(amount) < 0.005) return;
  const a = await row<any>(c, `SELECT balance FROM ug_accounts WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, accountId]);
  if (!a) throw errors.notFound('Account');
  const after = m2(num(a.balance) + amount);
  await c.query(`UPDATE ug_accounts SET balance=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, accountId, after]);
  await c.query(`INSERT INTO ug_ledger(tenant_id, account_id, kind, amount, balance_after, doc_type, doc_id, doc_code, note, created_by, by_label)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [ctx.tenantId, accountId, kind, m2(amount), after, doc.type, doc.id, doc.code, note ?? null, ctx.userId, ctx.userLabel]);
}

/* ================================================================ the cash box */

/** What the box of a branch holds in cash now (other ways of paying are counted, but are not in the box). */
export async function boxCash(c: PoolClient, tenantId: string, branchId: string): Promise<number> {
  return num((await row<any>(c, `SELECT coalesce(sum(amount),0) AS s FROM ug_cash WHERE tenant_id=$1 AND branch_id=$2 AND method='cash'`, [tenantId, branchId]))!.s);
}
export type CashIn = { branchId: string; kind: string; amount: number; method: Method; doc_type?: string | null; doc_id?: string | null; doc_code?: string | null; device_id?: string | null; account_id?: string | null; shift_id?: string | null; reason?: string | null };
/**
 * One movement of the box. Cash cannot leave a box that does not hold it: money paid out that the box never had came from somewhere
 * the books do not show (the shop's drawer, a pocket) — so it is refused, and the screen offers a transfer from the shop instead.
 * Movements of one branch's box are taken one at a time, so two payments cannot both spend the same pounds.
 */
export async function cashMove(c: PoolClient, ctx: UgCtx, m: CashIn): Promise<any> {
  const amount = m2(m.amount);
  if (Math.abs(amount) < 0.005) return null;
  await c.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`ug_cash:${ctx.tenantId}:${m.branchId}`]);
  if (amount < 0 && m.method === 'cash') {
    const have = await boxCash(c, ctx.tenantId, m.branchId);
    if (have + amount < -0.005) {
      throw errors.state(`The used-goods box holds ${have}`, `خزنة المستعمل فيها ${m2(have).toLocaleString('en-US')} بس. حوّل فلوس من درج المحل للخزنة الأول، أو سجّل رصيد أول المدة.`);
    }
  }
  const code = await nextCode(c, ctx.tenantId, 'ug_cash', 'UGC');
  return row<any>(c, `INSERT INTO ug_cash(tenant_id, code, branch_id, kind, amount, method, doc_type, doc_id, doc_code, device_id, account_id, shift_id, reason, created_by, by_label)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
  [ctx.tenantId, code, m.branchId, m.kind, amount, m.method, m.doc_type ?? null, m.doc_id ?? null, m.doc_code ?? null, m.device_id ?? null, m.account_id ?? null, m.shift_id ?? null, m.reason ?? null, ctx.userId, ctx.userLabel]);
}

/* ================================================================ devices */

async function event(c: PoolClient, ctx: UgCtx, deviceId: string, e: { kind: string; from?: string | null; to?: string | null; amount?: number | null; cost_kind?: string | null; cash_id?: string | null; doc_code?: string | null; note?: string | null }) {
  await c.query(`INSERT INTO ug_events(tenant_id, device_id, kind, from_status, to_status, amount, cost_kind, cash_id, doc_code, note, created_by, by_label)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
  [ctx.tenantId, deviceId, e.kind, e.from ?? null, e.to ?? null, e.amount ?? null, e.cost_kind ?? null, e.cash_id ?? null, e.doc_code ?? null, e.note ?? null, ctx.userId, ctx.userLabel]);
}
async function loadDevice(c: PoolClient, tenantId: string, id: string, lock = false): Promise<any> {
  const d = await row<any>(c, `SELECT * FROM ug_devices WHERE tenant_id=$1 AND id=$2 ${lock ? 'FOR UPDATE' : ''}`, [tenantId, id]);
  if (!d) throw errors.notFound('Device');
  return d;
}
const label = (d: any) => `${d.brand} ${d.model}`.trim();

/** A person moves a device on: to the bench, to repair, onto the shelf, held for someone, or off the books. */
export async function moveDevice(c: PoolClient, ctx: UgCtx, id: string, to: Status, note?: string | null): Promise<any> {
  const d = await loadDevice(c, ctx.tenantId, id, true);
  if (d.status === to) return d;
  if (!(MOVES[d.status] || []).includes(to)) throw errors.state(`A ${d.status} device cannot become ${to}`, `الجهاز «${STATUS_AR[d.status]}» مينفعش يبقى «${STATUS_AR[to]}» من هنا.`);
  if (to === 'written_off' && !cleanText(note)) throw errors.validation('Why is it written off?', 'اكتب سبب الشطب');
  const n = await row<any>(c, `UPDATE ug_devices SET status=$3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, to]);
  await event(c, ctx, id, { kind: 'status', from: d.status, to, note });
  if (to === 'written_off') await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'used.device_written_off', branchId: d.branch_id, target: { type: 'ug_device', id, label: d.code }, after: { reason: note, cost: m2(num(d.cost) + num(d.extra_cost)) } });
  return n;
}

export type InspectionIn = { grade?: typeof GRADES[number] | null; checks?: Record<string, boolean>; battery?: number | null; result?: string | null; notes?: string | null };
/** The bench's verdict, kept on the device (the last one) and in its history (every one). */
export async function inspectDevice(c: PoolClient, ctx: UgCtx, id: string, i: InspectionIn): Promise<any> {
  const d = await loadDevice(c, ctx.tenantId, id, true);
  if (!ACTIVE.includes(d.status)) throw errors.state('This device has left the shop', 'الجهاز ده مش في المحل');
  const inspection = { checks: i.checks || {}, battery: i.battery ?? null, result: cleanText(i.result), notes: cleanText(i.notes) };
  const n = await row<any>(c, `UPDATE ug_devices SET inspection=$3, grade=coalesce($4, grade), inspected_by=$5, inspected_at=now() WHERE tenant_id=$1 AND id=$2 RETURNING *`,
    [ctx.tenantId, id, JSON.stringify(inspection), i.grade ?? null, ctx.userLabel]);
  const bad = Object.entries(inspection.checks).filter(([, v]) => v === false).map(([k]) => k);
  await event(c, ctx, id, { kind: 'inspection', note: [i.grade ? `grade:${i.grade}` : null, inspection.battery != null ? `battery:${inspection.battery}%` : null, bad.length ? `issues:${bad.join(',')}` : null, inspection.result].filter(Boolean).join(' · ') || null });
  return n;
}

/**
 * Money spent on a device after it was bought — a screen, a battery, cleaning, a charger. Each is a row of its own and adds to the
 * device's whole cost; paid from the box, the box pays it.
 */
export async function addCost(c: PoolClient, ctx: UgCtx, id: string, k: { kind: typeof COST_KINDS[number]; amount: number; note?: string | null; paid: 'box' | 'none'; method?: Method }): Promise<any> {
  const d = await loadDevice(c, ctx.tenantId, id, true);
  if (!ACTIVE.includes(d.status)) throw errors.state('This device has left the shop', 'الجهاز ده مش في المحل، فمينفعش يتحسب عليه تكلفة');
  const amount = m2(k.amount);
  if (!(amount > 0)) throw errors.validation('How much?', 'اكتب المبلغ');
  let cashId: string | null = null;
  if (k.paid === 'box') {
    const m = await cashMove(c, ctx, { branchId: d.branch_id, kind: 'cost', amount: -amount, method: k.method || 'cash', doc_type: 'device', doc_id: d.id, doc_code: d.code, device_id: d.id, reason: cleanText(k.note) || k.kind });
    cashId = m?.id ?? null;
  }
  const n = await row<any>(c, `UPDATE ug_devices SET extra_cost=extra_cost+$3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, amount]);
  await event(c, ctx, id, { kind: 'cost', amount, cost_kind: k.kind, cash_id: cashId, note: cleanText(k.note) });
  return n;
}

/** The price it is offered at; the old one stays in its history. */
export async function setAsking(c: PoolClient, ctx: UgCtx, id: string, asking: number | null): Promise<any> {
  const d = await loadDevice(c, ctx.tenantId, id, true);
  if (!ACTIVE.includes(d.status)) throw errors.state('This device has left the shop', 'الجهاز ده مش في المحل');
  const v = asking == null ? null : m2(asking);
  if (v === (d.asking == null ? null : num(d.asking))) return d;
  const n = await row<any>(c, `UPDATE ug_devices SET asking=$3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, v]);
  await event(c, ctx, id, { kind: 'price', amount: v, note: d.asking == null ? null : `قبلها ${num(d.asking)}` });
  return n;
}

/** What describes a device and may be put right: its words, not its money or its status. */
export async function editDevice(c: PoolClient, ctx: UgCtx, id: string, e: { details?: string | null; accessories?: string | null; note?: string | null; category?: string | null; brand?: string | null; model?: string | null }): Promise<any> {
  const d = await loadDevice(c, ctx.tenantId, id, true);
  return row<any>(c, `UPDATE ug_devices SET details=$3, accessories=$4, note=$5, category=coalesce($6, category), brand=coalesce($7, brand), model=coalesce($8, model) WHERE tenant_id=$1 AND id=$2 RETURNING *`,
    [ctx.tenantId, id, e.details === undefined ? d.details : cleanText(e.details), e.accessories === undefined ? d.accessories : cleanText(e.accessories), e.note === undefined ? d.note : cleanText(e.note), e.category ?? null, cleanText(e.brand), cleanText(e.model)]);
}

/* ================================================================ buying */

export type DeviceIn = {
  photos?: string[];
  category?: typeof CATEGORIES[number]; brand: string; model: string; details?: string | null;
  imei1?: string | null; imei2?: string | null; serial?: string | null; grade?: typeof GRADES[number];
  accessories?: string | null; evaluated?: number | null; cost: number; asking?: number | null; note?: string | null;
};
export type PurchaseIn = { branch_id: string; seller: PersonIn; devices: DeviceIn[]; paid: number; method?: Method; note?: string | null };

/** Numbers must be what they say, unique in the invoice, and not on a device the shop already has. */
async function checkNumbers(c: PoolClient, tenantId: string, devices: DeviceIn[]) {
  const seen = new Map<string, number>();
  devices.forEach((d, i) => {
    for (const [field, raw] of [['imei1', d.imei1], ['imei2', d.imei2]] as const) {
      const v = cleanImei(raw);
      if (v && !imeiValid(v)) throw errors.validation(`IMEI ${v} is not valid`, `الـ IMEI ${v} (جهاز ${i + 1}) مش مظبوط: لازم 15 رقم وآخر رقم يطابق. راجعه من *#06# على الجهاز، ولو مالوش IMEI اكتب السيريال.`);
      if (field === 'imei2' && v && v === cleanImei(d.imei1)) throw errors.validation('IMEI 2 repeats IMEI 1', `الـ IMEI التاني لجهاز ${i + 1} هو نفس الأول`);
    }
    for (const v of [cleanImei(d.imei1), cleanImei(d.imei2), cleanText(d.serial)].filter(Boolean) as string[]) {
      const k = v.toUpperCase();
      if (seen.has(k) && seen.get(k) !== i) throw errors.validation(`${v} is on two devices`, `الرقم ${v} مكتوب على جهازين في نفس الفاتورة`);
      seen.set(k, i);
    }
  });
  const nums = [...seen.keys()];
  if (!nums.length) return;
  const clash = await row<any>(c, `SELECT code, brand, model, status FROM ug_devices WHERE tenant_id=$1 AND status = ANY($3::text[])
      AND (upper(imei1) = ANY($2::text[]) OR upper(imei2) = ANY($2::text[]) OR upper(serial) = ANY($2::text[])) LIMIT 1`, [tenantId, nums, ACTIVE]);
  if (clash) throw errors.conflict('That device is already in the shop', `الجهاز ده موجود عندنا بالفعل (${clash.code} — ${clash.brand} ${clash.model}، ${STATUS_AR[clash.status]}).`);
}

/**
 * Buying one or more devices from one person on one invoice. Each device gets its own code, starts «اتشترى», and its price is its
 * cost for good. What is paid leaves the box; what is not becomes what the shop owes the seller on their used-goods account.
 */
export async function createPurchase(c: PoolClient, ctx: UgCtx, p: PurchaseIn): Promise<any> {
  const branch = await branchOf(c, ctx.tenantId, p.branch_id);
  if (!p.devices.length) throw errors.validation('No device', 'ضيف جهاز واحد على الأقل');
  for (const [i, d] of p.devices.entries()) {
    if (!cleanText(d.brand) || !cleanText(d.model)) throw errors.validation('Brand and model', `اكتب الماركة والموديل لجهاز ${i + 1}`);
    if (!(m2(d.cost) > 0)) throw errors.validation('Price', `اكتب سعر شراء جهاز ${i + 1}. مينفعش جهاز يتشترى بصفر.`);
  }
  await checkNumbers(c, ctx.tenantId, p.devices);
  const total = m2(p.devices.reduce((s, d) => s + m2(d.cost), 0));
  const paid = m2(p.paid);
  if (paid < 0 || paid > total + 0.005) throw errors.validation('Paid', `المدفوع لازم يكون بين صفر و${total}`);
  const method = p.method || 'cash';
  const { account } = await personAccount(c, ctx, p.seller);
  const code = await nextCode(c, ctx.tenantId, 'ug_purchase', 'UGP');
  const idPhotos = await ownPhotos(c, ctx.tenantId, p.seller.id_photos, 'id_card');
  const pur = await row<any>(c, `INSERT INTO ug_purchases(tenant_id, code, branch_id, account_id, seller_name, seller_phone, total, paid, method, note, created_by, by_label, id_photos)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
  [ctx.tenantId, code, branch.id, account.id, account.name, account.phone, total, paid, method, cleanText(p.note), ctx.userId, ctx.userLabel, idPhotos]);
  const devices: any[] = [];
  for (const d of p.devices) {
    const dc = await nextCode(c, ctx.tenantId, 'ug_device', 'UG');
    const photos = await ownPhotos(c, ctx.tenantId, d.photos, 'used');
    const dev = await row<any>(c, `INSERT INTO ug_devices(tenant_id, code, branch_id, category, brand, model, details, imei1, imei2, serial, grade, accessories, note, evaluated, cost, asking, purchase_id, created_by, photos)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING *`,
    [ctx.tenantId, dc, branch.id, d.category || 'phone', cleanText(d.brand), cleanText(d.model), cleanText(d.details), cleanImei(d.imei1), cleanImei(d.imei2), cleanText(d.serial),
      d.grade || 'good', cleanText(d.accessories), cleanText(d.note), d.evaluated == null ? null : m2(d.evaluated), m2(d.cost), d.asking == null ? null : m2(d.asking), pur!.id, ctx.userId, photos]);
    await event(c, ctx, dev!.id, { kind: 'bought', to: 'purchased', amount: m2(d.cost), doc_code: code, note: account.name });
    devices.push(dev);
  }
  if (paid > 0) await cashMove(c, ctx, { branchId: branch.id, kind: 'purchase', amount: -paid, method, doc_type: 'purchase', doc_id: pur!.id, doc_code: code, account_id: account.id, reason: `شراء ${code} — ${account.name}` });
  if (total - paid > 0.005) await ledger(c, ctx, account.id, 'purchase', -(total - paid), { type: 'purchase', id: pur!.id, code }, 'باقي ثمن أجهزة');
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'used.purchase', branchId: branch.id, target: { type: 'ug_purchase', id: pur!.id, label: code }, after: { seller: account.name, devices: devices.length, total, paid } });
  return { purchase: pur, devices };
}

/**
 * Undoing a purchase: the devices go back to the seller and the money comes back — written as reversals beside the original rows,
 * which stay. A device already sold or held for a buyer cannot go back; what was spent on repairs stays spent.
 */
export async function cancelPurchase(c: PoolClient, ctx: UgCtx, id: string, reason: string): Promise<any> {
  const p = await row<any>(c, `SELECT * FROM ug_purchases WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, id]);
  if (!p) throw errors.notFound('Purchase');
  if (p.status !== 'done') throw errors.state('Already cancelled', 'الفاتورة دي اتلغت قبل كده');
  if (!cleanText(reason)) throw errors.validation('Why?', 'اكتب سبب الإلغاء');
  const devs = await rows<any>(c, `SELECT * FROM ug_devices WHERE tenant_id=$1 AND purchase_id=$2 FOR UPDATE`, [ctx.tenantId, id]);
  const stuck = devs.filter((d) => !['purchased', 'inspection', 'maintenance', 'ready'].includes(d.status));
  if (stuck.length) throw errors.state('Some devices cannot go back', `مينفعش تلغي: ${stuck.map((d) => `${d.code} «${STATUS_AR[d.status]}»`).join('، ')}.`);
  for (const d of devs) {
    await c.query(`UPDATE ug_devices SET status='returned' WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, d.id]);
    await event(c, ctx, d.id, { kind: 'returned', from: d.status, to: 'returned', doc_code: p.code, note: reason });
  }
  const paid = num(p.paid), rest = m2(num(p.total) - paid);
  if (paid > 0) await cashMove(c, ctx, { branchId: p.branch_id, kind: 'reversal', amount: paid, method: p.method, doc_type: 'purchase', doc_id: p.id, doc_code: p.code, account_id: p.account_id, reason: `إلغاء ${p.code}: البائع رجّع الفلوس` });
  if (rest > 0.005) await ledger(c, ctx, p.account_id, 'reversal', rest, { type: 'purchase', id: p.id, code: p.code }, `إلغاء ${p.code}`);
  const n = await row<any>(c, `UPDATE ug_purchases SET status='cancelled', cancel_reason=$3, cancelled_at=now(), cancelled_by=$4 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, reason, ctx.userLabel]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'used.purchase_cancelled', branchId: p.branch_id, target: { type: 'ug_purchase', id, label: p.code }, after: { reason, devices: devs.length } });
  return n;
}

/* ================================================================ selling */

export type SaleIn = { branch_id: string; customer?: PersonIn | null; lines: { device_id: string; price: number }[]; discount?: number; extra?: number; paid: number; method?: Method; note?: string | null; warranty_days?: number };

/**
 * Selling devices on an invoice of the used-goods business's own numbers. Only a device that is ready (or held) in this branch can
 * be sold, and only once. Each line keeps the device's whole cost at that moment, so its profit never changes afterwards. What is
 * not paid now is what the buyer owes on their used-goods account — a buyer who leaves owing must be a named person.
 */
export async function createSale(c: PoolClient, ctx: UgCtx, s: SaleIn): Promise<any> {
  const branch = await branchOf(c, ctx.tenantId, s.branch_id);
  if (!s.lines.length) throw errors.validation('No device', 'ضيف جهاز للفاتورة');
  const ids = s.lines.map((l) => l.device_id);
  if (new Set(ids).size !== ids.length) throw errors.validation('A device twice', 'الجهاز مكتوب مرتين في الفاتورة');
  const devs = await rows<any>(c, `SELECT * FROM ug_devices WHERE tenant_id=$1 AND id = ANY($2::uuid[]) ORDER BY code FOR UPDATE`, [ctx.tenantId, ids]);
  const byId = new Map(devs.map((d) => [d.id, d]));
  for (const l of s.lines) {
    const d = byId.get(l.device_id);
    if (!d) throw errors.notFound('Device');
    if (!SELLABLE.includes(d.status)) throw errors.state(`${d.code} is ${d.status}`, `الجهاز ${d.code} «${STATUS_AR[d.status]}»، مينفعش يتباع${d.status === 'sold' ? ' تاني' : ' غير وهو جاهز للبيع'}.`);
    if (d.branch_id !== branch.id) throw errors.state(`${d.code} is in another branch`, `الجهاز ${d.code} في فرع تاني`);
    if (!(m2(l.price) > 0)) throw errors.validation('Price', `اكتب سعر بيع ${d.code}`);
  }
  const subtotal = m2(s.lines.reduce((x, l) => x + m2(l.price), 0));
  const discount = m2(s.discount || 0), extra = m2(s.extra || 0);
  if (discount < 0 || discount > subtotal) throw errors.validation('Discount', 'الخصم أكبر من الفاتورة');
  const total = m2(subtotal - discount + extra);
  if (!(total > 0)) throw errors.validation('Total', 'إجمالي الفاتورة لازم يكون أكبر من صفر');
  const paid = m2(s.paid);
  if (paid < 0 || paid > total + 0.005) throw errors.validation('Paid', `المدفوع لازم يكون بين صفر و${total}`);
  const rest = m2(total - paid);
  const hasPerson = !!(s.customer && (s.customer.account_id || cleanText(s.customer.name) || cleanText(s.customer.phone)));
  if (rest > 0.005 && !hasPerson) throw errors.validation('Who owes it?', 'الباقي هيتسجل على مين؟ اكتب اسم المشتري وموبايله.');
  const who = hasPerson ? await personAccount(c, ctx, s.customer!) : null;
  const method = s.method || 'cash';
  const warranty = Math.max(0, Math.min(730, Math.round(Number(s.warranty_days) || 0)));
  const code = await nextCode(c, ctx.tenantId, 'ug_sale', 'UGS');
  const sale = await row<any>(c, `INSERT INTO ug_sales(tenant_id, code, branch_id, account_id, customer_name, customer_phone, subtotal, discount, extra, total, paid, method, note, created_by, by_label, warranty_days)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
  [ctx.tenantId, code, branch.id, who?.account.id ?? null, who?.account.name ?? null, who?.account.phone ?? null, subtotal, discount, extra, total, paid, method, cleanText(s.note), ctx.userId, ctx.userLabel, warranty]);
  // the last day of the warranty, on the store's own calendar: «ضمان 14 يوم» bought today ends 14 days from today
  const until = warranty > 0 ? (await row<any>(c, `SELECT ((now() AT TIME ZONE $1)::date + $2::int) AS d`, [ctx.timezone, warranty]))!.d : null;
  // each line's share of what the buyer pays: its price, less its share of the discount, plus its share of the extras; the last
  // line takes the pennies, so the lines add up to the invoice exactly
  let given = 0;
  for (const [i, l] of s.lines.entries()) {
    const d = byId.get(l.device_id)!;
    const price = m2(l.price);
    const net = i === s.lines.length - 1 ? m2(total - given) : m2((price / subtotal) * total);
    given = m2(given + net);
    const cost = m2(num(d.cost) + num(d.extra_cost));
    await c.query(`INSERT INTO ug_sale_lines(tenant_id, sale_id, device_id, price, net, cost, sort, warranty_until) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [ctx.tenantId, sale!.id, d.id, price, net, cost, i, until]);
    await c.query(`UPDATE ug_devices SET status='sold', sale_id=$3, sold_price=$4 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, d.id, sale!.id, net]);
    await event(c, ctx, d.id, { kind: 'sold', from: d.status, to: 'sold', amount: net, doc_code: code, note: who?.account.name ?? null });
  }
  if (paid > 0) await cashMove(c, ctx, { branchId: branch.id, kind: 'sale', amount: paid, method, doc_type: 'sale', doc_id: sale!.id, doc_code: code, account_id: who?.account.id ?? null, reason: `بيع ${code}` });
  if (rest > 0.005) await ledger(c, ctx, who!.account.id, 'sale', rest, { type: 'sale', id: sale!.id, code }, 'باقي ثمن أجهزة');
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'used.sale', branchId: branch.id, target: { type: 'ug_sale', id: sale!.id, label: code }, after: { devices: s.lines.length, total, paid } });
  return sale;
}

/** Undoing a sale: the devices are back on the shelf and the money goes back to the buyer, as reversals beside the original rows. */
export async function cancelSale(c: PoolClient, ctx: UgCtx, id: string, reason: string): Promise<any> {
  const s = await row<any>(c, `SELECT * FROM ug_sales WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, id]);
  if (!s) throw errors.notFound('Sale');
  if (s.status !== 'done') throw errors.state('Already cancelled', 'الفاتورة دي اتلغت قبل كده');
  if (!cleanText(reason)) throw errors.validation('Why?', 'اكتب سبب الإلغاء');
  if (await row(c, `SELECT 1 FROM ug_sale_lines WHERE tenant_id=$1 AND sale_id=$2 AND returned_at IS NOT NULL LIMIT 1`, [ctx.tenantId, id])) {
    throw errors.state('Some devices were returned', 'الفاتورة دي فيها جهاز رجع بمرتجع. رجّع الأجهزة الباقية بمرتجع بدل الإلغاء.');
  }
  const lines = await rows<any>(c, `SELECT l.*, d.status, d.sale_id FROM ug_sale_lines l JOIN ug_devices d ON d.id=l.device_id AND d.tenant_id=l.tenant_id WHERE l.tenant_id=$1 AND l.sale_id=$2 FOR UPDATE OF d`, [ctx.tenantId, id]);
  const paid = num(s.paid), rest = m2(num(s.total) - paid);
  if (paid > 0) await cashMove(c, ctx, { branchId: s.branch_id, kind: 'reversal', amount: -paid, method: s.method, doc_type: 'sale', doc_id: s.id, doc_code: s.code, account_id: s.account_id, reason: `إلغاء ${s.code}: الفلوس رجعت للمشتري` });
  if (rest > 0.005 && s.account_id) await ledger(c, ctx, s.account_id, 'reversal', -rest, { type: 'sale', id: s.id, code: s.code }, `إلغاء ${s.code}`);
  for (const l of lines) {
    if (l.status !== 'sold' || l.sale_id !== s.id) continue;
    await c.query(`UPDATE ug_devices SET status='ready', sale_id=NULL, sold_price=NULL WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, l.device_id]);
    await event(c, ctx, l.device_id, { kind: 'status', from: 'sold', to: 'ready', doc_code: s.code, note: `إلغاء البيع: ${reason}` });
  }
  const n = await row<any>(c, `UPDATE ug_sales SET status='cancelled', cancel_reason=$3, cancelled_at=now(), cancelled_by=$4 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, reason, ctx.userLabel]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'used.sale_cancelled', branchId: s.branch_id, target: { type: 'ug_sale', id, label: s.code }, after: { reason, total: num(s.total) } });
  return n;
}

/* ================================================================ accounts: collecting and paying */

/** Money a buyer brings for what they still owe, or money paid to a seller the shop still owes. */
export async function settleAccount(c: PoolClient, ctx: UgCtx, accountId: string, way: 'collect' | 'pay', b: { branch_id: string; amount: number; method?: Method; note?: string | null }): Promise<any> {
  const branch = await branchOf(c, ctx.tenantId, b.branch_id);
  const a = await row<any>(c, `SELECT * FROM ug_accounts WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, accountId]);
  if (!a) throw errors.notFound('Account');
  const amount = m2(b.amount);
  if (!(amount > 0)) throw errors.validation('How much?', 'اكتب المبلغ');
  const bal = num(a.balance);
  if (way === 'collect' && amount > bal + 0.005) throw errors.validation('More than owed', `${a.name} عليه ${m2(Math.max(0, bal))} بس`);
  if (way === 'pay' && amount > -bal + 0.005) throw errors.validation('More than owed', `${a.name} ليه ${m2(Math.max(0, -bal))} بس`);
  const doc = { type: 'account', id: a.id, code: way === 'collect' ? 'تحصيل' : 'دفع' };
  const m = await cashMove(c, ctx, { branchId: branch.id, kind: way, amount: way === 'collect' ? amount : -amount, method: b.method || 'cash', doc_type: 'account', doc_id: a.id, doc_code: a.name, account_id: a.id, reason: cleanText(b.note) || (way === 'collect' ? `تحصيل من ${a.name}` : `دفع لـ ${a.name}`) });
  await ledger(c, ctx, a.id, way, way === 'collect' ? -amount : amount, { ...doc, code: m!.code }, cleanText(b.note));
  return { movement: m, balance: m2(bal + (way === 'collect' ? -amount : amount)) };
}

/* ================================================================ the box by hand: opening, income, expense, transfers, closing */

export async function boxEntry(c: PoolClient, ctx: UgCtx, b: { branch_id: string; kind: 'opening' | 'income' | 'expense'; amount: number; method?: Method; reason: string; category?: string | null }): Promise<any> {
  const branch = await branchOf(c, ctx.tenantId, b.branch_id);
  const amount = m2(b.amount);
  if (!(amount > 0)) throw errors.validation('How much?', 'اكتب المبلغ');
  if (!cleanText(b.reason)) throw errors.validation('Why?', 'اكتب السبب');
  if (b.kind === 'opening') {
    const any = await row(c, `SELECT 1 FROM ug_cash WHERE tenant_id=$1 AND branch_id=$2 LIMIT 1`, [ctx.tenantId, branch.id]);
    if (any) throw errors.state('The box has started', 'رصيد أول المدة بيتسجل مرة واحدة قبل أي حركة. لو فيه فلوس زيادة سجّلها «وارد».');
  }
  const m = await cashMove(c, ctx, { branchId: branch.id, kind: b.kind, amount: b.kind === 'expense' ? -amount : amount, method: b.method || 'cash', doc_type: 'manual', reason: cleanText(b.reason) });
  if (b.kind === 'expense') await c.query(`UPDATE ug_cash SET category=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, m!.id, cleanText(b.category) || 'other']);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: `used.cash_${b.kind}`, branchId: branch.id, target: { type: 'ug_cash', id: m!.id, label: m!.code }, after: { amount, reason: b.reason } });
  return m;
}

/**
 * The one door between the two businesses: cash carried from a shop drawer into the box, or from the box into a drawer. It is
 * written in the box and, as cash in or out, in the person's own open shift, so both sides still count right at closing.
 */
export async function transferWithShop(c: PoolClient, ctx: UgCtx, b: { branch_id: string; way: 'from_shop' | 'to_shop'; amount: number; shift_id: string; note?: string | null }): Promise<any> {
  const branch = await branchOf(c, ctx.tenantId, b.branch_id);
  const amount = m2(b.amount);
  if (!(amount > 0)) throw errors.validation('How much?', 'اكتب المبلغ');
  const sh = await row<any>(c, `SELECT id, status, user_id, branch_id FROM shifts WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, b.shift_id]);
  if (!sh || sh.status !== 'open' || sh.user_id !== ctx.userId) throw errors.state('No open shift', 'مفيش وردية مفتوحة باسمك. افتح الوردية من الكاشير الأول.');
  if (sh.branch_id !== branch.id) throw errors.state('The shift is in another branch', 'الوردية دي في فرع تاني غير خزنة المستعمل دي.');
  const reason = b.way === 'from_shop' ? `تحويل لخزنة المستعمل${b.note ? ` — ${b.note}` : ''}` : `تحويل من خزنة المستعمل${b.note ? ` — ${b.note}` : ''}`;
  const m = await cashMove(c, ctx, { branchId: branch.id, kind: b.way, amount: b.way === 'from_shop' ? amount : -amount, method: 'cash', doc_type: 'shift', doc_id: sh.id, shift_id: sh.id, reason });
  await c.query(`INSERT INTO cash_movements(tenant_id, shift_id, kind, amount, reason, actor_id, actor_label) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [ctx.tenantId, sh.id, b.way === 'from_shop' ? 'out' : 'in', amount, `${reason} (${m!.code})`, ctx.userId, ctx.userLabel]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: `used.cash_${b.way}`, branchId: branch.id, target: { type: 'ug_cash', id: m!.id, label: m!.code }, after: { amount, shift_id: sh.id } });
  return m;
}

/**
 * Counting the box at the end of a day. The difference from the books is written as an adjustment, so tomorrow starts from the cash
 * that is really there — and the closing keeps the difference for anyone to see.
 */
export async function closeBox(c: PoolClient, ctx: UgCtx, b: { branch_id: string; counted: number; note?: string | null }): Promise<any> {
  const branch = await branchOf(c, ctx.tenantId, b.branch_id);
  await c.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`ug_cash:${ctx.tenantId}:${branch.id}`]);
  const counted = m2(b.counted);
  if (counted < 0) throw errors.validation('Counted', 'المعدود مينفعش يبقى بالسالب');
  const expected = await boxCash(c, ctx.tenantId, branch.id);
  const diff = m2(counted - expected);
  const last = await row<any>(c, `SELECT created_at FROM ug_closings WHERE tenant_id=$1 AND branch_id=$2 ORDER BY created_at DESC LIMIT 1`, [ctx.tenantId, branch.id]);
  const byKind = await rows<any>(c, `SELECT kind, method, sum(amount) AS s, count(*)::int AS n FROM ug_cash WHERE tenant_id=$1 AND branch_id=$2 AND created_at > coalesce($3::timestamptz, '-infinity') GROUP BY kind, method`, [ctx.tenantId, branch.id, last?.created_at ?? null]);
  const totals = { since: last?.created_at ?? null, kinds: byKind.map((k) => ({ kind: k.kind, method: k.method, amount: num(k.s), count: k.n })),
    in: m2(byKind.filter((k) => k.method === 'cash' && num(k.s) > 0).reduce((s, k) => s + num(k.s), 0)), out: m2(byKind.filter((k) => k.method === 'cash' && num(k.s) < 0).reduce((s, k) => s - num(k.s), 0)) };
  const cl = await row<any>(c, `INSERT INTO ug_closings(tenant_id, branch_id, expected, counted, diff, totals, note, created_by, by_label) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [ctx.tenantId, branch.id, expected, counted, diff, JSON.stringify(totals), cleanText(b.note), ctx.userId, ctx.userLabel]);
  if (Math.abs(diff) >= 0.005) {
    const code = await nextCode(c, ctx.tenantId, 'ug_cash', 'UGC');
    await c.query(`INSERT INTO ug_cash(tenant_id, code, branch_id, kind, amount, method, doc_type, doc_id, reason, created_by, by_label) VALUES ($1,$2,$3,'adjust',$4,'cash','closing',$5,$6,$7,$8)`,
      [ctx.tenantId, code, branch.id, diff, cl!.id, diff > 0 ? 'زيادة في التقفيل' : 'عجز في التقفيل', ctx.userId, ctx.userLabel]);
  }
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'used.cash_closed', branchId: branch.id, target: { type: 'ug_closing', id: cl!.id, label: branch.name }, after: { expected, counted, diff } });
  return cl;
}

/* ================================================================ reading */

/**
 * The used-goods business at a glance: what is in the shop and what it cost, what was bought and sold in the period and the profit
 * on it, who owes and is owed, and the box. Profit = what the buyers pay for the devices sold − their whole cost; net profit takes
 * the box's general expenses off too. Money still owed by a buyer is revenue already: it is on their account, not missing.
 */
export async function summary(c: PoolClient, tenantId: string, tz: string, q: { from: string; to: string; branch_id?: string | null }) {
  const br = q.branch_id || null;
  const inRange = (col = 'created_at') => `${col} >= ($2::date::timestamp AT TIME ZONE $4) AND ${col} < (($3::date + 1)::timestamp AT TIME ZONE $4) AND ($5::uuid IS NULL OR branch_id = $5)`;
  const p = [tenantId, q.from, q.to, tz, br];
  const stock = await rows<any>(c, `SELECT status, count(*)::int AS n, coalesce(sum(cost + extra_cost),0) AS v FROM ug_devices WHERE tenant_id=$1 AND ($2::uuid IS NULL OR branch_id=$2) AND status = ANY($3::text[]) GROUP BY status`, [tenantId, br, ACTIVE]);
  const bought = await row<any>(c, `SELECT count(*)::int AS invoices, coalesce(sum(total),0) AS total, (SELECT count(*)::int FROM ug_devices d WHERE d.tenant_id=$1 AND d.purchase_id IN (SELECT id FROM ug_purchases WHERE tenant_id=$1 AND status='done' AND ${inRange()})) AS devices
      FROM ug_purchases WHERE tenant_id=$1 AND status='done' AND ${inRange()}`, p);
  // a device brought back is no longer sold: its price leaves the revenue but what was kept back stays, and its cost is back on the shelf
  const sold = await row<any>(c, `SELECT count(DISTINCT s.id)::int AS invoices, count(l.id) FILTER (WHERE l.returned_at IS NULL)::int AS devices,
        coalesce(sum(CASE WHEN l.returned_at IS NULL THEN l.net ELSE l.net - coalesce(r.amount,0) END),0) AS revenue,
        coalesce(sum(l.cost) FILTER (WHERE l.returned_at IS NULL),0) AS cost, coalesce(sum(s.discount) FILTER (WHERE l.sort = 0),0) AS discount,
        count(l.id) FILTER (WHERE l.returned_at IS NOT NULL)::int AS returned, coalesce(sum(r.amount),0) AS refunds
      FROM ug_sales s JOIN ug_sale_lines l ON l.sale_id=s.id AND l.tenant_id=s.tenant_id LEFT JOIN ug_returns r ON r.id=l.return_id AND r.tenant_id=l.tenant_id
      WHERE s.tenant_id=$1 AND s.status='done' AND ${inRange('s.created_at').replace('branch_id', 's.branch_id')}`, p);
  const lost = await row<any>(c, `SELECT
        coalesce((SELECT sum(d.cost + d.extra_cost) FROM ug_events e JOIN ug_devices d ON d.id=e.device_id AND d.tenant_id=e.tenant_id
          WHERE e.tenant_id=$1 AND e.to_status='written_off' AND e.kind IN ('status','counted') AND d.status='written_off' AND ${inRange('e.created_at').replace('branch_id', 'd.branch_id')}),0) AS written_off,
        coalesce((SELECT sum(d.cost + d.extra_cost - r.amount) FROM ug_returns r JOIN ug_devices d ON d.id=r.device_id AND d.tenant_id=r.tenant_id
          WHERE r.tenant_id=$1 AND r.kind='to_seller' AND ${inRange('r.created_at').replace('branch_id', 'r.branch_id')}),0) AS to_seller`, p);
  const spent = await row<any>(c, `SELECT coalesce(-sum(amount) FILTER (WHERE kind='expense'),0) AS expenses, coalesce(-sum(amount) FILTER (WHERE kind='cost'),0) AS device_costs FROM ug_cash WHERE tenant_id=$1 AND ${inRange()}`, p);
  const books = await row<any>(c, `SELECT coalesce(sum(balance) FILTER (WHERE balance > 0),0) AS owed_to_us, coalesce(-sum(balance) FILTER (WHERE balance < 0),0) AS we_owe FROM ug_accounts WHERE tenant_id=$1`, [tenantId]);
  const box = await rows<any>(c, `SELECT method, coalesce(sum(amount),0) AS s FROM ug_cash WHERE tenant_id=$1 AND ($2::uuid IS NULL OR branch_id=$2) GROUP BY method`, [tenantId, br]);
  const aging = await row<any>(c, `SELECT count(*)::int AS n FROM ug_devices WHERE tenant_id=$1 AND ($2::uuid IS NULL OR branch_id=$2) AND status IN ('ready','reserved') AND created_at < now() - interval '30 days'`, [tenantId, br]);
  const by = (s: string) => stock.find((x) => x.status === s);
  const revenue = num(sold!.revenue), cost = num(sold!.cost), expenses = num(spent!.expenses);
  const losses = m2(num(lost!.written_off) + num(lost!.to_seller));
  return {
    stock: { by_status: Object.fromEntries(ACTIVE.map((s) => [s, by(s)?.n ?? 0])), count: stock.reduce((n, x) => n + x.n, 0), value: m2(stock.reduce((n, x) => n + num(x.v), 0)), aging_30: aging!.n },
    bought: { invoices: bought!.invoices, devices: bought!.devices, total: num(bought!.total) },
    sold: { invoices: sold!.invoices, devices: sold!.devices, revenue: m2(revenue), cost: m2(cost), discount: num(sold!.discount), returned: sold!.returned, refunds: num(sold!.refunds) },
    profit: { gross: m2(revenue - cost), expenses: m2(expenses), losses, net: m2(revenue - cost - expenses - losses) },
    device_costs: num(spent!.device_costs),
    books: { owed_to_us: num(books!.owed_to_us), we_owe: num(books!.we_owe) },
    box: Object.fromEntries(METHODS.map((m) => [m, num(box.find((x) => x.method === m)?.s ?? 0)])),
  };
}

export const deviceOut = (d: any, cost: boolean) => ({
  id: d.id, code: d.code, branch_id: d.branch_id, category: d.category, brand: d.brand, model: d.model, details: d.details,
  imei1: d.imei1, imei2: d.imei2, serial: d.serial, grade: d.grade, status: d.status, accessories: d.accessories, note: d.note,
  asking: d.asking == null ? null : num(d.asking), purchase_id: d.purchase_id, sale_id: d.sale_id,
  inspection: d.inspection || {}, inspected_by: d.inspected_by, inspected_at: d.inspected_at, created_at: d.created_at, updated_at: d.updated_at,
  ...(cost ? { evaluated: d.evaluated == null ? null : num(d.evaluated), cost: num(d.cost), extra_cost: num(d.extra_cost), total_cost: m2(num(d.cost) + num(d.extra_cost)), sold_price: d.sold_price == null ? null : num(d.sold_price) } : {}),
  ...(d.branch_name ? { branch_name: d.branch_name } : {}),
  photos: (d.photos || []).map((id: string) => ({ id, sm: `/api/v1/used/photos/${id}/sm`, md: `/api/v1/used/photos/${id}/md` })),
});
/** Adds a photo to a device after it was bought (taken later on the bench). */
export async function addDevicePhoto(c: PoolClient, ctx: UgCtx, id: string, mediaId: string): Promise<any> {
  const d = await loadDevice(c, ctx.tenantId, id, true);
  const [m] = await ownPhotos(c, ctx.tenantId, [mediaId], 'used');
  if ((d.photos || []).length >= 8) throw errors.validation('Too many photos', 'الجهاز عليه 8 صور خلاص');
  return row<any>(c, `UPDATE ug_devices SET photos = array_append(photos, $3::uuid) WHERE tenant_id=$1 AND id=$2 AND NOT ($3::uuid = ANY(photos)) RETURNING *`, [ctx.tenantId, id, m]).then((r) => r || d);
}
