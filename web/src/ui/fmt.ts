import { t as tr } from '../i18n';
import { dateLocale } from '../i18n';
export function fmtDate(s?: string | null, withTime = false) {
  if (!s) return '—';
  return new Date(s).toLocaleDateString(dateLocale(), withTime ? { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' } : { year: 'numeric', month: 'short', day: 'numeric' });
}
export function fmtTime(s?: string | null) { return s ? new Date(s).toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' }) : '—'; }
export function fmtNum(n: number | string | null | undefined, digits = 0) { return Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: 0 }); }
export function fmtMoney(n: number | string | null | undefined, currency = 'EGP') { return `${fmtNum(n, 2)} ${currency}`; }
export function fmtCredits(n: number | string | null | undefined) { return tr('{0} رصيد', [fmtNum(n, 2)]); }
export function fmtSigned(n: number | string) { const v = Number(n); return (v > 0 ? '+' : v < 0 ? '−' : '') + fmtNum(Math.abs(v), 2); }
export function fmtRel(s?: string | null) {
  if (!s) return '—';
  const d = (Date.now() - new Date(s).getTime()) / 1000;
  if (d < 60) return tr('الآن');
  if (d < 3600) return tr('قبل {0} د', [Math.floor(d / 60)]);
  if (d < 86400) return tr('قبل {0} س', [Math.floor(d / 3600)]);
  if (d < 7 * 86400) return tr('قبل {0} يوم', [Math.floor(d / 86400)]);
  return fmtDate(s);
}
export function daysLeft(s?: string | null) { return s ? Math.ceil((new Date(s).getTime() - Date.now()) / 86400000) : null; }
export function maskPhone(p?: string | null) { if (!p || p.length < 8) return p || '—'; return p.slice(0, 5) + '•'.repeat(Math.max(2, p.length - 8)) + p.slice(-3); }
export function pct(a: number, b: number) { return b ? Math.min(100, Math.round((a / b) * 100)) : 0; }
export function delta(cur: number, prev: number) { if (!prev && !cur) return null; if (!prev) return { value: 100, label: tr('مقابل الفترة السابقة') }; return { value: Math.round(((cur - prev) / prev) * 100), label: tr('مقابل الفترة السابقة') }; }
