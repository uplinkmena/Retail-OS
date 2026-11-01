import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream';
import zlib from 'node:zlib';

/**
 * The update file: one file that moves a Windows copy of UPLINKO Retail OS to a newer version. It is the same file whether it
 * comes down from UPLINKO Control or arrives on a flash drive or over WhatsApp, and it is checked the same way either way:
 *
 *   UPLINKO-UPDATE/1\n
 *   {the manifest, one line of JSON}\n
 *   sig:<kid>:<base64 Ed25519 signature over the two lines above>\n
 *   <payload: gzip of the entries>
 *
 * The manifest carries the payload's SHA-256 and size, so the signature covers every byte of the file. An entry is a folder or a
 * file of the program itself — the `app` folder (server, web app, migrations, node_modules) and, when it changed, the window
 * (`launcher/UPLINKO.exe`). No name in a package can point anywhere else, and nothing is believed before the signature is.
 *
 * Only node's own modules are used here: the updater runs this file with the program's node.exe while the program is stopped.
 */
export const MAGIC = 'UPLINKO-UPDATE/1';
export const PRODUCT = 'retail-os';
export const EXT = '.uplinko';
const HEADER_MAX = 256 * 1024;
const NAME_MAX = 400;
const FILE_MAX = 512 * 1024 * 1024;
const UNPACKED_MAX = 3 * 1024 * 1024 * 1024;
const FILES_MAX = 250_000;
export const VERSION_RE = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;

export type Manifest = {
  product: 'retail-os';
  version: string;
  /** The oldest installed version this file can update; anything older needs the full installer. */
  min_from: string;
  built_at: string;
  /** The node.exe it was built for: an update never changes the runtime, so the major version has to match. */
  node: string;
  payload_sha256: string;
  payload_size: number;
  files: number;
  unpacked_size: number;
  /** Whether node_modules travels inside; when not, the installed ones are kept and must be the same set (modules_sha). */
  has_modules: boolean;
  modules_sha: string;
  /** Whether a new window (launcher/UPLINKO.exe) travels inside. */
  launcher: boolean;
  /** What is new, in the owner's words: shown before they press «حدّث». */
  notes: string[];
};

export class UpdateError extends Error {
  constructor(public code: string, message: string, public messageAr: string) { super(message); }
}
const E = {
  format: () => new UpdateError('format', 'not an UPLINKO update file', 'ده مش ملف تحديث UPLINKO.'),
  key: () => new UpdateError('unknown_key', 'not signed with an UPLINKO key', 'الملف ده مش موقّع من UPLINKO، مش هنركّبه.'),
  sig: () => new UpdateError('bad_signature', 'the signature does not match', 'توقيع الملف مش سليم. ممكن يكون اتعدّل، مش هنركّبه.'),
  corrupt: () => new UpdateError('corrupt', 'the file is incomplete or damaged', 'الملف ناقص أو باظ وهو بيتنقل. نزّله تاني.'),
  product: () => new UpdateError('wrong_product', 'this file is for another program', 'الملف ده لبرنامج تاني.'),
  name: (n: string) => new UpdateError('bad_name', `refusing the name ${JSON.stringify(n).slice(0, 120)}`, 'الملف فيه حاجة غلط، مش هنركّبه.'),
};

