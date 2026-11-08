import { createHash, randomBytes, createCipheriv, createDecipheriv, scryptSync } from 'crypto';
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import os from 'os';
import tls from 'tls';
import { pipeline } from 'stream/promises';
import { pone, pq } from './db';
import { platformAudit } from './audit';
import { config, VERSION } from '../config';

/**
 * Backups, and the three places one should live.
 *
 * The rule that shapes this file: **a copy in the same box as the original is not a backup.** So a run
 * writes to the machine's own disk first (fast to restore from), then to whatever removable drive is
 * plugged in (survives the disk dying), then to a server somewhere else (survives the shop). Each
 * destination succeeds or fails on its own and says which — a run that reached two out of three is worth
 * knowing about, and is not the same thing as a run that reached none.
 *
 * The second rule: **a backup nobody has restored is a guess.** `verifyBackup()` restores a copy into a
 * scratch database and counts what came back, so "it worked" is something the screen can show rather than
 * something we hope.
 *
 * The file is one tar holding the database dump, the media, and a manifest. When a passphrase is set it is
 * encrypted before it leaves the machine, so the server holding the off-site copy holds something it cannot
 * read — which is the only honest way to keep somebody else's shop on your disk.
 */

export type Destination =
  | { kind: 'local'; dir: string }
  | { kind: 'removable'; marker: string; roots: string[] }
  | { kind: 'webdav'; url: string; user: string; password: string; dir: string };

export type BackupSettings = {
  enabled: boolean;
  at: string;                  // HH:MM in the server's own clock
  local_dir: string;
  keep_local: number;          // 0 = keep everything; nothing is ever deleted without this being set
  removable: { enabled: boolean; marker: string; roots: string[]; keep: number };
  remote: { kind: 'none' | 'webdav'; url: string; user: string; password: string; dir: string; keep: number; ca_cert: string; pin: string };
  encrypt: boolean;
  passphrase: string;          // never returned by any route; only its presence is
};

