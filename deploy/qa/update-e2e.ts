/**
 * The updater against the REAL program and a REAL PostgreSQL, on Linux: everything Windows-specific is the service control (a child
 * process here instead of sc.exe) — the unpacking, the backup with pg_dump, the folder swap, the migrations the new version runs at
 * start, the health check, and the restore of the database are the same code the shop's PC runs.
 *
 * Runs inside the candidate image (it has the built program at /app and the PostgreSQL 16 tools), with the repo at /src and a
 * throwaway PostgreSQL named by PGHOST. Never a live database: it creates its own role and database there and drops nothing else.
 *
 *   1. the program as built (V0) runs and holds a marker row
 *   2. V1 (one new migration) goes in: the new version answers, the marker is still there
 *   3. V2 (one more migration, then dies at start on purpose) is undone: V1 answers again, V2's table is gone, V1's and the marker stay
 */
import { ChildProcess, execFile, spawn } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { applyPending, Host, installedVersion, RunResult } from '../../src/updater/apply';
import { pack } from '../../src/updater/format';

const W = '/work';
const PGHOST = process.env.PGHOST || 'upd-e2e-pg';
const SUPER = process.env.PGSUPERPW || '';
const APPPW = 'e2e-app-pass';
const install = path.join(W, 'install'), data = path.join(W, 'data');
const ok = (cond: unknown, what: string) => { if (!cond) { console.log(`FAIL ${what}`); process.exitCode = 1; throw new Error(what); } console.log(`ok   ${what}`); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function run(exe: string, args: string[], env: Record<string, string> = {}, timeoutMs = 300000): Promise<RunResult> {
  return new Promise((resolve) => execFile(exe, args, { env: { ...process.env, ...env }, timeout: timeoutMs, maxBuffer: 16 << 20 }, (err: any, out, e) =>
    resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, out: String(out), err: String(e) })));
}
const psql = (db: string, sql: string) => run('psql', ['-h', PGHOST, '-U', 'postgres', '-d', db, '-X', '-At', '-v', 'ON_ERROR_STOP=1', '-c', sql], { PGPASSWORD: SUPER });

let child: ChildProcess | null = null;
const appEnv = () => ({
  ...process.env, NODE_ENV: 'production', EDITION: 'desktop', PORT: '7420', HOST: '127.0.0.1', PUBLIC_URL: 'http://127.0.0.1:7420', REDIS_URL: 'memory',
  DATABASE_URL: `postgres://retail:${APPPW}@${PGHOST}:5432/retail_os`, JWT_SECRET: 'e2e-jwt-secret-e2e-jwt-secret-123', MEDIA_DIR: path.join(data, 'media'),
  BACKUP_DIR: path.join(data, 'backups'), UPDATE_URL: '', BOOTSTRAP_PLATFORM_EMAIL: 'owner@shop.local', BOOTSTRAP_PLATFORM_PASSWORD: 'e2e-Platform-Pass-91',
});
const host: Host = {
  async stopApp() {
    if (!child || child.exitCode !== null) { child = null; return; }
    const c = child;
    await new Promise<void>((r) => { c.once('exit', () => r()); c.kill('SIGTERM'); setTimeout(() => { try { c.kill('SIGKILL'); } catch { /* gone */ } }, 15000); });
    child = null;
  },
  async startApp() {
    if (child && child.exitCode === null) return;
    const log = fs.openSync(path.join(data, 'logs', 'app.log'), 'a');
    child = spawn(process.execPath, ['dist/index.js'], { cwd: path.join(install, 'app'), env: appEnv(), stdio: ['ignore', log, log] });
    child.on('exit', (code) => console.log(`     (the program ${installedVersion(path.join(install, 'app'))} exited ${code})`));
  },
  run,
  async setInstalledVersion() { /* Windows' Apps list only */ },
};

