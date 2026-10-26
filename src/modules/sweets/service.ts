import { PoolClient } from 'pg';
import { asPlatform, row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor, auditIn } from '../../platform/audit';
import { nextCounter } from '../catalog/service';
import { InvSettings, applyMove, num, q4, receiveBatch, variantInfo, itemLabel } from '../inventory/service';
import { m2 } from '../pos/service';
import { recipesFor, takeIngredient } from '../restaurant/recipes';
import { money, queueMessage, storeInfo, whenText } from '../messaging/service';
import { mediaUrl } from '../../platform/media';

/**
 * The sweets shop's two jobs besides selling: special orders days ahead, and making what it sells.
 */

export type SweetCtx = { tenantId: string; actor: Actor; userId: string | null; userLabel: string; inv: InvSettings; modules: Set<string>; timezone: string };

/* ------------------------------------------------------------------ special orders */

/**
 * A deposit on a special order. Like a booking's, it is not a sale — the cake does not exist yet — it is
 * cash into the drawer against this order, so the drawer counts it tonight and the invoice on the day spends it.
 */
export async function takeOrderDeposit(c: PoolClient, ctx: SweetCtx, orderId: string, input: { amount: number; shift_id?: string | null }): Promise<any> {
  const o = await row<any>(c, `SELECT * FROM orders WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, orderId]);
  if (!o) throw errors.notFound('Order');
  if (o.status === 'completed' || o.status === 'cancelled') throw errors.state('This order is closed', 'الطلب ده اتقفل');
  const amount = m2(input.amount);
  if (amount <= 0) throw errors.validation('Amount must be positive', 'المبلغ لازم يكون أكبر من صفر');
  if (m2(num(o.deposit_paid) + num(o.prepaid_amount) + amount) > num(o.total) + 0.004) throw errors.validation('More than the order is worth', `الطلب كله ${num(o.total)}`);
  if (input.shift_id) {
    const sh = await row<any>(c, `SELECT id, status FROM shifts WHERE tenant_id=$1 AND id=$2 AND user_id=$3`, [ctx.tenantId, input.shift_id, ctx.userId]);
    if (!sh || sh.status !== 'open') throw errors.state('No open drawer', 'مفيش وردية مفتوحة باسمك');
    await c.query(`INSERT INTO cash_movements(tenant_id, shift_id, kind, amount, reason, actor_id, actor_label) VALUES ($1,$2,'in',$3,$4,$5,$6)`,
      [ctx.tenantId, input.shift_id, amount, `عربون طلبية ${o.code} — ${o.customer_label}`, ctx.userId, ctx.userLabel]);
  }
  const next = await row<any>(c, `UPDATE orders SET deposit_paid = deposit_paid + $3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, orderId, amount]);
  await c.query(`INSERT INTO order_events(tenant_id, order_id, status, actor_type, actor_id, actor_label, note, data) VALUES ($1,$2,$3,'user',$4,$5,$6,$7)`,
    [ctx.tenantId, orderId, o.status, ctx.userId, ctx.userLabel, `عربون ${amount}`, JSON.stringify({ deposit: amount, in_drawer: !!input.shift_id })]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'order.deposit', branchId: o.branch_id, target: { type: 'order', id: orderId, label: o.code }, after: { amount, paid: num(next!.deposit_paid) } });
  return next;
}

/** The special orders from one day to another, with what is left to pay and what the kitchen must make. */
export async function customBoard(c: PoolClient, tenantId: string, q: { from: string; to: string; branch_id?: string | null; open_only?: boolean }) {
  const list = await rows<any>(c, `
    SELECT o.id, o.code, o.status, o.type, o.customer_label, o.phone, o.due_at, o.details, o.total, o.deposit_paid, o.prepaid_amount, o.note, o.branch_id, o.address,
           (SELECT json_agg(json_build_object('name', l.name, 'qty', l.qty, 'variant_id', l.variant_id) ORDER BY l.sort) FROM order_lines l WHERE l.tenant_id=o.tenant_id AND l.order_id=o.id) AS lines
      FROM orders o
     WHERE o.tenant_id=$1 AND o.kind='custom' AND o.due_at >= $2::timestamptz AND o.due_at < $3::timestamptz
       AND ($4::uuid IS NULL OR o.branch_id=$4) AND (NOT $5 OR o.status NOT IN ('completed','cancelled'))
     ORDER BY o.due_at`, [tenantId, q.from, q.to, q.branch_id ?? null, !!q.open_only]);
  return list.map((o) => ({ ...o, total: num(o.total), deposit_paid: num(o.deposit_paid), remaining: m2(num(o.total) - num(o.deposit_paid) - num(o.prepaid_amount)),
    lines: (o.lines || []).map((l: any) => ({ ...l, qty: num(l.qty) })),
    photo_urls: (o.details?.photos || []).map((id: string) => ({ sm: mediaUrl(id, 'sm'), lg: mediaUrl(id, 'lg') })) }));
}

