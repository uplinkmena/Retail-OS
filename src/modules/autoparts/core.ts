import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor, auditIn } from '../../platform/audit';
import { num } from '../inventory/service';
import { m2 } from '../pos/service';
import { PosCtx, completeSale, type PaymentIn } from '../pos/sales';
import { nextCounter } from '../catalog/service';
import { buyerFor, buyerPrice, listPrices } from '../pricing/lists';
import { queueMessage, storeInfo } from '../messaging/service';
import { phoneCandidates } from '../messaging/render';

/**
 * The auto parts shop. A part is found by the car it fits or by a number, and shown beside its alternatives —
 * every item that shares a number with it, from other makers and origins. A customer's car is kept with its
 * plate and the invoices it was on. A part the shelf does not have is asked for, ordered, and told when it comes.
 */

export const ORIGINS = ['original', 'oem', 'taiwan', 'china', 'turkey', 'korea', 'japan', 'europe', 'other'] as const;
export type ApSettings = { mechanic_list_id: string | null; mechanic_pct: number; seeded: boolean };
export const AP_DEFAULTS: ApSettings = { mechanic_list_id: null, mechanic_pct: 10, seeded: false };
export const apSettings = (s: any): ApSettings => ({ ...AP_DEFAULTS, ...(s?.autoparts || {}) });
export type ApCtx = { tenantId: string; actor: Actor; userId: string | null; userLabel: string; timezone: string; country: string; modules: Set<string> };

/** Letters and digits only, upper case: «04465-0D010», «04465 0d010» and «044650D010» are one number. */
export const normNo = (s: string | null | undefined) => String(s || '').toUpperCase().replace(/[^0-9A-Z٠-٩]/g, '');

/** The cars an Egyptian counter is asked about most, to start from — the shop adds its own. */
const STARTER_VEHICLES: [string, string, number, number, string][] = [
  ['هيونداي', 'فيرنا', 2007, 2020, '1.6'], ['هيونداي', 'إلنترا HD', 2007, 2016, '1.6'], ['هيونداي', 'إلنترا AD', 2017, 2022, '1.6'], ['هيونداي', 'أكسنت RB', 2011, 2018, '1.6'],
  ['هيونداي', 'توسان', 2016, 2021, '2.0'], ['هيونداي', 'i10', 2008, 2016, '1.1'],
  ['كيا', 'سيراتو', 2014, 2018, '1.6'], ['كيا', 'سيراتو', 2019, 2023, '1.6'], ['كيا', 'ريو', 2012, 2017, '1.4'], ['كيا', 'سبورتاج', 2016, 2021, '2.0'], ['كيا', 'بيكانتو', 2012, 2020, '1.2'],
  ['تويوتا', 'كورولا', 2014, 2019, '1.6'], ['تويوتا', 'كورولا', 2020, 2024, '1.6'], ['تويوتا', 'ياريس', 2013, 2019, '1.5'], ['تويوتا', 'فورتشنر', 2016, 2023, '2.7'],
  ['نيسان', 'صني', 2012, 2023, '1.5'], ['نيسان', 'سنترا', 2013, 2019, '1.6'], ['نيسان', 'قشقاي', 2015, 2021, '1.6'],
  ['شيفروليه', 'أفيو', 2008, 2019, '1.5'], ['شيفروليه', 'لانوس', 2000, 2016, '1.5'], ['شيفروليه', 'أوبترا', 2009, 2019, '1.6'], ['شيفروليه', 'كروز', 2010, 2016, '1.6'],
  ['رينو', 'لوجان', 2008, 2021, '1.6'], ['رينو', 'ميجان', 2010, 2016, '1.6'], ['رينو', 'داستر', 2012, 2022, '1.6'],
  ['بيجو', '301', 2013, 2022, '1.6'], ['بيجو', '508', 2012, 2018, '1.6'],
  ['ميتسوبيشي', 'لانسر', 2008, 2018, '1.6'], ['سكودا', 'أوكتافيا A7', 2013, 2020, '1.4'], ['فيات', 'تيبو', 2016, 2023, '1.6'], ['فيات', '128', 1980, 2008, '1.3'],
  ['بي واي دي', 'F3', 2008, 2017, '1.5'], ['إم جي', '5', 2012, 2024, '1.5'], ['شيري', 'تيجو', 2010, 2023, '1.6'],
];

