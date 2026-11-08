import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { cmpVersion, extract, Manifest, UpdateError, Verified, verifyFile } from './format';
import { UPDATE_KEYS } from './keys';

/**
 * The updater: moves this PC's copy of the program to the version waiting in updates\pending.json, or leaves it exactly as it was.
 *
 * Windows runs it as SYSTEM from a scheduled task ("\UPLINKO\RetailOS Update"): when the PC starts, and whenever the program asks
 * (the owner pressed «حدّث دلوقتي», or it is the middle of the night and nobody is selling). It runs from its own folder
 * (<install>\updater), never from inside the app folder it replaces, with the program's own node.exe and only node's own modules.
 *
 *   verify   the file is whole and signed by UPLINKO, newer than what is here, meant for this copy
 *   prepare  the new app folder is unpacked beside the old one (app.new); nothing running is touched yet
 *   backup   a full copy of the database (pg_dump) — no backup, no update
 *   stop     the program's service is stopped
 *   swap     app → app.prev, app.new → app
 *   start    the service starts, and must answer /health as the NEW version within a few minutes
 *
 * If the new version does not come up, the old folder goes back, the database goes back to the copy taken a minute earlier when
 * the new version had already changed it, and the old version is started again. A journal on disk records each step, so a power
 * cut in the middle is finished off — rolled back — the next time the PC starts, before anybody sells on a half-updated program.
 */

export type RunResult = { code: number; out: string; err: string };
export type Host = {
  /** Stop the program's service and return once it has stopped, or throw. */
  stopApp(): Promise<void>;
  /** Ask the service to start; /health says whether it did. */
  startApp(): Promise<void>;
  run(exe: string, args: string[], env?: Record<string, string>, timeoutMs?: number): Promise<RunResult>;
  /** What Windows' «Apps» list shows. */
  setInstalledVersion(v: string): Promise<void>;
};
export type Db = { host: string; port: string; user: string; password: string; database: string; owner: string };
export type Stage = 'verify' | 'prepare' | 'backup' | 'stop' | 'swap' | 'start' | 'rollback' | 'done';
export type Progress = { stage: Stage; from: string; to: string; at: string; message_ar: string; done?: boolean; ok?: boolean };
export type Pending = { version: string; file: string; sha256?: string; reason?: string; requested_at?: string; by?: string | null };
export type Result = {
  id: string; from: string; to: string; ok: boolean; rolled_back: boolean; db_restored: boolean; stage: Stage;
  reason?: string; reason_ar?: string; trigger?: string | null; started_at: string; finished_at: string; took_s: number;
};
export type ApplyOptions = {
  installDir: string;
  dataDir: string;
  host: Host;
  db: Db;
  /** Where pg_dump, pg_restore, psql and pg_isready are, and what their names end in (.exe on Windows). */
  pgBin: string;
  exeSuffix: string;
  healthUrl: string;
  keys?: Readonly<Record<string, string>>;
  startTimeoutMs?: number;
  pollMs?: number;
  dbWaitMs?: number;
  log?: (line: string) => void;
  progress?: (p: Progress) => void;
};