/**
 * The day before: the customer hears when to come and what is left to pay. Once per order, sent from ten in
 * the morning of the day before (the shop's own clock), never at night.
 */
export async function customReminderTick(): Promise<void> {
  const due = await asPlatform((c) => rows<any>(c, `
    SELECT o.tenant_id, o.id FROM orders o JOIN tenants t ON t.id = o.tenant_id
     WHERE o.kind='custom' AND o.reminded_at IS NULL AND o.status NOT IN ('completed','cancelled')
       AND (o.due_at AT TIME ZONE t.timezone)::date = ((now() AT TIME ZONE t.timezone)::date + 1)
       AND extract(hour FROM now() AT TIME ZONE t.timezone) >= 10
       AND EXISTS (SELECT 1 FROM tenant_modules m WHERE m.tenant_id=o.tenant_id AND m.module='custom_orders' AND m.enabled)
     LIMIT 50`));
  for (const d of due) {
    await withTenant(d.tenant_id, async (c) => {
      const o = await row<any>(c, `UPDATE orders SET reminded_at=now() WHERE tenant_id=$1 AND id=$2 AND reminded_at IS NULL RETURNING *`, [d.tenant_id, d.id]);
      if (!o) return;
      const store = await storeInfo(c, d.tenant_id);
      if (!store?.whatsapp) return;
      const left = m2(num(o.total) - num(o.deposit_paid) - num(o.prepaid_amount));
      await queueMessage(c, d.tenant_id, {
        event: 'custom_order_reminder', customerId: o.customer_id, phone: o.customer_id ? null : o.phone, label: o.customer_label,
        vars: { store: store.name, customer: o.customer_label || '', code: o.code, when: whenText(o.due_at, store.timezone), remaining: left > 0 ? money(left) : '', currency: store.currency === 'EGP' ? 'ج.م' : store.currency, kind: o.type === 'delivery' ? 'توصيل' : 'استلام من المحل' },
        docType: 'order', docId: o.id, docCode: o.code, branchId: o.branch_id, dedupeKey: `custom_reminder:${o.id}`,
      }, store).catch(() => undefined);
    }).catch(() => undefined);
  }
}

/* ------------------------------------------------------------------ production */

async function branchWarehouse(c: PoolClient, tenantId: string, branchId: string): Promise<string> {
  const w = await row<any>(c, `SELECT id FROM warehouses WHERE tenant_id=$1 AND status='active' AND (branch_id=$2 OR branch_id IS NULL)
     ORDER BY coalesce(branch_id = $2, false) DESC, is_default DESC, created_at LIMIT 1`, [tenantId, branchId]);
  if (!w) throw errors.state('This branch has no warehouse', 'الفرع ده مالوش مخزن');
  return w.id;
}

/**
 * A morning's production: ten trays of harissa. The recipe's ingredients leave the warehouse, the trays enter
 * it at exactly what those ingredients cost, and a product kept by expiry gets a lot dated today with its
 * shelf life — so tonight's leftovers are a known quantity with a known price.
 */
