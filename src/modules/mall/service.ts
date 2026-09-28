import { PoolClient } from 'pg';
import { asPlatform, pone, pq, row, withTenant } from '../../platform/db';
import { ApiError, errors } from '../../platform/errors';
import { randomToken, sha256 } from '../../platform/crypto';
import { TenantCtx, tenantCtxIn } from '../../platform/auth';
import { invSettings, num } from '../inventory/service';
import { cancelOrder, completeOrder, placeOrder, type OrderCtx } from '../orders/orders';
import { orderSettings, priceOrder } from '../orders/service';
import { buyerFor } from '../pricing/lists';
import { phoneCandidates, waPhone } from '../messaging/render';
import { nextCounter } from '../catalog/service';

/**
 * One basket from several shops, one courier to the door.
 *
 * A mall never touches a shop's books directly. Every order it places goes through the shop's own order
 * engine, inside that shop's own RLS transaction, one shop at a time — so the shop's stock, prices, offers
 * and minimums apply exactly as they would to any other order, and the shop sees it on its own orders screen.
 *
 * What cannot be one transaction is several shops at once. So checkout is two passes: price every part first
 * (nothing written), then place them one by one and, if one fails, cancel the ones already placed — a basket
 * is in every shop or in none.
 *
 * The money follows the choice Ibrahim made: the mall's courier collects from the customer and the mall pays
 * each shop its share. In the shop, the order is completed at delivery with a `mall` payment — owed by the
 * mall, not cash in a drawer — and the mall's append-only ledger holds the other side.
 */

export const m2 = (n: number) => Math.round(Number(n) * 100) / 100;

export type Mall = {
  id: string; code: string; slug: string; name: string; status: string; currency: string; timezone: string; country: string;
  phone: string | null; address: string | null; delivery_fee: string; free_over: string | null; min_order: string; eta_minutes: number;
  accepting: boolean; branding: any;
};

export async function mallBySlug(slug: string): Promise<Mall | null> {
  return pone<Mall>(`SELECT * FROM malls WHERE lower(slug)=lower($1)`, [slug]);
}

/** Shops open for business in this mall right now: accepted, active, and with the mall module switched on. */
export async function activeMembers(mallId: string): Promise<{ tenant_id: string; branch_id: string | null; name: string; slug: string; branding: any }[]> {
  return pq(`SELECT m.tenant_id, m.branch_id, t.name, t.slug, t.branding FROM mall_members m JOIN tenants t ON t.id = m.tenant_id
    WHERE m.mall_id=$1 AND m.status='active' AND t.status='active'
      AND EXISTS (SELECT 1 FROM tenant_modules x WHERE x.tenant_id=m.tenant_id AND x.module='mall_mode' AND x.enabled)
    ORDER BY t.name`, [mallId]);
}

/** The mall, as a shop's order engine sees it: a system placing orders, nobody's staff, no credit, no overrides. */
export function mallOrderCtx(t: TenantCtx, mall: Pick<Mall, 'code' | 'name'>, who: string): OrderCtx {
  return {
    tenantId: t.id, actor: { type: 'system', id: null, label: `mall:${mall.code}:${who}` },
    who: { type: 'system', id: null, label: `${mall.name} · ${who}` }, userId: null, userLabel: mall.name,
    settings: t.settings, timezone: t.timezone,
    // the mall collects from the counter; a shop needs no pickup module of its own to hand a bag to a courier
    modules: new Set([...t.modules, 'pickup']), inv: invSettings(t.settings),
    can: () => false,
  };
}

async function shop(c: PoolClient, tenantId: string): Promise<TenantCtx> {
  const t = await tenantCtxIn(c, tenantId);
  if (!t || t.status !== 'active') throw errors.notFound('Store');
  return t;
}

async function prepBranch(c: PoolClient, tenantId: string, chosen: string | null): Promise<string> {
  if (chosen) return chosen;
  const b = await row<any>(c, `SELECT id FROM branches WHERE tenant_id=$1 AND status='active' ORDER BY is_main DESC, created_at LIMIT 1`, [tenantId]);
  if (!b) throw errors.state('The shop has no open branch', 'المحل مالوش فرع شغّال');
  return b.id;
}

