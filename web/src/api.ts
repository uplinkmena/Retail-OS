import { t as tr } from './i18n';
import { zodText } from './lib/zodText';
export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string, public messageAr?: string, public body?: any) { super(message); }
}
/**
 * The Windows program shows the system that runs on this very PC (127.0.0.1). There, «no answer» means the program is restarting
 * (an update, a start), never that the internet is down — so nothing it says may point at the network.
 */
export const ON_THIS_PC = typeof location !== 'undefined' && /^(127\.0\.0\.1|\[::1\])$/.test(location.hostname);
type Handlers = { unauthorized?: (url: string) => void; passwordChange?: () => void; adminLocked?: () => Promise<boolean> };
const handlers: Handlers = {};
export function setAuthHandlers(h: Handlers) { Object.assign(handlers, h); }

async function call<T = any>(method: string, url: string, body?: any, raw?: { data: Blob; type: string; name?: string }, retried = false): Promise<T> {
  let r: Response;
  try {
    const headers: Record<string, string> = {};
    if (raw) { headers['Content-Type'] = raw.type; if (raw.name) headers['X-File-Name'] = encodeURIComponent(raw.name).slice(0, 200); }
    else if (body !== undefined) headers['Content-Type'] = 'application/json';
    r = await fetch(url, { method, headers, body: raw ? raw.data : body !== undefined ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
  } catch {
    throw ON_THIS_PC
      ? new HttpError(0, 'network', tr('النظام مش بيرد دلوقتي'), tr('النظام مش بيرد دلوقتي. استنى ثواني وجرّب تاني.'))
      : new HttpError(0, 'network', tr('تعذّر الاتصال بالخادم'), tr('تعذّر الاتصال بالخادم. تحقق من الشبكة ثم أعد المحاولة.'));
  }
  const text = await r.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { message: text }; }
  if (!r.ok) {
    if (r.status === 401 && !url.endsWith('/login')) handlers.unauthorized?.(url);
    if (r.status === 403 && data?.error === 'password_change_required') handlers.passwordChange?.();
    // «قفل الإدارة»: the owner's password opens the section, and the same change is sent once more
    if (r.status === 403 && data?.error === 'admin_locked' && !retried && handlers.adminLocked && (await handlers.adminLocked())) return call<T>(method, url, body, raw, true);
    throw new HttpError(r.status, data?.error || 'error', data?.message || r.statusText, data?.message_ar, data);
  }
  return data as T;
}
export const api = {
  get: <T = any>(url: string) => call<T>('GET', url),
  post: <T = any>(url: string, body?: any) => call<T>('POST', url, body ?? {}),
  put: <T = any>(url: string, body?: any) => call<T>('PUT', url, body ?? {}),
  patch: <T = any>(url: string, body?: any) => call<T>('PATCH', url, body ?? {}),
  del: <T = any>(url: string) => call<T>('DELETE', url),
  upload: <T = any>(url: string, file: Blob, name?: string) => call<T>('POST', url, undefined, { data: file, type: file.type || 'application/octet-stream', name }),
};
/** A refused form names its boxes (the server sends what was wrong); anything else speaks with the server's own words. */
export function errText(e: any) {
  if (e?.code === 'validation_error') { const z = zodText(e?.body?.details, tr); if (z) return z; }
  return e?.messageAr || e?.message || tr('حدث خطأ غير متوقع');
}
export function qs(params: Record<string, any>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? '?' + s : '';
}