const STAGE_AR: Record<Stage, string> = {
  verify: 'بنتأكد من ملف التحديث',
  prepare: 'بنجهّز النسخة الجديدة',
  backup: 'بناخد نسخة احتياطية من البيانات',
  stop: 'بنقفل النسخة القديمة',
  swap: 'بنركّب النسخة الجديدة',
  start: 'بنشغّل النسخة الجديدة',
  rollback: 'حصلت مشكلة، بنرجّع النسخة اللي كانت شغالة',
  done: 'التحديث خلص',
};
const WHY_AR = {
  same: 'النسخة دي متركّبة خلاص.',
  older: 'الملف ده نسخة أقدم من اللي عندك.',
  tooOld: 'النسخة اللي عندك أقدم من إن الملف ده يحدّثها. محتاج ملف التسطيب الكامل.',
  full: 'التحديث ده محتاج ملف التسطيب الكامل.',
  missing: 'ملف التحديث مش موجود على الجهاز. نزّله تاني.',
  backup: 'مقدرناش ناخد نسخة احتياطية قبل التحديث، فماغيّرناش حاجة.',
  stop: 'النسخة القديمة ماقفلتش، فماغيّرناش حاجة.',
  swap: 'ويندوز ماسك ملفات البرنامج، فماغيّرناش حاجة. جرّب تاني بعد ما تعيد تشغيل الجهاز.',
  prepare: 'مقدرناش نفك ملف التحديث على الجهاز، فماغيّرناش حاجة.',
  rolledBack: 'النسخة الجديدة ماشتغلتش، فرجّعنا النسخة اللي كانت شغالة. بياناتك زي ما هي.',
  stuck: 'النسخة الجديدة ماشتغلتش، والرجوع للنسخة القديمة ماكملش. كلّم UPLINKO فورًا.',
  interrupted: 'التحديث اتقطع في النص، غالبًا من الكهربا. رجّعنا النسخة اللي كانت شغالة.',
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** A time in names the owner sees in the backups folder: on the shop's clock (Egypt), not UTC. */
const stampOf = (d: Date) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: process.env.BACKUP_TIMEZONE || 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}${p.month}${p.day}-${p.hour}${p.minute}${p.second}`;
};

export function paths(o: { installDir: string; dataDir: string }) {
  const upd = path.join(o.dataDir, 'updates');
  return {
    upd,
    pending: path.join(upd, 'pending.json'),
    journal: path.join(upd, 'journal.json'),
    staged: path.join(upd, 'staged'),
    installed: path.join(upd, 'installed'),
    result: path.join(upd, 'result.json'),
    history: path.join(upd, 'history.jsonl'),
    lock: path.join(upd, 'apply.lock'),
    backups: path.join(o.dataDir, 'backups'),
    app: path.join(o.installDir, 'app'),
    appNew: path.join(o.installDir, 'app.new'),
    appPrev: path.join(o.installDir, 'app.prev'),
    appFailed: path.join(o.installDir, 'app.failed'),
    launcher: path.join(o.installDir, 'launcher', 'UPLINKO.exe'),
    updater: path.join(o.installDir, 'updater'),
  };
}
type Paths = ReturnType<typeof paths>;

/** The version an app folder says it is, or '0.0.0' when it cannot say. */
export function installedVersion(appDir: string): string {
  try { return String(JSON.parse(fs.readFileSync(path.join(appDir, 'package.json'), 'utf8')).version || '0.0.0'); } catch { return '0.0.0'; }
}

/** Windows lets an antivirus hold a file for a moment; a rename or a delete is tried again before it counts as failed. */
async function retry<T>(fn: () => T, tries = 12, waitMs = 1500): Promise<T> {
  for (let i = 1; ; i++) {
    try { return fn(); } catch (e: any) {
      if (i >= tries || !['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY', 'EEXIST'].includes(e?.code)) throw e;
      await sleep(waitMs);
    }
  }
}
const rmrf = (p: string) => retry(() => fs.rmSync(p, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 }));
const move = (from: string, to: string) => retry(() => fs.renameSync(from, to));
const writeJson = (file: string, v: unknown) => { fs.writeFileSync(`${file}.tmp`, JSON.stringify(v, null, 1)); fs.renameSync(`${file}.tmp`, file); };
const readJson = (file: string): any => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

function takeLock(file: string): (() => void) | null {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(file, 'wx');
      fs.writeSync(fd, `${process.pid} ${new Date().toISOString()}`);
      fs.closeSync(fd);
      return () => { try { fs.unlinkSync(file); } catch { /* gone already */ } };
    } catch (e: any) {
      if (e?.code !== 'EEXIST') throw e;
      // a lock older than 45 minutes belongs to a run that died with the power: no update takes that long
      try { if (Date.now() - fs.statSync(file).mtimeMs < 45 * 60000) return null; fs.unlinkSync(file); } catch { return null; }
    }
  }
  return null;
}

/* ------------------------------------------------------------------ the database, through the program's own PostgreSQL tools */

const IDENT = /^[A-Za-z0-9_]{1,60}$/;
function pg(o: ApplyOptions) {
  const exe = (n: string) => path.join(o.pgBin, n + o.exeSuffix);
  const env = { PGPASSWORD: o.db.password, PGCONNECT_TIMEOUT: '10' };
  const at = (db: string) => ['-h', o.db.host, '-p', String(o.db.port), '-U', o.db.user, '-d', db];
  if (!IDENT.test(o.db.database) || !IDENT.test(o.db.owner)) throw new Error('unexpected database or owner name');
  const psql = (db: string, ...sql: string[]) => o.host.run(exe('psql'), [...at(db), '-X', '-v', 'ON_ERROR_STOP=1', '-At', ...sql.flatMap((s) => ['-c', s])], env, 120000);
  return {
    async waitReady(ms: number): Promise<boolean> {
      const until = Date.now() + ms;
      for (;;) {
        const r = await o.host.run(exe('pg_isready'), ['-h', o.db.host, '-p', String(o.db.port), '-t', '5'], env, 15000);
        if (r.code === 0) return true;
        if (Date.now() > until) return false;
        await sleep(Math.min(3000, o.pollMs ?? 3000));
      }
    },
    async dump(file: string): Promise<void> {
      const r = await o.host.run(exe('pg_dump'), [...at(o.db.database), '-Fc', '-f', file], env, 30 * 60000);
      if (r.code !== 0 || !fs.existsSync(file) || fs.statSync(file).size === 0) throw new Error(`pg_dump failed (${r.code}): ${(r.err || r.out).trim().slice(0, 300)}`);
    },
    /** How far the database has been migrated: a different answer after a failed start means the new version changed it. */
    async migrations(): Promise<string> {
      const r = await psql(o.db.database, `SELECT count(*)::text || ':' || coalesce(max(name), '') FROM schema_migrations`);
      if (r.code !== 0) throw new Error(`reading schema_migrations failed: ${(r.err || r.out).trim().slice(0, 200)}`);
      return r.out.trim();
    },
    /**
     * Put the database back to `file`: restored into a database of its own first, and only swapped in by name once the restore
     * finished. The one it replaces is kept (renamed …_failed_<time>) until the next failure, never dropped on the spot.
     */
    async restore(file: string, stamp: string): Promise<void> {
      const db = o.db.database, tmp = `${db}_rollback`, failed = `${db}_failed_${stamp.replace(/\W/g, '')}`;
      let r = await psql('postgres', `DROP DATABASE IF EXISTS "${tmp}"`);
      if (r.code !== 0) throw new Error(`could not clear ${tmp}: ${r.err.trim().slice(0, 200)}`);
      r = await psql('postgres', `CREATE DATABASE "${tmp}" OWNER "${o.db.owner}" ENCODING 'UTF8' TEMPLATE template0`);
      if (r.code !== 0) throw new Error(`could not create ${tmp}: ${r.err.trim().slice(0, 200)}`);
      r = await o.host.run(exe('pg_restore'), [...at(tmp), '--exit-on-error', file], env, 60 * 60000);
      if (r.code !== 0) throw new Error(`pg_restore failed (${r.code}): ${(r.err || r.out).trim().slice(0, 300)}`);
      const old = await psql('postgres', `SELECT datname FROM pg_database WHERE datname LIKE '${db}\\_failed\\_%' ORDER BY datname`);
      r = await psql('postgres',
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${db}' AND pid <> pg_backend_pid()`,
        `ALTER DATABASE "${db}" RENAME TO "${failed}"`,
        `ALTER DATABASE "${tmp}" RENAME TO "${db}"`);
      if (r.code !== 0) throw new Error(`could not swap the restored database in: ${r.err.trim().slice(0, 200)}`);
      // one broken copy is kept to look at; the ones before it are not worth a disk
      for (const name of old.out.split('\n').map((s) => s.trim()).filter((s) => IDENT.test(s))) await psql('postgres', `DROP DATABASE IF EXISTS "${name}"`);
    },
  };
}

