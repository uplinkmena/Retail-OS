import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor, auditIn } from '../../platform/audit';
import { num } from '../inventory/service';
import { m2 } from '../pos/service';
import { PosCtx, type PaymentIn } from '../pos/sales';
import { nextCounter } from '../catalog/service';
import { queueMessage, storeInfo, whenText, money } from '../messaging/service';
import { holdIn, payOut, serviceVariant, settle, type Method } from '../booking/money';

/**
 * The laundry. A ticket holds pieces; every piece has its own tag, service, colour and the defects seen at the
 * counter. Pieces move through the work on their own; the ticket is ready when all of them are. Money taken at
 * the counter is held, and one invoice settles the ticket when it is collected. A subscription covers pieces.
 */

export type LaundryCtx = { tenantId: string; actor: Actor; userId: string | null; userLabel: string; timezone: string; settings: LaundrySettings };
export type LaundrySettings = { normal_hours: number; express_hours: number; express_pct: number; remind_days: number; home_pickup: boolean; default_service: Service; defects: string[]; colors: string[] };
export type Service = 'wash_iron' | 'iron' | 'dry' | 'wash';
export const SERVICES: Service[] = ['wash_iron', 'iron', 'dry', 'wash'];
export const SERVICE_AR: Record<Service, string> = { wash_iron: 'غسيل ومكوى', iron: 'مكوى بس', dry: 'دراي كلين', wash: 'غسيل بس' };
export const STAGES = ['received', 'washing', 'ironing', 'ready'] as const;
export const LAUNDRY_DEFAULTS: LaundrySettings = {
  normal_hours: 48, express_hours: 24, express_pct: 50, remind_days: 3, home_pickup: true, default_service: 'wash_iron',
  defects: ['بقعة', 'زرار ناقص', 'قطع', 'لونه باهت', 'سوستة بايظة', 'ريحة'],
  colors: ['أبيض', 'أسود', 'كحلي', 'رمادي', 'بيج', 'بني', 'أزرق', 'أحمر', 'أخضر', 'ملوّن'],
};
export function laundrySettings(settings: any): LaundrySettings {
  const e = settings?.laundry || {};
  const out: any = { ...LAUNDRY_DEFAULTS };
  for (const k of Object.keys(LAUNDRY_DEFAULTS) as (keyof LaundrySettings)[]) if (e[k] !== undefined && e[k] !== null) out[k] = e[k];
  return out;
}

/** A laundry opens with a real price list (Egyptian prices, editable) instead of an empty screen. */
const STARTER: [string, string, string, Partial<Record<Service, number>>][] = [
  ['قميص', 'ملابس', 'piece', { wash_iron: 35, iron: 15, dry: 60, wash: 25 }],
  ['بنطلون', 'ملابس', 'piece', { wash_iron: 35, iron: 15, dry: 60, wash: 25 }],
  ['تيشيرت', 'ملابس', 'piece', { wash_iron: 30, iron: 12, wash: 20 }],
  ['جاكيت', 'ملابس', 'piece', { wash_iron: 70, iron: 30, dry: 120 }],
  ['بدلة', 'ملابس', 'piece', { iron: 60, dry: 180 }],
  ['فستان', 'ملابس', 'piece', { wash_iron: 60, iron: 30, dry: 150 }],
  ['فستان سواريه', 'ملابس', 'piece', { dry: 300 }],
  ['عباية', 'ملابس', 'piece', { wash_iron: 50, iron: 25, dry: 100 }],
  ['جلابية', 'ملابس', 'piece', { wash_iron: 45, iron: 20, dry: 90 }],
  ['بلوفر', 'ملابس', 'piece', { wash_iron: 45, iron: 20, dry: 90 }],
  ['بالطو', 'ملابس', 'piece', { iron: 50, dry: 200 }],
  ['كرافتة', 'ملابس', 'piece', { iron: 10, dry: 40 }],
  ['ملاية سرير', 'مفروشات', 'piece', { wash_iron: 40, iron: 20, wash: 30 }],
  ['لحاف / كوفرتة', 'مفروشات', 'piece', { wash: 150, dry: 250 }],
  ['بطانية', 'مفروشات', 'piece', { wash: 120, dry: 200 }],
  ['ستارة', 'مفروشات', 'piece', { wash_iron: 80, iron: 40, dry: 150 }],
  ['فوطة', 'مفروشات', 'piece', { wash: 20 }],
  ['سجادة', 'سجاد', 'sqm', { wash: 60 }],
  ['جزمة رياضي', 'أحذية وشنط', 'piece', { wash: 80 }],
  ['شنطة', 'أحذية وشنط', 'piece', { wash: 100 }],
];
export async function seedPrices(c: PoolClient, tenantId: string): Promise<void> {
  const has = await row<any>(c, `SELECT 1 FROM laundry_items WHERE tenant_id=$1 LIMIT 1`, [tenantId]);
  if (has) return;
  for (const [i, [name, category, unit, prices]] of STARTER.entries())
    await c.query(`INSERT INTO laundry_items (tenant_id, name, category, unit, prices, sort) VALUES ($1,$2,$3,$4,$5,$6)`, [tenantId, name, category, unit, JSON.stringify(prices), i]);
}

