import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config } from '../config';

/**
 * «الشبكة»: the Windows program opened to the shop's own network, so a second till, a tablet, the owner's phone, the TV with the
 * prices and the phone forwarding wallet messages all reach the server on this PC. Off by default: the server answers this PC only.
 *
 * The choice lives in network.json beside config.env (the data folder). Turning it on writes the file, opens the port in Windows'
 * firewall for private networks only, and restarts the server so it listens on the network; the first-run setup still answers this
 * PC only, by the caller's real address.
 */

const file = () => (process.env.ENV_FILE ? path.join(path.dirname(process.env.ENV_FILE), 'network.json') : '');
const RULE = 'UPLINKO Retail OS - shop network';

export function lanOn(): boolean {
  if (config.edition !== 'desktop') return false;
  try { const f = file(); return !!f && JSON.parse(fs.readFileSync(f, 'utf8'))?.lan === true; } catch { return false; }
}
/** Where to listen: the network when the owner opened it (the Windows program), else what config.env says. */
export function listenHost(): string {
  if (config.edition === 'desktop') return lanOn() ? '0.0.0.0' : process.env.HOST || '127.0.0.1';
  return process.env.HOST || '0.0.0.0';
}
/** This PC's addresses on private networks (Wi-Fi or cable), the ones another device in the shop can reach. */
export function lanAddresses(): string[] {
  const out: string[] = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    if (/vethernet|virtualbox|vmware|docker|loopback|tailscale|zerotier|hyper-v/i.test(name)) continue;
    for (const a of list || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)) out.push(a.address);
    }
  }
  return [...new Set(out)].sort((a, b) => Number(b.startsWith('192.168.')) - Number(a.startsWith('192.168.')));
}
export function lanUrl(): string | null {
  if (!lanOn()) return null;
  const ip = lanAddresses()[0];
  return ip ? `http://${ip}:${config.port}` : null;
}

function run(exe: string, args: string[]): Promise<{ ok: boolean; why: string }> {
  return new Promise((resolve) => execFile(exe, args, { windowsHide: true, timeout: 30_000 }, (err, out, errOut) => resolve({ ok: !err, why: err ? String(errOut || out || err.message).trim().slice(0, 200) : '' })));
}
/** Opens or closes the port in Windows' firewall (private and domain networks only, never public Wi-Fi). */
async function firewall(on: boolean): Promise<string> {
  if (process.platform !== 'win32') return 'skipped';
  await run('netsh', ['advfirewall', 'firewall', 'delete', 'rule', `name=${RULE}`]);
  if (!on) return 'closed';
  const r = await run('netsh', ['advfirewall', 'firewall', 'add', 'rule', `name=${RULE}`, 'dir=in', 'action=allow', 'protocol=TCP', `localport=${config.port}`, 'profile=private,domain']);
  return r.ok ? 'open' : `failed: ${r.why}`;
}
/** Writes the choice and opens or closes the firewall. The caller restarts the server so it listens where it should. */
export async function setLan(on: boolean): Promise<{ firewall: string }> {
  const f = file();
  if (config.edition !== 'desktop' || !f) throw new Error('desktop only');
  fs.writeFileSync(f, JSON.stringify({ lan: on, at: new Date().toISOString() }, null, 2));
  return { firewall: await firewall(on) };
}
