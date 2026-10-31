import { t } from '../i18n';

/** The workshop's shared words: the trades, where a job stands, how a thing is priced, and dates in the workshop's own clock. */
export const TRADE = (): Record<string, string> => ({ aluminium: t('ألوميتال'), metal: t('حدادة'), carpentry: t('نجارة'), general: t('ورشة عامة') });
export const STATUS = (): Record<string, string> => ({ enquiry: t('طلب جديد'), visit: t('معاينة'), quoted: t('عرض سعر'), approved: t('مستنية العربون'), in_progress: t('في التنفيذ'), ready: t('جاهزة'), done: t('اتسلّمت'), cancelled: t('اتلغت') });
export const STATUS_TONE: Record<string, any> = { enquiry: 'info', visit: 'info', quoted: 'warning', approved: 'warning', in_progress: 'primary', ready: 'success', done: 'neutral', cancelled: 'neutral' };
export const PRICING = (): Record<string, string> => ({ m2: t('بالمتر المربع'), metre: t('بالمتر الطولي'), piece: t('بالقطعة'), hour: t('بالساعة') });
export const UNIT = (): Record<string, string> => ({ m2: t('م²'), metre: t('م'), piece: t('قطعة'), hour: t('ساعة') });
export const SKETCH = (): Record<string, string> => ({ opening: t('فتحة (شباك / باب)'), box: t('صندوق (دولاب / وحدة)'), none: t('من غير رسمة') });
export const PAY_METHODS = () => [{ value: 'cash', label: t('كاش') }, { value: 'card', label: t('فيزا') }, { value: 'wallet', label: t('محفظة') }, { value: 'transfer', label: t('تحويل / إنستاباي') }];

/** «150 × 120 سم = 1.80 م²» — the measurement the way the craftsman says it. */
export function measureText(l: { pricing: string; width_cm?: any; height_cm?: any; measure?: any }): string {
  const w = Number(l.width_cm) || 0, h = Number(l.height_cm) || 0, m = Number(l.measure) || 0;
  if (l.pricing === 'm2') return w && h ? t('{0} × {1} سم = {2} م²', [w, h, m.toFixed(2)]) : t('من غير مقاس');
  if (l.pricing === 'metre') return w ? t('{0} سم = {1} م', [w, m.toFixed(2)]) : t('من غير مقاس');
  if (l.pricing === 'hour') return t('بالساعة');
  return t('بالقطعة');
}
/** Where the job stands, in one phrase: «تجميع (2 من 3)». */
export function stageText(j: { status: string; stage?: string | null }, stages: string[]): string {
  if (j.status !== 'in_progress' || !j.stage) return STATUS()[j.status] || j.status;
  const i = stages.indexOf(j.stage);
  return i >= 0 ? t('{0} ({1} من {2})', [j.stage, i + 1, stages.length]) : j.stage;
}

/* ---- the workshop's clock: a datetime-local box holds the store's own time, never the browser's */
function tzOffsetMinutes(d: Date, tz: string): number {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(d);
  const g = (k: string) => Number(p.find((x) => x.type === k)?.value);
  return Math.round((Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - d.getTime()) / 60000);
}
/** An instant → what a datetime-local input shows for it in the store's zone. */
export function toLocalInput(iso: string | null | undefined, tz: string): string {
  if (!iso) return '';
  const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(iso));
  const g = (k: string) => p.find((x) => x.type === k)?.value;
  return `${g('year')}-${g('month')}-${g('day')}T${g('hour')}:${g('minute')}`;
}
/** What a datetime-local input holds, meant in the store's zone → the instant. */
export function fromLocalInput(local: string, tz: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(local || '');
  if (!m) return null;
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  const off = tzOffsetMinutes(new Date(guess), tz);
  let utc = guess - off * 60000;
  const off2 = tzOffsetMinutes(new Date(utc), tz);
  if (off2 !== off) utc = guess - off2 * 60000;
  return new Date(utc).toISOString();
}
/** The store's calendar day of a moment («2026-11-18»). */
export const dayIn = (s: string | null | undefined, tz: string) => (s ? new Date(s).toLocaleDateString('en-CA', { timeZone: tz }) : '');
