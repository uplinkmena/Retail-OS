import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor, auditIn } from '../../platform/audit';
import { num, syncReserved, type InvSettings } from '../inventory/service';
import { m2 } from '../pos/service';
import { PosCtx, completeSale, type PaymentIn } from '../pos/sales';
import { nextCounter } from '../catalog/service';
import { takeIngredient } from '../restaurant/recipes';
import { serviceVariant } from '../booking/money';
import { queueMessage, storeInfo, money } from '../messaging/service';

/**
 * The bookshop: a school's list sold or prepared as one, the photocopy counter priced by the face, and the
 * outside book parents queue for before it comes out.
 */

export type PrintPrices = { bw: number; color: number; a3_factor: number; duplex_pct: number; staple: number; spiral: number; thermal: number; lamination: number; min: number };
export type BookSettings = { list_discount_pct: number; hold_days: number; print: PrintPrices; paper_variant_id: string | null; seeded: boolean };
export const BOOK_DEFAULTS: BookSettings = {
  list_discount_pct: 0, hold_days: 3, paper_variant_id: null, seeded: false,
  print: { bw: 1, color: 5, a3_factor: 2, duplex_pct: 0, staple: 2, spiral: 25, thermal: 40, lamination: 10, min: 1 },
};
export const bookSettings = (s: any): BookSettings => { const b = s?.bookshop || {}; return { ...BOOK_DEFAULTS, ...b, print: { ...BOOK_DEFAULTS.print, ...(b.print || {}) } }; };
export type BookCtx = { tenantId: string; actor: Actor; userId: string | null; userLabel: string; timezone: string; settings: BookSettings; inv: InvSettings };

/** The shop opens ready: the paper the copier eats, as stock by the sheet. */
export async function ensureSetup(c: PoolClient, tenantId: string, tenantSettings: any): Promise<BookSettings> {
  const s = bookSettings(tenantSettings);
  if (s.seeded && s.paper_variant_id) return s;
  const fresh = await row<any>(c, `SELECT settings->'bookshop' AS b FROM tenants WHERE id=$1 FOR UPDATE`, [tenantId]);
  if (fresh?.b?.seeded && fresh.b.paper_variant_id) return bookSettings({ bookshop: fresh.b });
  const unit = await row<any>(c, `SELECT id FROM units WHERE tenant_id=$1 ORDER BY (code='piece') DESC, sort LIMIT 1`, [tenantId]);
  let cat = await row<any>(c, `SELECT id FROM categories WHERE tenant_id=$1 AND name='ورق وكراريس'`, [tenantId]);
  if (!cat) cat = await row<any>(c, `INSERT INTO categories(tenant_id, name, sort) VALUES ($1,'ورق وكراريس',90) RETURNING id`, [tenantId]);
  let paper = await row<any>(c, `SELECT v.id FROM products p JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id WHERE p.tenant_id=$1 AND p.name='ورق تصوير A4 (فرخ)' LIMIT 1`, [tenantId]);
  if (!paper) {
    const p = await row<any>(c, `INSERT INTO products(tenant_id, kind, name, base_unit_id, category_id, track_inventory, status) VALUES ($1,'product','ورق تصوير A4 (فرخ)',$2,$3,true,'active') RETURNING id`, [tenantId, unit!.id, cat!.id]);
    paper = await row<any>(c, `INSERT INTO product_variants(tenant_id, product_id, price, cost, is_default) VALUES ($1,$2,0.5,0.35,true) RETURNING id`, [tenantId, p!.id]);
  }
  const out = { ...s, paper_variant_id: paper!.id, seeded: true };
  await c.query(`UPDATE tenants SET settings = jsonb_set(coalesce(settings,'{}'::jsonb), '{bookshop}', $2::jsonb, true) WHERE id=$1`, [tenantId, JSON.stringify(out)]);
  return out;
}

