import { PoolClient } from 'pg';
import { rows } from '../../platform/db';
import * as an from '../intel/analytics';

/**
 * What the assistant is allowed to look at. Every tool is a read, every tool is one of the functions the
 * analytics screen already calls, and every tool takes the caller's own permissions — so the assistant
 * can never tell somebody a number their own screen would have hidden. Cost and margin enter a result
 * only when the person may see cost; there is no tool that writes, and no tool that reaches a customer's
 * phone, a password, a key or a ledger the person cannot open.
 */

export type ToolCtx = { tenantId: string; timezone: string; withCost: boolean; can: (perm: string) => boolean };

const dateStr = (d: Date, tz: string) => d.toLocaleDateString('en-CA', { timeZone: tz });
function span(ctx: ToolCtx, a: any): an.Span {
  const to = a?.to || dateStr(new Date(), ctx.timezone);
  const from = a?.from || dateStr(new Date(Date.now() - 29 * 86400000), ctx.timezone);
  return { from, to, branchId: a?.branch_id || null, timezone: ctx.timezone };
}

export type ToolDef = { name: string; description: string; parameters: any; perm: string; run: (c: PoolClient, ctx: ToolCtx, args: any) => Promise<any> };

const SPAN_PARAMS = {
  type: 'object',
  properties: {
    from: { type: 'string', description: 'YYYY-MM-DD in the store timezone; default 29 days ago' },
    to: { type: 'string', description: 'YYYY-MM-DD; default today' },
    branch_id: { type: 'string', description: 'limit to one branch (uuid) — omit for the whole store' },
  },
};

export const TOOLS: ToolDef[] = [
  { name: 'sales_totals', description: 'Revenue, invoice count, average invoice and (if allowed) profit for a date range, compared with the period before it.', parameters: SPAN_PARAMS, perm: 'report.view',
    run: (c, ctx, a) => an.totals(c, ctx.tenantId, span(ctx, a), ctx.withCost) },
  { name: 'sales_by_day', description: 'Revenue per day across a date range.', parameters: SPAN_PARAMS, perm: 'report.view',
    run: (c, ctx, a) => an.series(c, ctx.tenantId, span(ctx, a), ctx.withCost) },
  { name: 'busy_hours', description: 'Invoices per hour of day across a date range — when the shop is busiest.', parameters: SPAN_PARAMS, perm: 'report.view',
    run: (c, ctx, a) => an.byHour(c, ctx.tenantId, span(ctx, a)) },
  { name: 'top_items', description: 'Best-selling items by revenue and quantity in a date range.', parameters: { ...SPAN_PARAMS, properties: { ...SPAN_PARAMS.properties, limit: { type: 'integer', description: 'how many, max 50' } } }, perm: 'report.view',
    run: (c, ctx, a) => an.topItems(c, ctx.tenantId, span(ctx, a), ctx.withCost, Math.min(Number(a?.limit) || 20, 50)) },
  { name: 'sales_by_branch', description: 'Revenue and invoices per branch in a date range.', parameters: SPAN_PARAMS, perm: 'report.view',
    run: (c, ctx, a) => an.byBranch(c, ctx.tenantId, span(ctx, a), ctx.withCost) },
  { name: 'sales_by_staff', description: 'Revenue and invoices per cashier in a date range.', parameters: SPAN_PARAMS, perm: 'report.view',
    run: (c, ctx, a) => an.byStaff(c, ctx.tenantId, span(ctx, a)) },
  { name: 'sales_by_payment', description: 'Takings split by payment method (cash, card, wallet, transfer, credit) in a date range.', parameters: SPAN_PARAMS, perm: 'report.view',
    run: (c, ctx, a) => an.byPayment(c, ctx.tenantId, span(ctx, a)) },
  { name: 'running_out', description: 'Items about to run out: days of stock left based on the real selling rate.', parameters: { type: 'object', properties: { within_days: { type: 'integer', description: 'flag items that run out within this many days (default 7, max 90)' }, limit: { type: 'integer' } } }, perm: 'inventory.view',
    run: (c, ctx, a) => an.cover(c, ctx.tenantId, { days: 30, within: Math.min(Math.max(Number(a?.within_days) || 7, 1), 90), limit: Math.min(Number(a?.limit) || 20, 50) }) },
  { name: 'dead_stock', description: 'Stock that has not sold for a while, and the money sitting in it.', parameters: { type: 'object', properties: { days: { type: 'integer', description: 'unsold for at least this many days (default 90, min 7)' }, limit: { type: 'integer' } } }, perm: 'inventory.view',
    run: (c, ctx, a) => an.deadStock(c, ctx.tenantId, { days: Math.max(Number(a?.days) || 90, 7), limit: Math.min(Number(a?.limit) || 20, 50) }) },
  { name: 'branches', description: 'The store’s branches with their ids, for use in branch_id filters.', parameters: { type: 'object', properties: {} }, perm: 'report.view',
    run: (c, ctx) => rows<any>(c, `SELECT id, name, city FROM branches WHERE tenant_id=$1 ORDER BY name`, [ctx.tenantId]) },
];

/** The tools this person may use, in the wire shape an OpenAI-compatible model expects. */
export const toolsFor = (ctx: ToolCtx) => TOOLS.filter((t) => ctx.can(t.perm)).map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
export const toolByName = (name: string) => TOOLS.find((t) => t.name === name);
