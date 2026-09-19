import Redis from 'ioredis';
import { config } from '../config';

export const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 3, lazyConnect: true });

/** Fixed-window counter. Returns true while under the limit. */
export async function hit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
  const n = await redis.incr(key);
  if (n === 1) await redis.expire(key, windowSeconds);
  return n <= limit;
}