const WIN = process.platform === 'win32';
/** Where a flash drive shows up: Linux mounts it under these; Windows gives it a drive letter. */
const driveRoots = () => (WIN ? 'DEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((l) => `${l}:\\`) : ['/media', '/run/media', '/mnt']);
const DESKTOP = config.edition === 'desktop';
/**
 * On the shop's own PC a backup is on from the first day, to its own disk and to any flash drive carrying the
 * marker — and it runs late morning, because a shop's PC is often off at three at night: the first check after
 * the hour runs it, so a PC switched on at noon is backed up at noon.
 */
export const DEFAULT_BACKUP: BackupSettings = {
  enabled: DESKTOP,
  at: DESKTOP ? '11:00' : '03:00',
  local_dir: config.backupDir,
  keep_local: 0,
  removable: { enabled: DESKTOP, marker: 'UPLINK-BACKUP.txt', roots: driveRoots(), keep: 0 },
  remote: { kind: 'none', url: '', user: '', password: '', dir: 'UPLINK-Retail-OS', keep: 0, ca_cert: '', pin: '' },
  encrypt: false,
  passphrase: '',
};

/**
 * A folder we are willing to write into. An absolute path, and never inside a kernel filesystem: node's
 * recursive mkdir does not fail under /proc — it spins, at a whole core, forever — and a spin is not
 * something a try/catch can save you from. Better to refuse the path than to find out at three in the
 * morning.
 */
export function safeDir(dir: string): boolean {
  const d = (dir || '').trim();
  if (WIN) return /^[A-Za-z]:[\\/]/.test(d) && !/^[A-Za-z]:[\\/]Windows([\\/]|$)/i.test(d);
  return !!d && d.startsWith('/') && !/^\/(proc|sys|dev)(\/|$)/.test(d);
}

/**
 * The program's own backups folder, wherever its data lives (the first versions' ProgramData\UPLINKO\RetailOS, or <place>\Retail OS
 * Data). A saved path to one of those follows the data when it moves — to another drive, or off C: — instead of quietly
 * making the old folder again and backing up into it.
 */
const OWN_BACKUPS = /[\\/](uplinko[\\/]retailos|retail os data)[\\/]backups[\\/]?$/i;

export function backupSettings(raw: any): BackupSettings {
  // nothing saved yet: the defaults mean what they say (on the shop's PC, backups are on from the first day)
  if (!raw) return { ...DEFAULT_BACKUP, removable: { ...DEFAULT_BACKUP.removable }, remote: { ...DEFAULT_BACKUP.remote } };
  const s = raw;
  const r = s.removable || {};
  const m = s.remote || {};
  return {
    enabled: !!s.enabled,
    at: /^\d{2}:\d{2}$/.test(s.at || '') ? s.at : DEFAULT_BACKUP.at,
    local_dir: !s.local_dir || (DESKTOP && OWN_BACKUPS.test(s.local_dir)) ? DEFAULT_BACKUP.local_dir : s.local_dir,
    keep_local: Math.max(0, Number(s.keep_local) || 0),
    removable: {
      enabled: r.enabled === undefined ? DEFAULT_BACKUP.removable.enabled : !!r.enabled,
      marker: (r.marker || DEFAULT_BACKUP.removable.marker).replace(/[/\\]/g, ''),
      roots: Array.isArray(r.roots) && r.roots.length ? r.roots : driveRoots(),
      keep: Math.max(0, Number(r.keep) || 0),
    },
    remote: {
      kind: m.kind === 'webdav' ? 'webdav' : 'none',
      url: (m.url || '').trim().replace(/\/+$/, ''),
      user: (m.user || '').trim(),
      password: m.password || '',
      dir: (m.dir || DEFAULT_BACKUP.remote.dir).replace(/^\/+|\/+$/g, ''),
      keep: Math.max(0, Number(m.keep) || 0),
      ca_cert: (m.ca_cert || '').trim(),
      pin: (m.pin || '').trim(),
    },
    encrypt: !!s.encrypt,
    passphrase: s.passphrase || '',
  };
}

/** What a screen may see: everything except the two secrets, which are reported only as present or not. */
export function publicBackupSettings(s: BackupSettings) {
  return {
    ...s,
    passphrase: undefined,
    has_passphrase: !!s.passphrase,
    remote: { ...s.remote, password: undefined, has_password: !!s.remote.password },
  };
}

/* ------------------------------------------------------------------ running one */

// 20260926-031500 — the date and the time, and nothing of the milliseconds that follow them
/**
 * A backup's name is its time on the shop's clock (Egypt), the way the owner reads it in the folder: a backup taken at 06:38 is not
 * named 04:38 (UTC). BACKUP_TIMEZONE changes the clock for a platform elsewhere.
 */
export function stamp(at = new Date(), timeZone = process.env.BACKUP_TIMEZONE || 'Africa/Cairo'): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(at);
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  return `${p.year}${p.month}${p.day}-${p.hour}${p.minute}${p.second}`;
}

function run(cmd: string, args: string[], opts: { env?: any; stdin?: string; cwd?: string } = {}): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { env: { ...process.env, ...(opts.env || {}) }, cwd: opts.cwd });
    let out = ''; let err = '';
    p.stdout.on('data', (d) => { out += d.toString(); });
    p.stderr.on('data', (d) => { err += d.toString(); });
    if (opts.stdin !== undefined) { p.stdin.write(opts.stdin); p.stdin.end(); }
    p.on('close', (code) => resolve({ code: code ?? 1, out, err }));
    p.on('error', (e) => resolve({ code: 1, out, err: String(e) }));
  });
}

const sha256 = (file: string) => new Promise<string>((resolve, reject) => {
  const h = createHash('sha256');
  fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
});

/**
 * AES-256-GCM over the whole file: a magic header, the salt and the IV, the ciphertext, then the tag.
 *
 * The three pieces are assembled one after another rather than woven into one stream. Writing a tag that
 * only exists after the last byte has gone through, into a sink that something else is still piping into,
 * is the kind of thing that works in a test and then hands somebody a backup that will not open — so the
 * ciphertext gets its own file first, and the parts are joined once there is nothing left in flight.
 */
