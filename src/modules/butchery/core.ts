import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor, auditIn } from '../../platform/audit';
import { applyMove, invSettings, num, q4 } from '../inventory/service';
import { createAdjustment, postAdjustment } from '../inventory/documents';
import { nextCounter, writeProduct } from '../catalog/service';

/**
 * The butcher (docs/BUTCHER.md): a carcass cut into what is sold, each cut carrying its share of the cost; the prices of the
 * day, each change kept; tonight's waste written off. The till sells by the kilo as any weighed item does (the scale, its
 * labels, and the prep services as «اختيارات» priced per kilo).
 */

export type BtCtx = { tenantId: string; actor: Actor; userId: string | null; userLabel: string; timezone: string; settings: any; modules: Set<string> };
export type Kind = 'beef' | 'lamb' | 'poultry' | 'fish' | 'other';
export const KINDS: { key: Kind; ar: string }[] = [
  { key: 'beef', ar: 'لحمة بلدي' }, { key: 'lamb', ar: 'ضاني' }, { key: 'poultry', ar: 'فراخ وطيور' }, { key: 'fish', ar: 'سمك وسي فود' }, { key: 'other', ar: 'تانية' },
];

/**
 * «ابدأ بقايمة جاهزة»: the cuts an Egyptian butcher sells, with their usual share of the carcass (what a plan pre-fills; the
 * butcher weighs the real thing). A cut with no share is sold but not cut from this carcass (a whole bird, a fillet).
 */
