import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { auditIn } from '../../platform/audit';
import { nextCounter } from '../catalog/service';
import { num } from '../inventory/service';
import { m2 } from '../pos/service';
import { type Method, type UgCtx, ACTIVE, cashMove } from './core';

/**
 * Used goods, phase 2 (docs/USED_GOODS.md): returns, the stocktake and the reports. Same rules as the rest: only the used-goods
 * tables move, nothing is deleted, and every change of money or of a device is a row of its own.
 */

const STATUS_AR: Record<string, string> = {
  purchased: 'اتشترى', inspection: 'تحت الفحص', maintenance: 'في الصيانة', ready: 'جاهز للبيع', reserved: 'محجوز',
  sold: 'اتباع', returned: 'رجع لصاحبه', written_off: 'اتشطب',
};
export const EXPENSE_KINDS = ['rent', 'utilities', 'transport', 'packaging', 'salaries', 'marketing', 'maintenance', 'other'] as const;
const CASH_AR: Record<string, string> = {
  opening: 'رصيد أول المدة', purchase: 'شراء جهاز', sale: 'بيع جهاز', collect: 'تحصيل من مشتري', pay: 'دفع لبائع', cost: 'تكلفة جهاز', expense: 'مصروف', income: 'وارد',
  from_shop: 'من درج المحل', to_shop: 'لدرج المحل', adjust: 'فرق تقفيل', reversal: 'إلغاء فاتورة', refund: 'مرتجع لمشتري', seller_refund: 'فلوس رجعت من بائع',
};
const METHOD_AR: Record<string, string> = { cash: 'كاش', transfer: 'تحويل', card: 'كارت', wallet: 'محفظة' };
export const EXPENSE_AR: Record<string, string> = {
  rent: 'إيجار', utilities: 'كهربا ومياه ونت', transport: 'مواصلات', packaging: 'أكياس وتغليف', salaries: 'مرتبات', marketing: 'دعاية', maintenance: 'صيانة المحل', other: 'حاجة تانية',
};
const clean = (v: string | null | undefined) => { const s = String(v ?? '').trim(); return s || null; };
const nextCode = async (c: PoolClient, tenantId: string, key: string, prefix: string) => `${prefix}-${String(await nextCounter(c, tenantId, key)).padStart(6, '0')}`;

