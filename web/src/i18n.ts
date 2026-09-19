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

export function t(key: string, params?: (string | number)[]): string {
  let s = locale.value === 'en' ? en[key] ?? key : key;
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
apply();
