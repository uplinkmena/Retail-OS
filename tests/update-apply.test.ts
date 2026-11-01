/**
 * The updater, on a pretend PC: a real install folder on disk, a pretend Windows service that serves /health over real HTTP as
 * whatever version its app folder says, and pretend PostgreSQL tools that remember how far the database was migrated.
 *
 * Claims: a good update replaces the program and keeps the build's licence keys, files the window and the updater for next
 * time, and leaves a database copy behind; a new version that never answers is undone — folder AND database, the database
 * only when the new version had moved it; nothing is touched when the file is not UPLINKO's, is older, needs a newer base, or
 * when the backup fails; a power cut mid-update is finished off as a rollback on the next run; and a held lock means nothing runs.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { applyPending, ApplyOptions, Host, installedVersion, paths, Progress, Result } from '../src/updater/apply';
import { pack } from '../src/updater/format';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const KID = 'test-apply';
const PRIV = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const KEYS = { [KID]: publicKey.export({ type: 'spki', format: 'pem' }).toString() };
const NODE = process.versions.node;

function writeApp(dir: string, version: string, extra: Record<string, string> = {}) {
  const files: Record<string, string> = {
    'package.json': JSON.stringify({ name: 'uplink-retail-os', version }),
    'dist/index.js': `// server ${version}`,
    'dist/updater/apply.js': `// updater ${version}`,
    'dist/updater/format.js': `// format ${version}`,
    'migrations/001_core.sql': 'SELECT 1;',
    'node_modules/lib/index.js': `// lib for ${version}`,
    ...extra,
  };
  for (const [rel, body] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), body); }
}

type World = {
  o: ApplyOptions; p: ReturnType<typeof paths>; calls: string[]; stages: string[];
  db: { sig: string; dumped: string | null; restores: number };
  svc: { running: boolean; brokenVersions: Set<string>; migratesOnStart: Set<string>; stopFails: boolean; dumpFails: boolean };
  close: () => Promise<void>;
};

async function world(installedAt = '1.0.0'): Promise<World> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'upd-apply-'));
  const installDir = path.join(root, 'install'), dataDir = path.join(root, 'data');
  writeApp(path.join(installDir, 'app'), installedAt, { 'license-keys.pem': 'KEYS OF THIS BUILD', '.modules-sha': 'cd'.repeat(32) });
  fs.mkdirSync(path.join(installDir, 'launcher'), { recursive: true });
  fs.writeFileSync(path.join(installDir, 'launcher', 'UPLINKO.exe'), 'old window');
  fs.mkdirSync(path.join(dataDir, 'updates', 'staged'), { recursive: true });
  const calls: string[] = [], stages: string[] = [];
  const db = { sig: '30:030_x.sql', dumped: null as string | null, restores: 0 };
  const svc = { running: true, brokenVersions: new Set<string>(), migratesOnStart: new Set<string>(), stopFails: false, dumpFails: false };
  const appDir = path.join(installDir, 'app');
  const server = http.createServer((_req, res) => {
    const v = installedVersion(appDir);
    if (!svc.running || svc.brokenVersions.has(v)) { res.statusCode = 503; res.end(JSON.stringify({ ok: false, version: v })); return; }
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ ok: true, version: v }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as any).port;
  const host: Host = {
    async stopApp() { calls.push('stop'); if (svc.stopFails) throw new Error('would not stop'); svc.running = false; },
    async startApp() {
      calls.push(`start ${installedVersion(appDir)}`);
      svc.running = true;
      const v = installedVersion(appDir);
      if (svc.migratesOnStart.has(v)) db.sig = `31:031_new_in_${v}.sql`;
    },
    async run(exe, args) {
      const tool = path.basename(exe);
      calls.push(tool);
      if (tool === 'pg_isready') return { code: 0, out: 'accepting', err: '' };
      if (tool === 'pg_dump') {
        if (svc.dumpFails) return { code: 1, out: '', err: 'disk full' };
        const f = args[args.indexOf('-f') + 1]; fs.writeFileSync(f, `DUMP at ${db.sig}`); db.dumped = db.sig; return { code: 0, out: '', err: '' };
      }
      if (tool === 'pg_restore') { db.restores += 1; db.sig = db.dumped!; return { code: 0, out: '', err: '' }; }
      if (tool === 'psql') {
        const sql = args.filter((_, i) => args[i - 1] === '-c').join(' | ');
        if (/schema_migrations/.test(sql)) return { code: 0, out: `${db.sig}\n`, err: '' };
        return { code: 0, out: '', err: '' };
      }
      return { code: 1, out: '', err: `unknown tool ${tool}` };
    },
    async setInstalledVersion(v) { calls.push(`apps-list ${v}`); },
  };
  const o: ApplyOptions = {
    installDir, dataDir, host, keys: KEYS, pgBin: '/pg', exeSuffix: '', healthUrl: `http://127.0.0.1:${port}/health`,
    db: { host: '127.0.0.1', port: '54320', user: 'postgres', password: 'x', database: 'retail_os', owner: 'retail' },
    startTimeoutMs: 1200, pollMs: 40, dbWaitMs: 300, progress: (pr: Progress) => stages.push(pr.stage),
  };
  return { o, p: paths(o), calls, stages, db, svc, close: () => new Promise((r) => server.close(() => r())) };
}

/** An update file for `version`, staged and pending the way the program leaves it. */
function stage(w: World, version: string, o: { minFrom?: string; withModules?: boolean; modulesSha?: string; launcher?: boolean; key?: string } = {}) {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'upd-src-'));
  writeApp(src, version, { 'license-keys.pem': 'THE BUILDER’S KEYS — must never land on the PC' });
  let launcher: string | null = null;
  if (o.launcher) { launcher = path.join(src, '..', `UPLINKO-${version}.exe`); fs.writeFileSync(launcher, `window ${version}`); }
  const file = path.join(w.p.staged, `UPLINKO-Retail-OS-${version}.uplinko`);
  pack({ appDir: src, out: file, version, minFrom: o.minFrom ?? '1.0.0', node: NODE, notes: ['جديد'], withModules: o.withModules ?? true,
    modulesSha: o.modulesSha ?? 'cd'.repeat(32), launcherExe: launcher, key: { kid: KID, privateKeyPem: o.key ?? PRIV } });
  fs.writeFileSync(w.p.pending, JSON.stringify({ version, file: path.basename(file), reason: 'now' }));
  return file;
}
const ver = (dir: string) => installedVersion(dir);

