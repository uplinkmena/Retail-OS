import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { config } from '../../config';
import { pone, row, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { redis, hit } from '../../platform/redis';
import { nextCounter } from '../catalog/service';
import { phoneCandidates, waPhone } from '../messaging/render';
import { openConnection } from '../messaging/service';
import { providerFor } from '../messaging/provider';
import { onCustomerCreated } from '../messaging/hooks';

/**
 * How a customer proves the phone is theirs.
 *
 * The code is made, kept and checked by UPLINK WA — this service never stores one — and it arrives on the
 * store's own WhatsApp number, so the customer sees the shop they are ordering from and not a stranger. The
 * pairing of request to phone is held here for ten minutes so a verified code cannot be replayed against a
 * different number, and a session is only ever issued for the number that was actually verified.
 */

const SESSION_DAYS = 30;
const PENDING_SECONDS = 600;
const pendingKey = (id: string) => `ros:otp:${id}`;

export type Shopper = { id: string; tenantId: string; name: string; phone: string; status: string };

export async function loadShopper(tenantId: string, id: string, sv: number): Promise<Shopper | null> {
  return withTenant(tenantId, async (c) => {
    const r = await row<any>(c, `SELECT id, name, phone, status, session_version FROM customers WHERE tenant_id=$1 AND id=$2`, [tenantId, id]);
    if (!r || r.status !== 'active' || r.session_version !== sv) return null;
    return { id: r.id, tenantId, name: r.name, phone: r.phone, status: r.status };
  });
}

export async function issue(reply: FastifyReply, s: { id: string; tenantId: string; sv: number }) {
  const token = await reply.jwtSign({ k: 'c', sub: s.id, tid: s.tenantId, sv: s.sv }, { expiresIn: `${SESSION_DAYS}d` });
  reply.setCookie(config.shopCookie, token, { path: '/', httpOnly: true, sameSite: 'lax', secure: config.secureCookies, maxAge: SESSION_DAYS * 86400 });
}

/** preHandler: a signed-in shopper. req.shopper is set; the store is already on the request from the shop guard. */
export function shopperGuard(app: FastifyInstance, required = true) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const t = (req as any).shop as { id: string } | undefined;
    const token = req.cookies?.[config.shopCookie];
    let p: any = null;
    try { if (token) p = app.jwt.verify<any>(token); } catch { p = null; }
    if (!p || p.k !== 'c' || !t || p.tid !== t.id) {
      if (!required) return;
      return reply.code(401).send({ error: 'unauthorized', message: 'Sign in first', message_ar: 'سجّل دخولك الأول' });
    }
    const shopper = await loadShopper(p.tid, p.sub, Number(p.sv));
    if (!shopper) {
      reply.clearCookie(config.shopCookie, { path: '/' });
      if (!required) return;
      return reply.code(401).send({ error: 'unauthorized', message: 'Sign in again', message_ar: 'سجّل دخولك تاني' });
    }
    (req as any).shopper = shopper;
  };
}
export const shopper = (req: FastifyRequest): Shopper => (req as any).shopper;

/* ------------------------------------------------------------------ routes */