async function ledgerMove(c: PoolClient, ctx: UgCtx, accountId: string, amount: number, doc: { type: string; id: string; code: string }, note: string) {
  const a = await row<any>(c, `SELECT balance FROM ug_accounts WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, accountId]);
  if (!a) throw errors.notFound('Account');
  const after = m2(num(a.balance) + amount);
  await c.query(`UPDATE ug_accounts SET balance=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, accountId, after]);
  await c.query(`INSERT INTO ug_ledger(tenant_id, account_id, kind, amount, balance_after, doc_type, doc_id, doc_code, note, created_by, by_label) VALUES ($1,$2,'return',$3,$4,$5,$6,$7,$8,$9,$10)`,
    [ctx.tenantId, accountId, m2(amount), after, doc.type, doc.id, doc.code, note, ctx.userId, ctx.userLabel]);
}
async function deviceEvent(c: PoolClient, ctx: UgCtx, deviceId: string, kind: string, from: string | null, to: string | null, note: string | null, docCode?: string | null, amount?: number | null) {
  await c.query(`INSERT INTO ug_events(tenant_id, device_id, kind, from_status, to_status, amount, doc_code, note, created_by, by_label) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [ctx.tenantId, deviceId, kind, from, to, amount ?? null, docCode ?? null, note, ctx.userId, ctx.userLabel]);
}

/* ================================================================ returns */

export type ReturnIn = { lines: { device_id: string; amount: number }[]; settle: 'cash' | 'account'; method?: Method; reason: string };

/**
 * A buyer brings devices back. Each comes off the sale (the sale stays, the line is marked) and goes to the bench: a device that came
 * back is inspected again before it is sold again. The money goes back from the box, or comes off what the buyer still owes. What
 * is kept back (a fee for a device returned out of warranty, say) stays as revenue of that sale.
 */
export async function returnFromBuyer(c: PoolClient, ctx: UgCtx, saleId: string, b: ReturnIn): Promise<any> {
  const s = await row<any>(c, `SELECT * FROM ug_sales WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, saleId]);
  if (!s) throw errors.notFound('Sale');
  if (s.status !== 'done') throw errors.state('The sale was cancelled', 'الفاتورة دي ملغية');
  if (!clean(b.reason)) throw errors.validation('Why?', 'اكتب سبب المرتجع');
  if (!b.lines.length) throw errors.validation('Which device?', 'اختار الجهاز اللي راجع');
  if (b.settle === 'account' && !s.account_id) throw errors.validation('No account', 'الفاتورة دي مالهاش حساب مشتري، فالفلوس ترجع من الخزنة');
  const today = (await row<any>(c, `SELECT (now() AT TIME ZONE $1)::date AS d`, [ctx.timezone]))!.d;
  const out: any[] = [];
  let total = 0;
  for (const l of b.lines) {
    const line = await row<any>(c, `SELECT l.*, d.status, d.sale_id AS dsale, d.code AS dcode FROM ug_sale_lines l JOIN ug_devices d ON d.id=l.device_id AND d.tenant_id=l.tenant_id
        WHERE l.tenant_id=$1 AND l.sale_id=$2 AND l.device_id=$3 FOR UPDATE OF l, d`, [ctx.tenantId, saleId, l.device_id]);
    if (!line) throw errors.notFound('Line');
    if (line.returned_at || line.status !== 'sold' || line.dsale !== saleId) throw errors.state('Already back', `الجهاز ${line.dcode} رجع قبل كده`);
    const amount = m2(l.amount);
    if (amount < 0 || amount > num(line.net) + 0.005) throw errors.validation('Amount', `المرتجع لجهاز ${line.dcode} لازم يكون بين صفر و${num(line.net)}`);
    const inWarranty = line.warranty_until ? String(line.warranty_until).slice(0, 10) >= String(today).slice(0, 10) : false;
    const code = await nextCode(c, ctx.tenantId, 'ug_return', 'UGR');
    const r = await row<any>(c, `INSERT INTO ug_returns(tenant_id, code, branch_id, kind, device_id, sale_id, account_id, amount, settle, method, in_warranty, reason, created_by, by_label)
      VALUES ($1,$2,$3,'from_buyer',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
    [ctx.tenantId, code, s.branch_id, l.device_id, saleId, s.account_id, amount, b.settle, b.method || 'cash', inWarranty, clean(b.reason), ctx.userId, ctx.userLabel]);
    await c.query(`UPDATE ug_sale_lines SET returned_at=now(), return_id=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, line.id, r!.id]);
    await c.query(`UPDATE ug_devices SET status='inspection', sale_id=NULL, sold_price=NULL WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, l.device_id]);
    await deviceEvent(c, ctx, l.device_id, 'returned', 'sold', 'inspection', `${clean(b.reason)}${inWarranty ? ' · في الضمان' : ''}`, code, amount);
    total = m2(total + amount);
    out.push(r);
  }
  if (total > 0) {
    if (b.settle === 'cash') await cashMove(c, ctx, { branchId: s.branch_id, kind: 'refund', amount: -total, method: b.method || 'cash', doc_type: 'sale', doc_id: s.id, doc_code: s.code, account_id: s.account_id, reason: `مرتجع من ${s.code}: ${clean(b.reason)}` });
    else await ledgerMove(c, ctx, s.account_id, -total, { type: 'sale', id: s.id, code: s.code }, `مرتجع من ${s.code}`);
  }
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'used.return_from_buyer', branchId: s.branch_id, target: { type: 'ug_sale', id: s.id, label: s.code }, after: { devices: out.length, amount: total, settle: b.settle, reason: b.reason } });
  return { returns: out, amount: total };
}

/**
 * A device goes back to the person who sold it (it turned out locked, or not theirs). The device leaves the shop as «رجع لصاحبه»; what
 * the seller pays back comes into the box, or off what the shop still owes them. What it cost and did not come back is a loss.
 */
export async function returnToSeller(c: PoolClient, ctx: UgCtx, deviceId: string, b: { amount: number; settle: 'cash' | 'account'; method?: Method; reason: string }): Promise<any> {
  const d = await row<any>(c, `SELECT d.*, p.account_id, p.code AS pcode FROM ug_devices d JOIN ug_purchases p ON p.id=d.purchase_id AND p.tenant_id=d.tenant_id WHERE d.tenant_id=$1 AND d.id=$2 FOR UPDATE OF d`, [ctx.tenantId, deviceId]);
  if (!d) throw errors.notFound('Device');
  if (!['purchased', 'inspection', 'maintenance', 'ready'].includes(d.status)) throw errors.state(`A ${d.status} device`, `الجهاز «${STATUS_AR[d.status]}»، مينفعش يرجع للبائع من هنا.`);
  if (!clean(b.reason)) throw errors.validation('Why?', 'اكتب سبب الرجوع');
  const amount = m2(b.amount);
  if (amount < 0) throw errors.validation('Amount', 'المبلغ مينفعش يبقى بالسالب');
  const code = await nextCode(c, ctx.tenantId, 'ug_return', 'UGR');
  const r = await row<any>(c, `INSERT INTO ug_returns(tenant_id, code, branch_id, kind, device_id, purchase_id, account_id, amount, settle, method, reason, created_by, by_label)
    VALUES ($1,$2,$3,'to_seller',$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
  [ctx.tenantId, code, d.branch_id, d.id, d.purchase_id, d.account_id, amount, b.settle, b.method || 'cash', clean(b.reason), ctx.userId, ctx.userLabel]);
  await c.query(`UPDATE ug_devices SET status='returned' WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, d.id]);
  await deviceEvent(c, ctx, d.id, 'returned', d.status, 'returned', clean(b.reason), code, amount);
  if (amount > 0) {
    if (b.settle === 'cash') await cashMove(c, ctx, { branchId: d.branch_id, kind: 'seller_refund', amount, method: b.method || 'cash', doc_type: 'device', doc_id: d.id, doc_code: d.code, account_id: d.account_id, reason: `${d.code} رجع للبائع: ${clean(b.reason)}` });
    else await ledgerMove(c, ctx, d.account_id, amount, { type: 'purchase', id: d.purchase_id, code: d.pcode }, `${d.code} رجع للبائع`);
  }
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'used.return_to_seller', branchId: d.branch_id, target: { type: 'ug_device', id: d.id, label: d.code }, after: { amount, settle: b.settle, reason: b.reason, cost: m2(num(d.cost) + num(d.extra_cost)) } });
  return r;
}

/* ================================================================ the stocktake */

/** A stocktake of one branch: the devices the books say are on its shelf, kept as the list to find. */
export async function startCount(c: PoolClient, ctx: UgCtx, branchId: string, note?: string | null): Promise<any> {
  const br = await row<any>(c, `SELECT id, status FROM branches WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, branchId]);
  if (!br || br.status !== 'active') throw errors.notFound('Branch');
  const open = await row<any>(c, `SELECT code FROM ug_counts WHERE tenant_id=$1 AND branch_id=$2 AND status IN ('open','submitted')`, [ctx.tenantId, branchId]);
  if (open) throw errors.conflict('A stocktake is open', `فيه جرد مفتوح للفرع ده (${open.code}). كمّله أو الغيه الأول.`);
  const code = await nextCode(c, ctx.tenantId, 'ug_count', 'UGT');
  const ct = await row<any>(c, `INSERT INTO ug_counts(tenant_id, code, branch_id, note, created_by, by_label) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [ctx.tenantId, code, branchId, clean(note), ctx.userId, ctx.userLabel]);
  await c.query(`INSERT INTO ug_count_lines(tenant_id, count_id, device_id) SELECT tenant_id, $2, id FROM ug_devices WHERE tenant_id=$1 AND branch_id=$3 AND status = ANY($4::text[])`, [ctx.tenantId, ct!.id, branchId, ACTIVE]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'used.count_started', branchId, target: { type: 'ug_count', id: ct!.id, label: code } });
  return ct;
}

/**
 * One scan: the label's code, an IMEI or a serial. Found, found twice, a device of another branch, one the books say left the shop,
 * or a number nobody knows — each is kept as it was scanned.
 */
export async function scanCount(c: PoolClient, ctx: UgCtx, countId: string, raw: string): Promise<{ kind: string; device: any | null }> {
  const ct = await row<any>(c, `SELECT * FROM ug_counts WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, countId]);
  if (!ct) throw errors.notFound('Stocktake');
  if (ct.status !== 'open') throw errors.state('Not open', 'الجرد ده اتقفل');
  const code = String(raw || '').replace(/\s+/g, '').toUpperCase();
  if (code.length < 2) throw errors.validation('Scan', 'امسح الرقم');
  const d = await row<any>(c, `SELECT id, code, brand, model, imei1, serial, status, branch_id FROM ug_devices WHERE tenant_id=$1 AND (upper(code)=$2 OR upper(imei1)=$2 OR upper(imei2)=$2 OR upper(serial)=$2)
      ORDER BY (status = ANY($3::text[])) DESC, created_at DESC LIMIT 1`, [ctx.tenantId, code, ACTIVE]);
  let kind = 'unknown';
  if (d) {
    const line = await row<any>(c, `SELECT id, found_at FROM ug_count_lines WHERE tenant_id=$1 AND count_id=$2 AND device_id=$3 FOR UPDATE`, [ctx.tenantId, countId, d.id]);
    if (line && !line.found_at) { kind = 'found'; await c.query(`UPDATE ug_count_lines SET found_at=now(), found_by=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, line.id, ctx.userLabel]); }
    else if (line) kind = 'duplicate';
    else if ((ACTIVE as string[]).includes(d.status)) {
      // already scanned once as a stranger: the same device twice is a duplicate, not two strangers
      const seen = await row(c, `SELECT 1 FROM ug_count_scans WHERE tenant_id=$1 AND count_id=$2 AND device_id=$3 LIMIT 1`, [ctx.tenantId, countId, d.id]);
      kind = seen ? 'duplicate' : 'wrong_branch';
    } else {
      const seen = await row(c, `SELECT 1 FROM ug_count_scans WHERE tenant_id=$1 AND count_id=$2 AND device_id=$3 LIMIT 1`, [ctx.tenantId, countId, d.id]);
      kind = seen ? 'duplicate' : 'not_in_shop';
    }
  }
  await c.query(`INSERT INTO ug_count_scans(tenant_id, count_id, raw, device_id, kind, created_by, by_label) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [ctx.tenantId, countId, code, d?.id ?? null, kind, ctx.userId, ctx.userLabel]);
  return { kind, device: d ? { id: d.id, code: d.code, brand: d.brand, model: d.model, imei1: d.imei1, serial: d.serial, status: d.status } : null };
}

/** The stocktake as it stands: expected, found, missing (with their value), and everything that did not belong. */
export async function countView(c: PoolClient, tenantId: string, countId: string, withCost: boolean): Promise<any> {
  const ct = await row<any>(c, `SELECT ct.*, b.name AS branch_name FROM ug_counts ct LEFT JOIN branches b ON b.id=ct.branch_id AND b.tenant_id=ct.tenant_id WHERE ct.tenant_id=$1 AND ct.id=$2`, [tenantId, countId]);
  if (!ct) throw errors.notFound('Stocktake');
  const lines = await rows<any>(c, `SELECT l.device_id, l.found_at, l.found_by, d.code, d.brand, d.model, d.imei1, d.serial, d.status, d.branch_id, d.cost + d.extra_cost AS total_cost
      FROM ug_count_lines l JOIN ug_devices d ON d.id=l.device_id AND d.tenant_id=l.tenant_id WHERE l.tenant_id=$1 AND l.count_id=$2 ORDER BY d.code`, [tenantId, countId]);
  const scans = await rows<any>(c, `SELECT s.id, s.raw, s.kind, s.created_at, s.by_label, d.code, d.brand, d.model, d.status, d.branch_id, b.name AS branch_name
      FROM ug_count_scans s LEFT JOIN ug_devices d ON d.id=s.device_id AND d.tenant_id=s.tenant_id LEFT JOIN branches b ON b.id=d.branch_id AND b.tenant_id=d.tenant_id
      WHERE s.tenant_id=$1 AND s.count_id=$2 AND s.kind <> 'found' ORDER BY s.created_at DESC`, [tenantId, countId]);
  // a device sold (or moved) after the count started is not missing: it left the shelf through its own door
  const stillHere = (l: any) => (ACTIVE as string[]).includes(l.status) && l.branch_id === ct.branch_id;
  const found = lines.filter((l) => l.found_at);
  const missing = lines.filter((l) => !l.found_at && stillHere(l));
  const left = lines.filter((l) => !l.found_at && !stillHere(l));
  const dev = (l: any) => ({ id: l.device_id, code: l.code, brand: l.brand, model: l.model, imei1: l.imei1, serial: l.serial, status: l.status, found_at: l.found_at, found_by: l.found_by, ...(withCost ? { total_cost: num(l.total_cost) } : {}) });
  return {
    count: { id: ct.id, code: ct.code, branch_id: ct.branch_id, branch_name: ct.branch_name, status: ct.status, note: ct.note, by_label: ct.by_label, created_at: ct.created_at,
      submitted_at: ct.submitted_at, submitted_by: ct.submitted_by, approved_at: ct.approved_at, approved_by: ct.approved_by, result: ct.result },
    totals: { expected: lines.length, found: found.length, missing: missing.length, left: left.length,
      wrong_branch: scans.filter((s) => s.kind === 'wrong_branch').length, not_in_shop: scans.filter((s) => s.kind === 'not_in_shop').length,
      unknown: scans.filter((s) => s.kind === 'unknown').length, duplicate: scans.filter((s) => s.kind === 'duplicate').length,
      ...(withCost ? { missing_value: m2(missing.reduce((s, l) => s + num(l.total_cost), 0)) } : {}) },
    found: found.map(dev), missing: missing.map(dev), left: left.map(dev),
    scans: scans.map((s) => ({ id: s.id, raw: s.raw, kind: s.kind, created_at: s.created_at, by_label: s.by_label, code: s.code, brand: s.brand, model: s.model, status: s.status, branch_name: s.branch_name })),
  };
}

/** The counter is done: the stocktake waits for someone who may approve it. Nothing on the books moves yet. */
export async function submitCount(c: PoolClient, ctx: UgCtx, countId: string): Promise<any> {
  const ct = await row<any>(c, `UPDATE ug_counts SET status='submitted', submitted_at=now(), submitted_by=$3 WHERE tenant_id=$1 AND id=$2 AND status='open' RETURNING *`, [ctx.tenantId, countId, ctx.userLabel]);
  if (!ct) throw errors.state('Not open', 'الجرد ده مش مفتوح');
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'used.count_submitted', branchId: ct.branch_id, target: { type: 'ug_count', id: ct.id, label: ct.code } });
  return ct;
}

