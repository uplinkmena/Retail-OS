import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';

/**
 * Time-based one-time codes (RFC 6238, the ones Google Authenticator, Microsoft Authenticator and Authy show):
 * SHA-1, 6 digits, 30-second steps. A code is accepted for the step before and after (clocks drift), and a step
 * once used is never accepted again.
 */

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32Encode(buf: Buffer): string {
  let bits = 0, value = 0, out = '';
  for (const b of buf) { value = (value << 8) | b; bits += 8; while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}
export function base32Decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, value = 0; const out: number[] = [];
  for (const ch of clean) { value = (value << 5) | ALPHABET.indexOf(ch); bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
export const newSecret = () => base32Encode(randomBytes(20));
export const stepAt = (ms = Date.now()) => Math.floor(ms / 1000 / 30);

export function codeAt(secret: string, step: number): string {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', base32Decode(secret)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1_000_000).padStart(6, '0');
}
/** The step the code belongs to, or null; a step at or before `lastStep` is refused (no replay). */
export function checkCode(secret: string, code: string, lastStep: number | null = null, now = Date.now()): number | null {
  const c = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return null;
  const s = stepAt(now);
  for (const st of [s, s - 1, s + 1]) {
    if (lastStep != null && st <= lastStep) continue;
    if (timingSafeEqual(Buffer.from(codeAt(secret, st)), Buffer.from(c))) return st;
  }
  return null;
}
export function otpauthUri(secret: string, account: string, issuer = 'UPLINKO Retail OS'): string {
  return `otpauth://totp/${encodeURIComponent(`${issuer}:${account}`)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

/* recovery codes: 8 of them, xxxx-xxxx, each works once; only their hashes are kept */
const RC = 'abcdefghjkmnpqrstuvwxyz23456789';
export function recoveryCodes(n = 8): string[] {
  return Array.from({ length: n }, () => { const b = randomBytes(8); const s = [...b].map((x) => RC[x % RC.length]).join(''); return `${s.slice(0, 4)}-${s.slice(4)}`; });
}
export const recoveryHash = (code: string) => createHash('sha256').update(String(code).trim().toLowerCase().replace(/[^a-z0-9]/g, '')).digest('hex');
