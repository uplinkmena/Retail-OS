import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { config } from '../../config';
import { asPlatform, pone, pq, row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { DUMMY_HASH, hashPassword, tempPassword, verifyPassword } from '../../platform/crypto';
import { hit } from '../../platform/redis';
import { auditIn, platformAudit, platformAuditIn, type Actor } from '../../platform/audit';
import { actorOf, idParam, like, optText, page, passwordSchema, phone, slugSchema, usernameSchema } from '../../platform/http';
import { need, needModule, platformGuard, platformRole, sameOrigin, staff, tenant } from '../../platform/auth';
import { mediaUrl } from '../../platform/media';
import { publicUrlNow } from '../../platform/public-url';
import { num } from '../inventory/service';
import { DELIVERY_SKU } from '../pos/service';
import {
  type Mall, activeMembers, assignCourier, balances, courierHandIn, deliver, failDelivery, mallBySlug, outForDelivery, payStore,
  placeMallOrder, quoteMall, trackByToken,
} from './service';

/**
 * Four doors onto one mall, each with its own guard:
 *   /api/mall/v1/m/:slug …   the customer: the mall's shops, their goods, one checkout, a tracking link;
 *   /api/mall/v1/staff …     the mall's own people (a manager and couriers), with their own cookie;
 *   /api/v1/mall …           a shop's owner: invitations, which branch prepares, what the mall owes;
 *   /api/v1/platform/malls … UPLINK: opens a mall and hands its manager a first password, once.
 */

const MAX_FAILS = 5;
const LOCK_MINUTES = 15;
const SESSION_HOURS = 12;

const mallView = (m: any) => ({
  id: m.id, code: m.code, slug: m.slug, name: m.name, status: m.status, currency: m.currency, timezone: m.timezone, phone: m.phone, address: m.address,
  delivery_fee: num(m.delivery_fee), free_over: m.free_over === null ? null : num(m.free_over), min_order: num(m.min_order), eta_minutes: m.eta_minutes, accepting: m.accepting,
  branding: m.branding || {},
});

const lineSchema = z.object({ tenant_id: z.string().uuid(), variant_id: z.string().uuid(), qty: z.coerce.number().positive().max(999) });

/* ================================================================== the customer */

type PubReq = FastifyRequest & { mall: Mall };
const pubMall = (req: FastifyRequest) => (req as PubReq).mall;

export async function mallPublicRoutes(app: FastifyInstance) {
  app.register(async (m) => {
    m.addHook('preHandler', async (req) => {
      const p = z.object({ slug: z.string().trim().min(1).max(60) }).safeParse(req.params);
      if (!p.success) throw errors.notFound('Mall');
      if (!(await hit(`rl:mall:${req.ip}`, 300, 60))) throw errors.rateLimited();
      const mall = await mallBySlug(p.data.slug);
      if (!mall || mall.status !== 'active') throw errors.notFound('Mall');
      (req as PubReq).mall = mall;
    });

    m.get('/:slug', async (req, reply) => {
      const mall = pubMall(req);
      const stores = await activeMembers(mall.id);
      reply.header('Cache-Control', 'public, max-age=30');
      return {
        mall: mallView(mall),
        stores: stores.map((s) => ({ id: s.tenant_id, name: s.name, logo_url: mediaUrl(s.branding?.logo_media_id, 'sm'), brand: s.branding?.brand ?? null })),
      };
    });

    m.get('/:slug/stores/:store/catalog', async (req) => {
      const mall = pubMall(req);
      const { store } = z.object({ store: z.string().uuid() }).parse(req.params);
      const qs = z.object({ q: optText(60) }).parse(req.query || {});
      const { limit, offset } = page(req.query);
      const member = (await activeMembers(mall.id)).find((s) => s.tenant_id === store);
      if (!member) throw errors.notFound('Store');
      return withTenant(store, async (c) => {
        const where = ['p.tenant_id=$1', `p.status='active'`, `v.is_default`, `v.status='active'`, `(p.sku IS NULL OR (p.sku <> $2 AND left(p.sku, 2) <> '__')) AND p.menu_hidden IS NOT TRUE`, `p.kind <> 'service'`];
        const params: any[] = [store, DELIVERY_SKU];
        if (qs.q) { params.push(like(qs.q)); where.push(`(p.name ILIKE $${params.length} OR p.name_en ILIKE $${params.length})`); }
        // stock is the prep branch's shelf, since that is where the courier picks it up
        params.push(member.branch_id);
        const branchParam = params.length;
        const items = await rows<any>(c, `
          SELECT p.id, p.name, p.image_media_id, p.track_inventory, v.id AS variant_id, v.price, u.symbol AS unit_label,
                 coalesce((SELECT sum(sl.on_hand - sl.reserved) FROM stock_levels sl
                            JOIN warehouses w ON w.id=sl.warehouse_id AND w.tenant_id=sl.tenant_id AND w.status='active'
                           WHERE sl.tenant_id=p.tenant_id AND sl.variant_id=v.id AND ($${branchParam}::uuid IS NULL OR w.branch_id=$${branchParam} OR w.branch_id IS NULL)), 0) AS available
            FROM products p
            JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id
            JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id
           WHERE ${where.join(' AND ')}
           ORDER BY p.name LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, limit, offset]);
        return {
          store: { id: store, name: member.name },
          items: items.map((p) => ({
            id: p.id, variant_id: p.variant_id, name: p.name, price: num(p.price), unit_label: p.unit_label, image_url: mediaUrl(p.image_media_id, 'sm'),
            in_stock: !p.track_inventory || num(p.available) > 0,
          })),
          limit, offset,
        };
      });
    });

    m.post('/:slug/quote', async (req) => {
      const b = z.object({ lines: z.array(lineSchema).min(1).max(60) }).parse(req.body);
      return quoteMall(pubMall(req), b.lines);
    });

    m.post('/:slug/checkout', async (req, reply) => {
      const mall = pubMall(req);
      if (!(await hit(`rl:mall:checkout:${req.ip}`, 10, 3600))) throw errors.rateLimited();
      const b = z.object({
        name: z.string().trim().min(2).max(80), phone: z.string().trim().min(8).max(24).regex(/^[+0-9 ()-]+$/),
        address: z.object({ area: z.string().trim().min(2).max(80), street: z.string().trim().min(2).max(160), building: optText(40), floor: optText(20), landmark: optText(160) }),
        note: optText(300), lines: z.array(lineSchema).min(1).max(60),
      }).parse(req.body);
      const out = await placeMallOrder(mall, b as any);
      await platformAudit({ actor: { type: 'system', id: null, label: `mall:${mall.code}:customer`, ip: req.ip }, action: 'mall.order_placed', target: { type: 'mall_order', id: out.order.id, label: out.order.code }, after: { total: num(out.order.total) } }).catch(() => undefined);
      reply.code(201);
      return { code: out.order.code, total: num(out.order.total), track: out.track, eta_minutes: mall.eta_minutes };
    });
  }, { prefix: '/m' });

  /** The customer's link: whoever holds the token sees one order, and nothing else. */
  app.get('/track/:token', async (req) => {
    if (!(await hit(`rl:mall:track:${req.ip}`, 120, 60))) throw errors.rateLimited();
    const { token } = z.object({ token: z.string().trim().min(16).max(64) }).parse(req.params);
    const t = await trackByToken(token);
    if (!t) throw errors.notFound('Order');
    return { order: { ...t, subtotal: num(t.subtotal), delivery_fee: num(t.delivery_fee), total: num(t.total) } };
  });

  /* ================================================================ the mall's own people */

  app.post('/staff/login', async (req, reply) => {
    const b = z.object({ mall: z.string().trim().min(1).max(60), username: z.string().trim().min(1).max(60), password: z.string().min(1).max(200) }).parse(req.body);
    if (!(await hit(`rl:mall:login:${req.ip}`, 30, 300))) throw errors.rateLimited();
    const mall = await mallBySlug(b.mall);
    const u = mall ? await pone<any>(`SELECT * FROM mall_staff WHERE mall_id=$1 AND lower(username)=lower($2)`, [mall.id, b.username]) : null;
    const actor: Actor = { type: 'system', id: u?.id ?? null, label: `mall:${mall?.code ?? '?'}:${b.username.toLowerCase()}`, ip: req.ip };
    if (!mall || !u) { verifyPassword(b.password, DUMMY_HASH); throw errors.badLogin(); }
    if (u.locked_until && new Date(u.locked_until) > new Date()) throw errors.locked(Math.ceil((new Date(u.locked_until).getTime() - Date.now()) / 60000));
    if (!verifyPassword(b.password, u.password_hash)) {
      const fails = u.failed_logins + 1; const lock = fails >= MAX_FAILS;
      await pq(`UPDATE mall_staff SET failed_logins=$2, locked_until=$3 WHERE id=$1`, [u.id, lock ? 0 : fails, lock ? new Date(Date.now() + LOCK_MINUTES * 60000) : null]);
      await platformAudit({ actor, action: 'mall.login', result: 'denied', reason: lock ? 'bad_password_locked' : 'bad_password' }).catch(() => undefined);
      if (lock) throw errors.locked(LOCK_MINUTES);
      throw errors.badLogin();
    }
    if (u.status !== 'active') throw errors.badLogin();
    if (mall.status !== 'active') throw errors.storeInactive();
    await pq(`UPDATE mall_staff SET failed_logins=0, locked_until=NULL, last_login_at=now() WHERE id=$1`, [u.id]);
    await issueMallSession(reply, u);
    return { ok: true, must_change_password: u.must_change_password };
  });

  app.post('/staff/logout', async (_req, reply) => { reply.clearCookie(config.mallCookie, { path: '/' }); return { ok: true }; });

  app.register(async (s) => {
    s.addHook('preHandler', mallGuard(app));
    const mgr = { preHandler: onlyManager };

    s.get('/staff/me', { config: { allowPending: true } }, async (req) => {
      const w = who(req);
      return { user: { id: w.id, name: w.name, username: w.username, role: w.role, must_change_password: w.mustChange }, mall: mallView(w.mall) };
    });

    s.post('/staff/password', { config: { allowPending: true } }, async (req, reply) => {
      const w = who(req);
      const b = z.object({ current: z.string().min(1).max(200), next: passwordSchema }).parse(req.body);
      if (b.current === b.next) throw errors.validation('New password must differ', 'كلمة المرور الجديدة لازم تختلف عن الحالية');
      const u = await pone<any>(`SELECT password_hash FROM mall_staff WHERE id=$1`, [w.id]);
      if (!u || !verifyPassword(b.current, u.password_hash)) throw errors.validation('Current password is wrong', 'كلمة المرور الحالية غير صحيحة');
      const r = await pone<any>(`UPDATE mall_staff SET password_hash=$2, must_change_password=false, session_version=session_version+1 WHERE id=$1 RETURNING *`, [w.id, hashPassword(b.next)]);
      await issueMallSession(reply, r);
      return { ok: true };
    });

    /** The board. A manager sees every order; a courier sees theirs and the ready ones nobody has taken. */
    s.get('/staff/orders', async (req) => {
      const w = who(req);
      const q = z.object({ status: z.enum(['open', 'placed', 'preparing', 'ready', 'out_for_delivery', 'delivered', 'cancelled', 'all']).default('open') }).parse(req.query || {});
      const { limit, offset } = page(req.query);
      const where = ['o.mall_id=$1']; const params: any[] = [w.mall.id];
      if (q.status === 'open') where.push(`o.status IN ('placed','preparing','ready','out_for_delivery')`);
      else if (q.status !== 'all') { params.push(q.status); where.push(`o.status=$${params.length}`); }
      if (w.role === 'courier') { params.push(w.id); where.push(`(o.courier_id=$${params.length} OR (o.courier_id IS NULL AND o.status='ready'))`); }
      const items = await pq<any>(`SELECT o.id, o.code, o.status, o.customer_name, o.phone, o.address, o.note, o.subtotal, o.delivery_fee, o.total, o.placed_at, o.out_at, o.delivered_at, o.cancel_reason,
          o.courier_id, s.name AS courier_name,
          (SELECT json_agg(json_build_object('store', p.store_name, 'order_code', p.order_code, 'total', p.total, 'status', p.status, 'pickup_code', p.pickup_code, 'picked_up', p.picked_up_at IS NOT NULL) ORDER BY p.store_name)
             FROM mall_order_parts p WHERE p.mall_order_id=o.id) AS parts
        FROM mall_orders o LEFT JOIN mall_staff s ON s.id=o.courier_id WHERE ${where.join(' AND ')}
        ORDER BY (o.status IN ('ready','out_for_delivery')) DESC, o.placed_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, limit, offset]);
      return { items: items.map(orderView), limit, offset };
    });

    s.post('/staff/orders/:id/assign', mgr, async (req) => {
      const w = who(req); const { id } = idParam.parse(req.params);
      const b = z.object({ courier_id: z.string().uuid().nullable() }).parse(req.body);
      const r = await assignCourier(w.mall.id, id, b.courier_id);
      await audit(req, 'mall.order_assigned', { type: 'mall_order', id, label: r.code }, { courier_id: b.courier_id });
      return { ok: true };
    });

    s.post('/staff/orders/:id/out', async (req) => {
      const w = who(req); const { id } = idParam.parse(req.params);
      if (w.role !== 'courier') throw errors.forbidden('Only a courier carries an order');
      const r = await outForDelivery(w.mall.id, id, w.id);
      await audit(req, 'mall.order_out', { type: 'mall_order', id, label: r.code });
      return { ok: true };
    });

    s.post('/staff/orders/:id/deliver', async (req) => {
      const w = who(req); const { id } = idParam.parse(req.params);
      if (w.role !== 'courier') throw errors.forbidden('Only the courier who carried it delivers it');
      const r = await deliver(w.mall, id, { id: w.id, name: w.name });
      await audit(req, 'mall.order_delivered', { type: 'mall_order', id, label: r.code }, { total: num(r.total) });
      return { ok: true, total: num(r.total) };
    });

    s.post('/staff/orders/:id/fail', async (req) => {
      const w = who(req); const { id } = idParam.parse(req.params);
      const b = z.object({ reason: z.string().trim().min(3).max(300) }).parse(req.body);
      if (w.role === 'courier' && !(await pone(`SELECT 1 FROM mall_orders WHERE id=$1 AND courier_id=$2`, [id, w.id]))) throw errors.forbidden('Not your order');
      const r = await failDelivery(w.mall, id, b.reason, w.name);
      await audit(req, 'mall.order_cancelled', { type: 'mall_order', id, label: r.code }, undefined, b.reason);
      return { ok: true };
    });

    /* -------------------------------------------- the manager's desk */

    s.get('/staff/money', mgr, async (req) => {
      const w = who(req);
      const recent = await pq<any>(`SELECT l.id, l.at, l.kind, l.amount, l.note, l.by_label, t.name AS store, s.name AS courier, o.code AS order_code
        FROM mall_ledger l LEFT JOIN tenants t ON t.id=l.tenant_id LEFT JOIN mall_staff s ON s.id=l.courier_id LEFT JOIN mall_orders o ON o.id=l.mall_order_id
        WHERE l.mall_id=$1 ORDER BY l.id DESC LIMIT 50`, [w.mall.id]);
      return { ...(await balances(w.mall.id)), recent: recent.map((r) => ({ ...r, amount: num(r.amount) })) };
    });

    s.post('/staff/money/pay-store', mgr, async (req) => {
      const w = who(req);
      const b = z.object({ tenant_id: z.string().uuid(), amount: z.coerce.number().positive().max(10_000_000), note: optText(200) }).parse(req.body);
      await payStore(w.mall.id, b.tenant_id, b.amount, `manager:${w.username}`, b.note);
      await audit(req, 'mall.store_paid', { type: 'tenant', id: b.tenant_id, label: b.tenant_id }, { amount: b.amount });
      return { ok: true };
    });

    s.post('/staff/money/hand-in', mgr, async (req) => {
      const w = who(req);
      const b = z.object({ courier_id: z.string().uuid(), amount: z.coerce.number().positive().max(10_000_000), note: optText(200) }).parse(req.body);
      await courierHandIn(w.mall.id, b.courier_id, b.amount, `manager:${w.username}`, b.note);
      await audit(req, 'mall.courier_handed_in', { type: 'mall_staff', id: b.courier_id, label: b.courier_id }, { amount: b.amount });
      return { ok: true };
    });

    s.get('/staff/stores', mgr, async (req) => {
      const w = who(req);
      const items = await pq<any>(`SELECT m.tenant_id, t.name, t.slug, m.status, m.invited_at, m.decided_at,
          EXISTS (SELECT 1 FROM tenant_modules x WHERE x.tenant_id=m.tenant_id AND x.module='mall_mode' AND x.enabled) AS module_on
        FROM mall_members m JOIN tenants t ON t.id=m.tenant_id WHERE m.mall_id=$1 ORDER BY m.status, t.name`, [w.mall.id]);
      return { items };
    });

    /** An invitation, by the shop's address. The shop's owner decides; the mall cannot add a shop by itself. */
    s.post('/staff/stores', mgr, async (req, reply) => {
      const w = who(req);
      const b = z.object({ store: z.string().trim().min(1).max(60) }).parse(req.body);
      const t = await pone<any>(`SELECT id, name, status FROM tenants WHERE lower(slug)=lower($1) OR code=upper($1)`, [b.store]);
      if (!t || t.status !== 'active') throw errors.notFound('Store');
      const r = await pone<any>(`INSERT INTO mall_members (mall_id, tenant_id) VALUES ($1,$2)
        ON CONFLICT (mall_id, tenant_id) DO UPDATE SET status='invited', invited_at=now(), decided_at=NULL, decided_by=NULL
          WHERE mall_members.status IN ('declined','left','removed') RETURNING *`, [w.mall.id, t.id]);
      if (!r) throw errors.conflict('Already invited or a member', 'المحل ده متدعي أو عضو بالفعل');
      await audit(req, 'mall.store_invited', { type: 'tenant', id: t.id, label: t.name });
      reply.code(201);
      return { ok: true, name: t.name };
    });

    s.post('/staff/stores/:id/remove', mgr, async (req) => {
      const w = who(req); const { id } = idParam.parse(req.params);
      const r = await pone<any>(`UPDATE mall_members SET status='removed', decided_at=now() WHERE mall_id=$1 AND tenant_id=$2 AND status IN ('invited','active') RETURNING tenant_id`, [w.mall.id, id]);
      if (!r) throw errors.notFound('Member');
      await audit(req, 'mall.store_removed', { type: 'tenant', id, label: id });
      return { ok: true };
    });

    s.get('/staff/people', mgr, async (req) => {
      const w = who(req);
      return { items: await pq<any>(`SELECT id, username, name, phone, role, status, must_change_password, last_login_at, created_at FROM mall_staff WHERE mall_id=$1 ORDER BY role DESC, name`, [w.mall.id]) };
    });

    /** A new courier (or second manager). The first password is the answer, once. */
    s.post('/staff/people', mgr, async (req, reply) => {
      const w = who(req);
      const b = z.object({ name: z.string().trim().min(2).max(80), username: usernameSchema, phone, role: z.enum(['courier', 'manager']).default('courier') }).parse(req.body);
      const pw = tempPassword();
      const r = await pone<any>(`INSERT INTO mall_staff (mall_id, username, name, phone, role, password_hash) VALUES ($1,$2,$3,$4,$5,$6)
        ON CONFLICT (mall_id, lower(username)) DO NOTHING RETURNING id, username`, [w.mall.id, b.username, b.name, b.phone ?? null, b.role, hashPassword(pw)]);
      if (!r) throw errors.conflict('Username taken', 'اسم المستخدم ده موجود');
      await audit(req, 'mall.staff_created', { type: 'mall_staff', id: r.id, label: r.username }, { role: b.role });
      reply.code(201);
      return { id: r.id, username: r.username, temp_password: pw };
    });

    s.post('/staff/people/:id/reset', mgr, async (req) => {
      const w = who(req); const { id } = idParam.parse(req.params);
      const pw = tempPassword();
      const r = await pone<any>(`UPDATE mall_staff SET password_hash=$3, must_change_password=true, session_version=session_version+1, failed_logins=0, locked_until=NULL
        WHERE id=$1 AND mall_id=$2 RETURNING username`, [id, w.mall.id, hashPassword(pw)]);
      if (!r) throw errors.notFound('Person');
      await audit(req, 'mall.staff_password_reset', { type: 'mall_staff', id, label: r.username });
      return { ok: true, temp_password: pw };
    });

    s.post('/staff/people/:id/status', mgr, async (req) => {
      const w = who(req); const { id } = idParam.parse(req.params);
      const b = z.object({ status: z.enum(['active', 'disabled']) }).parse(req.body);
      if (id === w.id) throw errors.validation('You cannot switch yourself off', 'مينفعش توقف حسابك انت');
      const r = await pone<any>(`UPDATE mall_staff SET status=$3, session_version=session_version+1 WHERE id=$1 AND mall_id=$2 RETURNING username`, [id, w.mall.id, b.status]);
      if (!r) throw errors.notFound('Person');
      await audit(req, `mall.staff_${b.status}`, { type: 'mall_staff', id, label: r.username });
      return { ok: true };
    });

    s.put('/staff/settings', mgr, async (req) => {
      const w = who(req);
      const b = z.object({
        name: z.string().trim().min(2).max(120), phone, address: optText(300),
        delivery_fee: z.coerce.number().min(0).max(100000), free_over: z.coerce.number().min(0).max(10_000_000).nullable(),
        min_order: z.coerce.number().min(0).max(10_000_000), eta_minutes: z.coerce.number().int().min(10).max(24 * 60), accepting: z.boolean(),
      }).parse(req.body);
      await pq(`UPDATE malls SET name=$2, phone=$3, address=$4, delivery_fee=$5, free_over=$6, min_order=$7, eta_minutes=$8, accepting=$9 WHERE id=$1`,
        [w.mall.id, b.name, b.phone ?? null, b.address, b.delivery_fee, b.free_over, b.min_order, b.eta_minutes, b.accepting]);
      await audit(req, 'mall.settings', { type: 'mall', id: w.mall.id, label: w.mall.code }, b);
      return { ok: true };
    });
  });
}

const orderView = (o: any) => ({
  ...o, subtotal: num(o.subtotal), delivery_fee: num(o.delivery_fee), total: num(o.total),
  parts: (o.parts || []).map((p: any) => ({ ...p, total: num(p.total) })),
});

/* ------------------------------------------------------------------ the mall staff session */

type MallWho = { id: string; name: string; username: string; role: 'manager' | 'courier'; mustChange: boolean; mall: Mall };
const who = (req: FastifyRequest): MallWho => (req as any).mallStaff;

async function issueMallSession(reply: FastifyReply, u: { id: string; mall_id: string; session_version: number }) {
  const token = await reply.jwtSign({ k: 'm', sub: u.id, mid: u.mall_id, sv: u.session_version }, { expiresIn: `${SESSION_HOURS}h` });
  reply.setCookie(config.mallCookie, token, { path: '/', httpOnly: true, sameSite: 'lax', secure: config.secureCookies, maxAge: SESSION_HOURS * 3600 });
}

function mallGuard(app: FastifyInstance) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const bad = (ar = 'يلزم تسجيل الدخول') => reply.code(401).send({ error: 'unauthorized', message: 'Login required', message_ar: ar });
    const token = req.cookies?.[config.mallCookie];
    let p: any;
    try { if (!token) throw new Error('no cookie'); p = app.jwt.verify<any>(token); } catch { return bad(); }
    if (p.k !== 'm' || !p.sub || !p.mid) return bad();
    const u = await pone<any>(`SELECT s.*, row_to_json(m.*) AS mall FROM mall_staff s JOIN malls m ON m.id=s.mall_id WHERE s.id=$1 AND s.mall_id=$2`, [p.sub, p.mid]);
    if (!u || u.status !== 'active' || u.session_version !== Number(p.sv)) return bad('انتهت الجلسة، سجّل الدخول مرة أخرى');
    if (u.mall.status !== 'active') throw errors.storeInactive();
    if (req.method !== 'GET' && req.method !== 'HEAD' && !sameOrigin(req)) throw errors.csrf();
    const cfg: any = req.routeOptions?.config || {};
    if (u.must_change_password && !cfg.allowPending) return reply.code(403).send({ error: 'password_change_required', message: 'Change your password first', message_ar: 'غيّر كلمة المرور المؤقتة أولًا' });
    (req as any).mallStaff = { id: u.id, name: u.name, username: u.username, role: u.role, mustChange: u.must_change_password, mall: u.mall } satisfies MallWho;
  };
}

