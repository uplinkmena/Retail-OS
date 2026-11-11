import { t } from '../i18n';

/** The pharmacy's words in one place: the forms a medicine comes in, and where a shortage stands. */
export const FORMS = () => [t('أقراص'), t('كبسول'), t('شراب'), t('نقط'), t('كريم'), t('مرهم'), t('جل'), t('أمبول'), t('حقن'), t('فوار'), t('لبوس'), t('بخاخ'), t('قطرة عين'), t('محلول'), t('أكياس')];
export const SHORT_STATUS = () => ({ waiting: t('مستني'), ordered: t('اتطلب من المورد'), notified: t('اتبلّغ'), closed: t('اتقفل') } as Record<string, string>);
export const SHORT_TONE: Record<string, any> = { waiting: 'warning', ordered: 'info', notified: 'success', closed: 'neutral' };
/** «بعد 3 أيام», «النهارده», «من يومين» — how far a date is from today. */
export function daysWord(days: number): string {
  if (days === 0) return t('النهارده');
  if (days === 1) return t('بكرة');
  if (days === -1) return t('امبارح');
  if (days > 0) return t('بعد {0} يوم', [days]);
  return t('من {0} يوم', [-days]);
}
export function daysBetween(from: string, to: string): number {
  const [a, b] = [from, to].map((d) => { const [y, m, dd] = d.split('-').map(Number); return Date.UTC(y, m - 1, dd); });
  return Math.round((b - a) / 86400000);
}

/** Rows from a CSV file or from cells pasted out of Excel (tabs), quotes and all. */
export function parseSheet(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const firstLine = src.split('\n', 1)[0] || '';
  const sep = firstLine.includes('\t') ? '\t' : firstLine.split(';').length > firstLine.split(',').length ? ';' : ',';
  const out: string[][] = []; let rowv: string[] = []; let cell = ''; let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) { rowv.push(cell.trim()); cell = ''; }
    else if (ch === '\n') { rowv.push(cell.trim()); if (rowv.some(Boolean)) out.push(rowv); rowv = []; cell = ''; }
    else cell += ch;
  }
  rowv.push(cell.trim()); if (rowv.some(Boolean)) out.push(rowv);
  return out;
}
/** Which column is which, from the sheet's own headers, in Arabic or English. */
const HEADS: Record<string, RegExp> = {
  name: /^(name|product|item|اسم|الاسم|اسم الصنف|الصنف|اسم الدواء|الدواء|الدوا)$/i,
  barcode: /^(barcode|ean|gtin|باركود|الباركود|الكود)$/i,
  ingredient: /^(ingredient|active ingredient|generic|scientific name|المادة الفعالة|المادة|الاسم العلمي)$/i,
  strength: /^(strength|dose|التركيز|القوة)$/i,
  form: /^(form|dosage form|الشكل|الشكل الدوائي)$/i,
  company: /^(company|manufacturer|الشركة|الشركة المنتجة)$/i,
  rx: /^(rx|prescription|روشتة|بروشتة)$/i,
  controlled: /^(controlled|مراقب|جدول)$/i,
  price: /^(price|سعر|السعر|سعر البيع|سعر الجمهور)$/i,
  shelf: /^(shelf|location|الرف|المكان|الدرج)$/i,
};
export function sheetRows(text: string): { rows: any[]; columns: string[]; missingName: boolean } {
  const grid = parseSheet(text);
  if (!grid.length) return { rows: [], columns: [], missingName: true };
  const head = grid[0].map((h) => h.replace(/\s+/g, ' ').trim());
  const map: Record<string, number> = {};
  head.forEach((h, i) => { for (const [k, re] of Object.entries(HEADS)) if (re.test(h) && map[k] === undefined) map[k] = i; });
  if (map.name === undefined) return { rows: [], columns: Object.keys(map), missingName: true };
  const rows = grid.slice(1).map((r) => { const o: any = {}; for (const [k, i] of Object.entries(map)) o[k] = r[i] ?? ''; return o; }).filter((o) => o.name);
  return { rows, columns: Object.keys(map), missingName: false };
}
