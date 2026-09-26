import { pone, pq } from './db';
import { config } from '../config';

/**
 * The address the outside world reaches this system at.
 *
 * Links that leave the building — a supplier's purchase-order link, a customer's booking page, the weekly
 * basket, the WhatsApp webhook the carrier calls back on — are only useful at an address the recipient can
 * actually open. `PUBLIC_URL` in the environment is the deployment's answer; this adds one the owner can
 * change from the platform console the day a real domain exists, without a redeploy and without hunting
 * through code for string joins. The stored value wins when it is set; the environment is the fallback.
 *
 * It is cached for a minute because it is read on nearly every outgoing link, and invalidated the moment it
 * is written, so "save" takes effect at once rather than in a minute's time.
 */

const TTL = 60_000;
let cached: { at: number; url: string } | null = null;

const clean = (u: string) => u.trim().replace(/\/+$/, '');

export function fallbackUrl(): string {
  return clean(config.publicUrl);
}

/** The address to build outward links from, read from the platform's own settings when one was set. */
export async function publicUrl(): Promise<string> {
  if (cached && Date.now() - cached.at < TTL) return cached.url;
  let url = fallbackUrl();
  try {
    const r = await pone<any>(`SELECT value FROM platform_settings WHERE key='public_url'`);
    const v = r?.value?.url;
    if (typeof v === 'string' && v.trim()) url = clean(v);
  } catch { /* before the first migration, or a database that is momentarily away: the env answer still works */ }
  cached = { at: Date.now(), url };
  return url;
}

/** The synchronous answer for code that cannot await — always the last one read, or the environment's. */
export function publicUrlNow(): string {
  return cached?.url || fallbackUrl();
}

export async function setPublicUrl(url: string | null, by: string | null): Promise<string> {
  const value = url && url.trim() ? clean(url) : '';
  if (value && !/^https?:\/\/[^\s/]+/i.test(value)) throw new Error('bad url');
  await pq(`INSERT INTO platform_settings(key, value, updated_by) VALUES ('public_url', $1, $2)
            ON CONFLICT (key) DO UPDATE SET value=$1, updated_by=$2, updated_at=now()`, [JSON.stringify({ url: value }), by]);
  cached = null;
  return publicUrl();
}

/** Warms the cache at boot so the first outgoing link of the day is not the one that pays for the read. */
export async function loadPublicUrl(): Promise<string> {
  cached = null;
  return publicUrl();
}
