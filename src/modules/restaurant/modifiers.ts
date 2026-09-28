import { PoolClient } from 'pg';
import { rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { num } from '../inventory/service';

/**
 * A dish is chosen, not just picked: a size, a sauce, «من غير بصل». The choices a product offers are groups
 * of options, each group with how many may be taken (a size: exactly one; extras: up to three), and every
 * option may change the price. The server is the only one who adds that up — a line arrives with option ids,
 * never with prices — and the chosen names become part of the line's name, so a receipt, a kitchen ticket and
 * a return all read «برجر (دبل، زيادة جبنة)» without knowing modifiers exist.
 */

export type ModOption = { id: string; group_id: string; name: string; price_delta: number; is_default: boolean };
export type ModGroup = { id: string; name: string; min_select: number; max_select: number; options: ModOption[] };
export type ChosenModifier = { id: string; group: string; name: string; price: number };

/** The groups each product offers, with their live options. */
export async function modifierRules(c: PoolClient, tenantId: string, productIds: string[]): Promise<Map<string, ModGroup[]>> {
  const out = new Map<string, ModGroup[]>();
  if (!productIds.length) return out;
  const links = await rows<any>(c, `SELECT pmg.product_id, g.id, g.name, g.min_select, g.max_select FROM product_modifier_groups pmg
      JOIN modifier_groups g ON g.id = pmg.group_id AND g.tenant_id = pmg.tenant_id AND g.status = 'active'
     WHERE pmg.tenant_id=$1 AND pmg.product_id = ANY($2::uuid[]) ORDER BY pmg.sort, g.sort, g.name`, [tenantId, productIds]);
  if (!links.length) return out;
  const opts = await rows<any>(c, `SELECT id, group_id, name, price_delta, is_default FROM modifier_options
     WHERE tenant_id=$1 AND status='active' AND group_id = ANY($2::uuid[]) ORDER BY sort, name`, [tenantId, [...new Set(links.map((l) => l.id))]]);
  const byGroup = new Map<string, ModOption[]>();
  for (const o of opts) byGroup.set(o.group_id, [...(byGroup.get(o.group_id) || []), { id: o.id, group_id: o.group_id, name: o.name, price_delta: num(o.price_delta), is_default: !!o.is_default }]);
  for (const l of links) {
    out.set(l.product_id, [...(out.get(l.product_id) || []), { id: l.id, name: l.name, min_select: l.min_select, max_select: l.max_select, options: byGroup.get(l.id) || [] }]);
  }
  return out;
}

/**
 * Checks one line's choices against its product's groups and prices them. `strict` refuses a line that skips a
 * required group; a sale made offline or an order agreed earlier is priced leniently, because the choice was
 * already made where the customer stood.
 */
export function applyModifiers(groups: ModGroup[] | undefined, optionIds: string[] | undefined, itemName: string, strict: boolean): { delta: number; chosen: ChosenModifier[] } {
  const ids = [...new Set(optionIds || [])];
  if (!groups?.length) {
    if (ids.length) throw errors.validation('This item has no choices', `«${itemName}» مالوش اختيارات`);
    return { delta: 0, chosen: [] };
  }
  const chosen: ChosenModifier[] = [];
  const seen = new Set<string>();
  for (const g of groups) {
    const picked = g.options.filter((o) => ids.includes(o.id));
    if (picked.length > g.max_select) throw errors.validation('Too many choices', `«${itemName}»: «${g.name}» أقصاه ${g.max_select}`);
    if (strict && picked.length < g.min_select) throw errors.validation('A choice is missing', `«${itemName}»: اختار «${g.name}»`);
    for (const o of picked) { chosen.push({ id: o.id, group: g.name, name: o.name, price: o.price_delta }); seen.add(o.id); }
  }
  const stray = ids.find((id) => !seen.has(id));
  if (stray) throw errors.validation('A choice does not belong to this item', `«${itemName}»: فيه اختيار مش بتاعه`);
  return { delta: Math.round(chosen.reduce((n, m) => n + m.price, 0) * 100) / 100, chosen };
}

/** «برجر (دبل، زيادة جبنة)» — how a chosen dish reads everywhere after it is sold. */
export const withChoices = (name: string, chosen: ChosenModifier[]) => (chosen.length ? `${name} (${chosen.map((m) => m.name).join('، ')})` : name);
