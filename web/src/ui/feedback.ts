import { reactive } from 'vue';

/* ---- toasts ---- */
export type Toast = { id: number; tone: 'success' | 'error' | 'info'; text: string };
export const toasts = reactive<Toast[]>([]);
let tid = 0;
function push(tone: Toast['tone'], text: string, ms = 3200) {
  const t = { id: ++tid, tone, text };
  toasts.push(t);
  setTimeout(() => { const i = toasts.findIndex((x) => x.id === t.id); if (i >= 0) toasts.splice(i, 1); }, ms);
}
export const toast = { success: (t: string) => push('success', t), error: (t: string) => push('error', t, 5000), info: (t: string) => push('info', t) };

/* ---- confirm ---- */
export type ConfirmOpts = { title: string; message?: string; context?: string; confirmLabel?: string; cancelLabel?: string; danger?: boolean; typeToConfirm?: string; input?: { label: string; placeholder?: string } };
export const confirmState = reactive<{ open: boolean; opts: ConfirmOpts; resolve: ((v: boolean) => void) | null; value: string }>({ open: false, opts: { title: '' }, resolve: null, value: '' });
/** Confirm dialog with one text field. Resolves with the text (possibly empty) or null when cancelled. */
export function prompt(opts: Omit<ConfirmOpts, 'input'> & { label: string; placeholder?: string }): Promise<string | null> {
  const { label, placeholder, ...rest } = opts;
  return new Promise((resolve) => { confirmState.opts = { ...rest, input: { label, placeholder } }; confirmState.value = ''; confirmState.resolve = (ok) => resolve(ok ? confirmState.value : null); confirmState.open = true; });
}
export function confirm(opts: ConfirmOpts): Promise<boolean> {
  return new Promise((resolve) => { confirmState.opts = opts; confirmState.value = ''; confirmState.resolve = resolve; confirmState.open = true; });
}
export function settleConfirm(v: boolean) { confirmState.open = false; confirmState.resolve?.(v); confirmState.resolve = null; }

/* ---- network ---- */
export const net = reactive({ online: typeof navigator === 'undefined' ? true : navigator.onLine, serverDown: false });
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => (net.online = true));
  window.addEventListener('offline', () => (net.online = false));
}