/**
 * The shop's own customer for this phone, made on first order so the shop can call them and see their history.
 * The shop may already know them under a locally written number; that is the same person. No welcome
 * message: the customer ordered from the mall and follows the mall's tracking link.
 */
async function customerIn(c: PoolClient, t: TenantCtx, name: string, phone: string): Promise<string> {
  const hit = await row<any>(c, `SELECT id FROM customers WHERE tenant_id=$1 AND phone = ANY($2::text[]) ORDER BY (phone = $3) DESC LIMIT 1`, [t.id, phoneCandidates(phone, t.country), phone]);
  if (hit) return hit.id;
  const code = `CUS-${String(await nextCounter(c, t.id, 'customer')).padStart(6, '0')}`;
  const r = await row<any>(c, `INSERT INTO customers(tenant_id, code, name, phone) VALUES ($1,$2,$3,$4) RETURNING id`, [t.id, code, name, phone]);
  return r!.id;
}

export type BasketLine = { tenant_id: string; variant_id: string; qty: number };
export type Quote = {
  parts: { tenant_id: string; name: string; total: number; lines: { variant_id: string; name: string; qty: number; unit_price: number; total: number }[] }[];
  subtotal: number; delivery_fee: number; total: number; min_order: number;
};

function group(lines: BasketLine[]): Map<string, { variant_id: string; qty: number }[]> {
  const byShop = new Map<string, { variant_id: string; qty: number }[]>();
  for (const l of lines) byShop.set(l.tenant_id, [...(byShop.get(l.tenant_id) || []), { variant_id: l.variant_id, qty: l.qty }]);
  return byShop;
}

/**
 * What the basket costs, shop by shop, priced by each shop's own engine. Nothing is written, so the checkout
 * page can show the real total and a shop's minimum can refuse before any order exists.
 */
export async function quoteMall(mall: Mall, lines: BasketLine[]): Promise<Quote> {
  const members = new Map((await activeMembers(mall.id)).map((m) => [m.tenant_id, m]));
  const byShop = group(lines);
  if (!byShop.size) throw errors.validation('The basket is empty', 'السلة فاضية');
  const parts: Quote['parts'] = [];
  for (const [tenantId, shopLines] of byShop) {
    const m = members.get(tenantId);
    if (!m) throw errors.validation('One of the shops is not in the mall', 'فيه محل في السلة مش موجود في المول دلوقتي — شيله وكمّل');
    const priced = await withTenant(tenantId, async (c) => {
      const t = await shop(c, tenantId);
      if (!orderSettings(t.settings).accepting) throw errors.state('The shop is closed now', 'المحل مش بيستقبل طلبات دلوقتي');
      const branchId = await prepBranch(c, tenantId, m.branch_id);
      return priceOrder(c, { tenantId, settings: t.settings, modules: t.modules, timezone: t.timezone, buyer: await buyerFor(c, tenantId, null, t.modules), branchId },
        { lines: shopLines, type: 'pickup' });
    }).catch((e) => { throw named(e, m.name); });
    parts.push({
      tenant_id: tenantId, name: m.name, total: m2(priced.total),
      lines: priced.cart.lines.map((l: any) => ({ variant_id: l.variant_id, name: l.name, qty: num(l.qty), unit_price: num(l.unit_price), total: num(l.total) })),
    });
  }
  const subtotal = m2(parts.reduce((n, p) => n + p.total, 0));
  const fee = mall.free_over !== null && subtotal + 0.004 >= num(mall.free_over) ? 0 : num(mall.delivery_fee);
  return { parts, subtotal, delivery_fee: fee, total: m2(subtotal + fee), min_order: num(mall.min_order) };
}

