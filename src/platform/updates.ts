import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { config, VERSION } from '../config';
import { pone, pq } from './db';
import { ApiError } from './errors';
import { platformAudit } from './audit';
import { installId, licenseState } from './license';
import { cmpVersion, EXT, UpdateError, verifyFile, VERSION_RE } from '../updater/format';
import { UPDATE_KEYS } from '../updater/keys';
import type { Result } from '../updater/apply';

/**
 * Updates for the Windows program, from its own side.
 *
 * Once a day it asks UPLINKO Control whether a newer version is meant for this PC (Ibrahim decides that from Control: one pilot
 * shop first, then everyone). When one is, it comes down in the background, is checked against the keys this program carries, and
 * waits on disk. It is installed by the updater (src/updater/apply.ts, a SYSTEM scheduled task) at one of three moments:
 *   · the owner presses «حدّث دلوقتي»,
 *   · the PC starts (the task runs at every start, so a shop that switches off at night wakes up on the new version),
 *   · the middle of the night (02:00–05:00) when the PC was left on and nobody has sold anything for 45 minutes.
 * A shop with no line gets the same file on a flash drive or over WhatsApp and opens it from the same screen.
 *
 * A version that failed to install here is never installed again by itself; the owner can still try it by hand.
 * Only identifiers and versions go to Control — never anything from the shop's books.
 */

export type Offer = { version: string; notes: string[]; size: number; sha256: string; url: string; published_at: string | null; min_from: string | null };
export type Staged = { version: string; file: string; sha256: string; size: number; notes: string[]; source: 'online' | 'file'; at: string };
type State = {
  auto: boolean;
  last_check: { at: string; ok: boolean; error?: string } | null;
  next_check_at: string | null;
  every_hours: number;
  offer: Offer | null;
  staged: Staged | null;
  installing: { version: string; at: string; trigger: string; by: string | null } | null;
  last_result: Result | null;
  /** The id of the last result UPLINKO Control has been told about. */
  reported: string | null;
  /** Versions that failed to install on this PC: never installed again without the owner asking. */
  failed: string[];
};
const DEFAULT: State = { auto: true, last_check: null, next_check_at: null, every_hours: 24, offer: null, staged: null, installing: null, last_result: null, reported: null, failed: [] };
const MAX_SIZE = 600 * 1024 * 1024;
/** The keys a file must be signed with: the ones the program carries. Tests sign with a throwaway key of their own instead. */
let trusted: Readonly<Record<string, string>> = UPDATE_KEYS;
export function trustKeysForTests(k: Readonly<Record<string, string>>) { trusted = k; }
const TASK = '\\UPLINKO\\RetailOS Update';

export function updatePaths() {
  const upd = config.updatesDir || path.join(path.dirname(config.backupDir), 'updates');
  return {
    upd, staged: path.join(upd, 'staged'), downloading: path.join(upd, 'downloading'), incoming: path.join(upd, 'incoming'),
    pending: path.join(upd, 'pending.json'), journal: path.join(upd, 'journal.json'), result: path.join(upd, 'result.json'), history: path.join(upd, 'history.jsonl'),
  };
}

const ar = (status: number, code: string, en: string, arMsg: string) => new ApiError(status, code, en, arMsg);
const majorOf = (v: string) => String(v).split('.')[0];

/* ------------------------------------------------------------------ state, one writer at a time */

async function load(): Promise<State> {
  const r = await pone<any>(`SELECT value FROM platform_settings WHERE key='updates'`);
  return { ...DEFAULT, ...(r?.value || {}) };
}
let chain: Promise<unknown> = Promise.resolve();
function mutate<T>(fn: (s: State) => T | Promise<T>): Promise<T> {
  const run = chain.then(async () => {
    const s = await load();
    const out = await fn(s);
    await pq(`INSERT INTO platform_settings(key, value) VALUES ('updates', $1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()`, [JSON.stringify(s)]);
    return out;
  });
  chain = run.catch(() => undefined);
  return run;
}

/* ------------------------------------------------------------------ how an install is started */

