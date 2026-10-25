import { t, dateLocale } from '../i18n';

/** The nursery's words, in one place, so every screen says the same thing the same way. */

export const RELATIONS = (): { value: string; label: string }[] => [
  { value: 'mother', label: t('الأم') }, { value: 'father', label: t('الأب') }, { value: 'grandparent', label: t('الجد / الجدة') },
  { value: 'sibling', label: t('أخ / أخت') }, { value: 'relative', label: t('قريب') }, { value: 'driver', label: t('السواق') },
  { value: 'nanny', label: t('المربية') }, { value: 'other', label: t('آخر') },
];
export const relationText = (r: string) => RELATIONS().find((x) => x.value === r)?.label || r;

export const PROGRAMS = () => [{ value: 'full', label: t('يوم كامل') }, { value: 'half', label: t('نص يوم') }, { value: 'custom', label: t('أيام مخصوصة') }];
export const programText = (p: string) => PROGRAMS().find((x) => x.value === p)?.label || p;

export const DAYS = () => [t('الحد'), t('الاتنين'), t('التلات'), t('الأربع'), t('الخميس'), t('الجمعة'), t('السبت')];

export const CHILD_STATUS = (): Record<string, string> => ({ enrolled: t('مسجّل'), waitlist: t('قائمة انتظار'), withdrawn: t('انسحب'), graduated: t('اتخرّج') });
export const CHILD_TONE: Record<string, any> = { enrolled: 'success', waitlist: 'info', withdrawn: 'neutral', graduated: 'accent' };

/** Where a child is today, as the gate and the home screen say it. */
export const STATE = (): Record<string, string> => ({ in: t('جوه'), out: t('مشي'), expected: t('لسه ماوصلش'), excused: t('معتذر'), absent: t('غايب'), off: t('مش يومه'), none: t('لسه ماوصلش') });
export const STATE_TONE: Record<string, any> = { in: 'success', out: 'neutral', expected: 'warning', excused: 'info', absent: 'danger', off: 'neutral', none: 'warning' };

export const MEALS = () => [{ value: 'breakfast', label: t('الفطار') }, { value: 'snack', label: t('السناك') }, { value: 'lunch', label: t('الغدا') }, { value: 'fruit', label: t('الفاكهة') }, { value: 'bottle', label: t('الرضعة') }];
export const AMOUNTS = () => [{ value: 'all', label: t('كله') }, { value: 'most', label: t('أغلبه') }, { value: 'half', label: t('نصه') }, { value: 'little', label: t('شوية') }, { value: 'none', label: t('ماكلش') }];
export const TOILET = () => [{ value: 'wet', label: t('حفاضة مبلولة') }, { value: 'bm', label: t('حفاضة براز') }, { value: 'potty', label: t('دخل الحمام') }, { value: 'accident', label: t('حادثة صغيرة') }];
export const MOODS = () => [{ value: 'happy', label: t('مبسوط'), emoji: '😊' }, { value: 'calm', label: t('هادي'), emoji: '🙂' }, { value: 'tired', label: t('تعبان'), emoji: '😴' }, { value: 'sad', label: t('زعلان'), emoji: '😢' }, { value: 'cranky', label: t('متضايق'), emoji: '😣' }];

export const ENTRY_KINDS = () => [
  { key: 'meal', label: t('أكل'), icon: 'utensils' }, { key: 'nap', label: t('نوم'), icon: 'moon' }, { key: 'toilet', label: t('حمام'), icon: 'droplet' },
  { key: 'mood', label: t('مزاج'), icon: 'smile' }, { key: 'activity', label: t('نشاط'), icon: 'palette2' }, { key: 'photo', label: t('صورة'), icon: 'camera' },
  { key: 'health', label: t('صحة'), icon: 'thermo' }, { key: 'note', label: t('ملاحظة'), icon: 'note' },
];

/** One line for an entry, as the timeline shows it. */
export function entryText(e: any): string {
  const p = e.payload || {};
  switch (e.kind) {
    case 'meal': return `${MEALS().find((m) => m.value === p.meal)?.label || t('أكل')}: ${AMOUNTS().find((a) => a.value === p.amount)?.label || '—'}`;
    case 'nap': return p.to ? t('نام من {0} لـ {1}', [p.from, p.to]) : t('نام من {0}', [p.from || '—']);
    case 'toilet': return TOILET().find((x) => x.value === p.what)?.label || t('حمام');
    case 'mood': { const m = MOODS().find((x) => x.value === p.mood); return m ? `${m.emoji} ${m.label}` : t('مزاج'); }
    case 'activity': return p.title || e.text || t('نشاط');
    case 'health': return [p.temp ? t('حرارة {0}°', [p.temp]) : '', e.text || ''].filter(Boolean).join(' — ') || t('صحة');
    case 'photo': return e.text || t('صورة');
    default: return e.text || '';
  }
}

