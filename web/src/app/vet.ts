import { t } from '../i18n';
import { daysBetween } from './bookings';

/** The vet clinic's shared words and small sums: species, visit kinds, ages, temperatures and due dates. */

export const SPECIES = (): Record<string, string> => ({ cat: t('قطة'), dog: t('كلب'), bird: t('طائر'), rabbit: t('أرنب'), turtle: t('سلحفاة'), hamster: t('هامستر'), horse: t('حصان'), other: t('حيوان تاني') });
/** A quiet hue per species: it tells what animal it is at a glance, it is not decoration. */
export const SPECIES_HUE: Record<string, string> = { cat: '#B7791F', dog: '#2B6F77', bird: '#4E7D3A', rabbit: '#A35A72', turtle: '#5F7A3A', hamster: '#9A6B3F', horse: '#6B5B4B', other: '#6B665E' };
export const SEX = (): Record<string, string> => ({ male: t('ذكر'), female: t('أنثى'), unknown: t('مش معروف') });
export const KINDS = (): Record<string, string> => ({ consult: t('كشف'), vaccine: t('تطعيم'), grooming: t('جرومينج'), followup: t('متابعة'), surgery: t('عملية'), emergency: t('طوارئ') });
export const VSTATUS = (): Record<string, string> => ({ waiting: t('مستني'), in_room: t('مع الدكتور'), done: t('خلص'), cancelled: t('اتلغى') });
export const VSTATUS_TONE: Record<string, any> = { waiting: 'warning', in_room: 'primary', done: 'success', cancelled: 'neutral' };
export const VAX_KIND = (): Record<string, string> => ({ vaccine: t('تطعيم'), deworm: t('طارد ديدان'), parasite: t('براغيث وقراد') });
export const STAY_STATUS = (): Record<string, string> => ({ booked: t('محجوز'), in: t('موجود'), out: t('خرج'), cancelled: t('اتلغى') });
export const STAY_TONE: Record<string, any> = { booked: 'warning', in: 'primary', out: 'success', cancelled: 'neutral' };

export const petPhoto = (id: string | null | undefined, size: 'sm' | 'md' = 'sm') => (id ? `/api/v1/vet/media/${id}/${size}.webp` : null);
export const ownerPetPhoto = (slug: string, id: string | null | undefined, size: 'sm' | 'md' = 'sm') => (id ? `/api/v1/shop/${encodeURIComponent(slug)}/vet/media/${id}/${size}.webp` : null);

/** «سنتين و3 شهور», «4 شهور», «3 أسابيع» — from a birth date that is often a guess. */
export function ageText(birth: string | null | undefined, today: string): string {
  if (!birth) return '';
  const days = daysBetween(birth, today);
  if (days < 0) return '';
  if (days < 60) { const w = Math.max(1, Math.floor(days / 7)); return w === 1 ? t('أسبوع') : t('{0} أسابيع', [w]); }
  const months = Math.floor(days / 30.44);
  if (months < 12) return months === 1 ? t('شهر') : t('{0} شهور', [months]);
  const y = Math.floor(months / 12); const m = months % 12;
  const years = y === 1 ? t('سنة') : y === 2 ? t('سنتين') : t('{0} سنين', [y]);
  return m ? t('{0} و{1} شهور', [years, m]) : years;
}

/** Normal temperatures the doctor knows by heart, written down so a reading outside them says so in words. */
const TEMP: Record<string, [number, number]> = { cat: [38.1, 39.2], dog: [38.3, 39.2], rabbit: [38.5, 40], hamster: [36, 38.5], horse: [37.2, 38.3] };
export function tempNote(species: string, c: number | null | undefined): { tone: 'ok' | 'bad' | 'warn'; text: string } | null {
  const r = TEMP[species];
  if (!r || c == null || Number.isNaN(Number(c))) return null;
  const v = Number(c);
  const range = `\u2066${r[0]}–${r[1]}\u2069`;
  if (v > r[1]) return { tone: 'bad', text: t('عالية (الطبيعي {0})', [range]) };
  if (v < r[0]) return { tone: 'warn', text: t('واطية (الطبيعي {0})', [range]) };
  return { tone: 'ok', text: t('طبيعية') };
}

/** Where a vaccine's next date stands — always in words, the colour only repeats them. */
export function dueState(next: string | null | undefined, today: string): { tone: 'ok' | 'warn' | 'bad' | 'none'; text: string; days: number | null } {
  if (!next) return { tone: 'none', text: t('مفيش ميعاد جاي'), days: null };
  const d = daysBetween(today, next);
  if (d < 0) return { tone: 'bad', text: d === -1 ? t('متأخر يوم') : d === -2 ? t('متأخر يومين') : t('متأخر {0} يوم', [-d]), days: d };
  if (d === 0) return { tone: 'bad', text: t('النهارده'), days: d };
  if (d <= 14) return { tone: 'warn', text: d === 1 ? t('بكرة') : d === 2 ? t('بعد يومين') : d <= 10 ? t('بعد {0} أيام', [d]) : t('بعد {0} يوم', [d]), days: d };
  if (d <= 60) return { tone: 'ok', text: t('بعد {0} يوم', [d]), days: d };
  return { tone: 'ok', text: t('في ميعاده'), days: d };
}

/** «من 25 دقيقة» — how long a pet has been waiting; past an hour in hours. */
export function waited(since: string | null | undefined, now = Date.now()): string {
  if (!since) return '';
  const m = Math.max(0, Math.round((now - Date.parse(since)) / 60000));
  if (m < 1) return t('لسه واصل');
  if (m < 60) return t('{0} دقيقة', [m]);
  const h = Math.floor(m / 60); const r = m % 60;
  return r ? t('{0} س و{1} د', [h, r]) : t('{0} ساعة', [h]);
}
/** «سنة»، «3 شهور»، «3 أسابيع» — how often a vaccine comes back. */
export const everyText = (n: number) => (n % 365 === 0 ? (n === 365 ? t('سنة') : t('{0} سنين', [n / 365])) : n % 30 === 0 ? (n === 30 ? t('شهر') : t('{0} شهور', [n / 30])) : n % 7 === 0 ? t('{0} أسابيع', [n / 7]) : t('{0} يوم', [n]));
export const kg = (v: number | null | undefined) => (v == null ? '' : `${Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 })}`);
