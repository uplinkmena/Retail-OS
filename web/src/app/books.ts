import { t } from '../i18n';

/** The bookshop's shared words: order and hold states, terms, and how a copy job reads. */
export const ORDER_STATUS = (): Record<string, string> => ({ request: t('مستني تجهيز'), ready: t('جاهز للاستلام'), done: t('اتسلّم'), cancelled: t('اتلغى') });
export const ORDER_TONE: Record<string, any> = { request: 'warning', ready: 'primary', done: 'success', cancelled: 'neutral' };
export const HOLD_STATUS = (): Record<string, string> => ({ waiting: t('مستني الكتاب'), held: t('محجوز على الرف'), done: t('اتسلّم'), cancelled: t('اتلغى'), expired: t('عدّى ميعاده') });
export const HOLD_TONE: Record<string, any> = { waiting: 'warning', held: 'primary', done: 'success', cancelled: 'neutral', expired: 'neutral' };
export const JOB_STATUS = (): Record<string, string> => ({ queued: t('في الطابور'), ready: t('جاهزة'), done: t('اتسلّمت'), cancelled: t('اتلغت') });
export const JOB_TONE: Record<string, any> = { queued: 'warning', ready: 'primary', done: 'success', cancelled: 'neutral' };
export const TERM = (): Record<string, string> => ({ '1': t('الترم الأول'), '2': t('الترم التاني'), year: t('السنة كلها') });
export const BINDING = (): Record<string, string> => ({ none: t('من غير'), staple: t('دبوس'), spiral: t('تجليد سلك'), thermal: t('تجليد حراري') });

/** «10 وش × 3 نسخ، ألوان، وشين، سلك» — a copy job in one line. */
export function specLine(s: any): string {
  if (!s) return '';
  return [s.title, t('{0} وش × {1}', [s.pages, s.copies]), s.color ? t('ألوان') : t('أبيض وأسود'), s.sides === 2 ? t('وشين') : '', s.size === 'A3' ? 'A3' : '',
    s.binding && s.binding !== 'none' ? BINDING()[s.binding] : '', s.lamination ? t('تغليف') : ''].filter(Boolean).join('، ');
}

/** The same sum the server makes, so the price moves while the operator types; the server recomputes on save. */
export function printQuote(p: any, s: any): { faces: number; sheets: number; per_copy: number; total: number; parts: { label: string; amount: number }[] } {
  const r2 = (x: number) => Math.round(x * 100) / 100;
  const pages = Math.max(1, Math.floor(Number(s.pages) || 1)); const copies = Math.max(1, Math.floor(Number(s.copies) || 1));
  const sheetsPerCopy = s.sides === 2 ? Math.ceil(pages / 2) : pages;
  let face = (s.color ? p.color : p.bw) * (s.size === 'A3' ? p.a3_factor : 1);
  if (s.sides === 2 && p.duplex_pct > 0) face *= 1 - p.duplex_pct / 100;
  const printing = r2(face * pages);
  const bind = s.binding === 'none' ? 0 : Number(p[s.binding]) || 0;
  const lam = s.lamination ? r2(p.lamination * sheetsPerCopy) : 0;
  const perCopy = r2(printing + bind + lam);
  const parts = [{ label: t('{0} وش {1}', [pages, s.color ? t('ألوان') : t('أبيض وأسود')]) + (s.size === 'A3' ? ' A3' : ''), amount: printing }];
  if (bind) parts.push({ label: BINDING()[s.binding], amount: bind });
  if (lam) parts.push({ label: t('تغليف'), amount: lam });
  return { faces: pages * copies, sheets: sheetsPerCopy * copies, per_copy: perCopy, total: r2(Math.max(p.min, perCopy * copies)), parts };
}