async function encryptFile(src: string, dst: string, passphrase: string): Promise<void> {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = scryptSync(passphrase, salt, 32);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = `${dst}.part`;
  try {
    await pipeline(fs.createReadStream(src), cipher, fs.createWriteStream(body));
    const tag = cipher.getAuthTag();
    fs.writeFileSync(dst, Buffer.concat([Buffer.from('UPLKBK1'), salt, iv]));
    await pipeline(fs.createReadStream(body), fs.createWriteStream(dst, { flags: 'a' }));
    fs.appendFileSync(dst, tag);
  } finally {
    try { fs.unlinkSync(body); } catch { /* it may never have been made */ }
  }
}

/** The other direction, used by a test restore and by the restore instructions in the docs. */
export async function decryptFile(src: string, dst: string, passphrase: string): Promise<void> {
  const size = fs.statSync(src).size;
  if (size < 35 + 16) throw new Error('that file is too small to be one of ours');
  const fd = fs.openSync(src, 'r');
  const head = Buffer.alloc(35);
  const tag = Buffer.alloc(16);
  try {
    fs.readSync(fd, head, 0, 35, 0);
    fs.readSync(fd, tag, 0, 16, size - 16);
  } finally { fs.closeSync(fd); }
  if (head.subarray(0, 7).toString() !== 'UPLKBK1') throw new Error('that file is not one of ours');
  const key = scryptSync(passphrase, Buffer.from(head.subarray(7, 23)), 32);
  const dec = createDecipheriv('aes-256-gcm', key, Buffer.from(head.subarray(23, 35)));
  dec.setAuthTag(tag);
  // `end` is inclusive, so the last byte of ciphertext is the one before the tag begins
  await pipeline(fs.createReadStream(src, { start: 35, end: size - 17 }), dec, fs.createWriteStream(dst));
}

/** How many files a folder holds, all the way down — what `find -type f | wc -l` said, on any system. */
function countFiles(dir: string): number {
  let n = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) n += e.isDirectory() ? countFiles(path.join(dir, e.name)) : e.isFile() ? 1 : 0;
  return n;
}

/** Where a removable drive actually is right now: the one carrying the shop's own marker file. */
export function findRemovable(s: BackupSettings): string | null {
  for (const root of s.removable.roots) {
    let candidates: string[];
    try {
      if (!fs.existsSync(root)) continue;
      // a Windows drive letter is the drive itself; a Linux root holds the drive one level under it (mounted by label)
      candidates = WIN ? [root] : [root, ...fs.readdirSync(root).map((d) => path.join(root, d))];
    } catch { continue; /* an empty card reader answers with an error, not with nothing */ }
    for (const dir of candidates) {
      try {
        if (fs.statSync(dir).isDirectory() && fs.existsSync(path.join(dir, s.removable.marker))) return dir;
      } catch { /* a mount point that vanished between the listing and the look is simply not there */ }
    }
  }
  return null;
}

/**
 * A shop that runs its own Nextcloud almost always signed its certificate itself, and curl is right to
 * refuse it — an upload that silently stops checking who it is talking to is worse than one that fails.
 * So the answer is to hand curl the certificate that *did* sign it. The file lives only as long as the
 * command does, and it is a public certificate, not a secret.
 */
function caArgs(s: BackupSettings): { args: string[]; done: () => void } {
  const pem = s.remote.ca_cert;
  const args: string[] = [];
  let f = '';
  if (pem) {
    f = path.join(os.tmpdir(), `ros-ca-${randomBytes(6).toString('hex')}.pem`);
    fs.writeFileSync(f, pem.endsWith('\n') ? pem : `${pem}\n`, { mode: 0o600 });
    args.push('--cacert', f);
  }
  // A pinned key is a stricter promise than a name, not a looser one: the upload goes ahead only if the
  // server holds exactly this key. It is the answer for a certificate whose name does not fit — a homelab
  // wildcard like *.uplink, which a browser accepts and every serious client refuses — and it is why the
  // name check is stood down only when a pin has taken its place.
  if (s.remote.pin) args.push('--pinnedpubkey', s.remote.pin, '--insecure');
  return { args, done: () => { if (f) { try { fs.unlinkSync(f); } catch { /* already gone */ } } } };
}

/**
 * What key the server is holding right now. Offered to the screen after a certificate failure so the owner
 * can look at it and decide to pin it — deciding is the point, which is why nothing pins it automatically.
 */
