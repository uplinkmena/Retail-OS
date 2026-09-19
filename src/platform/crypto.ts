import { createHash, randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';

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
