import { t } from '../i18n';

/** The parts shop's shared words: where a part was made, whether it fits, a request's state, and how a plate reads. */
export const ORIGIN = (): Record<string, string> => ({ original: t('أصلي'), oem: t('أصلي تجاري'), taiwan: t('تايواني'), china: t('صيني'), turkey: t('تركي'), korea: t('كوري'), japan: t('ياباني'), europe: t('أوروبي'), other: t('تاني') });
export const ORIGIN_KEYS = ['original', 'oem', 'taiwan', 'china', 'turkey', 'korea', 'japan', 'europe', 'other'];
export const FITS = (): Record<string, string> => ({ yes: t('يركب'), no: t('مش على قايمتها'), unknown: t('التوافق مش متسجل') });
export const REQ_STATUS = (): Record<string, string> => ({ open: t('لسه ماتطلبتش'), ordered: t('اتطلبت من المورد'), arrived: t('وصلت — مستنية العميل'), done: t('اتسلّمت'), cancelled: t('اتلغت') });
export const REQ_TONE: Record<string, any> = { open: 'warning', ordered: 'neutral', arrived: 'primary', done: 'success', cancelled: 'neutral' };
export const PAY_METHODS = (credit: boolean) => [{ value: 'cash', label: t('كاش') }, { value: 'card', label: t('فيزا') }, { value: 'wallet', label: t('محفظة') }, { value: 'transfer', label: t('تحويل / إنستاباي') },
  ...(credit ? [{ value: 'credit', label: t('على الحساب') }] : [])];

const AR = '٠١٢٣٤٥٦٧٨٩';
/** A plate is written in Arabic digits, as it is on the car. */
export const arDigits = (s: any) => String(s ?? '').replace(/[0-9]/g, (d) => AR[Number(d)]);
/** «رقب» and «ر ق ب» are the same letters; a plate shows them spaced. */
export const plateLetters = (s: any) => String(s ?? '').replace(/\s+/g, '').split('').join(' ');
export const plateText = (letters: any, numbers: any) => [plateLetters(letters), arDigits(String(numbers ?? '').replace(/\s+/g, ''))].filter(Boolean).join(' ');
export const hasPlate = (c: any) => !!(c && (String(c.plate_letters || '').trim() || String(c.plate_numbers || '').trim()));

/** A model's years, newest first; a year two ranges share shows each range's engine. */
export function yearOptions(ranges: any[]): { value: string; label: string; vehicle_id: string; year: number }[] {
  const out: any[] = [];
  const top = Math.max(...ranges.map((r) => r.year_to)); const bottom = Math.min(...ranges.map((r) => r.year_from));
  for (let y = top; y >= bottom; y--) {
    const hits = ranges.filter((r) => y >= r.year_from && y <= r.year_to);
    for (const r of hits) out.push({ value: `${r.id}:${y}`, label: hits.length > 1 && r.engine ? `${y} — ${r.engine}` : String(y), vehicle_id: r.id, year: y });
  }
  return out;
}

/** The store's calendar day of a moment («2026-10-31»), for dayText — never the browser's. */
export const dayIn = (s: string | null | undefined, tz: string) => (s ? new Date(s).toLocaleDateString('en-CA', { timeZone: tz }) : '');