/** Does the program answer /health, healthy, as `version`? */
async function waitHealthy(o: ApplyOptions, version: string, ms: number): Promise<{ ok: boolean; last: string }> {
  const until = Date.now() + ms;
  let last = 'no answer';
  for (;;) {
    try {
      const r = await fetch(o.healthUrl, { signal: AbortSignal.timeout(4000) });
      const j: any = await r.json().catch(() => null);
      if (r.status === 200 && j?.ok && j.version === version) return { ok: true, last: 'healthy' };
      last = `answered ${r.status} as ${j?.version ?? '?'}`;
    } catch { last = 'no answer'; }
    if (Date.now() > until) return { ok: false, last };
    await sleep(o.pollMs ?? 2000);
  }
}

type Journal = { id: string; from: string; to: string; stage: Stage; dump: string | null; sig_before: string | null; started_at: string; trigger: string | null; file: string };

/**
 * Run whatever is waiting: first finish off an update a power cut interrupted, then the pending one if there is one.
 * Returns what happened, or null when there was nothing to do (or another run holds the lock).
 */
export async function applyPending(o: ApplyOptions): Promise<Result | null> {
  const p = paths(o);
  fs.mkdirSync(p.upd, { recursive: true });
  const release = takeLock(p.lock);
  if (!release) { o.log?.('another update run holds the lock; leaving it alone'); return null; }
  try {
    const j: Journal | null = readJson(p.journal);
    if (j) return await finish(o, p, await recover(o, p, j));
    // a PC switched off between two renames can be left with no app folder at all: put the old one back before anything else
    if (!fs.existsSync(p.app) && fs.existsSync(p.appPrev)) { o.log?.('app folder missing; restoring app.prev'); await move(p.appPrev, p.app); }
    if (!fs.existsSync(p.pending)) return null;
    return await finish(o, p, await update(o, p));
  } finally { release(); }
}