/** A shop's refusal, with the shop's name on it so the customer knows which part of the basket to fix. */
function named(e: any, store: string): any {
  if (e instanceof ApiError) return new ApiError(e.status, e.code, `${store}: ${e.message}`, `«${store}»: ${e.messageAr || e.message}`, e.details);
  return e;
}

export type CheckoutIn = {
  name: string; phone: string; note?: string | null; lines: BasketLine[];
  address: { area: string; street: string; building?: string | null; floor?: string | null; landmark?: string | null };
};

/** Places one mall order: one shop order per shop, all or none. Returns the mall order and its tracking token. */
export async function placeMallOrder(mall: Mall, input: CheckoutIn): Promise<{ order: any; track: string }> {
  if (mall.status !== 'active' || !mall.accepting) throw errors.state('The mall is not taking orders now', 'المول مش بيستقبل طلبات دلوقتي');
  const quote = await quoteMall(mall, input.lines);
  if (quote.subtotal + 0.004 < quote.min_order) throw errors.validation('Below the mall minimum', `أقل طلب في المول ${quote.min_order}`);

  const members = new Map((await activeMembers(mall.id)).map((m) => [m.tenant_id, m]));
  const phone = waPhone(input.phone, mall.country) || input.phone;
  const code = await asPlatform(async (c) => {
    const r = await row<any>(c, `UPDATE malls SET order_seq = order_seq + 1 WHERE id=$1 RETURNING order_seq`, [mall.id]);
    return `MALL-${String(r!.order_seq).padStart(6, '0')}`;
  });
  const note = [`طلب مول ${mall.name} ${code} — المندوب هيستلمه من المحل`, input.note].filter(Boolean).join(' — ');

  const placed: { tenantId: string; order: any; name: string }[] = [];
  try {
    for (const [tenantId, lines] of group(input.lines)) {
      const m = members.get(tenantId);
      if (!m) throw errors.validation('One of the shops left the mall', 'فيه محل في السلة خرج من المول دلوقتي');
      const order = await withTenant(tenantId, async (c) => {
        const t = await shop(c, tenantId);
        if (!orderSettings(t.settings).accepting) throw errors.state('The shop is closed now', 'المحل مش بيستقبل طلبات دلوقتي');
        return placeOrder(c, mallOrderCtx(t, mall, 'checkout'), {
          type: 'pickup', branch_id: await prepBranch(c, tenantId, m.branch_id), customer_id: await customerIn(c, t, input.name, phone),
          customer_label: input.name, phone, lines, note, channel: 'mall', payment_method: 'mall',
        });
      }).catch((e) => { throw named(e, m.name); });
      placed.push({ tenantId, order, name: m.name });
    }
  } catch (e) {
    // no shop is left holding half a basket
    for (const p of placed) {
      await withTenant(p.tenantId, async (c) => cancelOrder(c, mallOrderCtx(await shop(c, p.tenantId), mall, 'checkout'), p.order.id,
        `اتلغى تلقائي: محل تاني في طلب المول ${code} مقدرش يكمّل`)).catch(() => undefined);
    }
    throw e;
  }

  const subtotal = m2(placed.reduce((n, p) => n + num(p.order.total), 0));
  const fee = mall.free_over !== null && subtotal + 0.004 >= num(mall.free_over) ? 0 : num(mall.delivery_fee);
  const track = randomToken(18);
  const order = await asPlatform(async (c) => {
    const mo = await row<any>(c, `INSERT INTO mall_orders (mall_id, code, customer_name, phone, address, note, subtotal, delivery_fee, total, track_hash)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [mall.id, code, input.name, phone, JSON.stringify(input.address), input.note ?? null, subtotal, fee, m2(subtotal + fee), sha256(track)]);
    for (const p of placed) {
      await c.query(`INSERT INTO mall_order_parts (mall_order_id, mall_id, tenant_id, order_id, order_code, store_name, total, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [mo!.id, mall.id, p.tenantId, p.order.id, p.order.code, p.name, num(p.order.total), p.order.status]);
    }
    return mo;
  });
  return { order, track };
}

/* ------------------------------------------------------------------ the courier */

