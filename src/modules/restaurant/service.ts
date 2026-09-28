import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor, auditIn } from '../../platform/audit';
import { nextCounter } from '../catalog/service';
import { num } from '../inventory/service';
import { CartLineIn, PricedCart, m2, priceCart, taxConfig } from '../pos/service';
import { PosCtx, completeSale, type PaymentIn } from '../pos/sales';
import { createTicket } from './kitchen';
export { bumpTicket, createTicket, ticketForOrder, ticketForSale } from './kitchen';

/**
 * The floor and the kitchen.
 *
 * A table has at most one open check. The check grows in rounds: the waiter adds items (priced by the till's
 * own engine, so a size or an extra costs what the menu says) and sends the round to the kitchen, where it
 * becomes one ticket per station. Nothing here touches stock or money: paying the check — all of it, or only
 * the items one guest had — turns those items into one ordinary sale through `completeSale`, and that is where
 * ingredients leave the kitchen and cash enters the drawer. A check with nothing left unpaid is closed.
 */

export const SERVICE_SKU = '__service__';

export type FloorCtx = { tenantId: string; actor: Actor; userId: string | null; userLabel: string; modules: Set<string>; settings: any; timezone: string; can: (p: string) => boolean };

export type RestaurantSettings = { service_pct: number; service_on_takeaway: boolean; ticket_ready_minutes: number };
export function restaurantSettings(settings: any): RestaurantSettings {
  const r = settings?.restaurant || {};
  return {
    service_pct: Math.max(0, Math.min(30, Number(r.service_pct) || 0)),
    service_on_takeaway: !!r.service_on_takeaway,
    ticket_ready_minutes: Math.max(1, Math.min(120, Number(r.ticket_ready_minutes) || 15)),
  };
}

/* ------------------------------------------------------------------ pricing a round */

async function quote(c: PoolClient, ctx: FloorCtx, branchId: string, lines: CartLineIn[], offers = false): Promise<PricedCart> {
  return priceCart(c, { tenantId: ctx.tenantId, tax: taxConfig(ctx.settings), canOverridePrice: false, modules: ctx.modules, branchId, channel: 'pos', timezone: ctx.timezone, offers }, { lines });
}

/** The service charge line, as an ordinary service item, so tax and receipts treat it like any other line. */
export async function serviceVariant(c: PoolClient, tenantId: string): Promise<string> {
  const found = await row<any>(c, `SELECT v.id FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
     WHERE v.tenant_id=$1 AND p.sku=$2 AND v.is_default LIMIT 1`, [tenantId, SERVICE_SKU]);
  if (found) return found.id as string;
  const unit = await row<any>(c, `SELECT id FROM units WHERE tenant_id=$1 ORDER BY (code='piece') DESC, sort LIMIT 1`, [tenantId]);
  if (!unit) throw errors.state('The store has no units yet', 'المتجر لسه مافيهوش وحدات');
  const p = await row<any>(c, `INSERT INTO products(tenant_id, kind, name, name_en, sku, base_unit_id, track_inventory, status)
     VALUES ($1,'service','خدمة الصالة','Service charge',$2,$3,false,'active') RETURNING id`, [tenantId, SERVICE_SKU, unit.id]);
  const v = await row<any>(c, `INSERT INTO product_variants(tenant_id, product_id, sku, price, cost, is_default) VALUES ($1,$2,$3,0,0,true) RETURNING id`, [tenantId, p!.id, SERVICE_SKU]);
  return v!.id as string;
}

/* ------------------------------------------------------------------ the check */

export async function loadCheck(c: PoolClient, tenantId: string, id: string, lock = false): Promise<any> {
  const k = await row<any>(c, `SELECT * FROM table_checks WHERE tenant_id=$1 AND id=$2 ${lock ? 'FOR UPDATE' : ''}`, [tenantId, id]);
  if (!k) throw errors.notFound('Check');
  return k;
}

