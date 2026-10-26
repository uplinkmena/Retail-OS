import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor, auditIn } from '../../platform/audit';
import { num, type InvSettings } from '../inventory/service';
import { m2 } from '../pos/service';
import { PosCtx, completeSale, type PaymentIn } from '../pos/sales';
import { nextCounter } from '../catalog/service';
import { unitDef } from '../../catalog/units';
import { takeIngredient } from '../restaurant/recipes';
import { serviceVariant } from '../booking/money';
import { queueMessage, storeInfo, money } from '../messaging/service';

/**
 * The perfume shop. A mix is a scent's oil at a strength, a little fixative, alcohol for the rest, in a bottle of
 * a chosen size. Its price is the shop's grid (size × strength) with the scent's own surcharge; its cost is
 * what the oil, alcohol, fixative and bottle cost as they leave the stock. Every customer's mixes are kept.
 */

export type PerfumeCtx = { tenantId: string; actor: Actor; userId: string | null; userLabel: string; timezone: string; settings: PerfumeSettings; inv: InvSettings };
export type PerfumeSettings = { alcohol_variant_id: string | null; fixative_variant_id: string | null; fixative_per_100: number; refill_discount_pct: number; round_to: number };
export const PERFUME_DEFAULTS: PerfumeSettings = { alcohol_variant_id: null, fixative_variant_id: null, fixative_per_100: 2, refill_discount_pct: 15, round_to: 5 };
export function perfumeSettings(settings: any): PerfumeSettings {
  const e = settings?.perfume || {};
  const out: any = { ...PERFUME_DEFAULTS };
  for (const k of Object.keys(PERFUME_DEFAULTS) as (keyof PerfumeSettings)[]) if (e[k] !== undefined) out[k] = e[k];
  return out;
}
export const FAMILIES = ['خشبي', 'فواح', 'فريش', 'شرقي', 'زهري', 'حلو', 'عودي'];

/* ------------------------------------------------------------------ the stock items a mix is made of */

async function unitId(c: PoolClient, tenantId: string, code: string): Promise<string> {
  const u = unitDef(code)!;
  await c.query(`INSERT INTO units(tenant_id, code, name, name_en, symbol, kind, allows_decimal, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,90) ON CONFLICT (tenant_id, lower(code)) DO NOTHING`,
    [tenantId, u.code, u.ar, u.en, u.symbol, u.kind, u.decimal]);
  return (await row<any>(c, `SELECT id FROM units WHERE tenant_id=$1 AND lower(code)=lower($2)`, [tenantId, code]))!.id;
}
async function categoryId(c: PoolClient, tenantId: string, name: string): Promise<string> {
  const had = await row<any>(c, `SELECT id FROM categories WHERE tenant_id=$1 AND name=$2`, [tenantId, name]);
  if (had) return had.id;
  return (await row<any>(c, `INSERT INTO categories(tenant_id, name, sort) VALUES ($1,$2,90) RETURNING id`, [tenantId, name]))!.id;
}
/** A stocked raw material — an oil, the alcohol, a bottle — created once and found again by name. */
export async function stockItem(c: PoolClient, tenantId: string, name: string, unit: 'ml' | 'piece', category: string, cost = 0): Promise<string> {
  const had = await row<any>(c, `SELECT v.id FROM products p JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id WHERE p.tenant_id=$1 AND p.name=$2 AND p.status<>'archived' LIMIT 1`, [tenantId, name]);
  if (had) return had.id;
  const p = await row<any>(c, `INSERT INTO products(tenant_id, kind, name, base_unit_id, category_id, track_inventory, status) VALUES ($1,'product',$2,$3,$4,true,'active') RETURNING id`,
    [tenantId, name, await unitId(c, tenantId, unit), await categoryId(c, tenantId, category)]);
  return (await row<any>(c, `INSERT INTO product_variants(tenant_id, product_id, price, cost, is_default) VALUES ($1,$2,0,$3,true) RETURNING id`, [tenantId, p!.id, cost]))!.id;
}

/**
 * A perfume shop opens ready: three strengths, four sizes with a price grid and their bottles, the alcohol and
 * the fixative as stock items. Only the scents are the shop's own to add.
 */
