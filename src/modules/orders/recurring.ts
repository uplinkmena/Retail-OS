import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor, auditIn } from '../../platform/audit';
import { config } from '../../config';
import { num, q4, variantInfo } from '../inventory/service';
import { askRecurringBasket } from '../services/hooks';
import { publicUrlNow } from '../../platform/public-url';

/**
 * The same basket, every week.
 *
 * The shop never places this order by itself. On the day, the customer gets their own list on WhatsApp with
 * a link that opens their app with the basket already in it — one tap to confirm, priced fresh at that
 * morning's prices and offers. A standing order nobody confirmed is a surprise on somebody's doorstep, and a
 * surprise is not a service.
 */

export type BasketCtx = { tenantId: string; actor: Actor; userId: string | null; userLabel: string; timezone: string; slug: string };

export type BasketIn = {
  customer_id: string;
  branch_id: string;
  name?: string | null;
  type?: 'delivery' | 'pickup';
  address_id?: string | null;
  lines: { variant_id: string; qty: number }[];
  weekday: number;
  at_time?: string;
};

/** The next time this basket should be asked about, in the shop's own clock. */
async function nextAsk(c: PoolClient, timezone: string, weekday: number, at: string): Promise<Date> {
  const r = await row<any>(c, `
    WITH now_local AS (SELECT (now() AT TIME ZONE $1) AS l)
    SELECT ((date_trunc('day', l) + (((($2::int - extract(dow FROM l)::int) + 7) % 7) || ' days')::interval + $3::time) AT TIME ZONE $1) AS at
      FROM now_local`, [timezone, weekday, at]);
  let when = new Date(r!.at);
  if (when.getTime() <= Date.now()) when = new Date(when.getTime() + 7 * 86400_000);
  return when;
}

export async function saveBasket(c: PoolClient, ctx: BasketCtx, input: BasketIn, id?: string | null): Promise<any> {
  const cust = await row<any>(c, `SELECT id, name, status FROM customers WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, input.customer_id]);
  if (!cust) throw errors.notFound('Customer');
  if (cust.status !== 'active') throw errors.state('This account is blocked', 'الحساب ده موقوف');
  if (!input.lines?.length) throw errors.validation('The basket is empty', 'السلة فاضية');
  const info = await variantInfo(c, ctx.tenantId, input.lines.map((l) => l.variant_id));
  const lines = input.lines.map((l) => {
    const v = info.get(l.variant_id);
    if (!v) throw errors.notFound('Item');
    const qty = q4(l.qty);
    if (qty <= 0) throw errors.validation('Quantity must be positive', 'الكمية لازم تكون أكبر من صفر');
    return { variant_id: l.variant_id, qty };
  });
  const at = input.at_time || '10:00';
  const when = await nextAsk(c, ctx.timezone, input.weekday, at);
  const args = [ctx.tenantId, input.customer_id, input.branch_id, input.name ?? null, input.type || 'delivery',
    input.address_id ?? null, JSON.stringify(lines), input.weekday, at, when];
  const b = id
    ? await row<any>(c, `UPDATE recurring_baskets SET customer_id=$2, branch_id=$3, name=$4, type=$5, address_id=$6, lines=$7, weekday=$8, at_time=$9, next_ask_at=$10
        WHERE tenant_id=$1 AND id=$11 RETURNING *`, [...args, id])
    : await row<any>(c, `INSERT INTO recurring_baskets(tenant_id, customer_id, branch_id, name, type, address_id, lines, weekday, at_time, next_ask_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`, args);
  if (!b) throw errors.notFound('Basket');
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: id ? 'recurring.updated' : 'recurring.created', target: { type: 'recurring', id: b.id, label: cust.name }, after: { weekday: input.weekday, items: lines.length } });
  return b;
}

/** What the basket holds today, by name, so a message can show it and the app can fill a cart with it. */
export async function basketItems(c: PoolClient, tenantId: string, b: any): Promise<{ variant_id: string; qty: number; name: string; price: number }[]> {
  const lines: { variant_id: string; qty: number }[] = Array.isArray(b.lines) ? b.lines : JSON.parse(b.lines || '[]');
  if (!lines.length) return [];
  const r = await rows<any>(c, `
    SELECT v.id AS variant_id, coalesce(v.name, p.name) AS vname, p.name, v.price, v.status
      FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
     WHERE v.tenant_id=$1 AND v.id = ANY($2::uuid[])`, [tenantId, lines.map((l) => l.variant_id)]);
  return lines
    .map((l) => {
      const x = r.find((y) => y.variant_id === l.variant_id);
      return x && x.status === 'active' ? { variant_id: l.variant_id, qty: Number(l.qty), name: x.name, price: num(x.price) } : null;
    })
    .filter(Boolean) as any[];
}

/**
 * The weekly round of asking. Runs on the dispatcher's clock: every basket whose time has come gets one
 * message, and its next date moves on a week whether the customer answers or not — a reminder that keeps
 * repeating because nobody replied is nagging, not service.
 */
export async function askDueBaskets(c: PoolClient, ctx: BasketCtx): Promise<number> {
  const due = await rows<any>(c, `SELECT * FROM recurring_baskets WHERE tenant_id=$1 AND status='active' AND next_ask_at <= now() FOR UPDATE`, [ctx.tenantId]);
  let sent = 0;
  for (const b of due) {
    const items = await basketItems(c, ctx.tenantId, b);
    if (items.length) {
      const link = `${publicUrlNow()}/s/${ctx.slug}/cart?basket=${b.id}`;
      const text = items.map((i) => `• ${i.name}${i.qty === 1 ? '' : ` ×${i.qty}`}`).join('\n');
      if (await askRecurringBasket(c, ctx.tenantId, b, link, text)) sent++;
    }
    const when = await nextAsk(c, ctx.timezone, b.weekday, String(b.at_time).slice(0, 5));
    await c.query(`UPDATE recurring_baskets SET last_asked_at=now(), next_ask_at=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, b.id, when]);
  }
  return sent;
}
