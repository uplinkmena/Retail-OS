import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor, auditIn } from '../../platform/audit';
import { num } from '../inventory/service';
import { nextCounter, writeProduct } from '../catalog/service';
import { unitDef } from '../../catalog/units';
import { priceCart, taxConfig } from '../pos/service';
import { completeSale, type PosCtx } from '../pos/sales';
import { buyerFor } from '../pricing/lists';

/**
 * Building materials and timber (docs/CONTRACTORS.md): a contractor's sites, quotes honoured at their price, trips to the
 * site, and the timber yard's volume and cutting arithmetic. Selling by the ton, the bag, the metre or the carton is the
 * till's own packs (product_units): one cement bag is the unit, a ton is a pack of 20.
 */

export type CtCtx = { tenantId: string; actor: Actor; userId: string | null; userLabel: string; timezone: string; settings: any; modules: Set<string> };
const r2 = (n: number) => Math.round(n * 100) / 100;

/* ---------------------------------------------------------------- the timber yard's arithmetic */

/** Cubic metres of sawn timber: length × width × thickness (centimetres) × count. Three places, as timber is sold. */
export function volumeM3(pieces: { l: number; w: number; t: number; n: number }[]): number {
  const cm3 = pieces.reduce((s, p) => s + Math.max(0, p.l) * Math.max(0, p.w) * Math.max(0, p.t) * Math.max(0, Math.round(p.n)), 0);
  return Math.round((cm3 / 1e6) * 1000) / 1000;
}

export type Piece = { label: string; w: number; h: number; qty: number };
export type Placed = { label: string; x: number; y: number; w: number; h: number; rot: boolean };
/**
 * Lays the pieces out on sheets for a panel saw, the way a carpenter does by hand: biggest first, in strips across the sheet
 * (a strip is one rip cut, then each piece is one cross cut), a piece turned only when it fits better turned. Every cut
 * loses the saw's width. Not the tightest packing there is, but one the saw can follow, and it never puts a piece past an edge.
 */
export function layoutSheets(pieces: Piece[], sheetW: number, sheetH: number, kerf = 0.4): { sheets: { sheet: number; placed: Placed[] }[]; cuts: number; used_pct: number; unplaced: string[] } {
  const all: { label: string; w: number; h: number }[] = [];
  for (const p of pieces) for (let i = 0; i < Math.max(0, Math.round(p.qty)); i++) all.push({ label: p.label, w: p.w, h: p.h });
  // each piece the long way along the strip, tallest strips first
  const items = all.map((p) => (p.h > p.w ? { ...p, w: p.h, h: p.w, rot: true } : { ...p, rot: false })).sort((a, b) => b.h - a.h || b.w - a.w);
  const unplaced: string[] = [];
  type Strip = { y: number; h: number; x: number };
  const sheets: { sheet: number; placed: Placed[]; strips: Strip[]; usedH: number }[] = [];
  let cuts = 0;
  for (const it of items) {
    let fit = (w: number, h: number) => w <= sheetW + 1e-9 && h <= sheetH + 1e-9;
    let pw = it.w, ph = it.h, rot = it.rot;
    if (!fit(pw, ph)) { if (fit(ph, pw)) { [pw, ph] = [ph, pw]; rot = !rot; } else { unplaced.push(it.label); continue; } }
    let done = false;
    for (const s of sheets) {
      for (const st of s.strips) {
        if (ph <= st.h + 1e-9 && st.x + pw <= sheetW + 1e-9) { s.placed.push({ label: it.label, x: st.x, y: st.y, w: pw, h: ph, rot }); st.x += pw + kerf; cuts++; done = true; break; }
      }
      if (done) break;
      if (s.usedH + ph <= sheetH + 1e-9) { const st = { y: s.usedH, h: ph, x: pw + kerf }; s.strips.push(st); s.usedH += ph + kerf; s.placed.push({ label: it.label, x: 0, y: st.y, w: pw, h: ph, rot }); cuts += 2; done = true; break; }
    }
    if (!done) { sheets.push({ sheet: sheets.length + 1, placed: [{ label: it.label, x: 0, y: 0, w: pw, h: ph, rot }], strips: [{ y: 0, h: ph, x: pw + kerf }], usedH: ph + kerf }); cuts += 2; }
  }
  const area = sheets.reduce((s, sh) => s + sh.placed.reduce((a, p) => a + p.w * p.h, 0), 0);
  const used = sheets.length ? Math.round((area / (sheets.length * sheetW * sheetH)) * 1000) / 10 : 0;
  return { sheets: sheets.map((s) => ({ sheet: s.sheet, placed: s.placed })), cuts, used_pct: used, unplaced };
}

