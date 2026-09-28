import { PoolClient } from 'pg';
import { rows } from '../../platform/db';
import { Actor } from '../../platform/audit';
import { InvSettings, allocateFefo, applyMove, num, q4, variantInfo } from '../inventory/service';

/**
 * A dish is not on a shelf; its ingredients are. Selling a burger takes bread, meat and cheese off the stock
 * of the kitchen's warehouse, and what those cost is what the burger cost — so the invoice's margin is the
 * real margin, not the price of a product nobody ever counted.
 *
 * Ingredients leave as `consume` moves tied to the sale, so a voided sale can put back exactly what it took.
 * The kitchen is allowed to go below zero: a cook does not stop a plate because last night's count was off,
 * and the count that follows is where the difference shows.
 */

export type RecipeLine = { ingredient_variant_id: string; product_id: string; name: string; qty: number; unit: string | null; cost: number | null; track_inventory: boolean };

/** Recipe lines for dishes and for the options chosen on them, keyed by product id / option id. */
export async function recipesFor(c: PoolClient, tenantId: string, productIds: string[], optionIds: string[]): Promise<{ byProduct: Map<string, RecipeLine[]>; byOption: Map<string, RecipeLine[]> }> {
  const byProduct = new Map<string, RecipeLine[]>(); const byOption = new Map<string, RecipeLine[]>();
  if (!productIds.length && !optionIds.length) return { byProduct, byOption };
  const list = await rows<any>(c, `
    SELECT r.product_id AS dish_id, r.option_id, r.ingredient_variant_id, r.qty, v.product_id, v.cost, p.name, u.symbol AS unit, p.track_inventory
      FROM recipe_lines r JOIN product_variants v ON v.id = r.ingredient_variant_id AND v.tenant_id = r.tenant_id
      JOIN products p ON p.id = v.product_id AND p.tenant_id = v.tenant_id LEFT JOIN units u ON u.id = p.base_unit_id AND u.tenant_id = p.tenant_id
     WHERE r.tenant_id=$1 AND (r.product_id = ANY($2::uuid[]) OR r.option_id = ANY($3::uuid[])) ORDER BY r.sort`, [tenantId, productIds, optionIds]);
  for (const r of list) {
    const line: RecipeLine = { ingredient_variant_id: r.ingredient_variant_id, product_id: r.product_id, name: r.name, qty: num(r.qty), unit: r.unit, cost: r.cost === null ? null : num(r.cost), track_inventory: !!r.track_inventory };
    const map = r.dish_id ? byProduct : byOption; const key = r.dish_id || r.option_id;
    map.set(key, [...(map.get(key) || []), line]);
  }
  return { byProduct, byOption };
}

/** Takes one sold line's ingredients off the shelf and returns what they cost. */
export async function consumeRecipe(c: PoolClient, ctx: { tenantId: string; actor: Actor; inv: InvSettings; warehouseId: string },
  sale: { id: string; code: string }, line: { product_id: string; qty: number; name: string; modifiers?: { id: string }[] }): Promise<{ cost: number; used: number }> {
  const optionIds = (line.modifiers || []).map((m) => m.id);
  const { byProduct, byOption } = await recipesFor(c, ctx.tenantId, [line.product_id], optionIds);
  const parts = [...(byProduct.get(line.product_id) || []), ...optionIds.flatMap((id) => byOption.get(id) || [])];
  let cost = 0; let used = 0;
  for (const p of parts) {
    if (!p.track_inventory) { cost += (p.cost || 0) * p.qty * line.qty; continue; }
    cost += await takeIngredient(c, ctx, ctx.warehouseId, p, q4(p.qty * line.qty), { type: 'sale', id: sale.id, code: sale.code }, `مكوّن: ${line.name}`);
    used++;
  }
  return { cost, used };
}

