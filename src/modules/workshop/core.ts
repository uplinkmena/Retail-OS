import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor, auditIn } from '../../platform/audit';
import { applyMove, num } from '../inventory/service';
import { m2 } from '../pos/service';
import { PosCtx, type PaymentIn } from '../pos/sales';
import { nextCounter } from '../catalog/service';
import { holdIn, payOut, serviceVariant, settle, type Method } from '../booking/money';
import { queueMessage, storeInfo, money } from '../messaging/service';
import { phoneCandidates } from '../messaging/render';
import { MEASURES, cleanSizes, profileFor, saveSizes } from './tailor';
import { PROOF_STAGE, assertProofApproved, listProofs, waiting as proofsWaiting } from './press';

/**
 * The workshop — aluminium, metal, carpentry, or any workshop — and the engine under it: a JOB made to order.
 * Measured at the customer's (width × height, or a length, or a count), priced from what the workshop makes,
 * a deposit held against it, built through the trade's stages, fitted or handed over, and settled by one invoice
 * that spends the deposit. The customer hears on WhatsApp at each turn. Craftsmen are owed per job.
 */

export type Trade = 'aluminium' | 'metal' | 'carpentry' | 'general' | 'tailor' | 'print' | 'optics';
export const TRADES: Trade[] = ['aluminium', 'metal', 'carpentry', 'general', 'tailor', 'print', 'optics'];
/** The trades a general workshop picks from; the tailor and the print shop are products of their own, with a trade each. */
export const WORKSHOP_TRADES: Trade[] = ['aluminium', 'metal', 'carpentry', 'general'];
export const tradeOfModules = (has: (m: string) => boolean): Trade | null => (has('optics') ? 'optics' : has('tailoring') ? 'tailor' : has('print_shop') ? 'print' : null);
export const TRADE_AR: Record<Trade, string> = { aluminium: 'ألوميتال', metal: 'حدادة', carpentry: 'نجارة', general: 'ورشة عامة', tailor: 'تفصيل', print: 'مطبعة', optics: 'نظارات' };
export type Pricing = 'm2' | 'metre' | 'piece' | 'hour';
export const PRICINGS: Pricing[] = ['m2', 'metre', 'piece', 'hour'];
export type Sketch = 'opening' | 'box' | 'none' | 'banner';
export type Status = 'enquiry' | 'visit' | 'quoted' | 'approved' | 'in_progress' | 'ready' | 'done' | 'cancelled';
export const OPEN: Status[] = ['enquiry', 'visit', 'quoted', 'approved', 'in_progress', 'ready'];

/** The production stages of each trade — before «ready». A workshop may rename them in its setup. */
export const DEFAULT_STAGES: Record<Trade, string[]> = { aluminium: ['قص', 'تجميع', 'تركيب الزجاج'], metal: ['قص ولحام', 'تشطيب ودهان'], carpentry: ['قص', 'تجميع', 'دهان وتشطيب'], general: ['قيد التنفيذ'], tailor: ['قص', 'خياطة', 'بروفة', 'تشطيب وكوي'], print: ['تصميم', 'بروفة', 'طباعة', 'تشطيب'], optics: ['اتطلبت من المعمل', 'العدسات وصلت', 'تركيب وظبط'] };
export type WsSettings = { trades: Trade[]; deposit_pct: number; stages: Record<Trade, string[]>; warranty_text: string | null; seeded: Trade[] };
export const WS_DEFAULTS: WsSettings = { trades: [], deposit_pct: 50, stages: DEFAULT_STAGES, warranty_text: null, seeded: [] };
export function wsSettings(s: any): WsSettings {
  const w = s?.workshop || {};
  const stages: any = { ...DEFAULT_STAGES };
  for (const t of TRADES) if (Array.isArray(w.stages?.[t]) && w.stages[t].length) stages[t] = w.stages[t].map((x: any) => String(x).trim()).filter(Boolean).slice(0, 8);
  return { trades: Array.isArray(w.trades) ? w.trades.filter((t: any) => TRADES.includes(t)) : [], deposit_pct: Math.min(100, Math.max(0, Number(w.deposit_pct ?? 50) || 0)),
    stages, warranty_text: w.warranty_text || null, seeded: Array.isArray(w.seeded) ? w.seeded.filter((t: any) => TRADES.includes(t)) : [] };
}
export type WsCtx = { tenantId: string; actor: Actor; userId: string | null; userLabel: string; timezone: string; country: string; settings: WsSettings };

/* ---------------------------------------------------------------- what a workshop makes, to start from */