/* ---------------------------------------------------------------- the ready lists */

type StarterItem = [name: string, category: string, unit: string, pack?: [unit: string, factor: number]];
export const STARTER: Record<'materials' | 'timber', StarterItem[]> = {
  materials: [
    ['أسمنت بورتلاندي', 'أسمنت وجبس', 'bag', ['ton', 20]], ['أسمنت أبيض', 'أسمنت وجبس', 'bag'], ['جبس بلدي', 'أسمنت وجبس', 'bag'],
    ['حديد تسليح 10 مم', 'حديد ومعادن', 'kg', ['ton', 1000]], ['حديد تسليح 12 مم', 'حديد ومعادن', 'kg', ['ton', 1000]], ['حديد تسليح 16 مم', 'حديد ومعادن', 'kg', ['ton', 1000]],
    ['طوب أحمر', 'طوب ورمل وزلط', 'piece', ['thousand', 1000]], ['رمل', 'طوب ورمل وزلط', 'm3'], ['زلط', 'طوب ورمل وزلط', 'm3'],
    ['سيراميك أرضيات 60×60', 'سيراميك وبورسلين', 'm2', ['carton', 1.44]], ['بورسلين 60×120', 'سيراميك وبورسلين', 'm2', ['carton', 1.44]],
    ['ماسورة PVC 4 بوصة', 'مواسير ووصلات', 'meter', ['bar', 4]], ['ماسورة بي بي آر 25 مم', 'مواسير ووصلات', 'meter', ['bar', 4]],
    ['سلك كهرباء 2 مم', 'كهرباء وأسلاك', 'meter', ['roll', 100]], ['سلك كهرباء 3 مم', 'كهرباء وأسلاك', 'meter', ['roll', 100]],
    ['خلاط حوض', 'أدوات صحية', 'piece'], ['دهان بلاستيك أبيض', 'دهانات', 'piece'],
  ],
  timber: [
    ['خشب موسكي', 'خشب موسكي', 'm3'], ['خشب سويدي', 'خشب سويدي', 'm3'], ['خشب زان', 'خشب زان', 'm3'], ['خشب ماهوجني', 'ماهوجني وأرو', 'm3'],
    ['MDF 18 مم', 'MDF', 'sheet'], ['MDF 16 مم', 'MDF', 'sheet'], ['كونتر 18 مم', 'كونتر وأبلاكاش', 'sheet'], ['أبلاكاش 4 مم', 'كونتر وأبلاكاش', 'sheet'],
    ['قشرة زان', 'قشرة وفورمايكا', 'sheet'], ['مسمار 5 سم', 'إكسسوارات ومسامير', 'kg'],
  ],
};
/** Two lines the invoice needs: the delivery to the site, and (timber) one cut of the saw. Never stocked. */
export const DELIVERY_NAME = 'نولون توصيل';
export const CUT_NAME = 'تقطيع على المقاس (للقطعة)';
const WRITE = (ctx: CtCtx) => ({ tenantId: ctx.tenantId, userId: ctx.userId || '', modules: ctx.modules, canPrice: true, canCost: true, settings: ctx.settings, actor: ctx.actor });