export async function openCheck(c: PoolClient, ctx: FloorCtx, input: { branch_id: string; table_id?: string | null; guests?: number; customer_id?: string | null; note?: string | null }): Promise<any> {
  if (input.table_id) {
    const t = await row<any>(c, `SELECT id, name, branch_id, status FROM dining_tables WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, input.table_id]);
    if (!t || t.status !== 'active') throw errors.notFound('Table');
    if (t.branch_id !== input.branch_id) throw errors.validation('That table is in another branch', 'الترابيزة دي في فرع تاني');
    const open = await row<any>(c, `SELECT id FROM table_checks WHERE tenant_id=$1 AND table_id=$2 AND status='open'`, [ctx.tenantId, t.id]);
    if (open) return loadCheck(c, ctx.tenantId, open.id);          // the party at the table is the same check
  }
  const code = `CHK-${String(await nextCounter(c, ctx.tenantId, 'check')).padStart(6, '0')}`;
  const k = await row<any>(c, `INSERT INTO table_checks (tenant_id, branch_id, table_id, code, guests, waiter_id, waiter_label, customer_id, note) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [ctx.tenantId, input.branch_id, input.table_id ?? null, code, Math.max(1, input.guests || 1), ctx.userId, ctx.userLabel, input.customer_id ?? null, input.note ?? null]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'check.opened', branchId: input.branch_id, target: { type: 'check', id: k!.id, label: code } });
  return k;
}

export type ItemIn = { variant_id: string; qty: number; modifiers?: string[] | null; note?: string | null; seat?: number | null };