type Runner = () => Promise<void>;
const windowsRunner: Runner = () => new Promise((resolve, reject) => {
  execFile('schtasks.exe', ['/Run', '/TN', TASK], { windowsHide: true, timeout: 30000 }, (e, out, err) =>
    (e ? reject(new Error(String(err || out || e.message).trim().slice(0, 300))) : resolve()));
});
let runner: Runner | null = process.platform === 'win32' && config.edition === 'desktop' ? windowsRunner : null;
/** Tests (and a Linux trial of the program) put their own here; on Windows it is the scheduled task. */
export function setInstallRunner(r: Runner | null) { runner = r; }

/* ------------------------------------------------------------------ activity: the night install waits for a quiet shop */

let lastActivity = Date.now();
const bootAt = Date.now();
export function noteActivity() { lastActivity = Date.now(); }
export function quietNight(now = new Date()): boolean {
  const h = now.getHours();
  return h >= 2 && h < 5 && now.getTime() - lastActivity > 45 * 60000;
}

/* ------------------------------------------------------------------ the pending order the updater reads */

function writePending(st: Staged, reason: string, by: string | null) {
  const P = updatePaths();
  fs.mkdirSync(P.upd, { recursive: true });
  const body = JSON.stringify({ version: st.version, file: st.file, sha256: st.sha256, reason, requested_at: new Date().toISOString(), by });
  fs.writeFileSync(`${P.pending}.tmp`, body);
  fs.renameSync(`${P.pending}.tmp`, P.pending);
}
function dropPending(version?: string) {
  const P = updatePaths();
  try {
    if (version) { const p = JSON.parse(fs.readFileSync(P.pending, 'utf8')); if (p?.version !== version) return; }
    fs.rmSync(P.pending, { force: true });
  } catch { /* nothing there */ }
}

/* ------------------------------------------------------------------ a file, checked and set aside */

/**
 * Check an update file (downloaded, or opened by the owner) and keep it as the one waiting. Refused when it is not UPLINKO's, is
 * damaged, is not newer than this program, or needs a newer base than this one. Only one file waits at a time.
 */
export async function stageFile(src: string, source: 'online' | 'file'): Promise<Staged> {
  let v;
  try { v = await verifyFile(src, trusted); } catch (e: any) {
    if (e instanceof UpdateError) throw ar(400, e.code, e.message, e.messageAr);
    throw e;
  }
  const m = v.manifest;
  if (cmpVersion(m.version, VERSION) <= 0) throw ar(400, 'not_newer', `${m.version} is not newer than ${VERSION}`, `الملف ده نسخة ${m.version}، واللي عندك ${VERSION}. مفيش حاجة تتحدّث.`);
  if (cmpVersion(VERSION, m.min_from) < 0) throw ar(400, 'needs_installer', `needs ${m.min_from} or newer`, 'النسخة اللي عندك قديمة على الملف ده. محتاج ملف التسطيب الكامل.');
  if (majorOf(m.node) !== majorOf(process.versions.node)) throw ar(400, 'needs_installer', `built for node ${m.node}`, 'التحديث ده محتاج ملف التسطيب الكامل.');
  const P = updatePaths();
  fs.mkdirSync(P.staged, { recursive: true });
  const name = `UPLINKO-Retail-OS-${m.version}${EXT}`;
  const dest = path.join(P.staged, name);
  if (path.resolve(src) !== path.resolve(dest)) {
    // the file it came in as is not needed afterwards (a download, or what the owner just sent)
    await fsp.rename(src, `${dest}.tmp`).catch(async () => { await fsp.copyFile(src, `${dest}.tmp`); await fsp.rm(src, { force: true }); });
    await fsp.rename(`${dest}.tmp`, dest);
  }
  for (const f of fs.readdirSync(P.staged)) if (f !== name) await fsp.rm(path.join(P.staged, f), { force: true, recursive: true });
  const staged: Staged = { version: m.version, file: name, sha256: v.sha256, size: v.size, notes: m.notes, source, at: new Date().toISOString() };
  const failedBefore = await mutate((s) => { s.staged = staged; return s.failed.includes(m.version); });
  // waiting for the next start of the PC — unless this very version already failed here once
  if (!failedBefore) writePending(staged, 'next_start', null); else dropPending();
  return staged;
}

