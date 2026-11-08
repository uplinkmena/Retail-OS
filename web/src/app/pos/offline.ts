import { computed, reactive } from 'vue';
import { api } from '../../api';

/**
 * The till's own memory of the shop, and the queue of what it did while nobody was listening.
 *
 * Everything here obeys one rule: **the till never invents a number the server would have decided.** It
 * keeps a copy of the catalogue so it can price a basket at the shelf price, and nothing else — no offers,
 * no points, no coupons, no credit, because each of those is a decision that belongs to the server and a
 * decision made from a stale copy is one the shop has to honour without having made it.
 *
 * Every action gets an id before it is ever sent, so sending it twice is not a second sale. The queue is in
 * IndexedDB rather than memory, so a closed lid, a refreshed tab or a flat battery does not lose the day.
 */

const DB = 'ros-till';
const VERSION = 1;
const ITEMS = 'items';        // the register's copy of the sellable catalogue
const OUTBOX = 'outbox';      // what has not reached the server yet
const KEEP = 'keep';          // small things: the snapshot's stamp, the register it belongs to

export type TillItem = {
  variant_id: string; product_id: string; name: string; variant_name: string | null; sku: string | null;
  barcodes: string[]; price: number; tax_rate: number; unit_symbol: string | null; allows_decimal: boolean;
  kind: string; track_inventory: boolean; serial_kind: 'none' | 'serial' | 'imei'; track_expiry: boolean;
  on_hand: number; thumb: string | null; scale_plu: string | null;
  packs: { barcode: string | null; factor: number; price: number | null; unit: string | null }[];
};
export type QueuedAction = {
  client_id: string;
  kind: 'sale' | 'shift_close' | 'cash_move';
  at: string;
  data: any;
  tries: number;
  last_error: string | null;
  /** What the till printed at the time, so a receipt can be reprinted before the server has seen it. */
  local: any;
};

/* ------------------------------------------------------------------ the store itself */

let opening: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  if (opening) return opening;
  opening = new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, VERSION);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains(ITEMS)) d.createObjectStore(ITEMS, { keyPath: 'variant_id' });
      if (!d.objectStoreNames.contains(OUTBOX)) d.createObjectStore(OUTBOX, { keyPath: 'client_id' });
      if (!d.objectStoreNames.contains(KEEP)) d.createObjectStore(KEEP);
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return opening;
}
function tx<T>(store: string, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then((d) => new Promise<T>((resolve, reject) => {
    const t = d.transaction(store, mode);
    const req = run(t.objectStore(store));
    req.onsuccess = () => resolve(req.result as T);
    req.onerror = () => reject(req.error);
  }));
}
const keep = {
  get: <T>(k: string) => tx<T>(KEEP, 'readonly', (s) => s.get(k) as IDBRequest<T>),
  set: (k: string, v: any) => tx(KEEP, 'readwrite', (s) => s.put(v, k) as IDBRequest<any>),
};

/* ------------------------------------------------------------------ what the screen watches */

export const till = reactive({
  /** Whether this register is allowed to sell on its own at all. */
  enabled: false,
  register_id: '' as string,
  /**
   * Whether the server answered the last time the browser said the network changed. Not the browser's own «online»: on the Windows
   * program the server is on this PC, so the internet going down must not put the till into its offline mode.
   */
  online: true,
  /** What the server last actually answered. This is the one the screen trusts. */
  reachable: true,
  items: 0,
  taken_at: '' as string,
  queued: 0,
  refused: 0,
  syncing: false,
  lastSync: '' as string,
  lastError: '' as string,
});

/** Offline means "the server did not answer", not "the browser says so" — the two disagree more than you'd think. */
export const offline = computed(() => !till.reachable || !till.online);
// a copy of the catalogue was taken (even an empty one: a shop that sells only through «البيع السريع» has no items to copy)
export const canSellOffline = computed(() => till.enabled && (till.items > 0 || !!till.taken_at));

/* ------------------------------------------------------------------ the catalogue copy */

export async function loadLocalState(registerId: string, enabled: boolean): Promise<void> {
  till.register_id = registerId;
  till.enabled = enabled;
  if (!enabled) { till.items = 0; return; }
  const meta = (await keep.get<any>('snapshot').catch(() => null)) || {};
  till.taken_at = meta.register_id === registerId ? meta.taken_at || '' : '';
  till.items = meta.register_id === registerId ? Number(meta.count || 0) : 0;
  await countQueue();
}