/** What is free on the shelf (on hand less what is held for someone), in one warehouse or across them all. */
export async function freeStock(c: PoolClient, tenantId: string, variantIds: string[], warehouseId?: string | null): Promise<Map<string, number>> {
  if (!variantIds.length) return new Map();
  const r = await rows<any>(c, `SELECT variant_id, coalesce(sum(on_hand - reserved),0) AS free FROM stock_levels WHERE tenant_id=$1 AND variant_id = ANY($2::uuid[]) AND ($3::uuid IS NULL OR warehouse_id=$3) GROUP BY variant_id`,
    [tenantId, variantIds, warehouseId ?? null]);
  return new Map(r.map((x) => [x.variant_id, num(x.free)]));
}
export async function warehouseFor(c: PoolClient, tenantId: string, branchId: string | null): Promise<string> {
  const w = await row<any>(c, `SELECT id FROM warehouses WHERE tenant_id=$1 AND status='active' ORDER BY (branch_id IS NOT DISTINCT FROM $2) DESC, (kind='store') DESC, created_at LIMIT 1`, [tenantId, branchId]);
  if (!w) throw errors.state('No warehouse', 'مفيش مخزن');
  return w.id;
}

/* ---------------------------------------------------------------- school lists */

/**
 * A list as the seller reads it: every line with the item that answers it, its price and whether it is on the
 * shelf; the list's price; and how many complete bags the shelf can make — the least of what each line allows.
 */
export async function listView(c: PoolClient, tenantId: string, listId: string, warehouseId?: string | null): Promise<any> {
  const list = await row<any>(c, `SELECT * FROM book_lists WHERE tenant_id=$1 AND id=$2`, [tenantId, listId]);
  if (!list) throw errors.notFound('List');
  const items = await rows<any>(c, `SELECT i.*, p.name AS item_name, v.price, v.cost, p.track_inventory FROM book_list_items i
      LEFT JOIN product_variants v ON v.id=i.variant_id AND v.tenant_id=i.tenant_id LEFT JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
     WHERE i.tenant_id=$1 AND i.list_id=$2 ORDER BY i.sort, i.label`, [tenantId, listId]);
  const free = await freeStock(c, tenantId, items.filter((i) => i.variant_id).map((i) => i.variant_id), warehouseId);
  let total = 0; let bags = Infinity; let unmapped = 0; let short = 0;
  const lines = items.map((i) => {
    const qty = num(i.qty); const price = i.variant_id ? num(i.price) : null;
    const have = i.variant_id ? (i.track_inventory === false ? 1e9 : free.get(i.variant_id) ?? 0) : null;
    const state = !i.variant_id ? 'unmapped' : (have as number) >= qty ? 'ok' : 'short';
    if (!i.optional) {
      if (price != null) total += price * qty;
      if (!i.variant_id) unmapped++;
      else bags = Math.min(bags, Math.floor((have as number) / qty));
      if (state === 'short') short++;
    }
    return { id: i.id, label: i.label, variant_id: i.variant_id, item_name: i.item_name, qty, optional: i.optional, note: i.note, sort: i.sort, price, line: price != null ? m2(price * qty) : null,
      free: have != null && have < 1e9 ? have : null, state };
  });
  return { list, lines, total: m2(total), bags: bags === Infinity ? 0 : bags, unmapped, short };
}

