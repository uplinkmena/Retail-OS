import { FastifyInstance, FastifyRequest } from 'fastify';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { pq, withTenant, row } from '../../platform/db';
import { errors, ApiError } from '../../platform/errors';
import { config } from '../../config';
import { fromInternet, issueStaffSession, platformAdmin, platformRole } from '../../platform/auth';
import { hashPassword } from '../../platform/crypto';
import { hit } from '../../platform/redis';
import { passwordSchema } from '../../platform/http';
import { auditIn } from '../../platform/audit';
import { trialTypes, provision, readWelcome, trialSettings, publicTrialSettings, saveTrialSettings, sendFromUplinko } from './core';

/**
 * Control → Retail OS (contract §3). Internal only: a request that came through the public gateway is not one
 * Control made, so it is answered as if nothing were here. Every call is signed with the secret both sides read
 * from /root/.uplinko-trial-keys/retail-provision.secret: X-UCC-Timestamp, and X-UCC-Signature =
 * "sha256=" + hex(HMAC-SHA256(secret, timestamp + "." + rawBody)), within five minutes, compared in constant time.
 */
const WINDOW = 300;
function verifySigned(req: FastifyRequest): void {
  if (fromInternet(req)) throw errors.notFound('Route');
  const secret = config.trialProvisionSecret;
  if (!secret) throw new ApiError(503, 'not_configured', 'Trial provisioning is not configured', 'فتح التجارب مش متظبط على السيرفر ده');
  const ts = String(req.headers['x-ucc-timestamp'] || '');
  const sig = String(req.headers['x-ucc-signature'] || '');
  const bad = () => new ApiError(401, 'bad_signature', 'Signature missing, stale or wrong', 'التوقيع غلط أو قديم');
  if (!/^\d{9,12}$/.test(ts) || !sig.startsWith('sha256=')) throw bad();
  if (Math.abs(Math.floor(Date.now() / 1000) - Number(ts)) > WINDOW) throw bad();
  const raw = (req as any).rawBody ?? '';
  const want = Buffer.from(createHmac('sha256', secret).update(`${ts}.${raw}`).digest('hex'), 'utf8');
  const got = Buffer.from(sig.slice(7), 'utf8');
  if (want.length !== got.length || !timingSafeEqual(want, got)) throw bad();
}

const provisionIn = z.object({
  request_id: z.string().trim().min(3).max(60).regex(/^[A-Za-z0-9._:-]+$/),
  tenant_ref: z.string().trim().max(80).nullish(),
  license_key: z.string().trim().min(8).max(400),
  owner_name: z.string().trim().min(2).max(100),
  owner_phone: z.string().trim().min(8).max(20).regex(/^\+?[0-9 ()-]+$/),
  business_name: z.string().trim().min(2).max(100),
  business_type: z.string().trim().min(2).max(40),
  city: z.string().trim().max(100).nullish(),
  locale: z.enum(['ar', 'en']).nullish(),
});

/** Registered on its own, outside the platform guard: Control has no platform session, it has the signature. */
export async function trialControlRoutes(app: FastifyInstance) {
  // the signature is over the bytes Control sent, so they are kept before JSON turns them into an object
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    (req as any).rawBody = body;
    try { done(null, body ? JSON.parse(body as string) : {}); } catch { done(errors.validation('Bad JSON', 'بيانات مش مفهومة'), undefined); }
  });
  app.addHook('preHandler', async (req) => verifySigned(req));
  app.get('/types', async () => ({ items: trialTypes() }));
  app.post('/provision', async (req, reply) => {
    const b = provisionIn.parse(req.body);
    const out = await provision(b);
    reply.code(out.status);
    return out.body;
  });
}