async function unitId(c: PoolClient, tenantId: string, code: string): Promise<string> {
  const u = await row<any>(c, `SELECT id FROM units WHERE tenant_id=$1 AND lower(code)=lower($2)`, [tenantId, code]);
  if (u) return u.id;
  const d = unitDef(code);
  if (!d) throw errors.state('Unknown unit', `الوحدة ${code} مش معروفة`);
  return (await row<any>(c, `INSERT INTO units(tenant_id, code, name, name_en, symbol, kind, allows_decimal, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,99) RETURNING id`, [tenantId, d.code, d.ar, d.en, d.symbol, d.kind, d.decimal]))!.id;
}
async function categoryId(c: PoolClient, tenantId: string, name: string): Promise<string> {
  const cat = await row<any>(c, `SELECT id FROM categories WHERE tenant_id=$1 AND name=$2 AND status='active'`, [tenantId, name]);
  if (cat) return cat.id;
  return (await row<any>(c, `INSERT INTO categories (tenant_id, name, sort) VALUES ($1,$2,(SELECT coalesce(max(sort),0)+1 FROM categories WHERE tenant_id=$1)) RETURNING id`, [tenantId, name]))!.id;
}
/** A never-stocked line (delivery, a saw cut), made once. */
export async function serviceLine(c: PoolClient, ctx: CtCtx, name: string, price = 0): Promise<string> {
  const v = await row<any>(c, `SELECT v.id FROM products p JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id AND v.is_default WHERE p.tenant_id=$1 AND p.name=$2 AND p.status<>'archived'`, [ctx.tenantId, name]);
  if (v) return v.id;
  const pid = await writeProduct(c, WRITE(ctx), { kind: 'product', name, base_unit_id: await unitId(c, ctx.tenantId, 'piece'), track_inventory: false, sold_by_weight: false, track_expiry: false, serial_kind: 'none', status: 'active', variants: [{ price }] });
  return (await row<any>(c, `SELECT id FROM product_variants WHERE tenant_id=$1 AND product_id=$2 AND is_default`, [ctx.tenantId, pid]))!.id;
}
/** «ابدأ بقايمة جاهزة»: the usual goods with the unit they are counted in and the pack they are also sold in. Safe to run twice. */
export async function starter(c: PoolClient, ctx: CtCtx, kind: 'materials' | 'timber'): Promise<{ products: number }> {
  let products = 0;
  for (const [name, cat, unit, pack] of STARTER[kind]) {
    if (await row(c, `SELECT 1 FROM products WHERE tenant_id=$1 AND name=$2 AND status<>'archived'`, [ctx.tenantId, name])) continue;
    const base = await unitId(c, ctx.tenantId, unit);
    const units = pack ? [{ unit_id: await unitId(c, ctx.tenantId, pack[0]), factor: pack[1], for_sale: true, for_purchase: true }] : [];
    await writeProduct(c, WRITE(ctx), { kind: 'product', name, category_id: await categoryId(c, ctx.tenantId, cat), base_unit_id: base, track_inventory: true, sold_by_weight: false, track_expiry: false, serial_kind: 'none', status: 'active', variants: [{ price: 0 }], units });
    products++;
  }
  await serviceLine(c, ctx, DELIVERY_NAME);
  if (kind === 'timber') await serviceLine(c, ctx, CUT_NAME, 5);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'contractors.starter', target: { type: 'tenant', id: ctx.tenantId, label: kind }, after: { products } });
  return { products };
}

/* ---------------------------------------------------------------- sites */