export type LineIn = { variant_id: string; qty: number; item_id?: string | null };
/** Lines priced from the catalogue, the list discount taken off each — so the invoice shows what the parent pays. */
export async function priceLines(c: PoolClient, tenantId: string, lines: LineIn[], discountPct = 0): Promise<any[]> {
  if (!lines.length) return [];
  const vs = await rows<any>(c, `SELECT v.id, v.price, p.name FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id WHERE v.tenant_id=$1 AND v.id = ANY($2::uuid[])`, [tenantId, lines.map((l) => l.variant_id)]);
  const by = new Map(vs.map((v) => [v.id, v]));
  return lines.filter((l) => num(l.qty) > 0).map((l) => {
    const v = by.get(l.variant_id); if (!v) throw errors.notFound('Item');
    const list = num(v.price); const unit = m2(list * (1 - discountPct / 100));
    return { item_id: l.item_id ?? null, variant_id: v.id, name: v.name, qty: num(l.qty), list_price: list, unit_price: unit, line: m2(unit * num(l.qty)) };
  });
}
const sumLines = (ls: any[]) => m2(ls.reduce((s, l) => s + num(l.line), 0));
/** One invoice for lines already priced; the discount is a price the shop set, so it passes as an override. */
async function sellPriced(c: PoolClient, pos: PosCtx, priced: any[], customerId: string | null, payments: PaymentIn[], note: string): Promise<any> {
  const till: PosCtx = { ...pos, pos: { ...pos.pos, price_override: true }, can: (p: string) => (p === 'pos.price_override' ? true : pos.can(p)) } as any;
  return completeSale(c, till, { lines: priced.map((l) => ({ variant_id: l.variant_id, qty: l.qty, unit_price: l.unit_price !== l.list_price ? l.unit_price : null })), customer_id: customerId, payments, note } as any);
}

