import { FastifyReply, FastifyRequest } from 'fastify';
import { pone, pq } from '../../platform/db';
import { sha256 } from '../../platform/crypto';
import { errors } from '../../platform/errors';
import { hit, redis } from '../../platform/redis';
import { loadTenantCtx, type Staff, type TenantCtx } from '../../platform/auth';
import { permissionsForScopes } from '../../catalog/api-scopes';

/**
 * The door a program knocks on.
 *
 * The shape of this file is one decision: **a key walks through the same gates a person does.** It builds a
 * `Staff` whose permissions are what its scopes add up to, and a real `TenantCtx`, and then every route on
 * this door is guarded by the same `need()` and `needModule()` the staff routes use. A machine door that
 * invented its own checks would mean two gates to remember on every route written afterwards, and one of
 * them would eventually be forgotten.
 *
 * Three things the staff guard does beyond authentication are carried over on purpose, because dropping any
 * of them silently would be the kind of hole nobody notices: a suspended store cannot trade, a store that
 * never switched the module on has no API at all, and the principal is re-read from the database on every
 * single request so that revoking is immediate.
 */

export type ApiKeyCtx = {
  id: string; tenantId: string; name: string; hint: string; scopes: string[];
  branchId: string | null; expiresAt: string | null; actsAs: string;
};

export const apiKey = (req: FastifyRequest): ApiKeyCtx => (req as any).apiKey;

/** How many calls a minute one key gets. A literal, like every other ceiling in this codebase. */
export const RATE_PER_MINUTE = 120;
/** And how many an address gets before it has proved anything at all. */
const UNAUTHENTICATED_PER_5_MIN = 60;

function bearer(req: FastifyRequest): string | null {
  const h = (req.headers.authorization || '') as string;
  const m = /^Bearer\s+(\S+)$/i.exec(h.trim());
  return m ? m[1] : null;
}

/**
 * Everything about a key that does not need a request: the lookup, the four ways it can be refused, and the
 * principal it becomes. Kept apart from the guard so it can be tested for what it decides rather than for
 * how a request reaches it.
 */
export async function authenticateKey(token: string): Promise<{ key: ApiKeyCtx; staff: Staff; tenant: TenantCtx }> {
  // the one query that runs with platform rights: one row, found by a hash the caller proved they hold.
  // The joins are the offboarding story — the person a key acts as leaving, or the store being suspended,
  // switches the key off in the same statement that authenticates it.
  const k = await pone<any>(`
    SELECT k.id, k.tenant_id, k.name, k.key_hint, k.scopes, k.branch_id, k.expires_at, k.status,
           k.acts_as_user_id, k.last_used_at, t.status AS tenant_status, u.status AS user_status
      FROM api_keys k
      JOIN tenants t ON t.id = k.tenant_id
      JOIN users u ON u.id = k.acts_as_user_id AND u.tenant_id = k.tenant_id AND u.deleted_at IS NULL
     WHERE k.key_hash = $1`, [sha256(token)]);

  // an unknown hash learns nothing; a known one is told what is wrong with it, because the caller already
  // proved they hold the key and a developer debugging at two in the morning deserves the reason
  if (!k) throw errors.unauthorized('That API key is not recognised');
  if (k.status !== 'active') throw errors.apiKeyRevoked();
  if (k.expires_at && new Date(k.expires_at) < new Date()) throw errors.apiKeyExpired();
  if (k.user_status !== 'active') throw errors.apiKeyRevoked('The staff member this key acts as is no longer active');
  if (k.tenant_status !== 'active') throw errors.storeInactive();

  const tenant = await loadTenantCtx(k.tenant_id);
  if (!tenant) throw errors.unauthorized();
  if (!tenant.modules.has('api_access')) throw errors.moduleOff('api_access');

  const scopes: string[] = k.scopes || [];
  const staff: Staff = {
    id: k.acts_as_user_id, tenantId: k.tenant_id, username: `api:${k.name}`, name: k.name,
    // a key is never an owner and never has every branch by default: authority is its scopes and its branch
    isOwner: false, allBranches: !k.branch_id, branchIds: k.branch_id ? [k.branch_id] : [],
    roles: [], permissions: permissionsForScopes(scopes) as Set<string>,
    mustChangePassword: false, preferences: {},
  };
  const key: ApiKeyCtx = {
    id: k.id, tenantId: k.tenant_id, name: k.name, hint: k.key_hint, scopes,
    branchId: k.branch_id, expiresAt: k.expires_at, actsAs: k.acts_as_user_id,
  };
  touchKey(k.id, k.last_used_at);
  return { key, staff, tenant };
}

export async function apiKeyGuard(req: FastifyRequest, _reply: FastifyReply): Promise<void> {
  // metered before anything is proved: an unknown token is cheap to send and must not be cheap to guess.
  // A counter we cannot read closes the door, because an API with no counter is an API with no limit.
  const meter = async (key: string, limit: number, seconds: number) => {
    try { return await hit(key, limit, seconds); } catch { throw errors.quotaUnavailable(); }
  };
  if (!(await meter(`rl:api:ip:${req.ip}`, UNAUTHENTICATED_PER_5_MIN, 300))) throw errors.rateLimited();

  const token = bearer(req);
  if (!token) throw errors.unauthorized('An API key is required');

  const { key, staff, tenant } = await authenticateKey(token);

  // the quota is per key and never per address: `trustProxy` means req.ip is only as honest as the proxy
  if (!(await meter(`rl:api:key:${key.id}`, RATE_PER_MINUTE, 60))) throw errors.rateLimited(`At most ${RATE_PER_MINUTE} calls a minute for one key`);

  (req as any).staff = staff;
  (req as any).tenant = tenant;
  (req as any).apiKey = key;
}

/**
 * "When was this key last used" is worth knowing; writing a row on every read is not. Once every five
 * minutes is close enough to answer the only question anybody asks, and it keeps a read a read.
 */
function touchKey(id: string, lastUsedAt: string | null): void {
  if (lastUsedAt && Date.now() - new Date(lastUsedAt).getTime() < 5 * 60_000) return;
  pq(`UPDATE api_keys SET last_used_at=now() WHERE id=$1`, [id]).catch(() => { /* never worth failing a call */ });
}

/** Reports the quota on the way out, so a client can pace itself instead of guessing. */
export async function rateHeaders(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const k = apiKey(req);
  if (!k) return;
  try {
    const used = Number(await redis.get(`rl:api:key:${k.id}`)) || 0;
    reply.header('X-RateLimit-Limit', String(RATE_PER_MINUTE));
    reply.header('X-RateLimit-Remaining', String(Math.max(0, RATE_PER_MINUTE - used)));
    reply.header('X-RateLimit-Window', '60');
  } catch { /* a missing header is not worth a failed call */ }
}