/** Pulls the whole catalogue, page by page, and swaps it in only once it is complete. */
export async function pullSnapshot(registerId: string, onProgress?: (n: number, total: number) => void): Promise<number> {
  const page = 1000;
  let offset = 0; let total = 0; let taken = '';
  const all: TillItem[] = [];
  for (;;) {
    const r = await api.get(`/api/v1/pos/snapshot?register_id=${registerId}&limit=${page}&offset=${offset}`);
    total = r.total; taken = r.taken_at;
    all.push(...r.items);
    onProgress?.(all.length, total);
    if (all.length >= total || !r.items.length) break;
    offset += page;
  }
  const d = await open();
  await new Promise<void>((resolve, reject) => {
    const t = d.transaction(ITEMS, 'readwrite');
    const s = t.objectStore(ITEMS);
    s.clear();
    for (const it of all) s.put(it);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
  await keep.set('snapshot', { register_id: registerId, taken_at: taken, count: all.length });
  till.items = all.length; till.taken_at = taken; till.register_id = registerId;
  return all.length;
}

export async function localItems(): Promise<TillItem[]> {
  return tx<TillItem[]>(ITEMS, 'readonly', (s) => s.getAll() as IDBRequest<TillItem[]>);
}

/** The same search the server does, done badly but locally: by barcode first, then by name or SKU. */
export async function localSearch(q: string, limit = 40): Promise<TillItem[]> {
  const needle = q.trim().toLowerCase();
  if (!needle) return [];
  const all = await localItems();
  const out = all.filter((i) => i.barcodes.some((b) => b.toLowerCase() === needle));
  if (out.length) return out.slice(0, limit);
  return all.filter((i) => `${i.name} ${i.variant_name || ''} ${i.sku || ''}`.toLowerCase().includes(needle)).slice(0, limit);
}

/** A scan, answered from the copy: the item itself, a pack barcode, or nothing. */
export async function localScan(code: string): Promise<{ item: TillItem; qty: number; unit_price: number; pack_unit?: string | null } | null> {
  const c = code.trim().toLowerCase();
  if (!c) return null;
  const all = await localItems();
  const plain = all.find((i) => i.barcodes.some((b) => b.toLowerCase() === c));
  if (plain) return { item: plain, qty: 1, unit_price: plain.price };
  for (const i of all) {
    const pack = i.packs.find((p) => p.barcode && p.barcode.toLowerCase() === c);
    if (pack) return { item: i, qty: pack.factor, unit_price: pack.price != null ? Math.round((pack.price / pack.factor) * 100) / 100 : i.price, pack_unit: pack.unit };
  }
  const bySku = all.find((i) => (i.sku || '').toLowerCase() === c);
  return bySku ? { item: bySku, qty: 1, unit_price: bySku.price } : null;
}

/* ------------------------------------------------------------------ the queue */

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`);
/** A new name for one basket or action, never reused (the server keeps each one once). */
export const newClientId = uid;

/** `clientId`: the name the basket already had when it was tried online first, so the server can tell it is the same sale. */
export async function queueAction(kind: QueuedAction['kind'], data: any, local?: any, clientId?: string): Promise<QueuedAction> {
  const a: QueuedAction = { client_id: clientId || uid(), kind, at: new Date().toISOString(), data, tries: 0, last_error: null, local: local ?? null };
  await tx(OUTBOX, 'readwrite', (s) => s.put(a) as IDBRequest<any>);
  await countQueue();
  return a;
}
export async function queued(): Promise<QueuedAction[]> {
  const all = await tx<QueuedAction[]>(OUTBOX, 'readonly', (s) => s.getAll() as IDBRequest<QueuedAction[]>);
  return all.sort((a, b) => a.at.localeCompare(b.at));
}
async function drop(clientId: string) { await tx(OUTBOX, 'readwrite', (s) => s.delete(clientId) as IDBRequest<any>); }
async function countQueue() {
  const all = await queued().catch(() => [] as QueuedAction[]);
  till.queued = all.length;
  till.refused = all.filter((a) => a.tries >= 3 && a.last_error).length;
}

/** The local copy of a sale the server has not seen yet, so a cashier can still reprint what they handed over. */
export async function localSale(clientId: string): Promise<any | null> {
  const all = await queued();
  return all.find((a) => a.client_id === clientId)?.local ?? null;
}

/**
 * Hands the queue over, oldest first, in batches. An action the server refuses is kept with its reason so
 * somebody can look at it, rather than disappearing — and an action it has already seen is simply dropped,
 * because "already done" is the answer we wanted.
 */
export async function sync(registerId: string): Promise<{ applied: number; refused: number; left: number }> {
  if (till.syncing) return { applied: 0, refused: 0, left: till.queued };
  const all = (await queued()).filter((a) => a.tries < 6);
  if (!all.length) { await countQueue(); return { applied: 0, refused: 0, left: till.queued }; }
  till.syncing = true; till.lastError = '';
  let applied = 0; let refused = 0;
  try {
    for (let i = 0; i < all.length; i += 20) {
      const batch = all.slice(i, i + 20);
      const r = await api.post('/api/v1/pos/sync', {
        register_id: registerId,
        actions: batch.map((a) => ({ client_id: a.client_id, kind: a.kind, at: a.at, data: a.data })),
      });
      for (const res of r.results || []) {
        const mine = batch.find((a) => a.client_id === res.client_id);
        if (!mine) continue;
        if (res.status === 'applied' || res.status === 'duplicate') { await drop(res.client_id); applied++; continue; }
        refused++;
        mine.tries += 1; mine.last_error = res.error || 'اترفضت';
        await tx(OUTBOX, 'readwrite', (s) => s.put(mine) as IDBRequest<any>);
      }
    }
    till.reachable = true;
    till.lastSync = new Date().toISOString();
  } catch (e: any) {
    till.reachable = false;
    till.lastError = e?.messageAr || e?.message || 'الاتصال مقطوع';
    for (const a of all) { a.tries += 1; await tx(OUTBOX, 'readwrite', (s) => s.put(a) as IDBRequest<any>); }
  } finally {
    till.syncing = false;
    await countQueue();
  }
  return { applied, refused, left: till.queued };
}

/** Throws away one refused action — the shop has dealt with it by hand and does not want to be asked again. */
export async function forget(clientId: string): Promise<void> { await drop(clientId); await countQueue(); }

/* ------------------------------------------------------------------ is anybody there? */

let timer: any = null;

/** One cheap call that proves the round trip. `/health` needs no session, so it answers even when one expired. */
export async function probe(): Promise<boolean> {
  try {
    const r = await fetch('/health', { method: 'GET', cache: 'no-store' });
    till.reachable = r.ok;
  } catch { till.reachable = false; }
  return till.reachable;
}

/**
 * One watch for the whole app (the till and the app's shell both ask for it): it probes the server and sends the sales kept on the
 * PC as soon as it answers. The shell starts it on the Windows program, so a sale kept before a power cut goes in a few seconds
 * after the PC is back, whatever screen is open, not only once someone opens the till. The till's own register wins when open.
 */
let watchers = 0;
const registers: (() => string)[] = [];
const currentRegister = () => { for (let i = registers.length - 1; i >= 0; i--) { const r = registers[i](); if (r) return r; } return ''; };
const onUp = () => { probe().then((ok) => { till.online = ok; if (ok && till.queued && currentRegister()) sync(currentRegister()); }); };
// the PC lost its network — but only a server that stops answering takes the till offline (the Windows program's server is right here)
const onDown = () => { probe().then((ok) => { till.online = ok; }); };
export function watchConnection(registerId: () => string): () => void {
  registers.push(registerId);
  if (++watchers === 1) {
    window.addEventListener('online', onUp);
    window.addEventListener('offline', onDown);
    // every 20 seconds while all is well; every 5 while the system does not answer or sales wait on the PC, so they are sent within
    // seconds of it coming back
    let tick = 0;
    timer = setInterval(async () => {
      tick++;
      if (!(offline.value || till.queued) && tick % 4) return;
      const ok = await probe();
      till.online = ok;
      const reg = currentRegister();
      if (ok && till.queued && !till.syncing && reg) await sync(reg);
    }, 5000);
  }
  let done = false;
  return () => {
    if (done) return; done = true;
    const i = registers.indexOf(registerId); if (i >= 0) registers.splice(i, 1);
    if (--watchers === 0) { window.removeEventListener('online', onUp); window.removeEventListener('offline', onDown); clearInterval(timer); timer = null; }
  };
}
/** The Windows program's shell: the queue counted and the watch on, for the register this PC sells on (remembered by the till). */
export async function watchKeptSales(): Promise<() => void> {
  await countQueue().catch(() => undefined);
  return watchConnection(() => { try { return localStorage.getItem('ros.pos.register') || ''; } catch { return ''; } });
}