export async function ensureSetup(c: PoolClient, tenantId: string, settings: any): Promise<PerfumeSettings> {
  if (!(await row(c, `SELECT 1 FROM perfume_levels WHERE tenant_id=$1`, [tenantId]))) {
    for (const [i, [name, pct]] of ([['عادي', 20], ['مركّز', 30], ['إكسترا', 40]] as const).entries())
      await c.query(`INSERT INTO perfume_levels (tenant_id, name, oil_pct, sort) VALUES ($1,$2,$3,$4)`, [tenantId, name, pct, i]);
  }
  if (!(await row(c, `SELECT 1 FROM perfume_sizes WHERE tenant_id=$1`, [tenantId]))) {
    const levels = await rows<any>(c, `SELECT id FROM perfume_levels WHERE tenant_id=$1 ORDER BY sort`, [tenantId]);
    const grid: [number, number[]][] = [[15, [60, 80, 100]], [30, [100, 140, 180]], [50, [150, 210, 270]], [100, [250, 350, 450]]];
    for (const [i, [ml, prices]] of grid.entries()) {
      const bottle = await stockItem(c, tenantId, `إزازة ${ml} مل`, 'piece', 'إزايز وعلب');
      await c.query(`INSERT INTO perfume_sizes (tenant_id, ml, name, bottle_variant_id, prices, sort) VALUES ($1,$2,$3,$4,$5,$6)`,
        [tenantId, ml, `${ml} مل`, bottle, JSON.stringify(Object.fromEntries(levels.map((l, j) => [l.id, prices[j] ?? prices[prices.length - 1]]))), i]);
    }
  }
  const s = perfumeSettings(settings);
  if (!s.alcohol_variant_id || !s.fixative_variant_id) {
    s.alcohol_variant_id ||= await stockItem(c, tenantId, 'كحول عطور', 'ml', 'خامات التركيب');
    s.fixative_variant_id ||= await stockItem(c, tenantId, 'مثبت عطور', 'ml', 'خامات التركيب');
    await c.query(`UPDATE tenants SET settings = jsonb_set(coalesce(settings,'{}'::jsonb), '{perfume}', $2::jsonb, true) WHERE id=$1`, [tenantId, JSON.stringify(s)]);
  }
  return s;
}

/* ------------------------------------------------------------------ the price and the formula */

export type MixIn = { scent_id: string; size_id: string; level_id: string; refill?: boolean };

const roundTo = (v: number, step: number) => (step > 0 ? Math.round(v / step) * step : m2(v));

/** What a mix costs the customer and what goes into it, by the millilitre. */
export async function quoteMix(c: PoolClient, ctx: { tenantId: string; settings: PerfumeSettings }, m: MixIn): Promise<any> {
  const sc = await row<any>(c, `SELECT * FROM perfume_scents WHERE tenant_id=$1 AND id=$2 AND status='active'`, [ctx.tenantId, m.scent_id]);
  if (!sc) throw errors.notFound('Scent');
  const sz = await row<any>(c, `SELECT * FROM perfume_sizes WHERE tenant_id=$1 AND id=$2 AND status='active'`, [ctx.tenantId, m.size_id]);
  if (!sz) throw errors.notFound('Size');
  const lv = await row<any>(c, `SELECT * FROM perfume_levels WHERE tenant_id=$1 AND id=$2 AND status='active'`, [ctx.tenantId, m.level_id]);
  if (!lv) throw errors.notFound('Strength');
  const base = sz.prices?.[lv.id];
  if (base == null) throw errors.validation('No price', `مفيش سعر لـ ${sz.name} ${lv.name} — حطه من الإعداد`);
  let price = num(base) * (1 + num(sc.premium_pct) / 100);
  if (m.refill) price *= 1 - ctx.settings.refill_discount_pct / 100;
  price = roundTo(price, ctx.settings.round_to);
  const ml = num(sz.ml);
  const oil = m2((ml * num(lv.oil_pct)) / 100);
  const fix = ctx.settings.fixative_variant_id ? m2((ml * ctx.settings.fixative_per_100) / 100) : 0;
  const alcohol = m2(Math.max(0, ml - oil - fix));
  return { scent: { id: sc.id, name: sc.name, inspired_by: sc.inspired_by, oil_variant_id: sc.oil_variant_id }, size: { id: sz.id, name: sz.name, ml, bottle_variant_id: sz.bottle_variant_id },
    level: { id: lv.id, name: lv.name, oil_pct: num(lv.oil_pct) }, refill: !!m.refill, price, oil_ml: oil, fixative_ml: fix, alcohol_ml: alcohol,
    label: `${sc.name} — ${sz.name} ${lv.name}${m.refill ? ' (تعبئة)' : ''}` };
}

/* ------------------------------------------------------------------ the sale */

/**
 * Mixes sold at the counter on one invoice: each mix a line at its own price; its oil, alcohol, fixative and
 * bottle leave the stock against that invoice; each line carries what its ingredients cost; each mix is kept
 * against the customer. An app request being made is marked made.
 */
