import { computed } from 'vue';
import { t } from '../i18n';
import { hasModule } from './session';

/** The workshop's shared words: the trades, where a job stands, how a thing is priced, and dates in the workshop's own clock. */
export const TRADE = (): Record<string, string> => ({ aluminium: t('ألوميتال'), metal: t('حدادة'), carpentry: t('نجارة'), general: t('ورشة عامة'), tailor: t('تفصيل'), print: t('مطبعة'), optics: t('نظارات') });
export const STATUS = (): Record<string, string> => ({ enquiry: t('طلب جديد'), visit: t('معاينة'), quoted: t('عرض سعر'), approved: t('مستنية العربون'), in_progress: t('في التنفيذ'), ready: t('جاهزة'), done: t('اتسلّمت'), cancelled: t('اتلغت') });
export const STATUS_TONE: Record<string, any> = { enquiry: 'info', visit: 'info', quoted: 'warning', approved: 'warning', in_progress: 'primary', ready: 'success', done: 'neutral', cancelled: 'neutral' };
export const PRICING = (): Record<string, string> => ({ m2: t('بالمتر المربع'), metre: t('بالمتر الطولي'), piece: t('بالقطعة'), hour: t('بالساعة') });
export const UNIT = (): Record<string, string> => ({ m2: t('م²'), metre: t('م'), piece: t('قطعة'), hour: t('ساعة') });
export const SKETCH = (): Record<string, string> => ({ opening: t('فتحة (شباك / باب)'), box: t('صندوق (دولاب / وحدة)'), banner: t('لافتة / بنر'), none: t('من غير رسمة') });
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

/* ---- the three products on this engine: a workshop, a tailor, a print shop — each in its own words, under its own address */
export type Vertical = 'workshop' | 'tailor' | 'press' | 'optics';
export function useVertical() {
  const kind = computed<Vertical>(() => (hasModule('optics') ? 'optics' : hasModule('tailoring') ? 'tailor' : hasModule('print_shop') ? 'press' : 'workshop'));
  const base = computed(() => (kind.value === 'optics' ? '/optics' : kind.value === 'tailor' ? '/tailor' : kind.value === 'press' ? '/press' : '/jobs'));
  const w = computed(() => WORDS[kind.value]());
  return { kind, base, w };
}
const WORDS: Record<Vertical, () => Record<string, string>> = {
  workshop: () => ({ job: t('الشغلانة'), jobs: t('الشغلانات'), newJob: t('شغلانة جديدة'), home: t('الورشة النهارده'), quote: t('عرض السعر'), makeQuote: t('اعمل عرض السعر'), editQuote: t('عدّل عرض السعر'), lines: t('البنود'), addLine: t('ضيف بند'),
    team: t('الصنايعية وأجورهم'), wages: t('أجور الصنايعية'), appt: t('ميعاد التركيب'), apptShort: t('التركيب'), setup: t('إعداد الورشة'), boardHint: t('كل شغلانة في عمودها: من الطلب للمعاينة لعرض السعر للتنفيذ للتسليم.') }),
  tailor: () => ({ job: t('الطلبية'), jobs: t('طلبات التفصيل'), newJob: t('طلبية تفصيل جديدة'), home: t('التفصيل النهارده'), quote: t('حساب الطلبية'), makeQuote: t('احسب الطلبية'), editQuote: t('عدّل الطلبية'), lines: t('القطع'), addLine: t('ضيف قطعة'),
    team: t('الخياطين وأجورهم'), wages: t('أجور الخياطين'), appt: t('ميعاد البروفة'), apptShort: t('البروفة'), setup: t('إعداد الترزي'), boardHint: t('كل طلبية في مرحلتها: من الاستلام للقص للخياطة للبروفة للتسليم.') }),
  optics: () => ({ job: t('طلب النظارة'), jobs: t('طلبات النظارات'), newJob: t('نظارة جديدة'), home: t('المحل النهارده'), quote: t('حساب النظارة'), makeQuote: t('احسب النظارة'), editQuote: t('عدّل الطلب'), lines: t('البنود'), addLine: t('ضيف بند'),
    team: t('الفنيين وأجورهم'), wages: t('أجور الفنيين'), appt: t('ميعاد الاستلام'), apptShort: t('الاستلام'), setup: t('إعداد النظارات'), boardHint: t('كل نظارة في مرحلتها: من الطلب للمعمل لوصول العدسات للتركيب للتسليم.') }),
  press: () => ({ job: t('الطلب'), jobs: t('الطلبات'), newJob: t('طلب جديد'), home: t('المطبعة النهارده'), quote: t('عرض السعر'), makeQuote: t('اعمل عرض السعر'), editQuote: t('عدّل عرض السعر'), lines: t('البنود'), addLine: t('ضيف بند'),
    team: t('الفريق وأجورهم'), wages: t('أجور الفريق'), appt: t('ميعاد التركيب'), apptShort: t('التركيب'), setup: t('إعداد المطبعة'), boardHint: t('كل طلب في مرحلته: من التصميم للبروفة للطباعة للتشطيب للتسليم.') }),
};

/* ---- the tailor's measurements, in the order the card numbers them */
export const MEASURES = (): { key: string; ar: string }[] => [
  { key: 'neck', ar: t('الرقبة') }, { key: 'shoulder', ar: t('الكتف') }, { key: 'chest', ar: t('الصدر') }, { key: 'waist', ar: t('الوسط') }, { key: 'hips', ar: t('الحوض') }, { key: 'sleeve', ar: t('طول الكم') },
  { key: 'length', ar: t('الطول') }, { key: 'rise', ar: t('الدور') }, { key: 'thigh', ar: t('الفخذ') }, { key: 'trouser_length', ar: t('طول البنطلون') }, { key: 'bottom', ar: t('الأسفل') },
];
export const GENDER = (): Record<string, string> => ({ male: t('رجالي'), female: t('حريمي'), child: t('طفل') });
/** «الصدر 104 · الوسط 92» — the sizes of a piece in a line of words, for lists and the job page. */
export function sizesText(m: Record<string, any> | null | undefined, keys?: string[]): string {
  return MEASURES().filter((x) => m && m[x.key] != null && (!keys || keys.includes(x.key))).map((x) => `${x.ar} ${m![x.key]}`).join(' · ');
}
export const PROOF_STATUS = (): Record<string, string> => ({ draft: t('لسه ماتبعتتش'), sent: t('مستنية موافقة العميل'), approved: t('اتوافق عليها'), changes: t('عايز تعديل'), replaced: t('اتبدّلت بنسخة أحدث') });
export const PROOF_TONE: Record<string, any> = { draft: 'neutral', sent: 'warning', approved: 'success', changes: 'danger', replaced: 'neutral' };
export const proofImage = (id: string | null | undefined, size: 'sm' | 'md' = 'md') => (id ? `/api/v1/jobs/media/${id}/${size}.webp` : null);

/** «قماش من المحل: كتان — 3 م» — where the cloth came from, for a tailor's line. */
export const fabricText = (l: any): string => { const f = l.spec?.fabric; if (!f || (!f.name && !f.metres)) return ''; const m = f.metres ? t('{0} م', [f.metres]) : ''; return `${f.source === 'shop' ? t('قماش من المحل') : t('قماش العميل')}: ${[f.name, m].filter(Boolean).join(' — ')}`; };