export async function postProduction(c: PoolClient, ctx: SweetCtx, input: { branch_id: string; variant_id: string; qty: number; note?: string | null; expires_on?: string | null }): Promise<any> {
  const v = (await variantInfo(c, ctx.tenantId, [input.variant_id])).get(input.variant_id);
  if (!v || v.status !== 'active') throw errors.notFound('Item');
  if (v.kind !== 'product' || !v.track_inventory) throw errors.validation('Only a stocked product is produced', `«${itemLabel(v)}» لازم يكون صنف متابَع مخزونه عشان يتنتج`);
  const qty = q4(input.qty);
  if (qty <= 0) throw errors.validation('Quantity must be positive', 'الكمية لازم تكون أكبر من صفر');
  if (!v.allows_decimal && !Number.isInteger(qty)) throw errors.validation('Whole numbers only', `«${itemLabel(v)}» بيتعد بالقطعة`);
  const { byProduct } = await recipesFor(c, ctx.tenantId, [v.product_id], []);
  const recipe = byProduct.get(v.product_id) || [];
  if (!recipe.length) throw errors.validation('No recipe', `«${itemLabel(v)}» مالوش وصفة — اكتب الوصفة الأول من صفحة الصنف`);
  const warehouseId = await branchWarehouse(c, ctx.tenantId, input.branch_id);
  const code = `PRD-${String(await nextCounter(c, ctx.tenantId, 'production')).padStart(6, '0')}`;
  const run = await row<any>(c, `INSERT INTO production_runs (tenant_id, code, branch_id, warehouse_id, variant_id, product_id, name, qty, note, produced_by, produced_label)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [ctx.tenantId, code, input.branch_id, warehouseId, v.variant_id, v.product_id, itemLabel(v), qty, input.note ?? null, ctx.userId, ctx.userLabel]);
  // a recipe is written per one unit of the product (one tray, one kilo)
  let cost = 0;
  for (const p of recipe) {
    if (!p.track_inventory) { cost += (p.cost || 0) * p.qty * qty; continue; }
    cost += await takeIngredient(c, ctx, warehouseId, p, q4(p.qty * qty), { type: 'production', id: run!.id, code }, `إنتاج ${code}: ${itemLabel(v)}`);
  }
  const unitCost = q4(cost / qty);
  let batchId: string | null = null; let expires: string | null = null;
  if (v.track_expiry) {
    const pr = await row<any>(c, `SELECT shelf_life_days FROM products WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, v.product_id]);
    const today = new Date().toLocaleDateString('en-CA', { timeZone: ctx.timezone });
    expires = input.expires_on || (pr?.shelf_life_days != null ? addDays(today, pr.shelf_life_days) : null);
    if (!expires) throw errors.validation('Expiry needed', `«${itemLabel(v)}» متابَع بالصلاحية: حدّد عمره بالأيام في صفحة الصنف أو اكتب تاريخ الانتهاء`);
    batchId = await receiveBatch(c, ctx.tenantId, { warehouseId, variantId: v.variant_id, productId: v.product_id }, { batch_no: code, produced_on: today, expires_on: expires }, qty, unitCost);
  }
  await applyMove(c, { tenantId: ctx.tenantId, actor: ctx.actor, settings: ctx.inv }, {
    warehouseId, variantId: v.variant_id, productId: v.product_id, qty, unitCost, reason: 'production', docType: 'production', docId: run!.id, docCode: code, batchId, note: input.note ?? null,
  });
  const out = await row<any>(c, `UPDATE production_runs SET unit_cost=$3, total_cost=$4, batch_id=$5, expires_on=$6 WHERE tenant_id=$1 AND id=$2 RETURNING *, to_char(expires_on, 'YYYY-MM-DD') AS expires_on`,
    [ctx.tenantId, run!.id, unitCost, q4(cost), batchId, expires]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'production.posted', branchId: input.branch_id, target: { type: 'production', id: run!.id, label: code }, after: { item: itemLabel(v), qty, cost: q4(cost) } });
  return out;
}

const addDays = (day: string, n: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + Number(n)); return d.toISOString().slice(0, 10); };

/**
 * What to make today, product by product: what usually sells on this weekday, plus special orders due today
 * and tomorrow, minus what is already on the shelf. A suggestion — the baker decides.
 */