/* ------------------------------------------------------------------ the price */

export type PieceIn = { item_id: string; service: Service; qty?: number; color?: string | null; brand?: string | null; defects?: string[]; note?: string | null };
export type TicketIn = {
  customer_id?: string | null; customer_label: string; phone?: string | null; pieces: PieceIn[]; express?: boolean; due_at?: string | null; discount?: number;
  use_sub?: boolean; delivery?: 'counter' | 'home'; address?: string | null; rack?: string | null; notes?: string | null;
};

/** The ticket's money, line by line — what the counter shows and what is written down. */
export async function quote(c: PoolClient, ctx: LaundryCtx, b: { pieces: PieceIn[]; express?: boolean; discount?: number; customer_id?: string | null; use_sub?: boolean }): Promise<any> {
  if (!b.pieces.length) throw errors.validation('Add a piece', 'ضيف قطعة واحدة على الأقل');
  const ids = [...new Set(b.pieces.map((p) => p.item_id))];
  const items = await rows<any>(c, `SELECT id, name, unit, prices FROM laundry_items WHERE tenant_id=$1 AND id = ANY($2::uuid[])`, [ctx.tenantId, ids]);
  const lines = b.pieces.map((p, i) => {
    const it = items.find((x) => x.id === p.item_id);
    if (!it) throw errors.notFound('Item');
    const unitPrice = it.prices?.[p.service];
    if (unitPrice === undefined || unitPrice === null) throw errors.validation('Service not offered', `«${SERVICE_AR[p.service]}» مش متاحة لـ ${it.name}`);
    const qty = it.unit === 'piece' ? 1 : Math.max(0.1, Math.round((p.qty || 1) * 100) / 100);
    return { i, item_id: it.id, item_name: it.name, unit: it.unit, service: p.service, qty, unit_price: num(unitPrice), amount: m2(num(unitPrice) * qty) };
  });
  const subtotal = m2(lines.reduce((n, l) => n + l.amount, 0));
  // a subscription pays for whole pieces, the dearest first — the customer's best use of it
  let sub: any = null; let covered = 0; let coveredPieces = 0;
  if (b.use_sub && b.customer_id) {
    sub = await activeSub(c, ctx, b.customer_id);
    if (sub && sub.pieces_left > 0) {
      const whole = lines.filter((l) => l.unit === 'piece').sort((x, y) => y.amount - x.amount).slice(0, sub.pieces_left);
      coveredPieces = whole.length; covered = m2(whole.reduce((n, l) => n + l.amount, 0));
    }
  }
  // express is charged on what the customer pays, not on pieces the subscription already covers
  const expressFee = b.express ? m2(Math.ceil(((subtotal - covered) * ctx.settings.express_pct) / 100)) : 0;
  const before = m2(subtotal - covered + expressFee);
  const discount = m2(Math.min(Math.max(0, before), Math.max(0, b.discount || 0)));
  const total = m2(Math.max(0, before - discount));
  return { lines, pieces: lines.length, subtotal, express_fee: expressFee, covered, covered_pieces: coveredPieces, sub: sub ? { id: sub.id, name: sub.name, pieces_left: sub.pieces_left, ends_on: sub.ends_on } : null, discount, total };
}

