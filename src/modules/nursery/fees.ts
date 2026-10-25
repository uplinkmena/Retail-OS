import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { auditIn } from '../../platform/audit';
import { num } from '../inventory/service';
import { m2 } from '../pos/service';
import { PosCtx, completeSale, type PaymentIn } from '../pos/sales';
import { NurseryCtx, localDay, seqCode } from './core';
import { appLink, tellFamily } from './notify';
import { whenText } from '../messaging/service';

/**
 * Fees. A month's bill (مطالبة) is a statement of what a child's family owes: the child's fees, less the sibling
 * discount and the child's own discounts, plus pending charges such as a late pickup. It is not money. Money
 * moves only at a till: paying a bill — all of it or part — is an ordinary invoice inside a shift, so the cash,
 * the receipt and the shift close always agree, and the bill keeps the list of the invoices that paid it.
 */

const MONTHS_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
export const periodText = (p: string) => { const [y, m] = p.split('-').map(Number); return `${MONTHS_AR[m - 1]} ${y}`; };
const lastDay = (p: string) => { const [y, m] = p.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const addDays = (d: string, n: number) => { const [y, m, dd] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10); };

/** The one service item every fee payment is invoiced as: made once per nursery, hidden from its shelves. */
export async function feeVariant(c: PoolClient, tenantId: string): Promise<string> {
  const had = await row<any>(c, `SELECT v.id FROM products p JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id WHERE p.tenant_id=$1 AND p.sku='__nursery_fees' LIMIT 1`, [tenantId]);
  if (had) return had.id;
  const unit = await row<any>(c, `SELECT id FROM units WHERE tenant_id=$1 ORDER BY (code='service') DESC, (code='piece') DESC, sort LIMIT 1`, [tenantId]);
  if (!unit) throw errors.state('The store has no units yet', 'المتجر لسه مافيهوش وحدات');
  // education fees carry no VAT: a 0% rate of its own, so a store that charges tax on uniforms still bills fees exactly
  const zero = (await row<any>(c, `SELECT id FROM tax_rates WHERE tenant_id=$1 AND rate=0 AND status='active' ORDER BY created_at LIMIT 1`, [tenantId]))
    ?? (await row<any>(c, `INSERT INTO tax_rates (tenant_id, name, rate) VALUES ($1,'معفى (مصروفات تعليمية)',0) RETURNING id`, [tenantId]));
  const p = await row<any>(c, `INSERT INTO products(tenant_id, kind, name, sku, base_unit_id, track_inventory, status, tax_rate_id) VALUES ($1,'service','مصروفات الحضانة','__nursery_fees',$2,false,'active',$3) RETURNING id`, [tenantId, unit.id, zero!.id]);
  const v = await row<any>(c, `INSERT INTO product_variants(tenant_id, product_id, price, cost, is_default) VALUES ($1,$2,0,0,true) RETURNING id`, [tenantId, p!.id]);
  return v!.id;
}

/* ------------------------------------------------------------------ making a bill */

type Line = { name: string; kind: string; amount: number; discount: number; fee_id?: string; once?: boolean; charge_id?: string };

