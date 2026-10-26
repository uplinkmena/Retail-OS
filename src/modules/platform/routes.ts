import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { config } from '../../config';
import { asPlatform, pone, pq, row, rows } from '../../platform/db';
import { hashPassword, verifyPassword, DUMMY_HASH, tempPassword } from '../../platform/crypto';
import { errors } from '../../platform/errors';
import { hit } from '../../platform/redis';
import { auditIn, platformAudit, platformAuditIn } from '../../platform/audit';
import { actorOf, hexColor, idParam, like, page, passwordSchema, phone, slugSchema, usernameSchema } from '../../platform/http';
import { trialPlatformRoutes } from '../trials/routes';
import { fromInternet, issuePlatformSession, platformAdmin, platformGuard, platformRole } from '../../platform/auth';
import { checkCode, newSecret, otpauthUri, recoveryCodes, recoveryHash } from '../../platform/totp';
import { seal, unseal } from '../../platform/crypto';
import QRCode from 'qrcode';
import { createStore } from './service';
import { TEMPLATES, templateByCode } from '../../catalog/templates';
import { LOOKS, LOOK_KEYS } from '../../catalog/themes';
import { moduleView, templateList } from '../features/routes';
import { platformCatalogRoutes } from './catalog-routes';
import { platformBrandRoutes } from './brand';
import { publicUrlNow } from '../../platform/public-url';
import { redeemSupport } from '../../platform/support';

const RESERVED_SLUGS = new Set(['admin', 'api', 'app', 'platform', 'login', 'media', 'www', 'uplink', 'retail', 'store', 'shop', 'health', 'static', 'assets']);