function finish(o: ApplyOptions, p: Paths, r: Result): Result {
  fs.mkdirSync(p.upd, { recursive: true });
  writeJson(p.result, r);
  try { fs.appendFileSync(p.history, JSON.stringify(r) + '\n'); } catch { /* the result file is what matters */ }
  for (const f of [p.pending, p.journal]) { try { fs.rmSync(f, { force: true }); } catch { /* next run tries again */ } }
  o.log?.(`${r.ok ? 'UPDATED' : 'NOT UPDATED'} ${r.from} -> ${r.to} at ${r.stage}${r.reason ? `: ${r.reason}` : ''}${r.rolled_back ? ' (rolled back)' : ''}`);
  o.progress?.({ stage: r.ok ? 'done' : r.stage, from: r.from, to: r.to, at: r.finished_at, message_ar: r.ok ? STAGE_AR.done : (r.reason_ar || STAGE_AR.rollback), done: true, ok: r.ok });
  return r;
}

async function update(o: ApplyOptions, p: Paths): Promise<Result> {
  const started = new Date();
  const from = installedVersion(p.app);
  const pend: Pending | null = readJson(p.pending);
  const to = String(pend?.version || '?');
  const id = `${stampOf(started)}-${to}`;
  const trigger = pend?.reason ?? null;
  const result = (stage: Stage, ok: boolean, extra: Partial<Result> = {}): Result => ({
    id, from, to, ok, rolled_back: false, db_restored: false, stage, trigger, started_at: started.toISOString(),
    finished_at: new Date().toISOString(), took_s: Math.round((Date.now() - started.getTime()) / 1000), ...extra,
  });
  const step = (stage: Stage) => { o.log?.(`stage ${stage}: ${from} -> ${to}`); o.progress?.({ stage, from, to, at: new Date().toISOString(), message_ar: STAGE_AR[stage] }); };

  /* verify */
  step('verify');
  const file = path.join(p.staged, path.basename(String(pend?.file || '')));
  if (!pend || !pend.file || !fs.existsSync(file)) return result('verify', false, { reason: 'missing', reason_ar: WHY_AR.missing });
  let ver: Verified;
  try {
    ver = await verifyFile(file, o.keys ?? UPDATE_KEYS);
    if (pend.sha256 && ver.sha256 !== pend.sha256) throw new UpdateError('changed', 'the staged file changed after it was checked', 'ملف التحديث اتغيّر بعد ما اتأكدنا منه. نزّله تاني.');
  } catch (e: any) {
    return result('verify', false, { reason: String(e?.code || e?.message || e), reason_ar: e?.messageAr || WHY_AR.missing });
  }
  const m: Manifest = ver.manifest;
  if (m.version !== to) return result('verify', false, { reason: 'version_mismatch', reason_ar: WHY_AR.missing });
  const cmp = cmpVersion(to, from);
  if (cmp === 0) return result('done', true, { reason: 'already', reason_ar: WHY_AR.same });
  if (cmp < 0) return result('verify', false, { reason: 'older', reason_ar: WHY_AR.older });
  if (cmpVersion(from, m.min_from) < 0) return result('verify', false, { reason: `needs ${m.min_from} or newer`, reason_ar: WHY_AR.tooOld });
  if (m.node.split('.')[0] !== process.versions.node.split('.')[0]) return result('verify', false, { reason: `built for node ${m.node}`, reason_ar: WHY_AR.full });

  /* prepare: the new folder beside the old one; nothing running is touched */
  step('prepare');
  const launcherNew = `${p.launcher}.new`;
  try {
    await rmrf(p.appNew);
    fs.rmSync(launcherNew, { force: true });
    await extract(file, ver.payloadOffset, (name) =>
      name === 'launcher/UPLINKO.exe' ? launcherNew : path.join(p.appNew, ...name.slice('app/'.length).split('/')));
    if (!m.has_modules) {
      const mine = fs.existsSync(path.join(p.app, '.modules-sha')) ? fs.readFileSync(path.join(p.app, '.modules-sha'), 'utf8').trim() : '';
      if (!mine || mine !== m.modules_sha) { await rmrf(p.appNew); return result('prepare', false, { reason: 'modules differ', reason_ar: WHY_AR.full }); }
      fs.cpSync(path.join(p.app, 'node_modules'), path.join(p.appNew, 'node_modules'), { recursive: true });
    }
    for (const keep of ['license-keys.pem']) {
      if (fs.existsSync(path.join(p.app, keep)) && !fs.existsSync(path.join(p.appNew, keep))) fs.copyFileSync(path.join(p.app, keep), path.join(p.appNew, keep));
    }
    fs.writeFileSync(path.join(p.appNew, '.modules-sha'), m.modules_sha);
    if (installedVersion(p.appNew) !== to || !fs.existsSync(path.join(p.appNew, 'dist', 'index.js'))) throw new Error('the unpacked folder is not the version it claims');
  } catch (e: any) {
    await rmrf(p.appNew).catch(() => undefined);
    return result('prepare', false, { reason: String(e?.message || e).slice(0, 300), reason_ar: e?.messageAr || WHY_AR.prepare });
  }

  /* backup: no copy of the database, no update */
  step('backup');
  const db = pg(o);
  const dump = path.join(p.backups, `before-update-${to}-${stampOf(started)}.dump`);
  let sigBefore: string;
  try {
    fs.mkdirSync(p.backups, { recursive: true });
    if (!(await db.waitReady(o.dbWaitMs ?? 180000))) throw new Error('the database is not answering');
    await db.dump(dump);
    sigBefore = await db.migrations();
  } catch (e: any) {
    await rmrf(p.appNew).catch(() => undefined);
    return result('backup', false, { reason: String(e?.message || e).slice(0, 300), reason_ar: WHY_AR.backup });
  }
  const journal: Journal = { id, from, to, stage: 'backup', dump, sig_before: sigBefore, started_at: started.toISOString(), trigger, file: path.basename(file) };
  const mark = (stage: Stage) => { journal.stage = stage; writeJson(p.journal, journal); };
  mark('backup');

  /* stop */
  step('stop');
  mark('stop');
  try { await o.host.stopApp(); } catch (e: any) {
    await o.host.startApp().catch(() => undefined);
    await rmrf(p.appNew).catch(() => undefined);
    return result('stop', false, { reason: String(e?.message || e).slice(0, 300), reason_ar: WHY_AR.stop });
  }

  /* swap */
  step('swap');
  try { await rmrf(p.appPrev); } catch (e: any) {
    await o.host.startApp().catch(() => undefined);
    await rmrf(p.appNew).catch(() => undefined);
    return result('swap', false, { reason: `app.prev: ${String(e?.message || e).slice(0, 200)}`, reason_ar: WHY_AR.swap });
  }
  mark('swap');
  try {
    await move(p.app, p.appPrev);
  } catch (e: any) {
    await o.host.startApp().catch(() => undefined);
    await rmrf(p.appNew).catch(() => undefined);
    return result('swap', false, { reason: `app: ${String(e?.message || e).slice(0, 200)}`, reason_ar: WHY_AR.swap });
  }
  try {
    await move(p.appNew, p.app);
  } catch (e: any) {
    await move(p.appPrev, p.app).catch(() => undefined);
    await o.host.startApp().catch(() => undefined);
    await rmrf(p.appNew).catch(() => undefined);
    return result('swap', false, { reason: `app.new: ${String(e?.message || e).slice(0, 200)}`, reason_ar: WHY_AR.swap });
  }
  mark('start');

  /* start: the new version has to say so itself */
  step('start');
  await o.host.startApp().catch((e) => o.log?.(`start asked and failed: ${e?.message || e}`));
  const h = await waitHealthy(o, to, o.startTimeoutMs ?? 240000);
  if (!h.ok) {
    const back = await rollback(o, p, journal);
    return result('start', false, { rolled_back: back.ok, db_restored: back.dbRestored, reason: `new version: ${h.last}; ${back.note}`, reason_ar: back.ok ? WHY_AR.rolledBack : WHY_AR.stuck });
  }
  mark('done');
  await afterSuccess(o, p, to, file, launcherNew);
  return result('done', true);
}