export async function activeSub(c: PoolClient, ctx: { tenantId: string; timezone: string }, customerId: string): Promise<any> {
  return row<any>(c, `SELECT id, name, pieces_left, pieces_total, to_char(ends_on, 'YYYY-MM-DD') AS ends_on FROM laundry_subs
     WHERE tenant_id=$1 AND customer_id=$2 AND pieces_left > 0 AND ends_on >= (now() AT TIME ZONE $3)::date ORDER BY ends_on LIMIT 1`, [ctx.tenantId, customerId, ctx.timezone]);
}

export function dueAt(ctx: LaundryCtx, express: boolean, from = new Date()): Date {
  return new Date(from.getTime() + (express ? ctx.settings.express_hours : ctx.settings.normal_hours) * 3600000);
}

/* ------------------------------------------------------------------ the ticket */

async function lock(c: PoolClient, ctx: { tenantId: string }, id: string): Promise<any> {
  const o = await row<any>(c, `SELECT * FROM laundry_orders WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, id]);
  if (!o) throw errors.notFound('Ticket');
  return o;
}

async function writePieces(c: PoolClient, ctx: LaundryCtx, order: any, b: TicketIn, q: any): Promise<void> {
  const num5 = order.code.replace(/\D/g, '');
  for (const l of q.lines) {
    const p = b.pieces[l.i];
    await c.query(`INSERT INTO laundry_pieces (tenant_id, order_id, tag, item_id, item_name, service, qty, unit, unit_price, amount, color, brand, defects, note, sort, stage_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
      [ctx.tenantId, order.id, `L${num5}-${l.i + 1}`, l.item_id, l.item_name, l.service, l.qty, l.unit, l.unit_price, l.amount, p.color ?? null, p.brand ?? null,
       (p.defects || []).slice(0, 10), p.note ?? null, l.i, ctx.userLabel]);
  }
}

/** A ticket written at the counter: pieces tagged, the promise made, the subscription used, money held. */
export async function createTicket(c: PoolClient, ctx: LaundryCtx, branchId: string, b: TicketIn, pay?: { amount: number; method: Method; reference?: string | null } | null): Promise<any> {
  const q = await quote(c, ctx, b);
  const code = `L-${String(await nextCounter(c, ctx.tenantId, 'laundry_order')).padStart(5, '0')}`;
  const due = b.due_at ? new Date(b.due_at) : dueAt(ctx, !!b.express);
  const o = await row<any>(c, `INSERT INTO laundry_orders (tenant_id, code, branch_id, customer_id, customer_label, phone, status, express, due_at, pieces, subtotal, express_fee, covered, covered_pieces, sub_id,
      discount, total, delivery, address, rack, notes, created_by) VALUES ($1,$2,$3,$4,$5,$6,'received',$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING *`,
    [ctx.tenantId, code, branchId, b.customer_id ?? null, b.customer_label, b.phone ?? null, !!b.express, due, q.pieces, q.subtotal, q.express_fee, q.covered, q.covered_pieces, q.covered_pieces ? q.sub.id : null,
     q.discount, q.total, b.delivery || 'counter', b.address ?? null, b.rack ?? null, b.notes ?? null, ctx.userId]);
  await writePieces(c, ctx, o, b, q);
  if (q.covered_pieces) await useSub(c, ctx, q.sub.id, q.covered_pieces);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'laundry.received', target: { type: 'laundry_order', id: o!.id, label: code }, after: { pieces: q.pieces, total: q.total, express: !!b.express } });
  let out = o;
  if (pay && pay.amount > 0) out = await takePayment(c, ctx, o!.id, pay, true);
  await tell(c, ctx, out, 'laundry_received');
  return out;
}

