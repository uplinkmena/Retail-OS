import Redis from 'ioredis';
import { config } from '../config';

export const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 3, lazyConnect: true });

/**
 * Fixed-window counter. Returns true while under the limit.
 *
 * The expiry is set on every call, not only the first: if the one `expire` after the first `incr` were
 * ever lost — a restart between the two commands is enough — the counter would live for ever and a
 * long-lived credential would be locked out permanently. `NX` keeps the window from sliding.
 */
export async function hit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
  const [[, n]] = (await redis.multi().incr(key).expire(key, windowSeconds, 'NX').exec()) as any;
  return Number(n) <= limit;
}