/** At the counter: the parent's list, as the seller ticked it, on one invoice. */
export async function sellList(c: PoolClient, ctx: BookCtx, pos: PosCtx, b: { list_id: string; lines: LineIn[]; customer_id?: string | null; payments: PaymentIn[] }): Promise<any> {
  const list = await row<any>(c, `SELECT school, grade FROM book_lists WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, b.list_id]);
  if (!list) throw errors.notFound('List');
  const priced = await priceLines(c, ctx.tenantId, b.lines, ctx.settings.list_discount_pct);
  if (!priced.length) throw errors.validation('Nothing to sell', 'اختار حاجة من القايمة');
  const sale = await sellPriced(c, pos, priced, b.customer_id ?? null, b.payments, `قايمة ${list.school} — ${list.grade}`);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'bookshop.list_sold', target: { type: 'sale', id: sale.id, label: sale.code }, after: { list: b.list_id, lines: priced.length, total: num(sale.total) } });
  return sale;
}

/** A list asked for (from the app or by phone): what the list says, priced now; nothing is held until it is prepared. */
export async function orderList(c: PoolClient, ctx: BookCtx, b: { list_id: string; customer_id?: string | null; customer_label: string; phone?: string | null; source: 'counter' | 'online'; notes?: string | null; branch_id?: string | null; with_optional?: boolean }): Promise<any> {
  const v = await listView(c, ctx.tenantId, b.list_id);
  if (v.list.status !== 'active') throw errors.state('List archived', 'القايمة دي متشالة');
  const lines = await priceLines(c, ctx.tenantId, v.lines.filter((l: any) => l.variant_id && (b.with_optional || !l.optional)).map((l: any) => ({ variant_id: l.variant_id, qty: l.qty, item_id: l.id })), ctx.settings.list_discount_pct);
  const code = `Q-${String(await nextCounter(c, ctx.tenantId, 'book_list_order')).padStart(5, '0')}`;
  return row<any>(c, `INSERT INTO book_list_orders (tenant_id, code, branch_id, list_id, customer_id, customer_label, phone, source, lines, total, notes, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [ctx.tenantId, code, b.branch_id ?? null, b.list_id, b.customer_id ?? null, b.customer_label, b.phone ?? null, b.source, JSON.stringify(lines), sumLines(lines), b.notes ?? null, ctx.userId]);
}

async function holdLines(c: PoolClient, ctx: BookCtx, warehouseId: string, lines: any[], ref: { type: 'list_order' | 'book_hold'; id: string; label: string }): Promise<string[]> {
  const ids: string[] = [];
  for (const l of lines) {
    const v = await row<any>(c, `SELECT v.product_id, p.track_inventory, p.name FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id WHERE v.tenant_id=$1 AND v.id=$2`, [ctx.tenantId, l.variant_id]);
    if (!v || v.track_inventory === false) continue;
    const lvl = await row<any>(c, `SELECT on_hand, reserved FROM stock_levels WHERE tenant_id=$1 AND warehouse_id=$2 AND variant_id=$3 FOR UPDATE`, [ctx.tenantId, warehouseId, l.variant_id]);
    const free = num(lvl?.on_hand) - num(lvl?.reserved);
    if (num(l.qty) > free) throw errors.state('Not enough on the shelf', `«${v.name}» المتاح ${Math.max(0, free)} بس — غيّره أو شيله`);
    const r = await row<any>(c, `INSERT INTO stock_reservations(tenant_id, warehouse_id, variant_id, product_id, qty, ref_type, ref_id, customer_label, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [ctx.tenantId, warehouseId, l.variant_id, v.product_id, num(l.qty), ref.type, ref.id, ref.label, null, ctx.userId]);
    await syncReserved(c, ctx.tenantId, warehouseId, l.variant_id);
    ids.push(r!.id);
  }
  return ids;
}
/** Close what is held for a document: 'fulfilled' when it is sold, 'released' when it is not. */
async function closeHolds(c: PoolClient, ctx: BookCtx, ref: { type: string; id: string }, how: 'fulfilled' | 'released'): Promise<void> {
  const held = await rows<any>(c, `UPDATE stock_reservations SET status=$4, released_by=$5, released_at=now() WHERE tenant_id=$1 AND ref_type=$2 AND ref_id=$3 AND status='held' RETURNING warehouse_id, variant_id`,
    [ctx.tenantId, ref.type, ref.id, how, ctx.userId]);
  for (const h of held) await syncReserved(c, ctx.tenantId, h.warehouse_id, h.variant_id);
}

/** Prepared: the bag is packed, its items are held on the shelf, the parent hears it is ready. Lines may be swapped first. */
export async function readyListOrder(c: PoolClient, ctx: BookCtx, id: string, b: { lines?: LineIn[]; warehouse_id: string }): Promise<any> {
  const o = await row<any>(c, `SELECT * FROM book_list_orders WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, id]);
  if (!o) throw errors.notFound('Order');
  if (o.status !== 'request') throw errors.state('Not waiting', 'الطلب ده مش مستني تجهيز');
  const lines = b.lines ? await priceLines(c, ctx.tenantId, b.lines, ctx.settings.list_discount_pct) : o.lines;
  if (!lines.length) throw errors.validation('Empty', 'الطلب فاضي');
  await holdLines(c, ctx, b.warehouse_id, lines, { type: 'list_order', id: o.id, label: `${o.code} ${o.customer_label}` });
  const out = await row<any>(c, `UPDATE book_list_orders SET status='ready', ready_at=now(), lines=$3, total=$4, warehouse_id=$5 WHERE tenant_id=$1 AND id=$2 RETURNING *`,
    [ctx.tenantId, id, JSON.stringify(lines), sumLines(lines), b.warehouse_id]);
  if (await tell(c, ctx.tenantId, 'book_list_ready', out, { total: money(out!.total), code: out!.code })) await c.query(`UPDATE book_list_orders SET ready_sent_at=now() WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id]);
  return out;
}
/** Picked up: what was held is sold, on one invoice. */
export async function pickupListOrder(c: PoolClient, ctx: BookCtx, pos: PosCtx, id: string, payments: PaymentIn[]): Promise<{ order: any; sale: any }> {
  const o = await row<any>(c, `SELECT o.*, l.school, l.grade FROM book_list_orders o JOIN book_lists l ON l.id=o.list_id AND l.tenant_id=o.tenant_id WHERE o.tenant_id=$1 AND o.id=$2 FOR UPDATE OF o`, [ctx.tenantId, id]);
  if (!o) throw errors.notFound('Order');
  if (!['request', 'ready'].includes(o.status)) throw errors.state('Closed', 'الطلب ده اتقفل');
  await closeHolds(c, ctx, { type: 'list_order', id }, 'fulfilled');
  const sale = await sellPriced(c, pos, o.lines, o.customer_id, payments, `${o.code} — قايمة ${o.school} ${o.grade}`);
  const out = await row<any>(c, `UPDATE book_list_orders SET status='done', done_at=now(), sale_id=$3, total=$4 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, sale.id, num(sale.total)]);
  return { order: out, sale };
}
export async function cancelListOrder(c: PoolClient, ctx: BookCtx, id: string): Promise<void> {
  const o = await row<any>(c, `UPDATE book_list_orders SET status='cancelled' WHERE tenant_id=$1 AND id=$2 AND status IN ('request','ready') RETURNING id, code`, [ctx.tenantId, id]);
  if (!o) throw errors.state('Closed', 'الطلب ده اتقفل');
  await closeHolds(c, ctx, { type: 'list_order', id }, 'released');
}