async function useSub(c: PoolClient, ctx: { tenantId: string }, subId: string, pieces: number) {
  const r = await row(c, `UPDATE laundry_subs SET pieces_left = pieces_left - $3 WHERE tenant_id=$1 AND id=$2 AND pieces_left >= $3 RETURNING id`, [ctx.tenantId, subId, pieces]);
  if (!r) throw errors.state('The subscription has fewer pieces now', 'الاشتراك ماعادش فيه قطع كفاية');
}

/** A home-pickup request becomes a ticket when the pieces are counted at the shop. */
export async function receiveRequest(c: PoolClient, ctx: LaundryCtx, id: string, b: TicketIn): Promise<any> {
  const o = await lock(c, ctx, id);
  if (o.status !== 'request') throw errors.state('Not a request', 'الطلب ده مش مستني استلام');
  const q = await quote(c, ctx, { ...b, customer_id: o.customer_id });
  const due = b.due_at ? new Date(b.due_at) : dueAt(ctx, !!b.express);
  const out = await row<any>(c, `UPDATE laundry_orders SET status='received', express=$3, due_at=$4, pieces=$5, subtotal=$6, express_fee=$7, covered=$8, covered_pieces=$9, sub_id=$10, discount=$11, total=$12,
      rack=$13, notes=coalesce($14, notes), delivery=$15 WHERE tenant_id=$1 AND id=$2 RETURNING *`,
    [ctx.tenantId, id, !!b.express, due, q.pieces, q.subtotal, q.express_fee, q.covered, q.covered_pieces, q.covered_pieces ? q.sub.id : null, q.discount, q.total, b.rack ?? null, b.notes ?? null, b.delivery || o.delivery]);
  await writePieces(c, ctx, out, { ...b, customer_id: o.customer_id }, q);
  if (q.covered_pieces) await useSub(c, ctx, q.sub.id, q.covered_pieces);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'laundry.received', target: { type: 'laundry_order', id, label: o.code }, after: { pieces: q.pieces, total: q.total, from_request: true } });
  await tell(c, ctx, out, 'laundry_received');
  return out;
}

/* ------------------------------------------------------------------ the work */

const NEXT: Record<string, string> = { received: 'washing', washing: 'ironing', ironing: 'ready' };
/** Iron-only pieces skip the wash; wash-only and dry-clean skip the iron. */
export function nextStage(stage: string, service: Service): string | null {
  let n = NEXT[stage] ?? null;
  if (n === 'washing' && service === 'iron') n = 'ironing';
  if (n === 'ironing' && (service === 'wash' || service === 'dry')) n = 'ready';
  return n;
}

/**
 * Move pieces: to a named stage, or (with none named) each one step on. When the last piece of a ticket is
 * ready, the ticket is ready and the customer is told — once.
 */
