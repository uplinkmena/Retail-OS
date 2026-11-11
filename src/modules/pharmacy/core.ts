import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor, auditIn } from '../../platform/audit';
import { num } from '../inventory/service';
import { nextCounter, writeProduct } from '../catalog/service';
import { completeSale, type PosCtx } from '../pos/sales';

/**
 * The pharmacy (docs/PHARMACY.md). A medicine is a product with a little more: its active ingredient and strength (so the till
 * finds it by either name, and offers what else has the same ingredient when it runs out), its form and company, whether it is
 * sold on a prescription and whether it is controlled. Prescriptions keep their photo and come back every month when chronic;
 * shortages wait for the item to come in; the controlled register is written once per controlled line sold.
 */

export type PhCtx = { tenantId: string; actor: Actor; userId: string | null; userLabel: string; timezone: string; settings: any; modules: Set<string> };
const r2 = (n: number) => Math.round(n * 100) / 100;
const todayIn = (tz: string) => new Date().toLocaleDateString('en-CA', { timeZone: tz });
export const addDays = (d: string, n: number) => { const [y, m, dd] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10); };

/* ---------------------------------------------------------------- the keys an alternative is matched on */

const AR = '٠١٢٣٤٥٦٧٨٩';
export const westernDigits = (s: string) => s.replace(/[٠-٩]/g, (d) => String(AR.indexOf(d)));
/** «Paracetamol + Caffeine» and «caffeine, paracetamol» are the same medicine: lower case, parts sorted, spaces folded. */
export function ingredientKey(s?: string | null): string | null {
  if (!s) return null;
  const parts = westernDigits(s).toLowerCase().split(/\s*[+،,&]\s*/).map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean);
  return parts.length ? [...new Set(parts)].sort().join(' + ') : null;
}
/** «500 مجم», «500mg» and «٥٠٠ ملجم» are the same strength; «5mg/5ml» is «5/5». */
export function strengthKey(s?: string | null): string | null {
  if (!s) return null;
  const k = westernDigits(s).toLowerCase().replace(/(\d),(\d)/g, '$1.$2').replace(/[^0-9./]+/g, ' ').trim().replace(/\s*\/\s*/g, '/').replace(/\s+/g, '/');
  return k || null;
}

/* ---------------------------------------------------------------- drug data */