/** The old folder back, the database back if the new version had moved it, the old version started and checked. */
async function rollback(o: ApplyOptions, p: Paths, j: Journal): Promise<{ ok: boolean; dbRestored: boolean; note: string }> {
  o.log?.(`rolling back to ${j.from}`);
  o.progress?.({ stage: 'rollback', from: j.from, to: j.to, at: new Date().toISOString(), message_ar: STAGE_AR.rollback });
  const notes: string[] = [];
  let dbRestored = false;
  await o.host.stopApp().catch((e) => notes.push(`stop: ${e?.message || e}`));
  try {
    if (fs.existsSync(p.appPrev)) {
      if (fs.existsSync(p.app)) { await rmrf(p.appFailed); await move(p.app, p.appFailed); }
      await move(p.appPrev, p.app);
    }
  } catch (e: any) { notes.push(`folders: ${e?.message || e}`); }
  fs.rmSync(`${p.launcher}.new`, { force: true });
  const db = pg(o);
  try {
    if (j.sig_before && j.dump && (await db.waitReady(o.dbWaitMs ?? 180000))) {
      const now = await db.migrations().catch(() => 'unknown');
      if (now !== j.sig_before) { await db.restore(j.dump, stampOf(new Date())); dbRestored = true; notes.push(`database restored (${now} -> ${j.sig_before})`); }
    }
  } catch (e: any) { notes.push(`database: ${String(e?.message || e).slice(0, 200)}`); }
  await o.host.startApp().catch((e) => notes.push(`start: ${e?.message || e}`));
  const h = await waitHealthy(o, j.from, o.startTimeoutMs ?? 240000);
  notes.push(h.ok ? `old version ${j.from} is back` : `old version did not come back: ${h.last}`);
  return { ok: h.ok, dbRestored, note: notes.join('; ') };
}

