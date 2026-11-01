import { reactive } from 'vue';
import { me } from './session';

/**
 * While the Windows program updates itself, the system it shows goes away for a minute. This keeps the window honest about it: a
 * screen that says what is happening — the updater itself tells it, from 127.0.0.1:7421 on this PC — instead of errors, and the
 * new version opened by itself the moment it answers. On the till a newer version is offered, never forced in the middle of a sale.
 */
export const updating = reactive({
  on: false,
  to: '',
  message: '',
  stage: '',
  done: false,
  ok: null as boolean | null,
  since: 0,
  slow: false,
  /** The program came back as another version while the till was open: offered with a button, not reloaded under the cashier. */
  newer: '',
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function health(): Promise<{ ok: boolean; version: string } | null> {
  try {
    const r = await fetch('/health', { cache: 'no-store', signal: AbortSignal.timeout(4000) });
    const j = await r.json().catch(() => null);
    return { ok: r.ok && !!j?.ok, version: String(j?.version || '') };
  } catch { return null; }
}
async function progress(): Promise<any | null> {
  try { return await (await fetch('http://127.0.0.1:7421/', { cache: 'no-store', signal: AbortSignal.timeout(2500) })).json(); } catch { return null; }
}

let polling = false;
async function poll() {
  if (polling) return;
  polling = true;
  try {
    while (updating.on) {
      const p = await progress();
      if (p) {
        updating.stage = String(p.stage || '');
        updating.message = String(p.message_ar || '');
        if (p.done) { updating.done = true; updating.ok = !!p.ok; }
      }
      const h = await health();
      const loaded = me.value?.version;
      // another version answering means the new one is up; the same one answering after the updater finished means it was put back
      if (h?.ok && ((loaded && h.version && h.version !== loaded) || updating.done)) { location.reload(); return; }
      if (Date.now() - updating.since > 8 * 60000) updating.slow = true;
      await sleep(2000);
    }
  } finally { polling = false; }
}

/** The owner pressed «حدّث دلوقتي», or the window noticed the updater at work. */
export function showUpdating(to: string) {
  Object.assign(updating, { on: true, to, message: '', stage: '', done: false, ok: null, since: Date.now(), slow: false, newer: '' });
  void poll();
}

let watching = false;
/**
 * The program can also update at night or when the PC starts, with this window open. Every half minute: is the program still the
 * version this page came from? If not, open the new one (or offer it, on the till). If it stopped answering and the updater is at
 * work, show what it is doing.
 */
export function watchVersion() {
  if (watching || me.value?.edition !== 'desktop') return;
  watching = true;
  let misses = 0;
  setInterval(async () => {
    if (updating.on) return;
    const h = await health();
    if (!h) {
      misses += 1;
      if (misses >= 2 && (await progress())) showUpdating('');
      return;
    }
    misses = 0;
    const loaded = me.value?.version;
    if (h.ok && loaded && h.version && h.version !== loaded) {
      if (location.pathname.startsWith('/pos')) updating.newer = h.version;
      else location.reload();
    }
  }, 30000);
}
