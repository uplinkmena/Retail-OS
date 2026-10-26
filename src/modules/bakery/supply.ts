import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor, auditIn } from '../../platform/audit';
import { num } from '../inventory/service';
import { m2 } from '../pos/service';
import { PosCtx, completeSale, returnSale } from '../pos/sales';

/**
 * Daily supply: the cafés and grocers that take the same bread every morning. Standing quantities per weekday
 * become a delivery sheet each morning; delivered, the sheet is an invoice on the account (its credit limit
 * applies); the next morning's unsold bread comes back as a return against it — onto the account, not the shelf.
 */

export type SupplyCtx = { tenantId: string; actor: Actor; userId: string | null; userLabel: string; timezone: string };
export type Line = { variant_id: string; name: string; qty: number; unit_price: number; amount: number };

/** The weekday of a calendar day, 0 = Sunday — the key the standing quantities are stored under. */
export const dow = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();

/** The price an account pays: its contract price for the item, or the item's price less the account's discount. */
async function priceLines(c: PoolClient, tenantId: string, account: any, wanted: { variant_id: string; qty: number; price?: number | null }[]): Promise<Line[]> {
  if (!wanted.length) return [];
  const vs = await rows<any>(c, `SELECT v.id, v.price, p.name || coalesce(' — ' || nullif(v.name, ''), '') AS name FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
     WHERE v.tenant_id=$1 AND v.id = ANY($2::uuid[])`, [tenantId, wanted.map((w) => w.variant_id)]);
  return wanted.filter((w) => w.qty > 0).map((w) => {
    const v = vs.find((x) => x.id === w.variant_id);
    if (!v) throw errors.notFound('Item');
    const unit = w.price != null ? m2(num(w.price)) : m2(num(v.price) * (1 - num(account.discount_pct) / 100));
    return { variant_id: v.id, name: v.name, qty: w.qty, unit_price: unit, amount: m2(unit * w.qty) };
  });
}

/**
 * The morning's sheets: one per active account that takes anything that weekday. Made once; asking again
 * returns the same sheets (and adds one for an account set up since).
 */
export async function dayRuns(c: PoolClient, ctx: SupplyCtx, day: string, branchId: string | null): Promise<any[]> {
  const accounts = await rows<any>(c, `SELECT a.* FROM supply_accounts a WHERE a.tenant_id=$1 AND a.status='active' AND ($2::uuid IS NULL OR a.branch_id=$2)
      AND NOT EXISTS (SELECT 1 FROM supply_runs r WHERE r.tenant_id=a.tenant_id AND r.account_id=a.id AND r.day=$3::date)`, [ctx.tenantId, branchId, day]);
  const d = String(dow(day));
  for (const a of accounts) {
    const standing = await rows<any>(c, `SELECT variant_id, qty, price FROM supply_lines WHERE tenant_id=$1 AND account_id=$2 ORDER BY sort`, [ctx.tenantId, a.id]);
    const lines = await priceLines(c, ctx.tenantId, a, standing.map((s) => ({ variant_id: s.variant_id, qty: num(s.qty?.[d] || 0), price: s.price })));
    if (!lines.length) continue;
    await c.query(`INSERT INTO supply_runs (tenant_id, account_id, day, lines, total) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (tenant_id, account_id, day) DO NOTHING`,
      [ctx.tenantId, a.id, day, JSON.stringify(lines), m2(lines.reduce((n, l) => n + l.amount, 0))]);
  }
  return rows<any>(c, `SELECT r.*, to_char(r.day, 'YYYY-MM-DD') AS day, a.route, a.sort, a.deliver_at, a.takes_returns, cu.name AS customer, cu.phone, cu.address, cu.balance, cu.credit_limit, s.code AS sale_code
      FROM supply_runs r JOIN supply_accounts a ON a.id=r.account_id AND a.tenant_id=r.tenant_id JOIN customers cu ON cu.id=a.customer_id AND cu.tenant_id=a.tenant_id
      LEFT JOIN sales s ON s.id=r.sale_id AND s.tenant_id=r.tenant_id
     WHERE r.tenant_id=$1 AND r.day=$2::date AND ($3::uuid IS NULL OR a.branch_id=$3) ORDER BY a.route NULLS LAST, a.sort, cu.name`, [ctx.tenantId, day, branchId]);
}