export type DrugIn = { ingredient?: string | null; strength?: string | null; form?: string | null; company?: string | null; rx?: boolean; controlled?: boolean; shelf?: string | null };
export async function saveDrug(c: PoolClient, ctx: PhCtx, productId: string, b: DrugIn): Promise<any> {
  const p = await row<any>(c, `SELECT id, name, kind FROM products WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, productId]);
  if (!p) throw errors.notFound('Product');
  if (p.kind !== 'product') throw errors.validation('Not a medicine', 'الخدمة مالهاش مادة فعالة');
  const d = await row<any>(c, `INSERT INTO ph_drugs (tenant_id, product_id, ingredient, ingredient_key, strength, strength_key, form, company, rx, controlled, shelf)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
      ON CONFLICT (tenant_id, product_id) DO UPDATE SET ingredient=$3, ingredient_key=$4, strength=$5, strength_key=$6, form=$7, company=$8, rx=$9, controlled=$10, shelf=$11, updated_at=now()
      RETURNING *`, [ctx.tenantId, productId, b.ingredient?.trim() || null, ingredientKey(b.ingredient), b.strength?.trim() || null, strengthKey(b.strength), b.form?.trim() || null, b.company?.trim() || null, !!b.rx, !!b.controlled, b.shelf?.trim() || null]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'pharmacy.drug_saved', target: { type: 'product', id: productId, label: p.name }, after: { ingredient: d!.ingredient, rx: d!.rx, controlled: d!.controlled } });
  return d;
}

/** A medicine as the counter needs it: price, what is left (packs too), its drug data and its nearest expiry. */
const ITEM_SQL = `
  SELECT p.id AS product_id, p.name, p.image_media_id, v.id AS variant_id, v.price, u.symbol AS unit_label,
         d.ingredient, d.ingredient_key, d.strength, d.strength_key, d.form, d.company, coalesce(d.rx, false) AS rx, coalesce(d.controlled, false) AS controlled, d.shelf,
         coalesce((SELECT sum(l.on_hand - l.reserved) FROM stock_levels l WHERE l.tenant_id=p.tenant_id AND l.variant_id=v.id), 0) AS available,
         (SELECT min(b.expires_on) FROM stock_batches b WHERE b.tenant_id=p.tenant_id AND b.variant_id=v.id AND b.qty > 0 AND b.expires_on IS NOT NULL) AS expires_on,
         (SELECT json_agg(json_build_object('id', pu.id, 'name', un.name, 'factor', pu.factor, 'price', pu.price) ORDER BY pu.factor)
            FROM product_units pu JOIN units un ON un.id=pu.unit_id AND un.tenant_id=pu.tenant_id
           WHERE pu.tenant_id=p.tenant_id AND pu.product_id=p.id AND pu.for_sale AND pu.factor <> 1) AS packs
    FROM products p
    JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id AND v.is_default
    JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id
    LEFT JOIN ph_drugs d ON d.product_id=p.id AND d.tenant_id=p.tenant_id`;
export const itemOut = (i: any) => i && ({ ...i, price: num(i.price), available: num(i.available), expires_on: i.expires_on ? String(i.expires_on instanceof Date ? i.expires_on.toISOString() : i.expires_on).slice(0, 10) : null,
  packs: (i.packs || []).map((k: any) => ({ ...k, factor: num(k.factor), price: k.price === null ? null : num(k.price) })) });

/** Search by the name on the box, the active ingredient, a barcode or the SKU — what a pharmacist is asked on the phone. */
export async function lookup(c: PoolClient, tenantId: string, q: string, limit = 30): Promise<any[]> {
  const t = westernDigits(q.trim());
  if (!t) return [];
  const like = `%${t.replace(/[%_\\]/g, (m) => '\\' + m)}%`;
  const list = await rows<any>(c, `${ITEM_SQL}
     WHERE p.tenant_id=$1 AND p.status='active' AND p.kind='product' AND coalesce(left(p.sku, 2), '') <> '__'
       AND (p.name ILIKE $2 OR p.name_en ILIKE $2 OR p.sku ILIKE $2 OR d.ingredient ILIKE $2 OR d.company ILIKE $2
            OR EXISTS (SELECT 1 FROM barcodes bc WHERE bc.tenant_id=p.tenant_id AND bc.variant_id=v.id AND bc.code=$3))
     ORDER BY (p.name ILIKE $4) DESC, (coalesce((SELECT sum(l.on_hand - l.reserved) FROM stock_levels l WHERE l.tenant_id=p.tenant_id AND l.variant_id=v.id), 0) > 0) DESC, p.name
     LIMIT $5`, [tenantId, like, t, `${t.replace(/[%_\\]/g, (m) => '\\' + m)}%`, limit]);
  const keys = [...new Set(list.map((i) => i.ingredient_key).filter(Boolean))];
  const alts = keys.length ? await rows<any>(c, `SELECT d.ingredient_key, count(*)::int AS n FROM ph_drugs d JOIN products p ON p.id=d.product_id AND p.tenant_id=d.tenant_id AND p.status='active'
      JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id AND v.is_default
     WHERE d.tenant_id=$1 AND d.ingredient_key = ANY($2::text[]) AND coalesce((SELECT sum(l.on_hand - l.reserved) FROM stock_levels l WHERE l.tenant_id=d.tenant_id AND l.variant_id=v.id), 0) > 0
     GROUP BY d.ingredient_key`, [tenantId, keys]) : [];
  const inStock = new Map(alts.map((a) => [a.ingredient_key, a.n]));
  return list.map((i) => { const o = itemOut(i); return { ...o, alternatives: i.ingredient_key ? Math.max(0, (inStock.get(i.ingredient_key) || 0) - (o.available > 0 ? 1 : 0)) : 0 }; });
}

/** What else has the same active ingredient: in stock first, the same strength and form first, then the cheaper. */
export async function alternatives(c: PoolClient, tenantId: string, productId: string): Promise<{ item: any; items: any[] }> {
  const item = itemOut(await row<any>(c, `${ITEM_SQL} WHERE p.tenant_id=$1 AND p.id=$2`, [tenantId, productId]));
  if (!item) throw errors.notFound('Product');
  if (!item.ingredient_key) return { item, items: [] };
  const list = (await rows<any>(c, `${ITEM_SQL} WHERE p.tenant_id=$1 AND p.status='active' AND p.id<>$2 AND d.ingredient_key=$3 LIMIT 60`, [tenantId, productId, item.ingredient_key])).map(itemOut);
  const items = list.map((a) => ({ ...a, same_strength: !!item.strength_key && a.strength_key === item.strength_key, same_form: !!item.form && !!a.form && a.form.trim() === item.form.trim() }))
    .sort((a, b) => Number(b.available > 0) - Number(a.available > 0) || Number(b.same_strength) - Number(a.same_strength) || Number(b.same_form) - Number(a.same_form) || a.price - b.price);
  return { item, items };
}

/* ---------------------------------------------------------------- import: the drug list from a sheet */

export type ImportRow = { name: string; barcode?: string | null; ingredient?: string | null; strength?: string | null; form?: string | null; company?: string | null; rx?: boolean | null; controlled?: boolean | null; price?: number | null; shelf?: string | null };
/**
 * Each row finds its product by barcode, then by its exact name; its drug data is written over what was there. A row nothing
 * matches becomes a new product (in boxes, at its price) when the pharmacist asked for that and gave a price; otherwise it is
 * listed back as skipped, with why.
 */
export async function importDrugs(c: PoolClient, ctx: PhCtx, list: ImportRow[], create: boolean): Promise<{ updated: number; created: number; skipped: { row: number; name: string; why: string }[] }> {
  let updated = 0; let created = 0; const skipped: { row: number; name: string; why: string }[] = [];
  const unit = (await row<any>(c, `SELECT id FROM units WHERE tenant_id=$1 AND lower(code)='box'`, [ctx.tenantId])) || (await row<any>(c, `SELECT id FROM units WHERE tenant_id=$1 AND lower(code)='piece'`, [ctx.tenantId]));
  for (const [i, r] of list.entries()) {
    const name = (r.name || '').trim();
    if (!name) { skipped.push({ row: i + 1, name: '', why: 'من غير اسم' }); continue; }
    let pid: string | null = null;
    if (r.barcode?.trim()) pid = (await row<any>(c, `SELECT v.product_id FROM barcodes bc JOIN product_variants v ON v.id=bc.variant_id AND v.tenant_id=bc.tenant_id WHERE bc.tenant_id=$1 AND bc.code=$2 LIMIT 1`, [ctx.tenantId, r.barcode.trim()]))?.product_id ?? null;
    if (!pid) pid = (await row<any>(c, `SELECT id FROM products WHERE tenant_id=$1 AND lower(name)=lower($2) AND status<>'archived' AND kind='product' LIMIT 1`, [ctx.tenantId, name]))?.id ?? null;
    if (!pid) {
      if (!create) { skipped.push({ row: i + 1, name, why: 'مش موجود في الأصناف' }); continue; }
      if (!(r.price && r.price > 0)) { skipped.push({ row: i + 1, name, why: 'صنف جديد من غير سعر' }); continue; }
      if (!unit) { skipped.push({ row: i + 1, name, why: 'مفيش وحدة «علبة»' }); continue; }
      try {
        await c.query('SAVEPOINT ph_row');
        pid = await writeProduct(c, { tenantId: ctx.tenantId, userId: ctx.userId || '', modules: ctx.modules, canPrice: true, canCost: false, settings: ctx.settings, actor: ctx.actor },
          { kind: 'product', name, base_unit_id: unit.id, track_inventory: true, sold_by_weight: false, track_expiry: ctx.modules.has('batches_expiry'), serial_kind: 'none', status: 'active',
            variants: [{ price: r2(r.price), barcodes: r.barcode?.trim() ? [r.barcode.trim()] : [] }] });
        await c.query('RELEASE SAVEPOINT ph_row');
        created++;
      } catch (e: any) { await c.query('ROLLBACK TO SAVEPOINT ph_row'); skipped.push({ row: i + 1, name, why: e?.messageAr || e?.message || 'اتعذّر' }); continue; }
    } else updated++;
    await c.query(`INSERT INTO ph_drugs (tenant_id, product_id, ingredient, ingredient_key, strength, strength_key, form, company, rx, controlled, shelf)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,coalesce($9,false),coalesce($10,false),$11)
        ON CONFLICT (tenant_id, product_id) DO UPDATE SET ingredient=coalesce($3, ph_drugs.ingredient), ingredient_key=coalesce($4, ph_drugs.ingredient_key), strength=coalesce($5, ph_drugs.strength), strength_key=coalesce($6, ph_drugs.strength_key),
          form=coalesce($7, ph_drugs.form), company=coalesce($8, ph_drugs.company), rx=coalesce($9, ph_drugs.rx), controlled=coalesce($10, ph_drugs.controlled), shelf=coalesce($11, ph_drugs.shelf), updated_at=now()`,
      [ctx.tenantId, pid, r.ingredient?.trim() || null, ingredientKey(r.ingredient), r.strength?.trim() || null, strengthKey(r.strength), r.form?.trim() || null, r.company?.trim() || null, r.rx ?? null, r.controlled ?? null, r.shelf?.trim() || null]);
  }
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'pharmacy.import', target: { type: 'ph_drugs', id: ctx.tenantId, label: `${list.length}` }, after: { updated, created, skipped: skipped.length } });
  return { updated, created, skipped };
}

/* ---------------------------------------------------------------- prescriptions */

export type RxIn = {
  customer_id?: string | null; patient_name: string; phone?: string | null; doctor?: string | null; issued_on?: string | null;
  items: { variant_id: string; qty: number; dose?: string | null }[]; media_id?: string | null; chronic?: boolean; refill_days?: number | null; notes?: string | null;
};
async function rxItems(c: PoolClient, tenantId: string, items: RxIn['items']): Promise<any[]> {
  const ids = [...new Set(items.map((i) => i.variant_id))];
  const found = await rows<any>(c, `SELECT v.id, v.product_id, p.name FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id WHERE v.tenant_id=$1 AND v.id = ANY($2::uuid[])`, [tenantId, ids]);
  const by = new Map(found.map((f) => [f.id, f]));
  return items.map((i) => { const f = by.get(i.variant_id); if (!f) throw errors.notFound('Item'); return { variant_id: i.variant_id, product_id: f.product_id, name: f.name, qty: i.qty, dose: i.dose?.trim() || null }; });
}
export async function saveRx(c: PoolClient, ctx: PhCtx, b: RxIn & { id?: string | null; status?: 'open' | 'dispensed' | 'stopped' }): Promise<any> {
  if (!b.items.length) throw errors.validation('Add a medicine', 'ضيف دوا واحد على الأقل من الروشتة');
  if (b.chronic && !b.refill_days) throw errors.validation('Every how many days', 'اكتب الصرف كل كام يوم');
  if (b.customer_id && !(await row(c, `SELECT 1 FROM customers WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, b.customer_id]))) throw errors.notFound('Customer');
  if (b.media_id && !(await row(c, `SELECT 1 FROM media_assets WHERE tenant_id=$1 AND id=$2 AND kind='rx'`, [ctx.tenantId, b.media_id]))) throw errors.notFound('Photo');
  const items = JSON.stringify(await rxItems(c, ctx.tenantId, b.items));
  const refill = b.chronic ? b.refill_days ?? null : null;
  if (b.id) {
    const o = await row<any>(c, `UPDATE ph_prescriptions SET customer_id=$3, patient_name=$4, phone=$5, doctor=$6, issued_on=$7, items=$8, media_id=coalesce($9, media_id), chronic=$10, refill_days=$11,
          next_refill_on = CASE WHEN $10 THEN coalesce(next_refill_on, CASE WHEN last_dispensed_on IS NOT NULL THEN last_dispensed_on + $11::int END) ELSE NULL END,
          notes=$12, status=coalesce($13, status) WHERE tenant_id=$1 AND id=$2 RETURNING *`,
      [ctx.tenantId, b.id, b.customer_id ?? null, b.patient_name.trim(), b.phone ?? null, b.doctor ?? null, b.issued_on ?? null, items, b.media_id ?? null, !!b.chronic, refill, b.notes ?? null, b.status ?? null]);
    if (!o) throw errors.notFound('Prescription');
    await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'pharmacy.rx_updated', target: { type: 'ph_prescription', id: o.id, label: o.code } });
    return rxOut(o);
  }
  const code = `RX-${String(await nextCounter(c, ctx.tenantId, 'ph_rx')).padStart(5, '0')}`;
  const o = await row<any>(c, `INSERT INTO ph_prescriptions (tenant_id, code, customer_id, patient_name, phone, doctor, issued_on, items, media_id, chronic, refill_days, notes, created_by, by_label)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
    [ctx.tenantId, code, b.customer_id ?? null, b.patient_name.trim(), b.phone ?? null, b.doctor ?? null, b.issued_on ?? null, items, b.media_id ?? null, !!b.chronic, refill, b.notes ?? null, ctx.userId, ctx.userLabel]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'pharmacy.rx_added', target: { type: 'ph_prescription', id: o!.id, label: code }, after: { chronic: !!b.chronic } });
  return rxOut(o);
}
export const rxOut = (o: any) => {
  if (!o) return o;
  const d = (v: any) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);
  return { ...o, issued_on: d(o.issued_on), next_refill_on: d(o.next_refill_on), last_dispensed_on: d(o.last_dispensed_on), last_reminded_on: d(o.last_reminded_on), media_id: o.media_id ?? null };
};

export type DispenseIn = { lines: { variant_id: string; qty: number; pack_id?: string | null }[]; payments: { method: string; amount: number; reference?: string | null }[]; customer_id?: string | null };
/** The prescription filled now: one invoice for what is given, the date written down, and the next refill counted from today. */
export async function dispense(c: PoolClient, ctx: PhCtx, pos: PosCtx, id: string, b: DispenseIn): Promise<any> {
  const o = await row<any>(c, `SELECT * FROM ph_prescriptions WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, id]);
  if (!o) throw errors.notFound('Prescription');
  if (o.status === 'stopped') throw errors.state('Stopped', 'الروشتة دي اتوقف صرفها');
  if (!b.lines.length) throw errors.validation('Nothing to give', 'اختار اللي هيتصرف');
  const sale = await completeSale(c, pos, { lines: b.lines.map((l) => ({ variant_id: l.variant_id, qty: l.qty, pack_id: l.pack_id ?? null })), customer_id: b.customer_id ?? o.customer_id ?? null, payments: b.payments as any, note: `${o.code} — ${o.patient_name}` } as any);
  const today = todayIn(ctx.timezone);
  const next = o.chronic && o.refill_days ? addDays(today, o.refill_days) : null;
  const u = await row<any>(c, `UPDATE ph_prescriptions SET last_dispensed_on=$3, next_refill_on=$4, status = CASE WHEN chronic THEN 'open' ELSE 'dispensed' END, branch_id=coalesce(branch_id, $5) WHERE tenant_id=$1 AND id=$2 RETURNING *`,
    [ctx.tenantId, id, today, next, pos.branchId]);
  await c.query(`INSERT INTO ph_dispenses (tenant_id, prescription_id, sale_id, dispensed_on, total, by_label) VALUES ($1,$2,$3,$4,$5,$6)`, [ctx.tenantId, id, sale.id, today, num(sale.total), ctx.userLabel]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'pharmacy.dispensed', target: { type: 'ph_prescription', id, label: o.code }, after: { sale: sale.code, total: num(sale.total), next_refill_on: next } });
  return { prescription: rxOut(u), sale: { id: sale.id, code: sale.code, total: num(sale.total) } };
}