export async function assignCourier(mallId: string, mallOrderId: string, courierId: string | null): Promise<any> {
  if (courierId && !(await pone(`SELECT 1 FROM mall_staff WHERE id=$1 AND mall_id=$2 AND role='courier' AND status='active'`, [courierId, mallId]))) throw errors.notFound('Courier');
  const r = await pone<any>(`UPDATE mall_orders SET courier_id=$3 WHERE id=$1 AND mall_id=$2 AND status IN ('placed','preparing','ready') RETURNING *`, [mallOrderId, mallId, courierId]);
  if (!r) throw errors.state('Only an order not yet on the road takes a courier', 'الطلب ده خرج أو اتقفل');
  return r;
}

/** The courier has every live part in the bag and leaves for the customer. */
export async function outForDelivery(mallId: string, mallOrderId: string, courierId: string): Promise<any> {
  return asPlatform(async (c) => {
    const mo = await row<any>(c, `SELECT * FROM mall_orders WHERE id=$1 AND mall_id=$2 FOR UPDATE`, [mallOrderId, mallId]);
    if (!mo) throw errors.notFound('Mall order');
    if (mo.courier_id && mo.courier_id !== courierId) throw errors.forbidden('Another courier has this order');
    if (mo.status !== 'ready') throw errors.state('Not every shop has it ready yet', 'لسه فيه محل ماجهّزش جزءه');
    await c.query(`UPDATE mall_order_parts SET picked_up_at=now() WHERE mall_order_id=$1 AND status <> 'cancelled'`, [mallOrderId]);
    return row<any>(c, `UPDATE mall_orders SET status='out_for_delivery', courier_id=$2, out_at=now() WHERE id=$1 RETURNING *`, [mallOrderId, courierId]);
  });
}

/**
 * Delivered and paid at the door. Each shop's order is completed through its own engine with a `mall`
 * payment for its part — a receivable, not cash — then the mall's ledger records, in one transaction, what the
 * courier holds, what the mall owes each shop and its own fee. A shop that cannot close its part stops the
 * delivery from being recorded and the courier is told which; trying again skips the parts already closed.
 */
export async function deliver(mall: Mall, mallOrderId: string, courier: { id: string; name: string }): Promise<any> {
  const mo = await pone<any>(`SELECT * FROM mall_orders WHERE id=$1 AND mall_id=$2`, [mallOrderId, mall.id]);
  if (!mo) throw errors.notFound('Mall order');
  if (mo.status !== 'out_for_delivery') throw errors.state('The order is not out for delivery', 'الطلب لسه مخرجش للتوصيل');
  if (mo.courier_id !== courier.id) throw errors.forbidden('Another courier has this order');
  const parts = await pq<any>(`SELECT * FROM mall_order_parts WHERE mall_order_id=$1 AND status <> 'cancelled'`, [mallOrderId]);
  for (const p of parts) {
    if (p.status === 'completed') continue;
    await withTenant(p.tenant_id, async (c) => completeOrder(c, mallOrderCtx(await shop(c, p.tenant_id), mall, courier.name), p.order_id, {
      payments: [{ method: 'mall', amount: num(p.total), reference: mo.code }], note: `سلّمه مندوب المول ${courier.name}`,
    })).catch((e) => { throw named(e, p.store_name); });
  }
  return asPlatform(async (c) => {
    const done = await row<any>(c, `UPDATE mall_orders SET status='delivered', delivered_at=now() WHERE id=$1 AND status='out_for_delivery' RETURNING *`, [mo.id]);
    if (!done) throw errors.state('Already recorded', 'التسليم ده اتسجّل خلاص');
    const by = `courier:${courier.name}`;
    const closed = await rows(c, `SELECT tenant_id, total FROM mall_order_parts WHERE mall_order_id=$1 AND status='completed'`, [mo.id]);
    const subtotal = m2(closed.reduce((n, p) => n + num(p.total), 0));
    const total = m2(subtotal + num(done.delivery_fee));
    if (total > 0) await c.query(`INSERT INTO mall_ledger (mall_id, kind, amount, courier_id, mall_order_id, by_label) VALUES ($1,'collected',$2,$3,$4,$5)`, [mall.id, total, courier.id, mo.id, by]);
    for (const p of closed) if (num(p.total) > 0) await c.query(`INSERT INTO mall_ledger (mall_id, kind, amount, tenant_id, mall_order_id, by_label) VALUES ($1,'owed',$2,$3,$4,$5)`, [mall.id, num(p.total), p.tenant_id, mo.id, by]);
    if (num(done.delivery_fee) > 0) await c.query(`INSERT INTO mall_ledger (mall_id, kind, amount, mall_order_id, by_label) VALUES ($1,'fee',$2,$3,$4)`, [mall.id, num(done.delivery_fee), mo.id, by]);
    return row<any>(c, `UPDATE mall_orders SET subtotal=$2, total=$3 WHERE id=$1 RETURNING *`, [mo.id, subtotal, total]);
  });
}