/** A run that a power cut stopped: before the swap nothing changed; after it, the new version never proved itself — undo it. */
async function recover(o: ApplyOptions, p: Paths, j: Journal): Promise<Result> {
  o.log?.(`an update was interrupted at ${j.stage}; finishing it off`);
  const base = { id: j.id, from: j.from, to: j.to, trigger: j.trigger, started_at: j.started_at };
  const end = (ok: boolean, extra: Partial<Result>): Result => ({ ...base, ok, rolled_back: false, db_restored: false, stage: j.stage,
    finished_at: new Date().toISOString(), took_s: Math.round((Date.now() - Date.parse(j.started_at)) / 1000), ...extra });
  if (j.stage === 'done') {
    await afterSuccess(o, p, j.to, path.join(p.staged, j.file), `${p.launcher}.new`).catch(() => undefined);
    return end(true, { stage: 'done' });
  }
  if (j.stage === 'swap' || j.stage === 'start') {
    const back = await rollback(o, p, j);
    return end(false, { stage: 'start', rolled_back: back.ok, db_restored: back.dbRestored, reason: `interrupted; ${back.note}`, reason_ar: back.ok ? WHY_AR.interrupted : WHY_AR.stuck });
  }
  // backup or stop: the program's files were never touched
  await rmrf(p.appNew).catch(() => undefined);
  fs.rmSync(`${p.launcher}.new`, { force: true });
  if (!fs.existsSync(p.app) && fs.existsSync(p.appPrev)) await move(p.appPrev, p.app).catch(() => undefined);
  await o.host.startApp().catch(() => undefined);
  const h = await waitHealthy(o, j.from, o.startTimeoutMs ?? 240000);
  return end(false, { rolled_back: h.ok, reason: `interrupted before the swap; ${h.last}`, reason_ar: h.ok ? WHY_AR.interrupted : WHY_AR.stuck });
}

