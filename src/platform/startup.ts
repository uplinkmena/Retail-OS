import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Client } from 'pg';
import { config } from '../config';
import { whenDatabaseTroubled } from './db';
import { DB_SERVICE } from './windows-care';

/**
 * How far the server has got since it started: for /health, for the program's window, and for the API's door.
 *
 * The server answers on its port first, then waits for its database, then gets it ready. The program's window shows each step
 * («بيستنى قاعدة البيانات…») and, when one does not end, says why in plain words instead of a spinner that never stops. On a
 * shop's PC a database service that has stopped is started by the server itself (it runs as the Windows service account, which
 * may), and the reason PostgreSQL gave for not starting is read from its own log, for the window and for support.
 */
export type Stage = 'starting' | 'database' | 'preparing' | 'ready' | 'failed';

export const startup = {
  stage: 'starting' as Stage,
  since: Date.now(),
  /** What the step is stuck on, in a technical word or two (the Windows program only shows it). */
  detail: '',
  /** The database service as Windows sees it (the Windows program only). */
  dbService: '',
};

export const isReady = () => startup.stage === 'ready';

export function setStage(stage: Stage, detail = ''): void {
  if (startup.stage !== stage) startup.since = Date.now();
  startup.stage = stage;
  startup.detail = detail;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const onPc = () => process.platform === 'win32' && config.edition === 'desktop';

function run(exe: string, args: string[]): Promise<string> {
  return new Promise((resolve) => execFile(exe, args, { windowsHide: true, timeout: 30_000 }, (_err, out) => resolve(String(out ?? ''))));
}

/** sc query's STATE: 1 stopped, 2 starting, 3 stopping, 4 running; nothing at all when the service is not there. */
export function serviceState(scQuery: string): string {
  const m = /STATE\s*:\s*(\d+)/.exec(scQuery);
  return m ? ({ 1: 'stopped', 2: 'starting', 3: 'stopping', 4: 'running' } as Record<string, string>)[m[1]] || `state ${m[1]}` : 'missing';
}

/** The last FATAL or PANIC line of PostgreSQL's own log (why it stopped or would not start), without its time stamp, cut short. */
export function postgresReason(logText: string): string {
  const lines = logText.split(/\r?\n/).filter((l) => /\b(FATAL|PANIC):/.test(l));
  const last = lines.at(-1) || '';
  return last.replace(/^\S+ \S+ \S+ \[\d+\]\s*/, '').replace(/^\d{4}-\d\d-\d\d[^\]]*\]\s*/, '').trim().slice(0, 300);
}

async function readPostgresReason(): Promise<string> {
  const dir = path.join(path.dirname(config.backupDir), 'pgdata', 'log');
  try {
    const files = fs.readdirSync(dir).map((n) => ({ n, t: fs.statSync(path.join(dir, n)).mtimeMs })).sort((a, b) => b.t - a.t);
    if (!files.length) return '';
    const file = path.join(dir, files[0].n);
    const size = fs.statSync(file).size;
    const fd = fs.openSync(file, 'r');
    try {
      const len = Math.min(size, 64 * 1024);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, size - len);
      return postgresReason(buf.toString('utf8'));
    } finally { fs.closeSync(fd); }
  } catch { return ''; }
}

/** The Windows program: start the database service when it has stopped, and note what Windows and PostgreSQL say about it. */
async function kickDatabase(log: { warn: (o: object, m: string) => void }): Promise<void> {
  const state = serviceState(await run('sc.exe', ['query', DB_SERVICE]));
  startup.dbService = state;
  if (state === 'stopped') {
    await run('sc.exe', ['start', DB_SERVICE]);
    startup.dbService = serviceState(await run('sc.exe', ['query', DB_SERVICE]));
  }
  const why = await readPostgresReason();
  if (why) startup.detail = why;
  log.warn({ service: startup.dbService, why }, 'waiting for the database: its service was checked');
}

/** How long one look at the database may take: connecting, then «SELECT 1». */
export const PROBE_MS = config.edition === 'desktop' ? 5_000 : 10_000;

/**
 * One look at the database, on a connection of its own that is closed straight after. It cannot hang: a database that takes the
 * connection and then says nothing (hung, or another program holding its port) fails it after PROBE_MS, so the server moves on to
 * «waiting for the database», checks its service and says why, instead of sitting at «starting» forever. And it never holds one of
 * the pool's connections.
 */
export async function probeDatabase(url = config.databaseUrl, ms = PROBE_MS): Promise<void> {
  const c = new Client({ connectionString: url, connectionTimeoutMillis: ms, query_timeout: ms });
  c.on('error', () => undefined);
  try {
    await c.connect();
    await c.query('SELECT 1');
  } finally {
    void c.end().catch(() => undefined);
  }
}

/** Wait, as long as it takes, until the database answers. */
export async function waitForDatabase(log: { warn: (o: object, m: string) => void }): Promise<void> {
  const began = Date.now();
  let checked = 0;
  for (;;) {
    try {
      await probeDatabase();
      startup.dbService = onPc() ? 'running' : '';
      return;
    } catch (e: any) {
      if (startup.stage !== 'database') setStage('database', String(e?.code || e?.message || e).slice(0, 120));
      // a database that is merely slow to start gets a quarter of a minute before its service is looked at, then every half minute
      if (onPc() && Date.now() - began > 15_000 && Date.now() - checked > 30_000) {
        checked = Date.now();
        await kickDatabase(log).catch(() => undefined);
      }
      await sleep(2000);
    }
  }
}

/**
 * Once the server is ready (the Windows program): the database is looked at every few seconds, and at once when a connection drops.
 * A database that stopped answering gets a few seconds (Windows may be restarting it itself), then its service is started by the
 * server, and again every 20 seconds while it stays away. Meanwhile the API answers «db_unavailable» and the till keeps its sales
 * on the PC; nothing here ever stops the server. `look` and `kick` are for tests.
 */
export function watchDatabase(
  log: { warn: (o: object, m: string) => void },
  opts: { every?: number; grace?: number; again?: number; look?: () => Promise<void>; kick?: () => Promise<void> } = {},
): () => void {
  const every = opts.every ?? 5_000, grace = opts.grace ?? 4_000, again = opts.again ?? 20_000;
  const look = opts.look ?? (() => probeDatabase(config.databaseUrl, 3_000));
  // only the Windows program has a database service to start
  const kick = opts.kick ?? (async () => { if (onPc()) await kickDatabase(log); });
  let downSince = 0, kicked = 0, busy = false;
  const check = async () => {
    if (busy) return;
    busy = true;
    try {
      await look();
      if (downSince) {
        log.warn({ seconds: Math.round((Date.now() - downSince) / 1000) }, 'the database answers again');
        // what it said while away (e.g. «the database system is shutting down») is no longer true
        downSince = 0; kicked = 0; startup.detail = ''; startup.dbService = onPc() ? 'running' : startup.dbService;
      }
    } catch (e: any) {
      if (!downSince) { downSince = Date.now(); log.warn({ err: String(e?.code || e?.message || e).slice(0, 120) }, 'the database stopped answering'); }
      if (Date.now() - downSince >= grace && Date.now() - kicked >= again) { kicked = Date.now(); await kick().catch(() => undefined); }
    } finally { busy = false; }
  };
  const timer = setInterval(() => void check(), every);
  timer.unref?.();
  // a dropped connection is looked into straight away (and again a moment later, past the grace, if it is still away)
  whenDatabaseTroubled(() => { void check(); setTimeout(() => void check(), grace + 200).unref?.(); });
  return () => { clearInterval(timer); whenDatabaseTroubled(null); };
}
