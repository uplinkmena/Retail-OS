import { t as tr } from './i18n';
export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string, public messageAr?: string, public body?: any) { super(message); }
}
type Handlers = { unauthorized?: (url: string) => void; passwordChange?: () => void };
const handlers: Handlers = {};
export function setAuthHandlers(h: Handlers) { Object.assign(handlers, h); }

async function call<T = any>(method: string, url: string, body?: any, raw?: { data: Blob; type: string; name?: string }): Promise<T> {
  let r: Response;
  try {
    const headers: Record<string, string> = {};
    if (raw) { headers['Content-Type'] = raw.type; if (raw.name) headers['X-File-Name'] = encodeURIComponent(raw.name).slice(0, 200); }
    else if (body !== undefined) headers['Content-Type'] = 'application/json';
    r = await fetch(url, { method, headers, body: raw ? raw.data : body !== undefined ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
  } catch {
    throw new HttpError(0, 'network', tr('تعذّر الاتصال بالخادم'), tr('تعذّر الاتصال بالخادم. تحقق من الشبكة ثم أعد المحاولة.'));
  }
  const text = await r.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { message: text }; }
  if (!r.ok) {
    if (r.status === 401 && !url.endsWith('/login')) handlers.unauthorized?.(url);
    if (r.status === 403 && data?.error === 'password_change_required') handlers.passwordChange?.();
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
export function errText(e: any) { return e?.messageAr || e?.message || tr('حدث خطأ غير متوقع'); }
export function qs(params: Record<string, any>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? '?' + s : '';
}