async function rows<T = any>(c: PoolClient, text: string, params: any[]): Promise<T[]> { return (await c.query(text, params)).rows; }

/**
 * The customer refused at the door, or the courier could not reach them. The shops' orders are cancelled,
 * which puts the goods back on their shelves; the courier brings the bags back.
 */
export async function failDelivery(mall: Mall, mallOrderId: string, reason: string, who: string): Promise<any> {
  const mo = await pone<any>(`SELECT * FROM mall_orders WHERE id=$1 AND mall_id=$2`, [mallOrderId, mall.id]);
  if (!mo) throw errors.notFound('Mall order');
  if (mo.status === 'delivered' || mo.status === 'cancelled') throw errors.state('This order is closed', 'الطلب ده اتقفل');
  const parts = await pq<any>(`SELECT * FROM mall_order_parts WHERE mall_order_id=$1 AND status NOT IN ('cancelled','completed')`, [mallOrderId]);
  for (const p of parts) {
    await withTenant(p.tenant_id, async (c) => cancelOrder(c, mallOrderCtx(await shop(c, p.tenant_id), mall, who), p.order_id, `المول لغى الطلب ${mo.code}: ${reason}`))
      .catch((e) => { throw named(e, p.store_name); });
  }
  return pone<any>(`UPDATE mall_orders SET status='cancelled', cancel_reason=$2 WHERE id=$1 RETURNING *`, [mo.id, reason]);
}

/* ------------------------------------------------------------------ money */

export async function balances(mallId: string, tenantId?: string) {
  const stores = await pq<any>(`SELECT m.tenant_id, t.name, m.status,
      coalesce(sum(l.amount) FILTER (WHERE l.kind='owed'), 0) AS owed, coalesce(sum(l.amount) FILTER (WHERE l.kind='paid'), 0) AS paid
    FROM mall_members m JOIN tenants t ON t.id = m.tenant_id LEFT JOIN mall_ledger l ON l.mall_id = m.mall_id AND l.tenant_id = m.tenant_id
    WHERE m.mall_id=$1 AND m.status IN ('active','left','removed') AND ($2::uuid IS NULL OR m.tenant_id=$2)
    GROUP BY m.tenant_id, t.name, m.status ORDER BY t.name`, [mallId, tenantId ?? null]);
  const couriers = tenantId ? [] : await pq<any>(`SELECT s.id, s.name, s.status,
      coalesce(sum(l.amount) FILTER (WHERE l.kind='collected'), 0) AS collected, coalesce(sum(l.amount) FILTER (WHERE l.kind='handed_in'), 0) AS handed_in
    FROM mall_staff s LEFT JOIN mall_ledger l ON l.courier_id = s.id WHERE s.mall_id=$1 AND s.role='courier' GROUP BY s.id, s.name, s.status ORDER BY s.name`, [mallId]);
  const fees = tenantId ? null : await pone<any>(`SELECT coalesce(sum(amount), 0) AS n FROM mall_ledger WHERE mall_id=$1 AND kind='fee'`, [mallId]);
  return {
    stores: stores.map((s) => ({ tenant_id: s.tenant_id, name: s.name, status: s.status, owed: num(s.owed), paid: num(s.paid), due: m2(num(s.owed) - num(s.paid)) })),
    couriers: couriers.map((c) => ({ id: c.id, name: c.name, status: c.status, collected: num(c.collected), handed_in: num(c.handed_in), holding: m2(num(c.collected) - num(c.handed_in)) })),
    fees: fees ? num(fees.n) : undefined,
  };
}