export async function discardStaged(): Promise<void> {
  const P = updatePaths();
  await mutate((s) => { s.staged = null; });
  dropPending();
  await fsp.rm(P.staged, { recursive: true, force: true });
}

/* ------------------------------------------------------------------ asking UPLINKO Control */

const sameOrigin = (base: string, u: string) => { try { return new URL(u, base).origin === new URL(base).origin; } catch { return false; } };

function readOffer(base: string, u: any): Offer | null {
  if (!u || typeof u !== 'object') return null;
  const ok = typeof u.version === 'string' && VERSION_RE.test(u.version) && cmpVersion(u.version, VERSION) > 0
    && typeof u.sha256 === 'string' && /^[0-9a-f]{64}$/.test(u.sha256)
    && Number.isSafeInteger(u.size) && u.size > 0 && u.size <= MAX_SIZE
    && typeof u.url === 'string' && u.url.length < 600 && sameOrigin(base, u.url);
  if (!ok) return null;
  return {
    version: u.version, sha256: u.sha256, size: u.size, url: new URL(u.url, base).toString(),
    notes: Array.isArray(u.notes) ? u.notes.filter((n: unknown) => typeof n === 'string').map((n: string) => n.slice(0, 400)).slice(0, 40) : [],
    published_at: typeof u.published_at === 'string' ? u.published_at.slice(0, 40) : null,
    min_from: typeof u.min_from === 'string' && VERSION_RE.test(u.min_from) ? u.min_from : null,
  };
}

async function checkBody(s: State) {
  const lic = await licenseState(null).catch(() => null);
  const row = await pone<any>(`SELECT format, token FROM licenses WHERE tenant_id IS NULL`).catch(() => null);
  const store = await pone<any>(`SELECT name FROM tenants WHERE status <> 'deleted' ORDER BY created_at LIMIT 1`).catch(() => null);
  const r = s.last_result;
  return {
    product: 'retail-os', edition: config.edition, version: VERSION, install_id: await installId(),
    store: store?.name ? String(store.name).slice(0, 120) : null,
    license: lic ? { id: lic.license_id ?? null, customer: lic.customer ?? null, status: lic.status, format: lic.format ?? null, expires_at: lic.expires_at ?? null } : null,
    // an offline grant is signed by Control itself, so it lets Control tell which licence is asking
    grant: row?.format === 'uca1' ? String(row.token) : null,
    os: `${os.type()} ${os.release()}`.slice(0, 60),
    staged: s.staged?.version ?? null,
    result: r && r.id !== s.reported ? { id: r.id, from: r.from, to: r.to, ok: r.ok, rolled_back: r.rolled_back, db_restored: r.db_restored, stage: r.stage, reason: r.reason ?? null, at: r.finished_at } : null,
  };
}

/** Ask once. What comes back decides what is offered; it never decides what gets installed (the file's signature does). */
export async function checkNow(): Promise<void> {
  const base = config.updateUrl;
  if (!base) throw ar(409, 'no_update_url', 'This copy does not ask for updates', 'النسخة دي مش متظبطة تدوّر على تحديثات.');
  const s0 = await load();
  const body = await checkBody(s0);
  let answer: any;
  try {
    const r = await fetch(`${base}/api/v1/updates/check`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': `UPLINKO-RetailOS/${VERSION}` },
      body: JSON.stringify(body), signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) throw new Error(`UPLINKO Control answered ${r.status}`);
    answer = await r.json();
  } catch (e: any) {
    const msg = String(e?.message || e).slice(0, 200);
    await mutate((s) => { s.last_check = { at: new Date().toISOString(), ok: false, error: msg }; s.next_check_at = new Date(Date.now() + 2 * 3600000).toISOString(); });
    throw ar(502, 'update_check_failed', msg, 'مقدرناش نكلّم UPLINKO دلوقتي. هنحاول تاني لوحدنا.');
  }
  const offer = readOffer(base, answer?.update);
  const withdrawn: string[] = Array.isArray(answer?.withdrawn) ? answer.withdrawn.filter((v: unknown) => typeof v === 'string' && VERSION_RE.test(v)) : [];
  const every = Math.min(Math.max(Number(answer?.check_hours) || 24, 1), 72);
  const drop = await mutate((s) => {
    s.last_check = { at: new Date().toISOString(), ok: true };
    s.every_hours = every;
    s.next_check_at = new Date(Date.now() + every * 3600000).toISOString();
    s.offer = offer;
    if (body.result) s.reported = body.result.id;
    // a version UPLINKO took back is not installed, even if it already came down
    const pulled = !!s.staged && withdrawn.includes(s.staged.version);
    if (pulled) s.staged = null;
    return pulled;
  });
  if (drop) { dropPending(); await fsp.rm(updatePaths().staged, { recursive: true, force: true }); }
}

