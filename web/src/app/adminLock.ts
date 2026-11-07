import { reactive } from 'vue';
import { api, errText } from '../api';
import { t } from '../i18n';
import { pageOpened } from './opened';

/**
 * «قفل الإدارة» on the screen side: the section where the shop is set up asks for the owner's password before it opens, and stays open
 * for a quarter of an hour of use. The server keeps the real door (a change there is refused without it); this only asks at the right
 * moment — when a page of the section is opened, or when the server says a change needs it.
 */
export const ADMIN_PATHS = ['/staff', '/roles', '/branches', '/modules', '/settings', '/devices', '/audit'];
export const isAdminPath = (p: string) => p === '/whatsapp' || ADMIN_PATHS.some((a) => p === a || p.startsWith(a + '/'));

export const adminLock = reactive({ on: false, until: 0, open: false, busy: false, error: '' });
export const adminOpen = () => !adminLock.on || adminLock.until > Date.now() + 3000;

export function setAdminLock(s: { on?: boolean; until?: string | null } | null | undefined) {
  adminLock.on = !!s?.on;
  adminLock.until = s?.until ? Date.parse(s.until) : 0;
}

let pending: Promise<boolean> | null = null;
let settle: ((ok: boolean) => void) | null = null;

/** Opens the password box (once, however many places ask at the same moment). Resolves true when the section opened. */
export function askAdminPassword(force = false): Promise<boolean> {
  if (force) adminLock.until = 0;
  if (adminOpen()) return Promise.resolve(true);
  if (!pending) pending = new Promise<boolean>((res) => { settle = res; adminLock.error = ''; adminLock.open = true; });
  // a screen opened straight on the section (a reload there) waits here for the owner: it is up, not stuck
  pageOpened();
  return pending;
}
function finish(ok: boolean) { adminLock.open = false; settle?.(ok); settle = null; pending = null; }

export async function submitAdminPassword(password: string) {
  if (!password) { adminLock.error = t('اكتب كلمة سر المالك'); return; }
  adminLock.busy = true; adminLock.error = '';
  try {
    const r = await api.post('/api/v1/auth/admin-unlock', { password });
    setAdminLock(r);
    finish(true);
  } catch (e: any) {
    adminLock.error = e?.code === 'bad_admin_password' ? t('كلمة سر المالك غلط. جرّب تاني.') : errText(e);
  } finally { adminLock.busy = false; }
}
export const cancelAdminPassword = () => finish(false);

/** «اقفل الإدارة دلوقتي». */
export async function lockAdminNow() {
  try { setAdminLock(await api.post('/api/v1/auth/admin-lock', {})); } catch { adminLock.until = 0; }
}

/** On every page of the section: tells the server it is still in use (which keeps it open) and learns the new end. */
export async function touchAdmin() {
  try { setAdminLock(await api.get('/api/v1/auth/admin-lock')); } catch { /* the next change will ask if it has to */ }
}
