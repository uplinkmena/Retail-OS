import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor, auditIn } from '../../platform/audit';
import { num } from '../inventory/service';
import { nextCounter } from '../catalog/service';
import { serviceVariant } from '../booking/money';
import { completeSale, type PosCtx } from '../pos/sales';

/**
 * The gaming lounge (docs/GAMING.md). Time is charged per stretch at the stretch's rate (single, double, multi), by the
 * minute, rounded up to the lounge's step and never under its minimum; drinks and snacks go on the console's tab at the
 * price they had when ordered; closing makes one invoice.
 */

export type GmCtx = { tenantId: string; actor: Actor; userId: string | null; userLabel: string; timezone: string; settings: any };
export type Mode = 'single' | 'double' | 'multi';
export const MODES: Mode[] = ['single', 'double', 'multi'];
export type GmSettings = { min_minutes: number; round_to: number };
export const gmSettings = (s: any): GmSettings => ({ min_minutes: Math.max(0, Math.min(120, Number(s?.gaming?.min_minutes ?? 15))), round_to: Math.max(1, Math.min(60, Number(s?.gaming?.round_to ?? 5))) });
const r2 = (n: number) => Math.round(n * 100) / 100;

export type Segment = { mode: Mode; rate: number; from: string; to: string | null };
/**
 * What the time comes to now (or at `at`): each stretch's minutes at its own hourly rate. The minutes together are rounded
 * up to the step and lifted to the minimum; the extra minutes are charged at the last stretch's rate.
 */
export function timeCharge(segments: Segment[], set: GmSettings, at = new Date()): { minutes: number; billed: number; amount: number } {
  let raw = 0, amount = 0;
  for (const s of segments) {
    const m = Math.max(0, ((s.to ? Date.parse(s.to) : at.getTime()) - Date.parse(s.from)) / 60000);
    raw += m; amount += (m * s.rate) / 60;
  }
  const minutes = Math.ceil(raw - 1e-9);
  let billed = Math.max(set.min_minutes, Math.ceil(minutes / set.round_to) * set.round_to);
  if (minutes === 0 && segments.length === 0) billed = 0;
  const last = segments[segments.length - 1];
  if (last && billed > raw) amount += ((billed - raw) * last.rate) / 60;
  return { minutes, billed, amount: r2(amount) };
}

const rateOf = (d: any, mode: Mode) => { const r = Number(d.rates?.[mode]); if (!Number.isFinite(r) || r < 0) throw errors.state('No rate', `مفيش سعر ${mode === 'single' ? 'فردي' : mode === 'double' ? 'زوجي' : 'مالتي'} للجهاز ده`); return r; };
export const sessionOut = (s: any, set?: GmSettings) => {
  if (!s) return s;
  const live = s.status === 'running' && set ? timeCharge(s.segments || [], set) : null;
  const itemsAmount = (s.items || []).reduce((a: number, i: any) => a + num(i.amount), 0);
  return { ...s, time_amount: s.time_amount == null ? live?.amount ?? 0 : num(s.time_amount), items_amount: s.items_amount == null ? r2(itemsAmount) : num(s.items_amount),
    total: s.total == null ? r2((live?.amount ?? 0) + itemsAmount) : num(s.total), minutes: s.minutes ?? live?.minutes ?? 0, billed: live?.billed ?? s.minutes };
};