export const STARTER: Record<Exclude<Kind, 'other'>, { category: string; plan: string | null; prep: string; cuts: [string, number][] }> = {
  beef: { category: 'لحمة بلدي', plan: 'عجل بلدي', prep: 'تجهيز اللحمة',
    cuts: [['كندوز', 18], ['بفتيك', 8], ['موزة', 7], ['فخدة', 14], ['ريش بتلو', 6], ['عرق فلتو', 2], ['لحمة مفرومة', 15], ['كبدة', 2], ['عكاوي', 3], ['عظم ودهن', 18]] },
  lamb: { category: 'ضاني', plan: 'خروف', prep: 'تجهيز اللحمة',
    cuts: [['رقبة ضاني', 10], ['ريش ضاني', 12], ['فخدة ضاني', 22], ['كتف ضاني', 18], ['ضاني مفروم', 10], ['كبدة ضاني', 3], ['عظم ودهن ضاني', 18]] },
  poultry: { category: 'فراخ وطيور', plan: 'فراخ بيضا', prep: 'تجهيز الفراخ',
    cuts: [['صدور فراخ', 30], ['أوراك فراخ', 32], ['أجنحة', 10], ['كبد وقوانص', 6], ['هياكل', 15], ['فرخة كاملة متنضفة', 0], ['فيليه صدور', 0]] },
  fish: { category: 'سمك', plan: null, prep: 'تنضيف السمك',
    cuts: [['بلطي', 0], ['بوري', 0], ['قاروص', 0], ['دنيس', 0], ['جمبري', 0], ['كابوريا', 0], ['سبيط', 0], ['فيليه بلطي', 0]] },
};
/** The prep services, priced per kilo (a modifier's price is added to the kilo price). The shop changes them in «الإعداد». */
export const PREP: Record<string, { name: string; delta: number; def?: boolean }[]> = {
  'تجهيز اللحمة': [{ name: 'زي ما هي', delta: 0, def: true }, { name: 'مكعبات', delta: 0 }, { name: 'شرايح', delta: 0 }, { name: 'مفرومة', delta: 10 }, { name: 'تتبيل', delta: 15 }],
  'تجهيز الفراخ': [{ name: 'كاملة', delta: 0, def: true }, { name: 'تقطيع 4', delta: 0 }, { name: 'تقطيع 8', delta: 0 }, { name: 'تتبيل شيش', delta: 20 }],
  'تنضيف السمك': [{ name: 'من غير تنضيف', delta: 0, def: true }, { name: 'تنضيف', delta: 10 }, { name: 'فيليه', delta: 25 }, { name: 'تحمير', delta: 30 }, { name: 'شوي', delta: 35 }, { name: 'صينية', delta: 40 }],
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

export type OutIn = { variant_id: string; weight: number; price: number; name?: string };
export type OutRow = { variant_id: string; name: string; weight: number; price: number; value: number; cost: number; cost_kg: number };
/**
 * Shares the carcass cost among the cuts by what each sells for (its weight at today's kilo price), so a kilo of كندوز carries
 * more than a kilo of bone; a cut that sells for nothing (bone given away) carries nothing. If nothing has a price yet, by weight.
 * The cents left by rounding go to the dearest cut, so the shares always add up to the cost exactly.
 */
export function allocate(cost: number, outs: OutIn[]): OutRow[] {
  const valued = outs.map((o) => ({ ...o, name: o.name || '', weight: r3(o.weight), price: r2(o.price), value: r2(o.weight * o.price) }));
  const total = valued.reduce((s, o) => s + o.value, 0);
  const totalW = valued.reduce((s, o) => s + o.weight, 0);
  const res = valued.map((o) => {
    const share = total > 0 ? o.value / total : totalW > 0 ? o.weight / totalW : 0;
    return { ...o, cost: r2(cost * share), cost_kg: 0 };
  });
  const diff = r2(cost - res.reduce((s, o) => s + o.cost, 0));
  if (diff && res.length) { const top = res.reduce((a, b) => (b.value > a.value || (total === 0 && b.weight > a.weight) ? b : a)); top.cost = r2(top.cost + diff); }
  for (const o of res) o.cost_kg = o.weight > 0 ? Math.round((o.cost / o.weight) * 10000) / 10000 : 0;
  return res;
}

async function variantNames(c: PoolClient, tenantId: string, ids: string[]): Promise<Map<string, any>> {
  const list = await rows<any>(c, `SELECT v.id, v.price, v.product_id, p.name || coalesce(' — ' || nullif(v.name, ''), '') AS name, p.track_inventory
      FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id WHERE v.tenant_id=$1 AND v.id = ANY($2::uuid[])`, [tenantId, ids]);
  return new Map(list.map((x) => [x.id, x]));
}

export async function mainWarehouse(c: PoolClient, tenantId: string, branchId: string | null): Promise<string> {
  const w = await row<any>(c, `SELECT id FROM warehouses WHERE tenant_id=$1 AND status='active' AND ($2::uuid IS NULL OR branch_id=$2 OR branch_id IS NULL)
      ORDER BY coalesce(branch_id = $2, false) DESC, is_default DESC, created_at LIMIT 1`, [tenantId, branchId]);
  if (!w) throw errors.state('No warehouse', 'مفيش مخزن. ضيف مخزن من صفحة الفروع');
  return w.id;
}

/* ---------------------------------------------------------------- the breakdown (التشفية) */

export async function createBreakdown(c: PoolClient, ctx: BtCtx, b: {
  branch_id: string | null; plan_id?: string | null; source: string; supplier_id?: string | null; input_variant_id?: string | null; heads?: number;
  weight: number; cost?: number | null; outputs: { variant_id: string; weight: number }[]; notes?: string | null;
}): Promise<any> {
  const outs = b.outputs.filter((o) => o.weight > 0);
  if (!outs.length) throw errors.validation('Weigh at least one cut', 'اكتب وزن قطعية واحدة على الأقل');
  if (new Set(outs.map((o) => o.variant_id)).size !== outs.length) throw errors.validation('A cut twice', 'فيه قطعية مكتوبة مرتين');
  const weight = r3(b.weight);
  const cutWeight = r3(outs.reduce((s, o) => s + o.weight, 0));
  if (cutWeight > weight + 0.0005) throw errors.validation('The cuts weigh more than what came in', `القطعيات وزنها ${cutWeight} كيلو، أكتر من اللي دخل (${weight} كيلو). راجع الأوزان`);
  const warehouseId = await mainWarehouse(c, ctx.tenantId, b.branch_id);
  const ictx = { tenantId: ctx.tenantId, actor: ctx.actor, settings: invSettings(ctx.settings) };
  const code = `TSH-${String(await nextCounter(c, ctx.tenantId, 'bt_breakdown')).padStart(5, '0')}`;

  // the carcass bought into stock first: its kilos leave the shelf at what they cost; otherwise the butcher says what it cost
  let cost = b.cost ?? null;
  let input: any = null;
  if (b.input_variant_id) {
    input = (await variantNames(c, ctx.tenantId, [b.input_variant_id])).get(b.input_variant_id);
    if (!input) throw errors.notFound('Carcass');
    if (outs.some((o) => o.variant_id === b.input_variant_id)) throw errors.validation('The carcass cannot be one of its cuts', 'الذبيحة نفسها مش قطعية منها');
  } else if (cost == null) throw errors.validation('Say what it cost', 'اكتب الذبيحة دي اتشترت بكام');

  const names = await variantNames(c, ctx.tenantId, outs.map((o) => o.variant_id));
  for (const o of outs) if (!names.get(o.variant_id)) throw errors.notFound('Cut');

  const id = (await row<any>(c, `SELECT gen_random_uuid() AS id`))!.id;
  if (input) {
    const mv = await applyMove(c, ictx, { warehouseId, variantId: input.id, productId: input.product_id, qty: -weight, reason: 'production', docType: 'production', docId: id, docCode: code, note: 'تشفية' });
    if (cost == null) cost = r2((mv.unitCost ?? 0) * weight);
  }
  const rowsOut = allocate(cost!, outs.map((o) => ({ variant_id: o.variant_id, weight: o.weight, price: num(names.get(o.variant_id).price), name: names.get(o.variant_id).name })));
  for (const o of rowsOut) {
    const v = names.get(o.variant_id);
    if (!v.track_inventory) continue;
    await applyMove(c, ictx, { warehouseId, variantId: o.variant_id, productId: v.product_id, qty: o.weight, unitCost: o.cost_kg, reason: 'production', docType: 'production', docId: id, docCode: code, note: 'تشفية' });
  }
  const value = r2(rowsOut.reduce((s, o) => s + o.value, 0));
  const waste = r3(weight - cutWeight);
  const yieldPct = Math.round((cutWeight / weight) * 10000) / 100;
  const out = await row<any>(c, `INSERT INTO bt_breakdowns (id, tenant_id, code, branch_id, warehouse_id, plan_id, source, supplier_id, input_variant_id, heads, weight, cost, outputs, cut_weight, waste_weight, yield_pct, value, notes, created_by, by_label)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) RETURNING *`,
    [id, ctx.tenantId, code, b.branch_id, warehouseId, b.plan_id ?? null, b.source, b.supplier_id ?? null, b.input_variant_id ?? null, b.heads ?? 1, weight, cost, JSON.stringify(rowsOut), cutWeight, waste, yieldPct, value, b.notes ?? null, ctx.userId, ctx.userLabel]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'butchery.breakdown', target: { type: 'bt_breakdown', id, label: code }, after: { source: b.source, weight, cost, cuts: rowsOut.length } });
  return breakdownOut(out);
}