const COLOR = { key: 'color', label: 'اللون', choices: [{ label: 'أبيض', pct: 0, add: 0 }, { label: 'بني', pct: 0, add: 0 }, { label: 'فضي', pct: 0, add: 0 }, { label: 'أسود إلكتروستاتيك', pct: 10, add: 0 }] };
const GLASS = { key: 'glass', label: 'الزجاج', choices: [{ label: 'سادة 6 مم', pct: 0, add: 0 }, { label: 'مزدوج', pct: 25, add: 0 }, { label: 'مشجر / مصنفر', pct: 10, add: 0 }, { label: 'سيكوريت', pct: 40, add: 0 }] };
const FINISH = { key: 'finish', label: 'التشطيب', choices: [{ label: 'دوكو', pct: 0, add: 0 }, { label: 'لاكيه', pct: 10, add: 0 }, { label: 'جلفنة', pct: 15, add: 0 }] };
const WOOD = { key: 'wood', label: 'الخشب', choices: [{ label: 'MDF', pct: 0, add: 0 }, { label: 'كونتر', pct: 10, add: 0 }, { label: 'HPL', pct: 15, add: 0 }, { label: 'زان', pct: 25, add: 0 }] };
const RUSH = { key: 'rush', label: 'السرعة', choices: [{ label: 'عادي', pct: 0, add: 0 }, { label: 'مستعجل', pct: 25, add: 0 }] };
const LINING = { key: 'lining', label: 'البطانة', choices: [{ label: 'عادية', pct: 0, add: 0 }, { label: 'حرير', pct: 0, add: 300 }] };
const VEST = { key: 'vest', label: 'الصديري', choices: [{ label: 'من غير', pct: 0, add: 0 }, { label: 'بصديري', pct: 0, add: 400 }] };
const PAPER = { key: 'paper', label: 'الورق', choices: [{ label: 'كوشيه 300 جم', pct: 0, add: 0 }, { label: 'ماط 300 جم', pct: 8, add: 0 }, { label: 'ورق خاص', pct: 25, add: 0 }] };
const LAMI = { key: 'lami', label: 'السلوفان', choices: [{ label: 'من غير', pct: 0, add: 0 }, { label: 'لامع', pct: 15, add: 0 }, { label: 'مط', pct: 20, add: 0 }] };
const SIDES = { key: 'sides', label: 'الوجه', choices: [{ label: 'وجه واحد', pct: 0, add: 0 }, { label: 'وجهين', pct: 30, add: 0 }] };
const FLEX = { key: 'material', label: 'الخامة', choices: [{ label: 'فلكس عادي', pct: 0, add: 0 }, { label: 'فلكس مضيء', pct: 20, add: 0 }, { label: 'فينيل لاصق', pct: 60, add: 0 }] };
const SIGNMAT = { key: 'material', label: 'الخامة', choices: [{ label: 'فلكس', pct: 0, add: 0 }, { label: 'أكريليك', pct: 50, add: 0 }, { label: 'ألوميتال بوند', pct: 30, add: 0 }] };
const LED = { key: 'light', label: 'الإضاءة', choices: [{ label: 'من غير', pct: 0, add: 0 }, { label: 'ليد', pct: 90, add: 0 }] };
const CUT = { key: 'cut', label: 'القص', choices: [{ label: 'مستطيل', pct: 0, add: 0 }, { label: 'بالكونتور', pct: 10, add: 0 }] };
const LENS = { key: 'lens', label: 'العدسة', choices: [{ label: 'عادية', pct: 0, add: 0 }, { label: 'مضادة للانعكاس', pct: 0, add: 250 }, { label: 'بلو كت (للشاشات)', pct: 0, add: 350 }, { label: 'فوتوكروميك (بتغمق في الشمس)', pct: 0, add: 600 }, { label: 'ملتي فوكال', pct: 0, add: 1500 }] };
const INDEX = { key: 'index', label: 'السُمك', choices: [{ label: '1.56 عادي', pct: 0, add: 0 }, { label: '1.61 رفيع', pct: 0, add: 300 }, { label: '1.67 رفيع جدًا', pct: 0, add: 700 }] };
const M = (...keys: string[]) => ({ meta: { measures: MEASURES.map((m) => m.key).filter((k) => keys.includes(k)) } });
const UPPER = ['neck', 'shoulder', 'chest', 'waist', 'hips', 'sleeve', 'length'];
const LOWER = ['waist', 'hips', 'rise', 'thigh', 'trouser_length', 'bottom'];
const STARTER: Record<Trade, [string, Pricing, number, Sketch, any[], { min?: number; tiers?: any[]; meta?: any }?][]> = {
  tailor: [['بدلة رجالي (جاكيت + بنطلون)', 'piece', 2500, 'none', [LINING, VEST, RUSH], M(...UPPER, ...LOWER)], ['جاكيت', 'piece', 1500, 'none', [LINING, RUSH], M(...UPPER)], ['بنطلون', 'piece', 600, 'none', [RUSH], M(...LOWER)],
    ['قميص رجالي', 'piece', 400, 'none', [RUSH], M('neck', 'shoulder', 'chest', 'waist', 'sleeve', 'length')], ['جلابية رجالي', 'piece', 450, 'none', [RUSH], M('neck', 'shoulder', 'chest', 'sleeve', 'length')],
    ['عباية', 'piece', 800, 'none', [RUSH], M('shoulder', 'chest', 'sleeve', 'length')], ['فستان', 'piece', 900, 'none', [RUSH], M('shoulder', 'chest', 'waist', 'hips', 'sleeve', 'length')],
    ['فستان سهرة / زفاف', 'piece', 3500, 'none', [RUSH], M('neck', 'shoulder', 'chest', 'waist', 'hips', 'sleeve', 'length')], ['تعديل (تقصير / تضييق)', 'piece', 80, 'none', [RUSH], M()], ['خامات إضافية (أزرار، سوست، بطانة)', 'piece', 50, 'none', [], M()]],
  print: [['كارت شخصي', 'piece', 1.2, 'none', [PAPER, LAMI, SIDES], { tiers: [{ from: 500, price: 0.7 }, { from: 1000, price: 0.6 }, { from: 5000, price: 0.45 }], meta: { size: { w: 9, h: 5 }, min_total: 100 } }],
    ['فلاير A5', 'piece', 3, 'none', [PAPER, SIDES], { tiers: [{ from: 500, price: 1.4 }, { from: 1000, price: 1 }, { from: 5000, price: 0.6 }], meta: { size: { w: 14.8, h: 21 }, min_total: 150 } }],
    ['فلاير A4', 'piece', 5, 'none', [PAPER, SIDES], { tiers: [{ from: 500, price: 2.5 }, { from: 1000, price: 1.8 }, { from: 5000, price: 1.2 }], meta: { size: { w: 21, h: 29.7 }, min_total: 200 } }],
    ['بنر فلكس', 'm2', 120, 'banner', [FLEX], { min: 150 }], ['رول أب (85 × 200)', 'piece', 650, 'banner', [], { meta: { size: { w: 85, h: 200 } } }], ['ستيكر', 'm2', 220, 'banner', [CUT], { min: 100 }],
    ['لافتة محل', 'm2', 600, 'banner', [SIGNMAT, LED], { min: 500 }], ['دفتر فواتير', 'piece', 85, 'none', [], { tiers: [{ from: 10, price: 70 }, { from: 50, price: 60 }] }], ['تصميم جديد', 'piece', 150, 'none', [], {}]],
  optics: [['نظارة طبية كاملة (إطار + عدسات)', 'piece', 1200, 'none', [LENS, INDEX, RUSH]], ['عدسات طبية فقط', 'piece', 700, 'none', [LENS, INDEX, RUSH]], ['نظارة شمس طبية', 'piece', 1800, 'none', [INDEX, RUSH]],
    ['عدسات لاصقة (علبة)', 'piece', 450, 'none', []], ['كشف نظر', 'piece', 100, 'none', []], ['تصليح / تغيير مسامير', 'piece', 50, 'none', []]],
  aluminium: [['شباك سحاب', 'm2', 1800, 'opening', [COLOR, GLASS]], ['شباك قلاب', 'm2', 2000, 'opening', [COLOR, GLASS]], ['باب ألوميتال', 'm2', 2200, 'opening', [COLOR, GLASS]], ['واجهة / تقفيل', 'm2', 2400, 'opening', [COLOR, GLASS]],
    ['سلك / ناموسية', 'm2', 450, 'opening', [COLOR]], ['كابينة شاور', 'm2', 2600, 'opening', [GLASS]], ['إكسسوار / عدة إضافية', 'piece', 150, 'none', []]],
  metal: [['باب حديد', 'm2', 1500, 'opening', [FINISH]], ['شباك حماية', 'm2', 900, 'opening', [FINISH]], ['بوابة', 'm2', 1700, 'opening', [FINISH]], ['درابزين سلم', 'metre', 650, 'none', [FINISH]], ['سور / سياج', 'metre', 800, 'none', [FINISH]], ['شغل حدادة بالساعة', 'hour', 120, 'none', []]],
  carpentry: [['باب خشب', 'piece', 3500, 'opening', [WOOD]], ['دولاب', 'm2', 2800, 'box', [WOOD]], ['مطبخ', 'metre', 4500, 'none', [WOOD]], ['رف / وحدة', 'piece', 900, 'box', [WOOD]], ['سرير', 'piece', 6000, 'box', [WOOD]], ['نجارة بالساعة', 'hour', 100, 'none', []]],
  general: [['شغل بالساعة', 'hour', 100, 'none', []], ['قطعة', 'piece', 0, 'none', []], ['شغل بالمتر', 'metre', 0, 'none', []], ['شغل بالمتر المربع', 'm2', 0, 'opening', []]],
};

