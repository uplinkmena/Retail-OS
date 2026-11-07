import { FastifyInstance, FastifyRequest } from 'fastify';
import { customerLook } from '../../catalog/templates';
import { z } from 'zod';
import { pone, pq, row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, like, optText } from '../../platform/http';
import { need, needModule, staff, tenant, tenantCtxIn, type TenantCtx } from '../../platform/auth';
import { auditIn } from '../../platform/audit';
import { randomToken, sha256 } from '../../platform/crypto';
import { hit } from '../../platform/redis';
import { mediaUrl } from '../../platform/media';
import { invSettings, num } from '../inventory/service';
import { placeOrder, type OrderCtx } from '../orders/orders';
import { waPhone } from '../messaging/render';

/**
 * The kiosk: a screen in the aisle a customer serves themselves at.
 *
 * It is a device, not a person. It holds a token the shop minted and typed into it once; the token names
 * one branch and one mode. In `price_check` mode it may look a product up by barcode or name and read the
 * shelf price. In `order` mode it may also place a pickup order for the customer standing in front of it —
 * who types their name and phone, gets a pickup code, and pays at the counter. That is all. It has no
 * permissions, no staff session, no cookie, and it is metered by address before the token is even read,
 * because a screen in a public aisle is the most exposed thing the shop owns.
 */

/* ------------------------------------------------------------------ the shop's side */

const view = (r: any) => ({ id: r.id, name: r.name, branch_id: r.branch_id, branch_name: r.branch_name ?? null, mode: r.mode, hint: r.token_hint, status: r.status, last_seen_at: r.last_seen_at, created_at: r.created_at });

