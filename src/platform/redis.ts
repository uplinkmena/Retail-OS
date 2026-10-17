import Redis from 'ioredis';
import { config } from '../config';

/**
 * The small, short-lived shared state: rate-limit counters, the outbox lease, a pending login code.
 *
 * On a server this is Redis, shared by every process. A copy installed on one shop's own PC has one process
 * and no Redis to lean on (there is no supported Redis for Windows), so `REDIS_URL=memory` keeps the same
 * few commands in this process's memory instead. Nothing kept here must survive a restart: a counter that
 * starts again from zero, a lease that is simply re-taken and a login code the customer asks for again are
 * all fine — which is exactly why these things live here and not in PostgreSQL.
 */

type Entry = { v: string; until: number | null };

/** The handful of ioredis commands this codebase uses, kept in a Map. Expired keys are dropped as they are met. */
class MemoryRedis {
  private m = new Map<string, Entry>();
  status = 'ready';

  private live(key: string): Entry | null {
    const e = this.m.get(key);
    if (!e) return null;
    if (e.until !== null && e.until <= Date.now()) { this.m.delete(key); return null; }
    return e;
  }
  private sweep() {
    // keep the map from growing without bound on a box that runs for months
    if (this.m.size < 5000) return;
    const now = Date.now();
    for (const [k, e] of this.m) if (e.until !== null && e.until <= now) this.m.delete(k);
  }

  async connect() { /* nothing to connect to */ }
  disconnect() { this.m.clear(); }
  async ping() { return 'PONG'; }
  async get(key: string) { return this.live(key)?.v ?? null; }
  async del(...keys: string[]) { let n = 0; for (const k of keys) if (this.m.delete(k)) n++; return n; }

  /** set key value [EX s | PX ms] [NX] */
  async set(key: string, value: string, ...args: (string | number)[]) {
    let until: number | null = null; let nx = false;
    for (let i = 0; i < args.length; i++) {
      const a = String(args[i]).toUpperCase();
      if (a === 'EX') until = Date.now() + Number(args[++i]) * 1000;
      else if (a === 'PX') until = Date.now() + Number(args[++i]);
      else if (a === 'NX') nx = true;
    }
    if (nx && this.live(key)) return null;
    this.sweep();
    this.m.set(key, { v: String(value), until });
    return 'OK';
  }
  private incrNow(key: string) {
    const e = this.live(key);
    const n = (e ? Number(e.v) || 0 : 0) + 1;
    this.m.set(key, { v: String(n), until: e?.until ?? null });
    return n;
  }
  private expireNow(key: string, seconds: number, nx: boolean) {
    const e = this.live(key);
    if (!e || (nx && e.until !== null)) return 0;
    e.until = Date.now() + seconds * 1000;
    return 1;
  }
  async incr(key: string) { return this.incrNow(key); }
  async expire(key: string, seconds: number, mode?: string) { return this.expireNow(key, seconds, String(mode || '').toUpperCase() === 'NX'); }

  /** multi().incr(k).expire(k, s, 'NX').exec() — run in order, results shaped like ioredis ([err, value] pairs). */
  multi() {
    const ops: (() => any)[] = [];
    const chain = {
      incr: (key: string) => { ops.push(() => this.incrNow(key)); return chain; },
      expire: (key: string, seconds: number, mode?: string) => { ops.push(() => this.expireNow(key, seconds, String(mode || '').toUpperCase() === 'NX')); return chain; },
      exec: async () => ops.map((op) => [null, op()]),
    };
    return chain;
  }
}

export const inMemory = config.redisUrl === 'memory';
export const redis: Redis = inMemory ? (new MemoryRedis() as unknown as Redis) : new Redis(config.redisUrl, { maxRetriesPerRequest: 3, lazyConnect: true });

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