/** Writes the workshop's settings and seeds the items of any trade it has not had before. */
export async function saveSettings(c: PoolClient, tenantId: string, tenantSettings: any, patch: Partial<WsSettings>): Promise<WsSettings> {
  const cur = wsSettings(tenantSettings);
  const next = wsSettings({ workshop: { ...cur, ...patch, seeded: cur.seeded } });
  for (const t of next.trades) {
    if (next.seeded.includes(t)) continue;
    if (!(await row(c, `SELECT 1 FROM ws_item_types WHERE tenant_id=$1 AND trade=$2 LIMIT 1`, [tenantId, t]))) {
      for (const [i, [name, pricing, price, sketch, options, extra]] of STARTER[t].entries())
        await c.query(`INSERT INTO ws_item_types (tenant_id, trade, name, pricing, price, min_charge, sketch, options, tiers, meta, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [tenantId, t, name, pricing, price, extra?.min ?? 0, sketch, JSON.stringify(options), JSON.stringify(extra?.tiers ?? []), JSON.stringify(extra?.meta ?? {}), i]);
    }
    next.seeded.push(t);
  }
  await c.query(`UPDATE tenants SET settings = jsonb_set(coalesce(settings,'{}'::jsonb), '{workshop}', $2::jsonb, true) WHERE id=$1`, [tenantId, JSON.stringify(next)]);
  return next;
}

/* ---------------------------------------------------------------- pricing a line */

/** How much of ONE piece there is to pay for: its area in m², its length in metres, or just the piece. */
export function lineMeasure(pricing: Pricing, w: any, h: any): number {
  const cm = (x: any) => Math.max(0, Number(x) || 0) / 100;
  if (pricing === 'm2') return Math.max(0.01, Math.round(cm(w) * cm(h) * 1000) / 1000);
  if (pricing === 'metre') return Math.max(0.01, Math.round(cm(w) * 1000) / 1000);
  return 1;
}
export type LineIn = { item_type_id?: string | null; name?: string | null; width_cm?: number | null; height_cm?: number | null; depth_cm?: number | null; qty: number; pricing?: Pricing | null; unit_price?: number | null;
  options?: Record<string, string>; divisions?: number; fixed_part?: boolean; notes?: string | null; spec?: any };
/**
 * What a line carries that only one trade cares about: the tailor's person, sizes and fabric, and a note that the
 * price was typed (so editing the quote later does not freeze a price the catalogue would have broken by quantity).
 */
export function cleanSpec(s: any): any {
  const out: any = {};
  if (!s || typeof s !== 'object') return out;
  if (typeof s.person === 'string' && s.person.trim()) out.person = s.person.trim().slice(0, 80);
  if (typeof s.profile_id === 'string' && /^[0-9a-f-]{36}$/i.test(s.profile_id)) out.profile_id = s.profile_id;
  if (['male', 'female', 'child'].includes(s.gender)) out.gender = s.gender;
  const m = cleanSizes(s.measures); if (Object.keys(m).length) out.measures = m;
  if (s.fabric && typeof s.fabric === 'object') {
    const source = s.fabric.source === 'shop' ? 'shop' : 'own';
    out.fabric = { source, name: String(s.fabric.name || '').trim().slice(0, 80) || undefined, metres: Math.max(0, Math.min(50, Number(s.fabric.metres) || 0)) || undefined, price_per_m: source === 'shop' ? Math.max(0, Math.min(1e5, Number(s.fabric.price_per_m) || 0)) : undefined };
  }
  if (typeof s.style === 'string' && s.style.trim()) out.style = s.style.trim().slice(0, 200);
  if (s.save === false) out.save = false;
  // optics: the prescription the glasses are made to, and the frame taken from the shelf
  if (Number.isInteger(Number(s.rx_id)) && Number(s.rx_id) > 0) out.rx_id = Number(s.rx_id);
  if (s.frame && typeof s.frame === 'object' && typeof s.frame.variant_id === 'string' && /^[0-9a-f-]{36}$/i.test(s.frame.variant_id)) out.frame = { variant_id: s.frame.variant_id, name: String(s.frame.name || '').trim().slice(0, 120) || undefined };
  if (s.price_typed) out.price_typed = true;
  return out;
}
/** The price of a line, the way the workshop quotes it: measure × price (the quantity's price break if it has one), the options and the fabric on top, never under the minimum, times the count. */
export function priceLine(it: any | null, l: LineIn) {
  const pricing: Pricing = (l.pricing || it?.pricing || 'piece') as Pricing;
  const qty = num(l.qty || 1);
  let unit = l.unit_price != null ? num(l.unit_price) : num(it?.price || 0);
  if (l.unit_price == null && Array.isArray(it?.tiers) && it.tiers.length) {
    const hit = [...it.tiers].filter((x: any) => qty >= num(x.from)).sort((a: any, b: any) => num(a.from) - num(b.from)).pop();
    if (hit) unit = num(hit.price);
  }
  const measure = lineMeasure(pricing, l.width_cm, l.height_cm);
  let pct = 0, add = 0;
  for (const group of (it?.options || []) as any[]) {
    const pick = (group.choices || []).find((ch: any) => ch.label === (l.options || {})[group.key]);
    if (pick) { pct += num(pick.pct); add += num(pick.add); }
  }
  const f = cleanSpec(l.spec).fabric;
  const fabric = f?.source === 'shop' ? m2(num(f.metres) * num(f.price_per_m)) : 0;
  const base = measure * unit;
  // not rounded per piece: a card at 0.966 each is 483 for 500, not 0.97 × 500 = 485
  const per = Math.max(num(it?.min_charge || 0), base * (1 + pct / 100) + add + fabric);
  return { pricing, unit_price: unit, measure, pct, extras: m2(add + fabric), total: Math.max(m2(per * qty), num(it?.meta?.min_total || 0)) };
}
async function writeLines(c: PoolClient, ctx: WsCtx, jobId: string, lines: LineIn[], customerId: string | null = null): Promise<number> {
  await c.query(`DELETE FROM ws_job_lines WHERE tenant_id=$1 AND job_id=$2`, [ctx.tenantId, jobId]);
  let total = 0;
  for (const [i, l] of lines.entries()) {
    const it = l.item_type_id ? await row<any>(c, `SELECT * FROM ws_item_types WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, l.item_type_id]) : null;
    if (l.item_type_id && !it) throw errors.notFound('Item type');
    const p = priceLine(it, l);
    // a piece that comes in one ready size (a roll-up 85 × 200, a business card 9 × 5) carries it, so the quote and the proof sheet can draw it
    const ready = p.pricing === 'piece' && it?.meta?.size ? { w: Number(it.meta.size.w) || null, h: Number(it.meta.size.h) || null } : null;
    // a print run can be a hundred thousand flyers; an absurd quantity × price must not reach the money columns
    if (p.total > 1e11) throw errors.validation('That amount is too large', 'المبلغ كبير قوي — راجع الكمية والسعر');
    const name = (l.name || it?.name || '').trim();
    if (!name) throw errors.validation('A line needs a name', 'اكتب اسم البند');
    total += p.total;
    const spec = cleanSpec(l.spec);
    if (l.unit_price != null) spec.price_typed = true;
    // the tailor's sizes go to the person's file (a new person is made on the way), so next time the card fills itself
    if (spec.measures && spec.save !== false) {
      const pid = await profileFor(c, ctx, customerId, spec);
      if (pid) { spec.profile_id = pid; await saveSizes(c, ctx, pid, spec.measures, jobId); }
    }
    await c.query(`INSERT INTO ws_job_lines (tenant_id, job_id, item_type_id, name, width_cm, height_cm, depth_cm, qty, pricing, measure, unit_price, options, pct, extras, total, divisions, fixed_part, notes, sort, spec)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
      [ctx.tenantId, jobId, it?.id ?? null, name, l.width_cm ?? ready?.w ?? null, l.height_cm ?? ready?.h ?? null, l.depth_cm ?? null, num(l.qty || 1), p.pricing, p.measure, p.unit_price, JSON.stringify(l.options || {}), p.pct, p.extras, p.total,
        Math.min(6, Math.max(1, Number(l.divisions) || 1)), !!l.fixed_part, l.notes ?? null, i, JSON.stringify(spec)]);
  }
  return m2(total);
}
/* ---------------------------------------------------------------- the job */

async function lock(c: PoolClient, ctx: { tenantId: string }, id: string): Promise<any> {
  const j = await row<any>(c, `SELECT * FROM ws_jobs WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, id]);
  if (!j) throw errors.notFound('Job');
  return j;
}
async function log(c: PoolClient, ctx: WsCtx, jobId: string, stage: string, note?: string | null, photo?: string | null) {
  await c.query(`INSERT INTO ws_job_stages (tenant_id, job_id, stage, note, photo_media_id, by_label) VALUES ($1,$2,$3,$4,$5,$6)`, [ctx.tenantId, jobId, stage, note ?? null, photo ?? null, ctx.userLabel]);
}
const depositOf = (ctx: WsCtx, total: number) => m2(total * ctx.settings.deposit_pct / 100);