/* ---------------------------------------------------------------- the day */

/** The first screen: refills due, what came in for someone waiting, what is about to expire, controlled sales still unwritten. */
export async function today(c: PoolClient, ctx: PhCtx, nearDays: number): Promise<any> {
  const t = todayIn(ctx.timezone);
  const refills = (await rows<any>(c, `SELECT r.*, cu.name AS customer_name, cu.phone AS customer_phone FROM ph_prescriptions r LEFT JOIN customers cu ON cu.id=r.customer_id AND cu.tenant_id=r.tenant_id
      WHERE r.tenant_id=$1 AND r.chronic AND r.status<>'stopped' AND r.next_refill_on IS NOT NULL AND r.next_refill_on <= $2::date + 3 ORDER BY r.next_refill_on LIMIT 40`, [ctx.tenantId, t])).map(rxOut);
  const shortages = await openShortages(c, ctx.tenantId);
  const expiring = await rows<any>(c, `SELECT b.id, b.batch_no, b.expires_on, b.qty, p.name, p.id AS product_id, (b.expires_on - $2::date) AS days_left FROM stock_batches b JOIN products p ON p.id=b.product_id AND p.tenant_id=b.tenant_id
      WHERE b.tenant_id=$1 AND b.qty > 0 AND b.expires_on IS NOT NULL AND b.expires_on <= $2::date + $3::int ORDER BY b.expires_on LIMIT 40`, [ctx.tenantId, t, nearDays]);
  const pending = await controlledPending(c, ctx.tenantId, ctx.timezone);
  const sales = await row<any>(c, `SELECT count(*)::int AS n, coalesce(sum(total),0) AS total FROM sales WHERE tenant_id=$1 AND status='completed' AND (created_at AT TIME ZONE $3)::date=$2::date`, [ctx.tenantId, t, ctx.timezone]);
  const rxToday = (await row<any>(c, `SELECT count(*)::int AS n FROM ph_dispenses WHERE tenant_id=$1 AND dispensed_on=$2::date`, [ctx.tenantId, t]))!.n;
  const noData = (await row<any>(c, `SELECT count(*)::int AS n FROM products p LEFT JOIN ph_drugs d ON d.product_id=p.id AND d.tenant_id=p.tenant_id WHERE p.tenant_id=$1 AND p.kind='product' AND p.status='active' AND coalesce(left(p.sku, 2), '') <> '__' AND d.ingredient_key IS NULL`, [ctx.tenantId]))!.n;
  const exp = expiring.map((e) => ({ ...e, qty: num(e.qty), days_left: Number(e.days_left), expires_on: String(e.expires_on instanceof Date ? e.expires_on.toISOString() : e.expires_on).slice(0, 10) }));
  return {
    today: t, near_days: nearDays, refills, shortages, expiring: exp, controlled_pending: pending,
    counts: { sales: sales?.n ?? 0, total: num(sales?.total || 0), rx_today: rxToday, refills_due: refills.filter((r) => r.next_refill_on! <= t).length, refills_soon: refills.length,
      waiting: shortages.filter((s) => !s.arrived).length, arrived: shortages.filter((s) => s.arrived && s.status !== 'notified').length,
      expired: exp.filter((e) => e.days_left < 0).length, expiring: exp.filter((e) => e.days_left >= 0).length, controlled_pending: pending.length, no_data: noData },
  };
}