export async function saveSite(c: PoolClient, ctx: CtCtx, b: { id?: string | null; customer_id: string; name: string; address?: string | null; map_url?: string | null; contact_name?: string | null; contact_phone?: string | null; notes?: string | null; status?: 'active' | 'closed' }): Promise<any> {
  if (!(await row(c, `SELECT 1 FROM customers WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, b.customer_id]))) throw errors.notFound('Customer');
  if (b.id) {
    const s = await row<any>(c, `UPDATE ct_sites SET name=$3, address=$4, map_url=$5, contact_name=$6, contact_phone=$7, notes=$8, status=coalesce($9, status) WHERE tenant_id=$1 AND id=$2 AND customer_id=$10 RETURNING *`,
      [ctx.tenantId, b.id, b.name, b.address ?? null, b.map_url ?? null, b.contact_name ?? null, b.contact_phone ?? null, b.notes ?? null, b.status ?? null, b.customer_id]);
    if (!s) throw errors.notFound('Site');
    return s;
  }
  const s = await row<any>(c, `INSERT INTO ct_sites (tenant_id, customer_id, name, address, map_url, contact_name, contact_phone, notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [ctx.tenantId, b.customer_id, b.name, b.address ?? null, b.map_url ?? null, b.contact_name ?? null, b.contact_phone ?? null, b.notes ?? null]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'contractors.site_created', target: { type: 'ct_site', id: s!.id, label: b.name } });
  return s;
}

/** A contractor's account: the balance on the customer ledger, each site with what went there, recent invoices, quotes and trips. */
export async function statement(c: PoolClient, tenantId: string, customerId: string): Promise<any> {
  const cu = await row<any>(c, `SELECT id, name, phone, credit_limit FROM customers WHERE tenant_id=$1 AND id=$2`, [tenantId, customerId]);
  if (!cu) throw errors.notFound('Customer');
  const bal = await row<any>(c, `SELECT coalesce(sum(amount),0) AS balance FROM customer_ledger WHERE tenant_id=$1 AND customer_id=$2`, [tenantId, customerId]).catch(() => ({ balance: 0 }));
  const sites = await rows<any>(c, `SELECT st.*, (SELECT coalesce(sum(s.total),0) FROM ct_sale_sites ss JOIN sales s ON s.id=ss.sale_id AND s.tenant_id=ss.tenant_id WHERE ss.tenant_id=st.tenant_id AND ss.site_id=st.id AND s.status='completed') AS bought,
        (SELECT count(*)::int FROM ct_trips tr WHERE tr.tenant_id=st.tenant_id AND tr.site_id=st.id AND tr.status='delivered') AS trips
      FROM ct_sites st WHERE st.tenant_id=$1 AND st.customer_id=$2 ORDER BY st.status, st.created_at DESC`, [tenantId, customerId]);
  const sales = await rows<any>(c, `SELECT s.id, s.code, s.total, s.created_at, st.name AS site FROM sales s LEFT JOIN ct_sale_sites ss ON ss.sale_id=s.id AND ss.tenant_id=s.tenant_id LEFT JOIN ct_sites st ON st.id=ss.site_id AND st.tenant_id=ss.tenant_id
     WHERE s.tenant_id=$1 AND s.customer_id=$2 AND s.status='completed' ORDER BY s.created_at DESC LIMIT 30`, [tenantId, customerId]);
  const quotes = await rows<any>(c, `SELECT id, code, total, status, created_at, valid_until FROM ct_quotes WHERE tenant_id=$1 AND customer_id=$2 ORDER BY created_at DESC LIMIT 20`, [tenantId, customerId]);
  const trips = await rows<any>(c, `SELECT id, code, status, scheduled_at, delivered_at, site_id FROM ct_trips WHERE tenant_id=$1 AND customer_id=$2 ORDER BY created_at DESC LIMIT 20`, [tenantId, customerId]);
  return { customer: { ...cu, credit_limit: cu.credit_limit == null ? null : num(cu.credit_limit) }, balance: num(bal?.balance),
    sites: sites.map((s) => ({ ...s, bought: num(s.bought) })), sales: sales.map((s) => ({ ...s, total: num(s.total) })), quotes: quotes.map((q) => ({ ...q, total: num(q.total) })), trips };
}

/* ---------------------------------------------------------------- quotes */

export type QuoteLineIn = { variant_id: string; pack_id?: string | null; qty: number; unit_price?: number | null; spec?: any };
/** Prices the quote the way the till would for this customer (their price list), at the seller's typed price where given. */
export async function priceQuote(c: PoolClient, ctx: CtCtx, b: { customer_id?: string | null; lines: QuoteLineIn[]; discount?: number; branch_id?: string | null }) {
  if (!b.lines.length) throw errors.validation('Add a line', 'ضيف صنف واحد على الأقل');
  const packIds = b.lines.map((l) => l.pack_id).filter(Boolean) as string[];
  const packs = new Map((packIds.length ? await rows<any>(c, `SELECT pu.id, pu.product_id, pu.factor, u.name, u.symbol FROM product_units pu JOIN units u ON u.id=pu.unit_id AND u.tenant_id=pu.tenant_id WHERE pu.tenant_id=$1 AND pu.id = ANY($2::uuid[])`, [ctx.tenantId, packIds]) : []).map((p) => [p.id, p]));
  const cartLines = b.lines.map((l) => {
    const pk = l.pack_id ? packs.get(l.pack_id) : null;
    if (l.pack_id && !pk) throw errors.validation('Unknown pack', 'العبوة دي مش موجودة');
    const factor = pk ? num(pk.factor) : 1;
    return { variant_id: l.variant_id, qty: Math.round(l.qty * factor * 10000) / 10000, pack_id: l.pack_id || null, unit_price: l.unit_price != null ? Math.round((l.unit_price / factor) * 10000) / 10000 : null };
  });
  const buyer = await buyerFor(c, ctx.tenantId, b.customer_id ?? null, ctx.modules);
  const cart = await priceCart(c, { tenantId: ctx.tenantId, tax: taxConfig(ctx.settings), canOverridePrice: true, modules: ctx.modules, buyer, branchId: b.branch_id ?? null, channel: 'pos', timezone: ctx.timezone, offers: true } as any,
    { lines: cartLines as any, discount_amount: b.discount || 0 });
  const lines = cart.lines.map((pl: any, i: number) => {
    const l = b.lines[i]; const pk = l.pack_id ? packs.get(l.pack_id) : null; const factor = pk ? num(pk.factor) : 1;
    return { variant_id: pl.variant_id, name: pl.name, pack_id: l.pack_id || null, pack_name: pk?.name ?? null, factor, qty: l.qty, unit_label: pk?.symbol ?? pl.unit_label, unit_price: r2(pl.unit_price * factor), amount: r2(pl.total), spec: l.spec ?? null };
  });
  return { lines, subtotal: r2(lines.reduce((s, l) => s + l.amount, 0)), discount: r2(cart.invoice_discount || 0), total: r2(cart.total) };
}

export async function saveQuote(c: PoolClient, ctx: CtCtx, b: {
  id?: string | null; branch_id?: string | null; customer_id?: string | null; customer_label: string; phone?: string | null; site_id?: string | null;
  lines: QuoteLineIn[]; discount?: number; delivery_fee?: number; valid_days?: number; notes?: string | null;
}): Promise<any> {
  if (b.site_id && !(await row(c, `SELECT 1 FROM ct_sites WHERE tenant_id=$1 AND id=$2 AND ($3::uuid IS NULL OR customer_id=$3)`, [ctx.tenantId, b.site_id, b.customer_id ?? null]))) throw errors.validation('Another customer\'s site', 'الموقع ده مش لنفس العميل');
  const p = await priceQuote(c, ctx, b);
  const fee = r2(b.delivery_fee || 0);
  const total = r2(p.total + fee);
  const valid = new Date(Date.now() + (b.valid_days ?? 7) * 86400000).toLocaleDateString('en-CA', { timeZone: ctx.timezone });
  if (b.id) {
    const q = await row<any>(c, `UPDATE ct_quotes SET customer_id=$3, customer_label=$4, phone=$5, site_id=$6, lines=$7, subtotal=$8, discount=$9, delivery_fee=$10, total=$11, valid_until=$12, notes=$13
        WHERE tenant_id=$1 AND id=$2 AND status IN ('draft','sent') RETURNING *`, [ctx.tenantId, b.id, b.customer_id ?? null, b.customer_label, b.phone ?? null, b.site_id ?? null, JSON.stringify(p.lines), p.subtotal, p.discount, fee, total, valid, b.notes ?? null]);
    if (!q) throw errors.state('Not editable', 'العرض ده اتحوّل لفاتورة أو اتلغى');
    return quoteOut(q);
  }
  const code = `Q-${String(await nextCounter(c, ctx.tenantId, 'ct_quote')).padStart(5, '0')}`;
  const q = await row<any>(c, `INSERT INTO ct_quotes (tenant_id, code, branch_id, customer_id, customer_label, phone, site_id, lines, subtotal, discount, delivery_fee, total, valid_until, notes, created_by, by_label)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
    [ctx.tenantId, code, b.branch_id ?? null, b.customer_id ?? null, b.customer_label, b.phone ?? null, b.site_id ?? null, JSON.stringify(p.lines), p.subtotal, p.discount, fee, total, valid, b.notes ?? null, ctx.userId, ctx.userLabel]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'contractors.quote_created', target: { type: 'ct_quote', id: q!.id, label: code }, after: { total } });
  return quoteOut(q);
}

export const quoteOut = (q: any) => q && ({ ...q, subtotal: num(q.subtotal), discount: num(q.discount), delivery_fee: num(q.delivery_fee), total: num(q.total),
  valid_until: q.valid_until ? String(q.valid_until instanceof Date ? q.valid_until.toISOString() : q.valid_until).slice(0, 10) : null,
  lines: (q.lines || []).map((l: any) => ({ ...l, qty: num(l.qty), factor: num(l.factor) || 1, unit_price: num(l.unit_price), amount: num(l.amount) })) });

/**
 * The quote becomes the invoice at the prices it promised (the offers of today do not change a price already agreed), with the
 * delivery as its own line, the site written on it, and a trip booked when asked. Paid now, on account, or part of each.
 */
export async function convertQuote(c: PoolClient, ctx: CtCtx, pos: PosCtx, id: string, b: { payments: { method: string; amount: number; reference?: string | null }[]; trip?: { scheduled_at?: string | null; vehicle?: string | null; driver?: string | null; driver_phone?: string | null } | null }): Promise<any> {
  const q = quoteOut(await row<any>(c, `SELECT * FROM ct_quotes WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, id]));
  if (!q) throw errors.notFound('Quote');
  if (q.status === 'converted') throw errors.state('Already invoiced', 'العرض ده اتحوّل لفاتورة قبل كده');
  if (q.status === 'cancelled') throw errors.state('Cancelled', 'العرض ده اتلغى');
  if (b.payments.some((p) => p.method === 'credit') && !q.customer_id) throw errors.validation('On account needs a customer', 'الآجل محتاج عميل متسجل');
  const lines: any[] = q.lines.map((l: any) => ({ variant_id: l.variant_id, qty: Math.round(l.qty * l.factor * 10000) / 10000, pack_id: l.pack_id || null, unit_price: Math.round((l.unit_price / l.factor) * 10000) / 10000 }));
  if (q.delivery_fee > 0) lines.push({ variant_id: await serviceLine(c, ctx, DELIVERY_NAME), qty: 1, unit_price: q.delivery_fee });
  const agreed: PosCtx = { ...pos, offers: false, pos: { ...pos.pos, price_override: true, max_discount_pct: 100 }, authorized: { userId: ctx.userId || '', label: ctx.userLabel, actions: new Set(['pos.price_override', 'pos.discount']) } };
  const sale = await completeSale(c, agreed, { lines, customer_id: q.customer_id, discount_amount: q.discount || null, payments: b.payments as any, note: `عرض سعر ${q.code}` } as any);
  if (q.site_id) await c.query(`INSERT INTO ct_sale_sites (tenant_id, sale_id, site_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [ctx.tenantId, sale.id, q.site_id]);
  await c.query(`UPDATE ct_quotes SET status='converted', sale_id=$3, converted_at=now() WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id, sale.id]);
  let trip = null;
  if (b.trip) trip = await createTrip(c, ctx, { customer_id: q.customer_id, customer_label: q.customer_label, site_id: q.site_id, sale_id: sale.id, quote_id: q.id, fee: q.delivery_fee,
    items: q.lines.map((l: any) => ({ name: l.name, qty: l.qty, unit: l.pack_name || l.unit_label })), ...b.trip });
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'contractors.quote_converted', target: { type: 'ct_quote', id, label: q.code }, after: { sale: sale.code, total: sale.total } });
  return { sale: { id: sale.id, code: sale.code, total: num(sale.total) }, trip };
}