/** A customer at the counter, by phone: found, or made. */
export async function findOrMakeCustomer(c: PoolClient, ctx: WsCtx, name: string, phoneIn: string): Promise<string> {
  const phones = phoneCandidates(phoneIn, ctx.country);
  const had = phones.length ? await row<any>(c, `SELECT id FROM customers WHERE tenant_id=$1 AND phone = ANY($2::text[]) LIMIT 1`, [ctx.tenantId, phones]) : null;
  if (had) return had.id;
  const code = `CUS-${String(await nextCounter(c, ctx.tenantId, 'customer')).padStart(6, '0')}`;
  return (await row<any>(c, `INSERT INTO customers(tenant_id, code, name, phone, status, created_by) VALUES ($1,$2,$3,$4,'active',$5) RETURNING id`, [ctx.tenantId, code, name, phones[0] ?? phoneIn, ctx.userId]))!.id;
}

export type JobIn = { customer_id?: string | null; customer_label: string; phone?: string | null; address?: string | null; title?: string | null; trade: Trade; request_text?: string | null;
  visit_at?: string | null; due_on?: string | null; install_at?: string | null; fitting_at?: string | null; lines?: LineIn[] | null; notes?: string | null; source?: 'counter' | 'online'; branch_id?: string | null; lead_user_id?: string | null };

/** A new job: an enquiry, a visit booked, or — measured on the spot — a quote. */
export async function createJob(c: PoolClient, ctx: WsCtx, b: JobIn): Promise<any> {
  if (!ctx.settings.trades.includes(b.trade) && ctx.settings.trades.length) throw errors.validation('Not one of this workshop\'s trades', 'الحرفة دي مش من حرف الورشة');
  const code = `J-${String(await nextCounter(c, ctx.tenantId, 'ws_job')).padStart(5, '0')}`;
  const lines = b.lines || [];
  const status: Status = lines.length ? 'quoted' : b.visit_at ? 'visit' : 'enquiry';
  const j = await row<any>(c, `INSERT INTO ws_jobs (tenant_id, code, branch_id, customer_id, customer_label, phone, address, title, trade, status, source, request_text, visit_at, due_on, install_at, notes, lead_user_id, created_by, fitting_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING id`,
    [ctx.tenantId, code, b.branch_id ?? null, b.customer_id ?? null, b.customer_label, b.phone ?? null, b.address ?? null, b.title ?? null, b.trade, status, b.source || 'counter', b.request_text ?? null, b.visit_at ?? null, b.due_on ?? null, b.install_at ?? null, b.notes ?? null, b.lead_user_id ?? null, ctx.userId, b.fitting_at ?? null]);
  const total = await writeLines(c, ctx, j!.id, lines, b.customer_id ?? null);
  await c.query(`UPDATE ws_jobs SET total=$3, deposit_required=$4 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, j!.id, total, depositOf(ctx, total)]);
  await log(c, ctx, j!.id, status, b.request_text ?? null);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'workshop.job_created', target: { type: 'ws_job', id: j!.id, label: code }, after: { status, trade: b.trade, total, lines: lines.length } });
  return jobView(c, ctx.tenantId, j!.id);
}

/** Editing: everything while the job is still being agreed; once the work started, only the words around it. */
export async function updateJob(c: PoolClient, ctx: WsCtx, id: string, b: Partial<JobIn>): Promise<any> {
  const j = await lock(c, ctx, id);
  if (j.status === 'done' || j.status === 'cancelled') throw errors.state('Closed', 'الشغلانة مقفولة');
  const agreeing = ['enquiry', 'visit', 'quoted', 'approved'].includes(j.status);
  await c.query(`UPDATE ws_jobs SET customer_label=coalesce($3, customer_label), phone=coalesce($4, phone), address=coalesce($5, address), title=coalesce($6, title), request_text=coalesce($7, request_text),
      visit_at=coalesce($8, visit_at), due_on=coalesce($9, due_on), install_at=coalesce($10, install_at), notes=coalesce($11, notes), lead_user_id=coalesce($12, lead_user_id), customer_id=coalesce($13, customer_id), fitting_at=coalesce($14, fitting_at)
    WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id, b.customer_label ?? null, b.phone ?? null, b.address ?? null, b.title ?? null, b.request_text ?? null, b.visit_at ?? null, b.due_on ?? null, b.install_at ?? null, b.notes ?? null, b.lead_user_id ?? null, b.customer_id ?? null, b.fitting_at ?? null]);
  if (b.lines) {
    if (!agreeing) throw errors.state('The work has started — the quote is fixed', 'الشغل بدأ — عرض السعر ثابت، ضيف إضافة كشغلانة جديدة');
    const total = await writeLines(c, ctx, id, b.lines, b.customer_id ?? j.customer_id ?? null);
    const version = j.status === 'quoted' || j.status === 'approved' ? j.quote_version + 1 : j.quote_version;
    const status: Status = b.lines.length && (j.status === 'enquiry' || j.status === 'visit') ? 'quoted' : j.status === 'approved' ? 'quoted' : j.status;
    await c.query(`UPDATE ws_jobs SET total=$3, deposit_required=$4, quote_version=$5, status=$6 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id, total, depositOf(ctx, total), version, status]);
    if (version !== j.quote_version) await log(c, ctx, id, 'quoted', `عرض سعر جديد (نسخة ${version})`);
    else if (status !== j.status) await log(c, ctx, id, status);
  }
  if (b.visit_at && j.status === 'enquiry') { await c.query(`UPDATE ws_jobs SET status='visit' WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id]); await log(c, ctx, id, 'visit'); }
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'workshop.job_updated', target: { type: 'ws_job', id, label: j.code }, after: { lines: b.lines?.length } });
  return jobView(c, ctx.tenantId, id);
}