async function lockRun(c: PoolClient, ctx: { tenantId: string }, id: string): Promise<any> {
  const r = await row<any>(c, `SELECT r.*, to_char(r.day, 'YYYY-MM-DD') AS day_text, a.customer_id, a.discount_pct, a.takes_returns FROM supply_runs r JOIN supply_accounts a ON a.id=r.account_id AND a.tenant_id=r.tenant_id
     WHERE r.tenant_id=$1 AND r.id=$2 FOR UPDATE OF r`, [ctx.tenantId, id]);
  if (!r) throw errors.notFound('Delivery');
  return r;
}

/** Today they want more, or less, or something extra — the sheet changes before it goes out. */
export async function editRun(c: PoolClient, ctx: SupplyCtx, id: string, wanted: { variant_id: string; qty: number }[]): Promise<any> {
  const r = await lockRun(c, ctx, id);
  if (r.status !== 'planned') throw errors.state('Already out', 'الكشف ده اتسلّم أو اتلغى');
  const contract = await rows<any>(c, `SELECT variant_id, price FROM supply_lines WHERE tenant_id=$1 AND account_id=$2`, [ctx.tenantId, r.account_id]);
  const lines = await priceLines(c, ctx.tenantId, r, wanted.map((w) => ({ ...w, price: contract.find((x) => x.variant_id === w.variant_id)?.price ?? null })));
  return row(c, `UPDATE supply_runs SET lines=$3, total=$4 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, JSON.stringify(lines), m2(lines.reduce((n, l) => n + l.amount, 0))]);
}

/** Delivered: one invoice on the account at the agreed prices — stock leaves, the balance grows. */
export async function deliverRun(c: PoolClient, ctx: SupplyCtx, pos: PosCtx, id: string): Promise<any> {
  const r = await lockRun(c, ctx, id);
  if (r.status !== 'planned') throw errors.state('Already out', 'الكشف ده اتسلّم أو اتلغى');
  const lines: Line[] = r.lines || [];
  if (!lines.length) throw errors.validation('Nothing on it', 'الكشف فاضي');
  const total = m2(lines.reduce((n, l) => n + l.amount, 0));
  const till: PosCtx = { ...pos, offers: false, pos: { ...pos.pos, price_override: true }, can: (p: string) => (p === 'pos.price_override' ? true : pos.can(p)) } as any;
  const sale = await completeSale(c, till, { lines: lines.map((l) => ({ variant_id: l.variant_id, qty: l.qty, unit_price: l.unit_price })), customer_id: r.customer_id,
    payments: [{ method: 'credit', amount: total }], note: `توريد ${r.day_text}` } as any);
  // the till prices again (tax, rounding): the account carries what the invoice says
  const out = await row<any>(c, `UPDATE supply_runs SET status='delivered', sale_id=$3, total=$4, delivered_at=now(), delivered_by=$5 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, sale.id, num(sale.total), ctx.userLabel]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'supply.delivered', target: { type: 'supply_run', id, label: `${r.day_text}` }, after: { sale: sale.code, total: num(sale.total) } });
  return { run: out, sale };
}