/** The child's lines for a month, as they would be billed now. */
export async function draftLines(c: PoolClient, ctx: NurseryCtx, childId: string, period: string): Promise<{ lines: Line[]; payer: string | null }> {
  const k = await row<any>(c, `SELECT id, name, created_at FROM nursery_children WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, childId]);
  if (!k) throw errors.notFound('Child');
  const payer = await row<any>(c, `SELECT p.customer_id FROM nursery_child_people l JOIN nursery_people p ON p.id=l.person_id AND p.tenant_id=l.tenant_id WHERE l.tenant_id=$1 AND l.child_id=$2 AND l.is_payer`, [ctx.tenantId, childId]);
  // a sibling discount for every child of the same payer after the first one enrolled
  let sibling = false;
  if (payer?.customer_id && ctx.settings.sibling_discount_pct > 0) {
    const older = await row<any>(c, `SELECT count(*)::int AS n FROM nursery_children k JOIN nursery_child_people l ON l.child_id=k.id AND l.tenant_id=k.tenant_id AND l.is_payer
        JOIN nursery_people p ON p.id=l.person_id AND p.tenant_id=l.tenant_id
       WHERE k.tenant_id=$1 AND p.customer_id=$2 AND k.status='enrolled' AND k.id<>$3 AND (k.created_at, k.id) < ($4::timestamptz, $3::uuid)`, [ctx.tenantId, payer.customer_id, childId, k.created_at]);
    sibling = (older?.n || 0) > 0;
  }
  const fees = await rows<any>(c, `SELECT f.id, f.name, f.kind, f.period, f.sibling_discount, coalesce(cf.amount, f.amount) AS amount, cf.discount_pct, cf.billed_once
      FROM nursery_child_fees cf JOIN nursery_fees f ON f.id=cf.fee_id AND f.tenant_id=cf.tenant_id
     WHERE cf.tenant_id=$1 AND cf.child_id=$2 AND f.status='active' AND (f.period='monthly' OR NOT cf.billed_once) ORDER BY f.sort, f.name`, [ctx.tenantId, childId]);
  const lines: Line[] = [];
  for (const f of fees) {
    const amount = num(f.amount);
    let disc = m2(amount * num(f.discount_pct) / 100);
    if (sibling && f.sibling_discount) disc = m2(disc + (amount - disc) * ctx.settings.sibling_discount_pct / 100);
    lines.push({ name: f.name, kind: f.kind, amount, discount: disc, fee_id: f.id, once: f.period === 'once' });
  }
  const charges = await rows<any>(c, `SELECT id, name, kind, amount FROM nursery_charges WHERE tenant_id=$1 AND child_id=$2 AND status='pending' AND day <= $3::date ORDER BY day`, [ctx.tenantId, childId, lastDay(period)]);
  for (const ch of charges) lines.push({ name: ch.name, kind: ch.kind, amount: num(ch.amount), discount: 0, charge_id: ch.id });
  return { lines, payer: payer?.customer_id ?? null };
}

/**
 * Issues the month's bills: every enrolled child who started by the end of the month and has no bill for it yet.
 * Run it twice and the second run issues nothing — one live bill per child per month, held by a unique index.
 */
export async function runBilling(c: PoolClient, ctx: NurseryCtx, input: { period: string; branch_id?: string | null; child_ids?: string[] | null; send?: boolean }): Promise<{ created: number; skipped: number; total: number; bills: any[] }> {
  if (!/^\d{4}-\d{2}$/.test(input.period)) throw errors.validation('Bad month', 'الشهر مش مظبوط');
  const end = lastDay(input.period);
  const kids = await rows<any>(c, `SELECT k.id, k.name, k.nickname FROM nursery_children k
     WHERE k.tenant_id=$1 AND k.status='enrolled' AND (k.starts_on IS NULL OR k.starts_on <= $2::date) AND ($3::uuid IS NULL OR k.branch_id=$3) AND ($4::uuid[] IS NULL OR k.id = ANY($4::uuid[]))
       AND NOT EXISTS (SELECT 1 FROM nursery_bills b WHERE b.tenant_id=k.tenant_id AND b.child_id=k.id AND b.period=$5 AND b.status<>'void')
     ORDER BY k.created_at, k.id`, [ctx.tenantId, end, input.branch_id ?? null, input.child_ids?.length ? input.child_ids : null, input.period]);
  const issueDay = (() => { const d = `${input.period}-${String(Math.min(28, Math.max(1, ctx.settings.bill_day))).padStart(2, '0')}`; const t = localDay(ctx.timezone); return d > t ? d : t; })();
  const due = addDays(issueDay, ctx.settings.due_days);
  let created = 0, skipped = 0, total = 0; const bills: any[] = [];
  const link = await appLink(c, ctx.tenantId);
  for (const k of kids) {
    const { lines, payer } = await draftLines(c, ctx, k.id, input.period);
    const subtotal = m2(lines.reduce((n, l) => n + l.amount, 0));
    const discount = m2(lines.reduce((n, l) => n + l.discount, 0));
    const sum = m2(subtotal - discount);
    if (!lines.length || sum <= 0) { skipped++; continue; }
    const code = await seqCode(c, ctx.tenantId, 'nursery_bill', 'NB');
    const b = await row<any>(c, `INSERT INTO nursery_bills (tenant_id, code, child_id, payer_customer_id, period, lines, subtotal, discount, total, due_on, issued_by_label)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [ctx.tenantId, code, k.id, payer, input.period, JSON.stringify(lines.map(({ name, kind, amount, discount, fee_id, once, charge_id }) => ({ name, kind, amount, discount, fee_id, once, charge_id }))), subtotal, discount, sum, due, ctx.userLabel]);
    for (const l of lines) {
      if (l.once && l.fee_id) await c.query(`UPDATE nursery_child_fees SET billed_once=true WHERE tenant_id=$1 AND child_id=$2 AND fee_id=$3`, [ctx.tenantId, k.id, l.fee_id]);
      if (l.charge_id) await c.query(`UPDATE nursery_charges SET status='billed', bill_id=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, l.charge_id, b!.id]);
    }
    if (input.send !== false) {
      const n = await tellFamily(c, ctx.tenantId, k.id, { event: 'nursery_bill', payerOnly: true, vars: { child: k.nickname || k.name, period: periodText(input.period), total: sum.toFixed(2), due: whenText(`${due}T12:00:00Z`, ctx.timezone, false), code, link }, dedupe: `nbill:${b!.id}`, docType: 'nursery_bill', docId: b!.id, docCode: code });
      if (n) await c.query(`UPDATE nursery_bills SET sent_at=now() WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, b!.id]);
    }
    created++; total = m2(total + sum); bills.push(b);
  }
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'nursery.billing_run', target: { type: 'period', label: input.period }, after: { created, skipped, total } });
  return { created, skipped, total, bills };
}