export async function productionPlan(c: PoolClient, tenantId: string, branchId: string, timezone: string) {
  const warehouseId = await branchWarehouse(c, tenantId, branchId);
  const list = await rows<any>(c, `
    WITH made AS (
      SELECT DISTINCT p.id AS product_id FROM products p JOIN recipe_lines r ON r.product_id=p.id AND r.tenant_id=p.tenant_id
       WHERE p.tenant_id=$1 AND p.status='active' AND p.track_inventory AND p.kind='product'
      UNION
      -- a bakery bakes what its cafés take every morning, recipe or not
      SELECT DISTINCT v.product_id FROM supply_lines sl JOIN product_variants v ON v.id=sl.variant_id AND v.tenant_id=sl.tenant_id WHERE sl.tenant_id=$1
    ), sold AS (
      -- the same weekday over the last four weeks: a Friday is not a Tuesday
      SELECT l.variant_id, sum(l.qty) / 4.0 AS per_day FROM sale_lines l JOIN sales s ON s.id=l.sale_id AND s.tenant_id=l.tenant_id
       WHERE l.tenant_id=$1 AND s.status='completed' AND s.kind='sale' AND s.branch_id=$2 AND s.completed_at > now() - interval '28 days'
         AND extract(dow FROM s.completed_at AT TIME ZONE $4) = extract(dow FROM now() AT TIME ZONE $4)
         -- supply invoices are counted below as supply, not as what the counter usually sells
         AND NOT EXISTS (SELECT 1 FROM supply_runs sr WHERE sr.tenant_id=s.tenant_id AND sr.sale_id=s.id)
       GROUP BY l.variant_id
    ), ordered AS (
      SELECT l.variant_id, sum(l.qty) AS qty FROM order_lines l JOIN orders o ON o.id=l.order_id AND o.tenant_id=l.tenant_id
       WHERE l.tenant_id=$1 AND o.branch_id=$2 AND o.kind='custom' AND o.status NOT IN ('completed','cancelled')
         AND (o.due_at AT TIME ZONE $4)::date BETWEEN (now() AT TIME ZONE $4)::date AND (now() AT TIME ZONE $4)::date + 1
       GROUP BY l.variant_id
    ), supply AS (
      -- this morning's supply still to go out: the sheet if it was made (with today's changes), else the standing order
      SELECT (x->>'variant_id')::uuid AS variant_id, sum((x->>'qty')::numeric) AS qty
        FROM supply_runs r JOIN supply_accounts a ON a.id=r.account_id AND a.tenant_id=r.tenant_id, jsonb_array_elements(r.lines) x
       WHERE r.tenant_id=$1 AND a.branch_id=$2 AND r.day=(now() AT TIME ZONE $4)::date AND r.status='planned' GROUP BY 1
      UNION ALL
      SELECT sl.variant_id, sum(coalesce((sl.qty->>(extract(dow FROM now() AT TIME ZONE $4)::int::text))::numeric, 0))
        FROM supply_lines sl JOIN supply_accounts a ON a.id=sl.account_id AND a.tenant_id=sl.tenant_id
       WHERE sl.tenant_id=$1 AND a.branch_id=$2 AND a.status='active'
         AND NOT EXISTS (SELECT 1 FROM supply_runs r WHERE r.tenant_id=a.tenant_id AND r.account_id=a.id AND r.day=(now() AT TIME ZONE $4)::date) GROUP BY 1
    ), supplied AS (SELECT variant_id, sum(qty) AS qty FROM supply GROUP BY 1
    ), today AS (
      SELECT variant_id, sum(qty) AS qty FROM production_runs WHERE tenant_id=$1 AND branch_id=$2 AND status='posted'
         AND (produced_at AT TIME ZONE $4)::date = (now() AT TIME ZONE $4)::date GROUP BY variant_id
    )
    SELECT v.id AS variant_id, p.id AS product_id, p.name || coalesce(' — ' || nullif(v.name, ''), '') AS name, u.symbol AS unit, u.allows_decimal, p.shelf_life_days, p.track_expiry,
           coalesce(sl.on_hand, 0) AS on_hand, coalesce(sold.per_day, 0) AS usual, coalesce(ordered.qty, 0) AS ordered, coalesce(supplied.qty, 0) AS supply, coalesce(today.qty, 0) AS made_today
      FROM made JOIN products p ON p.id=made.product_id AND p.tenant_id=$1
      JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id AND v.status='active'
      JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id
      LEFT JOIN stock_levels sl ON sl.tenant_id=v.tenant_id AND sl.variant_id=v.id AND sl.warehouse_id=$3
      LEFT JOIN sold ON sold.variant_id=v.id LEFT JOIN ordered ON ordered.variant_id=v.id LEFT JOIN supplied ON supplied.variant_id=v.id LEFT JOIN today ON today.variant_id=v.id
     ORDER BY p.name`, [tenantId, branchId, warehouseId, timezone]);
  return list.map((x) => {
    const need = num(x.usual) + num(x.ordered) + num(x.supply) - num(x.on_hand);
    const suggest = need <= 0 ? 0 : x.allows_decimal ? Math.round(need * 10) / 10 : Math.ceil(need);
    return { ...x, on_hand: num(x.on_hand), usual: Math.round(num(x.usual) * 10) / 10, ordered: num(x.ordered), supply: num(x.supply), made_today: num(x.made_today), suggest };
  });
}