/** The customer said yes to the quote. With no deposit asked, the work can start at once. */
export async function approve(c: PoolClient, ctx: WsCtx, id: string): Promise<any> {
  const j = await lock(c, ctx, id);
  if (j.status !== 'quoted') throw errors.state('Only a quoted job is approved', 'لازم يكون فيه عرض سعر الأول');
  if (num(j.total) <= 0) throw errors.validation('The quote is empty', 'عرض السعر فاضي');
  await c.query(`UPDATE ws_jobs SET status='approved' WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id]);
  await log(c, ctx, id, 'approved');
  if (num(j.deposit_required) <= 0 || num(j.paid) + 0.004 >= num(j.deposit_required)) return start(c, ctx, id);
  return jobView(c, ctx.tenantId, id);
}

/** The work begins: the first stage of its trade. */
export async function start(c: PoolClient, ctx: WsCtx, id: string): Promise<any> {
  const j = await lock(c, ctx, id);
  if (!['quoted', 'approved'].includes(j.status)) throw errors.state('Not in that state', 'الشغلانة مش في الحالة دي');
  const first = ctx.settings.stages[j.trade as Trade]?.[0] || 'قيد التنفيذ';
  await c.query(`UPDATE ws_jobs SET status='in_progress', stage=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id, first]);
  await log(c, ctx, id, first);
  return jobView(c, ctx.tenantId, id);
}

/** Money against the job: the deposit, and payments on the way. Cash lands in the taker's drawer. */
export async function takePayment(c: PoolClient, ctx: WsCtx, id: string, input: { amount: number; method: Method; reference?: string | null; shift_id?: string | null }): Promise<any> {
  const j = await lock(c, ctx, id);
  if (j.status === 'done' || j.status === 'cancelled') throw errors.state('Closed', 'الشغلانة مقفولة');
  if (!['quoted', 'approved', 'in_progress', 'ready'].includes(j.status)) throw errors.state('Quote first', 'اعمل عرض سعر الأول');
  const amount = m2(input.amount);
  const left = m2(num(j.total) - num(j.paid) + num(j.refunded));
  if (amount <= 0 || amount > left + 0.004) throw errors.validation('Out of range', `الباقي ${left}`);
  const shift = await holdIn(c, ctx, { amount, method: input.method, shift_id: input.shift_id, reason: `دفعة شغلانة ${j.code} — ${j.customer_label}` });
  await c.query(`INSERT INTO ws_job_payments (tenant_id, job_id, kind, amount, method, reference, shift_id, by_label) VALUES ($1,$2,'in',$3,$4,$5,$6,$7)`, [ctx.tenantId, id, amount, input.method, input.reference ?? null, shift, ctx.userLabel]);
  const out = await row<any>(c, `UPDATE ws_jobs SET paid = paid + $3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, amount]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'workshop.payment', target: { type: 'ws_job', id, label: j.code }, after: { amount, method: input.method, paid: num(out!.paid) } });
  await tellCustomer(c, ctx, out, 'job_payment', { amount: money(amount), left: money(m2(num(out!.total) - num(out!.paid) + num(out!.refunded))) });
  // the deposit arriving is the customer's yes: the work starts
  if (['quoted', 'approved'].includes(j.status) && num(out!.paid) + 0.004 >= num(j.deposit_required) && num(j.total) > 0) {
    if (j.status === 'quoted') { await c.query(`UPDATE ws_jobs SET status='approved' WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id]); await log(c, ctx, id, 'approved'); }
    return start(c, ctx, id);
  }
  return jobView(c, ctx.tenantId, id);
}

/** The craftsman moves it on (or back). Past the last stage it is ready, and the customer hears. */
export async function moveStage(c: PoolClient, ctx: WsCtx, id: string, input: { to: 'next' | 'back' | string; note?: string | null; photo_media_id?: string | null }): Promise<any> {
  const j = await lock(c, ctx, id);
  if (j.status !== 'in_progress') throw errors.state('The work has not started', 'الشغلانة مش في التنفيذ');
  const stages = ctx.settings.stages[j.trade as Trade] || ['قيد التنفيذ'];
  const i = Math.max(0, stages.indexOf(j.stage));
  let to: string | null;
  if (input.to === 'next') to = i + 1 < stages.length ? stages[i + 1] : null;
  else if (input.to === 'back') to = stages[Math.max(0, i - 1)];
  else { if (!stages.includes(input.to)) throw errors.validation('No such stage', 'المرحلة دي مش موجودة'); to = input.to; }
  // the print shop's gate: nothing is printed that the customer has not approved
  if (j.trade === 'print' && j.stage === PROOF_STAGE && (to === null || stages.indexOf(to) > stages.indexOf(PROOF_STAGE))) await assertProofApproved(c, ctx.tenantId, id);
  if (to === null) {
    await c.query(`UPDATE ws_jobs SET status='ready', stage=NULL WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id]);
    await log(c, ctx, id, 'ready', input.note ?? null, input.photo_media_id ?? null);
    const out = await row<any>(c, `SELECT * FROM ws_jobs WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id]);
    await tellCustomer(c, ctx, out, 'job_ready', { left: money(m2(num(out!.total) - num(out!.paid) + num(out!.refunded))) });
  } else {
    await c.query(`UPDATE ws_jobs SET stage=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id, to]);
    await log(c, ctx, id, to, input.note ?? null, input.photo_media_id ?? null);
  }
  return jobView(c, ctx.tenantId, id);
}

/** A note or a photo on the job, without moving it. */
export async function annotate(c: PoolClient, ctx: WsCtx, id: string, note: string | null, photo: string | null): Promise<void> {
  const j = await lock(c, ctx, id);
  await log(c, ctx, id, j.stage || j.status, note, photo);
}

/** The fitting appointment; the customer hears the day and the hour. */
export async function setInstall(c: PoolClient, ctx: WsCtx, id: string, installAt: string | null): Promise<any> {
  const j = await lock(c, ctx, id);
  if (!['approved', 'in_progress', 'ready'].includes(j.status)) throw errors.state('Not in that state', 'الشغلانة مش في الحالة دي');
  const out = await row<any>(c, `UPDATE ws_jobs SET install_at=$3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, installAt]);
  if (installAt) { await log(c, ctx, id, 'install_set', dayTime(installAt, ctx.timezone)); await tellCustomer(c, ctx, out, 'job_install', { when: dayTime(installAt, ctx.timezone) }); }
  return jobView(c, ctx.tenantId, id);
}