export async function sellMixes(c: PoolClient, ctx: PerfumeCtx, pos: PosCtx, input: { items: (MixIn & { request_id?: string | null; notes?: string | null })[]; customer_id?: string | null; customer_label?: string | null; phone?: string | null; payments: PaymentIn[] }): Promise<any> {
  if (!input.items.length) throw errors.validation('Add a mix', 'ضيف تركيبة واحدة على الأقل');
  const quotes = [] as any[];
  for (const it of input.items) quotes.push(await quoteMix(c, ctx, it));
  const variant = await serviceVariant(c, ctx.tenantId, '__perfume_mix', 'عطر تركيب');
  const till: PosCtx = { ...pos, pos: { ...pos.pos, price_override: true }, can: (p: string) => (p === 'pos.price_override' ? true : pos.can(p)) } as any;
  const sale = await completeSale(c, till, { lines: quotes.map((q) => ({ variant_id: variant, qty: 1, unit_price: q.price, note: q.label })), customer_id: input.customer_id ?? null, payments: input.payments, note: null } as any);
  const lines = await rows<any>(c, `SELECT id FROM sale_lines WHERE tenant_id=$1 AND sale_id=$2 ORDER BY sort`, [ctx.tenantId, sale.id]);
  const doc = { type: 'sale' as const, id: sale.id, code: sale.code };
  const mctx = { tenantId: ctx.tenantId, actor: ctx.actor, inv: ctx.inv };
  const take = async (variantId: string | null, qty: number, note: string) => {
    if (!variantId || qty <= 0) return 0;
    const v = await row<any>(c, `SELECT product_id, cost FROM product_variants WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, variantId]);
    if (!v) return 0;
    return takeIngredient(c, mctx, pos.warehouseId, { ingredient_variant_id: variantId, product_id: v.product_id, cost: num(v.cost) }, qty, doc, note);
  };
  let totalCost = 0; const made: any[] = [];
  for (const [i, q] of quotes.entries()) {
    const it = input.items[i];
    const why = `تركيب ${sale.code}: ${q.label}`;
    const cost = (await take(q.scent.oil_variant_id, q.oil_ml, why)) + (await take(ctx.settings.alcohol_variant_id, q.alcohol_ml, why))
      + (await take(ctx.settings.fixative_variant_id, q.fixative_ml, why)) + (q.refill ? 0 : await take(q.size.bottle_variant_id, 1, why));
    totalCost += cost;
    if (lines[i]) await c.query(`UPDATE sale_lines SET unit_cost=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, lines[i].id, m2(cost)]);
    const vals = { branch: pos.branchId, customer: input.customer_id ?? null, label: input.customer_label ?? null, phone: input.phone ?? null };
    let mix: any = null;
    if (it.request_id) mix = await row<any>(c, `UPDATE perfume_mixes SET status='made', branch_id=$3, scent_id=$4, scent_name=$5, size_id=$6, size_ml=$7, level_id=$8, level_name=$9, oil_ml=$10, alcohol_ml=$11,
        fixative_ml=$12, refill=$13, price=$14, cost=$15, sale_id=$16, notes=coalesce($17, notes), made_by=$18 WHERE tenant_id=$1 AND id=$2 AND status='request' RETURNING *`,
      [ctx.tenantId, it.request_id, vals.branch, q.scent.id, q.scent.name, q.size.id, q.size.ml, q.level.id, q.level.name, q.oil_ml, q.alcohol_ml, q.fixative_ml, q.refill, q.price, cost, sale.id, it.notes ?? null, ctx.userLabel]);
    if (!mix) {
      const code = `P-${String(await nextCounter(c, ctx.tenantId, 'perfume_mix')).padStart(5, '0')}`;
      mix = await row<any>(c, `INSERT INTO perfume_mixes (tenant_id, code, branch_id, customer_id, customer_label, phone, scent_id, scent_name, size_id, size_ml, level_id, level_name, oil_ml, alcohol_ml, fixative_ml, refill, price, cost, sale_id, notes, made_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING *`,
        [ctx.tenantId, code, vals.branch, vals.customer, vals.label, vals.phone, q.scent.id, q.scent.name, q.size.id, q.size.ml, q.level.id, q.level.name, q.oil_ml, q.alcohol_ml, q.fixative_ml, q.refill, q.price, cost, sale.id, it.notes ?? null, ctx.userLabel]);
    } else if (mix.customer_id) await tellReady(c, ctx, mix);
    made.push(mix);
  }
  await c.query(`UPDATE sales SET cost_total=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, sale.id, m2(totalCost)]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'perfume.sold', target: { type: 'sale', id: sale.id, label: sale.code }, after: { mixes: made.length, total: num(sale.total), cost: m2(totalCost) } });
  return { sale, mixes: made, cost: m2(totalCost) };
}

async function tellReady(c: PoolClient, ctx: { tenantId: string }, mix: any): Promise<void> {
  const store = await storeInfo(c, ctx.tenantId);
  if (!store?.whatsapp) return;
  await queueMessage(c, ctx.tenantId, { event: 'perfume_ready', customerId: mix.customer_id, phone: null, label: mix.customer_label,
    vars: { customer: mix.customer_label || '', mix: `${mix.scent_name} — ${num(mix.size_ml)} مل ${mix.level_name}`, total: money(mix.price), code: mix.code },
    docType: 'perfume_mix', docId: mix.id, docCode: mix.code, dedupeKey: `perfume_ready:${mix.id}` }, store).catch(() => undefined);
}

/** A customer's mixes, newest first — «زي آخر مرة» is one tap. */
export async function history(c: PoolClient, tenantId: string, customerId: string, limit = 20): Promise<any[]> {
  return (await rows<any>(c, `SELECT id, code, status, scent_id, scent_name, size_id, size_ml, level_id, level_name, refill, price, created_at FROM perfume_mixes
     WHERE tenant_id=$1 AND customer_id=$2 AND status<>'cancelled' ORDER BY created_at DESC LIMIT $3`, [tenantId, customerId, limit])).map((m) => ({ ...m, price: num(m.price), size_ml: num(m.size_ml) }));
}