/** The welcome link: who it is for, then the password — once. Public: the token is the only key. */
export async function welcomeRoutes(app: FastifyInstance) {
  app.get('/welcome', async (req) => {
    const q = z.object({ t: z.string().trim().min(20).max(80) }).parse(req.query || {});
    if (!(await hit(`rl:welcome:${req.ip}`, 30, 600))) throw errors.rateLimited();
    const w = await readWelcome(q.t);
    return { business: w.tenant.name, store: w.tenant.slug, name: w.user.name, username: w.user.username };
  });
  app.post('/welcome', async (req, reply) => {
    const b = z.object({ t: z.string().trim().min(20).max(80), password: passwordSchema }).parse(req.body);
    if (!(await hit(`rl:welcome:${req.ip}`, 30, 600))) throw errors.rateLimited();
    const w = await readWelcome(b.t);
    if (w.tenant.status !== 'active') throw errors.storeInactive();
    const sv = await withTenant(w.tenant.id, async (c) => {
      // used first, so two quick taps cannot both set a password
      const used = await row<any>(c, `UPDATE staff_login_links SET used_at=now() WHERE id=$1 AND used_at IS NULL RETURNING id`, [w.link.id]);
      if (!used) throw new ApiError(410, 'link_used', 'This link was used already', 'اللينك ده اتستخدم قبل كده — ادخل بكلمة السر اللي اخترتها');
      const r = await row<any>(c, `UPDATE users SET password_hash=$3, must_change_password=false, password_changed_at=now(), session_version=session_version+1, failed_logins=0, locked_until=NULL,
          last_login_at=now(), last_login_ip=$4 WHERE id=$1 AND tenant_id=$2 RETURNING session_version`, [w.user.id, w.tenant.id, hashPassword(b.password), req.ip]);
      await auditIn(c, { tenantId: w.tenant.id, actor: { type: 'user', id: w.user.id, label: w.user.username }, action: 'auth.welcome_password_set', target: { type: 'user', id: w.user.id, label: w.user.username } });
      return r!.session_version;
    });
    await issueStaffSession(reply, { id: w.user.id, tenantId: w.tenant.id, sv });
    return { ok: true, store: w.tenant.slug };
  });
}

/** The platform console's side: UPLINKO's WhatsApp for trial messages, the subscribe number, and the trials so far. */
export async function trialPlatformRoutes(p: FastifyInstance) {
  p.get('/trials', { preHandler: platformRole('owner', 'admin') }, async () => {
    const items = await pq<any>(`SELECT tp.request_id, tp.tenant_ref, tp.business_type, tp.status, tp.error, tp.welcome_sent_at, tp.created_at, tp.result, t.name, t.slug,
        l.mode, l.plan, l.expires_at FROM trial_provisions tp LEFT JOIN tenants t ON t.id=tp.tenant_id LEFT JOIN licenses l ON l.tenant_id=tp.tenant_id ORDER BY tp.created_at DESC LIMIT 200`);
    return { settings: publicTrialSettings(await trialSettings()), configured: !!config.trialProvisionSecret, types: trialTypes(), items };
  });
  p.put('/trials/settings', { preHandler: platformRole('owner') }, async (req) => {
    const b = z.object({ wa_base_url: z.string().trim().max(200).regex(/^(https?:\/\/[^\s]+)?$/).optional(), wa_api_key: z.string().max(400).nullish(),
      subscribe_phone: z.string().trim().max(20).regex(/^\+?[0-9 ()-]*$/).optional(), link_days: z.coerce.number().int().min(1).max(30).optional(),
      remind_days: z.coerce.number().int().min(1).max(10).optional() }).parse(req.body);
    const s = await saveTrialSettings(b, platformAdmin(req)?.email ?? null);
    return { settings: publicTrialSettings(s) };
  });
  /** A one-line test to a number the owner types — to see UPLINKO's WhatsApp really sends before a trial depends on it. */
  p.post('/trials/test', { preHandler: platformRole('owner') }, async (req) => {
    const b = z.object({ phone: z.string().trim().min(8).max(20) }).parse(req.body);
    return sendFromUplinko(b.phone, 'رسالة تجربة من UPLINKO Retail OS ✅', `trial-test:${Date.now()}`);
  });
}