/** The tailor's fitting: its date, and the customer hears it. */
export async function setFitting(c: PoolClient, ctx: WsCtx, id: string, fittingAt: string | null): Promise<any> {
  const j = await lock(c, ctx, id);
  if (!['quoted', 'approved', 'in_progress', 'ready'].includes(j.status)) throw errors.state('Not in that state', 'الطلبية مش في الحالة دي');
  const out = await row<any>(c, `UPDATE ws_jobs SET fitting_at=$3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, fittingAt]);
  if (fittingAt) { await log(c, ctx, id, 'fitting_set', dayTime(fittingAt, ctx.timezone)); await tellCustomer(c, ctx, out, 'job_fitting', { when: dayTime(fittingAt, ctx.timezone) }); }
  return jobView(c, ctx.tenantId, id);
}

/** «اعمل زيها»: a new quote with the same lines, priced at today's prices (a price somebody typed is kept). */
export async function repeatJob(c: PoolClient, ctx: WsCtx, id: string): Promise<any> {
  const src = await row<any>(c, `SELECT * FROM ws_jobs WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id]);
  if (!src) throw errors.notFound('Job');
  const ls = await rows<any>(c, `SELECT * FROM ws_job_lines WHERE tenant_id=$1 AND job_id=$2 ORDER BY sort`, [ctx.tenantId, id]);
  const n = (x: any) => (x == null ? null : num(x));
  return createJob(c, ctx, { customer_id: src.customer_id, customer_label: src.customer_label, phone: src.phone, address: src.address, title: src.title, trade: src.trade, request_text: `زي ${src.code}`,
    lead_user_id: src.lead_user_id, source: 'counter', branch_id: src.branch_id,
    lines: ls.map((l) => ({ item_type_id: l.item_type_id, name: l.name, width_cm: n(l.width_cm), height_cm: n(l.height_cm), depth_cm: n(l.depth_cm), qty: num(l.qty), pricing: l.pricing, unit_price: l.spec?.price_typed ? num(l.unit_price) : null,
      options: l.options, divisions: l.divisions, fixed_part: l.fixed_part, notes: l.notes, spec: { ...l.spec, price_typed: undefined } })) });
}

/** What a proof's life does to the job: it goes in the story, and a proof sent back puts the job back a stage. */
export async function afterProof(c: PoolClient, ctx: WsCtx, jobId: string, what: 'added' | 'sent' | 'approved' | 'changes', note: string | null, by: string, version: number): Promise<void> {
  await log(c, ctx, jobId, `proof_${what}`, [by, note].filter(Boolean).join(' — ') || `نسخة ${version}`);
  if (what !== 'changes') return;
  const j = await row<any>(c, `SELECT status, stage, trade FROM ws_jobs WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, jobId]);
  const stages = ctx.settings.stages[j?.trade as Trade] || [];
  const i = stages.indexOf(PROOF_STAGE);
  if (j?.status === 'in_progress' && j.stage === PROOF_STAGE && i > 0) {
    await c.query(`UPDATE ws_jobs SET stage=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, jobId, stages[i - 1]]);
    await log(c, ctx, jobId, stages[i - 1], 'رجعت للتعديل');
  }
}

/** Fitted or handed over: one invoice for the agreed price, paid from the deposit and the rest now (or on account). */
export async function handover(c: PoolClient, ctx: WsCtx, pos: PosCtx, id: string, rest: PaymentIn[], photo?: string | null): Promise<any> {
  const j = await lock(c, ctx, id);
  if (!['in_progress', 'ready'].includes(j.status)) throw errors.state('Only a job in the shop or ready is handed over', 'الشغلانة لازم تكون جاهزة');
  const variant = await serviceVariant(c, ctx.tenantId, '__job', 'شغلانة ورشة');
  const sale = await settle(c, pos, { variantId: variant, amount: num(j.total), note: `${j.code} — ${j.title || TRADE_AR[j.trade as Trade]} — ${j.customer_label}`, customerId: j.customer_id, held: m2(num(j.paid) - num(j.refunded)), doc: { kind: 'job', id }, rest });
  if (j.trade === 'optics') await issueFrames(c, ctx, pos, id, sale);
  await c.query(`UPDATE ws_jobs SET status='done', stage=NULL, sale_id=$3, handed_at=now() WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id, sale.id]);
  await log(c, ctx, id, 'done', null, photo ?? null);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'workshop.handed_over', target: { type: 'ws_job', id, label: j.code }, after: { sale: sale.code, total: num(j.total) } });
  return { job: await jobView(c, ctx.tenantId, id), sale };
}

/** Optics: the frames the glasses were made in leave the shelf when the glasses are handed over (the invoice is the job's one line). */
async function issueFrames(c: PoolClient, ctx: WsCtx, pos: PosCtx, jobId: string, sale: any) {
  const lines = await rows<any>(c, `SELECT qty, spec FROM ws_job_lines WHERE tenant_id=$1 AND job_id=$2`, [ctx.tenantId, jobId]);
  for (const l of lines) {
    const vid = l.spec?.frame?.variant_id;
    if (!vid) continue;
    const v = await row<any>(c, `SELECT v.id, v.product_id, p.track_inventory FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id WHERE v.tenant_id=$1 AND v.id=$2`, [ctx.tenantId, vid]);
    if (!v?.track_inventory) continue;
    await applyMove(c, { tenantId: ctx.tenantId, actor: ctx.actor, settings: { ...pos.inv, allow_negative: true } }, { warehouseId: pos.warehouseId, variantId: v.id, productId: v.product_id, qty: -Math.max(1, num(l.qty)), reason: 'sale', docType: 'sale', docId: sale.id, docCode: sale.code, note: 'إطار نظارة' });
  }
}

/** Cancelling: what goes back leaves the drawer; what the workshop keeps becomes an invoice paid from the deposit. */
export async function cancelJob(c: PoolClient, ctx: WsCtx, pos: PosCtx | null, id: string, input: { reason: string; refund: number; method: Method; shift_id?: string | null }): Promise<any> {
  const j = await lock(c, ctx, id);
  if (j.status === 'done' || j.status === 'cancelled') throw errors.state('Closed', 'الشغلانة مقفولة');
  const heldNow = m2(num(j.paid) - num(j.refunded));
  const refund = m2(input.refund || 0);
  if (refund < 0 || refund > heldNow + 0.004) throw errors.validation('More than was paid', `اتدفع ${heldNow} بس`);
  if (refund > 0) {
    const shift = await payOut(c, ctx, { amount: refund, method: input.method, shift_id: input.shift_id, reason: `رد فلوس شغلانة ${j.code} — ${j.customer_label}` });
    await c.query(`INSERT INTO ws_job_payments (tenant_id, job_id, kind, amount, method, shift_id, by_label) VALUES ($1,$2,'refund',$3,$4,$5,$6)`, [ctx.tenantId, id, refund, input.method, shift, ctx.userLabel]);
  }
  const kept = m2(heldNow - refund);
  let sale: any = null;
  await c.query(`UPDATE ws_jobs SET refunded = refunded + $3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id, refund]);
  if (kept > 0) {
    if (!pos) throw errors.validation('Pick a till', 'اختار الخزنة عشان يتعمل إيصال بالمبلغ المحتفظ بيه');
    const variant = await serviceVariant(c, ctx.tenantId, '__job_kept', 'عربون شغلانة ملغية');
    sale = await settle(c, pos, { variantId: variant, amount: kept, note: `عربون محتفظ بيه — ${j.code} — ${j.customer_label}`, customerId: j.customer_id, held: kept, doc: { kind: 'job', id } });
  }
  await c.query(`UPDATE ws_jobs SET status='cancelled', stage=NULL, cancelled_reason=$3, sale_id=$4 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id, input.reason, sale?.id ?? null]);
  await log(c, ctx, id, 'cancelled', input.reason);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'workshop.cancelled', target: { type: 'ws_job', id, label: j.code }, reason: input.reason, after: { refund, kept } });
  return { job: await jobView(c, ctx.tenantId, id), sale, refund, kept };
}

/* ---------------------------------------------------------------- the craftsmen's wages */

export async function addWorker(c: PoolClient, ctx: WsCtx, id: string, w: { user_id?: string | null; name: string; role?: string | null; wage: number }): Promise<any> {
  await lock(c, ctx, id);
  return row<any>(c, `INSERT INTO ws_job_workers (tenant_id, job_id, user_id, name, role, wage) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [ctx.tenantId, id, w.user_id ?? null, w.name, w.role ?? null, m2(w.wage)]);
}
export async function removeWorker(c: PoolClient, ctx: WsCtx, id: string, workerId: string): Promise<void> {
  const r = await c.query(`DELETE FROM ws_job_workers WHERE tenant_id=$1 AND job_id=$2 AND id=$3 AND paid_at IS NULL`, [ctx.tenantId, id, workerId]);
  if (!r.rowCount) throw errors.state('Already paid', 'الأجرة دي اتدفعت خلاص');
}
/** What is owed, by craftsman; and paying it out of the drawer as an expense, marked paid once. */
export async function wagesOwed(c: PoolClient, tenantId: string): Promise<any[]> {
  return (await rows<any>(c, `SELECT w.user_id, w.name, count(*)::int AS jobs, sum(w.wage) AS owed, min(w.created_at) AS since FROM ws_job_workers w WHERE w.tenant_id=$1 AND w.paid_at IS NULL GROUP BY w.user_id, w.name ORDER BY owed DESC`, [tenantId]))
    .map((x) => ({ ...x, owed: num(x.owed) }));
}
export async function payWages(c: PoolClient, ctx: WsCtx, input: { worker_ids: string[]; shift_id?: string | null }): Promise<{ paid: number; count: number }> {
  const ws = await rows<any>(c, `SELECT w.id, w.name, w.wage, j.code FROM ws_job_workers w JOIN ws_jobs j ON j.id=w.job_id AND j.tenant_id=w.tenant_id WHERE w.tenant_id=$1 AND w.id = ANY($2::uuid[]) AND w.paid_at IS NULL FOR UPDATE OF w`, [ctx.tenantId, input.worker_ids]);
  if (!ws.length) return { paid: 0, count: 0 };
  const total = m2(ws.reduce((n, w) => n + num(w.wage), 0));
  const names = [...new Set(ws.map((w) => w.name))].join('، ');
  await payOut(c, ctx, { amount: total, method: 'cash', shift_id: input.shift_id, reason: `أجور ${names} — ${ws.map((w) => w.code).slice(0, 5).join(' ')}` });
  await c.query(`UPDATE ws_job_workers SET paid_at=now() WHERE tenant_id=$1 AND id = ANY($2::uuid[])`, [ctx.tenantId, ws.map((w) => w.id)]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'workshop.wages_paid', after: { total, count: ws.length, names } });
  return { paid: total, count: ws.length };
}

