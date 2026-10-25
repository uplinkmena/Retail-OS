import { t, dateLocale } from '../i18n';

/** Words and helpers shared by the events hall and the rental shop — plain, short, the same everywhere. */

export const EVENT_KINDS = () => [
  { value: 'wedding', label: t('فرح') }, { value: 'engagement', label: t('خطوبة') }, { value: 'birthday', label: t('عيد ميلاد') }, { value: 'aqiqa', label: t('سبوع / عقيقة') },
  { value: 'graduation', label: t('تخرّج') }, { value: 'conference', label: t('مؤتمر / حفلة شركة') }, { value: 'other', label: t('مناسبة') },
];
export const eventKind = (k: string) => EVENT_KINDS().find((x) => x.value === k)?.label || k;
export const EVENT_STATUS = (): Record<string, string> => ({ request: t('طلب من التطبيق'), hold: t('حجز مبدئي'), confirmed: t('مؤكد'), done: t('اتقفل'), cancelled: t('اتلغى') });
export const EVENT_TONE: Record<string, any> = { request: 'info', hold: 'warning', confirmed: 'success', done: 'neutral', cancelled: 'neutral' };

export const RENTAL_STATUS = (): Record<string, string> => ({ request: t('طلب من التطبيق'), reserved: t('محجوز'), out: t('برّه'), returned: t('رجع'), cancelled: t('اتلغى') });
export const RENTAL_TONE: Record<string, any> = { request: 'info', reserved: 'warning', out: 'accent', returned: 'success', cancelled: 'neutral' };
export const UNIT_STATUS = (): Record<string, string> => ({ available: t('متاحة'), maintenance: t('صيانة / تنضيف'), retired: t('متشالة') });

export const METHODS = () => [{ value: 'cash', label: t('كاش') }, { value: 'card', label: t('فيزا') }, { value: 'wallet', label: t('محفظة') }, { value: 'transfer', label: t('تحويل / إنستاباي') }];
export const methodText = (m: string) => METHODS().find((x) => x.value === m)?.label || m;

export function timeIn(s: string | null | undefined, tz: string): string {
  return s ? new Date(s).toLocaleTimeString(dateLocale(), { timeZone: tz, hour: 'numeric', minute: '2-digit' }) : '—';
}
export function stampIn(s: string | null | undefined, tz: string): string {
  return s ? new Date(s).toLocaleString(dateLocale(), { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }) : '—';
}
/** A calendar day as words, never moved by a timezone. */
export function dayText(d: string | null | undefined, long = false): string {
  return d ? new Date(`${String(d).slice(0, 10)}T12:00:00Z`).toLocaleDateString(dateLocale(), { timeZone: 'UTC', ...(long ? { weekday: 'long', day: 'numeric', month: 'long' } : { day: 'numeric', month: 'short', year: 'numeric' }) }) : '—';
}
export const addDays = (d: string, n: number) => { const [y, m, dd] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10); };
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
export const monthName = (ym: string) => new Date(`${ym}-15T12:00:00Z`).toLocaleDateString(dateLocale(), { month: 'long', year: 'numeric', timeZone: 'UTC' });
export const shiftMonth = (ym: string, n: number) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 15)).toISOString().slice(0, 7); };
/** The weeks of a month for a calendar grid, Saturday first (as an Egyptian wall calendar). */
export function monthGrid(ym: string): (string | null)[][] {
  const [y, m] = ym.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1)); const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = (first.getUTCDay() + 1) % 7; // Saturday = 0
  const cells: (string | null)[] = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => `${ym}-${String(i + 1).padStart(2, '0')}`)];
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7));
}
export const WEEK_HEAD = () => [t('سبت'), t('حد'), t('اتنين'), t('تلات'), t('أربع'), t('خميس'), t('جمعة')];