export async function shopperAuthRoutes(app: FastifyInstance) {
  /** Step one: ask the store's own WhatsApp to send this number a code. */
  app.post('/:slug/login/start', async (req) => {
    const t = (req as any).shop;
    const b = z.object({ phone: z.string().trim().min(5).max(30), name: z.string().trim().max(80).optional() }).parse(req.body);
    const phone = waPhone(b.phone, t.country);
    if (!phone) throw errors.validation('That is not a phone number', 'الرقم مش صالح');
    // two ceilings: one so a single number is never flooded, one so one visitor cannot drain the store's credits
    if (!(await hit(`rl:otp:p:${t.id}:${phone}`, 3, 600))) throw errors.rateLimited('Too many codes for this number', );
    if (!(await hit(`rl:otp:ip:${req.ip}`, 10, 600))) throw errors.rateLimited();

    const conn = await withTenant(t.id, (c) => openConnection(c, t.id));
    if (!conn) throw errors.state('WhatsApp is not connected', 'واتساب {place} مش متربوط لسه، فمش هينفع تسجّل دخول');
    const sent = await providerFor(conn).sendOtp({ to: phone, name: b.name || null, reference: `login:${t.slug}` });
    const id = randomUUID();
    await redis.set(pendingKey(id), JSON.stringify({ requestId: sent.requestId, phone, tenantId: t.id, name: b.name || null }), 'EX', PENDING_SECONDS);
    return { pending_id: id, expires_in: sent.expiresIn, phone };
  });

  /** Step two: the code they read off WhatsApp. Right code, own number, new session. */
  app.post('/:slug/login/verify', async (req, reply) => {
    const t = (req as any).shop;
    const b = z.object({ pending_id: z.string().uuid(), code: z.string().trim().min(3).max(10), name: z.string().trim().max(80).optional() }).parse(req.body);
    if (!(await hit(`rl:otpv:${req.ip}`, 20, 600))) throw errors.rateLimited();
    const raw = await redis.get(pendingKey(b.pending_id));
    if (!raw) throw errors.state('The code expired', 'الكود انتهت صلاحيته — اطلب واحد جديد');
    const pending = JSON.parse(raw);
    if (pending.tenantId !== t.id) throw errors.forbidden('Wrong store');

    const conn = await withTenant(t.id, (c) => openConnection(c, t.id));
    if (!conn) throw errors.state('WhatsApp is not connected', 'واتساب {place} مش متربوط');
    const r = await providerFor(conn).verifyOtp(pending.requestId, b.code);
    if (!r.verified) throw errors.validation('Wrong code', r.attemptsLeft ? `الكود غلط — فاضل ${r.attemptsLeft} محاولة` : 'الكود غلط');
    await redis.del(pendingKey(b.pending_id)).catch(() => undefined);

    const name = (b.name || pending.name || '').trim();
    const cust = await withTenant(t.id, async (c) => {
      // the shop may already know this person under a locally written number; that is the same person
      const found = await row<any>(c, `SELECT id, name, phone, status, session_version FROM customers WHERE tenant_id=$1 AND phone = ANY($2::text[]) ORDER BY (phone = $3) DESC LIMIT 1`,
        [t.id, phoneCandidates(pending.phone, t.country), pending.phone]);
      if (found) {
        if (found.status !== 'active') throw errors.state('This account is blocked', 'الحساب ده موقوف — كلّم {place}');
        await c.query(`UPDATE customers SET last_login_at=now(), name=CASE WHEN $3 <> '' THEN $3 ELSE name END WHERE tenant_id=$1 AND id=$2`, [t.id, found.id, name]);
        // write it back the way whatsapp addresses it, so there is one spelling from now on
        if (found.phone !== pending.phone) {
          await c.query(`UPDATE customers SET phone=$3 WHERE tenant_id=$1 AND id=$2`, [t.id, found.id, pending.phone]).catch(() => undefined);
        }
        return { ...found, name: name || found.name };
      }
      const code = `CUS-${String(await nextCounter(c, t.id, 'customer')).padStart(6, '0')}`;
      const made = await row<any>(c, `INSERT INTO customers(tenant_id, code, name, phone, last_login_at) VALUES ($1,$2,$3,$4,now()) RETURNING id, name, status, session_version`,
        [t.id, code, name || pending.phone, pending.phone]);
      await onCustomerCreated(c, t.id, { id: made!.id, name: made!.name, phone: pending.phone });
      return made;
    });
    await issue(reply, { id: cust.id, tenantId: t.id, sv: cust.session_version });
    return { customer: { id: cust.id, name: cust.name, phone: pending.phone } };
  });

  app.post('/:slug/logout', async (req, reply) => {
    reply.clearCookie(config.shopCookie, { path: '/' });
    return { ok: true };
  });
}

/** Cuts every device a customer is signed in on — used when the shop blocks an account. */
export async function revokeShopper(tenantId: string, customerId: string): Promise<void> {
  await pone(`UPDATE customers SET session_version = session_version + 1 WHERE tenant_id=$1 AND id=$2`, [tenantId, customerId]);
}
