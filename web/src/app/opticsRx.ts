import { t } from '../i18n';

/** The prescription in words for lists and pages: «يمين ‎-2.50 / ‎-0.50 × 180، شمال ‎-1.75». */
const sgn = (n: number | null | undefined) => (n == null ? '' : `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(2)}`);
function eye(e: any, k: 'od' | 'os') {
  const s = e?.[`${k}_sph`], c = e?.[`${k}_cyl`], a = e?.[`${k}_axis`], add = e?.[`${k}_add`];
  if (s == null && c == null && add == null) return '';
  return [sgn(s ?? 0), c ? `${sgn(c)} × ${a ?? '?'}` : '', add ? `ADD ${sgn(add)}` : ''].filter(Boolean).join(' / ');
}
export function rxText(e: any): string {
  if (!e) return t('مفيش مقاس');
  const r = eye(e, 'od'), l = eye(e, 'os');
  // each eye's numbers isolated left to right (SPH / CYL × AXIS), whatever the sentence around them
  return [r ? `${t('يمين')} \u2066${r}\u2069` : '', l ? `${t('شمال')} \u2066${l}\u2069` : '', e.pd ? `PD \u2066${e.pd}\u2069` : ''].filter(Boolean).join('، ');
}
/** «اليمين زاد ربع درجة» — the change since the test before, in plain words. */
export function diffText(d: Record<string, number> | null | undefined): string {
  if (!d || !Object.keys(d).length) return '';
  const name: Record<string, string> = { od_sph: t('نظر اليمين'), os_sph: t('نظر الشمال'), od_cyl: t('انحراف اليمين'), os_cyl: t('انحراف الشمال'), od_add: t('إضافة اليمين'), os_add: t('إضافة الشمال') };
  return Object.entries(d).map(([k, v]) => `${name[k] || k} ${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(2)}`).join('، ');
}
export const emptyRx = () => ({ od_sph: '', od_cyl: '', od_axis: '', od_add: '', os_sph: '', os_cyl: '', os_axis: '', os_add: '', pd: '' });
export const rxBody = (m: Record<string, any>) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, String(v ?? '').trim() === '' ? null : String(v).replace(',', '.')]));