/* ---------------------------------------------------------------- reading */

export const jobOut = (j: any) => j && ({ ...j, total: num(j.total), paid: num(j.paid), refunded: num(j.refunded), deposit_required: num(j.deposit_required), left: m2(num(j.total) - num(j.paid) + num(j.refunded)),
  due_on: j.due_on instanceof Date ? j.due_on.toISOString().slice(0, 10) : j.due_on });
const lineOut = (l: any) => ({ ...l, width_cm: l.width_cm == null ? null : num(l.width_cm), height_cm: l.height_cm == null ? null : num(l.height_cm), depth_cm: l.depth_cm == null ? null : num(l.depth_cm), qty: num(l.qty), measure: num(l.measure), unit_price: num(l.unit_price), pct: num(l.pct), extras: num(l.extras), total: num(l.total) });

export async function jobView(c: PoolClient, tenantId: string, id: string): Promise<any> {
  const j = await row<any>(c, `SELECT j.*, u.name AS lead_name FROM ws_jobs j LEFT JOIN users u ON u.id=j.lead_user_id AND u.tenant_id=j.tenant_id WHERE j.tenant_id=$1 AND j.id=$2`, [tenantId, id]);
  if (!j) throw errors.notFound('Job');
  const [lines, payments, stages, workers, customer] = await Promise.all([
    rows<any>(c, `SELECT l.*, it.sketch AS sketch, it.meta AS item_meta, it.tiers AS item_tiers FROM ws_job_lines l LEFT JOIN ws_item_types it ON it.id=l.item_type_id AND it.tenant_id=l.tenant_id WHERE l.tenant_id=$1 AND l.job_id=$2 ORDER BY l.sort`, [tenantId, id]),
    rows<any>(c, `SELECT kind, amount, method, reference, at, by_label FROM ws_job_payments WHERE tenant_id=$1 AND job_id=$2 ORDER BY at`, [tenantId, id]),
    rows<any>(c, `SELECT stage, note, photo_media_id, by_label, at FROM ws_job_stages WHERE tenant_id=$1 AND job_id=$2 ORDER BY at, id`, [tenantId, id]),
    rows<any>(c, `SELECT id, user_id, name, role, wage, paid_at FROM ws_job_workers WHERE tenant_id=$1 AND job_id=$2 ORDER BY created_at`, [tenantId, id]),
    j.customer_id ? row<any>(c, `SELECT id, name, phone, balance, credit_limit FROM customers WHERE tenant_id=$1 AND id=$2`, [tenantId, j.customer_id]) : Promise.resolve(null),
  ]);
  return { job: jobOut(j), proofs: await listProofs(c, tenantId, id), lines: lines.map(lineOut), payments: payments.map((p) => ({ ...p, amount: num(p.amount) })), stages, workers: workers.map((w) => ({ ...w, wage: num(w.wage) })),
    customer: customer ? { ...customer, balance: num(customer.balance), credit_limit: num(customer.credit_limit) } : null };
}

