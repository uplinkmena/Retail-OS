import { createCipheriv, createDecipheriv, createHash, randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';
import { config } from '../config';

export const sha256 = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
export function randomToken(bytes = 32): string { return randomBytes(bytes).toString('base64url'); }

/** scrypt with a per-password salt. Stored as scrypt$<salt>$<hash>; never reversible, never displayed. */
export function hashPassword(pw: string): string {
  const salt = randomBytes(16).toString('hex');
  return `scrypt$${salt}$${scryptSync(pw, salt, 64).toString('hex')}`;
}
export function verifyPassword(pw: string, stored: string | null | undefined): boolean {
  const [, salt, hash] = (stored || '').split('$');
  if (!salt || !hash) return false;
  const a = scryptSync(pw, salt, 64), b = Buffer.from(hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}
/** A dummy hash so a login for an unknown user costs the same time as a real one. */
export const DUMMY_HASH = hashPassword(randomToken(12));

/** Readable temporary password for staff resets: 10 chars, no look-alikes (0/O, 1/l/I). */
export function tempPassword(len = 10): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < len; i++) s += alphabet[randomInt(0, alphabet.length)];
  return s;
}

/**
 * Symmetric storage for a secret we must be able to use again — today only the store's UPLINK WA key.
 * AES-256-GCM under a key derived from SECRET_KEY (or JWT_SECRET when the deployment has not set one),
 * so a stolen database dump alone does not hand over anyone's WhatsApp account.
 */
const sealKey = (() => {
  let k: Buffer | null = null;
  return () => (k ??= scryptSync(config.secretKey, 'ros.secrets.v1', 32));
})();

export function seal(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', sealKey(), iv);
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return `v1.${iv.toString('base64url')}.${body.toString('base64url')}.${c.getAuthTag().toString('base64url')}`;
}
export function unseal(blob: string): string {
  const [v, iv, body, tag] = String(blob || '').split('.');
  if (v !== 'v1' || !iv || !body || !tag) throw new Error('unseal: not a sealed value');
  const d = createDecipheriv('aes-256-gcm', sealKey(), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(body, 'base64url')), d.final()]).toString('utf8');
}

/** Constant-time compare for signatures and tokens of any length. */
export function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}