test('a good update: new program in, licence keys kept, window and updater refreshed, database copy left behind', async () => {
  const w = await world();
  try {
    stage(w, '1.1.0', { launcher: true });
    const r = (await applyPending(w.o))!;
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.stage, 'done');
    assert.equal(ver(w.p.app), '1.1.0');
    assert.equal(ver(w.p.appPrev), '1.0.0', 'the old folder is kept until the next update');
    assert.equal(fs.readFileSync(path.join(w.p.app, 'license-keys.pem'), 'utf8'), 'KEYS OF THIS BUILD');
    assert.equal(fs.readFileSync(w.p.launcher, 'utf8'), 'window 1.1.0');
    assert.equal(fs.readFileSync(`${w.p.launcher}.old`, 'utf8'), 'old window');
    assert.equal(fs.readFileSync(path.join(w.p.updater, 'apply.js'), 'utf8'), '// updater 1.1.0');
    assert.ok(fs.readdirSync(w.p.backups).some((f) => /^before-update-1\.1\.0-.*\.dump$/.test(f)));
    assert.ok(fs.existsSync(path.join(w.p.installed, 'UPLINKO-Retail-OS-1.1.0.uplinko')));
    assert.ok(!fs.existsSync(w.p.pending) && !fs.existsSync(w.p.journal) && !fs.existsSync(w.p.appNew));
    assert.ok(w.calls.includes('apps-list 1.1.0'));
    assert.deepEqual(JSON.parse(fs.readFileSync(w.p.result, 'utf8')).to, '1.1.0');
    assert.deepEqual([...new Set(w.stages)], ['verify', 'prepare', 'backup', 'stop', 'swap', 'start', 'done']);
    assert.ok(w.calls.indexOf('pg_dump') >= 0 && w.calls.indexOf('pg_dump') < w.calls.indexOf('stop'), 'the backup is taken before the program is stopped');
  } finally { await w.close(); }
});