/** The shop opens ready: the common cars, and a mechanic's price list (a blanket cut off retail) — once. */
export async function ensureSetup(c: PoolClient, tenantId: string, tenantSettings: any): Promise<ApSettings> {
  const s = apSettings(tenantSettings);
  if (s.seeded && s.mechanic_list_id) return s;
  const fresh = await row<any>(c, `SELECT settings->'autoparts' AS a FROM tenants WHERE id=$1 FOR UPDATE`, [tenantId]);
  if (fresh?.a?.seeded && fresh.a.mechanic_list_id) return apSettings({ autoparts: fresh.a });
  if (!(await row(c, `SELECT 1 FROM ap_vehicles WHERE tenant_id=$1 LIMIT 1`, [tenantId]))) {
    for (const [i, [make, model, from, to, engine]] of STARTER_VEHICLES.entries())
      await c.query(`INSERT INTO ap_vehicles (tenant_id, make, model, year_from, year_to, engine, sort) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [tenantId, make, model, from, to, engine, i]);
  }
  let list = await row<any>(c, `SELECT id FROM price_lists WHERE tenant_id=$1 AND upper(code)='MECH'`, [tenantId]);
  if (!list) list = await row<any>(c, `INSERT INTO price_lists (tenant_id, code, name, kind, discount_pct, note) VALUES ($1,'MECH','سعر الميكانيكي','special',$2,'بيطلع لوحده لأي عميل متسجل ميكانيكي') RETURNING id`, [tenantId, s.mechanic_pct]);
  const out = { ...s, mechanic_list_id: list!.id, seeded: true };
  await c.query(`UPDATE tenants SET settings = jsonb_set(coalesce(settings,'{}'::jsonb), '{autoparts}', $2::jsonb, true) WHERE id=$1`, [tenantId, JSON.stringify(out)]);
  return out;
}

export const vehicleLabel = (v: any, year?: number | null) => v ? `${v.make} ${v.model}${year ? ` ${year}` : ` ${v.year_from}–${v.year_to}`}${v.engine ? ` ${v.engine}` : ''}` : '';

/* ---------------------------------------------------------------- finding a part */

/**
 * The counter's search: by the car (only what fits it, or fits anything), by a word, by a number or a barcode —
 * or both. Each part comes with its maker, origin, numbers, what is free on the shelf, its price, the price this
 * customer pays (a mechanic's list applies by itself), whether it fits the car, and how many alternatives it has.
 */
export async function findParts(c: PoolClient, ctx: ApCtx, f: { vehicle_id?: string | null; q?: string | null; customer_id?: string | null; limit?: number }): Promise<any[]> {
  const q = String(f.q || '').trim(); const n = normNo(q);
  if (!f.vehicle_id && q.length < 2) return [];
  const items = await rows<any>(c, `
    SELECT v.id AS variant_id, p.id AS product_id, p.name, v.price, v.wholesale_price, p.track_inventory, k.name AS category,
           ap.brand, coalesce(ap.origin,'other') AS origin, ap.position, coalesce(ap.universal,false) AS universal,
           (SELECT coalesce(sum(sl.on_hand - sl.reserved),0) FROM stock_levels sl WHERE sl.tenant_id=v.tenant_id AND sl.variant_id=v.id) AS free,
           (SELECT array_agg(pn.number ORDER BY pn.kind, pn.number) FROM ap_part_numbers pn WHERE pn.tenant_id=v.tenant_id AND pn.variant_id=v.id) AS numbers,
           (SELECT count(*)::int FROM ap_fitments ft WHERE ft.tenant_id=v.tenant_id AND ft.variant_id=v.id) AS fit_count,
           ($2::uuid IS NOT NULL AND EXISTS (SELECT 1 FROM ap_fitments ft WHERE ft.tenant_id=v.tenant_id AND ft.variant_id=v.id AND ft.vehicle_id=$2)) AS fits_vehicle
      FROM products p JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id
      LEFT JOIN categories k ON k.id=p.category_id AND k.tenant_id=p.tenant_id
      LEFT JOIN ap_parts ap ON ap.variant_id=v.id AND ap.tenant_id=v.tenant_id
     WHERE p.tenant_id=$1 AND p.status='active' AND p.kind='product'
       AND ($3 = '' OR p.name ILIKE $4 OR ($5 <> '' AND length($5) >= 3 AND EXISTS (SELECT 1 FROM ap_part_numbers pn WHERE pn.tenant_id=v.tenant_id AND pn.variant_id=v.id AND pn.norm LIKE $5 || '%'))
            OR EXISTS (SELECT 1 FROM barcodes b WHERE b.tenant_id=v.tenant_id AND b.variant_id=v.id AND b.code=$3))
       AND ($2::uuid IS NULL OR $3 <> '' OR coalesce(ap.universal,false) OR EXISTS (SELECT 1 FROM ap_fitments ft WHERE ft.tenant_id=v.tenant_id AND ft.variant_id=v.id AND ft.vehicle_id=$2))
     ORDER BY k.name NULLS LAST, p.name LIMIT $6`, [ctx.tenantId, f.vehicle_id ?? null, q, `%${q.replace(/[%_\\]/g, (m) => '\\' + m)}%`, n, f.limit ?? 120]);
  if (!items.length) return [];
  // alternatives: other items sharing any of these numbers
  const alts = await rows<any>(c, `SELECT a.variant_id, count(DISTINCT b.variant_id)::int AS n FROM ap_part_numbers a JOIN ap_part_numbers b ON b.tenant_id=a.tenant_id AND b.norm=a.norm AND b.variant_id<>a.variant_id
      WHERE a.tenant_id=$1 AND a.variant_id = ANY($2::uuid[]) GROUP BY a.variant_id`, [ctx.tenantId, items.map((i) => i.variant_id)]);
  const altBy = new Map(alts.map((a) => [a.variant_id, a.n]));
  const buyer = await buyerFor(c, ctx.tenantId, f.customer_id ?? null, ctx.modules);
  const steps = buyer.list ? await listPrices(c, ctx.tenantId, buyer.list.id, items.map((i) => i.variant_id)) : new Map();
  return items.map((i) => {
    const retail = num(i.price);
    const yours = buyer.customerId ? buyerPrice(buyer, retail, i.wholesale_price == null ? null : num(i.wholesale_price), 1, steps.get(i.variant_id)) : { price: retail, source: 'retail' };
    // fits: yes (on its list, or fits anything), no (has a list and this car is not on it), unknown (no list at all)
    const fits = !f.vehicle_id ? null : i.universal || i.fits_vehicle ? 'yes' : i.fit_count > 0 ? 'no' : 'unknown';
    return { variant_id: i.variant_id, product_id: i.product_id, name: i.name, category: i.category, brand: i.brand, origin: i.origin, position: i.position, universal: i.universal,
      numbers: i.numbers || [], price: retail, your_price: yours.price, price_source: yours.source, free: i.track_inventory ? num(i.free) : null, fits, fit_count: i.fit_count, alternatives: altBy.get(i.variant_id) || 0 };
  });
}

/** A part and every item that shares a number with it — the counter's «أصلي بكام، والتايواني بكام». */
export async function alternatives(c: PoolClient, ctx: ApCtx, variantId: string, customerId?: string | null): Promise<{ part: any; alternatives: any[]; vehicles: any[] }> {
  const ids = (await rows<any>(c, `SELECT DISTINCT b.variant_id FROM ap_part_numbers a JOIN ap_part_numbers b ON b.tenant_id=a.tenant_id AND b.norm=a.norm WHERE a.tenant_id=$1 AND a.variant_id=$2`, [ctx.tenantId, variantId])).map((r) => r.variant_id);
  if (!ids.includes(variantId)) ids.unshift(variantId);
  const all = await rows<any>(c, `SELECT v.id AS variant_id, p.id AS product_id, p.name, v.price, v.wholesale_price, p.track_inventory, ap.brand, coalesce(ap.origin,'other') AS origin, ap.position, ap.notes,
      (SELECT coalesce(sum(sl.on_hand - sl.reserved),0) FROM stock_levels sl WHERE sl.tenant_id=v.tenant_id AND sl.variant_id=v.id) AS free,
      (SELECT array_agg(pn.number ORDER BY pn.kind, pn.number) FROM ap_part_numbers pn WHERE pn.tenant_id=v.tenant_id AND pn.variant_id=v.id) AS numbers
    FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id LEFT JOIN ap_parts ap ON ap.variant_id=v.id AND ap.tenant_id=v.tenant_id
    WHERE v.tenant_id=$1 AND v.id = ANY($2::uuid[]) AND p.status='active'`, [ctx.tenantId, ids]);
  if (!all.find((x) => x.variant_id === variantId)) throw errors.notFound('Part');
  const buyer = await buyerFor(c, ctx.tenantId, customerId ?? null, ctx.modules);
  const steps = buyer.list ? await listPrices(c, ctx.tenantId, buyer.list.id, ids) : new Map();
  const shape = (i: any) => ({ variant_id: i.variant_id, product_id: i.product_id, name: i.name, brand: i.brand, origin: i.origin, position: i.position, notes: i.notes, numbers: i.numbers || [],
    price: num(i.price), your_price: buyer.customerId ? buyerPrice(buyer, num(i.price), i.wholesale_price == null ? null : num(i.wholesale_price), 1, steps.get(i.variant_id)).price : num(i.price),
    free: i.track_inventory ? num(i.free) : null });
  const vehicles = await rows<any>(c, `SELECT ve.* FROM ap_fitments ft JOIN ap_vehicles ve ON ve.id=ft.vehicle_id AND ve.tenant_id=ft.tenant_id WHERE ft.tenant_id=$1 AND ft.variant_id=$2 ORDER BY ve.make, ve.model, ve.year_from`, [ctx.tenantId, variantId]);
  const rank = (o: string) => ORIGINS.indexOf(o as any);
  return { part: shape(all.find((x) => x.variant_id === variantId)), alternatives: all.filter((x) => x.variant_id !== variantId).map(shape).sort((a, b) => rank(a.origin) - rank(b.origin) || a.price - b.price),
    vehicles: vehicles.map((v) => ({ id: v.id, label: vehicleLabel(v) })) };
}

/** What a part is: its maker, origin and position, its numbers, and the cars it fits — written in one go. */
export async function savePart(c: PoolClient, ctx: ApCtx, variantId: string, b: { brand?: string | null; origin: string; position?: string | null; universal?: boolean; notes?: string | null;
  numbers: { number: string; kind: 'oem' | 'brand' }[]; vehicle_ids: string[] }): Promise<void> {
  const v = await row<any>(c, `SELECT id FROM product_variants WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, variantId]);
  if (!v) throw errors.notFound('Part');
  await c.query(`INSERT INTO ap_parts (tenant_id, variant_id, brand, origin, position, universal, notes) VALUES ($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT (tenant_id, variant_id) DO UPDATE SET brand=EXCLUDED.brand, origin=EXCLUDED.origin, position=EXCLUDED.position, universal=EXCLUDED.universal, notes=EXCLUDED.notes`,
    [ctx.tenantId, variantId, b.brand ?? null, b.origin, b.position ?? null, !!b.universal, b.notes ?? null]);
  await c.query(`DELETE FROM ap_part_numbers WHERE tenant_id=$1 AND variant_id=$2`, [ctx.tenantId, variantId]);
  for (const x of b.numbers) {
    const norm = normNo(x.number);
    if (norm.length < 3) continue;
    await c.query(`INSERT INTO ap_part_numbers (tenant_id, variant_id, number, norm, kind) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (tenant_id, variant_id, norm) DO NOTHING`, [ctx.tenantId, variantId, x.number.trim(), norm, x.kind]);
  }
  await c.query(`DELETE FROM ap_fitments WHERE tenant_id=$1 AND variant_id=$2`, [ctx.tenantId, variantId]);
  if (b.vehicle_ids.length) {
    const ok = await rows<any>(c, `SELECT id FROM ap_vehicles WHERE tenant_id=$1 AND id = ANY($2::uuid[])`, [ctx.tenantId, b.vehicle_ids]);
    for (const x of ok) await c.query(`INSERT INTO ap_fitments (tenant_id, variant_id, vehicle_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [ctx.tenantId, variantId, x.id]);
  }
}

/* ---------------------------------------------------------------- cars, mechanics, the counter */

export async function carsOf(c: PoolClient, tenantId: string, customerId: string): Promise<any[]> {
  return (await rows<any>(c, `SELECT ca.*, ve.make, ve.model, ve.year_from, ve.year_to, ve.engine FROM ap_cars ca LEFT JOIN ap_vehicles ve ON ve.id=ca.vehicle_id AND ve.tenant_id=ca.tenant_id
      WHERE ca.tenant_id=$1 AND ca.customer_id=$2 AND ca.status='active' ORDER BY ca.created_at`, [tenantId, customerId])).map(carOut);
}
export const carOut = (x: any) => ({ id: x.id, customer_id: x.customer_id, vehicle_id: x.vehicle_id, year: x.year, plate_letters: x.plate_letters, plate_numbers: x.plate_numbers, chassis: x.chassis, color: x.color, notes: x.notes,
  label: x.make ? `${x.make} ${x.model}${x.year ? ` ${x.year}` : ''}${x.engine ? ` ${x.engine}` : ''}` : null });

/** A mechanic buys at the mechanic's price, on account up to a limit — set once on the customer. */
export async function makeMechanic(c: PoolClient, ctx: ApCtx, customerId: string, on: boolean, creditLimit: number | null, settings: ApSettings): Promise<any> {
  const r = await row<any>(c, `UPDATE customers SET price_list_id=$3, kind=$4,
        tags = CASE WHEN $5 THEN (SELECT array_agg(DISTINCT t) FROM unnest(tags || ARRAY['ميكانيكي']) t) ELSE array_remove(tags, 'ميكانيكي') END,
        credit_limit = coalesce($6, credit_limit)
      WHERE tenant_id=$1 AND id=$2 RETURNING id, name, tags, credit_limit, price_list_id`, [ctx.tenantId, customerId, on ? settings.mechanic_list_id : null, on ? 'wholesale' : 'retail', on, creditLimit]);
  if (!r) throw errors.notFound('Customer');
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: on ? 'autoparts.mechanic_on' : 'autoparts.mechanic_off', target: { type: 'customer', id: customerId, label: r.name } });
  return r;
}

/** The counter's invoice: the customer's prices apply by themselves, and the car is written on it for its history. */
export async function sellParts(c: PoolClient, ctx: ApCtx, pos: PosCtx, b: { lines: { variant_id: string; qty: number }[]; customer_id?: string | null; car_id?: string | null; payments: PaymentIn[]; request_id?: string | null }): Promise<any> {
  if (!b.lines.length) throw errors.validation('Nothing to sell', 'ضيف قطعة واحدة على الأقل');
  let note: string | null = null;
  if (b.car_id) {
    const car = await row<any>(c, `SELECT ca.*, ve.make, ve.model, ve.engine FROM ap_cars ca LEFT JOIN ap_vehicles ve ON ve.id=ca.vehicle_id AND ve.tenant_id=ca.tenant_id WHERE ca.tenant_id=$1 AND ca.id=$2`, [ctx.tenantId, b.car_id]);
    if (!car) throw errors.notFound('Car');
    if (b.customer_id && car.customer_id !== b.customer_id) throw errors.validation('Another customer\'s car', 'العربية دي لعميل تاني');
    note = [carOut(car).label, [car.plate_letters, car.plate_numbers].filter(Boolean).join(' ')].filter(Boolean).join(' — ') || null;
  }
  const sale = await completeSale(c, pos, { lines: b.lines.map((l) => ({ variant_id: l.variant_id, qty: l.qty })), customer_id: b.customer_id ?? null, payments: b.payments, note } as any);
  if (b.car_id) await c.query(`INSERT INTO ap_sale_cars (tenant_id, sale_id, car_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [ctx.tenantId, sale.id, b.car_id]);
  if (b.request_id) await c.query(`UPDATE ap_requests SET status='done', done_at=now(), sale_id=$3 WHERE tenant_id=$1 AND id=$2 AND status IN ('open','ordered','arrived')`, [ctx.tenantId, b.request_id, sale.id]);
  return sale;
}

/** A car's history: every invoice it was on, newest first, with what was fitted. */
export async function carHistory(c: PoolClient, tenantId: string, carId: string): Promise<any[]> {
  return (await rows<any>(c, `SELECT s.id, s.code, s.total, s.created_at,
        (SELECT json_agg(json_build_object('name', sl.name, 'qty', sl.qty) ORDER BY sl.sort) FROM sale_lines sl WHERE sl.tenant_id=s.tenant_id AND sl.sale_id=s.id) AS lines
      FROM ap_sale_cars sc JOIN sales s ON s.id=sc.sale_id AND s.tenant_id=sc.tenant_id WHERE sc.tenant_id=$1 AND sc.car_id=$2 ORDER BY s.created_at DESC LIMIT 50`, [tenantId, carId]))
    .map((s) => ({ ...s, total: num(s.total) }));
}

/* ---------------------------------------------------------------- parts asked for */

export async function createRequest(c: PoolClient, ctx: ApCtx, b: { customer_id?: string | null; customer_label: string; phone?: string | null; car_id?: string | null; vehicle_id?: string | null; vehicle_label?: string | null;
  part_text: string; number?: string | null; variant_id?: string | null; qty?: number; source: 'counter' | 'online'; notes?: string | null; branch_id?: string | null }): Promise<any> {
  let vehicleLabelText = b.vehicle_label ?? null;
  if (!vehicleLabelText && (b.car_id || b.vehicle_id)) {
    const car = b.car_id ? await row<any>(c, `SELECT ca.year, ve.* FROM ap_cars ca LEFT JOIN ap_vehicles ve ON ve.id=ca.vehicle_id AND ve.tenant_id=ca.tenant_id WHERE ca.tenant_id=$1 AND ca.id=$2`, [ctx.tenantId, b.car_id]) : null;
    const ve = !car && b.vehicle_id ? await row<any>(c, `SELECT * FROM ap_vehicles WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, b.vehicle_id]) : null;
    vehicleLabelText = car?.make ? vehicleLabel(car, car.year) : ve ? vehicleLabel(ve) : null;
  }
  const code = `R-${String(await nextCounter(c, ctx.tenantId, 'ap_request')).padStart(5, '0')}`;
  return row<any>(c, `INSERT INTO ap_requests (tenant_id, code, branch_id, customer_id, customer_label, phone, car_id, vehicle_id, vehicle_label, part_text, number, variant_id, qty, source, notes, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
    [ctx.tenantId, code, b.branch_id ?? null, b.customer_id ?? null, b.customer_label, b.phone ?? null, b.car_id ?? null, b.vehicle_id ?? null, vehicleLabelText, b.part_text, b.number ?? null, b.variant_id ?? null, b.qty ?? 1, b.source, b.notes ?? null, ctx.userId]);
}
/** Ordered from the supplier, then here: the customer hears it came, once. */
export async function moveRequest(c: PoolClient, ctx: ApCtx, id: string, to: 'ordered' | 'arrived' | 'cancelled', variantId?: string | null): Promise<any> {
  const from: Record<string, string[]> = { ordered: ['open'], arrived: ['open', 'ordered'], cancelled: ['open', 'ordered', 'arrived'] };
  const r = await row<any>(c, `UPDATE ap_requests SET status=$3, variant_id=coalesce($4, variant_id),
        ordered_at = CASE WHEN $3='ordered' THEN now() ELSE ordered_at END, arrived_at = CASE WHEN $3='arrived' THEN now() ELSE arrived_at END
      WHERE tenant_id=$1 AND id=$2 AND status = ANY($5::text[]) RETURNING *`, [ctx.tenantId, id, to, variantId ?? null, from[to]]);
  if (!r) throw errors.state('Not in that state', 'الطلب ده مش في الحالة دي');
  if (to === 'arrived' && (r.customer_id || r.phone)) {
    const store = await storeInfo(c, ctx.tenantId);
    if (store?.whatsapp) {
      const sent = await queueMessage(c, ctx.tenantId, {
        event: 'part_request_arrived', customerId: r.customer_id, phone: r.customer_id ? null : r.phone, label: r.customer_label,
        vars: { customer: r.customer_label, part: r.part_text, car: r.vehicle_label || '', code: r.code },
        docType: 'ap_request', docId: r.id, docCode: r.code, dedupeKey: `part_request_arrived:${r.id}`,
      } as any, store).catch(() => ({ ok: false }));
      if ((sent as any).ok) await c.query(`UPDATE ap_requests SET notified_at=now() WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id]);
    }
  }
  return r;
}

/** A customer at the counter, by phone: found, or made. */
export async function customerByPhone(c: PoolClient, ctx: ApCtx, name: string, phoneIn: string): Promise<string> {
  const phones = phoneCandidates(phoneIn, ctx.country);
  const had = phones.length ? await row<any>(c, `SELECT id FROM customers WHERE tenant_id=$1 AND phone = ANY($2::text[]) LIMIT 1`, [ctx.tenantId, phones]) : null;
  if (had) return had.id;
  const code = `CUS-${String(await nextCounter(c, ctx.tenantId, 'customer')).padStart(6, '0')}`;
  return (await row<any>(c, `INSERT INTO customers(tenant_id, code, name, phone, status, created_by) VALUES ($1,$2,$3,$4,'active',$5) RETURNING id`, [ctx.tenantId, code, name, phones[0] ?? phoneIn, ctx.userId]))!.id;
}
export { m2 };