/**
 * The approval, the only step that changes the books: a device still missing is written off as «عجز جرد», a device of another branch
 * found on this shelf moves to this branch. What it did and the value of what was written off are kept on the stocktake.
 */
export async function approveCount(c: PoolClient, ctx: UgCtx, countId: string): Promise<any> {
  const ct = await row<any>(c, `SELECT * FROM ug_counts WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, countId]);
  if (!ct) throw errors.notFound('Stocktake');
  if (ct.status !== 'submitted') throw errors.state('Not submitted', 'الجرد لازم يتقفل من اللي عدّ الأول');
  const v = await countView(c, ctx.tenantId, countId, true);
  let value = 0;
  for (const m of v.missing) {
    const d = await row<any>(c, `SELECT id, status, branch_id, cost + extra_cost AS v FROM ug_devices WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, m.id]);
    if (!d || !(ACTIVE as string[]).includes(d.status) || d.branch_id !== ct.branch_id) continue;
    await c.query(`UPDATE ug_devices SET status='written_off' WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, d.id]);
    await deviceEvent(c, ctx, d.id, 'counted', d.status, 'written_off', `عجز جرد ${ct.code}`, ct.code);
    value = m2(value + num(d.v));
  }
  const moved: string[] = [];
  for (const s of await rows<any>(c, `SELECT DISTINCT device_id FROM ug_count_scans WHERE tenant_id=$1 AND count_id=$2 AND kind='wrong_branch'`, [ctx.tenantId, countId])) {
    const d = await row<any>(c, `SELECT id, code, status, branch_id FROM ug_devices WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, s.device_id]);
    if (!d || !(ACTIVE as string[]).includes(d.status) || d.branch_id === ct.branch_id) continue;
    await c.query(`UPDATE ug_devices SET branch_id=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, d.id, ct.branch_id]);
    await deviceEvent(c, ctx, d.id, 'counted', d.status, d.status, `اتلقى في جرد ${ct.code} في فرع تاني فاتنقل له`, ct.code);
    moved.push(d.code);
  }
  const result = { written_off: v.missing.map((m: any) => m.code), written_off_value: value, moved, not_in_shop: v.totals.not_in_shop, unknown: v.totals.unknown };
  const n = await row<any>(c, `UPDATE ug_counts SET status='approved', approved_at=now(), approved_by=$3, result=$4 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, countId, ctx.userLabel, JSON.stringify(result)]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'used.count_approved', branchId: ct.branch_id, target: { type: 'ug_count', id: ct.id, label: ct.code }, after: result });
  return n;
}