/** Undo a breakdown typed wrong: the cuts leave the shelf again and the carcass comes back. Refused once its cuts were sold. */
export async function voidBreakdown(c: PoolClient, ctx: BtCtx, id: string, reason: string): Promise<any> {
  const bd = await row<any>(c, `SELECT * FROM bt_breakdowns WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, id]);
  if (!bd) throw errors.notFound('Breakdown');
  if (bd.status !== 'posted') throw errors.state('Already voided', 'التشفية دي اتلغت قبل كده');
  const ictx = { tenantId: ctx.tenantId, actor: ctx.actor, settings: { ...invSettings(ctx.settings), allow_negative: false } };
  const names = await variantNames(c, ctx.tenantId, [...bd.outputs.map((o: any) => o.variant_id), ...(bd.input_variant_id ? [bd.input_variant_id] : [])]);
  for (const o of bd.outputs) {
    const v = names.get(o.variant_id);
    if (!v?.track_inventory) continue;
    try {
      await applyMove(c, ictx, { warehouseId: bd.warehouse_id, variantId: o.variant_id, productId: v.product_id, qty: -num(o.weight), reason: 'production', docType: 'production', docId: bd.id, docCode: bd.code, note: 'إلغاء تشفية' });
    } catch (e: any) {
      if (e?.code === 'invalid_state' || /stock/i.test(e?.message || '')) throw errors.state('Its cuts were sold', `اتباع من «${o.name}» من التشفية دي، فمش هينفع تتلغي. سجّل الفرق بتسوية مخزن`);
      throw e;
    }
  }
  if (bd.input_variant_id) {
    const v = names.get(bd.input_variant_id);
    await applyMove(c, ictx, { warehouseId: bd.warehouse_id, variantId: v.id, productId: v.product_id, qty: num(bd.weight), unitCost: num(bd.weight) > 0 ? num(bd.cost) / num(bd.weight) : null, reason: 'production', docType: 'production', docId: bd.id, docCode: bd.code, note: 'إلغاء تشفية' });
  }
  const out = await row<any>(c, `UPDATE bt_breakdowns SET status='void', void_reason=$3, voided_at=now() WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, reason]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'butchery.breakdown_void', target: { type: 'bt_breakdown', id, label: bd.code }, after: { reason } });
  return breakdownOut(out);
}