/* ---------------------------------------------------------------- outside books: the queue before it comes */

export async function holdBook(c: PoolClient, ctx: BookCtx, b: { title_id: string; customer_id?: string | null; customer_label: string; phone?: string | null; qty?: number; source: 'counter' | 'online' }): Promise<any> {
  const ti = await row<any>(c, `SELECT t.*, p.name FROM book_titles t JOIN product_variants v ON v.id=t.variant_id AND v.tenant_id=t.tenant_id JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id WHERE t.tenant_id=$1 AND t.id=$2`, [ctx.tenantId, b.title_id]);
  if (!ti || !ti.holdable) throw errors.notFound('Book');
  if (b.customer_id) {
    const had = await row<any>(c, `SELECT code FROM book_holds WHERE tenant_id=$1 AND title_id=$2 AND customer_id=$3 AND status IN ('waiting','held')`, [ctx.tenantId, b.title_id, b.customer_id]);
    if (had) throw errors.conflict('Already holding', `إنت حاجز «${ti.name}» بالفعل (${had.code})`);
  }
  const code = `H-${String(await nextCounter(c, ctx.tenantId, 'book_hold')).padStart(5, '0')}`;
  return row<any>(c, `INSERT INTO book_holds (tenant_id, code, title_id, variant_id, customer_id, customer_label, phone, qty, source, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [ctx.tenantId, code, ti.id, ti.variant_id, b.customer_id ?? null, b.customer_label, b.phone ?? null, b.qty ?? 1, b.source, ctx.userId]);
}

/**
 * The books came: copies go to the queue in the order it was made — each one held on the shelf for the days the
 * shop chose, and the parent told. When the copies run out the rest keep waiting.
 */
export async function allocate(c: PoolClient, ctx: BookCtx, variantId: string, warehouseId: string): Promise<{ held: number; waiting: number }> {
  await c.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`bookq:${ctx.tenantId}:${variantId}`]);
  const queue = await rows<any>(c, `SELECT * FROM book_holds WHERE tenant_id=$1 AND variant_id=$2 AND status='waiting' ORDER BY created_at`, [ctx.tenantId, variantId]);
  let held = 0;
  for (const h of queue) {
    const free = (await freeStock(c, ctx.tenantId, [variantId], warehouseId)).get(variantId) ?? 0;
    if (free < h.qty) break;
    const [rid] = await holdLines(c, ctx, warehouseId, [{ variant_id: variantId, qty: h.qty }], { type: 'book_hold', id: h.id, label: `${h.code} ${h.customer_label}` });
    const until = new Date(Date.now() + ctx.settings.hold_days * 86400000);
    const out = await row<any>(c, `UPDATE book_holds SET status='held', reservation_id=$3, held_until=$4 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, h.id, rid ?? null, until]);
    const name = (await row<any>(c, `SELECT p.name FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id WHERE v.tenant_id=$1 AND v.id=$2`, [ctx.tenantId, variantId]))?.name;
    if (await tell(c, ctx.tenantId, 'book_hold_arrived', out, { book: name || '', code: out!.code, days: String(ctx.settings.hold_days) })) await c.query(`UPDATE book_holds SET notified_at=now() WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, h.id]);
    held++;
  }
  return { held, waiting: queue.length - held };
}
export async function pickupHold(c: PoolClient, ctx: BookCtx, pos: PosCtx, id: string, payments: PaymentIn[]): Promise<{ hold: any; sale: any }> {
  const h = await row<any>(c, `SELECT * FROM book_holds WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, id]);
  if (!h) throw errors.notFound('Hold');
  if (h.status !== 'held') throw errors.state('Not held', 'الحجز ده لسه ماوصلش أو اتقفل');
  await closeHolds(c, ctx, { type: 'book_hold', id }, 'fulfilled');
  const priced = await priceLines(c, ctx.tenantId, [{ variant_id: h.variant_id, qty: h.qty }]);
  const sale = await sellPriced(c, pos, priced, h.customer_id, payments, h.code);
  const out = await row<any>(c, `UPDATE book_holds SET status='done', sale_id=$3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, sale.id]);
  return { hold: out, sale };
}
export async function cancelHold(c: PoolClient, ctx: BookCtx, id: string, status: 'cancelled' | 'expired' = 'cancelled'): Promise<any> {
  const h = await row<any>(c, `UPDATE book_holds SET status=$3 WHERE tenant_id=$1 AND id=$2 AND status IN ('waiting','held') RETURNING *`, [ctx.tenantId, id, status]);
  if (!h) throw errors.state('Closed', 'الحجز ده اتقفل');
  await closeHolds(c, ctx, { type: 'book_hold', id }, 'released');
  return h;
}

/* ---------------------------------------------------------------- the photocopy counter */

export type PrintSpec = { pages: number; copies: number; color: boolean; sides: 1 | 2; size: 'A4' | 'A3'; binding: 'none' | 'staple' | 'spiral' | 'thermal'; lamination: boolean; title?: string | null };
/** A copy job priced the way the shop prices it: by the face and the colour, the size, two-sided or not, the binding per copy. */
export function printQuote(p: PrintPrices, s: PrintSpec): { faces: number; sheets: number; per_copy: number; total: number; parts: { label: string; amount: number }[] } {
  const pages = Math.max(1, Math.floor(s.pages)); const copies = Math.max(1, Math.floor(s.copies));
  const sheetsPerCopy = s.sides === 2 ? Math.ceil(pages / 2) : pages;
  let face = (s.color ? p.color : p.bw) * (s.size === 'A3' ? p.a3_factor : 1);
  if (s.sides === 2 && p.duplex_pct > 0) face *= 1 - p.duplex_pct / 100;
  const printing = m2(face * pages);
  const bind = s.binding === 'none' ? 0 : num((p as any)[s.binding]);
  const lam = s.lamination ? m2(p.lamination * sheetsPerCopy) : 0;
  const perCopy = m2(printing + bind + lam);
  const total = m2(Math.max(p.min, perCopy * copies));
  const parts = [{ label: `${pages} وش ${s.color ? 'ألوان' : 'أبيض وأسود'}${s.size === 'A3' ? ' A3' : ''}`, amount: printing }];
  if (bind) parts.push({ label: { staple: 'دبوس', spiral: 'تجليد سلك', thermal: 'تجليد حراري' }[s.binding as 'staple'], amount: bind });
  if (lam) parts.push({ label: 'تغليف', amount: lam });
  return { faces: pages * copies, sheets: sheetsPerCopy * copies, per_copy: perCopy, total, parts };
}
const specText = (s: PrintSpec) => [s.title, `${s.pages} وش × ${s.copies}`, s.color ? 'ألوان' : null, s.sides === 2 ? 'وشين' : null, s.size === 'A3' ? 'A3' : null,
  s.binding !== 'none' ? { staple: 'دبوس', spiral: 'سلك', thermal: 'حراري' }[s.binding] : null, s.lamination ? 'تغليف' : null].filter(Boolean).join('، ');

/** Charged now (done at the counter) or later (a job with a time to pick up). The paper leaves the stock when it is charged. */
export async function printJob(c: PoolClient, ctx: BookCtx, b: { spec: PrintSpec; branch_id: string | null; customer_id?: string | null; customer_label?: string | null; phone?: string | null; due_at?: string | null; notes?: string | null }): Promise<any> {
  const q = printQuote(ctx.settings.print, b.spec);
  const code = `T-${String(await nextCounter(c, ctx.tenantId, 'print_job')).padStart(5, '0')}`;
  return row<any>(c, `INSERT INTO print_jobs (tenant_id, code, branch_id, customer_id, customer_label, phone, spec, sheets, total, due_at, notes, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [ctx.tenantId, code, b.branch_id, b.customer_id ?? null, b.customer_label ?? null, b.phone ?? null, JSON.stringify(b.spec), q.sheets, q.total, b.due_at ?? null, b.notes ?? null, ctx.userId]);
}
export async function chargePrint(c: PoolClient, ctx: BookCtx, pos: PosCtx, jobId: string, payments: PaymentIn[]): Promise<{ job: any; sale: any }> {
  const j = await row<any>(c, `SELECT * FROM print_jobs WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, jobId]);
  if (!j) throw errors.notFound('Job');
  if (!['queued', 'ready'].includes(j.status)) throw errors.state('Closed', 'الشغلانة دي اتقفلت');
  const variant = await serviceVariant(c, ctx.tenantId, '__print', 'تصوير وطباعة');
  const till: PosCtx = { ...pos, pos: { ...pos.pos, price_override: true }, can: (p: string) => (p === 'pos.price_override' ? true : pos.can(p)) } as any;
  const sale = await completeSale(c, till, { lines: [{ variant_id: variant, qty: 1, unit_price: num(j.total), note: specText(j.spec) }], customer_id: j.customer_id, payments, note: j.code } as any);
  let cost = 0;
  if (ctx.settings.paper_variant_id && j.sheets > 0) {
    const v = await row<any>(c, `SELECT product_id, cost FROM product_variants WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, ctx.settings.paper_variant_id]);
    if (v) cost = await takeIngredient(c, { tenantId: ctx.tenantId, actor: ctx.actor, inv: ctx.inv }, pos.warehouseId, { ingredient_variant_id: ctx.settings.paper_variant_id, product_id: v.product_id, cost: num(v.cost) },
      j.sheets, { type: 'sale', id: sale.id, code: sale.code }, `ورق ${j.code}`);
  }
  if (cost) {
    await c.query(`UPDATE sale_lines SET unit_cost=$3 WHERE tenant_id=$1 AND sale_id=$2`, [ctx.tenantId, sale.id, m2(cost)]);
    await c.query(`UPDATE sales SET cost_total=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, sale.id, m2(cost)]);
  }
  const out = await row<any>(c, `UPDATE print_jobs SET status='done', sale_id=$3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, jobId, sale.id]);
  return { job: out, sale };
}
export async function readyPrint(c: PoolClient, ctx: BookCtx, jobId: string): Promise<any> {
  const j = await row<any>(c, `UPDATE print_jobs SET status='ready' WHERE tenant_id=$1 AND id=$2 AND status='queued' RETURNING *`, [ctx.tenantId, jobId]);
  if (!j) throw errors.state('Not queued', 'الشغلانة دي مش في الطابور');
  if (await tell(c, ctx.tenantId, 'print_ready', j, { code: j.code, total: money(j.total) })) await c.query(`UPDATE print_jobs SET ready_sent_at=now() WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, jobId]);
  return j;
}

/* ---------------------------------------------------------------- the parent's WhatsApp */

async function tell(c: PoolClient, tenantId: string, event: string, doc: any, vars: Record<string, string>): Promise<boolean> {
  if (!doc.customer_id && !doc.phone) return false;
  const store = await storeInfo(c, tenantId);
  if (!store?.whatsapp) return false;
  const r = await queueMessage(c, tenantId, {
    event, customerId: doc.customer_id ?? null, phone: doc.customer_id ? null : doc.phone, label: doc.customer_label ?? null,
    vars: { customer: doc.customer_label || '', ...vars }, docType: event, docId: doc.id, docCode: doc.code, dedupeKey: `${event}:${doc.id}`,
  } as any, store).catch(() => ({ ok: false }));
  return !!(r as any).ok;
}