/** Adds a round to the check, priced now so the waiter and the guest see the same number. */
export async function addItems(c: PoolClient, ctx: FloorCtx, checkId: string, items: ItemIn[]): Promise<any[]> {
  const k = await loadCheck(c, ctx.tenantId, checkId, true);
  if (k.status !== 'open') throw errors.state('This check is closed', 'الحساب ده اتقفل');
  if (!items.length) throw errors.validation('Nothing to add', 'مفيش أصناف');
  const priced = await quote(c, ctx, k.branch_id, items.map((i) => ({ variant_id: i.variant_id, qty: i.qty, modifiers: i.modifiers || [], note: i.note ?? null })));
  const out: any[] = [];
  for (let i = 0; i < items.length; i++) {
    const l = priced.lines[i];
    out.push(await row<any>(c, `INSERT INTO check_items (tenant_id, check_id, variant_id, name, qty, modifiers, unit_price, note, seat, added_by, added_label)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [ctx.tenantId, k.id, l.variant_id, l.name, l.qty, JSON.stringify(l.modifiers), l.unit_price, items[i].note ?? null, items[i].seat ?? null, ctx.userId, ctx.userLabel]));
  }
  return out;
}

/** An item not yet cooked just goes; one the kitchen already has needs a reason and tells the kitchen. */
export async function voidItem(c: PoolClient, ctx: FloorCtx, itemId: string, reason: string | null): Promise<any> {
  const it = await row<any>(c, `SELECT i.*, k.status AS check_status, k.branch_id, k.code AS check_code, k.table_id FROM check_items i JOIN table_checks k ON k.id=i.check_id AND k.tenant_id=i.tenant_id
     WHERE i.tenant_id=$1 AND i.id=$2 FOR UPDATE OF i`, [ctx.tenantId, itemId]);
  if (!it) throw errors.notFound('Item');
  if (it.check_status !== 'open' || it.status === 'paid' || it.status === 'void') throw errors.state('That item is closed', 'الصنف ده اتقفل');
  if (it.status === 'new') { await c.query(`DELETE FROM check_items WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, itemId]); return { removed: true }; }
  if (!ctx.can('table.void')) throw errors.forbidden('Voiding a sent item needs a manager', 'table.void');
  if (!reason) throw errors.validation('Say why', 'اكتب سبب الإلغاء');
  await c.query(`UPDATE check_items SET status='void', void_reason=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, itemId, reason]);
  // the kitchen hears about it the same way it heard about the dish
  const label = await tableLabel(c, ctx.tenantId, it.table_id, it.check_code);
  await createTicket(c, ctx.tenantId, { branchId: it.branch_id, source: 'table', sourceId: it.check_id, label, note: `إلغاء: ${reason}`,
    items: [{ variant_id: it.variant_id, name: it.name, qty: num(it.qty), note: it.note, seat: it.seat, void: true }] });
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'check.item_voided', branchId: it.branch_id, target: { type: 'check', id: it.check_id, label: it.check_code }, after: { item: it.name, qty: num(it.qty) }, reason });
  return { voided: true };
}

/** Sends every new item on the check to the kitchen: one ticket per station. */
export async function sendRound(c: PoolClient, ctx: FloorCtx, checkId: string, note?: string | null): Promise<{ tickets: number; items: number }> {
  const k = await loadCheck(c, ctx.tenantId, checkId, true);
  if (k.status !== 'open') throw errors.state('This check is closed', 'الحساب ده اتقفل');
  const fresh = await rows<any>(c, `SELECT * FROM check_items WHERE tenant_id=$1 AND check_id=$2 AND status='new' ORDER BY created_at`, [ctx.tenantId, k.id]);
  if (!fresh.length) throw errors.state('Nothing new to send', 'مفيش أصناف جديدة تتبعت');
  const label = await tableLabel(c, ctx.tenantId, k.table_id, k.code);
  const ids = await createTicket(c, ctx.tenantId, { branchId: k.branch_id, source: 'table', sourceId: k.id, label, note: note ?? null,
    items: fresh.map((i) => ({ variant_id: i.variant_id, name: i.name, qty: num(i.qty), note: i.note, seat: i.seat, item_id: i.id })) });
  await c.query(`UPDATE check_items SET status='sent', sent_at=now() WHERE tenant_id=$1 AND check_id=$2 AND status='new'`, [ctx.tenantId, k.id]);
  return { tickets: ids.length, items: fresh.length };
}

async function tableLabel(c: PoolClient, tenantId: string, tableId: string | null, code: string): Promise<string> {
  if (!tableId) return `تيك أواي ${code}`;
  const t = await row<any>(c, `SELECT t.name, a.name AS area FROM dining_tables t LEFT JOIN dining_areas a ON a.id=t.area_id AND a.tenant_id=t.tenant_id WHERE t.tenant_id=$1 AND t.id=$2`, [tenantId, tableId]);
  return t ? `${t.name}${t.area ? ` · ${t.area}` : ''}` : code;
}

/** The check as the waiter and the guest see it: what was ordered, what is still to pay, the service charge. */
export async function checkView(c: PoolClient, ctx: FloorCtx, checkId: string): Promise<any> {
  const k = await loadCheck(c, ctx.tenantId, checkId);
  const items = await rows<any>(c, `SELECT id, variant_id, name, qty, modifiers, unit_price, note, seat, status, sale_id, added_label, void_reason, created_at, sent_at FROM check_items
     WHERE tenant_id=$1 AND check_id=$2 ORDER BY created_at`, [ctx.tenantId, k.id]);
  const due = items.filter((i) => i.status === 'new' || i.status === 'sent');
  const bill = due.length ? await billFor(c, ctx, k, due) : null;
  const table = k.table_id ? await row<any>(c, `SELECT id, name, seats FROM dining_tables WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, k.table_id]) : null;
  const paid = await rows<any>(c, `SELECT id, code, total, completed_at FROM sales WHERE tenant_id=$1 AND id = ANY($2::uuid[]) ORDER BY completed_at`, [ctx.tenantId, [...new Set(items.filter((i) => i.sale_id).map((i) => i.sale_id))]]);
  return {
    check: k, table,
    items: items.map((i) => ({ ...i, qty: num(i.qty), unit_price: num(i.unit_price), total: m2(num(i.qty) * num(i.unit_price)) })),
    bill: bill ? { subtotal: bill.goods, service: bill.service, service_pct: bill.pct, tax: bill.cart.tax_total, total: bill.cart.total } : { subtotal: 0, service: 0, service_pct: 0, tax: 0, total: 0 },
    payments: paid.map((p) => ({ ...p, total: num(p.total) })),
  };
}