/**
 * One ingredient out of the kitchen's warehouse, returning what it cost. An ingredient kept by expiry comes
 * from the lot that expires first when the lots cover it; a kitchen whose counts are behind still cooks, so
 * when they do not, it leaves unbatched and the next count shows the gap.
 */
export async function takeIngredient(c: PoolClient, ctx: { tenantId: string; actor: Actor; inv: InvSettings }, warehouseId: string,
  p: { ingredient_variant_id: string; product_id: string; cost: number | null }, qty: number, doc: { type: 'sale' | 'production'; id: string; code: string }, note: string): Promise<number> {
  const mctx = { tenantId: ctx.tenantId, actor: ctx.actor, settings: { ...ctx.inv, allow_negative: true } };
  const base = { warehouseId, variantId: p.ingredient_variant_id, productId: p.product_id, reason: 'consume' as const, docType: doc.type, docId: doc.id, docCode: doc.code, note };
  const v = (await variantInfo(c, ctx.tenantId, [p.ingredient_variant_id])).get(p.ingredient_variant_id);
  if (v?.track_expiry) {
    try {
      await c.query('SAVEPOINT fefo');
      let cost = 0;
      for (const a of await allocateFefo(c, ctx.tenantId, warehouseId, v, qty)) {
        const r = await applyMove(c, mctx, { ...base, qty: -a.qty, batchId: a.batchId });
        cost += a.qty * num(a.unitCost ?? r.unitCost ?? p.cost);
      }
      await c.query('RELEASE SAVEPOINT fefo');
      return cost;
    } catch { await c.query('ROLLBACK TO SAVEPOINT fefo'); }
  }
  const r = await applyMove(c, mctx, { ...base, qty: -qty });
  return qty * num(r.unitCost ?? p.cost);
}

/** A voided sale puts its ingredients back, exactly as they left. */
export async function returnIngredients(c: PoolClient, ctx: { tenantId: string; actor: Actor; inv: InvSettings }, sale: { id: string; code: string }): Promise<number> {
  const moves = await rows<any>(c, `SELECT warehouse_id, variant_id, product_id, qty, unit_cost FROM stock_moves WHERE tenant_id=$1 AND doc_type='sale' AND doc_id=$2 AND reason='consume'`, [ctx.tenantId, sale.id]);
  for (const m of moves) {
    await applyMove(c, { tenantId: ctx.tenantId, actor: ctx.actor, settings: ctx.inv }, {
      warehouseId: m.warehouse_id, variantId: m.variant_id, productId: m.product_id, qty: -num(m.qty), unitCost: m.unit_cost === null ? null : num(m.unit_cost),
      reason: 'sale_return', docType: 'sale', docId: sale.id, docCode: sale.code, note: `رجوع مكوّن — إلغاء ${sale.code}`,
    });
  }
  return moves.length;
}

/** What one plate costs today, from its recipe at the ingredients' current average cost. */
export async function dishCosts(c: PoolClient, tenantId: string): Promise<{ product_id: string; name: string; price: number; cost: number; lines: number }[]> {
  const list = await rows<any>(c, `
    SELECT p.id AS product_id, p.name, dv.price, count(r.id)::int AS lines, coalesce(sum(r.qty * coalesce(iv.cost, 0)), 0) AS cost
      FROM products p JOIN product_variants dv ON dv.product_id = p.id AND dv.tenant_id = p.tenant_id AND dv.is_default
      JOIN recipe_lines r ON r.product_id = p.id AND r.tenant_id = p.tenant_id
      JOIN product_variants iv ON iv.id = r.ingredient_variant_id AND iv.tenant_id = r.tenant_id
     WHERE p.tenant_id=$1 AND p.status='active' GROUP BY p.id, p.name, dv.price ORDER BY p.name`, [tenantId]);
  return list.map((r) => ({ product_id: r.product_id, name: r.name, price: num(r.price), cost: Math.round(num(r.cost) * 100) / 100, lines: r.lines }));
}