/**
 * What is left tonight of what does not last until tomorrow: produced goods whose lots expire by tomorrow,
 * with what they cost — the one-tap waste at closing time.
 */
export async function leftovers(c: PoolClient, tenantId: string, branchId: string, timezone: string) {
  const warehouseId = await branchWarehouse(c, tenantId, branchId);
  const list = await rows<any>(c, `
    SELECT b.id AS batch_id, b.variant_id, p.name || coalesce(' — ' || nullif(v.name, ''), '') AS name, b.qty, to_char(b.expires_on, 'YYYY-MM-DD') AS expires_on, b.unit_cost, u.symbol AS unit
      FROM stock_batches b JOIN product_variants v ON v.id=b.variant_id AND v.tenant_id=b.tenant_id JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
      JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id
     WHERE b.tenant_id=$1 AND b.warehouse_id=$2 AND b.qty > 0 AND b.expires_on <= (now() AT TIME ZONE $3)::date + 1
       AND EXISTS (SELECT 1 FROM recipe_lines r WHERE r.tenant_id=p.tenant_id AND r.product_id=p.id)
     ORDER BY b.expires_on, p.name`, [tenantId, warehouseId, timezone]);
  return { warehouse_id: warehouseId, items: list.map((x) => ({ ...x, qty: num(x.qty), unit_cost: x.unit_cost === null ? null : num(x.unit_cost), value: m2(num(x.qty) * num(x.unit_cost)) })) };
}

export async function voidProduction(c: PoolClient, ctx: SweetCtx, id: string, reason: string): Promise<any> {
  const run = await row<any>(c, `SELECT * FROM production_runs WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, id]);
  if (!run) throw errors.notFound('Production');
  if (run.status !== 'posted') throw errors.state('Already void', 'اتلغى خلاص');
  // only what is still on the shelf can be un-made; trays already sold are sold
  const onHand = await row<any>(c, `SELECT on_hand FROM stock_levels WHERE tenant_id=$1 AND warehouse_id=$2 AND variant_id=$3`, [ctx.tenantId, run.warehouse_id, run.variant_id]);
  if (num(onHand?.on_hand) + 0.0001 < num(run.qty)) throw errors.state('Some of it is sold', 'جزء من الإنتاج ده اتباع — اعمل تسوية بدل الإلغاء');
  const mctx = { tenantId: ctx.tenantId, actor: ctx.actor, settings: ctx.inv };
  const moves = await rows<any>(c, `SELECT warehouse_id, variant_id, product_id, qty, unit_cost, batch_id, reason FROM stock_moves WHERE tenant_id=$1 AND doc_type='production' AND doc_id=$2`, [ctx.tenantId, id]);
  for (const m of moves) {
    await applyMove(c, mctx, { warehouseId: m.warehouse_id, variantId: m.variant_id, productId: m.product_id, qty: -num(m.qty), unitCost: m.unit_cost === null ? null : num(m.unit_cost),
      reason: 'correction', docType: 'production', docId: id, docCode: run.code, batchId: m.batch_id, note: `إلغاء ${run.code}: ${reason}` });
    // lots follow the moves: the trays' lot shrinks, an ingredient taken from a lot goes back into it
    if (m.batch_id) await c.query(`UPDATE stock_batches SET qty = greatest(qty - $3, 0) WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, m.batch_id, num(m.qty)]);
  }
  const out = await row<any>(c, `UPDATE production_runs SET status='void', void_reason=$3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, reason]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'production.voided', branchId: run.branch_id, target: { type: 'production', id, label: run.code }, reason });
  return out;
}