/* ------------------------------------------------------------------ downloading, in the background, resuming after a cut */

type Download = { version: string; got: number; size: number; started_at: string; error?: string; error_ar?: string };
let dl: Download | null = null;
let dlRun: Promise<void> | null = null;

export function startDownload(): boolean {
  if (dlRun) return false;
  // a new try starts clean: yesterday's «التحميل وقف» is not today's
  dl = null;
  dlRun = (async () => {
    const s = await load();
    const o = s.offer;
    if (!o || (s.staged && cmpVersion(o.version, s.staged.version) <= 0)) return;
    const P = updatePaths();
    fs.mkdirSync(P.downloading, { recursive: true });
    const part = path.join(P.downloading, `${o.version}.part`);
    for (const f of fs.readdirSync(P.downloading)) if (f !== `${o.version}.part`) fs.rmSync(path.join(P.downloading, f), { force: true });
    let have = fs.existsSync(part) ? fs.statSync(part).size : 0;
    if (have > o.size) { fs.rmSync(part, { force: true }); have = 0; }
    dl = { version: o.version, got: have, size: o.size, started_at: new Date().toISOString() };
    try {
      if (have < o.size) {
        const r = await fetch(o.url, { headers: { ...(have ? { range: `bytes=${have}-` } : {}), 'user-agent': `UPLINKO-RetailOS/${VERSION}` }, signal: AbortSignal.timeout(2 * 3600000) });
        if (r.status === 200 && have) { have = 0; dl.got = 0; }
        else if (r.status !== 200 && r.status !== 206) throw new Error(`download answered ${r.status}`);
        if (!r.body) throw new Error('empty answer');
        const counter = new Transform({ transform(chunk: Buffer, _e, cb) {
          dl!.got += chunk.length;
          if (dl!.got > o.size) { (this as any).destroy(new Error('bigger than announced')); return; }
          cb(null, chunk);
        } });
        await pipeline(Readable.fromWeb(r.body as any), counter, fs.createWriteStream(part, { flags: have ? 'a' : 'w' }));
      }
      if (fs.statSync(part).size !== o.size) throw new Error('the download stopped before the end');
      const sha = createHash('sha256');
      for await (const chunk of fs.createReadStream(part)) sha.update(chunk as Buffer);
      if (sha.digest('hex') !== o.sha256) { fs.rmSync(part, { force: true }); throw new Error('the file does not match what UPLINKO announced'); }
      await stageFile(part, 'online');
      dl = null;
    } catch (e: any) {
      if (dl) { dl.error = String(e?.message || e).slice(0, 200); dl.error_ar = e?.messageAr || 'التحميل وقف. هنكمّل من مكانه لوحدنا.'; }
    }
  })().finally(() => { dlRun = null; });
  return true;
}
/** Resolves when the download running now (if any) has finished, either way. */
export const downloadSettled = (): Promise<void> => dlRun ?? Promise.resolve();

/* ------------------------------------------------------------------ installing */