export async function serverPin(url: string): Promise<string | null> {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'https:') return null;
  return new Promise((resolve) => {
    const done = (v: string | null) => { try { sock.destroy(); } catch { /* already closed */ } resolve(v); };
    const sock = tls.connect({ host: u.hostname, port: Number(u.port) || 443, servername: u.hostname, rejectUnauthorized: false }, () => {
      const c: any = sock.getPeerCertificate();
      done(c && c.pubkey ? `sha256//${createHash('sha256').update(c.pubkey).digest('base64')}` : null);
    });
    sock.setTimeout(10000, () => done(null));
    sock.on('error', () => done(null));
  });
}

async function putWebdav(s: BackupSettings, file: string, name: string): Promise<string> {
  const base = `${s.remote.url}/${s.remote.dir}`.replace(/\/+$/, '');
  const ca = caArgs(s);
  try {
    // the folder may not exist yet; MKCOL on an existing one answers 405, which is not a failure
    await run('curl', ['-sS', '--fail-with-body', '--connect-timeout', '10', '--max-time', '60', ...ca.args, '-X', 'MKCOL', base, '--config', '-'], { stdin: `user = "${s.remote.user}:${s.remote.password}"\n` });
    const url = `${base}/${name}`;
    const r = await run('curl', ['-sS', '--fail-with-body', '--connect-timeout', '10', '--max-time', '1800', ...ca.args, '-T', file, url, '--config', '-'], { stdin: `user = "${s.remote.user}:${s.remote.password}"\n` });
    if (r.code !== 0) throw new Error(`the server refused the upload: ${(r.err || r.out).slice(0, 200)}`);
    return url;
  } finally { ca.done(); }
}

async function listWebdav(s: BackupSettings): Promise<string[]> {
  const base = `${s.remote.url}/${s.remote.dir}`.replace(/\/+$/, '');
  const ca = caArgs(s);
  try {
    const r = await run('curl', ['-sS', '--connect-timeout', '10', '--max-time', '60', ...ca.args, '-X', 'PROPFIND', '-H', 'Depth: 1', base, '--config', '-'], { stdin: `user = "${s.remote.user}:${s.remote.password}"\n` });
    return [...r.out.matchAll(/<d:href>([^<]*retail-os-[^<]+)<\/d:href>/gi)].map((m) => decodeURIComponent(m[1]));
  } finally { ca.done(); }
}

/**
 * Knock on the door before trusting it with anything. A WebDAV server that is happy answers 207; 401 means
 * the name or the app password is wrong; a curl exit of 60 means the certificate could not be verified, which
 * is a different problem with a different fix, and saying so saves an hour of guessing.
 */
export async function testWebdav(s: BackupSettings): Promise<{ ok: boolean; status?: number; error?: string; error_ar?: string; seen_pin?: string | null }> {
  if (s.remote.kind !== 'webdav' || !s.remote.url) return { ok: false, error: 'No WebDAV address is set', error_ar: 'مفيش عنوان WebDAV متكتب' };
  if (!s.remote.password) return { ok: false, error: 'No app password is saved', error_ar: 'مفيش كلمة مرور محفوظة — اكتبها واحفظ الأول' };
  const ca = caArgs(s);
  try {
    const r = await run('curl', ['-sS', '-o', os.devNull, '-w', '%{http_code}', '--connect-timeout', '10', '--max-time', '30', ...ca.args,
      '-X', 'PROPFIND', '-H', 'Depth: 0', s.remote.url, '--config', '-'], { stdin: `user = "${s.remote.user}:${s.remote.password}"\n` });
    const status = Number(r.out.trim()) || 0;
    if (r.code === 90) return { ok: false, error: 'The server is not holding the key you pinned', error_ar: 'مفتاح السيرفر مش هو اللي مثبّت هنا — يا إما الشهادة اتغيّرت، يا إما ده مش نفس السيرفر', seen_pin: await serverPin(s.remote.url) };
    if (r.code === 60 || r.code === 51) {
      return {
        ok: false,
        error: 'The certificate could not be verified',
        error_ar: 'الشهادة مش موثوقة — الصق شهادة الـ CA، أو ثبّت مفتاح السيرفر نفسه',
        seen_pin: await serverPin(s.remote.url),
      };
    }
    if (r.code !== 0) return { ok: false, status, error: (r.err || 'curl failed').slice(0, 200), error_ar: 'مافيش وصول للسيرفر — اتأكد من العنوان' };
    if (status === 401) return { ok: false, status, error: 'The server refused the credentials', error_ar: 'الاسم أو كلمة مرور التطبيق غلط' };
    if (status === 404) return { ok: false, status, error: 'That address is not a WebDAV folder', error_ar: 'العنوان ده مش مجلد WebDAV — راجع آخر جزء فيه (اسم المستخدم)' };
    if (status >= 200 && status < 300) return { ok: true, status };
    return { ok: false, status, error: `The server answered ${status}`, error_ar: `السيرفر رد بـ ${status}` };
  } finally { ca.done(); }
}