export const INCIDENT_KINDS = () => [
  { value: 'fall', label: t('وقعة') }, { value: 'bite', label: t('عضّة') }, { value: 'injury', label: t('إصابة') }, { value: 'illness', label: t('تعب / مرض') },
  { value: 'allergy', label: t('حساسية') }, { value: 'behaviour', label: t('سلوك') }, { value: 'other', label: t('آخر') },
];
export const SEVERITY = () => [{ value: 'minor', label: t('بسيط') }, { value: 'moderate', label: t('متوسط') }, { value: 'serious', label: t('خطير') }];
export const SEVERITY_TONE: Record<string, any> = { minor: 'info', moderate: 'warning', serious: 'danger' };

export const FEE_KINDS = () => [
  { value: 'tuition', label: t('مصروفات') }, { value: 'registration', label: t('رسوم تسجيل') }, { value: 'bus', label: t('باص') }, { value: 'activity', label: t('نشاط') },
  { value: 'meals', label: t('وجبات') }, { value: 'item', label: t('زي / كتب') }, { value: 'other', label: t('أخرى') },
];
export const BILL_STATUS = (): Record<string, string> => ({ open: t('مستحقة'), partial: t('مدفوع جزء'), paid: t('مدفوعة'), void: t('ملغية') });
export const BILL_TONE: Record<string, any> = { open: 'warning', partial: 'info', paid: 'success', void: 'neutral' };

/** A photo of the nursery's, through the staff door (never the public one). */
export const staffPhoto = (id: string | null | undefined, size: 'sm' | 'md' = 'sm') => (id ? `/api/v1/nursery/media/${id}/${size}.webp` : null);
/** The same photo for a family, through their app's door. */
export const familyPhoto = (slug: string, id: string | null | undefined, size: 'sm' | 'md' = 'sm') => (id ? `/api/v1/shop/${encodeURIComponent(slug)}/nursery/media/${id}/${size}.webp` : null);

export function initials(name: string): string {
  const parts = String(name || '').trim().split(/\s+/);
  return (parts[0]?.[0] || '') + (parts[1]?.[0] || '');
}

/** Months → «سنة و 4 شهور». */
export function ageText(months: number | null | undefined): string {
  if (months === null || months === undefined) return '';
  const y = Math.floor(months / 12); const m = months % 12;
  const ys = y === 0 ? '' : y === 1 ? t('سنة') : y === 2 ? t('سنتين') : t('{0} سنين', [y]);
  const ms = m === 0 ? '' : m === 1 ? t('شهر') : m === 2 ? t('شهرين') : t('{0} شهور', [m]);
  return [ys, ms].filter(Boolean).join(t(' و ')) || t('أقل من شهر');
}

export const severeAllergies = (a: any[]) => (a || []).filter((x) => x.severity === 'severe');
export const allergyNames = (a: any[]) => (a || []).map((x) => x.name).join('، ');

/* ---- time, always on the nursery's own clock (a laptop set to another zone must not move a pickup) ---- */
const loc = () => dateLocale();
/** «2:55 م» on the nursery's clock. */
export function timeIn(s: string | null | undefined, tz: string): string {
  return s ? new Date(s).toLocaleTimeString(loc(), { timeZone: tz, hour: 'numeric', minute: '2-digit' }) : '—';
}
/** «25 أكتوبر، 2:55 م» on the nursery's clock. */
export function stampIn(s: string | null | undefined, tz: string): string {
  return s ? new Date(s).toLocaleString(loc(), { timeZone: tz, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—';
}
/** A calendar day (YYYY-MM-DD) as words — read as the day itself, never shifted by a timezone. */
export function dayText(d: string | null | undefined): string {
  return d ? new Date(`${String(d).slice(0, 10)}T12:00:00Z`).toLocaleDateString(loc(), { timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric' }) : '—';
}
/** A room's age band: «من الولادة» rather than «أقل من شهر». */
export const ageFrom = (m: number) => (m <= 0 ? t('من الولادة') : ageText(m));
