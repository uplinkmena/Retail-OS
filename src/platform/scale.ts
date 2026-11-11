import { execFile } from 'node:child_process';
import { pone, pq } from './db';
import { config } from '../config';
import { REQUESTS, parseScale, type ScaleRead, type ScaleUnit } from './scale-parse';

/**
 * A scale on this PC's serial port (the Windows program): read through Windows' own .NET serial port from PowerShell, so no driver
 * or extra program is installed. The port is opened for each reading and closed after it — half a second — so the scale is never
 * held away from anything else. The PC's own setting (port, speed, frame, what to ask) lives in platform_settings 'scale'.
 */
export type ScaleCfg = { on: boolean; port: string; baud: number; data_bits: 7 | 8; parity: 'None' | 'Even' | 'Odd'; stop_bits: 'One' | 'Two'; request: keyof typeof REQUESTS; unit: ScaleUnit; auto: boolean };
export const DEFAULT_SCALE: ScaleCfg = { on: false, port: 'COM3', baud: 9600, data_bits: 8, parity: 'None', stop_bits: 'One', request: 'none', unit: 'kg', auto: true };

export async function scaleCfg(): Promise<ScaleCfg> {
  const r = await pone<any>(`SELECT value FROM platform_settings WHERE key='scale'`).catch(() => null);
  return { ...DEFAULT_SCALE, ...(r?.value || {}) };
}
export async function saveScaleCfg(c: ScaleCfg): Promise<void> {
  await pq(`INSERT INTO platform_settings(key, value) VALUES ('scale', $1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()`, [JSON.stringify(c)]);
}
function ps(script: string, timeoutMs = 6000): Promise<{ ok: boolean; out: string; why: string }> {
  if (process.platform !== 'win32') return Promise.resolve({ ok: false, out: '', why: 'not_windows' });
  return new Promise((resolve) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { windowsHide: true, timeout: timeoutMs },
    (err, out, errOut) => resolve({ ok: !err, out: String(out ?? ''), why: err ? String(errOut || err.message).trim().slice(0, 200) : '' })));
}
export async function scalePorts(): Promise<string[]> {
  const r = await ps('[System.IO.Ports.SerialPort]::GetPortNames() | Sort-Object -Unique');
  return r.ok ? r.out.split(/\r?\n/).map((s) => s.trim()).filter((s) => /^COM\d{1,3}$/i.test(s)) : [];
}
const safe = (c: ScaleCfg) => /^COM\d{1,3}$/i.test(c.port) && [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200].includes(Number(c.baud)) && [7, 8].includes(Number(c.data_bits))
  && ['None', 'Even', 'Odd'].includes(c.parity) && ['One', 'Two'].includes(c.stop_bits) && c.request in REQUESTS;
/** One reading: open, ask if the scale needs asking, listen ~600 ms, close; the last steady frame. */
export async function readScale(c?: ScaleCfg): Promise<ScaleRead & { error?: string } | { error: string }> {
  const cfg = c || (await scaleCfg());
  if (config.edition !== 'desktop') return { error: 'not_desktop' };
  if (!safe(cfg)) return { error: 'bad_settings' };
  const req = REQUESTS[cfg.request] || '';
  const reqPs = req ? `$p.Write([string]::new([char[]]@(${[...req].map((ch) => ch.charCodeAt(0)).join(',')})));` : '';
  const script = `$ErrorActionPreference='Stop'; $p = New-Object System.IO.Ports.SerialPort '${cfg.port}',${Number(cfg.baud)},'${cfg.parity}',${Number(cfg.data_bits)},'${cfg.stop_bits}';`
    + ` $p.ReadTimeout=900; $p.WriteTimeout=900; $p.Open(); try { $p.DiscardInBuffer(); ${reqPs} Start-Sleep -Milliseconds 650; $s = $p.ReadExisting(); Write-Output $s } finally { $p.Close() }`;
  const r = await ps(script);
  if (!r.ok) return { error: /denied|access/i.test(r.why) ? 'port_busy' : /does not exist|not exist|could not find/i.test(r.why) ? 'no_port' : 'read_failed' };
  const w = parseScale(r.out, cfg.unit);
  return w || { error: 'no_weight' };
}
