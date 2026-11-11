import { FastifyInstance } from 'fastify';
import { licenseBanner } from '../platform/license-routes';
import { decorFor, LOOK_KEYS, LookKey } from '../../catalog/themes';
import { trialLock, subscribeLink } from '../trials/core';
import { renewLease } from '../../platform/license';
import { z } from 'zod';
import { wordsFor } from '../../catalog/words';
import { config, VERSION } from '../../config';
import { pone, row, rows, withTenant } from '../../platform/db';
import { hashPassword, verifyPassword, DUMMY_HASH } from '../../platform/crypto';
import { errors } from '../../platform/errors';
import { hit } from '../../platform/redis';
import { auditIn } from '../../platform/audit';
import { actorOf, passwordSchema } from '../../platform/http';
import { issueStaffSession, staff, tenant } from '../../platform/auth';
import { mediaUrl, heroUrls } from '../../platform/media';
import { templateByCode } from '../../catalog/templates';
import { menuHidden } from '../../catalog/menu';
import { payQr } from '../../catalog/pay-qr';
import { scaleCfg } from '../../platform/scale';
import { adminLockState, clearAdminCookie } from './admin-lock';
import { updateBadge } from '../../platform/updates';

const MAX_FAILS = 5;
const LOCK_MINUTES = 15;

/** Public: login / logout for store staff. */
export async function authPublicRoutes(app: FastifyInstance) {
  app.post('/login', async (req, reply) => {
    const b = z.object({ store: z.string().trim().min(1).max(60), username: z.string().trim().min(1).max(60), password: z.string().min(1).max(200) }).parse(req.body);
    if (!(await hit(`rl:login:ip:${req.ip}`, 30, 300))) throw errors.rateLimited();
    const t = await pone<any>(`SELECT id, name, status FROM tenants WHERE lower(slug)=lower($1) OR code=upper($1)`, [b.store]);
    if (!t) { verifyPassword(b.password, DUMMY_HASH); throw errors.badLogin(); }
    const res = await withTenant(t.id, async (c) => {
      const u = await row<any>(c, `SELECT id, username, password_hash, status, failed_logins, locked_until, session_version, must_change_password FROM users WHERE tenant_id=$1 AND lower(username)=lower($2) AND deleted_at IS NULL`, [t.id, b.username]);
      const base = { tenantId: t.id, actor: { ...actorOf(req), type: 'user' as const, id: u?.id ?? null, label: b.username.toLowerCase() } };
      if (!u) { verifyPassword(b.password, DUMMY_HASH); await auditIn(c, { ...base, action: 'auth.login', result: 'denied', reason: 'unknown_user' }); return { ok: false as const }; }
      if (u.locked_until && new Date(u.locked_until) > new Date()) return { ok: false as const, locked: Math.ceil((new Date(u.locked_until).getTime() - Date.now()) / 60000) };
      if (!verifyPassword(b.password, u.password_hash)) {
        const fails = u.failed_logins + 1;
        const lock = fails >= MAX_FAILS;
        await c.query(`UPDATE users SET failed_logins=$2, locked_until=$3 WHERE id=$1`, [u.id, lock ? 0 : fails, lock ? new Date(Date.now() + LOCK_MINUTES * 60000) : null]);
        await auditIn(c, { ...base, action: 'auth.login', result: 'denied', reason: lock ? 'bad_password_locked' : 'bad_password' });
        return { ok: false as const, locked: lock ? LOCK_MINUTES : undefined };
      }
      if (u.status !== 'active') { await auditIn(c, { ...base, action: 'auth.login', result: 'denied', reason: 'disabled' }); return { ok: false as const }; }
      await c.query(`UPDATE users SET failed_logins=0, locked_until=NULL, last_login_at=now(), last_login_ip=$2 WHERE id=$1`, [u.id, req.ip]);
      await auditIn(c, { ...base, action: 'auth.login' });
      return { ok: true as const, user: u };
    });
    if (!res.ok) { if (res.locked) throw errors.locked(res.locked); throw errors.badLogin(); }
    if (t.status !== 'active') throw errors.storeInactive();
    await issueStaffSession(reply, { id: res.user.id, tenantId: t.id, sv: res.user.session_version });
    return { ok: true, must_change_password: res.user.must_change_password };
  });

  app.post('/logout', async (_req, reply) => {
    reply.clearCookie(config.staffCookie, { path: '/' });
    clearAdminCookie(reply);
    return { ok: true };
  });
}

/** Everything the app shell needs after login. */
async function trialInfo(tenantId: string, name: string) {
  const x = await trialLock(tenantId);
  return x.trial ? { ...x, subscribe_url: await subscribeLink(name) } : null;
}