export async function movePieces(c: PoolClient, ctx: LaundryCtx, input: { tags?: string[]; ids?: string[]; stage?: string | null }): Promise<{ moved: any[]; ready: any[] }> {
  const tags = (input.tags || []).map((t) => t.trim().toUpperCase()).filter(Boolean);
  const pieces = await rows<any>(c, `SELECT p.*, o.status AS order_status, o.code FROM laundry_pieces p JOIN laundry_orders o ON o.id=p.order_id AND o.tenant_id=p.tenant_id
     WHERE p.tenant_id=$1 AND (p.tag = ANY($2::text[]) OR p.id = ANY($3::uuid[])) FOR UPDATE OF p`, [ctx.tenantId, tags, input.ids || []]);
  if (!pieces.length) throw errors.notFound('Piece');
  const moved: any[] = [];
  for (const p of pieces) {
    if (p.order_status !== 'received' && p.order_status !== 'ready') continue;
    const to = input.stage ?? nextStage(p.stage, p.service);
    if (!to || to === p.stage || !(STAGES as readonly string[]).includes(to)) continue;
    await c.query(`UPDATE laundry_pieces SET stage=$3, stage_at=now(), stage_by=$4 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, p.id, to, ctx.userLabel]);
    moved.push({ id: p.id, tag: p.tag, item: p.item_name, from: p.stage, to, code: p.code });
  }
  const orders = [...new Set(pieces.map((p) => p.order_id))];
  const ready: any[] = [];
  for (const id of orders) {
    const o = await refreshStatus(c, ctx, id);
    if (o && o.status === 'ready' && !o.told_ready_at) {
      await c.query(`UPDATE laundry_orders SET told_ready_at=now() WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id]);
      await tell(c, ctx, o, 'laundry_ready');
      ready.push({ id: o.id, code: o.code, customer: o.customer_label, rack: o.rack });
    }
  }
  return { moved, ready };
}

/** The ticket follows its pieces: ready when every one is ready, back to work if one goes back. */
async function refreshStatus(c: PoolClient, ctx: { tenantId: string }, id: string): Promise<any> {
  const s = await row<any>(c, `SELECT count(*)::int AS n, count(*) FILTER (WHERE stage='ready')::int AS ready FROM laundry_pieces WHERE tenant_id=$1 AND order_id=$2 AND stage <> 'cancelled'`, [ctx.tenantId, id]);
  const o = await row<any>(c, `SELECT * FROM laundry_orders WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id]);
  if (!o || (o.status !== 'received' && o.status !== 'ready')) return o;
  const want = s!.n > 0 && s!.ready === s!.n ? 'ready' : 'received';
  if (want === o.status) return o;
  return row<any>(c, `UPDATE laundry_orders SET status=$3, ready_at=CASE WHEN $3='ready' THEN now() ELSE NULL END WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, want]);
}

/* ------------------------------------------------------------------ the money */

export async function takePayment(c: PoolClient, ctx: LaundryCtx, id: string, input: { amount: number; method: Method; reference?: string | null }, quiet = false): Promise<any> {
  const o = await lock(c, ctx, id);
  if (o.status === 'delivered' || o.status === 'cancelled') throw errors.state('Closed', 'التذكرة مقفولة');
  const amount = m2(input.amount); const left = m2(num(o.total) - num(o.paid) + num(o.refunded));
  if (amount <= 0 || amount > left + 0.004) throw errors.validation('Out of range', `الباقي ${left}`);
  const shift = await holdIn(c, ctx, { amount, method: input.method, reason: `دفعة مغسلة ${o.code} — ${o.customer_label}` });
  await c.query(`INSERT INTO laundry_payments (tenant_id, order_id, kind, amount, method, reference, shift_id, by_label) VALUES ($1,$2,'in',$3,$4,$5,$6,$7)`, [ctx.tenantId, id, amount, input.method, input.reference ?? null, shift, ctx.userLabel]);
  const out = await row<any>(c, `UPDATE laundry_orders SET paid = paid + $3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, amount]);
  if (!quiet) await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'laundry.payment', target: { type: 'laundry_order', id, label: o.code }, after: { amount, method: input.method } });
  return out;
}

/** The customer collects: one invoice for the ticket, paid from what was held and the rest now. */
export async function deliver(c: PoolClient, ctx: LaundryCtx, pos: PosCtx | null, id: string, rest: PaymentIn[], force = false): Promise<any> {
  const o = await lock(c, ctx, id);
  if (o.status !== 'ready' && !(o.status === 'received' && force)) throw errors.state('Not ready', 'التذكرة لسه مش جاهزة');
  let sale: any = null;
  if (num(o.total) > 0) {
    if (!pos) throw errors.validation('Pick a till', 'اختار الخزنة');
    const variant = await serviceVariant(c, ctx.tenantId, '__laundry', 'غسيل ومكوى');
    sale = await settle(c, pos, { variantId: variant, amount: num(o.total), note: `${o.code} — ${o.pieces} قطعة — ${o.customer_label}`, customerId: o.customer_id, held: m2(num(o.paid) - num(o.refunded)), doc: { kind: 'laundry', id }, rest });
  }
  await c.query(`UPDATE laundry_pieces SET stage='delivered', stage_at=now(), stage_by=$3 WHERE tenant_id=$1 AND order_id=$2 AND stage <> 'cancelled'`, [ctx.tenantId, id, ctx.userLabel]);
  const out = await row<any>(c, `UPDATE laundry_orders SET status='delivered', sale_id=$3, delivered_at=now(), delivered_by=$4 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, sale?.id ?? null, ctx.userLabel]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'laundry.delivered', target: { type: 'laundry_order', id, label: o.code }, after: { sale: sale?.code ?? null, total: num(o.total), early: o.status !== 'ready' } });
  return { order: out, sale };
}

