import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { config, VERSION } from '../config';

/**
 * Two settings of Windows itself that keep the shop's database standing. The installer sets them (desktop/setup/install.ps1); a PC
 * that got here through an automatic update gets them on the server's first start, once (a note in the data folder says it is done):
 *   · the database service starts again by itself if it ever stops (after 5, 15 and 60 seconds), as the server's own service does,
 *   · Windows Defender leaves the database's own files alone: a scan holding a file PostgreSQL is writing can stop the database.
 * The server runs as its Windows service's account (LocalSystem), which may change both. Nothing here can stop the server.
 */

export const DB_SERVICE = 'UPLINKO-RetailOS-DB';
const NOTE = 'windows-care-1.txt';

/** The two commands, for this data folder (exactly what they run, so they can be checked). */
export function careCommands(dataDir: string): { restart: [string, string[]]; defender: [string, string[]] } {
  const pgdata = path.win32.join(dataDir, 'pgdata');
  return {
    restart: ['sc.exe', ['failure', DB_SERVICE, 'reset=', '3600', 'actions=', 'restart/5000/restart/15000/restart/60000']],
    defender: ['powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
      `Add-MpPreference -ExclusionPath '${pgdata.replace(/'/g, "''")}' -ErrorAction Stop`]],
  };
}

function run([exe, args]: [string, string[]]): Promise<string> {
  return new Promise((resolve) => execFile(exe, args, { windowsHide: true, timeout: 60_000 }, (err, _out, errOut) =>
    resolve(err ? `failed: ${String(errOut || err.message).trim().replace(/\s+/g, ' ').slice(0, 200)}` : 'ok')));
}

export async function windowsCare(log: { info: (o: object, m: string) => void }): Promise<void> {
  if (process.platform !== 'win32' || config.edition !== 'desktop') return;
  const data = path.dirname(config.backupDir);
  const note = path.join(data, NOTE);
  if (fs.existsSync(note)) return;
  const cmd = careCommands(data);
  const restart = await run(cmd.restart);
  // Defender may be off, or another antivirus in its place: then there is nothing to tell it, and it is not asked again
  const defender = fs.existsSync(path.join(data, 'pgdata')) ? await run(cmd.defender) : 'no database folder here';
  try { fs.writeFileSync(note, `${new Date().toISOString()} ${VERSION}\nrestart: ${restart}\ndefender: ${defender}\n`); } catch { /* tried again next start */ }
  log.info({ restart, defender }, 'windows care: the database service restarts by itself; Defender leaves its files alone');
}