/** The board: every open job with a one-line summary of what it is, where it stands and when it is due. */
export async function listJobs(c: PoolClient, tenantId: string, f: { tab: 'open' | 'done' | 'cancelled'; q?: string; trade?: string | null; limit?: number }): Promise<any[]> {
  // $4 is always bound: Postgres refuses a bind whose numbering skips a parameter
  const where = `(($4 = 'open' AND j.status IN ('enquiry','visit','quoted','approved','in_progress','ready')) OR ($4 <> 'open' AND j.status = $4))`;
  const q = (f.q || '').trim();
  return (await rows<any>(c, `SELECT j.*, u.name AS lead_name,
        (SELECT string_agg(l.name || CASE WHEN l.qty <> 1 THEN ' ×' || l.qty::int ELSE '' END, '، ' ORDER BY l.sort) FROM ws_job_lines l WHERE l.tenant_id=j.tenant_id AND l.job_id=j.id) AS summary,
        (SELECT count(*)::int FROM ws_job_lines l WHERE l.tenant_id=j.tenant_id AND l.job_id=j.id) AS line_count,
        (SELECT sum(l.qty) FROM ws_job_lines l WHERE l.tenant_id=j.tenant_id AND l.job_id=j.id) AS pieces,
        (SELECT q.status FROM pr_proofs q WHERE q.tenant_id=j.tenant_id AND q.job_id=j.id AND q.status <> 'replaced' ORDER BY q.version DESC LIMIT 1) AS proof_status
      FROM ws_jobs j LEFT JOIN users u ON u.id=j.lead_user_id AND u.tenant_id=j.tenant_id
     WHERE j.tenant_id=$1 AND ${where} AND ($2 = '' OR j.customer_label ILIKE $3 OR j.code ILIKE $3 OR j.title ILIKE $3 OR j.address ILIKE $3 OR regexp_replace(coalesce(j.phone,''),'\\D','','g') LIKE '%' || regexp_replace($2,'\\D','','g') || '%')
       AND ($5::text IS NULL OR j.trade=$5)
     ORDER BY ${f.tab === 'open' ? 'j.due_on NULLS LAST, j.created_at' : 'j.updated_at DESC'} LIMIT $6`,
    [tenantId, q, `%${q.replace(/[%_\\]/g, (m) => '\\' + m)}%`, f.tab, f.trade || null, f.limit ?? 300])).map(jobOut);
}

const dayTime = (s: string | Date, tz: string) => new Date(s).toLocaleString('ar-EG', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });

/** The workshop's day: visits, late jobs, what is ready, deposits not yet in, money still out, and the stages' counts. */
export async function home(c: PoolClient, ctx: WsCtx): Promise<any> {
  const t = ctx.tenantId; const today = new Date().toLocaleDateString('en-CA', { timeZone: ctx.timezone });
  const [visits, late, ready, awaiting, installs, counts, owed, fittings, load, proofs] = await Promise.all([
    rows<any>(c, `SELECT id, code, customer_label, phone, address, title, trade, visit_at FROM ws_jobs WHERE tenant_id=$1 AND status IN ('enquiry','visit') AND visit_at IS NOT NULL AND (visit_at AT TIME ZONE $2)::date <= $3::date ORDER BY visit_at LIMIT 20`, [t, ctx.timezone, today]),
    rows<any>(c, `SELECT id, code, customer_label, title, trade, stage, status, due_on, ($2::date - due_on) AS days FROM ws_jobs WHERE tenant_id=$1 AND status IN ('approved','in_progress') AND due_on < $2::date ORDER BY due_on LIMIT 20`, [t, today]),
    rows<any>(c, `SELECT id, code, customer_label, title, trade, total, paid, refunded, install_at FROM ws_jobs WHERE tenant_id=$1 AND status='ready' ORDER BY install_at NULLS LAST, updated_at LIMIT 20`, [t]),
    rows<any>(c, `SELECT id, code, customer_label, title, trade, total, deposit_required, paid, quote_version, updated_at FROM ws_jobs WHERE tenant_id=$1 AND status IN ('quoted','approved') AND paid < deposit_required ORDER BY updated_at DESC LIMIT 20`, [t]),
    rows<any>(c, `SELECT id, code, customer_label, address, title, trade, install_at FROM ws_jobs WHERE tenant_id=$1 AND status IN ('in_progress','ready') AND install_at IS NOT NULL AND (install_at AT TIME ZONE $2)::date BETWEEN $3::date AND ($3::date + 7) ORDER BY install_at LIMIT 20`, [t, ctx.timezone, today]),
    rows<any>(c, `SELECT trade, status, stage, count(*)::int AS n, coalesce(sum(total - paid + refunded),0) AS out FROM ws_jobs WHERE tenant_id=$1 AND status IN ('enquiry','visit','quoted','approved','in_progress','ready') GROUP BY trade, status, stage`, [t]),
    row<any>(c, `SELECT coalesce(sum(wage),0) AS owed FROM ws_job_workers WHERE tenant_id=$1 AND paid_at IS NULL`, [t]),
    rows<any>(c, `SELECT id, code, customer_label, phone, title, fitting_at FROM ws_jobs WHERE tenant_id=$1 AND status IN ('approved','in_progress','ready') AND fitting_at IS NOT NULL AND (fitting_at AT TIME ZONE $2)::date BETWEEN $3::date AND ($3::date + 1) ORDER BY fitting_at LIMIT 30`, [t, ctx.timezone, today]),
    rows<any>(c, `SELECT to_char(j.due_on,'YYYY-MM-DD') AS day, count(DISTINCT j.id)::int AS jobs, coalesce(sum(l.qty),0) AS pieces FROM ws_jobs j LEFT JOIN ws_job_lines l ON l.tenant_id=j.tenant_id AND l.job_id=j.id
        WHERE j.tenant_id=$1 AND j.status IN ('approved','in_progress','ready') AND j.due_on BETWEEN $2::date AND ($2::date + 13) GROUP BY j.due_on ORDER BY j.due_on`, [t, today]),
    proofsWaiting(c, t),
  ]);
  return { today, trades: ctx.settings.trades, deposit_pct: ctx.settings.deposit_pct, stages: ctx.settings.stages, visits, late: late.map((x) => ({ ...x, days: Number(x.days) })), ready: ready.map(jobOut), awaiting: awaiting.map(jobOut), installs, fittings, proofs, load: load.map((x) => ({ ...x, pieces: num(x.pieces) })),
    counts: counts.map((x) => ({ ...x, out: num(x.out) })), outstanding: m2(counts.filter((x) => ['in_progress', 'ready'].includes(x.status)).reduce((n, x) => n + num(x.out), 0)), wages_owed: num(owed?.owed) };
}

/* ---------------------------------------------------------------- telling the customer */

export async function tellCustomer(c: PoolClient, ctx: WsCtx, j: any, event: string, extra: Record<string, string> = {}): Promise<boolean> {
  if (!j || (!j.customer_id && !j.phone)) return false;
  const store = await storeInfo(c, ctx.tenantId);
  if (!store?.whatsapp) return false;
  const sent = await queueMessage(c, ctx.tenantId, {
    event, customerId: j.customer_id, phone: j.customer_id ? null : j.phone, label: j.customer_label,
    vars: { customer: j.customer_label, code: j.code, title: j.title || TRADE_AR[j.trade as Trade] || '', total: money(j.total), paid: money(num(j.paid) - num(j.refunded)), left: money(m2(num(j.total) - num(j.paid) + num(j.refunded))),
      deposit: money(j.deposit_required), due: j.due_on ? String(j.due_on).slice(0, 10) : '', ...extra },
    docType: 'ws_job', docId: j.id, docCode: j.code, dedupeKey: `${event}:${j.id}:${j.quote_version}:${extra.when || extra.amount || extra.ver || ''}`,
  } as any, store).catch(() => ({ ok: false }));
  return !!(sent as any).ok;
}