async function onlyManager(req: FastifyRequest) { if (who(req)?.role !== 'manager') throw errors.forbidden('Mall manager only'); }

async function audit(req: FastifyRequest, action: string, target: { type: string; id: string; label: string }, after?: any, reason?: string) {
  const w = who(req);
  await platformAudit({ actor: { type: 'system', id: w.id, label: `mall:${w.mall.code}:${w.username}`, ip: req.ip, ua: req.headers['user-agent'] as string },
    action, target, after, reason }).catch(() => undefined);
}

/* ================================================================== the shop's side */

export async function mallStoreRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('mall_mode'));

  app.get('/mall', { preHandler: need('settings.view') }, async (req) => {
    const t = tenant(req);
    const items = await pq<any>(`SELECT m.mall_id, m.branch_id, m.status, m.invited_at, m.decided_at, x.name, x.code, x.slug, x.phone, x.status AS mall_status
      FROM mall_members m JOIN malls x ON x.id=m.mall_id WHERE m.tenant_id=$1 ORDER BY (m.status='invited') DESC, x.name`, [t.id]);
    const money = await Promise.all(items.map(async (i) => ({ mall_id: i.mall_id, ...(await balances(i.mall_id, t.id)).stores[0] })));
    const orders = await pq<any>(`SELECT p.order_id, p.order_code, p.status, p.total, p.pickup_code, p.picked_up_at, o.code AS mall_code, o.status AS mall_status, o.placed_at, x.name AS mall_name
      FROM mall_order_parts p JOIN mall_orders o ON o.id=p.mall_order_id JOIN malls x ON x.id=p.mall_id WHERE p.tenant_id=$1 ORDER BY o.placed_at DESC LIMIT 30`, [t.id]);
    const branches = await withTenant(t.id, (c) => rows<any>(c, `SELECT id, name FROM branches WHERE tenant_id=$1 AND status='active' ORDER BY is_main DESC, name`, [t.id]));
    return {
      malls: items.map((i) => ({ ...i, owed: money.find((m) => m.mall_id === i.mall_id)?.owed ?? 0, paid: money.find((m) => m.mall_id === i.mall_id)?.paid ?? 0, due: money.find((m) => m.mall_id === i.mall_id)?.due ?? 0 })),
      orders: orders.map((o) => ({ ...o, total: num(o.total) })), branches,
    };
  });

  /** The owner's yes: the shop's goods appear in the mall, prepared by the branch chosen here. */
  app.post('/mall/:id/accept', { preHandler: need('settings.manage') }, async (req) => {
    const t = tenant(req); const s = staff(req); const { id } = idParam.parse(req.params);
    const b = z.object({ branch_id: z.string().uuid() }).parse(req.body);
    await withTenant(t.id, async (c) => {
      if (!(await row(c, `SELECT 1 FROM branches WHERE tenant_id=$1 AND id=$2 AND status='active'`, [t.id, b.branch_id]))) throw errors.notFound('Branch');
      const r = await row<any>(c, `UPDATE mall_members SET status='active', branch_id=$3, decided_at=now(), decided_by=$4 WHERE mall_id=$1 AND tenant_id=$2 AND status IN ('invited','active') RETURNING mall_id`, [id, t.id, b.branch_id, s.id]);
      if (!r) throw errors.notFound('Invitation');
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'mall.joined', target: { type: 'mall', id, label: id }, after: { branch_id: b.branch_id } });
    });
    return { ok: true };
  });

  app.post('/mall/:id/decline', { preHandler: need('settings.manage') }, async (req) => {
    const t = tenant(req); const s = staff(req); const { id } = idParam.parse(req.params);
    await withTenant(t.id, async (c) => {
      const r = await row<any>(c, `UPDATE mall_members SET status='declined', decided_at=now(), decided_by=$3 WHERE mall_id=$1 AND tenant_id=$2 AND status='invited' RETURNING mall_id`, [id, t.id, s.id]);
      if (!r) throw errors.notFound('Invitation');
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'mall.declined', target: { type: 'mall', id, label: id } });
    });
    return { ok: true };
  });

  /** Leaving stops new orders at once; orders already placed are finished and paid as usual. */
  app.post('/mall/:id/leave', { preHandler: need('settings.manage') }, async (req) => {
    const t = tenant(req); const s = staff(req); const { id } = idParam.parse(req.params);
    await withTenant(t.id, async (c) => {
      const r = await row<any>(c, `UPDATE mall_members SET status='left', decided_at=now(), decided_by=$3 WHERE mall_id=$1 AND tenant_id=$2 AND status='active' RETURNING mall_id`, [id, t.id, s.id]);
      if (!r) throw errors.notFound('Membership');
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'mall.left', target: { type: 'mall', id, label: id } });
    });
    return { ok: true };
  });
}

