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
/**
 * «offline» from the browser only means this PC lost its network. The system may still be right here — on the Windows program it runs
 * on this very PC, and on a shop's LAN it is one cable away — so the bar shows only when the system itself stops answering, and goes
 * away by itself the moment it answers again.
 */
export const net = reactive({ online: true, serverDown: false });
async function answers(): Promise<boolean> {
  try { return (await fetch('/health', { cache: 'no-store', signal: AbortSignal.timeout(4000) })).ok; } catch { return false; }
}
let recheck: ReturnType<typeof setInterval> | null = null;
async function checkServer() {
  net.online = await answers();
  if (!net.online && !recheck) recheck = setInterval(async () => { if (await answers()) { net.online = true; clearInterval(recheck!); recheck = null; } }, 5000);
}
if (typeof window !== 'undefined') {
  window.addEventListener('online', checkServer);
  window.addEventListener('offline', checkServer);
}