/* ---------------------------------------------------------------- shortages */

/** Open shortages, each told whether it has come in since (the item is on the shelf again), so nobody has to mark it by hand. */
export async function openShortages(c: PoolClient, tenantId: string): Promise<any[]> {
  const list = await rows<any>(c, `SELECT s.*, p.name AS product_name,
        coalesce((SELECT sum(l.on_hand - l.reserved) FROM stock_levels l WHERE l.tenant_id=s.tenant_id AND l.product_id=s.product_id), 0) AS available
      FROM ph_shortages s LEFT JOIN products p ON p.id=s.product_id AND p.tenant_id=s.tenant_id
     WHERE s.tenant_id=$1 AND s.status IN ('waiting', 'ordered', 'notified') AND (s.status <> 'notified' OR s.notified_at > now() - interval '3 days')
     ORDER BY s.created_at`, [tenantId]);
  return list.map((s) => ({ ...s, qty: num(s.qty), available: num(s.available), arrived: !!s.product_id && num(s.available) >= num(s.qty) }));
}
export async function addShortage(c: PoolClient, ctx: PhCtx, b: { name: string; product_id?: string | null; qty?: number; customer_id?: string | null; customer_name?: string | null; phone?: string | null; notes?: string | null }): Promise<any> {
  let name = b.name.trim();
  if (b.product_id) {
    const p = await row<any>(c, `SELECT name FROM products WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, b.product_id]);
    if (!p) throw errors.notFound('Product');
    name = name || p.name;
  }
  if (b.customer_id) {
    const cu = await row<any>(c, `SELECT name, phone FROM customers WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, b.customer_id]);
    if (!cu) throw errors.notFound('Customer');
    b = { ...b, customer_name: b.customer_name || cu.name, phone: b.phone || cu.phone };
  }
  const s = await row<any>(c, `INSERT INTO ph_shortages (tenant_id, name, product_id, qty, customer_id, customer_name, phone, notes, created_by, by_label) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [ctx.tenantId, name, b.product_id ?? null, b.qty || 1, b.customer_id ?? null, b.customer_name?.trim() || null, b.phone?.trim() || null, b.notes ?? null, ctx.userId, ctx.userLabel]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'pharmacy.shortage_added', target: { type: 'ph_shortage', id: s!.id, label: name } });
  return { ...s, qty: num(s!.qty) };
}
const MOVES: Record<string, string[]> = { ordered: ['waiting'], notified: ['waiting', 'ordered'], closed: ['waiting', 'ordered', 'notified'], waiting: ['ordered', 'notified'] };
export async function moveShortage(c: PoolClient, ctx: PhCtx, id: string, to: 'waiting' | 'ordered' | 'notified' | 'closed'): Promise<any> {
  const s = await row<any>(c, `UPDATE ph_shortages SET status=$3, ordered_at = CASE WHEN $3='ordered' THEN now() ELSE ordered_at END, notified_at = CASE WHEN $3='notified' THEN now() ELSE notified_at END,
        closed_at = CASE WHEN $3='closed' THEN now() ELSE closed_at END WHERE tenant_id=$1 AND id=$2 AND status = ANY($4::text[]) RETURNING *`, [ctx.tenantId, id, to, MOVES[to]]);
  if (!s) throw errors.state('Not in that state', 'الطلب ده مش في الحالة دي');
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: `pharmacy.shortage_${to}`, target: { type: 'ph_shortage', id, label: s.name } });
  return { ...s, qty: num(s.qty) };
}

/* ---------------------------------------------------------------- the controlled register */

/** Controlled items sold in the last 30 days that are not in the register yet. */
export async function controlledPending(c: PoolClient, tenantId: string, timezone: string): Promise<any[]> {
  return (await rows<any>(c, `SELECT s.id AS sale_id, s.code AS sale_code, s.created_at, l.product_id, l.name AS product_name, sum(l.qty) AS qty, cu.name AS customer_name
      FROM sale_lines l JOIN sales s ON s.id=l.sale_id AND s.tenant_id=l.tenant_id
      JOIN ph_drugs d ON d.product_id=l.product_id AND d.tenant_id=l.tenant_id AND d.controlled
      LEFT JOIN customers cu ON cu.id=s.customer_id AND cu.tenant_id=s.tenant_id
     WHERE l.tenant_id=$1 AND s.status='completed' AND s.created_at > now() - interval '30 days'
       AND NOT EXISTS (SELECT 1 FROM ph_controlled k WHERE k.tenant_id=l.tenant_id AND k.sale_id=l.sale_id AND k.product_id=l.product_id)
     GROUP BY s.id, s.code, s.created_at, l.product_id, l.name, cu.name ORDER BY s.created_at DESC LIMIT 100`, [tenantId])).map((p) => ({ ...p, qty: num(p.qty), day: new Date(p.created_at).toLocaleDateString('en-CA', { timeZone: timezone }) }));
}
export async function writeControlled(c: PoolClient, ctx: PhCtx, b: { sale_id: string; product_id: string; patient_name: string; national_id?: string | null; doctor?: string | null; rx_ref?: string | null; notes?: string | null }): Promise<any> {
  if (b.national_id && !/^\d{14}$/.test(westernDigits(b.national_id))) throw errors.validation('National ID', 'الرقم القومي 14 رقم');
  const l = await row<any>(c, `SELECT s.code, l.name, sum(l.qty) AS qty FROM sale_lines l JOIN sales s ON s.id=l.sale_id AND s.tenant_id=l.tenant_id
      JOIN ph_drugs d ON d.product_id=l.product_id AND d.tenant_id=l.tenant_id AND d.controlled
     WHERE l.tenant_id=$1 AND l.sale_id=$2 AND l.product_id=$3 AND s.status='completed' GROUP BY s.code, l.name`, [ctx.tenantId, b.sale_id, b.product_id]);
  if (!l) throw errors.notFound('Controlled line');
  const k = await row<any>(c, `INSERT INTO ph_controlled (tenant_id, sale_id, sale_code, product_id, product_name, qty, patient_name, national_id, doctor, rx_ref, notes, created_by, by_label)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT (tenant_id, sale_id, product_id) DO NOTHING RETURNING *`,
    [ctx.tenantId, b.sale_id, l.code, b.product_id, l.name, num(l.qty), b.patient_name.trim(), b.national_id ? westernDigits(b.national_id) : null, b.doctor ?? null, b.rx_ref ?? null, b.notes ?? null, ctx.userId, ctx.userLabel]);
  if (!k) throw errors.state('Already written', 'البيعة دي متسجلة في الدفتر قبل كده');
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'pharmacy.controlled_written', target: { type: 'ph_controlled', id: k.id, label: `${l.code} ${l.name}` } });
  return { ...k, qty: num(k.qty) };
}