/** The new version is up: its window, its updater for next time, Windows' list, and the file filed away. None of it can undo the update. */
async function afterSuccess(o: ApplyOptions, p: Paths, to: string, file: string, launcherNew: string): Promise<void> {
  const soft = async (what: string, fn: () => unknown) => { try { await fn(); } catch (e: any) { o.log?.(`after the update, ${what} failed: ${e?.message || e}`); } };
  if (fs.existsSync(launcherNew)) {
    await soft('the window', async () => {
      // a running .exe can be renamed but not overwritten: the window that is open keeps the old one until it is next opened
      fs.rmSync(`${p.launcher}.old`, { force: true });
      if (fs.existsSync(p.launcher)) await move(p.launcher, `${p.launcher}.old`);
      await move(launcherNew, p.launcher);
    });
  }
  await soft('the updater', () => {
    const src = path.join(p.app, 'dist', 'updater');
    if (!fs.existsSync(src)) return;
    fs.mkdirSync(p.updater, { recursive: true });
    for (const f of fs.readdirSync(src).filter((n) => n.endsWith('.js'))) {
      fs.copyFileSync(path.join(src, f), path.join(p.updater, `${f}.new`));
      fs.renameSync(path.join(p.updater, `${f}.new`), path.join(p.updater, f));
    }
  });
  await soft('the Apps list', () => o.host.setInstalledVersion(to));
  await soft('filing the update', () => {
    if (!fs.existsSync(file)) return;
    fs.mkdirSync(p.installed, { recursive: true });
    fs.renameSync(file, path.join(p.installed, path.basename(file)));
    const kept = fs.readdirSync(p.installed).map((n) => ({ n, t: fs.statSync(path.join(p.installed, n)).mtimeMs })).sort((a, b) => b.t - a.t);
    for (const old of kept.slice(2)) fs.rmSync(path.join(p.installed, old.n), { force: true });
  });
}

/* ------------------------------------------------------------------ Windows */