export async function cancelCount(c: PoolClient, ctx: UgCtx, countId: string): Promise<any> {
  const ct = await row<any>(c, `UPDATE ug_counts SET status='cancelled' WHERE tenant_id=$1 AND id=$2 AND status IN ('open','submitted') RETURNING *`, [ctx.tenantId, countId]);
  if (!ct) throw errors.state('Closed', 'الجرد ده مش مفتوح');
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'used.count_cancelled', branchId: ct.branch_id, target: { type: 'ug_count', id: ct.id, label: ct.code } });
  return ct;
}

/* ================================================================ reports */

export const REPORTS = ['sales', 'purchases', 'stock', 'returns', 'box', 'expenses', 'people', 'staff'] as const;
export type Report = typeof REPORTS[number];
type Col = { key: string; label: string; num?: boolean; cost?: boolean };

/**
 * One report of the used-goods business for a period (the store's own days), as columns and rows: the screen shows it, the CSV is
 * the same rows for Excel. Cost and profit columns are only there for those who may see them.
 */
export async function report(c: PoolClient, tenantId: string, tz: string, kind: Report, q: { from: string; to: string; branch_id?: string | null }, withCost: boolean): Promise<{ columns: Col[]; rows: any[]; totals: Record<string, number> }> {
  const p = [tenantId, q.from, q.to, tz, q.branch_id || null];
  const range = (col: string, br: string) => `${col} >= ($2::date::timestamp AT TIME ZONE $4) AND ${col} < (($3::date + 1)::timestamp AT TIME ZONE $4) AND ($5::uuid IS NULL OR ${br} = $5)`;
  const day = (col: string) => `to_char(${col} AT TIME ZONE $4, 'YYYY-MM-DD HH24:MI')`;
  let columns: Col[] = []; let data: any[] = [];
  if (kind === 'sales') {
    columns = [{ key: 'at', label: 'الوقت' }, { key: 'code', label: 'الفاتورة' }, { key: 'device', label: 'الجهاز' }, { key: 'imei', label: 'IMEI / سيريال' }, { key: 'buyer', label: 'المشتري' },
      { key: 'by', label: 'الموظف' }, { key: 'price', label: 'السعر', num: true }, { key: 'net', label: 'بعد الخصم', num: true }, { key: 'cost', label: 'التكلفة', num: true, cost: true },
      { key: 'profit', label: 'الربح', num: true, cost: true }, { key: 'warranty', label: 'الضمان لحد' }, { key: 'returned', label: 'مرتجع', num: true }];
    data = await rows<any>(c, `SELECT ${day('s.created_at')} AS at, s.code, d.brand || ' ' || d.model AS device, coalesce(d.imei1, d.serial, '') AS imei, coalesce(s.customer_name, '') AS buyer, s.by_label AS by,
        l.price, l.net, l.cost, CASE WHEN l.returned_at IS NULL THEN l.net - l.cost ELSE l.net - coalesce(r.amount,0) END AS profit, coalesce(to_char(l.warranty_until, 'YYYY-MM-DD'), '') AS warranty,
        coalesce(r.amount, 0) AS returned
      FROM ug_sales s JOIN ug_sale_lines l ON l.sale_id=s.id AND l.tenant_id=s.tenant_id JOIN ug_devices d ON d.id=l.device_id AND d.tenant_id=l.tenant_id
      LEFT JOIN ug_returns r ON r.id=l.return_id AND r.tenant_id=l.tenant_id
      WHERE s.tenant_id=$1 AND s.status='done' AND ${range('s.created_at', 's.branch_id')} ORDER BY s.created_at, l.sort`, p);
  } else if (kind === 'purchases') {
    columns = [{ key: 'at', label: 'الوقت' }, { key: 'code', label: 'الفاتورة' }, { key: 'seller', label: 'البائع' }, { key: 'phone', label: 'الموبايل' }, { key: 'devices', label: 'أجهزة', num: true },
      { key: 'total', label: 'الإجمالي', num: true }, { key: 'paid', label: 'المدفوع', num: true }, { key: 'rest', label: 'الباقي للبائع', num: true }, { key: 'status', label: 'الحالة' }, { key: 'by', label: 'الموظف' }];
    data = await rows<any>(c, `SELECT ${day('p.created_at')} AS at, p.code, p.seller_name AS seller, coalesce(p.seller_phone,'') AS phone,
        (SELECT count(*)::int FROM ug_devices d WHERE d.tenant_id=p.tenant_id AND d.purchase_id=p.id) AS devices, p.total, p.paid, p.total - p.paid AS rest,
        CASE p.status WHEN 'done' THEN 'سارية' ELSE 'ملغية' END AS status, p.by_label AS by
      FROM ug_purchases p WHERE p.tenant_id=$1 AND ${range('p.created_at', 'p.branch_id')} ORDER BY p.created_at`, p);
  } else if (kind === 'stock') {
    columns = [{ key: 'code', label: 'الكود' }, { key: 'device', label: 'الجهاز' }, { key: 'imei', label: 'IMEI / سيريال' }, { key: 'status', label: 'الموقف' }, { key: 'branch', label: 'الفرع' },
      { key: 'days', label: 'بقاله (يوم)', num: true }, { key: 'cost', label: 'التكلفة', num: true, cost: true }, { key: 'asking', label: 'سعر البيع', num: true }];
    data = await rows<any>(c, `SELECT d.code, d.brand || ' ' || d.model AS device, coalesce(d.imei1, d.serial, '') AS imei, d.status, coalesce(b.name,'') AS branch,
        (now()::date - (d.created_at AT TIME ZONE $2)::date) AS days, d.cost + d.extra_cost AS cost, d.asking
      FROM ug_devices d LEFT JOIN branches b ON b.id=d.branch_id AND b.tenant_id=d.tenant_id
      WHERE d.tenant_id=$1 AND d.status = ANY($3::text[]) AND ($4::uuid IS NULL OR d.branch_id=$4) ORDER BY d.created_at`, [tenantId, tz, ACTIVE, q.branch_id || null]);
    data = data.map((r) => ({ ...r, status: STATUS_AR[r.status] || r.status }));
  } else if (kind === 'returns') {
    columns = [{ key: 'at', label: 'الوقت' }, { key: 'code', label: 'المرتجع' }, { key: 'kind', label: 'النوع' }, { key: 'device', label: 'الجهاز' }, { key: 'doc', label: 'الفاتورة' },
      { key: 'amount', label: 'المبلغ', num: true }, { key: 'settle', label: 'الفلوس' }, { key: 'warranty', label: 'في الضمان' }, { key: 'reason', label: 'السبب' }, { key: 'by', label: 'الموظف' }];
    data = await rows<any>(c, `SELECT ${day('r.created_at')} AS at, r.code, CASE r.kind WHEN 'from_buyer' THEN 'من مشتري' ELSE 'للبائع' END AS kind, d.code || ' ' || d.brand || ' ' || d.model AS device,
        coalesce(s.code, p.code, '') AS doc, r.amount, CASE r.settle WHEN 'cash' THEN 'من الخزنة / ليها' ELSE 'على الحساب' END AS settle, CASE WHEN r.in_warranty THEN 'أيوه' ELSE '' END AS warranty, r.reason, r.by_label AS by
      FROM ug_returns r JOIN ug_devices d ON d.id=r.device_id AND d.tenant_id=r.tenant_id LEFT JOIN ug_sales s ON s.id=r.sale_id AND s.tenant_id=r.tenant_id LEFT JOIN ug_purchases p ON p.id=r.purchase_id AND p.tenant_id=r.tenant_id
      WHERE r.tenant_id=$1 AND ${range('r.created_at', 'r.branch_id')} ORDER BY r.created_at`, p);
  } else if (kind === 'box') {
    columns = [{ key: 'at', label: 'الوقت' }, { key: 'code', label: 'الحركة' }, { key: 'kind', label: 'النوع' }, { key: 'method', label: 'الطريقة' }, { key: 'amount', label: 'المبلغ', num: true },
      { key: 'reason', label: 'البيان' }, { key: 'by', label: 'مين' }];
    data = await rows<any>(c, `SELECT ${day('x.created_at')} AS at, x.code, x.kind, x.method, x.amount, coalesce(x.reason, x.doc_code, '') AS reason, x.by_label AS by
      FROM ug_cash x WHERE x.tenant_id=$1 AND ${range('x.created_at', 'x.branch_id')} ORDER BY x.created_at`, p);
    data = data.map((r) => ({ ...r, kind: CASH_AR[r.kind] || r.kind, method: METHOD_AR[r.method] || r.method }));
  } else if (kind === 'expenses') {
    columns = [{ key: 'at', label: 'الوقت' }, { key: 'code', label: 'الحركة' }, { key: 'category', label: 'البند' }, { key: 'amount', label: 'المبلغ', num: true }, { key: 'reason', label: 'البيان' }, { key: 'by', label: 'مين' }];
    data = await rows<any>(c, `SELECT ${day('x.created_at')} AS at, x.code, coalesce(x.category, 'other') AS category, -x.amount AS amount, coalesce(x.reason,'') AS reason, x.by_label AS by
      FROM ug_cash x WHERE x.tenant_id=$1 AND x.kind='expense' AND ${range('x.created_at', 'x.branch_id')} ORDER BY x.created_at`, p);
    data = data.map((r) => ({ ...r, category: EXPENSE_AR[r.category] || r.category }));
  } else if (kind === 'people') {
    columns = [{ key: 'name', label: 'الاسم' }, { key: 'phone', label: 'الموبايل' }, { key: 'they_owe', label: 'عليه', num: true }, { key: 'we_owe', label: 'ليه', num: true },
      { key: 'purchases', label: 'باع لنا', num: true }, { key: 'sales', label: 'اشترى', num: true }];
    data = await rows<any>(c, `SELECT a.name, coalesce(a.phone,'') AS phone, greatest(a.balance,0) AS they_owe, greatest(-a.balance,0) AS we_owe,
        (SELECT count(*)::int FROM ug_purchases x WHERE x.tenant_id=a.tenant_id AND x.account_id=a.id AND x.status='done') AS purchases,
        (SELECT count(*)::int FROM ug_sales x WHERE x.tenant_id=a.tenant_id AND x.account_id=a.id AND x.status='done') AS sales
      FROM ug_accounts a WHERE a.tenant_id=$1 ORDER BY abs(a.balance) DESC, a.name`, [tenantId]);
  } else {
    columns = [{ key: 'by', label: 'الموظف' }, { key: 'bought', label: 'أجهزة اشتراها', num: true }, { key: 'bought_value', label: 'قيمتها', num: true },
      { key: 'sold', label: 'أجهزة باعها', num: true }, { key: 'revenue', label: 'المبيعات', num: true }, { key: 'profit', label: 'الربح', num: true, cost: true }];
    data = await rows<any>(c, `WITH b AS (SELECT p.by_label AS by, count(d.id)::int AS bought, coalesce(sum(d.cost),0) AS bought_value FROM ug_purchases p JOIN ug_devices d ON d.purchase_id=p.id AND d.tenant_id=p.tenant_id
          WHERE p.tenant_id=$1 AND p.status='done' AND ${range('p.created_at', 'p.branch_id')} GROUP BY p.by_label),
        s AS (SELECT s.by_label AS by, count(l.id) FILTER (WHERE l.returned_at IS NULL)::int AS sold, coalesce(sum(CASE WHEN l.returned_at IS NULL THEN l.net ELSE l.net - coalesce(r.amount,0) END),0) AS revenue,
          coalesce(sum(CASE WHEN l.returned_at IS NULL THEN l.net - l.cost ELSE l.net - coalesce(r.amount,0) END),0) AS profit
          FROM ug_sales s JOIN ug_sale_lines l ON l.sale_id=s.id AND l.tenant_id=s.tenant_id LEFT JOIN ug_returns r ON r.id=l.return_id AND r.tenant_id=l.tenant_id
          WHERE s.tenant_id=$1 AND s.status='done' AND ${range('s.created_at', 's.branch_id')} GROUP BY s.by_label)
      SELECT coalesce(b.by, s.by) AS by, coalesce(b.bought,0) AS bought, coalesce(b.bought_value,0) AS bought_value, coalesce(s.sold,0) AS sold, coalesce(s.revenue,0) AS revenue, coalesce(s.profit,0) AS profit
      FROM b FULL JOIN s ON s.by=b.by ORDER BY coalesce(s.revenue,0) DESC`, p);
  }
  const shown = columns.filter((x) => withCost || !x.cost);
  const out = data.map((r) => Object.fromEntries(shown.map((x) => [x.key, x.num ? num(r[x.key]) : r[x.key] ?? ''])));
  const totals: Record<string, number> = {};
  for (const x of shown) if (x.num && !['days'].includes(x.key)) totals[x.key] = m2(out.reduce((s, r) => s + (Number(r[x.key]) || 0), 0));
  return { columns: shown, rows: out, totals };
}

/** The same rows for Excel: UTF-8 with its mark, so Arabic opens right. */
export function toCsv(r: { columns: Col[]; rows: any[] }): string {
  // a number stays a number; text that Excel would run as a formula is kept as text
  const cell = (v: any) => {
    if (typeof v === 'number') return String(v);
    const s = v == null ? '' : String(v);
    const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
    return /[",\n\r]/.test(safe) || safe !== s ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return '﻿' + [r.columns.map((x) => cell(x.label)).join(','), ...r.rows.map((row) => r.columns.map((x) => cell(row[x.key])).join(','))].join('\r\n') + '\r\n';
}