/** The lines a set of items becomes on an invoice, the service charge included. */
async function billFor(c: PoolClient, ctx: FloorCtx, k: any, items: any[]): Promise<{ lines: CartLineIn[]; cart: PricedCart; goods: number; service: number; pct: number }> {
  const lines: CartLineIn[] = items.map((i) => ({ variant_id: i.variant_id, qty: num(i.qty), modifiers: (i.modifiers || []).map((m: any) => m.id), note: i.note }));
  const goodsCart = await quote(c, ctx, k.branch_id, lines, true);
  const cfg = restaurantSettings(ctx.settings);
  const pct = k.table_id || cfg.service_on_takeaway ? cfg.service_pct : 0;
  const goods = goodsCart.total;
  const service = m2((goods * pct) / 100);
  if (service <= 0) return { lines, cart: goodsCart, goods, service: 0, pct };
  const withService = [...lines, { variant_id: await serviceVariant(c, ctx.tenantId), qty: 1, unit_price: service, note: `خدمة ${pct}%` }];
  const cart = await priceCart(c, { tenantId: ctx.tenantId, tax: taxConfig(ctx.settings), canOverridePrice: true, modules: ctx.modules, branchId: k.branch_id, channel: 'pos', timezone: ctx.timezone }, { lines: withService });
  return { lines: withService, cart, goods, service, pct };
}

/**
 * Pays the check — every open item, or only the ones named (one guest's share). The items become one sale
 * through the till's engine at the till the cashier is standing at; the check closes when nothing is left.
 */
