import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { config } from '../../config';
import { rows, withTenant } from '../../platform/db';
import { verifyPassword } from '../../platform/crypto';
import { auditIn } from '../../platform/audit';
import { ApiError, errors } from '../../platform/errors';
import { hit } from '../../platform/redis';
import { actorOf } from '../../platform/http';
import { staff, tenant } from '../../platform/auth';

/**
 * «قفل الإدارة» — the owner's password in front of the section where the shop itself is set up (staff, roles, branches, the system's
 * features, the settings, the printer, the audit log).
 *
 * A shop's PC is left signed in at the counter all day. Being signed in is enough to sell; it is not enough to add a manager, change a
 * price rule or read the audit log. Opening the section asks for the password of the shop's owner (any owner of this shop), and keeps
 * it open for a quarter of an hour of use. The Windows program has it on from its first day; a shop on the server turns it on in its
 * settings. The server keeps the door itself: every change in those modules is refused without it, whatever the screen did.
 */
const COOKIE = 'ros_admin';
export const UNLOCK_MINUTES = 15;

export function adminLockOn(t: { settings?: any }): boolean {
  const v = t?.settings?.security?.admin_lock;
  return typeof v === 'boolean' ? v : config.edition === 'desktop';
}

function readUnlock(app: FastifyInstance, req: FastifyRequest): { exp: number } | null {
  try {
    const p: any = app.jwt.verify(req.cookies?.[COOKIE] || '');
    if (p.k === 'admin' && p.tid === tenant(req).id && p.sub === staff(req).id) return { exp: p.exp };
  } catch { /* not opened, or the quarter of an hour is over */ }
  return null;
}

async function open(reply: FastifyReply, tid: string, uid: string): Promise<string> {
  const token = await reply.jwtSign({ k: 'admin', sub: uid, tid }, { expiresIn: `${UNLOCK_MINUTES}m` });
  reply.setCookie(COOKIE, token, { path: '/', httpOnly: true, sameSite: 'strict', secure: config.secureCookies, maxAge: UNLOCK_MINUTES * 60 });
  return new Date(Date.now() + UNLOCK_MINUTES * 60000).toISOString();
}

/** For /me: whether the lock is on for this shop, and until when this person has it open. */
export function adminLockState(app: FastifyInstance, req: FastifyRequest): { on: boolean; until: string | null } {
  const on = adminLockOn(tenant(req));
  const u = on ? readUnlock(app, req) : null;
  return { on, until: u ? new Date(u.exp * 1000).toISOString() : null };
}

/**
 * The hook in front of the administration modules. Reading stays open (other screens need the branches and the staff list to work);
 * a change needs the section open. `reads` closes reading too, for the one module that is nothing but reading: the audit log.
 */
export function adminGuard(app: FastifyInstance, o: { reads?: boolean } = {}) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    if (!o.reads && (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS')) return;
    if (!adminLockOn(tenant(req))) return;
    const u = readUnlock(app, req);
    if (!u) throw new ApiError(403, 'admin_locked', 'The administration section is locked', 'الإدارة مقفولة. اكتب كلمة سر المالك الأول.');
    // in use, it stays open: a change made with under ten minutes left starts the quarter of an hour again
    if (u.exp * 1000 - Date.now() < 10 * 60000) await open(reply, tenant(req).id, staff(req).id);
  };
}

export async function adminLockRoutes(app: FastifyInstance) {
  /** Where the lock stands; asking while it is open keeps it open (the screen asks on every page of the section). */
  app.get('/auth/admin-lock', async (req, reply) => {
    const s = adminLockState(app, req);
    if (s.on && s.until) return { on: true, until: await open(reply, tenant(req).id, staff(req).id) };
    return s;
  });

  app.post('/auth/admin-unlock', async (req, reply) => {
    const t = tenant(req), s = staff(req);
    if (!adminLockOn(t)) return { on: false, until: null };
    const { password } = z.object({ password: z.string().min(1).max(200) }).parse(req.body);
    if (!(await hit(`rl:adminunlock:${t.id}`, 8, 600))) throw errors.rateLimited();
    const ok = await withTenant(t.id, async (c) => {
      const owners = await rows<any>(c, `SELECT id, password_hash FROM users WHERE tenant_id=$1 AND is_owner AND status='active' AND deleted_at IS NULL`, [t.id]);
      const match = owners.some((o) => verifyPassword(password, o.password_hash));
      await auditIn(c, { tenantId: t.id, actor: { ...actorOf(req), type: 'user', id: s.id, label: s.username }, action: 'admin.unlock', ...(match ? {} : { result: 'denied', reason: 'bad_password' }) });
      return match;
    });
    // not 401: that would throw the person out to the login page, when all that happened is a mistyped password
    if (!ok) throw new ApiError(403, 'bad_admin_password', 'Wrong owner password', 'كلمة سر المالك غلط');
    return { on: true, until: await open(reply, t.id, s.id) };
  });

  /** «اقفل دلوقتي» — and signing out does the same. */
  app.post('/auth/admin-lock', async (req, reply) => {
    reply.clearCookie(COOKIE, { path: '/' });
    return { on: adminLockOn(tenant(req)), until: null };
  });
}

/** Signing out closes the section too, so the next person at the PC cannot walk into it. */
export const clearAdminCookie = (reply: FastifyReply) => reply.clearCookie(COOKIE, { path: '/' });