export async function installNow(trigger: 'now' | 'night', by: string | null): Promise<{ version: string }> {
  const s = await load();
  if (!s.staged) throw ar(409, 'nothing_staged', 'No update is waiting', 'مفيش تحديث جاهز يتركّب.');
  if (!runner) throw ar(409, 'not_here', 'Updates install on Windows only', 'التحديث بيتركّب على ويندوز بس.');
  const P = updatePaths();
  const file = path.join(P.staged, s.staged.file);
  try {
    const v = await verifyFile(file, trusted);
    if (v.sha256 !== s.staged.sha256) throw new Error('changed');
  } catch {
    await discardStaged();
    throw ar(409, 'staged_broken', 'The waiting file is damaged', 'ملف التحديث اللي مستني باظ. هننزّله تاني.');
  }
  writePending(s.staged, trigger, by);
  try { await runner(); } catch (e: any) {
    throw ar(500, 'install_not_started', String(e?.message || e), 'التحديث ماابتداش. اعمل ريستارت للجهاز وهيتركّب وهو بيفتح.');
  }
  const version = s.staged.version;
  await mutate((st) => { st.installing = { version, at: new Date().toISOString(), trigger, by }; });
  await platformAudit({ actor: by ? { type: 'user', id: null, label: by } : { type: 'system', id: null, label: 'night' }, action: 'update.install_started', after: { from: VERSION, to: version, trigger } }).catch(() => undefined);
  return { version };
}

/* ------------------------------------------------------------------ what the updater left behind */

let resultSeen = 0;
export async function ingestResult(): Promise<void> {
  const P = updatePaths();
  let st: fs.Stats;
  try { st = fs.statSync(P.result); } catch { return; }
  if (st.mtimeMs === resultSeen) return;
  resultSeen = st.mtimeMs;
  let r: Result;
  try { r = JSON.parse(fs.readFileSync(P.result, 'utf8')); } catch { return; }
  if (!r?.id) return;
  const fresh = await mutate((s) => {
    if (s.last_result?.id === r.id) return false;
    s.last_result = r;
    s.installing = null;
    if (!r.ok && !s.failed.includes(r.to)) s.failed = [...s.failed, r.to].slice(-10);
    if (s.staged && cmpVersion(s.staged.version, VERSION) <= 0) s.staged = null;
    return true;
  });
  if (fresh) {
    await platformAudit({ actor: { type: 'system', id: null, label: 'updater' }, action: r.ok ? 'update.installed' : 'update.failed', result: r.ok ? 'ok' : 'failed',
      after: { from: r.from, to: r.to, stage: r.stage, rolled_back: r.rolled_back, db_restored: r.db_restored, reason: r.reason ?? null, took_s: r.took_s } }).catch(() => undefined);
  }
}

/** After a start: forget what this version already is, and an install that never reported back. */
async function tidy(): Promise<void> {
  const P = updatePaths();
  const stale = await mutate((s) => {
    let drop = false;
    if (s.staged && cmpVersion(s.staged.version, VERSION) <= 0) { s.staged = null; drop = true; }
    if (s.offer && cmpVersion(s.offer.version, VERSION) <= 0) s.offer = null;
    if (s.installing && Date.now() - Date.parse(s.installing.at) > 40 * 60000) s.installing = null;
    return drop;
  });
  if (stale) await fsp.rm(P.staged, { recursive: true, force: true }).catch(() => undefined);
  try { const p = JSON.parse(fs.readFileSync(P.pending, 'utf8')); if (cmpVersion(p.version, VERSION) <= 0) dropPending(); } catch { /* none */ }
}

/* ------------------------------------------------------------------ the clock */