export async function payCheck(c: PoolClient, ctx: FloorCtx, pos: PosCtx, checkId: string, input: { item_ids?: string[] | null; payments: PaymentIn[]; customer_id?: string | null; discount_amount?: number | null; discount_pct?: number | null; discount_reason?: string | null; coupon_code?: string | null; redeem_points?: number | null }): Promise<any> {
  const k = await loadCheck(c, ctx.tenantId, checkId, true);
  if (k.status !== 'open') throw errors.state('This check is closed', 'الحساب ده اتقفل');
  if (pos.branchId !== k.branch_id) throw errors.validation('Pay at a till in the same branch', 'ادفع من كاشير في نفس الفرع');
  const open = await rows<any>(c, `SELECT * FROM check_items WHERE tenant_id=$1 AND check_id=$2 AND status IN ('new','sent') ORDER BY created_at FOR UPDATE`, [ctx.tenantId, k.id]);
  const chosen = input.item_ids?.length ? open.filter((i) => input.item_ids!.includes(i.id)) : open;
  if (input.item_ids?.length && chosen.length !== new Set(input.item_ids).size) throw errors.validation('An item is not on this check or is already paid', 'فيه صنف مش على الحساب ده أو اتدفع');
  if (!chosen.length) throw errors.state('Nothing left to pay', 'مفيش حاجة عليها فلوس');
  const { lines } = await billFor(c, ctx, k, chosen);
  // the service line carries its own price; nothing else on the bill does, so nobody overrides a menu price here
  const tillCtx: PosCtx = { ...pos, pos: { ...pos.pos, price_override: true }, can: (p: string) => (p === 'pos.price_override' ? true : pos.can(p)) };
  const sale = await completeSale(c, tillCtx, {
    lines, payments: input.payments, customer_id: input.customer_id ?? k.customer_id ?? null, note: `${k.code}${k.table_id ? ` · ${await tableLabel(c, ctx.tenantId, k.table_id, k.code)}` : ''}`,
    discount_amount: input.discount_amount ?? null, discount_pct: input.discount_pct ?? null, discount_reason: input.discount_reason ?? null,
    coupon_code: input.coupon_code ?? null, redeem_points: input.redeem_points ?? null,
  } as any);
  await c.query(`UPDATE check_items SET status='paid', sale_id=$3 WHERE tenant_id=$1 AND id = ANY($2::uuid[])`, [ctx.tenantId, chosen.map((i) => i.id), sale.id]);
  const left = await row<any>(c, `SELECT count(*)::int AS n FROM check_items WHERE tenant_id=$1 AND check_id=$2 AND status IN ('new','sent')`, [ctx.tenantId, k.id]);
  if (!left?.n) {
    await c.query(`UPDATE table_checks SET status='paid', closed_at=now() WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, k.id]);
    // a table that paid has been served: whatever the kitchen still shows for it is done
    await c.query(`UPDATE kitchen_tickets SET status='served', served_at=now() WHERE tenant_id=$1 AND source='table' AND source_id=$2 AND status IN ('ready')`, [ctx.tenantId, k.id]);
  }
  return { sale, closed: !left?.n };
}

export async function moveCheck(c: PoolClient, ctx: FloorCtx, checkId: string, toTableId: string): Promise<any> {
  const k = await loadCheck(c, ctx.tenantId, checkId, true);
  if (k.status !== 'open') throw errors.state('This check is closed', 'الحساب ده اتقفل');
  const t = await row<any>(c, `SELECT id, branch_id, status FROM dining_tables WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, toTableId]);
  if (!t || t.status !== 'active' || t.branch_id !== k.branch_id) throw errors.notFound('Table');
  if (await row(c, `SELECT 1 FROM table_checks WHERE tenant_id=$1 AND table_id=$2 AND status='open' AND id<>$3`, [ctx.tenantId, toTableId, k.id])) throw errors.state('That table is taken', 'الترابيزة دي عليها حساب مفتوح');
  return row<any>(c, `UPDATE table_checks SET table_id=$3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, k.id, toTableId]);
}

export async function voidCheck(c: PoolClient, ctx: FloorCtx, checkId: string, reason: string): Promise<any> {
  const k = await loadCheck(c, ctx.tenantId, checkId, true);
  if (k.status !== 'open') throw errors.state('This check is closed', 'الحساب ده اتقفل');
  if (await row(c, `SELECT 1 FROM check_items WHERE tenant_id=$1 AND check_id=$2 AND status='paid'`, [ctx.tenantId, k.id])) throw errors.state('Part of it is paid', 'جزء من الحساب اتدفع — ألغي الأصناف الباقية بدل الحساب');
  const sent = await row<any>(c, `SELECT count(*)::int AS n FROM check_items WHERE tenant_id=$1 AND check_id=$2 AND status='sent'`, [ctx.tenantId, k.id]);
  if ((sent?.n || 0) > 0 && !ctx.can('table.void')) throw errors.forbidden('Voiding a check the kitchen has needs a manager', 'table.void');
  await c.query(`UPDATE check_items SET status='void', void_reason=$3 WHERE tenant_id=$1 AND check_id=$2 AND status IN ('new','sent')`, [ctx.tenantId, k.id, reason]);
  await c.query(`UPDATE kitchen_tickets SET status='void' WHERE tenant_id=$1 AND source='table' AND source_id=$2 AND status IN ('new','preparing')`, [ctx.tenantId, k.id]);
  const out = await row<any>(c, `UPDATE table_checks SET status='void', closed_at=now(), void_reason=$3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, k.id, reason]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'check.voided', branchId: k.branch_id, target: { type: 'check', id: k.id, label: k.code }, reason });
  return out;
}