export function readEnvFile(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

const SERVICE = 'UPLINKO-RetailOS';
function windowsHost(): Host {
  const run = (exe: string, args: string[], env?: Record<string, string>, timeoutMs = 120000) => new Promise<RunResult>((resolve) => {
    execFile(exe, args, { env: { ...process.env, ...(env || {}) }, timeout: timeoutMs, windowsHide: true, maxBuffer: 16 << 20 }, (err: any, out, errOut) =>
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, out: String(out ?? ''), err: String(errOut ?? '') }));
  });
  // sc query: STATE : 1 STOPPED, 2 START_PENDING, 3 STOP_PENDING, 4 RUNNING
  const state = async () => { const m = /STATE\s*:\s*(\d+)/.exec((await run('sc.exe', ['query', SERVICE])).out); return m ? Number(m[1]) : -1; };
  return {
    run,
    async stopApp() {
      if ((await state()) === 1) return;
      await run('sc.exe', ['stop', SERVICE]);
      for (let i = 0; i < 45; i++) { if ((await state()) === 1) return; await sleep(1000); }
      await run('taskkill.exe', ['/F', '/T', '/FI', `SERVICES eq ${SERVICE}`]);
      for (let i = 0; i < 15; i++) { if ((await state()) === 1) return; await sleep(1000); }
      throw new Error('the service did not stop');
    },
    async startApp() { await run('sc.exe', ['start', SERVICE]); },
    async setInstalledVersion(v: string) {
      await run('reg.exe', ['add', 'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\UPLINKO Retail OS', '/v', 'DisplayVersion', '/t', 'REG_SZ', '/d', v, '/f', '/reg:64']);
    },
  };
}

/** While it runs, the updater says where it is on 127.0.0.1:7421, so the window can show the owner something better than a blank. */
function progressServer(port: number, log: (s: string) => void) {
  let now: Progress | null = null;
  const srv = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(now ?? { stage: 'verify', message_ar: STAGE_AR.verify }));
  });
  srv.on('error', (e) => log(`progress port ${port} unavailable: ${e.message}`));
  srv.listen(port, '127.0.0.1');
  return {
    set: (p: Progress) => { now = p; },
    // the last word stays up a little so a window that asks every few seconds still sees it
    close: async () => { await sleep(now?.done ? 8000 : 0); await new Promise((r) => srv.close(() => r(null))); },
  };
}

async function main(): Promise<number> {
  const arg = (name: string) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
  const installDir = path.resolve(arg('--install-dir') || path.join(__dirname, '..'));
  const dataDir = path.resolve(arg('--data-dir') || path.join(process.env.ProgramData || 'C:\\ProgramData', 'UPLINKO', 'RetailOS'));
  const logFile = path.join(dataDir, 'logs', 'update.log');
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const log = (line: string) => { try { fs.appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`); } catch { /* nowhere else to say it */ } };
  // nothing to do is the common case (every start of the PC): say nothing, open no port
  if (!fs.existsSync(path.join(dataDir, 'updates', 'pending.json')) && !fs.existsSync(path.join(dataDir, 'updates', 'journal.json'))) return 0;
  const cfg = readEnvFile(path.join(dataDir, 'config.env'));
  const url = new URL(cfg.DATABASE_URL || 'postgres://retail@127.0.0.1:54320/retail_os');
  const db: Db = {
    host: '127.0.0.1', port: cfg.DB_PORT || url.port || '54320', user: 'postgres', password: cfg.PG_SUPER_PASSWORD || '',
    database: decodeURIComponent(url.pathname.replace(/^\//, '')) || 'retail_os', owner: decodeURIComponent(url.username) || 'retail',
  };
  const prog = progressServer(7421, log);
  try {
    const r = await applyPending({
      installDir, dataDir, host: windowsHost(), db, pgBin: path.join(installDir, 'pgsql', 'bin'), exeSuffix: '.exe',
      healthUrl: `http://127.0.0.1:${cfg.PORT || '7420'}/health`, log, progress: prog.set,
    });
    return r && !r.ok && !r.rolled_back ? 2 : 0;
  } catch (e: any) {
    log(`the updater failed: ${e?.stack || e}`);
    return 1;
  } finally { await prog.close(); }
}

if (require.main === module) main().then((code) => process.exit(code), () => process.exit(1));
