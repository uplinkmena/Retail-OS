import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { config, VERSION } from '../config';

/**
 * Settings of Windows itself that keep the shop's system standing. The installer sets them (desktop/setup/install.ps1); a PC that got
 * here through an automatic update gets them on the server's first start, once (a note in the data folder says it is done):
 *   · either service starts again by itself whenever it stops, also when it stops "cleanly" with an error (failure flag),
 *   · the server's service no longer waits on the database's: at boot a database that failed once used to leave the server never
 *     started at all. The server now starts on its own, waits for the database and starts its service itself (startup.ts),
 *   · the people signed in at the PC may start and stop the two services: the window's «حاول تاني» does it, no administrator needed,
 *   · Windows Defender leaves the program's own files and the database's alone: scanning thousands of small files on every start is
 *     what made the program slow to open, and a scan holding a file PostgreSQL is writing can stop the database.
 * The server runs as its Windows service's account (LocalSystem), which may change all of these. Nothing here can stop the server.
 */

export const DB_SERVICE = 'UPLINKO-RetailOS-DB';
export const APP_SERVICE = 'UPLINKO-RetailOS';
const NOTE = 'windows-care-1.txt';
/** Interactive users (the people signed in at this PC): start, stop and ask (sc's own letters). */
const START_STOP = '(A;;RPWPCR;;;IU)';

type Step = [label: string, exe: string, args: string[]];

/** Exactly what runs, for this data folder and this program folder, so it can be checked. */
export function careSteps(dataDir: string, programDir: string | null): Step[] {
  const quote = (p: string) => `'${p.replace(/'/g, "''")}'`;
  const places = [programDir, path.win32.join(dataDir, 'pgdata')].filter((p): p is string => !!p).map(quote).join(',');
  return [
    ['db restarts', 'sc.exe', ['failure', DB_SERVICE, 'reset=', '3600', 'actions=', 'restart/5000/restart/15000/restart/60000']],
    ['db failure flag', 'sc.exe', ['failureflag', DB_SERVICE, '1']],
    ['app failure flag', 'sc.exe', ['failureflag', APP_SERVICE, '1']],
    ['app on its own', 'sc.exe', ['config', APP_SERVICE, 'depend=', '/']],
    ['defender', 'powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', `Add-MpPreference -ExclusionPath ${places} -ErrorAction Stop`]],
  ];
}

/** A service's rights (sc sdshow) with the people signed in at this PC allowed to start and stop it; null when nothing is to change. */
export function withStartStop(sddl: string): string | null {
  const s = sddl.trim();
  if (!s.startsWith('D:')) return null;
  if (/\(A;;[A-Z]*RP[A-Z]*;;;IU\)/.test(s) && /\(A;;[A-Z]*WP[A-Z]*;;;IU\)/.test(s)) return null;
  const i = s.indexOf('S:');
  return i < 0 ? s + START_STOP : s.slice(0, i) + START_STOP + s.slice(i);
}

function run(exe: string, args: string[]): Promise<{ ok: boolean; out: string; why: string }> {
  return new Promise((resolve) => execFile(exe, args, { windowsHide: true, timeout: 60_000 }, (err, out, errOut) =>
    resolve({ ok: !err, out: String(out ?? ''), why: err ? String(errOut || out || err.message).trim().replace(/\s+/g, ' ').slice(0, 200) : '' })));
}

async function grantStartStop(service: string): Promise<string> {
  const shown = await run('sc.exe', ['sdshow', service]);
  const sddl = shown.out.split(/\r?\n/).map((l) => l.trim()).find((l) => l.startsWith('D:')) || '';
  const next = withStartStop(sddl);
  if (!sddl) return `failed: ${shown.why || 'no rights read'}`;
  if (!next) return 'ok (already)';
  const set = await run('sc.exe', ['sdset', service, next]);
  return set.ok ? 'ok' : `failed: ${set.why}`;
}

export async function windowsCare(log: { info: (o: object, m: string) => void }): Promise<void> {
  if (process.platform !== 'win32' || config.edition !== 'desktop') return;
  const data = path.dirname(config.backupDir);
  const note = path.join(data, NOTE);
  if (fs.existsSync(note)) return;
  // the server runs in <program>\app (desktop/service/RetailOS.xml)
  const programDir = path.basename(process.cwd()).toLowerCase() === 'app' ? path.dirname(process.cwd()) : null;
  const done: Record<string, string> = {};
  for (const [label, exe, args] of careSteps(data, programDir)) {
    // Defender may be off, or another antivirus in its place: then there is nothing to tell it, and it is not asked again
    const r = await run(exe, args);
    done[label] = r.ok ? 'ok' : `failed: ${r.why}`;
  }
  for (const s of [DB_SERVICE, APP_SERVICE]) done[`${s} start/stop for users`] = await grantStartStop(s);
  const text = Object.entries(done).map(([k, v]) => `${k}: ${v}`).join('\n');
  try { fs.writeFileSync(note, `${new Date().toISOString()} ${VERSION}\n${text}\n`); } catch { /* tried again next start */ }
  log.info(done, 'windows care: services restart by themselves, the server starts on its own, users may restart them, Defender skips the program');
}