/** Keeps the newest `keep` files and removes the rest. Zero means keep everything, and that is the default. */
function prune(dir: string, keep: number): number {
  if (!keep || !fs.existsSync(dir)) return 0;
  const files = fs.readdirSync(dir).filter((f) => f.startsWith('retail-os-')).sort().reverse();
  let gone = 0;
  for (const f of files.slice(keep)) { try { fs.unlinkSync(path.join(dir, f)); gone++; } catch { /* already gone */ } }
  return gone;
}

export type BackupResult = { id: string; code: string; status: 'ok' | 'failed'; file: string | null; size: number; destinations: any[]; error?: string };

/**
 * One run, start to finish. Nothing here throws at the caller: a backup that failed is a row saying so,
 * because a scheduler that crashes is a scheduler that stops running.
 */
export async function runBackup(opts: { trigger?: 'schedule' | 'manual' | 'deploy'; by?: string | null } = {}): Promise<BackupResult> {
  const raw = (await pone<any>(`SELECT value FROM platform_settings WHERE key='backup'`))?.value;
  const s = backupSettings(raw);
  // the name is the timestamp, which reads well in a folder — and carries a suffix only when two runs land
  // in the same second, which a manual run right after a scheduled one really does
  let code = `retail-os-${stamp()}`;
  let row: any = null;
  for (let attempt = 0; attempt < 5 && !row; attempt++) {
    if (attempt) code = `retail-os-${stamp()}-${randomBytes(2).toString('hex')}`;
    row = await pone<any>(`INSERT INTO backups(code, trigger, status, version, created_by) VALUES ($1,$2,'running',$3,$4)
                           ON CONFLICT (code) DO NOTHING RETURNING id`, [code, opts.trigger || 'manual', VERSION, opts.by ?? null]);
  }
  if (!row) throw new Error('could not name this backup');
  const id = row.id as string;
  const destinations: any[] = [];
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ros-backup-'));
  let final: string | null = null;

  const finish = async (status: 'ok' | 'failed', extra: any = {}) => {
    await pq(`UPDATE backups SET status=$2, finished_at=now(), size_bytes=$3, sha256=$4, encrypted=$5, tables=$6, media_files=$7, error=$8, destinations=$9 WHERE id=$1`,
      [id, status, extra.size || 0, extra.sha || null, !!extra.encrypted, extra.tables || 0, extra.media || 0, extra.error ?? null, JSON.stringify(destinations)]);
    await platformAudit({ actor: { type: 'platform', id: opts.by ?? null, label: 'backup' }, action: status === 'ok' ? 'backup.ok' : 'backup.failed', target: { type: 'backup', id, label: code }, after: { destinations, error: extra.error ?? null } }).catch(() => undefined);
  };

  try {
    // 1) the database, in the format pg_restore understands, read with the platform's own bypass
    const dump = path.join(work, 'db.dump');
    const d = await run('pg_dump', ['--enable-row-security', '-Fc', '-f', dump, config.databaseUrl], { env: { PGOPTIONS: '-c app.bypass_rls=on' } });
    if (d.code !== 0) throw new Error(`pg_dump: ${(d.err || d.out).slice(0, 300)}`);
    const listed = await run('pg_restore', ['-l', dump]);
    if (listed.code !== 0) throw new Error(`pg_restore could not read the dump back: ${(listed.err || listed.out).slice(0, 300)}`);
    const tables = (listed.out.match(/TABLE DATA/g) || []).length;
    if (tables < 20) throw new Error(`the dump only carries ${tables} tables — something is wrong with it (${(listed.err || '').slice(0, 200)})`);

    // 2) the photos, which are the only thing here a dump does not hold
    let media = 0;
    const mediaTar = path.join(work, 'media.tar.gz');
    if (fs.existsSync(config.mediaDir)) {
      const t = await run('tar', ['-czf', mediaTar, '-C', config.mediaDir, '.']);
      if (t.code !== 0) throw new Error(`tar: ${t.err.slice(0, 200)}`);
      media = countFiles(config.mediaDir);
    } else {
      fs.writeFileSync(mediaTar, '');
    }

    // 3) one file, with a note inside saying what it is and what made it
    fs.writeFileSync(path.join(work, 'manifest.json'), JSON.stringify({
      code, version: VERSION, at: new Date().toISOString(), tables, media_files: media,
      database: config.databaseUrl.replace(/\/\/[^@]*@/, '//***@'),
    }, null, 2));
    const bundle = path.join(work, `${code}.tar`);
    const tb = await run('tar', ['-cf', bundle, '-C', work, 'db.dump', 'media.tar.gz', 'manifest.json']);
    if (tb.code !== 0) throw new Error(`tar: ${tb.err.slice(0, 200)}`);

    let name = `${code}.tar`;
    final = bundle;
    if (s.encrypt && s.passphrase) {
      const enc = path.join(work, `${code}.tar.enc`);
      await encryptFile(bundle, enc, s.passphrase);
      fs.unlinkSync(bundle);
      final = enc; name = `${code}.tar.enc`;
    }
    const size = fs.statSync(final).size;
    const sha = await sha256(final);

    // 4) the disk it was made on — always, and first, because it is the one that will be restored from.
    //    The owner may have pointed this at a flash drive or a second disk; when that is not there today, the copy goes to the
    //    program's own folder instead and says so, because a night with no backup is worse than a backup in the wrong place.
    const local = (dir: string): string => {
      if (!safeDir(dir)) throw new Error(`«${dir}» مش مكان صالح للنسخ`);
      fs.mkdirSync(dir, { recursive: true });
      const at = path.join(dir, name);
      fs.copyFileSync(final!, at);
      try { fs.chmodSync(at, 0o600); } catch { /* a FAT flash drive has no modes */ }
      return at;
    };
    try {
      const at = local(s.local_dir);
      const pruned = prune(s.local_dir, s.keep_local);
      destinations.push({ kind: 'local', ok: true, at: new Date().toISOString(), path: at, pruned });
    } catch (e: any) {
      const error = String(e.message || e).slice(0, 200);
      // the shop's own PC only: on a server the path was set on purpose by somebody who wants to hear when it fails
      if (DESKTOP && s.local_dir !== config.backupDir) {
        try {
          const at = local(config.backupDir);
          destinations.push({ kind: 'local', ok: true, at: new Date().toISOString(), path: at, pruned: 0, fallback: true, wanted: s.local_dir, error });
        } catch (e2: any) {
          destinations.push({ kind: 'local', ok: false, at: new Date().toISOString(), error: `${error}؛ ${String(e2.message || e2).slice(0, 120)}` });
        }
      } else {
        destinations.push({ kind: 'local', ok: false, at: new Date().toISOString(), error });
      }
    }

    // 5) whatever drive is plugged in and carries our marker
    if (s.removable.enabled) {
      const drive = findRemovable(s);
      if (!drive) {
        destinations.push({ kind: 'removable', ok: false, at: new Date().toISOString(), error: 'مفيش فلاشة أو هارد متركّب عليه علامة النسخ' });
      } else {
        try {
          const at = path.join(drive, name);
          fs.copyFileSync(final, at);
          const pruned = prune(drive, s.removable.keep);
          destinations.push({ kind: 'removable', ok: true, at: new Date().toISOString(), path: at, pruned });
        } catch (e: any) {
          destinations.push({ kind: 'removable', ok: false, at: new Date().toISOString(), error: String(e.message || e).slice(0, 200) });
        }
      }
    }

    // 6) somewhere else entirely
    if (s.remote.kind === 'webdav' && s.remote.url && s.remote.user) {
      try {
        const url = await putWebdav(s, final, name);
        let pruned = 0;
        if (s.remote.keep) {
          const there = (await listWebdav(s)).sort().reverse();
          for (const href of there.slice(s.remote.keep)) {
            const one = `${s.remote.url.replace(/\/remote\.php.*$/, '')}${href}`;
            const dca = caArgs(s);
            const r = await run('curl', ['-sS', '--connect-timeout', '10', '--max-time', '60', ...dca.args, '-X', 'DELETE', one, '--config', '-'], { stdin: `user = "${s.remote.user}:${s.remote.password}"\n` }).finally(() => dca.done());
            if (r.code === 0) pruned++;
          }
        }
        destinations.push({ kind: 'webdav', ok: true, at: new Date().toISOString(), url, pruned });
      } catch (e: any) {
        destinations.push({ kind: 'webdav', ok: false, at: new Date().toISOString(), error: String(e.message || e).slice(0, 200) });
      }
    }

    const anywhere = destinations.some((x) => x.ok);
    await finish(anywhere ? 'ok' : 'failed', { size, sha, encrypted: s.encrypt && !!s.passphrase, tables, media, error: anywhere ? null : 'مفيش ولا وجهة قبلت النسخة' });
    return { id, code, status: anywhere ? 'ok' : 'failed', file: destinations.find((x) => x.kind === 'local' && x.ok)?.path ?? null, size, destinations };
  } catch (e: any) {
    const error = String(e?.message || e).slice(0, 400);
    await finish('failed', { error });
    return { id, code, status: 'failed', file: null, size: 0, destinations, error };
  } finally {
    try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* the temp folder goes with the container anyway */ }
  }
}

