import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { config } from '../config';
import { PoolClient } from 'pg';
import { pone, row, rows, withTenant } from './db';
import { errors } from './errors';
import { Permission } from '../catalog/permissions';
import { publicUrlNow } from './public-url';

export type Staff = {
  id: string; tenantId: string; username: string; name: string; isOwner: boolean; allBranches: boolean;
  branchIds: string[]; roles: { id: string; code: string; name: string }[]; permissions: Set<string>; mustChangePassword: boolean; preferences: any;
};
export type TenantCtx = {
  id: string; code: string; slug: string; name: string; status: string; template: string; currency: string; timezone: string; locale: string; country: string;
  branding: any; settings: any; modules: Set<string>;
};
export type PlatformAdmin = { id: string; email: string; name: string; role: string; two_step: boolean };

/**
 * The internet gateway (deploy/cloudflare) stamps every request it forwards with this header, overwriting
 * whatever a visitor sent. The home network and Tailscale reach the app without it.
 */
export const fromInternet = (req: FastifyRequest) => req.headers['x-uplinko-public'] === '1';
/** From the internet the console needs two-step sign-in switched on (a one-time support login is exempt). */
export const twoStepRequired = (req: FastifyRequest, a: { role: string; two_step: boolean }) => fromInternet(req) && a.role !== 'support' && !a.two_step;

const STAFF_HOURS = 12;
const PLATFORM_HOURS = 8;

/**
 * The store itself, as every door needs it. Factored out because there are two doors now — a person with a
 * cookie and a program with a key — and a second copy of this query is a second answer to "what is this
 * shop", which would drift the first time a column is added.
 */
export async function tenantCtxIn(c: PoolClient, tenantId: string): Promise<TenantCtx | null> {
  const t = await row<any>(c, `SELECT id, code, slug, name, status, business_template, currency, timezone, locale, country, branding, settings FROM tenants WHERE id=$1`, [tenantId]);
  if (!t) return null;
  const mods = await rows<any>(c, `SELECT module FROM tenant_modules WHERE tenant_id=$1 AND enabled`, [tenantId]);
  return {
    id: t.id, code: t.code, slug: t.slug, name: t.name, status: t.status, template: t.business_template,
    currency: t.currency, timezone: t.timezone, locale: t.locale, country: t.country,
    branding: t.branding || {}, settings: t.settings || {}, modules: new Set(mods.map((m) => m.module)),
  };
}

/** The same, for code that has no client of its own. */
export const loadTenantCtx = (tenantId: string) => withTenant(tenantId, (c) => tenantCtxIn(c, tenantId));

/** Loads the staff member and store behind a session. Everything comes fresh from the DB on every request. */
export async function loadStaff(tenantId: string, userId: string, sv: number): Promise<{ staff: Staff; tenant: TenantCtx } | null> {
  return withTenant(tenantId, async (c) => {
    const tenant = await tenantCtxIn(c, tenantId);
    if (!tenant) return null;
    const u = await row<any>(c, `SELECT id, username, name, is_owner, all_branches, must_change_password, status, session_version, preferences FROM users WHERE id=$1 AND tenant_id=$2 AND deleted_at IS NULL`, [userId, tenantId]);
    if (!u || u.status !== 'active' || u.session_version !== sv) return null;
    const roleRows = await rows<any>(c, `SELECT r.id, r.code, r.name, r.permissions FROM user_roles ur JOIN roles r ON r.id=ur.role_id AND r.tenant_id=ur.tenant_id WHERE ur.user_id=$1 AND ur.tenant_id=$2`, [userId, tenantId]);
    const branchRows = await rows<any>(c, `SELECT branch_id FROM user_branches WHERE user_id=$1 AND tenant_id=$2`, [userId, tenantId]);
    const permissions = new Set<string>();
    for (const r of roleRows) for (const p of r.permissions || []) permissions.add(p);
    return {
      staff: { id: u.id, tenantId, username: u.username, name: u.name, isOwner: u.is_owner, allBranches: u.all_branches || u.is_owner, branchIds: branchRows.map((b) => b.branch_id), roles: roleRows.map((r) => ({ id: r.id, code: r.code, name: r.name })), permissions, mustChangePassword: u.must_change_password, preferences: u.preferences || {} },
      tenant,
    };
  });
}

/** Same-origin check for cookie-authenticated state changes (defence in depth next to SameSite=Lax). */
export function sameOrigin(req: FastifyRequest): boolean {
  const origin = (req.headers.origin || req.headers.referer) as string | undefined;
  if (!origin) return true; // non-browser client (curl) cannot carry a browser cookie anyway
  try {
    const h = new URL(origin).host;
    // the deployment's own address, the one the owner configured for the outside world, and the host that
    // was actually asked for — a real domain added later must not lock the console out of its own writes
    if (h === req.headers.host) return true;
    for (const u of [config.publicUrl, publicUrlNow()]) { try { if (h === new URL(u).host) return true; } catch { /* a half-typed address is simply not a match */ } }
    return false;
  } catch { return false; }
}
const unauthorized = (reply: FastifyReply, ar = 'يلزم تسجيل الدخول') => reply.code(401).send({ error: 'unauthorized', message: 'Login required', message_ar: ar });