/* ================================================================== UPLINK */

export async function mallPlatformRoutes(app: FastifyInstance) {
  app.addHook('preHandler', platformGuard(app));

  app.get('/', async () => {
    const items = await pq<any>(`SELECT m.*, (SELECT count(*)::int FROM mall_members x WHERE x.mall_id=m.id AND x.status='active') AS stores,
        (SELECT count(*)::int FROM mall_orders o WHERE o.mall_id=m.id) AS orders FROM malls m ORDER BY m.created_at DESC`);
    return { items: items.map((m) => ({ ...mallView(m), stores: m.stores, orders: m.orders, created_at: m.created_at })) };
  });

  app.post('/', { preHandler: platformRole('owner', 'admin') }, async (req, reply) => {
    const b = z.object({
      name: z.string().trim().min(2).max(120), slug: slugSchema, phone, address: optText(300),
      currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).default('EGP'), timezone: z.string().default('Africa/Cairo'),
      delivery_fee: z.coerce.number().min(0).max(100000).default(0),
      manager: z.object({ name: z.string().trim().min(2).max(80), username: usernameSchema, phone }),
    }).parse(req.body);
    const pw = tempPassword();
    const out = await asPlatform(async (c) => {
      if (await row(c, `SELECT 1 FROM malls WHERE lower(slug)=lower($1)`, [b.slug])) throw errors.conflict('Slug taken', 'العنوان ده مستخدم لمول تاني');
      const n = await row<any>(c, `SELECT count(*)::int + 1 AS n FROM malls`);
      const m = await row<any>(c, `INSERT INTO malls (code, slug, name, phone, address, currency, timezone, delivery_fee) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [`ML${String(n!.n).padStart(4, '0')}`, b.slug, b.name, b.phone ?? null, b.address, b.currency, b.timezone, b.delivery_fee]);
      const u = await row<any>(c, `INSERT INTO mall_staff (mall_id, username, name, phone, role, password_hash) VALUES ($1,$2,$3,$4,'manager',$5) RETURNING id, username`,
        [m!.id, b.manager.username, b.manager.name, b.manager.phone ?? null, hashPassword(pw)]);
      await platformAuditIn(c, { actor: actorOf(req), action: 'mall.created', target: { type: 'mall', id: m!.id, label: `${m!.code} ${m!.name}` }, after: { slug: b.slug, manager: u!.username } });
      return { mall: m, manager: u };
    });
    reply.code(201);
    const base = publicUrlNow();
    return { mall: mallView(out.mall), manager: out.manager, temp_password: pw, links: { shop: `${base}/mall/${out.mall.slug}`, console: `${base}/mall-staff?mall=${encodeURIComponent(out.mall.slug)}` } };
  });

  app.post('/:id/status', { preHandler: platformRole('owner', 'admin') }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({ status: z.enum(['active', 'suspended']), reason: z.string().trim().min(3).max(300) }).parse(req.body);
    await asPlatform(async (c) => {
      const m = await row<any>(c, `UPDATE malls SET status=$2 WHERE id=$1 RETURNING code, name`, [id, b.status]);
      if (!m) throw errors.notFound('Mall');
      await platformAuditIn(c, { actor: actorOf(req), action: `mall.${b.status}`, target: { type: 'mall', id, label: `${m.code} ${m.name}` }, reason: b.reason });
    });
    return { ok: true };
  });

  /** The manager forgot the password. A temporary one, shown once; changed at the next login. */
  app.post('/:id/manager-password', { preHandler: platformRole('owner', 'admin', 'support') }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({ reason: z.string().trim().min(3).max(300) }).parse(req.body);
    const pw = tempPassword();
    const u = await asPlatform(async (c) => {
      const r = await row<any>(c, `UPDATE mall_staff SET password_hash=$2, must_change_password=true, session_version=session_version+1, failed_logins=0, locked_until=NULL, status='active'
        WHERE id = (SELECT id FROM mall_staff WHERE mall_id=$1 AND role='manager' ORDER BY created_at LIMIT 1) RETURNING id, username`, [id, hashPassword(pw)]);
      if (!r) throw errors.notFound('Manager');
      await platformAuditIn(c, { actor: actorOf(req), action: 'mall.manager_password_reset', target: { type: 'mall_staff', id: r.id, label: r.username }, reason: b.reason });
      return r;
    });
    return { ok: true, username: u.username, temp_password: pw };
  });
}