export async function meRoutes(app: FastifyInstance) {
  app.get('/me', { config: { allowPending: true } }, async (req) => {
    const s = staff(req), t = tenant(req);
    const branches = await withTenant(t.id, (c) => rows<any>(c, `SELECT id, code, name, is_main, status FROM branches WHERE tenant_id=$1 ORDER BY is_main DESC, name`, [t.id]));
    const tpl = templateByCode(t.template);
    return {
      version: VERSION,
      edition: config.edition,
      admin_lock: adminLockState(app, req),
      // the Windows program tells its owner when a new version is waiting (the chip at the top, «التحديثات» in settings)
      update: config.edition === 'desktop' && s.isOwner ? await updateBadge().catch(() => null) : null,
      // the Windows program: the licence banner at the top (ending soon, ended, moved to another PC)
      license: config.edition === 'desktop' ? await licenseBanner().catch(() => null) : null,
      user: { id: s.id, username: s.username, name: s.name, is_owner: s.isOwner, all_branches: s.allBranches, branch_ids: s.branchIds, roles: s.roles, must_change_password: s.mustChangePassword, preferences: s.preferences },
      permissions: Array.from(s.permissions).sort(),
      tenant: { id: t.id, code: t.code, slug: t.slug, name: t.name, template: t.template, template_name: tpl?.ar ?? t.template, words: wordsFor(t.template), currency: t.currency, timezone: t.timezone, locale: t.locale, branding: { ...t.branding, logo_url: mediaUrl(t.branding?.logo_media_id, 'md'), hero_urls: heroUrls(t.branding) },
        // the side-menu pages the owner hid for everyone (Settings › «القايمة الجانبية»)
        menu_hidden: menuHidden(t.settings),
        // the InstaPay address and wallet numbers the till shows a customer (Settings › «كود الدفع»)
        pay_qr: payQr(t.settings),
        // a scale on this PC's cable (the Windows program): the till shows «اقرا الميزان» when it is set up
        pc_scale: config.edition === 'desktop' ? await scaleCfg().then((c) => ({ on: c.on, auto: c.auto })).catch(() => null) : null },
      modules: Array.from(t.modules).sort(),
      branches: branches.filter((b) => s.allBranches || s.branchIds.includes(b.id)),
      // a free trial says so, and how long is left; a closed one gets its subscription screen instead of the app
      trial: await trialInfo(t.id, t.name),
    };
  });

  /** «اتحقق تاني» on the subscription screen: ask Control now, rather than at the next round, whether it was extended. */
  app.post('/me/trial/recheck', { config: { allowPending: true } }, async (req) => {
    const t = tenant(req);
    if (!(await hit(`rl:trialcheck:${t.id}`, 6, 600))) throw errors.rateLimited();
    try { await renewLease(t.id, staff(req).username); } catch { /* Control away: the screen says it is still closed */ }
    return { trial: await trialInfo(t.id, t.name) };
  });

  app.post('/auth/password', { config: { allowPending: true } }, async (req, reply) => {
    const s = staff(req), t = tenant(req);
    const b = z.object({ current: z.string().min(1).max(200), next: passwordSchema }).parse(req.body);
    if (b.current === b.next) throw errors.validation('New password must differ', 'كلمة المرور الجديدة لازم تختلف عن الحالية');
    const sv = await withTenant(t.id, async (c) => {
      const u = await row<any>(c, `SELECT password_hash FROM users WHERE id=$1 AND tenant_id=$2`, [s.id, t.id]);
      if (!u || !verifyPassword(b.current, u.password_hash)) throw errors.validation('Current password is wrong', 'كلمة المرور الحالية غير صحيحة');
      const r = await row<any>(c, `UPDATE users SET password_hash=$3, must_change_password=false, password_changed_at=now(), session_version=session_version+1 WHERE id=$1 AND tenant_id=$2 RETURNING session_version`, [s.id, t.id, hashPassword(b.next)]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'user.password_changed', target: { type: 'user', id: s.id, label: s.username } });
      return r!.session_version;
    });
    await issueStaffSession(reply, { id: s.id, tenantId: t.id, sv }); // other devices are signed out, this one stays in
    return { ok: true };
  });

  app.put('/me/preferences', async (req) => {
    const s = staff(req), t = tenant(req);
    // look: this staff member's own look over the store's (null = the store's again)
    const b = z.object({ mode: z.enum(['light', 'dark', 'auto']).optional(), locale: z.enum(['ar', 'en']).optional(),
      look: z.enum(LOOK_KEYS as [LookKey, ...LookKey[]]).nullable().optional() }).parse(req.body);
    await withTenant(t.id, (c) => c.query(`UPDATE users SET preferences = preferences || $3::jsonb WHERE id=$1 AND tenant_id=$2`, [s.id, t.id, JSON.stringify(b)]));
    return { ok: true };
  });
}

/** Public branding for the login page of one store (active stores only; nothing sensitive). */
export async function publicRoutes(app: FastifyInstance) {
  app.get('/store/:slug', async (req, reply) => {
    const { slug } = z.object({ slug: z.string().trim().min(1).max(60) }).parse(req.params);
    if (!(await hit(`rl:storeinfo:${req.ip}`, 120, 60))) throw errors.rateLimited();
    const t = await pone<any>(`SELECT slug, name, business_template, branding, status FROM tenants WHERE lower(slug)=lower($1) OR code=upper($1)`, [slug]);
    if (!t || t.status !== 'active') throw errors.notFound('Store');
    reply.header('Cache-Control', 'public, max-age=60');
    return { slug: t.slug, name: t.name, look: t.branding?.look, mode: t.branding?.mode, brand: t.branding?.brand, decor: decorFor(t.business_template, t.branding?.decor), logo_url: mediaUrl(t.branding?.logo_media_id, 'md'),
      hero: t.branding?.hero ?? 'art', hero_pick: t.branding?.hero_pick ?? 0, hero_urls: heroUrls(t.branding) };
  });
}