export async function issueStaffSession(reply: FastifyReply, s: { id: string; tenantId: string; sv: number }) {
  const token = await reply.jwtSign({ k: 's', sub: s.id, tid: s.tenantId, sv: s.sv }, { expiresIn: `${STAFF_HOURS}h` });
  reply.setCookie(config.staffCookie, token, { path: '/', httpOnly: true, sameSite: 'lax', secure: config.secureCookies, maxAge: STAFF_HOURS * 3600 });
}
/**
 * `seconds` is for a support session: the cookie has to die exactly when the door the owner opened closes,
 * rather than at the usual length and then wait for a clock to notice.
 */
export async function issuePlatformSession(reply: FastifyReply, a: { id: string; sv: number; seconds?: number }) {
  const life = Math.max(60, Math.min(a.seconds ?? PLATFORM_HOURS * 3600, PLATFORM_HOURS * 3600));
  const token = await reply.jwtSign({ k: 'p', sub: a.id, sv: a.sv }, { expiresIn: `${life}s` });
  reply.setCookie(config.platformCookie, token, { path: '/', httpOnly: true, sameSite: 'strict', secure: config.secureCookies, maxAge: life });
}

/**
 * preHandler: requires a staff session. Adds req.staff and req.tenant.
 * A staff member flagged must_change_password can only reach routes marked config.allowPending.
 */
export function staffGuard(app: FastifyInstance) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const token = req.cookies?.[config.staffCookie];
    let p: any;
    try { if (!token) throw new Error('no cookie'); p = app.jwt.verify<any>(token); } catch { return unauthorized(reply); }
    if (p.k !== 's' || !p.sub || !p.tid) return unauthorized(reply);
    const ctx = await loadStaff(p.tid, p.sub, Number(p.sv));
    if (!ctx) return unauthorized(reply, 'انتهت الجلسة، سجّل الدخول مرة أخرى');
    if (ctx.tenant.status !== 'active') throw errors.storeInactive();
    if (req.method !== 'GET' && req.method !== 'HEAD' && !sameOrigin(req)) throw errors.csrf();
    const cfg: any = req.routeOptions?.config || {};
    if (ctx.staff.mustChangePassword && !cfg.allowPending) return reply.code(403).send({ error: 'password_change_required', message: 'Change your password first', message_ar: 'غيّر كلمة المرور المؤقتة أولًا' });
    (req as any).staff = ctx.staff;
    (req as any).tenant = ctx.tenant;
  };
}
export const staff = (req: FastifyRequest): Staff => (req as any).staff;
export const tenant = (req: FastifyRequest): TenantCtx => (req as any).tenant;
export const tid = (req: FastifyRequest): string => tenant(req).id;

/** preHandler: requires every listed permission. */
export function need(...perms: Permission[]) {
  return async (req: FastifyRequest) => {
    const s = staff(req);
    for (const p of perms) if (!s?.permissions.has(p)) throw errors.forbidden('Not allowed', p);
  };
}
/** preHandler: requires at least one of the listed permissions. */
export function needAny(...perms: Permission[]) {
  return async (req: FastifyRequest) => {
    const s = staff(req);
    if (!perms.some((p) => s?.permissions.has(p))) throw errors.forbidden('Not allowed', perms.join('|'));
  };
}
export function can(req: FastifyRequest, perm: Permission): boolean { return !!staff(req)?.permissions.has(perm); }
/** preHandler: the store must have this module switched on. */
export function needModule(key: string) {
  return async (req: FastifyRequest) => { if (!tenant(req)?.modules.has(key)) throw errors.moduleOff(key); };
}
/** Branch scope: owners and all-branch staff see every branch; others only their assigned ones. */
export function branchAllowed(req: FastifyRequest, branchId: string): boolean {
  const s = staff(req);
  return s.allBranches || s.branchIds.includes(branchId);
}

export async function loadPlatformAdmin(id: string, sv: number): Promise<PlatformAdmin | null> {
  const a = await pone<any>(`SELECT id, email, name, role, status, session_version, totp_enabled_at FROM platform_admins WHERE id=$1`, [id]);
  if (!a || a.status !== 'active' || a.session_version !== sv) return null;
  return { id: a.id, email: a.email, name: a.name, role: a.role, two_step: !!a.totp_enabled_at };
}
export function platformGuard(app: FastifyInstance) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const token = req.cookies?.[config.platformCookie];
    let p: any;
    try { if (!token) throw new Error('no cookie'); p = app.jwt.verify<any>(token); } catch { return unauthorized(reply); }
    if (p.k !== 'p' || !p.sub) return unauthorized(reply);
    const a = await loadPlatformAdmin(p.sub, Number(p.sv));
    if (!a) return unauthorized(reply, 'انتهت الجلسة، سجّل الدخول مرة أخرى');
    if (twoStepRequired(req, a)) return reply.code(403).send({ error: 'two_step_required', message: 'Switch on two-step sign-in (from the office network) to use the console from the internet', message_ar: 'لوحة المنصة من الإنترنت محتاجة التحقق بخطوتين — فعّله الأول من شبكة المكتب أو Tailscale' });
    if (req.method !== 'GET' && req.method !== 'HEAD' && !sameOrigin(req)) throw errors.csrf();
    (req as any).platformAdmin = a;
  };
}
export const platformAdmin = (req: FastifyRequest): PlatformAdmin => (req as any).platformAdmin;
export function platformRole(...roles: string[]) {
  return async (req: FastifyRequest) => { if (!roles.includes(platformAdmin(req)?.role)) throw errors.forbidden('Platform role required'); };
}
