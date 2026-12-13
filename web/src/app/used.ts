import { computed, ref } from 'vue';
import { api } from '../api';
import { t } from '../i18n';

/** The used-goods business's words (docs/USED_GOODS.md): its own statuses, grades and money, in the shop's language. */

export const UG_STATUS: Record<string, string> = {
  purchased: t('اتشترى'), inspection: t('تحت الفحص'), maintenance: t('في الصيانة'), ready: t('جاهز للبيع'), reserved: t('محجوز'),
  sold: t('اتباع'), returned: t('رجع لصاحبه'), written_off: t('اتشطب'),
};
export const UG_TONE: Record<string, any> = {
  purchased: 'info', inspection: 'warning', maintenance: 'warning', ready: 'success', reserved: 'primary', sold: 'neutral', returned: 'neutral', written_off: 'danger',
};
export const UG_GRADE: Record<string, string> = {
  excellent: t('ممتاز'), very_good: t('كويس جدًا'), good: t('كويس'), fair: t('مقبول'), damaged: t('فيه عيوب'), parts: t('قطع غيار'),
};
export const UG_CATEGORY: Record<string, string> = {
  phone: t('موبايل'), tablet: t('تابلت'), laptop: t('لابتوب'), watch: t('ساعة'), console: t('جهاز ألعاب'), other: t('حاجة تانية'),
};
export const UG_METHOD: Record<string, string> = { cash: t('كاش'), transfer: t('تحويل / إنستا باي'), card: t('كارت'), wallet: t('محفظة') };
export const UG_COST: Record<string, string> = {
  repair: t('صيانة'), parts: t('قطع غيار'), accessories: t('إكسسوارات'), cleaning: t('تنظيف'), transport: t('مواصلات'), other: t('حاجة تانية'),
};
export const UG_CASH_KIND: Record<string, string> = {
  opening: t('رصيد أول المدة'), purchase: t('شراء جهاز'), sale: t('بيع جهاز'), collect: t('تحصيل من مشتري'), pay: t('دفع لبائع'),
  cost: t('تكلفة جهاز'), expense: t('مصروف'), income: t('وارد'), from_shop: t('من درج المحل'), to_shop: t('لدرج المحل'),
  adjust: t('فرق تقفيل'), reversal: t('إلغاء فاتورة'), refund: t('مرتجع لمشتري'), seller_refund: t('فلوس رجعت من بائع'),
};
export const UG_EXPENSE: Record<string, string> = {
  rent: t('إيجار'), utilities: t('كهربا ومياه ونت'), transport: t('مواصلات'), packaging: t('أكياس وتغليف'), salaries: t('مرتبات'),
  marketing: t('دعاية'), maintenance: t('صيانة المحل'), other: t('حاجة تانية'),
};
export const UG_WARRANTY = [0, 7, 14, 30, 90];
export const warrantyLabel = (d: number) => (d ? t('ضمان {0} يوم', [d]) : t('من غير ضمان'));
/** What a stocktake scan turned out to be. */
export const UG_SCAN: Record<string, string> = {
  found: t('لقيناه'), duplicate: t('اتمسح قبل كده'), wrong_branch: t('بتاع فرع تاني'), not_in_shop: t('الدفاتر بتقول إنه مش في المحل'), unknown: t('رقم مش متسجل'),
};
export const UG_COUNT_STATUS: Record<string, string> = { open: t('شغال'), submitted: t('مستني الاعتماد'), approved: t('اتعمد'), cancelled: t('اتلغى') };
/** What each hand-made move is called on its button. */
export const UG_MOVE: Record<string, string> = {
  inspection: t('ابعته للفحص'), maintenance: t('ابعته للصيانة'), ready: t('جاهز للبيع'), reserved: t('احجزه لحد'), written_off: t('اشطبه'),
};
export const UG_CHECKS: Record<string, string> = {
  screen: t('الشاشة'), touch: t('اللمس'), battery: t('البطارية'), camera: t('الكاميرا'), charging: t('الشحن'), network: t('الشبكة والإشارة'),
  wifi: t('الواي فاي والبلوتوث'), sound: t('السماعة والمايك'), buttons: t('الأزرار'), face_id: t('البصمة / الوش'), body: t('الجسم من غير كسر'),
  water: t('من غير مياه'), account: t('مفيش حساب مقفول (iCloud / Google)'),
};
export const options = (m: Record<string, string>) => Object.entries(m).map(([value, label]) => ({ value, label }));

/** The Luhn check of an IMEI (the server checks it too): 15 digits, the last one worked out from the others. */
export function imeiOk(raw: string): boolean {
  const s = String(raw || '').replace(/[\s-]/g, '');
  if (!/^\d{15}$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 15; i++) { let d = Number(s[i]); if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; } sum += d; }
  return sum % 10 === 0;
}
/** What is wrong with what was typed in an IMEI box, in plain words; empty when it is right or empty. */
export function imeiProblem(raw: string): string {
  const s = String(raw || '').replace(/[\s-]/g, '');
  if (!s) return '';
  if (!/^\d+$/.test(s)) return t('الـ IMEI أرقام بس');
  if (s.length !== 15) return t('الـ IMEI لازم 15 رقم (مكتوب {0})', [s.length]);
  return imeiOk(s) ? '' : t('الرقم ده مش IMEI صحيح. راجعه من *#06# على الجهاز');
}
export const deviceName = (d: any) => [d?.brand, d?.model].filter(Boolean).join(' ');