/** 1 when a is newer than b, -1 when older, 0 when the same. Plain numbers, the way the program is versioned. */
export function cmpVersion(a: string, b: string): number {
  const pa = String(a).split('.').map((x) => parseInt(x, 10) || 0), pb = String(b).split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

/**
 * A name inside a package: relative, forward slashes, under app/ (or the window itself), and nothing Windows would read as
 * something else — no drive, no stream (`:`), no `..`, no device name, no part ending in a dot or a space (Windows drops those,
 * so two different names could land on one file).
 */
const DEVICE = /^(con|prn|aux|nul|com\d|lpt\d|conin\$|conout\$)(\..*)?$/i;
export function safeEntryName(name: string): boolean {
  if (typeof name !== 'string' || !name || name.length > NAME_MAX) return false;
  if (name === 'launcher/UPLINKO.exe') return true;
  if (!name.startsWith('app/')) return false;
  if (/[\\:*?"<>|\x00-\x1f\x7f]/.test(name)) return false;
  return name.split('/').every((p) => p !== '' && p !== '.' && p !== '..' && !/[. ]$/.test(p) && !DEVICE.test(p));
}

function checkManifest(m: any): Manifest {
  const ok = m && typeof m === 'object'
    && typeof m.version === 'string' && VERSION_RE.test(m.version)
    && typeof m.min_from === 'string' && VERSION_RE.test(m.min_from)
    && typeof m.payload_sha256 === 'string' && /^[0-9a-f]{64}$/.test(m.payload_sha256)
    && Number.isSafeInteger(m.payload_size) && m.payload_size > 0
    && Number.isSafeInteger(m.files) && m.files >= 0 && m.files <= FILES_MAX
    && Number.isSafeInteger(m.unpacked_size) && m.unpacked_size >= 0 && m.unpacked_size <= UNPACKED_MAX
    && typeof m.has_modules === 'boolean' && typeof m.launcher === 'boolean'
    && typeof m.modules_sha === 'string' && /^[0-9a-f]{0,64}$/.test(m.modules_sha)
    && typeof m.node === 'string' && /^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(m.node)
    && typeof m.built_at === 'string' && m.built_at.length <= 40
    && Array.isArray(m.notes) && m.notes.length <= 40 && m.notes.every((n: unknown) => typeof n === 'string' && n.length <= 400);
  if (!ok) throw E.format();
  if (m.product !== PRODUCT) throw E.product();
  return m as Manifest;
}

type Header = { manifest: any; signed: Buffer; kid: string; sig: Buffer; payloadOffset: number };
export function readHeader(buf: Buffer): Header {
  const n1 = buf.indexOf(0x0a);
  if (n1 < 0 || buf.subarray(0, n1).toString('latin1') !== MAGIC) throw E.format();
  const n2 = buf.indexOf(0x0a, n1 + 1), n3 = n2 < 0 ? -1 : buf.indexOf(0x0a, n2 + 1);
  if (n3 < 0) throw E.format();
  const m = /^sig:([A-Za-z0-9_-]{1,64}):([A-Za-z0-9+/]{86}==)$/.exec(buf.subarray(n2 + 1, n3).toString('latin1'));
  if (!m) throw E.format();
  let manifest: any;
  try { manifest = JSON.parse(buf.subarray(n1 + 1, n2).toString('utf8')); } catch { throw E.format(); }
  return { manifest, signed: buf.subarray(0, n2), kid: m[1], sig: Buffer.from(m[2], 'base64'), payloadOffset: n3 + 1 };
}

export type Verified = { manifest: Manifest; kid: string; payloadOffset: number; size: number; sha256: string };

/**
 * Is this file a whole, untouched update signed by one of `keys`? The signature first (a forged file is refused before a byte of
 * it is unpacked), then the payload against the hash the signature vouches for. Returns the manifest and the whole file's
 * SHA-256, which is the name UPLINKO Control knows it by.
 */
export async function verifyFile(file: string, keys: Readonly<Record<string, string>>): Promise<Verified> {
  const fh = await fsp.open(file, 'r');
  let h: Header, size: number;
  try {
    size = (await fh.stat()).size;
    const head = Buffer.alloc(Math.min(size, HEADER_MAX));
    await fh.read(head, 0, head.length, 0);
    h = readHeader(head);
  } finally { await fh.close(); }
  const pem = Object.prototype.hasOwnProperty.call(keys, h.kid) ? keys[h.kid] : null;
  if (!pem) throw E.key();
  let good = false;
  try { good = verify(null, h.signed, createPublicKey(pem), h.sig); } catch { good = false; }
  if (!good) throw E.sig();
  const m = checkManifest(h.manifest);
  if (size - h.payloadOffset !== m.payload_size) throw E.corrupt();
  const whole = createHash('sha256'), payload = createHash('sha256');
  let pos = 0;
  await new Promise<void>((resolve, reject) => {
    fs.createReadStream(file).on('data', (d: string | Buffer) => {
      const b = typeof d === 'string' ? Buffer.from(d) : d;
      whole.update(b);
      const from = Math.max(0, h.payloadOffset - pos);
      if (from < b.length) payload.update(from ? b.subarray(from) : b);
      pos += b.length;
    }).on('end', () => resolve()).on('error', reject);
  });
  if (payload.digest('hex') !== m.payload_sha256) throw E.corrupt();
  return { manifest: m, kid: h.kid, payloadOffset: h.payloadOffset, size, sha256: whole.digest('hex') };
}

/** Bytes out of a stream, exactly as many as asked, or some of what is there for copying a file through. */
class ByteReader {
  private it: AsyncIterator<Buffer>;
  private buf: Buffer = Buffer.alloc(0);
  private off = 0;
  private done = false;
  constructor(s: NodeJS.ReadableStream) { this.it = (s as any)[Symbol.asyncIterator](); }
  private async more(): Promise<boolean> {
    if (this.done) return false;
    const r = await this.it.next();
    if (r.done) { this.done = true; return false; }
    const rest = this.buf.subarray(this.off);
    this.buf = rest.length ? Buffer.concat([rest, r.value]) : r.value;
    this.off = 0;
    return true;
  }
  async take(n: number): Promise<Buffer> {
    while (this.buf.length - this.off < n) if (!(await this.more())) throw E.corrupt();
    const out = this.buf.subarray(this.off, this.off + n);
    this.off += n;
    return out;
  }
  async some(max: number): Promise<Buffer> {
    while (this.buf.length - this.off === 0) if (!(await this.more())) throw E.corrupt();
    const n = Math.min(max, this.buf.length - this.off);
    const out = this.buf.subarray(this.off, this.off + n);
    this.off += n;
    return out;
  }
  async atEnd(): Promise<boolean> {
    while (this.buf.length - this.off === 0) if (!(await this.more())) return true;
    return false;
  }
}

/**
 * Unpack a VERIFIED file. `place` says where each entry goes on this PC (or null to skip it); every name has already passed
 * safeEntryName, so the caller only maps the two roots. Sizes are held to the manifest's own limits as it goes.
 */
export async function extract(file: string, payloadOffset: number, place: (name: string) => string | null): Promise<{ files: number; bytes: number }> {
  const gz = zlib.createGunzip();
  pipeline(fs.createReadStream(file, { start: payloadOffset }), gz, () => undefined);
  const rd = new ByteReader(gz);
  let files = 0, bytes = 0;
  for (;;) {
    const t = (await rd.take(1))[0];
    if (t === 0x5a) break; // Z: the end
    if (t !== 0x44 && t !== 0x46) throw E.corrupt(); // D or F
    const nlen = (await rd.take(2)).readUInt16BE(0);
    if (!nlen || nlen > NAME_MAX) throw E.corrupt();
    const name = (await rd.take(nlen)).toString('utf8');
    if (!safeEntryName(name)) throw E.name(name);
    const dest = place(name);
    if (t === 0x44) { if (dest) fs.mkdirSync(dest, { recursive: true }); continue; }
    const size = (await rd.take(4)).readUInt32BE(0);
    files += 1; bytes += size;
    if (size > FILE_MAX || bytes > UNPACKED_MAX || files > FILES_MAX) throw E.corrupt();
    let fd: number | null = null;
    if (dest) { fs.mkdirSync(path.dirname(dest), { recursive: true }); fd = fs.openSync(dest, 'w'); }
    try {
      let left = size;
      while (left > 0) {
        const piece = await rd.some(Math.min(left, 1 << 20));
        if (fd !== null) fs.writeSync(fd, piece);
        left -= piece.length;
      }
    } finally { if (fd !== null) fs.closeSync(fd); }
  }
  if (!(await rd.atEnd())) throw E.corrupt();
  return { files, bytes };
}

export type PackInput = {
  /** The staged `app` folder exactly as the installer would put it. */
  appDir: string;
  launcherExe?: string | null;
  version: string;
  minFrom: string;
  node: string;
  notes: string[];
  withModules: boolean;
  modulesSha: string;
  key: { kid: string; privateKeyPem: string };
  out: string;
  builtAt?: string;
};

const byName = (a: fs.Dirent, b: fs.Dirent) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/**
 * Make an update file from a staged app folder. Used by desktop/build.sh on web01, where the private key lives, and by the tests.
 * `license-keys.pem` never goes in: which licences a copy accepts is decided by the installer it came from, not by an update.
 */
export function pack(i: PackInput): Manifest {
  if (!VERSION_RE.test(i.version) || !VERSION_RE.test(i.minFrom)) throw new Error('version and min_from must look like 1.2.3');
  const parts: Buffer[] = [];
  let files = 0, unpacked = 0;
  const put = (type: 'D' | 'F', name: string, data?: Buffer) => {
    if (!safeEntryName(name)) throw E.name(name);
    const nb = Buffer.from(name, 'utf8');
    const h = Buffer.alloc(3);
    h[0] = type.charCodeAt(0);
    h.writeUInt16BE(nb.length, 1);
    parts.push(h, nb);
    if (type === 'F') {
      const s = Buffer.alloc(4);
      s.writeUInt32BE(data!.length, 0);
      parts.push(s, data!);
      files += 1; unpacked += data!.length;
    }
  };
  const walk = (dir: string, rel: string) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true }).sort(byName)) {
      const r = rel ? `${rel}/${ent.name}` : ent.name;
      if (!i.withModules && r === 'node_modules') continue;
      if (r === 'license-keys.pem' || r === '.modules-sha') continue;
      // npm's command shortcuts (links on the machine that built it): the program never runs them
      if (ent.name === '.bin' && path.basename(dir) === 'node_modules') continue;
      const full = path.join(dir, ent.name);
      if (ent.isSymbolicLink()) throw new Error(`a link cannot travel in an update: ${r}`);
      if (ent.isDirectory()) { put('D', `app/${r}`); walk(full, r); }
      else if (ent.isFile()) put('F', `app/${r}`, fs.readFileSync(full));
    }
  };
  if (!fs.existsSync(path.join(i.appDir, 'dist', 'index.js')) || !fs.existsSync(path.join(i.appDir, 'package.json'))) {
    throw new Error('the app folder has no dist/index.js or package.json');
  }
  walk(i.appDir, '');
  if (i.launcherExe) put('F', 'launcher/UPLINKO.exe', fs.readFileSync(i.launcherExe));
  parts.push(Buffer.from('Z', 'latin1'));
  const payload = zlib.gzipSync(Buffer.concat(parts), { level: 9 });
  const manifest: Manifest = {
    product: PRODUCT, version: i.version, min_from: i.minFrom, built_at: i.builtAt || new Date().toISOString(), node: i.node,
    payload_sha256: createHash('sha256').update(payload).digest('hex'), payload_size: payload.length,
    files, unpacked_size: unpacked, has_modules: i.withModules, modules_sha: i.modulesSha, launcher: !!i.launcherExe,
    notes: i.notes.map((n) => n.trim()).filter(Boolean).slice(0, 40),
  };
  checkManifest(manifest);
  const line = JSON.stringify(manifest);
  const sig = sign(null, Buffer.from(`${MAGIC}\n${line}`, 'utf8'), createPrivateKey(i.key.privateKeyPem));
  const head = Buffer.from(`${MAGIC}\n${line}\nsig:${i.key.kid}:${sig.toString('base64')}\n`, 'utf8');
  fs.writeFileSync(`${i.out}.part`, Buffer.concat([head, payload]));
  fs.renameSync(`${i.out}.part`, i.out);
  return manifest;
}