/** Cancelling before collection: money back from the drawer, subscription pieces back to the subscription. */
export async function cancelTicket(c: PoolClient, ctx: LaundryCtx, id: string, input: { reason: string; method: Method }): Promise<any> {
  const o = await lock(c, ctx, id);
  if (o.status === 'delivered' || o.status === 'cancelled') throw errors.state('Closed', 'التذكرة مقفولة');
  const heldNow = m2(num(o.paid) - num(o.refunded));
  if (heldNow > 0) {
    const shift = await payOut(c, ctx, { amount: heldNow, method: input.method, reason: `رد فلوس مغسلة ${o.code} — ${o.customer_label}` });
    await c.query(`INSERT INTO laundry_payments (tenant_id, order_id, kind, amount, method, shift_id, by_label) VALUES ($1,$2,'refund',$3,$4,$5,$6)`, [ctx.tenantId, id, heldNow, input.method, shift, ctx.userLabel]);
  }
  if (o.sub_id && o.covered_pieces > 0) await c.query(`UPDATE laundry_subs SET pieces_left = pieces_left + $3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, o.sub_id, o.covered_pieces]);
  await c.query(`UPDATE laundry_pieces SET stage='cancelled', stage_at=now(), stage_by=$3 WHERE tenant_id=$1 AND order_id=$2`, [ctx.tenantId, id, ctx.userLabel]);
  const out = await row<any>(c, `UPDATE laundry_orders SET status='cancelled', refunded = refunded + $3, cancelled_reason=$4 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, heldNow, input.reason]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'laundry.cancelled', target: { type: 'laundry_order', id, label: o.code }, reason: input.reason, after: { refund: heldNow } });
  return { order: out, refund: heldNow };
}