export async function start(c: PoolClient, ctx: GmCtx, b: { device_id: string; mode: Mode; label?: string | null; customer_id?: string | null; fixed_minutes?: number | null }): Promise<any> {
  const d = await row<any>(c, `SELECT * FROM gm_devices WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, b.device_id]);
  if (!d) throw errors.notFound('Console');
  if (d.status !== 'active') throw errors.state('Out of service', `${d.name} مش شغال دلوقتي`);
  if (await row(c, `SELECT 1 FROM gm_sessions WHERE tenant_id=$1 AND device_id=$2 AND status='running'`, [ctx.tenantId, b.device_id])) throw errors.state('Already running', `${d.name} شغال بالفعل`);
  const now = new Date().toISOString();
  const code = `GM-${String(await nextCounter(c, ctx.tenantId, 'gm_session')).padStart(5, '0')}`;
  const seg: Segment[] = [{ mode: b.mode, rate: rateOf(d, b.mode), from: now, to: null }];
  const ends = b.fixed_minutes ? new Date(Date.now() + b.fixed_minutes * 60000).toISOString() : null;
  const s = await row<any>(c, `INSERT INTO gm_sessions (tenant_id, code, device_id, customer_id, label, mode, started_at, ends_at, segments, created_by, by_label) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [ctx.tenantId, code, b.device_id, b.customer_id ?? null, b.label ?? null, b.mode, now, ends, JSON.stringify(seg), ctx.userId, ctx.userLabel]);
  return sessionOut(s, gmSettings(ctx.settings));
}
async function running(c: PoolClient, ctx: GmCtx, id: string): Promise<any> {
  const s = await row<any>(c, `SELECT s.*, d.rates, d.name AS device_name FROM gm_sessions s JOIN gm_devices d ON d.id=s.device_id AND d.tenant_id=s.tenant_id WHERE s.tenant_id=$1 AND s.id=$2 FOR UPDATE OF s`, [ctx.tenantId, id]);
  if (!s) throw errors.notFound('Session');
  if (s.status !== 'running') throw errors.state('Closed', 'الجلسة دي اتقفلت');
  return s;
}
/** Two more joined (or left): the stretch so far is closed at its rate and a new one opens at the new rate. */
export async function switchMode(c: PoolClient, ctx: GmCtx, id: string, mode: Mode): Promise<any> {
  const s = await running(c, ctx, id);
  if (s.mode === mode) return sessionOut(s, gmSettings(ctx.settings));
  const now = new Date().toISOString();
  const segs: Segment[] = (s.segments || []).map((x: Segment) => (x.to ? x : { ...x, to: now }));
  segs.push({ mode, rate: rateOf(s, mode), from: now, to: null });
  const u = await row<any>(c, `UPDATE gm_sessions SET mode=$3, segments=$4 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, mode, JSON.stringify(segs)]);
  return sessionOut(u, gmSettings(ctx.settings));
}
/** A drink or a snack on the tab, at today's price; a negative quantity takes one back. */
export async function addItem(c: PoolClient, ctx: GmCtx, id: string, b: { variant_id: string; qty: number }): Promise<any> {
  const s = await running(c, ctx, id);
  const v = await row<any>(c, `SELECT v.id, v.price, p.name || coalesce(' — ' || nullif(v.name, ''), '') AS name FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id WHERE v.tenant_id=$1 AND v.id=$2 AND p.status='active'`, [ctx.tenantId, b.variant_id]);
  if (!v) throw errors.notFound('Item');
  const items: any[] = s.items || [];
  const had = items.find((i) => i.variant_id === b.variant_id);
  if (had) { had.qty = Math.round((num(had.qty) + b.qty) * 1000) / 1000; had.amount = r2(had.qty * num(had.unit_price)); }
  else if (b.qty > 0) items.push({ variant_id: v.id, name: v.name, qty: b.qty, unit_price: num(v.price), amount: r2(b.qty * num(v.price)), at: new Date().toISOString() });
  const kept = items.filter((i) => num(i.qty) > 0);
  const u = await row<any>(c, `UPDATE gm_sessions SET items=$3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, JSON.stringify(kept)]);
  return sessionOut(u, gmSettings(ctx.settings));
}
/** Closing: the time and the orders in one invoice, paid now; the console is free. */
export async function close(c: PoolClient, ctx: GmCtx, pos: PosCtx, id: string, b: { payments: { method: string; amount?: number | null; reference?: string | null }[]; discount?: number | null }): Promise<any> {
  const s = await running(c, ctx, id);
  const now = new Date();
  const segs: Segment[] = (s.segments || []).map((x: Segment) => (x.to ? x : { ...x, to: now.toISOString() }));
  const tc = timeCharge(segs, gmSettings(ctx.settings), now);
  const lines: any[] = [];
  if (tc.amount > 0) lines.push({ variant_id: await serviceVariant(c, ctx.tenantId, '__gaming_time', 'وقت لعب'), qty: 1, unit_price: tc.amount, note: `${s.device_name} — ${tc.billed} دقيقة` });
  for (const i of s.items || []) lines.push({ variant_id: i.variant_id, qty: num(i.qty), unit_price: num(i.unit_price) });
  // one payment with no amount pays the whole bill as it stands at this moment (the clock keeps running while the cashier types)
  const itemsTotal = (s.items || []).reduce((a: number, i: any) => a + num(i.qty) * num(i.unit_price), 0);
  const payments = b.payments.length === 1 && !(Number(b.payments[0].amount) > 0) ? [{ ...b.payments[0], amount: r2(Math.max(0, tc.amount + itemsTotal - (b.discount || 0))) }] : b.payments;
  let sale: any = null;
  if (lines.length) {
    const till: PosCtx = { ...pos, offers: false, pos: { ...pos.pos, price_override: true }, authorized: { userId: ctx.userId || '', label: ctx.userLabel, actions: new Set(['pos.price_override']) } };
    sale = await completeSale(c, till, { lines, customer_id: s.customer_id, discount_amount: b.discount || null, payments: payments as any, note: `${s.code} — ${s.device_name}${s.label ? ' — ' + s.label : ''}` } as any);
  }
  const itemsAmount = r2((s.items || []).reduce((a: number, i: any) => a + num(i.amount), 0));
  const u = await row<any>(c, `UPDATE gm_sessions SET status='closed', closed_at=$3, segments=$4, minutes=$5, time_amount=$6, items_amount=$7, total=$8, sale_id=$9 WHERE tenant_id=$1 AND id=$2 RETURNING *`,
    [ctx.tenantId, id, now.toISOString(), JSON.stringify(segs), tc.billed, tc.amount, itemsAmount, sale ? num(sale.total) : 0, sale?.id ?? null]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'gaming.closed', target: { type: 'gm_session', id, label: s.code }, after: { minutes: tc.billed, total: sale ? num(sale.total) : 0 } });
  return { session: sessionOut(u), sale: sale ? { id: sale.id, code: sale.code, total: num(sale.total) } : null };
}
export async function cancel(c: PoolClient, ctx: GmCtx, id: string, reason: string): Promise<any> {
  const s = await running(c, ctx, id);
  if ((s.items || []).length) throw errors.state('Has orders', 'الجلسة عليها طلبات، اقفلها بفاتورة');
  const started = Date.parse(s.started_at);
  if (Date.now() - started > 5 * 60000) throw errors.state('Too late to cancel', 'عدّى أكتر من 5 دقايق، اقفلها بفاتورة');
  const u = await row<any>(c, `UPDATE gm_sessions SET status='cancelled', closed_at=now(), cancelled_reason=$3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, reason]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'gaming.cancelled', target: { type: 'gm_session', id, label: s.code }, reason });
  return sessionOut(u);
}
/** The board: every console with its running session (time and tab so far). */
export async function board(c: PoolClient, ctx: GmCtx): Promise<any[]> {
  const set = gmSettings(ctx.settings);
  const ds = await rows<any>(c, `SELECT d.*, (SELECT row_to_json(s) FROM gm_sessions s WHERE s.tenant_id=d.tenant_id AND s.device_id=d.id AND s.status='running' LIMIT 1) AS session
      FROM gm_devices d WHERE d.tenant_id=$1 AND d.status<>'archived' ORDER BY d.sort, d.name`, [ctx.tenantId]);
  return ds.map((d) => ({ ...d, session: d.session ? sessionOut(d.session, set) : null }));
}