/* ------------------------------------------------------------------ paying */

/** Pays all or part of a bill at a till: an invoice for the amount, a payment line on the bill, the bill's status. */
export async function payBill(c: PoolClient, ctx: NurseryCtx, pos: PosCtx, input: { bill_id: string; amount: number; payments: PaymentIn[] }): Promise<{ bill: any; sale: any }> {
  const b = await row<any>(c, `SELECT b.*, k.name AS child FROM nursery_bills b JOIN nursery_children k ON k.id=b.child_id AND k.tenant_id=b.tenant_id WHERE b.tenant_id=$1 AND b.id=$2 FOR UPDATE OF b`, [ctx.tenantId, input.bill_id]);
  if (!b) throw errors.notFound('Bill');
  if (b.status === 'void' || b.status === 'paid') throw errors.state('Nothing to pay', b.status === 'paid' ? 'المطالبة دي مدفوعة بالكامل' : 'المطالبة دي ملغية');
  const left = m2(num(b.total) - num(b.paid));
  const amount = m2(input.amount);
  if (amount <= 0 || amount > left) throw errors.validation('Amount out of range', `المبلغ لازم يكون بين 0 و ${left.toFixed(2)}`);
  if (input.payments.some((p) => p.method === 'credit')) throw errors.validation('A fee cannot be paid on credit', 'المصروفات بتتدفع، مش بتتسجّل آجل — اللي ماتدفعش بيفضل على المطالبة');
  const variantId = await feeVariant(c, ctx.tenantId);
  const till: PosCtx = { ...pos, pos: { ...pos.pos, price_override: true }, can: (p: string) => (p === 'pos.price_override' ? true : pos.can(p)) };
  const sale = await completeSale(c, till, { lines: [{ variant_id: variantId, qty: 1, unit_price: amount, note: `${b.code} — ${b.child} — ${periodText(b.period)}` }], customer_id: b.payer_customer_id, payments: input.payments, note: `مصروفات ${b.child} ${periodText(b.period)} (${b.code})` } as any);
  await c.query(`INSERT INTO nursery_bill_payments (tenant_id, bill_id, amount, sale_id, by_label) VALUES ($1,$2,$3,$4,$5)`, [ctx.tenantId, b.id, amount, sale.id, ctx.userLabel]);
  const paid = m2(num(b.paid) + amount);
  const bill = await row<any>(c, `UPDATE nursery_bills SET paid=$3, status=$4 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, b.id, paid, paid >= num(b.total) ? 'paid' : 'partial']);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'nursery.bill_paid', target: { type: 'nursery_bill', id: b.id, label: b.code }, after: { amount, sale: sale.code, paid, total: num(b.total) } });
  return { bill, sale };
}

/** A bill issued by mistake is voided before anything is paid on it; its one-off fees and charges go back to waiting. */
export async function voidBill(c: PoolClient, ctx: NurseryCtx, id: string, reason: string): Promise<any> {
  const b = await row<any>(c, `SELECT * FROM nursery_bills WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, id]);
  if (!b) throw errors.notFound('Bill');
  if (b.status === 'void') throw errors.state('Already void', 'ملغية بالفعل');
  if (num(b.paid) > 0) throw errors.state('Something was paid on it', 'اتدفع على المطالبة دي — مش هتتلغي؛ رجّع الفاتورة من الكاشير الأول');
  for (const l of b.lines || []) {
    if (l.once && l.fee_id) await c.query(`UPDATE nursery_child_fees SET billed_once=false WHERE tenant_id=$1 AND child_id=$2 AND fee_id=$3`, [ctx.tenantId, b.child_id, l.fee_id]);
  }
  await c.query(`UPDATE nursery_charges SET status='pending', bill_id=NULL WHERE tenant_id=$1 AND bill_id=$2`, [ctx.tenantId, id]);
  const out = await row<any>(c, `UPDATE nursery_bills SET status='void', void_reason=$3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, reason]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'nursery.bill_voided', target: { type: 'nursery_bill', id, label: b.code }, reason });
  return out;
}

export async function addCharge(c: PoolClient, ctx: NurseryCtx, input: { child_id: string; name: string; amount: number; kind?: 'item' | 'other' }): Promise<any> {
  return row(c, `INSERT INTO nursery_charges (tenant_id, child_id, kind, name, amount, day, by_label) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [ctx.tenantId, input.child_id, input.kind || 'other', input.name, m2(input.amount), localDay(ctx.timezone), ctx.userLabel]);
}
export async function waiveCharge(c: PoolClient, ctx: NurseryCtx, id: string): Promise<any> {
  const r = await row<any>(c, `UPDATE nursery_charges SET status='waived' WHERE tenant_id=$1 AND id=$2 AND status='pending' RETURNING *`, [ctx.tenantId, id]);
  if (!r) throw errors.notFound('Charge');
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'nursery.charge_waived', target: { type: 'nursery_child', id: r.child_id }, after: { name: r.name, amount: num(r.amount) } });
  return r;
}

/** The money picture for a month: issued, collected, outstanding, overdue. */
export async function feesSummary(c: PoolClient, ctx: NurseryCtx, period: string): Promise<any> {
  const r = await row<any>(c, `SELECT count(*)::int AS bills, coalesce(sum(total),0) AS issued, coalesce(sum(paid),0) AS collected,
      count(*) FILTER (WHERE status IN ('open','partial') AND due_on < $3::date)::int AS overdue_bills,
      coalesce(sum(total - paid) FILTER (WHERE status IN ('open','partial') AND due_on < $3::date),0) AS overdue
    FROM nursery_bills WHERE tenant_id=$1 AND period=$2 AND status<>'void'`, [ctx.tenantId, period, localDay(ctx.timezone)]);
  const all = await row<any>(c, `SELECT coalesce(sum(total - paid),0) AS outstanding FROM nursery_bills WHERE tenant_id=$1 AND status IN ('open','partial')`, [ctx.tenantId]);
  return { period, bills: r.bills, issued: num(r.issued), collected: num(r.collected), outstanding_month: m2(num(r.issued) - num(r.collected)), overdue_bills: r.overdue_bills, overdue: num(r.overdue), outstanding_all: num(all.outstanding) };
}