export async function platformRoutes(app: FastifyInstance) {
  app.post('/auth/login', async (req, reply) => {
    const b = z.object({ email: z.string().trim().toLowerCase().email().max(160), password: z.string().min(1).max(200), code: z.string().trim().max(20).optional() }).parse(req.body);
    if (!(await hit(`rl:plogin:ip:${req.ip}`, 10, 300))) throw errors.rateLimited();
    const a = await pone<any>(`SELECT id, email, password_hash, status, failed_logins, locked_until, session_version, totp_secret, totp_enabled_at, totp_last_step, recovery_hashes FROM platform_admins WHERE lower(email)=$1`, [b.email]);
    const actor = { ...actorOf(req), type: 'platform' as const, id: a?.id ?? null, label: `uplink:${b.email}` };
    if (!a) { verifyPassword(b.password, DUMMY_HASH); await platformAudit({ actor, action: 'platform.login', result: 'denied', reason: 'unknown' }); throw errors.badLogin(); }
    if (a.locked_until && new Date(a.locked_until) > new Date()) throw errors.locked(Math.ceil((new Date(a.locked_until).getTime() - Date.now()) / 60000));
    const fail = async (reason: string) => {
      const fails = a.failed_logins + 1, lock = fails >= 5;
      await pq(`UPDATE platform_admins SET failed_logins=$2, locked_until=$3 WHERE id=$1`, [a.id, lock ? 0 : fails, lock ? new Date(Date.now() + 15 * 60000) : null]);
      await platformAudit({ actor, action: 'platform.login', result: 'denied', reason });
    };
    // from the internet, an account without two-step never gets in — said before the password is even checked
    if (fromInternet(req) && !a.totp_enabled_at) {
      verifyPassword(b.password, DUMMY_HASH);
      await platformAudit({ actor, action: 'platform.login', result: 'denied', reason: 'two_step_off_internet' });
      throw errors.denied('Two-step sign-in must be on to sign in from the internet', 'لوحة المنصة من الإنترنت محتاجة التحقق بخطوتين — فعّله الأول من شبكة المكتب أو Tailscale');
    }
    if (!verifyPassword(b.password, a.password_hash) || a.status !== 'active') { await fail(a.status !== 'active' ? 'disabled' : 'bad_password'); throw errors.badLogin(); }
    let how = 'password';
    if (a.totp_enabled_at) {
      if (!b.code) return { ok: false, two_step: true };
      const step = checkCode(unseal(a.totp_secret), b.code, a.totp_last_step == null ? null : Number(a.totp_last_step));
      if (step != null && (await pone(`UPDATE platform_admins SET totp_last_step=$2 WHERE id=$1 AND (totp_last_step IS NULL OR totp_last_step < $2) RETURNING id`, [a.id, step]))) how = 'totp';
      else if (await pone(`UPDATE platform_admins SET recovery_hashes=array_remove(recovery_hashes, $2) WHERE id=$1 AND $2 = ANY(recovery_hashes) RETURNING id`, [a.id, recoveryHash(b.code)])) how = 'recovery_code';
      else { await fail('bad_code'); throw errors.validation('Wrong code', 'الكود غلط أو خلص وقته — اكتب الكود اللي ظاهر دلوقتي في التطبيق'); }
    }
    await pq(`UPDATE platform_admins SET failed_logins=0, locked_until=NULL, last_login_at=now() WHERE id=$1`, [a.id]);
    await platformAudit({ actor, action: 'platform.login', after: { how, internet: fromInternet(req) } });
    await issuePlatformSession(reply, { id: a.id, sv: a.session_version });
    return { ok: true };
  });
  /**
   * The support door. No session is needed to walk through it — that is the point — so it is rate-limited
   * hard by address, the code is compared as a hash in constant time, and it works exactly once.
   */
  app.post('/auth/support', async (req, reply) => {
    const b = z.object({ code: z.string().trim().min(8).max(40) }).parse(req.body);
    if (!(await hit(`rl:support:ip:${req.ip}`, 10, 900))) throw errors.rateLimited();
    const r = await redeemSupport(b.code, req.ip);
    const seconds = Math.max(60, Math.floor((new Date(r.expires_at).getTime() - Date.now()) / 1000));
    await issuePlatformSession(reply, { id: r.id, sv: r.sv, seconds });
    return { ok: true, expires_at: r.expires_at };
  });

  app.post('/auth/logout', async (_req, reply) => { reply.clearCookie(config.platformCookie, { path: '/' }); return { ok: true }; });

  await app.register(async (p) => {
    p.addHook('preHandler', platformGuard(app));

    p.get('/me', async (req) => ({ admin: platformAdmin(req) }));

    p.post('/auth/password', async (req, reply) => {
      const b = z.object({ current: z.string().min(1).max(200), next: passwordSchema }).parse(req.body);
      const me = platformAdmin(req);
      const a = await pone<any>(`SELECT password_hash FROM platform_admins WHERE id=$1`, [me.id]);
      if (!a || !verifyPassword(b.current, a.password_hash)) throw errors.validation('Current password is wrong', 'كلمة المرور الحالية غير صحيحة');
      const r = await pone<any>(`UPDATE platform_admins SET password_hash=$2, session_version=session_version+1 WHERE id=$1 RETURNING session_version`, [me.id, hashPassword(b.next)]);
      await platformAudit({ actor: actorOf(req), action: 'platform.password_changed' });
      await issuePlatformSession(reply, { id: me.id, sv: r.session_version }); // other sessions end, this one stays
      return { ok: true };
    });

    /* ---------- two-step sign-in ---------- */
    const mine = (req: any) => pone<any>(`SELECT * FROM platform_admins WHERE id=$1`, [platformAdmin(req).id]);
    p.get('/auth/2fa', async (req) => {
      const a = await mine(req);
      return { enabled: !!a.totp_enabled_at, enabled_at: a.totp_enabled_at, recovery_left: (a.recovery_hashes || []).length, internet: fromInternet(req) };
    });
    /** A new secret, kept aside until the first code from the app proves it was scanned. */
    p.post('/auth/2fa/setup', async (req) => {
      const b = z.object({ password: z.string().min(1).max(200) }).parse(req.body);
      const a = await mine(req);
      if (a.totp_enabled_at) throw errors.state('Already on', 'التحقق بخطوتين شغال بالفعل');
      if (!verifyPassword(b.password, a.password_hash)) throw errors.validation('Password is wrong', 'كلمة المرور غلط');
      const secret = newSecret();
      await pq(`UPDATE platform_admins SET totp_pending=$2 WHERE id=$1`, [a.id, seal(secret)]);
      const uri = otpauthUri(secret, a.email);
      return { secret, uri, qr: await QRCode.toString(uri, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) };
    });
    p.post('/auth/2fa/enable', async (req, reply) => {
      const b = z.object({ code: z.string().trim().max(20) }).parse(req.body);
      const a = await mine(req);
      if (a.totp_enabled_at) throw errors.state('Already on', 'التحقق بخطوتين شغال بالفعل');
      if (!a.totp_pending) throw errors.state('Start again', 'ابدأ من الأول');
      const secret = unseal(a.totp_pending); const step = checkCode(secret, b.code);
      if (step == null) throw errors.validation('Wrong code', 'الكود غلط — اكتب الكود اللي ظاهر دلوقتي في التطبيق');
      const codes = recoveryCodes();
      const r = await pone<any>(`UPDATE platform_admins SET totp_secret=$2, totp_pending=NULL, totp_enabled_at=now(), totp_last_step=$3, recovery_hashes=$4, session_version=session_version+1 WHERE id=$1 RETURNING session_version`,
        [a.id, seal(secret), step, codes.map(recoveryHash)]);
      await platformAudit({ actor: actorOf(req), action: 'platform.2fa_enabled' });
      await issuePlatformSession(reply, { id: a.id, sv: r.session_version }); // other sessions end, this one stays
      return { ok: true, recovery_codes: codes };
    });
    p.post('/auth/2fa/recovery', async (req) => {
      const b = z.object({ code: z.string().trim().max(20) }).parse(req.body);
      const a = await mine(req);
      if (!a.totp_enabled_at) throw errors.state('Off', 'التحقق بخطوتين مقفول');
      const step = checkCode(unseal(a.totp_secret), b.code, a.totp_last_step == null ? null : Number(a.totp_last_step));
      if (step == null) throw errors.validation('Wrong code', 'الكود غلط');
      const codes = recoveryCodes();
      await pq(`UPDATE platform_admins SET recovery_hashes=$2, totp_last_step=$3 WHERE id=$1`, [a.id, codes.map(recoveryHash), step]);
      await platformAudit({ actor: actorOf(req), action: 'platform.2fa_recovery_renewed' });
      return { recovery_codes: codes };
    });
    p.post('/auth/2fa/disable', async (req) => {
      const b = z.object({ password: z.string().min(1).max(200), code: z.string().trim().max(20) }).parse(req.body);
      if (fromInternet(req)) throw errors.denied('Not from the internet', 'قفل التحقق بخطوتين من شبكة المكتب أو Tailscale بس');
      const a = await mine(req);
      if (!a.totp_enabled_at) return { ok: true };
      if (!verifyPassword(b.password, a.password_hash)) throw errors.validation('Password is wrong', 'كلمة المرور غلط');
      const ok = checkCode(unseal(a.totp_secret), b.code, a.totp_last_step == null ? null : Number(a.totp_last_step)) != null || (a.recovery_hashes || []).includes(recoveryHash(b.code));
      if (!ok) throw errors.validation('Wrong code', 'الكود غلط');
      await pq(`UPDATE platform_admins SET totp_secret=NULL, totp_pending=NULL, totp_enabled_at=NULL, totp_last_step=NULL, recovery_hashes='{}' WHERE id=$1`, [a.id]);
      await platformAudit({ actor: actorOf(req), action: 'platform.2fa_disabled' });
      return { ok: true };
    });

    p.get('/catalog', async () => ({ templates: templateList(), looks: LOOKS, modules: moduleView(new Set()) }));

    p.get('/overview', async () => {
      const c = await pone<any>(`SELECT count(*)::int AS total, count(*) FILTER (WHERE status='active')::int AS active, count(*) FILTER (WHERE status='suspended')::int AS suspended,
        count(*) FILTER (WHERE created_at > now() - interval '30 days')::int AS new_30d FROM tenants`);
      const byTemplate = await pq<any>(`SELECT business_template AS code, count(*)::int AS n FROM tenants WHERE status <> 'archived' GROUP BY 1 ORDER BY 2 DESC`);
      const recent = await pq<any>(`SELECT id, code, slug, name, business_template, status, created_at FROM tenants ORDER BY created_at DESC LIMIT 8`);
      const staff = await pone<any>(`SELECT count(*)::int AS n FROM users WHERE deleted_at IS NULL AND status='active'`);
      return { tenants: c, staff_active: staff.n, by_template: byTemplate.map((x) => ({ ...x, ar: templateByCode(x.code)?.ar ?? x.code, en: templateByCode(x.code)?.en ?? x.code })), recent };
    });

    p.get('/slug-check', async (req) => {
      const { slug } = z.object({ slug: z.string().max(60) }).parse(req.query);
      const s = slugSchema.safeParse(slug);
      if (!s.success) return { ok: false, reason: 'format' };
      if (RESERVED_SLUGS.has(s.data)) return { ok: false, reason: 'reserved' };
      return { ok: !(await pone(`SELECT 1 FROM tenants WHERE lower(slug)=$1`, [s.data])), slug: s.data };
    });

    p.get('/tenants', async (req) => {
      const f = z.object({ q: z.string().max(80).optional(), status: z.enum(['active', 'suspended', 'archived']).optional(), template: z.string().max(40).optional() }).parse(req.query || {});
      const { limit, offset } = page(req.query);
      const where = ['true'], params: any[] = [];
      if (f.q) { params.push(like(f.q)); where.push(`(t.name ILIKE $${params.length} OR t.slug ILIKE $${params.length} OR t.code ILIKE $${params.length} OR t.phone ILIKE $${params.length})`); }
      if (f.status) { params.push(f.status); where.push(`t.status=$${params.length}`); }
      if (f.template) { params.push(f.template); where.push(`t.business_template=$${params.length}`); }
      const total = (await pone<any>(`SELECT count(*)::int AS n FROM tenants t WHERE ${where.join(' AND ')}`, params))!.n;
      const items = await pq<any>(`SELECT t.id, t.code, t.slug, t.name, t.business_template, t.status, t.phone, t.city, t.created_at,
        (SELECT count(*)::int FROM branches b WHERE b.tenant_id=t.id) AS branches, (SELECT count(*)::int FROM users u WHERE u.tenant_id=t.id AND u.deleted_at IS NULL) AS staff
        FROM tenants t WHERE ${where.join(' AND ')} ORDER BY t.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, limit, offset]);
      return { total, items: items.map((x) => ({ ...x, template_name: templateByCode(x.business_template)?.ar ?? x.business_template })) };
    });

    p.get('/tenants/:id', async (req) => {
      const { id } = idParam.parse(req.params);
      return asPlatform(async (c) => {
        const t = await row<any>(c, `SELECT * FROM tenants WHERE id=$1`, [id]);
        if (!t) throw errors.notFound('Store');
        const mods = new Set((await rows<any>(c, `SELECT module FROM tenant_modules WHERE tenant_id=$1 AND enabled`, [id])).map((m) => m.module));
        const branches = await rows<any>(c, `SELECT id, code, name, city, is_main, status FROM branches WHERE tenant_id=$1 ORDER BY is_main DESC, name`, [id]);
        const owners = await rows<any>(c, `SELECT id, username, name, phone, status, last_login_at, must_change_password FROM users WHERE tenant_id=$1 AND is_owner AND deleted_at IS NULL ORDER BY created_at`, [id]);
        const counts = await row<any>(c, `SELECT (SELECT count(*)::int FROM users WHERE tenant_id=$1 AND deleted_at IS NULL) AS staff, (SELECT count(*)::int FROM roles WHERE tenant_id=$1) AS roles, (SELECT count(*)::int FROM warehouses WHERE tenant_id=$1) AS warehouses`, [id]);
        const activity = await rows<any>(c, `SELECT id, at, actor_label, action, target_label, result FROM platform_audit_log WHERE tenant_id=$1 ORDER BY id DESC LIMIT 15`, [id]);
        return { tenant: { ...t, template_name: templateByCode(t.business_template)?.ar }, modules: moduleView(mods, t.business_template), branches, owners, counts, activity };
      });
    });

    p.post('/tenants', { preHandler: platformRole('owner', 'admin') }, async (req, reply) => {
      const b = z.object({
        template: z.string().refine((c) => !!templateByCode(c), 'unknown template'),
        name: z.string().trim().min(2).max(120),
        slug: slugSchema.refine((s) => !RESERVED_SLUGS.has(s), 'reserved'),
        phone,
        currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).default('EGP'),
        timezone: z.string().default('Africa/Cairo'),
        locale: z.enum(['ar', 'en']).default('ar'),
        look: z.enum(LOOK_KEYS as [string, ...string[]]).optional(),
        brand: hexColor.optional(),
        branch: z.object({ name: z.string().trim().min(2).max(80), city: z.string().trim().max(80).nullish(), address: z.string().trim().max(300).nullish(), phone }),
        owner: z.object({ name: z.string().trim().min(2).max(80), username: usernameSchema, phone, password: passwordSchema.optional() }),
      }).parse(req.body);
      const r = await createStore({ ...b, look: b.look as any }, actorOf(req));
      reply.code(201);
      return { tenant: r.tenant, owner: r.owner, temp_password: r.temp_password, login: { store: r.tenant.slug, username: r.owner.username, url: `${publicUrlNow()}/login?store=${encodeURIComponent(r.tenant.slug)}` } };
    });

    p.post('/tenants/:id/status', { preHandler: platformRole('owner', 'admin') }, async (req) => {
      const { id } = idParam.parse(req.params);
      const b = z.object({ status: z.enum(['active', 'suspended', 'archived']), reason: z.string().trim().min(3).max(300) }).parse(req.body);
      return asPlatform(async (c) => {
        const t = await row<any>(c, `SELECT id, code, name, status FROM tenants WHERE id=$1 FOR UPDATE`, [id]);
        if (!t) throw errors.notFound('Store');
        await c.query(`UPDATE tenants SET status=$2, status_reason=$3 WHERE id=$1`, [id, b.status, b.reason]);
        const actor = actorOf(req);
        await platformAuditIn(c, { tenantId: id, actor, action: `tenant.${b.status}`, target: { type: 'tenant', id, label: `${t.code} ${t.name}` }, before: { status: t.status }, after: { status: b.status }, reason: b.reason });
        await auditIn(c, { tenantId: id, actor, action: 'store.status', before: { status: t.status }, after: { status: b.status }, reason: b.reason });
        return { ok: true };
      });
    });

    /** Support flow: the store owner forgot the password. A temporary one is shown once; the owner must change it at login. */
    p.post('/tenants/:id/owner-password', { preHandler: platformRole('owner', 'admin', 'support') }, async (req) => {
      const { id } = idParam.parse(req.params);
      const b = z.object({ user_id: z.string().uuid(), reason: z.string().trim().min(3).max(300) }).parse(req.body);
      const pw = tempPassword();
      await asPlatform(async (c) => {
        const u = await row<any>(c, `SELECT id, username FROM users WHERE id=$1 AND tenant_id=$2 AND is_owner AND deleted_at IS NULL`, [b.user_id, id]);
        if (!u) throw errors.notFound('Owner');
        await c.query(`UPDATE users SET password_hash=$3, must_change_password=true, session_version=session_version+1, failed_logins=0, locked_until=NULL WHERE id=$1 AND tenant_id=$2`, [u.id, id, hashPassword(pw)]);
        const actor = actorOf(req);
        await platformAuditIn(c, { tenantId: id, actor, action: 'tenant.owner_password_reset', target: { type: 'user', id: u.id, label: u.username }, reason: b.reason });
        await auditIn(c, { tenantId: id, actor, action: 'user.password_reset', target: { type: 'user', id: u.id, label: u.username }, reason: `UPLINKO support: ${b.reason}` });
      });
      return { ok: true, temp_password: pw };
    });

    p.get('/audit', async (req) => {
      const { limit, offset } = page(req.query);
      const f = z.object({ q: z.string().max(80).optional() }).parse(req.query || {});
      const params: any[] = [];
      let where = 'true';
      if (f.q) { params.push(like(f.q)); where = `(actor_label ILIKE $1 OR action ILIKE $1 OR target_label ILIKE $1)`; }
      const total = (await pone<any>(`SELECT count(*)::int AS n FROM platform_audit_log WHERE ${where}`, params))!.n;
      const items = await pq<any>(`SELECT id, at, actor_label, action, tenant_id, target_type, target_label, result, reason, ip, before, after FROM platform_audit_log WHERE ${where} ORDER BY id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, limit, offset]);
      return { total, items };
    });

    p.get('/templates', async () => ({ templates: TEMPLATES.map((t) => ({ ...t })) }));
    await p.register(platformCatalogRoutes);
    await p.register(platformBrandRoutes);
    await p.register(trialPlatformRoutes);
  });
}