/* ---------------------------------------------------------------- trips */

export async function createTrip(c: PoolClient, ctx: CtCtx, b: { branch_id?: string | null; customer_id?: string | null; customer_label?: string | null; site_id?: string | null; address?: string | null; sale_id?: string | null; quote_id?: string | null;
  items?: { name: string; qty: number; unit?: string | null }[]; vehicle?: string | null; driver?: string | null; driver_phone?: string | null; fee?: number; scheduled_at?: string | null; notes?: string | null }): Promise<any> {
  let label = b.customer_label || null; let address = b.address ?? null;
  if (b.site_id) {
    const st = await row<any>(c, `SELECT st.*, cu.name AS customer_name FROM ct_sites st JOIN customers cu ON cu.id=st.customer_id AND cu.tenant_id=st.tenant_id WHERE st.tenant_id=$1 AND st.id=$2`, [ctx.tenantId, b.site_id]);
    if (!st) throw errors.notFound('Site');
    if (b.customer_id && st.customer_id !== b.customer_id) throw errors.validation('Another customer\'s site', 'الموقع ده مش لنفس العميل');
    label = label || st.customer_name; address = address || [st.name, st.address].filter(Boolean).join('، ');
  }
  if (!label && b.customer_id) label = (await row<any>(c, `SELECT name FROM customers WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, b.customer_id]))?.name ?? null;
  if (!label) throw errors.validation('Who is it for', 'اكتب النقلة لمين');
  const code = `TR-${String(await nextCounter(c, ctx.tenantId, 'ct_trip')).padStart(5, '0')}`;
  const tr = await row<any>(c, `INSERT INTO ct_trips (tenant_id, code, branch_id, customer_id, customer_label, site_id, address, sale_id, quote_id, items, vehicle, driver, driver_phone, fee, scheduled_at, notes, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *`,
    [ctx.tenantId, code, b.branch_id ?? null, b.customer_id ?? null, label, b.site_id ?? null, address, b.sale_id ?? null, b.quote_id ?? null, JSON.stringify(b.items || []), b.vehicle ?? null, b.driver ?? null, b.driver_phone ?? null, r2(b.fee || 0), b.scheduled_at ?? null, b.notes ?? null, ctx.userId]);
  return tripOut(tr);
}
const NEXT: Record<string, string[]> = { on_way: ['scheduled'], delivered: ['scheduled', 'on_way'], cancelled: ['scheduled', 'on_way'] };
export async function moveTrip(c: PoolClient, ctx: CtCtx, id: string, to: 'on_way' | 'delivered' | 'cancelled', b: { received_by?: string | null } = {}): Promise<any> {
  const tr = await row<any>(c, `UPDATE ct_trips SET status=$3, left_at = CASE WHEN $3='on_way' THEN now() ELSE left_at END, delivered_at = CASE WHEN $3='delivered' THEN now() ELSE delivered_at END,
        received_by = CASE WHEN $3='delivered' THEN $5 ELSE received_by END WHERE tenant_id=$1 AND id=$2 AND status = ANY($4::text[]) RETURNING *`, [ctx.tenantId, id, to, NEXT[to], b.received_by ?? null]);
  if (!tr) throw errors.state('Not in that state', 'النقلة مش في الحالة دي');
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: `contractors.trip_${to}`, target: { type: 'ct_trip', id, label: tr.code } });
  return tripOut(tr);
}
export const tripOut = (t: any) => t && ({ ...t, fee: num(t.fee) });

/* ---------------------------------------------------------------- the timber yard's cutting lists */

/** The price of one saw cut: the «تقطيع» line's own price, so the owner changes it like any price. */
export async function cutPrice(c: PoolClient, ctx: CtCtx): Promise<{ variant_id: string; price: number }> {
  const id = await serviceLine(c, ctx, CUT_NAME, 5);
  const v = await row<any>(c, `SELECT price FROM product_variants WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id]);
  return { variant_id: id, price: num(v?.price) };
}

export async function saveCutList(c: PoolClient, ctx: CtCtx, b: { customer_id?: string | null; customer_label: string; phone?: string | null; sheet_variant_id?: string | null; sheet_name?: string | null;
  sheet_w: number; sheet_h: number; kerf?: number; pieces: Piece[]; notes?: string | null }): Promise<any> {
  let sheetName = b.sheet_name || null;
  if (b.sheet_variant_id) {
    const v = await row<any>(c, `SELECT p.name FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id WHERE v.tenant_id=$1 AND v.id=$2`, [ctx.tenantId, b.sheet_variant_id]);
    if (!v) throw errors.notFound('Sheet');
    sheetName = sheetName || v.name;
  }
  if (!sheetName) throw errors.validation('Which sheet', 'اختار اللوح اللي هيتقطع منه');
  const lay = layoutSheets(b.pieces, b.sheet_w, b.sheet_h, b.kerf ?? 0.4);
  if (lay.unplaced.length) throw errors.validation('A piece bigger than the sheet', `القطعة «${lay.unplaced[0]}» أكبر من اللوح`);
  const price = (await cutPrice(c, ctx)).price;
  const code = `CUT-${String(await nextCounter(c, ctx.tenantId, 'tm_cut')).padStart(5, '0')}`;
  const cl = await row<any>(c, `INSERT INTO tm_cut_lists (tenant_id, code, customer_id, customer_label, phone, sheet_variant_id, sheet_name, sheet_w, sheet_h, kerf, pieces, layout, sheets, cuts, used_pct, cut_price, notes, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING *`,
    [ctx.tenantId, code, b.customer_id ?? null, b.customer_label, b.phone ?? null, b.sheet_variant_id ?? null, sheetName, b.sheet_w, b.sheet_h, b.kerf ?? 0.4, JSON.stringify(b.pieces), JSON.stringify(lay.sheets), lay.sheets.length, lay.cuts, lay.used_pct, price, b.notes ?? null, ctx.userId]);
  return cutOut(cl);
}
export const cutOut = (x: any) => x && ({ ...x, sheet_w: num(x.sheet_w), sheet_h: num(x.sheet_h), kerf: num(x.kerf), used_pct: num(x.used_pct), cut_price: num(x.cut_price), cut_total: r2(num(x.cut_price) * x.cuts) });

/** The cutting list priced as a quote: the sheets it takes, and the cuts as a service. */
export async function cutListQuote(c: PoolClient, ctx: CtCtx, id: string): Promise<any> {
  const cl = cutOut(await row<any>(c, `SELECT * FROM tm_cut_lists WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, id]));
  if (!cl) throw errors.notFound('Cutting list');
  if (cl.quote_id) return quoteOut(await row<any>(c, `SELECT * FROM ct_quotes WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, cl.quote_id]));
  const lines: QuoteLineIn[] = [];
  if (cl.sheet_variant_id) lines.push({ variant_id: cl.sheet_variant_id, qty: cl.sheets, spec: { cut_list: cl.code } });
  const cut = await cutPrice(c, ctx);
  if (cl.cuts > 0) lines.push({ variant_id: cut.variant_id, qty: cl.cuts, spec: { cut_list: cl.code } });
  const q = await saveQuote(c, ctx, { customer_id: cl.customer_id, customer_label: cl.customer_label, phone: cl.phone, lines, notes: `قايمة تقطيع ${cl.code}` });
  await c.query(`UPDATE tm_cut_lists SET quote_id=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id, q.id]);
  return q;
}
