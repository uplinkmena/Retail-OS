/**
 * Lightweight i18n. Arabic strings are the keys (source language); `en` maps them to English.
 * t('نص') → English when locale is 'en', otherwise the Arabic text itself. Positional params: t('باقٍ {0} يوم', [n]).
 */
import { ref, computed } from 'vue';
import { en } from './locales/en';

export type Locale = 'ar' | 'en';
const stored = (typeof localStorage !== 'undefined' && (localStorage.getItem('ros.locale') as Locale)) || null;
export const locale = ref<Locale>(stored === 'en' ? 'en' : 'ar');
export const isRtl = computed(() => locale.value === 'ar');

/**
 * The words of the business on screen (from /me or the store's own page): a nursery says «الحضانة» and
 * «أولياء الأمور». Sentences carry tokens — {place}, {a_place}, {your_place}, {to_place}, {customer},
 * {customers}, {to_customer} — and these fill them. Before any business is known, the shop words.
 */
type Words = Record<string, string>;
const SHOP_WORDS: { ar: Words; en: Words } = {
  ar: { place: 'المحل', a_place: 'محل', your_place: 'محلك', to_place: 'للمحل', customer: 'العميل', customers: 'العملاء', to_customer: 'للعميل' },
  en: { place: 'the shop', a_place: 'a shop', your_place: 'your shop', to_place: 'to the shop', customer: 'the customer', customers: 'customers', to_customer: 'to the customer' },
};
export const words = ref<{ ar: Words; en: Words }>(SHOP_WORDS);
export function setWords(w: { ar: Words; en: Words } | null | undefined) { words.value = w?.ar && w?.en ? w : SHOP_WORDS; }
const TOKEN = /\{(place|a_place|your_place|to_place|customer|customers|to_customer)\}/g;

export function t(key: string, params?: (string | number)[]): string {
  let s = locale.value === 'en' ? en[key] ?? key : key;
  if (s.includes('{')) {
    const w = words.value[locale.value] || SHOP_WORDS.ar; const lead = s.startsWith('{');
    s = s.replace(TOKEN, (_m, k) => w[k] ?? _m);
    if (lead && locale.value === 'en') s = s.charAt(0).toUpperCase() + s.slice(1); // «The nursery», not «the nursery», at the start of a label
  }
  if (params) params.forEach((p, i) => { s = s.split(`{${i}}`).join(String(p)); });
  return s;
}
export function setLocale(l: Locale) {
  locale.value = l;
  try { localStorage.setItem('ros.locale', l); } catch {}
  apply();
}
export function apply() {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = locale.value;
  document.documentElement.dir = locale.value === 'ar' ? 'rtl' : 'ltr';
}
export const dateLocale = () => (locale.value === 'en' ? 'en-GB' : 'ar-EG-u-nu-latn');
/** Switch language: labels are built when screens load, so the page reloads in the new language and direction. */
export function switchLocale(l: Locale) { setLocale(l); location.reload(); }
/** Server catalogues carry {ar, en} labels: pick the one for the current language. */
export function L(o: any, field = 'ar'): string { if (!o) return ''; return locale.value === 'en' ? o[field === 'ar' ? 'en' : `${field}_en`] ?? o[field] : o[field]; }
apply();