/** The branch whose box and devices this screen works on: the one chosen last on this PC, or the first. */
const branches = ref<any[]>([]);
const chosen = ref<string>((() => { try { return localStorage.getItem('ros.used.branch') || ''; } catch { return ''; } })());
let loaded: Promise<void> | null = null;
export function useUsedBranch() {
  if (!loaded) loaded = api.get('/api/v1/branches').then((r: any) => { branches.value = (r.branches || []).filter((b: any) => b.status !== 'inactive'); }).catch(() => { branches.value = []; });
  const branchId = computed({
    get: () => (branches.value.some((b) => b.id === chosen.value) ? chosen.value : branches.value[0]?.id || ''),
    set: (v: string) => { chosen.value = v; try { localStorage.setItem('ros.used.branch', v); } catch { /* private mode */ } },
  });
  const branchOptions = computed(() => branches.value.map((b: any) => ({ value: b.id, label: b.name })));
  return { branches, branchId, branchOptions, ready: () => loaded! };
}

/** Labels for devices on the 50 × 25 mm serial sticker: the shop's code as the barcode (UG-000123), the model and IMEI as words. */
/** How used-device labels print on this PC (chosen in the label dialog, kept for next time). */
export type UsedLabelOpts = {
  size: 'serial' | 'shelf' | 'custom'; w: number; h: number; dpi: 203 | 300; barcode: 'code' | 'imei';
  name: boolean; line: boolean; price: boolean; codeText: boolean; store: boolean; under: string; dx: number; dy: number;
};
export const USED_LABEL_DEFAULT: UsedLabelOpts = { size: 'serial', w: 50, h: 25, dpi: 203, barcode: 'code', name: true, line: true, price: true, codeText: true, store: false, under: '', dx: 0, dy: 0 };
const LABEL_KEY = 'ros.used.labels';
const clampN = (v: any, lo: number, hi: number, d: number) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
function cleanLabelOpts(s: any, dpi: 203 | 300): UsedLabelOpts {
  const D = USED_LABEL_DEFAULT; const b = (v: any, d: boolean) => (typeof v === 'boolean' ? v : d);
  return {
    size: ['serial', 'shelf', 'custom'].includes(s?.size) ? s.size : D.size, w: clampN(s?.w, 25, 100, D.w), h: clampN(s?.h, 15, 80, D.h),
    dpi: Number(s?.dpi) === 300 ? 300 : Number(s?.dpi) === 203 ? 203 : dpi, barcode: s?.barcode === 'imei' ? 'imei' : 'code',
    name: b(s?.name, D.name), line: b(s?.line, D.line), price: b(s?.price, D.price), codeText: b(s?.codeText, D.codeText), store: b(s?.store, D.store),
    under: typeof s?.under === 'string' ? s.under.slice(0, 40) : '', dx: clampN(s?.dx, -5, 10, 0), dy: clampN(s?.dy, -5, 10, 0),
  };
}
export function loadUsedLabelOpts(): UsedLabelOpts {
  let dpi: 203 | 300 = 203; let saved: any = null;
  try { dpi = localStorage.getItem('ros.labels.dpi') === '300' ? 300 : 203; saved = JSON.parse(localStorage.getItem(LABEL_KEY) || 'null'); } catch { /* private mode */ }
  return cleanLabelOpts(saved, dpi);
}
export function saveUsedLabelOpts(o: UsedLabelOpts) { try { localStorage.setItem(LABEL_KEY, JSON.stringify(cleanLabelOpts(o, o.dpi))); } catch { /* private mode */ } }
/** The label's size, and the room its bars get (the same numbers the label page uses). */
export function labelRoom(o: UsedLabelOpts): { labelW: number; labelH: number; w: number; h: number } {
  if (o.size === 'shelf') return { labelW: 60, labelH: 40, w: 56, h: 9 };
  if (o.size === 'custom') { const W = clampN(o.w, 25, 100, 50), H = clampN(o.h, 15, 80, 25); return { labelW: W, labelH: H, w: W - 2, h: Math.min(14, Math.max(6, Math.round(H * 0.38))) }; }
  return { labelW: 50, labelH: 25, w: 48, h: 10 };
}
/** What the bars read: the device code (short, read here) or its IMEI/serial (read anywhere); the scan finds the device either way. */
export const labelBarcode = (r: { code: string; imei?: string }, o: UsedLabelOpts) => (o.barcode === 'imei' && r.imei ? String(r.imei).replace(/\s+/g, '') : r.code);
export function printUsedLabels(rows: { code: string; imei?: string; name?: string; line?: string; price?: number | null; qty?: number }[], o: UsedLabelOpts) {
  const items = rows.map((r) => ({ name: o.name ? (r.name || '').trim() : '', line: o.line ? (r.line || '').trim() : '', barcode: labelBarcode(r, o), price: r.price ?? null, qty: clampN(r.qty, 1, 20, 1) }));
  const room = labelRoom(o);
  const job = { at: Date.now(), opts: { template: o.size, w: room.labelW, h: room.labelH, price: o.price && items.some((i) => i.price != null), store: o.store, dpi: o.dpi,
    code_text: o.codeText, under: o.under.trim(), dx: o.dx, dy: o.dy, used: true }, items };
  try { localStorage.setItem('ros.labels.print', JSON.stringify(job)); } catch { /* private mode */ }
  window.open('/labels/print', '_blank');
}