/* ------------------------------------------------------------------ proving one */

/**
 * Restores a copy into a scratch database and counts what came back. This is the only thing that turns
 * "a file exists" into "we can come back from this".
 */
export async function verifyBackup(id: string): Promise<{ ok: boolean; tables: number; rows: number; into?: string; error?: string }> {
  const b = await pone<any>(`SELECT * FROM backups WHERE id=$1`, [id]);
  if (!b) throw new Error('not found');
  const local = (b.destinations || []).find((x: any) => x.kind === 'local' && x.ok && x.path);
  if (!local) throw new Error('مفيش نسخة على القرص المحلي نجرّبها');
  const raw = (await pone<any>(`SELECT value FROM platform_settings WHERE key='backup'`))?.value;
  const s = backupSettings(raw);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ros-verify-'));
  const scratch = `ros_verify_${Date.now().toString(36)}`;
  const admin = config.databaseUrl.replace(/\/[^/?]+(\?|$)/, '/postgres$1');
  const target = config.databaseUrl.replace(/\/[^/?]+(\?|$)/, `/${scratch}$1`);
  const out: any = { ok: false, tables: 0, rows: 0, into: '' };
  try {
    let file = local.path as string;
    if (b.encrypted) {
      if (!s.passphrase) throw new Error('النسخة مشفّرة والكلمة السرية مش متسجلة');
      const plain = path.join(work, 'plain.tar');
      await decryptFile(file, plain, s.passphrase);
      file = plain;
    }
    const un = await run('tar', ['-xf', file, '-C', work]);
    if (un.code !== 0) throw new Error(`the file will not open: ${un.err.slice(0, 200)}`);

    /**
     * Where to put the copy while we look at it. Making a database of our own is cleanest and needs the role
     * to be allowed to; a deployment that keeps a spare database for exactly this is the next best thing;
     * and a deployment with neither still gets the file opened, decrypted and listed, which is worth
     * something — it is just not the same claim, and the screen says which one was made.
     */
    let into = target;
    const mk = await run('psql', [admin, '-v', 'ON_ERROR_STOP=1', '-c', `CREATE DATABASE ${scratch}`]);
    if (mk.code !== 0 && config.verifyDatabaseUrl) {
      into = config.verifyDatabaseUrl;
      const wipe = await run('psql', [into, '-v', 'ON_ERROR_STOP=1', '-c', 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;']);
      if (wipe.code !== 0) throw new Error(`the spare database will not clear: ${wipe.err.slice(0, 200)}`);
      out.into = 'spare';
    } else if (mk.code !== 0) {
      // no room to restore into: prove what can be proved — the file opens, decrypts and carries a dump
      const listed = await run('pg_restore', ['-l', path.join(work, 'db.dump')]);
      out.tables = (listed.out.match(/TABLE DATA/g) || []).length;
      out.ok = out.tables >= 20;
      out.into = 'file-only';
      out.error = out.ok
        ? 'الملف اتفتح واتقرا، بس التجربة الكاملة محتاجة صلاحية إنشاء قاعدة مؤقتة (CREATEDB) أو قاعدة احتياطية للتجربة'
        : `الملف مابيقراش: ${listed.err.slice(0, 160)}`;
      await pq(`UPDATE backups SET verified=$2 WHERE id=$1`, [id, JSON.stringify({ at: new Date().toISOString(), ...out })]);
      return out;
    }
    out.into = out.into || 'scratch';
    const rs = await run('pg_restore', ['--no-owner', '--no-privileges', '-d', into, path.join(work, 'db.dump')]);
    // pg_restore warns about roles and extensions it cannot own; what matters is what actually landed
    const counted = await run('psql', [into, '-Atc', `SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'`]);
    out.tables = Number(counted.out.trim()) || 0;
    const rowsq = await run('psql', [into, '-Atc', `SELECT coalesce(sum(n_live_tup),0) FROM pg_stat_user_tables`]);
    out.rows = Number(rowsq.out.trim()) || 0;
    out.ok = out.tables >= 20;
    if (!out.ok) out.error = `الاسترجاع طلّع ${out.tables} جدول بس${rs.code !== 0 ? ` — ${rs.err.slice(0, 160)}` : ''}`;
  } catch (e: any) {
    out.error = String(e?.message || e).slice(0, 300);
  } finally {
    await run('psql', [admin, '-c', `DROP DATABASE IF EXISTS ${scratch}`]);
    try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* nothing to do about it */ }
  }
  await pq(`UPDATE backups SET verified=$2 WHERE id=$1`, [id, JSON.stringify({ at: new Date().toISOString(), ...out })]);
  await platformAudit({ actor: { type: 'platform', id: null, label: 'backup' }, action: 'backup.verified', target: { type: 'backup', id, label: b.code }, after: out }).catch(() => undefined);
  return out;
}

/* ------------------------------------------------------------------ the clock */

let lastRunDay = '';

/** Runs at most once a day, at the minute the owner asked for, on the machine's own clock. */
export async function backupTick(): Promise<void> {
  const raw = (await pone<any>(`SELECT value FROM platform_settings WHERE key='backup'`))?.value;
  const s = backupSettings(raw);
  if (!s.enabled) return;
  const now = new Date();
  // the machine's own day, not the UTC one: with the hour set to 01:00 in a +03 timezone those are two
  // different dates, and a backup that runs twice on one day while skipping the next is not a schedule
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const [hh, mm] = s.at.split(':').map(Number);
  const due = now.getHours() > hh || (now.getHours() === hh && now.getMinutes() >= mm);
  if (!due || lastRunDay === day) return;
  // the day is marked before the work starts, so a slow backup is never started twice
  lastRunDay = day;
  const midnight = new Date(now); midnight.setHours(0, 0, 0, 0);
  const already = await pone<any>(`SELECT id FROM backups WHERE trigger='schedule' AND started_at >= $1`, [midnight]);
  if (already) return;
  await runBackup({ trigger: 'schedule' });
}

/** What /health says about it, so anything watching the box can see a backup that stopped happening. */
export async function backupHealth(): Promise<{ enabled: boolean; last: string | null; ok: boolean | null; age_hours: number | null }> {
  const raw = (await pone<any>(`SELECT value FROM platform_settings WHERE key='backup'`).catch(() => null))?.value;
  const s = backupSettings(raw);
  const last = await pone<any>(`SELECT status, finished_at FROM backups WHERE status <> 'running' ORDER BY started_at DESC LIMIT 1`).catch(() => null);
  const age = last?.finished_at ? Math.round((Date.now() - new Date(last.finished_at).getTime()) / 36e5) : null;
  return { enabled: s.enabled, last: last?.finished_at ?? null, ok: last ? last.status === 'ok' : null, age_hours: age };
}