let nextTick = 0, tidied = false, nightTried = 0;
export async function updateTick(): Promise<void> {
  if (config.edition !== 'desktop') return;
  if (Date.now() < nextTick) return;
  nextTick = Date.now() + 60000;
  await ingestResult();
  if (!tidied) { tidied = true; await tidy(); }
  let s = await load();
  // an install that never reported back (the task did not run, the PC was switched off mid-way and the updater put things back)
  if (s.installing && Date.now() - Date.parse(s.installing.at) > 40 * 60000) {
    await mutate((st) => { st.installing = null; });
    s = await load();
  }
  // a few minutes after the PC starts, then every day (or whatever Control asks for)
  const due = s.next_check_at ? Date.parse(s.next_check_at) : bootAt + 3 * 60000;
  if (config.updateUrl && Date.now() >= due) { await checkNow().catch(() => undefined); s = await load(); }
  if (s.auto && s.offer && (!s.staged || cmpVersion(s.offer.version, s.staged.version) > 0)) startDownload();
  // once a night at most: a task that will not start is not asked again every minute until morning
  if (s.staged && runner && !s.installing && !s.failed.includes(s.staged.version) && quietNight() && Date.now() - nightTried > 6 * 3600000) {
    nightTried = Date.now();
    await installNow('night', null).catch(() => undefined);
  }
}

/* ------------------------------------------------------------------ what the owner's screen sees */

export async function updatesView() {
  // the updater's result file is read here too (not only by the minute's tick): the owner who just updated sees «اتحدّث» at once,
  // not «التحديث شغال» for up to a minute after the program came back
  await ingestResult().catch(() => undefined);
  const s = await load();
  const P = updatePaths();
  let history: any[] = [];
  try {
    history = fs.readFileSync(P.history, 'utf8').trim().split('\n').slice(-5).reverse().map((l) => { try { return JSON.parse(l); } catch { return null; } })
      .filter(Boolean).map((r: Result) => ({ from: r.from, to: r.to, ok: r.ok, rolled_back: r.rolled_back, reason_ar: r.reason_ar ?? null, at: r.finished_at }));
  } catch { /* none yet */ }
  const r = s.last_result;
  return {
    supported: config.edition === 'desktop',
    can_install: !!runner,
    version: VERSION,
    auto: s.auto,
    asks: !!config.updateUrl,
    last_check: s.last_check,
    next_check_at: s.next_check_at,
    offer: s.offer && cmpVersion(s.offer.version, VERSION) > 0 ? { version: s.offer.version, notes: s.offer.notes, size: s.offer.size, published_at: s.offer.published_at } : null,
    download: dl || dlRun ? { ...(dl ?? { version: s.offer?.version ?? '', got: 0, size: s.offer?.size ?? 0, started_at: new Date().toISOString() }), running: !!dlRun } : null,
    staged: s.staged ? { version: s.staged.version, notes: s.staged.notes, size: s.staged.size, source: s.staged.source, at: s.staged.at, failed_before: s.failed.includes(s.staged.version) } : null,
    installing: s.installing,
    last_result: r ? { from: r.from, to: r.to, ok: r.ok, rolled_back: r.rolled_back, db_restored: r.db_restored, reason_ar: r.reason_ar ?? null, at: r.finished_at } : null,
    history,
  };
}

/** What /me carries for the owner: just enough for a chip at the top. */
export async function updateBadge(): Promise<{ ready: string | null; installing: string | null }> {
  await ingestResult().catch(() => undefined);
  const s = await load();
  return { ready: s.staged && cmpVersion(s.staged.version, VERSION) > 0 ? s.staged.version : null, installing: s.installing?.version ?? null };
}

export async function setAuto(auto: boolean): Promise<void> { await mutate((s) => { s.auto = auto; }); }

/** The owner opened a file: it is written to disk as it arrives (never held in memory whole), then checked like a download. */
export async function receiveFile(body: NodeJS.ReadableStream): Promise<Staged> {
  const P = updatePaths();
  fs.mkdirSync(P.incoming, { recursive: true });
  const tmp = path.join(P.incoming, `${Date.now()}-${process.pid}.part`);
  let got = 0;
  const limit = new Transform({ transform(chunk: Buffer, _e, cb) {
    got += chunk.length;
    if (got > MAX_SIZE) { cb(ar(413, 'too_large', 'The file is too large', 'الملف أكبر من إن يكون تحديث.')); return; }
    cb(null, chunk);
  } });
  try {
    await pipeline(body as any, limit, fs.createWriteStream(tmp));
    return await stageFile(tmp, 'file');
  } finally { await fsp.rm(tmp, { force: true }).catch(() => undefined); }
}