/** The mall pays a shop. Never more than it owes: an overpayment is a mistake, not a credit. */
export async function payStore(mallId: string, tenantId: string, amount: number, by: string, note?: string | null): Promise<void> {
  await asPlatform(async (c) => {
    await c.query(`SELECT id FROM malls WHERE id=$1 FOR UPDATE`, [mallId]); // one payment at a time, so two clicks cannot both fit under the balance
    const r = await row<any>(c, `SELECT coalesce(sum(amount) FILTER (WHERE kind='owed'), 0) - coalesce(sum(amount) FILTER (WHERE kind='paid'), 0) AS due FROM mall_ledger WHERE mall_id=$1 AND tenant_id=$2`, [mallId, tenantId]);
    const due = m2(num(r?.due));
    if (m2(amount) > due + 0.004) throw errors.validation('More than is owed', `المستحق للمحل ${due} بس`);
    await c.query(`INSERT INTO mall_ledger (mall_id, kind, amount, tenant_id, note, by_label) VALUES ($1,'paid',$2,$3,$4,$5)`, [mallId, m2(amount), tenantId, note ?? null, by]);
  });
}

/** A courier hands collected cash in to the office. Never more than the courier holds. */
export async function courierHandIn(mallId: string, courierId: string, amount: number, by: string, note?: string | null): Promise<void> {
  await asPlatform(async (c) => {
    await c.query(`SELECT id FROM mall_staff WHERE id=$1 AND mall_id=$2 FOR UPDATE`, [courierId, mallId]);
    const r = await row<any>(c, `SELECT coalesce(sum(amount) FILTER (WHERE kind='collected'), 0) - coalesce(sum(amount) FILTER (WHERE kind='handed_in'), 0) AS holding FROM mall_ledger WHERE mall_id=$1 AND courier_id=$2`, [mallId, courierId]);
    const holding = m2(num(r?.holding));
    if (m2(amount) > holding + 0.004) throw errors.validation('More than the courier holds', `المندوب معاه ${holding} بس`);
    await c.query(`INSERT INTO mall_ledger (mall_id, kind, amount, courier_id, note, by_label) VALUES ($1,'handed_in',$2,$3,$4,$5)`, [mallId, m2(amount), courierId, note ?? null, by]);
  });
}

/** What the customer's tracking link shows: status and parts, never another customer's anything. */
export async function trackByToken(token: string): Promise<any | null> {
  const mo = await pone<any>(`SELECT o.id, o.code, o.status, o.customer_name, o.subtotal, o.delivery_fee, o.total, o.placed_at, o.out_at, o.delivered_at, o.cancel_reason,
      m.name AS mall_name, m.slug AS mall_slug, m.phone AS mall_phone, m.currency, m.timezone, s.name AS courier_name, s.phone AS courier_phone
    FROM mall_orders o JOIN malls m ON m.id=o.mall_id LEFT JOIN mall_staff s ON s.id=o.courier_id WHERE o.track_hash=$1`, [sha256(token)]);
  if (!mo) return null;
  const parts = await pq<any>(`SELECT store_name, order_code, total, status FROM mall_order_parts WHERE mall_order_id=$1 ORDER BY store_name`, [mo.id]);
  const { id: _id, ...pub } = mo;
  return { ...pub, courier_phone: mo.status === 'out_for_delivery' ? mo.courier_phone : null, parts: parts.map((p) => ({ ...p, total: num(p.total) })) };
}
