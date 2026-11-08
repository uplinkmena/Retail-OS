import { Pool, PoolClient } from 'pg';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config';

/**
 * Tenant isolation is enforced twice:
 *  1. every query in app code filters by tenant_id, and
 *  2. PostgreSQL Row-Level Security on every tenant table (FORCE, so the owner role is bound too).
 * RLS reads two transaction-local settings: app.tenant_id (the store) and app.bypass_rls (platform work).
 * A query that runs with neither set sees no tenant rows at all — isolation fails closed.
 */
export const pool = new Pool({
  connectionString: config.databaseUrl, max: 12,
  // the Windows program: a database that takes the connection and then never answers (hung, or another program on its port) fails
  // the attempt after a few seconds instead of holding a request forever. A server keeps waiting for a free connection as before:
  // under a burst of work, a short wait for one of the twelve is normal there and must not become an error
  ...(config.edition === 'desktop' ? { connectionTimeoutMillis: 5_000 } : {}),
});

/**
 * PostgreSQL closing a connection (it stopped or restarted: 57P01 «terminating connection due to administrator command») must not
 * take the server down with it. Node stops the whole process on an 'error' event nobody listens to, and the pool raises one for a
 * connection that dies while it waits idle; a connection lent out to a request raises its own. Both are only written down here:
 * the query that was running gets the error itself, the pool drops the dead connection, and the next query opens a new one.
 */
export function connectionDropped(e: any): void {
  console.error(JSON.stringify({ level: 40, time: Date.now(), msg: 'a database connection was closed by the database; a new one opens on the next query', code: e?.code ?? null, err: String(e?.message || e).slice(0, 200) }));
}
pool.on('error', (e) => { connectionDropped(e); dbTrouble(); });
pool.on('connect', (client) => { client.on('error', (e) => { connectionDropped(e); dbTrouble(); }); });

/** Told the moment a connection drops, so the watch on the database (startup.ts) looks at once instead of at its next turn. */
let onTrouble: (() => void) | null = null;
export function whenDatabaseTroubled(fn: (() => void) | null): void { onTrouble = fn; }
function dbTrouble() { try { onTrouble?.(); } catch { /* only a hint */ } }

const DB_PORT = (() => { try { return Number(new URL(config.databaseUrl).port) || 5432; } catch { return 5432; } })();
const DB_HOST = (() => { try { return new URL(config.databaseUrl).hostname; } catch { return ''; } })();
/** PostgreSQL's own words for "the connection is gone" (class 08), "shutting down or starting" (57P01-57P03), "too many" (53300). */
const DOWN_CODES = /^(08\d{3}|57P0[123]|53300)$/;
/**
 * Is this error the database being away (stopped, restarting, unreachable), rather than a refusal of the request itself? Such an
 * error is answered 503 «db_unavailable», which tells the till to keep the sale on the PC and send it when the database is back.
 */
export function databaseAway(e: any): boolean {
  if (!e) return false;
  const code = String(e.code || '');
  if (DOWN_CODES.test(code)) return true;
  if (['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE'].includes(code) && (!e.port || Number(e.port) === DB_PORT)) return true;
  // the database's host name not found for a moment (a server whose database runs on another machine, or in a container)
  if (['ENOTFOUND', 'EAI_AGAIN'].includes(code) && (!e.hostname || e.hostname === DB_HOST)) return true;
  return /Connection terminated|timeout exceeded when trying to connect|Client has encountered a connection error|is not queryable|the database system is (starting up|shutting down)/i.test(String(e.message || ''));
}

export type Db = PoolClient;

async function inTx<T>(setup: (c: PoolClient) => Promise<unknown>, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await setup(c);
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

/** Runs fn inside one transaction bound to a single store; RLS hides every other store's rows. */
export function withTenant<T>(tenantId: string, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  if (!tenantId) throw new Error('withTenant: tenantId required');
  return inTx((c) => c.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]), fn);
}

/** Platform-level work (UPLINK staff, login lookup, onboarding): RLS bypass for this transaction only. */
export function asPlatform<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  return inTx((c) => c.query(`SELECT set_config('app.bypass_rls', 'on', true)`), fn);
}

/** One statement scoped to a store. */
export async function tq<T = any>(tenantId: string, text: string, params: any[] = []): Promise<T[]> {
  return withTenant(tenantId, async (c) => (await c.query(text, params)).rows as T[]);
}
export async function tone<T = any>(tenantId: string, text: string, params: any[] = []): Promise<T | null> {
  return (await tq<T>(tenantId, text, params))[0] ?? null;
}
/** One statement with platform rights. */
export async function pq<T = any>(text: string, params: any[] = []): Promise<T[]> {
  return asPlatform(async (c) => (await c.query(text, params)).rows as T[]);
}
export async function pone<T = any>(text: string, params: any[] = []): Promise<T | null> {
  return (await pq<T>(text, params))[0] ?? null;
}
export async function rows<T = any>(c: PoolClient, text: string, params: any[] = []): Promise<T[]> {
  return (await c.query(text, params)).rows as T[];
}
export async function row<T = any>(c: PoolClient, text: string, params: any[] = []): Promise<T | null> {
  return ((await c.query(text, params)).rows[0] as T) ?? null;
}

/** Applies migrations/*.sql in name order, once each, each in its own transaction (RLS bypassed). */
export async function migrate(dir = path.join(process.cwd(), 'migrations')): Promise<string[]> {
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
  const applied = new Set((await pool.query('SELECT name FROM schema_migrations')).rows.map((r: any) => r.name as string));
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  const ran: string[] = [];
  for (const f of files) {
    if (applied.has(f)) continue;
    const sql = fs.readFileSync(path.join(dir, f), 'utf8');
    await asPlatform(async (c) => {
      await c.query(sql);
      await c.query('INSERT INTO schema_migrations(name) VALUES ($1)', [f]);
    });
    ran.push(f);
  }
  return ran;
}

/** Human-readable codes: TEN-000001 (store), BR-0001 (branch, per store) … */
export async function nextTenantCode(c: PoolClient): Promise<string> {
  const r = await row<{ n: string }>(c, `SELECT nextval('seq_tenant')::text AS n`);
  return `TEN-${String(r!.n).padStart(6, '0')}`;
}

/**
 * A side effect that must never take the real work down with it: queueing a WhatsApp receipt inside the
 * transaction that sells the goods. A savepoint keeps a failure local — the sale still commits, the message
 * simply is not there — instead of poisoning the whole transaction.
 */
export async function attempt<T>(c: PoolClient, fn: (c: PoolClient) => Promise<T>): Promise<T | null> {
  const name = `sp_${Math.random().toString(36).slice(2, 10)}`;
  await c.query(`SAVEPOINT ${name}`);
  try {
    const r = await fn(c);
    await c.query(`RELEASE SAVEPOINT ${name}`);
    return r;
  } catch (e) {
    await c.query(`ROLLBACK TO SAVEPOINT ${name}`).catch(() => undefined);
    console.error('side effect failed', e);
    return null;
  }
}