export const breakdownOut = (b: any) => b && ({
  ...b, weight: num(b.weight), cost: num(b.cost), cut_weight: num(b.cut_weight), waste_weight: num(b.waste_weight), yield_pct: num(b.yield_pct), value: num(b.value),
  margin: r2(num(b.value) - num(b.cost)), cost_kg: num(b.weight) > 0 ? r2(num(b.cost) / num(b.weight)) : 0,
  outputs: (b.outputs || []).map((o: any) => ({ ...o, weight: num(o.weight), price: num(o.price), value: num(o.value), cost: num(o.cost), cost_kg: num(o.cost_kg), margin_pct: num(o.price) > 0 ? Math.round(((num(o.price) - num(o.cost_kg)) / num(o.price)) * 1000) / 10 : null })),
});

/* ---------------------------------------------------------------- the prices of the day */

/**
 * What the shop sells by the kilo (and anything in a category the butcher prices daily), each with its price, what a kilo costs
 * now (the running average), the stock, and when the price last changed.
 */
export async function priceList(c: PoolClient, tenantId: string, opts: { all?: boolean } = {}): Promise<any[]> {
  const list = await rows<any>(c, `SELECT v.id AS variant_id, p.id AS product_id, p.name || coalesce(' — ' || nullif(v.name, ''), '') AS name, v.price, cat.name AS category, cat.sort AS cat_sort, u.symbol AS unit,
        (SELECT round(sum(sl.on_hand), 3) FROM stock_levels sl WHERE sl.tenant_id=v.tenant_id AND sl.variant_id=v.id) AS on_hand,
        (SELECT max(sl.avg_cost) FROM stock_levels sl WHERE sl.tenant_id=v.tenant_id AND sl.variant_id=v.id AND sl.on_hand > 0) AS cost_kg,
        (SELECT row_to_json(x) FROM (SELECT bp.old_price, bp.new_price, bp.at FROM bt_prices bp WHERE bp.tenant_id=v.tenant_id AND bp.variant_id=v.id ORDER BY bp.at DESC, bp.id DESC LIMIT 1) x) AS last
      FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
      JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id
      LEFT JOIN categories cat ON cat.id=p.category_id AND cat.tenant_id=p.tenant_id
     WHERE v.tenant_id=$1 AND p.status='active' AND p.kind='product' AND coalesce(p.menu_hidden, false) = false AND ($2 OR p.sold_by_weight OR u.kind='weight')
     ORDER BY cat.sort NULLS LAST, cat.name, p.name`, [tenantId, !!opts.all]);
  return list.map((x) => ({ ...x, price: num(x.price), on_hand: num(x.on_hand), cost_kg: x.cost_kg == null ? null : r2(num(x.cost_kg)),
    margin_pct: x.cost_kg != null && num(x.price) > 0 ? Math.round(((num(x.price) - num(x.cost_kg)) / num(x.price)) * 1000) / 10 : null,
    last: x.last ? { old_price: x.last.old_price == null ? null : num(x.last.old_price), new_price: num(x.last.new_price), at: x.last.at } : null }));
}