export async function skipRun(c: PoolClient, ctx: SupplyCtx, id: string, reason: string): Promise<any> {
  const r = await lockRun(c, ctx, id);
  if (r.status !== 'planned') throw errors.state('Already out', 'الكشف ده اتسلّم أو اتلغى');
  const out = await row(c, `UPDATE supply_runs SET status='skipped', skip_reason=$3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, reason]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'supply.skipped', target: { type: 'supply_run', id, label: r.day_text }, reason });
  return out;
}

/**
 * What came back unsold: a return against that morning's invoice, onto the account (never cash), and not back
 * on the shelf — yesterday's bread is waste. Once per sheet, never more than was delivered.
 */
export async function takeReturns(c: PoolClient, ctx: SupplyCtx, pos: PosCtx, id: string, back: { variant_id: string; qty: number }[]): Promise<any> {
  const r = await lockRun(c, ctx, id);
  if (r.status !== 'delivered' || !r.sale_id) throw errors.state('Not delivered', 'الكشف ده لسه ماتسلّمش');
  if (!r.takes_returns) throw errors.state('No returns on this account', 'الحساب ده مابيرجّعش');
  if (r.return_sale_id) throw errors.state('Already taken', 'المرتجع اتسجل قبل كده');
  const saleLines = await rows<any>(c, `SELECT id, variant_id, qty FROM sale_lines WHERE tenant_id=$1 AND sale_id=$2`, [ctx.tenantId, r.sale_id]);
  const lines: { line_id: string; qty: number; restock: boolean }[] = [];
  for (const b of back.filter((x) => x.qty > 0)) {
    const l = saleLines.find((x) => x.variant_id === b.variant_id);
    if (!l) throw errors.validation('Not on that delivery', 'الصنف ده ماكانش في التوريد');
    if (b.qty > num(l.qty) + 0.0001) throw errors.validation('More than was delivered', `اتسلّم ${num(l.qty)} بس`);
    lines.push({ line_id: l.id, qty: b.qty, restock: false });
  }
  if (!lines.length) throw errors.validation('Nothing came back', 'مفيش مرتجع');
  const preview = await row<any>(c, `SELECT coalesce(sum(round(round(l.total / nullif(l.qty, 0), 2) * x.qty, 2)), 0) AS amount FROM sale_lines l
      JOIN jsonb_to_recordset($3::jsonb) AS x(line_id uuid, qty numeric) ON x.line_id=l.id WHERE l.tenant_id=$1 AND l.sale_id=$2`, [ctx.tenantId, r.sale_id, JSON.stringify(lines)]);
  const ret = await returnSale(c, pos, { original_sale_id: r.sale_id, lines, refunds: [{ method: 'credit', amount: m2(num(preview!.amount)) }], reason: `مرتجع توريد ${r.day_text}` });
  const names = new Map((r.lines || []).map((l: Line) => [l.variant_id, l]));
  const returned = back.filter((x) => x.qty > 0).map((x) => { const l: any = names.get(x.variant_id); return { variant_id: x.variant_id, name: l?.name ?? '', qty: x.qty, unit_price: l?.unit_price ?? 0, amount: m2((l?.unit_price ?? 0) * x.qty) }; });
  const out = await row<any>(c, `UPDATE supply_runs SET returned=$3, returned_total=$4, return_sale_id=$5 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, JSON.stringify(returned), num(ret.total), ret.id]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'supply.returned', target: { type: 'supply_run', id, label: r.day_text }, after: { amount: num(ret.total) } });
  return { run: out, sale: ret };
}

/** An account's month: what went, what came back, and where the balance stands. */
export async function statement(c: PoolClient, tenantId: string, accountId: string, month: string): Promise<any> {
  const a = await row<any>(c, `SELECT a.*, cu.name AS customer, cu.phone, cu.balance, cu.credit_limit FROM supply_accounts a JOIN customers cu ON cu.id=a.customer_id AND cu.tenant_id=a.tenant_id WHERE a.tenant_id=$1 AND a.id=$2`, [tenantId, accountId]);
  if (!a) throw errors.notFound('Account');
  const runs = await rows<any>(c, `SELECT id, to_char(day, 'YYYY-MM-DD') AS day, status, total, returned_total, skip_reason FROM supply_runs WHERE tenant_id=$1 AND account_id=$2 AND to_char(day, 'YYYY-MM')=$3 ORDER BY day`, [tenantId, accountId, month]);
  const paid = await row<any>(c, `SELECT coalesce(sum(-amount), 0) AS paid FROM customer_ledger WHERE tenant_id=$1 AND customer_id=$2 AND kind='payment' AND to_char(at, 'YYYY-MM')=$3`, [tenantId, a.customer_id, month]);
  const delivered = runs.filter((r) => r.status === 'delivered');
  return {
    account: { ...a, balance: num(a.balance), credit_limit: num(a.credit_limit), discount_pct: num(a.discount_pct) },
    runs: runs.map((r) => ({ ...r, total: num(r.total), returned_total: num(r.returned_total) })),
    totals: { delivered: m2(delivered.reduce((n, r) => n + num(r.total), 0)), returned: m2(delivered.reduce((n, r) => n + num(r.returned_total), 0)), days: delivered.length, paid: num(paid?.paid) },
  };
}