test('a new version that never answers is undone: the old folder back, and the database it had migrated restored', async () => {
  const w = await world();
  try {
    stage(w, '1.1.0');
    w.svc.brokenVersions.add('1.1.0');
    w.svc.migratesOnStart.add('1.1.0');
    const r = (await applyPending(w.o))!;
    assert.equal(r.ok, false);
    assert.equal(r.stage, 'start');
    assert.equal(r.rolled_back, true);
    assert.equal(r.db_restored, true);
    assert.match(r.reason_ar!, /رجّعنا النسخة اللي كانت شغالة/);
    assert.equal(ver(w.p.app), '1.0.0');
    assert.equal(ver(w.p.appFailed), '1.1.0');
    assert.equal(w.db.sig, '30:030_x.sql', 'the database is where it was before the update');
    assert.equal(w.db.restores, 1);
    assert.equal(w.calls.filter((c) => c === 'start 1.0.0').length, 1);
    assert.equal(fs.readFileSync(w.p.launcher, 'utf8'), 'old window');
    assert.ok(!fs.existsSync(w.p.pending), 'a failed update is not tried again at every start');
  } finally { await w.close(); }
});

test('a new version that fails before touching the database is undone without a restore', async () => {
  const w = await world();
  try {
    stage(w, '1.1.0');
    w.svc.brokenVersions.add('1.1.0');
    const r = (await applyPending(w.o))!;
    assert.equal(r.rolled_back, true);
    assert.equal(r.db_restored, false);
    assert.equal(w.db.restores, 0);
    assert.equal(ver(w.p.app), '1.0.0');
  } finally { await w.close(); }
});

test('nothing is touched when the file is not UPLINKO’s, is older, or needs a newer base', async () => {
  for (const [why, setup, code] of [
    ['another key', (w: World) => stage(w, '1.1.0', { key: generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() }), 'bad_signature'],
    ['older', (w: World) => stage(w, '0.9.0', { minFrom: '0.1.0' }), 'older'],
    ['needs a newer base', (w: World) => stage(w, '2.0.0', { minFrom: '1.5.0' }), 'needs 1.5.0 or newer'],
  ] as const) {
    const w = await world();
    try {
      setup(w);
      const r = (await applyPending(w.o))!;
      assert.equal(r.ok, false, why);
      assert.equal(r.stage, 'verify', why);
      assert.equal(r.reason, code, why);
      assert.equal(ver(w.p.app), '1.0.0', why);
      assert.ok(!w.calls.includes('stop'), `${why}: the program was never stopped`);
      assert.ok(!fs.existsSync(w.p.pending));
    } finally { await w.close(); }
  }
});

test('no backup, no update: the program keeps running untouched', async () => {
  const w = await world();
  try {
    stage(w, '1.1.0');
    w.svc.dumpFails = true;
    const r = (await applyPending(w.o))!;
    assert.equal(r.ok, false);
    assert.equal(r.stage, 'backup');
    assert.match(r.reason_ar!, /ماغيّرناش حاجة/);
    assert.ok(!w.calls.includes('stop'));
    assert.equal(ver(w.p.app), '1.0.0');
    assert.ok(!fs.existsSync(w.p.appNew));
  } finally { await w.close(); }
});

