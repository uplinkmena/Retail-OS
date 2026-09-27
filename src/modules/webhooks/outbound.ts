import dns from 'dns/promises';
import net from 'net';
import http from 'http';
import https from 'https';
import { isIP } from 'net';
import { ApiError } from '../../platform/errors';

/**
 * Opening a socket to an address a customer typed.
 *
 * The danger is not the customer's server; it is everything *near ours* that a URL can name — the metadata
 * address a cloud hands credentials out on, a database on the docker network, the proxy's own dashboard.
 * So the host is resolved first and every answer is checked, and then the socket is opened through a
 * pinned lookup that returns only an address that passed — so what was checked is what is connected to,
 * and a name that answers one thing to the check and another to the connection gets nowhere.
 *
 * Private and link-local ranges are refused by default. A copy installed on a shop's own network, where
 * the only receiver there is *is* private, gets them back with WEBHOOKS_ALLOW_PRIVATE=1 — a flag UPLINK
 * sets in that deployment, not a switch a shop's owner can flip on the shared service. Loopback and the
 * metadata range are refused always.
 */

const ALWAYS_REFUSED = [
  (ip: string) => ip === '0.0.0.0' || ip.startsWith('127.') || ip === '::1' || ip === '::',
  (ip: string) => ip.startsWith('169.254.') || ip.toLowerCase().startsWith('fe80:'),   // link-local, incl. cloud metadata
  (ip: string) => ip.startsWith('0.'),
];
const PRIVATE = [
  (ip: string) => ip.startsWith('10.'),
  (ip: string) => /^172\.(1[6-9]|2\d|3[01])\./.test(ip),
  (ip: string) => ip.startsWith('192.168.'),
  (ip: string) => ip.toLowerCase().startsWith('fc') || ip.toLowerCase().startsWith('fd'),
  (ip: string) => ip.startsWith('100.') && (() => { const n = Number(ip.split('.')[1]); return n >= 64 && n <= 127; })(), // CGNAT, tailscale
];

const allowPrivate = () => process.env.WEBHOOKS_ALLOW_PRIVATE === '1';

function refused(ip: string): string | null {
  const v4 = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  if (ALWAYS_REFUSED.some((f) => f(v4))) return 'loopback_or_link_local';
  if (!allowPrivate() && PRIVATE.some((f) => f(v4))) return 'private_network';
  return null;
}

/** Checks a URL a person is about to save. Throws with a reason a shop can act on. */
export async function vetUrl(raw: string): Promise<URL> {
  let u: URL;
  try { u = new URL(raw); } catch { throw new ApiError(400, 'bad_url', 'That is not a URL', 'العنوان مش مظبوط'); }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && allowPrivate())) {
    throw new ApiError(400, 'bad_url', 'The address must start with https://', 'العنوان لازم يبدأ بـ https://');
  }
  if (u.username || u.password) throw new ApiError(400, 'bad_url', 'Credentials in the URL are not accepted', 'ماينفعش اسم مستخدم وكلمة سر جوه العنوان');
  const addrs = await resolveAll(u.hostname);
  if (!addrs.length) throw new ApiError(400, 'bad_url', 'That host does not resolve', 'العنوان ده مش بيتحل لأي IP');
  for (const a of addrs) {
    const why = refused(a);
    if (why) {
      throw new ApiError(400, 'bad_url', `That address points inside a network we will not call (${why})`,
        why === 'private_network' ? 'العنوان ده على شبكة خاصة — النسخة المشتركة مابتبعتش لشبكات داخلية' : 'العنوان ده بيشاور على الجهاز نفسه أو على عنوان محجوز');
    }
  }
  return u;
}

async function resolveAll(host: string): Promise<string[]> {
  if (isIP(host)) return [host];
  try { return (await dns.lookup(host, { all: true })).map((r) => r.address); } catch { return []; }
}

export type Sent = { status: number; ms: number; error?: string };

/**
 * One attempt, bounded: a timeout, a pinned address, at most a few kilobytes read, and never a redirect —
 * a receiver that answers 302 to somewhere we did not vet is a receiver that failed.
 */
export async function post(url: URL, body: string, headers: Record<string, string>, timeoutMs = 5000): Promise<Sent> {
  const addrs = await resolveAll(url.hostname);
  const good = addrs.filter((a) => !refused(a));
  if (!good.length) return { status: 0, ms: 0, error: 'address_refused' };
  const pinned = good[0];
  const started = Date.now();
  return new Promise<Sent>((resolve) => {
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.request({
      protocol: url.protocol, hostname: url.hostname, port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname + url.search, method: 'POST',
      headers: { ...headers, 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)), 'user-agent': 'UPLINK-RetailOS-Webhooks/1' },
      timeout: timeoutMs,
      // the address that passed the check is the one that gets connected to. Node asks with `all: true`
      // when it may pick between families, and then expects a list — answering a string there is an
      // ERR_INVALID_IP_ADDRESS that looks like the receiver's fault
      lookup: ((_h: string, o: any, cb: any) => {
        const family = net.isIP(pinned);
        return o && o.all ? cb(null, [{ address: pinned, family }]) : cb(null, pinned, family);
      }) as any,
      servername: url.hostname,
    }, (res) => {
      let seen = 0;
      res.on('data', (chunk: Buffer) => { seen += chunk.length; if (seen > 8192) res.destroy(); });
      res.on('end', () => resolve({ status: res.statusCode || 0, ms: Date.now() - started }));
      res.on('error', () => resolve({ status: res.statusCode || 0, ms: Date.now() - started }));
    });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', (e: any) => resolve({ status: 0, ms: Date.now() - started, error: String(e?.code || e?.message || e).slice(0, 80) }));
    req.end(body);
  });
}