async function health(): Promise<any> {
  try { const r = await fetch('http://127.0.0.1:7420/health', { signal: AbortSignal.timeout(3000) }); return await r.json(); } catch { return null; }
}
async function waitHealth(version: string, ms = 120000) {
  const until = Date.now() + ms;
  while (Date.now() < until) { const h = await health(); if (h?.ok && h.version === version) return true; await sleep(1000); }
  return false;
}

function variant(from: string, version: string, extra: (dir: string) => void): string {
  const dir = path.join(W, `src-${version}`);
  fs.cpSync(from, dir, { recursive: true });
  const pj = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')); pj.version = version;
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pj, null, 2));
  const cfg = path.join(dir, 'dist', 'config.js');
  const before = fs.readFileSync(cfg, 'utf8');
  const after = before.replace(/exports\.VERSION = '[^']+'/, `exports.VERSION = '${version}'`);
  if (after === before) throw new Error('could not set VERSION in dist/config.js');
  fs.writeFileSync(cfg, after);
  extra(dir);
  return dir;
}

async function main() {
  fs.rmSync(W, { recursive: true, force: true });
  for (const d of [path.join(data, 'logs'), path.join(data, 'media'), path.join(data, 'backups'), path.join(data, 'updates', 'staged')]) fs.mkdirSync(d, { recursive: true });

  console.log('== a throwaway database, set up the way install.ps1 sets one up');
  let r = await psql('postgres', `CREATE ROLE retail LOGIN CREATEDB PASSWORD '${APPPW}'`);
  ok(r.code === 0, `role retail (${r.err.trim()})`);
  r = await psql('postgres', `CREATE DATABASE retail_os OWNER retail ENCODING 'UTF8' TEMPLATE template0`);
  ok(r.code === 0, 'database retail_os');
  r = await psql('retail_os', 'CREATE EXTENSION IF NOT EXISTS btree_gist; CREATE EXTENSION IF NOT EXISTS pg_trgm;');
  ok(r.code === 0, 'extensions');

  console.log('== the program as built');
  fs.cpSync('/app', path.join(install, 'app'), { recursive: true });
  fs.writeFileSync(path.join(install, 'app', 'license-keys.pem'), 'THIS PC’S BUILD KEYS');
  const v0 = installedVersion(path.join(install, 'app'));
  await host.startApp();
  ok(await waitHealth(v0), `V0 ${v0} answers /health`);
  r = await psql('retail_os', `INSERT INTO platform_settings(key, value) VALUES ('e2e_marker', '{"sold": 42}') ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`);
  ok(r.code === 0, 'a marker row the update must keep');

  const bump = (v: string, n: number) => { const p = v.split('.').map(Number); p[2] += n; return p.join('.'); };
  const V1 = bump(v0, 1), V2 = bump(v0, 2);
  const src1 = variant('/app', V1, (d) => fs.writeFileSync(path.join(d, 'migrations', '999_e2e_probe.sql'), 'CREATE TABLE IF NOT EXISTS e2e_probe (id int);'));
  const src2 = variant(src1, V2, (d) => {
    fs.writeFileSync(path.join(d, 'migrations', '9991_e2e_more.sql'), 'CREATE TABLE IF NOT EXISTS e2e_more (id int);');
    const idx = path.join(d, 'dist', 'index.js');
    const b = fs.readFileSync(idx, 'utf8');
    const a = b.replace(/(const ran = await \(0, db_1\.migrate\)\(\);)/, `$1 throw new Error('e2e: this version dies at start on purpose');`);
    if (a === b) throw new Error('could not break dist/index.js');
    fs.writeFileSync(idx, a);
  });
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const keys = { e2e: publicKey.export({ type: 'spki', format: 'pem' }).toString() };
  const key = { kid: 'e2e', privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() };
  const file = (v: string) => path.join(data, 'updates', 'staged', `UPLINKO-Retail-OS-${v}.uplinko`);
  const t0 = Date.now();
  const m1 = pack({ appDir: src1, out: file(V1), version: V1, minFrom: v0, node: process.versions.node, notes: ['e2e'], withModules: true, modulesSha: '', key });
  console.log(`     packed ${V1}: ${m1.files} files, ${(fs.statSync(file(V1)).size / 1048576).toFixed(1)} MB in ${((Date.now() - t0) / 1000).toFixed(1)} s`);

  const opts = {
    installDir: install, dataDir: data, host, keys, pgBin: '/usr/bin', exeSuffix: '', healthUrl: 'http://127.0.0.1:7420/health',
    db: { host: PGHOST, port: '5432', user: 'postgres', password: SUPER, database: 'retail_os', owner: 'retail' },
    startTimeoutMs: 90000, pollMs: 1000, dbWaitMs: 30000, log: (l: string) => console.log(`     ${l}`),
  };

  console.log(`== V1 ${V1}: a good update`);
  fs.writeFileSync(path.join(data, 'updates', 'pending.json'), JSON.stringify({ version: V1, file: path.basename(file(V1)), reason: 'now' }));
  const a = (await applyPending(opts))!;
  ok(a?.ok === true, `V1 installed (${a?.reason ?? 'ok'}) in ${a?.took_s} s`);
  ok((await health())?.version === V1, `the program answers as ${V1}`);
  ok((await psql('retail_os', `SELECT to_regclass('public.e2e_probe') IS NOT NULL`)).out.trim() === 't', 'V1’s migration ran');
  ok((await psql('retail_os', `SELECT value->>'sold' FROM platform_settings WHERE key='e2e_marker'`)).out.trim() === '42', 'the shop’s data is still there');
  ok(fs.readFileSync(path.join(install, 'app', 'license-keys.pem'), 'utf8') === 'THIS PC’S BUILD KEYS', 'this PC’s licence keys were kept');
  ok(fs.readdirSync(path.join(data, 'backups')).some((f) => f.startsWith(`before-update-${V1}-`)), 'a database copy was taken first');

  console.log(`== V2 ${V2}: migrates, then dies at start`);
  pack({ appDir: src2, out: file(V2), version: V2, minFrom: v0, node: process.versions.node, notes: ['e2e broken'], withModules: true, modulesSha: '', key });
  fs.writeFileSync(path.join(data, 'updates', 'pending.json'), JSON.stringify({ version: V2, file: path.basename(file(V2)), reason: 'now' }));
  const b = (await applyPending({ ...opts, startTimeoutMs: 45000 }))!;
  ok(b?.ok === false && b.stage === 'start', `V2 refused at start (${b?.reason})`);
  ok(b.rolled_back === true, 'rolled back');
  ok(b.db_restored === true, 'the database was restored');
  ok((await health())?.version === V1, `the program answers as ${V1} again`);
  ok((await psql('retail_os', `SELECT to_regclass('public.e2e_more') IS NULL`)).out.trim() === 't', 'V2’s table is gone');
  ok((await psql('retail_os', `SELECT to_regclass('public.e2e_probe') IS NOT NULL`)).out.trim() === 't', 'V1’s table is still there');
  ok((await psql('retail_os', `SELECT value->>'sold' FROM platform_settings WHERE key='e2e_marker'`)).out.trim() === '42', 'the shop’s data is still there');
  ok((await psql('postgres', `SELECT count(*) FROM pg_database WHERE datname LIKE 'retail_os_failed_%'`)).out.trim() === '1', 'the broken database is kept once, to look at');
  ok(installedVersion(path.join(install, 'app.failed')) === V2, 'the broken version’s folder is kept beside');
  const res = JSON.parse(fs.readFileSync(path.join(data, 'updates', 'result.json'), 'utf8'));
  ok(/رجّعنا/.test(res.reason_ar), `the owner reads: ${res.reason_ar}`);

  await host.stopApp();
  console.log(process.exitCode ? '\nE2E FAILED' : '\nE2E PASSED');
}
main().catch(async (e) => { console.log(`E2E ERROR ${e?.stack || e}`); process.exitCode = 1; await host.stopApp().catch(() => undefined); });