export async function kioskAdminRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('kiosk'));

  app.get('/kiosks', { preHandler: need('branch.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({
      devices: (await rows<any>(c, `SELECT k.*, b.name AS branch_name FROM kiosk_devices k JOIN branches b ON b.id = k.branch_id AND b.tenant_id = k.tenant_id WHERE k.tenant_id=$1 ORDER BY k.created_at DESC`, [t.id])).map(view),
      branches: await rows<any>(c, `SELECT id, name FROM branches WHERE tenant_id=$1 ORDER BY name`, [t.id]),
    }));
  });

  /** Mints a device. The token is the answer, once. */
  app.post('/kiosks', { preHandler: need('branch.manage') }, async (req, reply) => {
    const t = tenant(req); const s = staff(req);
    const b = z.object({ name: z.string().trim().min(2).max(60), branch_id: z.string().uuid(), mode: z.enum(['price_check', 'order']).default('price_check') }).parse(req.body);
    if (b.mode === 'order' && !t.modules.has('online_store')) throw errors.moduleOff('online_store');
    const token = `rosk_kiosk_${randomToken(18)}`;
    const out = await withTenant(t.id, async (c) => {
      if (!(await row(c, `SELECT 1 FROM branches WHERE id=$1 AND tenant_id=$2`, [b.branch_id, t.id]))) throw errors.notFound('Branch');
      const r = await row<any>(c, `INSERT INTO kiosk_devices (tenant_id, branch_id, name, mode, token_hash, token_hint, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [t.id, b.branch_id, b.name, b.mode, sha256(token), `…${token.slice(-4)}`, s.id]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'kiosk.created', branchId: b.branch_id, target: { type: 'kiosk', id: r!.id, label: b.name }, after: { mode: b.mode, hint: r!.token_hint } });
      return r;
    });
    reply.code(201);
    return { device: view(out), token };
  });

  app.put('/kiosks/:id', { preHandler: need('branch.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ name: z.string().trim().min(2).max(60).optional(), mode: z.enum(['price_check', 'order']).optional() }).parse(req.body || {});
    if (b.mode === 'order' && !t.modules.has('online_store')) throw errors.moduleOff('online_store');
    return withTenant(t.id, async (c) => {
      const r = await row<any>(c, `UPDATE kiosk_devices SET name=coalesce($3, name), mode=coalesce($4, mode) WHERE tenant_id=$1 AND id=$2 AND status='active' RETURNING *`, [t.id, id, b.name ?? null, b.mode ?? null]);
      if (!r) throw errors.notFound('Kiosk');
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'kiosk.updated', target: { type: 'kiosk', id, label: r.name }, after: { name: r.name, mode: r.mode } });
      return view(r);
    });
  });

  /** Dead on the very next request: the door re-reads the device every time. */
  app.post('/kiosks/:id/revoke', { preHandler: need('branch.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const r = await row<any>(c, `UPDATE kiosk_devices SET status='revoked', revoked_at=now() WHERE tenant_id=$1 AND id=$2 AND status='active' RETURNING *`, [t.id, id]);
      if (!r) throw errors.notFound('Active kiosk');
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'kiosk.revoked', target: { type: 'kiosk', id, label: r.name } });
      return view(r);
    });
  });
}

/* ------------------------------------------------------------------ the device's side */

type Device = { id: string; tenantId: string; branchId: string; name: string; mode: 'price_check' | 'order'; tenant: TenantCtx };
const device = (req: FastifyRequest): Device => (req as any).kiosk;

/** Authenticates the device. Metered by address first; an unknown token learns nothing. */
async function kioskGuard(req: FastifyRequest): Promise<void> {
  if (!(await hit(`rl:kiosk:ip:${req.ip}`, 240, 60))) throw errors.rateLimited();
  const h = String(req.headers['x-kiosk-token'] || (req.query as any)?.token || '').trim();
  if (!h) throw errors.unauthorized('A kiosk token is required');
  const k = await pone<any>(`SELECT k.id, k.tenant_id, k.branch_id, k.name, k.mode, k.status, k.last_seen_at, t.status AS tenant_status
      FROM kiosk_devices k JOIN tenants t ON t.id = k.tenant_id WHERE k.token_hash=$1`, [sha256(h)]);
  if (!k) throw errors.unauthorized('That kiosk is not recognised');
  if (k.status !== 'active') throw errors.unauthorized('This kiosk was switched off');
  if (k.tenant_status !== 'active') throw errors.storeInactive();
  const tctx = await withTenant(k.tenant_id, (c) => tenantCtxIn(c, k.tenant_id));
  if (!tctx || !tctx.modules.has('kiosk')) throw errors.moduleOff('kiosk');
  (req as any).kiosk = { id: k.id, tenantId: k.tenant_id, branchId: k.branch_id, name: k.name, mode: k.mode, tenant: tctx } satisfies Device;
  if (!k.last_seen_at || Date.now() - new Date(k.last_seen_at).getTime() > 5 * 60_000) pq(`UPDATE kiosk_devices SET last_seen_at=now() WHERE id=$1`, [k.id]).catch(() => undefined);
}

export async function kioskRoutes(app: FastifyInstance) {
  app.addHook('preHandler', kioskGuard);

  /** Who am I and what may I do — the first thing the screen asks when it boots. */
  app.get('/me', async (req) => {
    const d = device(req); const t = d.tenant;
    const branch = await withTenant(t.id, (c) => row<any>(c, `SELECT id, name, address FROM branches WHERE tenant_id=$1 AND id=$2`, [t.id, d.branchId]));
    return { device: { id: d.id, name: d.name, mode: d.mode }, store: { name: t.name, currency: t.currency, locale: t.locale, branding: { logo_url: mediaUrl(t.branding?.logo_media_id, 'md'), brand: t.branding?.brand ?? null, look: customerLook(t.branding?.look, t.template) } }, branch };
  });

  /** A barcode or a few letters → the shelf price, the photo, and whether it is on the shelf here. */
  app.get('/lookup', async (req) => {
    const d = device(req); const t = d.tenant;
    const q = z.object({ code: optText(60), q: optText(60) }).parse(req.query || {});
    if (!q.code && !q.q) throw errors.validation('Scan a barcode or type a name', 'امسح باركود أو اكتب اسم');
    return withTenant(t.id, async (c) => {
      const items = await rows<any>(c, `
        SELECT p.id, p.name, p.name_en, p.image_media_id, v.id AS variant_id, v.price, u.symbol AS unit_label, p.kind,
               coalesce((SELECT sum(sl.on_hand - sl.reserved) FROM stock_levels sl JOIN warehouses w ON w.id = sl.warehouse_id AND w.tenant_id = sl.tenant_id
                         WHERE sl.tenant_id = v.tenant_id AND sl.variant_id = v.id AND w.branch_id = $2), 0) AS on_shelf,
               pu.factor AS pack_factor, pu.price AS pack_price, pun.name AS pack_name
          FROM product_variants v
          JOIN products p ON p.id = v.product_id AND p.tenant_id = v.tenant_id
          LEFT JOIN units u ON u.id = p.base_unit_id AND u.tenant_id = p.tenant_id
          LEFT JOIN barcodes b ON b.variant_id = v.id AND b.tenant_id = v.tenant_id AND $3::text IS NOT NULL AND b.code = $3
          LEFT JOIN product_units pu ON pu.id = b.product_unit_id AND pu.tenant_id = b.tenant_id
          LEFT JOIN units pun ON pun.id = pu.unit_id AND pun.tenant_id = pu.tenant_id
         WHERE v.tenant_id = $1 AND v.status = 'active' AND p.status = 'active'
           AND (($3::text IS NOT NULL AND b.code IS NOT NULL) OR ($4::text IS NOT NULL AND (p.name ILIKE $4 OR p.name_en ILIKE $4)))
         ORDER BY (b.code IS NOT NULL) DESC, p.name LIMIT 12`, [t.id, d.branchId, q.code || null, q.q ? like(q.q) : null]);
      return {
        items: items.map((r) => ({
          product_id: r.id, variant_id: r.variant_id, name: r.name, name_en: r.name_en, kind: r.kind, unit_label: r.unit_label,
          price: num(r.price), image_url: mediaUrl(r.image_media_id, 'md'), on_shelf: num(r.on_shelf) > 0,
          // a pack barcode answers with the pack's own price, because that is what the customer is holding
          pack: r.pack_factor ? { name: r.pack_name, factor: num(r.pack_factor), price: r.pack_price === null ? null : num(r.pack_price) } : null,
        })),
      };
    });
  });

  /** The customer places a pickup order for themselves and pays at the counter. Only in `order` mode. */
  app.post('/orders', async (req, reply) => {
    const d = device(req); const t = d.tenant;
    if (d.mode !== 'order') throw errors.forbidden('This kiosk only checks prices');
    if (!(await hit(`rl:kiosk:orders:${d.id}`, 30, 3600))) throw errors.rateLimited();
    const b = z.object({
      name: z.string().trim().min(2).max(80), phone: z.string().trim().min(8).max(24),
      lines: z.array(z.object({ variant_id: z.string().uuid(), qty: z.coerce.number().positive().max(999) })).min(1).max(50),
      note: optText(200),
    }).parse(req.body);
    const ctx: OrderCtx = {
      tenantId: t.id, actor: { type: 'system', id: null, label: `kiosk:${d.name}`, ip: req.ip },
      who: { type: 'system', id: null, label: `kiosk:${d.name}` }, userId: null, userLabel: d.name,
      settings: t.settings, timezone: t.timezone, modules: t.modules, inv: invSettings(t.settings),
      // a screen in an aisle holds no permission at all: no credit, no overrides, ever
      can: () => false,
    };
    const o = await withTenant(t.id, (c) => placeOrder(c, ctx, {
      type: 'pickup', branch_id: d.branchId, customer_label: b.name, phone: waPhone(b.phone, t.country) || b.phone,
      lines: b.lines, note: b.note ?? null, channel: 'kiosk' as any, payment_method: 'cash',
    } as any));
    reply.code(201);
    // the pickup code is minted when the order is ready, not now — the screen shows the order number, and the
    // customer gets the code on WhatsApp (or at the counter) when it is theirs to collect
    return { id: o.id, code: o.code, total: num(o.total), promised_at: o.promised_at };
  });
}