/** Today's prices in one go: only real changes are written, each kept in the price book. */
export async function setPrices(c: PoolClient, ctx: BtCtx, items: { variant_id: string; price: number }[]): Promise<{ changed: number }> {
  let changed = 0;
  for (const it of items) {
    const price = r2(it.price);
    const v = await row<any>(c, `SELECT v.id, v.price, p.name FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id WHERE v.tenant_id=$1 AND v.id=$2 FOR UPDATE OF v`, [ctx.tenantId, it.variant_id]);
    if (!v) throw errors.notFound('Product');
    if (num(v.price) === price) continue;
    await c.query(`UPDATE product_variants SET price=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, it.variant_id, price]);
    await c.query(`INSERT INTO bt_prices (tenant_id, variant_id, old_price, new_price, by_label) VALUES ($1,$2,$3,$4,$5)`, [ctx.tenantId, it.variant_id, num(v.price), price, ctx.userLabel]);
    changed++;
  }
  if (changed) await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'butchery.prices', target: { type: 'tenant', id: ctx.tenantId, label: 'أسعار النهارده' }, after: { changed } });
  return { changed };
}

/* ---------------------------------------------------------------- tonight's waste */

export async function recordWaste(c: PoolClient, ctx: BtCtx, b: { branch_id: string | null; items: { variant_id: string; qty: number }[]; reason?: string | null }): Promise<any> {
  const warehouseId = await mainWarehouse(c, ctx.tenantId, b.branch_id);
  const ictx = { tenantId: ctx.tenantId, actor: ctx.actor, settings: invSettings(ctx.settings) };
  const doc = await createAdjustment(c, ictx as any, { warehouse_id: warehouseId, kind: 'expired', reason: b.reason || 'هالك آخر اليوم', lines: b.items.map((i) => ({ variant_id: i.variant_id, qty: q4(i.qty) })), created_by: ctx.userId }, { modules: ctx.modules });
  await postAdjustment(c, ictx as any, doc.id, { modules: ctx.modules, userId: ctx.userId as string });
  return { id: doc.id, code: doc.code };
}

/* ---------------------------------------------------------------- «ابدأ بقايمة جاهزة» */

/**
 * The cuts of the kinds asked for, as products sold by the kilo (price 0 until the morning's prices are typed), each kind's
 * cutting plan, and its prep services attached. Safe to run twice: a cut, a plan or a group with that name is kept, not doubled.
 */
export async function starter(c: PoolClient, ctx: BtCtx, kinds: Exclude<Kind, 'other'>[]): Promise<{ products: number; plans: number; groups: number }> {
  const kg = await row<any>(c, `SELECT id FROM units WHERE tenant_id=$1 AND lower(code)='kg'`, [ctx.tenantId]);
  if (!kg) throw errors.state('No kilo unit', 'وحدة الكيلو مش موجودة');
  let products = 0, plans = 0, groups = 0;
  for (const k of kinds) {
    const st = STARTER[k];
    let cat = await row<any>(c, `SELECT id FROM categories WHERE tenant_id=$1 AND name=$2 AND status='active'`, [ctx.tenantId, st.category]);
    if (!cat) cat = await row<any>(c, `INSERT INTO categories (tenant_id, name, sort) VALUES ($1,$2,(SELECT coalesce(max(sort),0)+1 FROM categories WHERE tenant_id=$1)) RETURNING id`, [ctx.tenantId, st.category]);
    // the prep group of this kind (one group serves beef and lamb)
    let g = await row<any>(c, `SELECT id FROM modifier_groups WHERE tenant_id=$1 AND name=$2 AND status='active'`, [ctx.tenantId, st.prep]);
    if (!g && ctx.modules.has('modifiers')) {
      g = await row<any>(c, `INSERT INTO modifier_groups (tenant_id, name, min_select, max_select) VALUES ($1,$2,0,2) RETURNING id`, [ctx.tenantId, st.prep]);
      for (const [i, o] of PREP[st.prep].entries()) await c.query(`INSERT INTO modifier_options (tenant_id, group_id, name, price_delta, is_default, sort) VALUES ($1,$2,$3,$4,$5,$6)`, [ctx.tenantId, g!.id, o.name, o.delta, !!o.def, i]);
      groups++;
    }
    const lines: { variant_id: string; pct: number }[] = [];
    for (const [name, pct] of st.cuts) {
      let v = await row<any>(c, `SELECT v.id, p.id AS product_id FROM products p JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id AND v.is_default WHERE p.tenant_id=$1 AND p.name=$2 AND p.status<>'archived'`, [ctx.tenantId, name]);
      if (!v) {
        const pid = await writeProduct(c, { tenantId: ctx.tenantId, userId: ctx.userId || '', modules: ctx.modules, canPrice: true, canCost: true, settings: ctx.settings, actor: ctx.actor },
          { kind: 'product', name, category_id: cat!.id, base_unit_id: kg.id, track_inventory: true, sold_by_weight: true, track_expiry: false, serial_kind: 'none', status: 'active', variants: [{ price: 0 }] });
        v = await row<any>(c, `SELECT id, product_id FROM product_variants WHERE tenant_id=$1 AND product_id=$2 AND is_default`, [ctx.tenantId, pid]);
        products++;
      }
      if (g) await c.query(`INSERT INTO product_modifier_groups (tenant_id, product_id, group_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [ctx.tenantId, v!.product_id, g.id]);
      if (pct > 0) lines.push({ variant_id: v!.id, pct });
    }
    if (st.plan && lines.length && !(await row(c, `SELECT 1 FROM bt_plans WHERE tenant_id=$1 AND name=$2 AND status='active'`, [ctx.tenantId, st.plan]))) {
      await c.query(`INSERT INTO bt_plans (tenant_id, name, kind, lines) VALUES ($1,$2,$3,$4)`, [ctx.tenantId, st.plan, k, JSON.stringify(lines)]);
      plans++;
    }
  }
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'butchery.starter', target: { type: 'tenant', id: ctx.tenantId, label: kinds.join(',') }, after: { products, plans, groups } });
  return { products, plans, groups };
}

export async function plansOut(c: PoolClient, tenantId: string): Promise<any[]> {
  const ps = await rows<any>(c, `SELECT * FROM bt_plans WHERE tenant_id=$1 AND status='active' ORDER BY created_at`, [tenantId]);
  const ids = [...new Set(ps.flatMap((p) => (p.lines || []).map((l: any) => l.variant_id)))];
  const names = ids.length ? await variantNames(c, tenantId, ids as string[]) : new Map();
  return ps.map((p) => ({ ...p, lines: (p.lines || []).filter((l: any) => names.has(l.variant_id)).map((l: any) => ({ variant_id: l.variant_id, pct: num(l.pct), name: names.get(l.variant_id).name, price: num(names.get(l.variant_id).price) })) }));
}
