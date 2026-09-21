import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { num } from '../inventory/service';

/**
 * Wholesale: the same shelf, a different price for the people who buy by the carton.
 *
 * A price list is a named set of prices with a quantity step ("from 10 up, 18.50"). A customer is put on one
 * list and every screen that prices a basket for them — the till, the customer's app, the rep on the street —
 * asks this file what the price is. Nothing here is decided in a browser: the list is the store's own table.
 */

export type PriceListCtx = { id: string; code: string; name: string; discount_pct: number | null; min_order: number };
export type Buyer = {
  customerId: string | null;
  name: string | null;
  wholesale: boolean;
  list: PriceListCtx | null;
  tier: string | null;
};
export const NO_BUYER: Buyer = { customerId: null, name: null, wholesale: false, list: null, tier: null };

/** The buyer behind a basket: their tier (for tier-only offers) and the price list they are on. */
export async function buyerFor(c: PoolClient, tenantId: string, customerId: string | null | undefined, modules: Set<string>): Promise<Buyer> {
  if (!customerId) return NO_BUYER;
  const r = await row<any>(c, `
    SELECT cu.id, cu.name, cu.kind, cu.tier, pl.id AS list_id, pl.code AS list_code, pl.name AS list_name,
           pl.discount_pct, pl.min_order, pl.status AS list_status
      FROM customers cu
      LEFT JOIN price_lists pl ON pl.id = cu.price_list_id AND pl.tenant_id = cu.tenant_id
     WHERE cu.tenant_id=$1 AND cu.id=$2`, [tenantId, customerId]);
  if (!r) return NO_BUYER;
  const wholesale = modules.has('wholesale') && r.kind === 'wholesale';
  const live = modules.has('wholesale') && r.list_id && r.list_status === 'active';
  return {
    customerId: r.id,
    name: r.name,
    wholesale,
    list: live ? { id: r.list_id, code: r.list_code, name: r.list_name, discount_pct: r.discount_pct === null ? null : num(r.discount_pct), min_order: num(r.min_order) } : null,
    tier: r.tier || null,
  };
}

export type ListPrice = { min_qty: number; price: number };

/** The list's own prices for the variants in a basket; several rows per variant, one per quantity step. */
export async function listPrices(c: PoolClient, tenantId: string, listId: string, variantIds: string[]): Promise<Map<string, ListPrice[]>> {
  if (!variantIds.length) return new Map();
  const r = await rows<any>(c, `
    SELECT variant_id, min_qty, price FROM price_list_items
     WHERE tenant_id=$1 AND price_list_id=$2 AND variant_id = ANY($3::uuid[])
     ORDER BY variant_id, min_qty`, [tenantId, listId, variantIds]);
  const out = new Map<string, ListPrice[]>();
  for (const x of r) {
    const arr = out.get(x.variant_id) || [];
    arr.push({ min_qty: num(x.min_qty), price: num(x.price) });
    out.set(x.variant_id, arr);
  }
  return out;
}

/**
 * What one line costs this buyer: the list's own price for that quantity, else the list's blanket cut off the
 * retail price, else the item's wholesale price, else the retail price. The first rule that has an answer wins.
 */
export function buyerPrice(
  buyer: Buyer,
  retail: number,
  wholesalePrice: number | null,
  qty: number,
  steps: ListPrice[] | undefined,
): { price: number; source: 'retail' | 'list' | 'list_pct' | 'wholesale' } {
  if (buyer.list && steps?.length) {
    let best: ListPrice | null = null;
    for (const s of steps) if (qty + 1e-6 >= s.min_qty && (!best || s.min_qty > best.min_qty)) best = s;
    if (best) return { price: best.price, source: 'list' };
  }
  if (buyer.list && buyer.list.discount_pct) {
    return { price: Math.round(retail * (1 - buyer.list.discount_pct / 100) * 100) / 100, source: 'list_pct' };
  }
  if (buyer.wholesale && wholesalePrice !== null && wholesalePrice > 0) return { price: wholesalePrice, source: 'wholesale' };
  return { price: retail, source: 'retail' };
}