test('a service that will not stop: nothing swapped, and it is asked to run again', async () => {
  const w = await world();
  try {
    stage(w, '1.1.0');
    w.svc.stopFails = true;
    const r = (await applyPending(w.o))!;
    assert.equal(r.stage, 'stop');
    assert.equal(ver(w.p.app), '1.0.0');
    assert.ok(w.calls.includes('start 1.0.0'));
  } finally { await w.close(); }
});

test('without node_modules in the file: the installed ones are kept when they are the same set, refused when not', async () => {
  const w = await world();
  try {
    stage(w, '1.1.0', { withModules: false });
    const r = (await applyPending(w.o))!;
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(fs.readFileSync(path.join(w.p.app, 'node_modules/lib/index.js'), 'utf8'), '// lib for 1.0.0');
  } finally { await w.close(); }
  const w2 = await world();
  try {
    stage(w2, '1.1.0', { withModules: false, modulesSha: 'ef'.repeat(32) });
    const r = (await applyPending(w2.o))!;
    assert.equal(r.ok, false);
    assert.equal(r.stage, 'prepare');
    assert.equal(ver(w2.p.app), '1.0.0');
    assert.ok(!w2.calls.includes('stop'));
  } finally { await w2.close(); }
});

test('a power cut after the swap is finished off as a rollback on the next run, database included', async () => {
  const w = await world();
  try {
    stage(w, '1.1.0');
    // what the disk looks like when the power went in the middle of «start»: new folder in, old one beside it, database migrated
    fs.renameSync(w.p.app, w.p.appPrev);
    writeApp(w.p.app, '1.1.0');
    w.db.sig = '31:031_new.sql';
    const dump = path.join(w.p.backups, 'before-update-1.1.0-x.dump');
    fs.mkdirSync(w.p.backups, { recursive: true }); fs.writeFileSync(dump, 'DUMP'); w.db.dumped = '30:030_x.sql';
    fs.writeFileSync(w.p.journal, JSON.stringify({ id: 'j1', from: '1.0.0', to: '1.1.0', stage: 'start', dump, sig_before: '30:030_x.sql', started_at: new Date().toISOString(), trigger: 'now', file: 'UPLINKO-Retail-OS-1.1.0.uplinko' }));
    w.svc.running = false;
    const r = (await applyPending(w.o))!;
    assert.equal(r.ok, false);
    assert.equal(r.rolled_back, true);
    assert.equal(r.db_restored, true);
    assert.match(r.reason_ar!, /اتقطع/);
    assert.equal(ver(w.p.app), '1.0.0');
    assert.equal(w.db.sig, '30:030_x.sql');
    assert.ok(!fs.existsSync(w.p.journal) && !fs.existsSync(w.p.pending));
  } finally { await w.close(); }
});

test('a power cut between the two renames: the old folder comes back', async () => {
  const w = await world();
  try {
    stage(w, '1.1.0');
    fs.renameSync(w.p.app, w.p.appPrev);
    writeApp(w.p.appNew, '1.1.0');
    fs.writeFileSync(w.p.journal, JSON.stringify({ id: 'j2', from: '1.0.0', to: '1.1.0', stage: 'swap', dump: null, sig_before: '30:030_x.sql', started_at: new Date().toISOString(), trigger: 'boot', file: 'x' }));
    const r = (await applyPending(w.o))!;
    assert.equal(r.rolled_back, true);
    assert.equal(ver(w.p.app), '1.0.0');
    assert.equal(r.db_restored, false);
  } finally { await w.close(); }
});

test('nothing pending, or another run holding the lock: nothing happens', async () => {
  const w = await world();
  try {
    assert.equal(await applyPending(w.o), null);
    stage(w, '1.1.0');
    fs.writeFileSync(w.p.lock, 'someone');
    assert.equal(await applyPending(w.o), null);
    assert.equal(ver(w.p.app), '1.0.0');
    assert.ok(fs.existsSync(w.p.pending), 'still waiting for its turn');
    fs.rmSync(w.p.lock);
    const r = (await applyPending(w.o)) as Result;
    assert.equal(r.ok, true);
  } finally { await w.close(); }
});
