import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config';
import { safeDir } from './backup';

/**
 * Where a backup may go on the shop's own PC: the drives it has, and whether a folder on one of them is a place we can write.
 *
 * The owner picks a drive and a folder from the settings screen (a browser cannot hand a folder path over, so the PC lists
 * its drives instead). A flash drive is named for what it is, because the whole point is a copy that leaves the box.
 */
export type Drive = {
  root: string;             // C:\  (or / and the mounts, off Windows)
  label: string;            // the volume's own name, if it has one
  kind: 'fixed' | 'removable' | 'network' | 'other';
  free: number | null;
  total: number | null;
  /** Carries the backup marker, so every backup is also copied here when it is plugged in. */
  marked: boolean;
  /** The drive Windows itself is on. */
  system: boolean;
};

const WIN = process.platform === 'win32';
const KIND: Record<number, Drive['kind']> = { 2: 'removable', 3: 'fixed', 4: 'network' };

function space(root: string): { free: number | null; total: number | null } {
  try { const st = fs.statfsSync(root); return { free: Number(st.bsize) * Number(st.bavail), total: Number(st.bsize) * Number(st.blocks) }; } catch { return { free: null, total: null }; }
}

/** Windows knows what each drive is; asked once per screen, with a short leash. */
function windowsDrives(): Promise<{ id: string; type: number; name: string; free: number | null; total: number | null }[] | null> {
  return new Promise((resolve) => {
    const script = 'Get-CimInstance Win32_LogicalDisk | Select-Object DeviceID,DriveType,VolumeName,FreeSpace,Size | ConvertTo-Json -Compress';
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 8000, windowsHide: true, maxBuffer: 1 << 20 }, (err, out) => {
      if (err) return resolve(null);
      try {
        const j = JSON.parse(String(out).trim() || '[]');
        const list = Array.isArray(j) ? j : [j];
        resolve(list.filter((d: any) => d && typeof d.DeviceID === 'string').map((d: any) => ({
          id: d.DeviceID, type: Number(d.DriveType) || 0, name: String(d.VolumeName || ''),
          free: d.FreeSpace == null ? null : Number(d.FreeSpace), total: d.Size == null ? null : Number(d.Size),
        })));
      } catch { resolve(null); }
    });
  });
}

let lister: ((marker: string) => Promise<Drive[]>) | null = null;
/** Tests put a pretend PC here. */
export function setDriveLister(fn: ((marker: string) => Promise<Drive[]>) | null) { lister = fn; }

export async function listDrives(marker: string): Promise<Drive[]> {
  if (lister) return lister(marker);
  const marked = (root: string) => { try { return fs.existsSync(path.join(root, marker)); } catch { return false; } };
  if (WIN) {
    const sys = (process.env.SystemDrive || 'C:').toUpperCase();
    const known = await windowsDrives();
    if (known) {
      return known
        .filter((d) => d.type !== 5 && d.total !== null) // not an empty CD slot
        .map((d) => ({ root: `${d.id}\\`, label: d.name, kind: KIND[d.type] || 'other', free: d.free, total: d.total, marked: marked(`${d.id}\\`), system: d.id.toUpperCase() === sys }))
        .sort((a, b) => a.root.localeCompare(b.root));
    }
    // PowerShell is not answering: the letters that exist, with no names
    const out: Drive[] = [];
    for (const l of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
      const root = `${l}:\\`;
      try { if (!fs.existsSync(root)) continue; } catch { continue; }
      out.push({ root, label: '', kind: `${l}:` === sys ? 'fixed' : 'other', ...space(root), marked: marked(root), system: `${l}:` === sys });
    }
    return out;
  }
  // off Windows (the server edition does not show this screen; the tests do): the root, and whatever is mounted as removable
  const out: Drive[] = [{ root: '/', label: '', kind: 'fixed', ...space('/'), marked: marked('/'), system: true }];
  for (const base of ['/media', '/run/media', '/mnt']) {
    let names: string[] = [];
    try { names = fs.readdirSync(base); } catch { continue; }
    for (const n of names) {
      const root = path.join(base, n);
      try { if (!fs.statSync(root).isDirectory()) continue; } catch { continue; }
      out.push({ root, label: n, kind: 'removable', ...space(root), marked: marked(root), system: false });
    }
  }
  return out;
}

const norm = (p: string) => path.resolve(p).replace(/[\\/]+$/, '').toLowerCase();
const inside = (dir: string, parent: string) => { const d = norm(dir), p = norm(parent); return d === p || d.startsWith(p + path.sep); };

/**
 * A folder the backups may live in, or why not — in the owner's words. A backup inside the photos would be swallowed by the next
 * backup; one inside the program or the database would go with them; one under Windows is nobody's business.
 */
export function placeProblem(dir: string): string | null {
  if (!safeDir(dir)) return WIN ? 'اكتب مكان كامل، زي D:\\UPLINKO Backups، ومش جوه مجلد Windows.' : 'اكتب مكان كامل يبدأ بـ /';
  const data = path.dirname(config.backupDir);
  if (inside(dir, config.mediaDir)) return 'ده مجلد صور النظام. النسخة فيه هتتنسخ جوه النسخة اللي بعدها.';
  if (inside(dir, path.join(data, 'pgdata'))) return 'ده مجلد قاعدة البيانات نفسها. مينفعش النسخة تبقى جواه.';
  if (WIN && inside(dir, path.resolve(process.cwd(), '..'))) return 'ده مجلد البرنامج نفسه. لو البرنامج اتشال، النسخة بتروح معاه.';
  return null;
}

/** Can we write there, now? The folder is made if it is missing; a file is written and removed. */
export function tryPlace(dir: string): { ok: true; free: number | null; total: number | null } | { ok: false; error_ar: string } {
  const why = placeProblem(dir);
  if (why) return { ok: false, error_ar: why };
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.uplinko-write-test-${process.pid}`);
    fs.writeFileSync(probe, 'ok');
    fs.rmSync(probe, { force: true });
    return { ok: true, ...space(dir) };
  } catch (e: any) {
    const code = String(e?.code || '');
    if (code === 'ENOENT' || code === 'ENODEV') return { ok: false, error_ar: 'المكان ده مش موجود دلوقتي. لو فلاشة أو هارد خارجي، اتأكد إنه متركّب.' };
    if (code === 'EACCES' || code === 'EPERM') return { ok: false, error_ar: 'ويندوز مش سامح بالكتابة في المكان ده. اختار مجلد تاني.' };
    if (code === 'EROFS') return { ok: false, error_ar: 'المكان ده للقراءة بس، مش بيتكتب فيه.' };
    return { ok: false, error_ar: `مقدرناش نكتب في المكان ده: ${String(e?.message || e).slice(0, 120)}` };
  }
}

/** The folder a drive and a folder name make: `D:\` + `UPLINKO Backups`. */
export function placeFor(root: string, folder: string): string {
  const f = (folder || '').trim().replace(/[\\/]+$/, '');
  return f ? path.join(root, f) : root;
}