/** A subscription sold at the counter: an invoice now, pieces to use until it ends. */
export async function sellSub(c: PoolClient, ctx: LaundryCtx, pos: PosCtx, input: { customer_id: string; plan_id: string; payments: PaymentIn[] }): Promise<any> {
  const p = await row<any>(c, `SELECT * FROM laundry_plans WHERE tenant_id=$1 AND id=$2 AND status='active'`, [ctx.tenantId, input.plan_id]);
  if (!p) throw errors.notFound('Plan');
  const cu = await row<any>(c, `SELECT id, name FROM customers WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, input.customer_id]);
  if (!cu) throw errors.notFound('Customer');
  const variant = await serviceVariant(c, ctx.tenantId, '__laundry_plan', 'اشتراك مغسلة');
  const sale = num(p.price) > 0 ? await settle(c, pos, { variantId: variant, amount: num(p.price), note: `${p.name} — ${cu.name}`, customerId: cu.id, held: 0, doc: null, rest: input.payments }) : null;
  const today = new Date().toLocaleDateString('en-CA', { timeZone: ctx.timezone });
  const sub = await row<any>(c, `INSERT INTO laundry_subs (tenant_id, customer_id, plan_id, name, pieces_total, pieces_left, starts_on, ends_on, price, sale_id)
      VALUES ($1,$2,$3,$4,$5,$5,$6::date,$6::date + $7::int,$8,$9) RETURNING *`, [ctx.tenantId, cu.id, p.id, p.name, p.pieces, today, p.days, num(p.price), sale?.id ?? null]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'laundry.sub_sold', target: { type: 'laundry_sub', id: sub!.id, label: p.name }, after: { customer: cu.name, price: num(p.price) } });
  return { sub, sale };
}

/* ------------------------------------------------------------------ telling the customer */

export async function tell(c: PoolClient, ctx: { tenantId: string; timezone: string }, o: any, event: string, extra: Record<string, string> = {}): Promise<boolean> {
  if (!o.customer_id && !o.phone) return false;
  const store = await storeInfo(c, ctx.tenantId);
  if (!store?.whatsapp) return false;
  const left = m2(num(o.total) - num(o.paid) + num(o.refunded));
  const r = await queueMessage(c, ctx.tenantId, {
    event, customerId: o.customer_id, phone: o.customer_id ? null : o.phone, label: o.customer_label,
    vars: { customer: o.customer_label, code: o.code, pieces: String(o.pieces), total: money(o.total), left: left > 0 ? money(left) : '', due: o.due_at ? whenText(o.due_at, ctx.timezone) : '',
      rack: o.rack || '', ...extra },
    docType: 'laundry_order', docId: o.id, docCode: o.code, dedupeKey: `${event}:${o.id}${extra.key ? `:${extra.key}` : ''}`,
  }, store).catch(() => ({ ok: false }));
  return !!(r as any).ok;
}

/* ------------------------------------------------------------------ views */

export async function ticketView(c: PoolClient, tenantId: string, id: string): Promise<any> {
  const o = await row<any>(c, `SELECT o.*, s.code AS sale_code, sub.name AS sub_name, sub.pieces_left AS sub_left FROM laundry_orders o LEFT JOIN sales s ON s.id=o.sale_id AND s.tenant_id=o.tenant_id
      LEFT JOIN laundry_subs sub ON sub.id=o.sub_id AND sub.tenant_id=o.tenant_id WHERE o.tenant_id=$1 AND o.id=$2`, [tenantId, id]);
  if (!o) throw errors.notFound('Ticket');
  const pieces = (await rows<any>(c, `SELECT id, tag, item_name, service, qty, unit, unit_price, amount, color, brand, defects, note, stage, stage_at, stage_by FROM laundry_pieces WHERE tenant_id=$1 AND order_id=$2 ORDER BY sort`, [tenantId, id]))
    .map((p) => ({ ...p, qty: num(p.qty), unit_price: num(p.unit_price), amount: num(p.amount) }));
  const payments = (await rows<any>(c, `SELECT kind, amount, method, reference, at, by_label FROM laundry_payments WHERE tenant_id=$1 AND order_id=$2 ORDER BY at`, [tenantId, id])).map((p) => ({ ...p, amount: num(p.amount) }));
  const n = (k: string) => num(o[k]);
  const paid = m2(n('paid') - n('refunded'));
  return { order: { ...o, subtotal: n('subtotal'), express_fee: n('express_fee'), covered: n('covered'), discount: n('discount'), total: n('total'), paid, refunded: n('refunded'),
    left: o.status === 'cancelled' || o.status === 'delivered' ? 0 : m2(n('total') - paid) }, pieces, payments };
}
