import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { pone, pq, row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, optText } from '../../platform/http';
import { need, staff, tenant } from '../../platform/auth';
import { auditIn } from '../../platform/audit';
import { randomToken, sha256 } from '../../platform/crypto';
import { hit } from '../../platform/redis';
import { mediaUrl } from '../../platform/media';
import { DECORS, decorFor } from '../../catalog/themes';
import { num } from '../inventory/service';

/**
 * «شاشة الأسعار»: a TV in the shop showing today's prices, and «البوسترات»: price posters printed with the shop's logo.
 * The screen is a link with a key (only its hash kept); behind it the products of the chosen categories at their prices, nothing else.
 */

const uuid = z.string().uuid();
const view = (b: any) => ({ id: b.id, name: b.name, title: b.title, hint: b.token_hint, category_ids: b.category_ids, show_photos: b.show_photos, note: b.note, status: b.status, last_seen_at: b.last_seen_at, created_at: b.created_at });
const boardIn = z.object({ name: z.string().trim().min(2).max(60), title: optText(80), category_ids: z.array(uuid).max(40).default([]), show_photos: z.boolean().default(true), note: optText(160) });

/** What a screen or a poster shows of a product: its name, its price now, by what, its photo and its category. */
async function priced(c: any, tenantId: string, where: { categoryIds?: string[]; productIds?: string[] }, limit = 240): Promise<any[]> {
  const p: any[] = [tenantId]; const w = [`p.tenant_id=$1`, `p.status='active'`, `coalesce(left(p.sku, 2), '') <> '__'`, `v.price > 0`];
  if (where.categoryIds?.length) { p.push(where.categoryIds); w.push(`(p.category_id = ANY($${p.length}::uuid[]) OR p.category_id IN (SELECT id FROM categories WHERE tenant_id=p.tenant_id AND parent_id = ANY($${p.length}::uuid[])))`); }
  if (where.productIds?.length) { p.push(where.productIds); w.push(`p.id = ANY($${p.length}::uuid[])`); }
  p.push(limit);
  const list = await rows<any>(c, `SELECT p.id, p.name, p.image_media_id, v.price, u.symbol AS unit, u.allows_decimal, cat.name AS category, cat.sort AS cat_sort
      FROM products p JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id AND v.is_default
      JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id LEFT JOIN categories cat ON cat.id=p.category_id AND cat.tenant_id=p.tenant_id
     WHERE ${w.join(' AND ')} ORDER BY cat.sort NULLS LAST, cat.name NULLS LAST, p.name LIMIT $${p.length}`, p);
  return list.map((x) => ({ id: x.id, name: x.name, price: num(x.price), unit: x.unit, per_unit: !!x.allows_decimal, category: x.category, image_url: mediaUrl(x.image_media_id, 'md') }));
}
const storeFace = (t: any) => ({ name: t.name, currency: t.currency, logo_url: mediaUrl(t.branding?.logo_media_id, 'md'), brand: t.branding?.brand || DECORS.find((d) => d.key === decorFor(t.business_template, t.branding?.decor))?.brand || '#4F46E5', decor: decorFor(t.business_template, t.branding?.decor) });

export async function signageRoutes(app: FastifyInstance) {
  app.get('/signage/boards', { preHandler: need('product.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({ boards: (await rows<any>(c, `SELECT * FROM price_boards WHERE tenant_id=$1 AND status='active' ORDER BY created_at`, [t.id])).map(view),
      categories: await rows<any>(c, `SELECT id, name, parent_id FROM categories WHERE tenant_id=$1 ORDER BY sort, name`, [t.id]) }));
  });
  /** A new screen. Its link is the answer, once. */
  app.post('/signage/boards', { preHandler: need('product.manage') }, async (req, reply) => {
    const t = tenant(req); const s = staff(req); const b = boardIn.parse(req.body);
    const token = `rosb_${randomToken(18)}`;
    const r = await withTenant(t.id, async (c) => {
      const x = await row<any>(c, `INSERT INTO price_boards (tenant_id, name, title, token_hash, token_hint, category_ids, show_photos, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [t.id, b.name, b.title ?? null, sha256(token), `…${token.slice(-4)}`, b.category_ids, b.show_photos, b.note ?? null, s.id]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'signage.board_added', target: { type: 'price_board', id: x!.id, label: b.name } });
      return x;
    });
    reply.code(201);
    return { board: view(r), token };
  });
  app.put('/signage/boards/:id', { preHandler: need('product.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = boardIn.parse(req.body);
    return withTenant(t.id, async (c) => {
      const x = await row<any>(c, `UPDATE price_boards SET name=$3, title=$4, category_ids=$5, show_photos=$6, note=$7 WHERE tenant_id=$1 AND id=$2 AND status='active' RETURNING *`, [t.id, id, b.name, b.title ?? null, b.category_ids, b.show_photos, b.note ?? null]);
      if (!x) throw errors.notFound('Screen');
      return view(x);
    });
  });
  app.post('/signage/boards/:id/revoke', { preHandler: need('product.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const x = await row<any>(c, `UPDATE price_boards SET status='revoked' WHERE tenant_id=$1 AND id=$2 AND status='active' RETURNING *`, [t.id, id]);
      if (!x) throw errors.notFound('Screen');
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'signage.board_revoked', target: { type: 'price_board', id, label: x.name } });
      return view(x);
    });
  });
  /** The products for posters, chosen one by one. */
  app.post('/signage/posters', { preHandler: need('product.view') }, async (req) => {
    const t = tenant(req); const b = z.object({ product_ids: z.array(uuid).min(1).max(60) }).parse(req.body);
    return withTenant(t.id, async (c) => ({ store: storeFace({ ...t, business_template: t.template }), items: await priced(c, t.id, { productIds: b.product_ids }, 60) }));
  });
}

/** The TV's door: GET /api/v1/board/<key>. No account; metered by address; the shop's prices and its face, nothing else. */
export async function boardPublicRoutes(app: FastifyInstance) {
  app.get('/:token', async (req, reply) => {
    const { token } = z.object({ token: z.string().trim().min(10).max(80) }).parse(req.params);
    if (!(await hit(`rl:board:${req.ip}`, 120, 60))) throw errors.rateLimited();
    const b = await pone<any>(`SELECT b.*, t.status AS tenant_status FROM price_boards b JOIN tenants t ON t.id=b.tenant_id WHERE b.token_hash=$1`, [sha256(token)]);
    if (!b || b.status !== 'active') throw errors.notFound('Screen');
    if (b.tenant_status !== 'active') throw errors.storeInactive();
    const t = await pone<any>(`SELECT name, currency, branding, business_template, timezone FROM tenants WHERE id=$1`, [b.tenant_id]);
    const items = await withTenant(b.tenant_id, (c) => priced(c, b.tenant_id, { categoryIds: b.category_ids }));
    if (!b.last_seen_at || Date.now() - new Date(b.last_seen_at).getTime() > 5 * 60_000) pq(`UPDATE price_boards SET last_seen_at=now() WHERE id=$1`, [b.id]).catch(() => undefined);
    reply.header('Cache-Control', 'no-store');
    return { store: storeFace(t), title: b.title, note: b.note, show_photos: b.show_photos, timezone: t!.timezone, items: b.show_photos ? items : items.map((i) => ({ ...i, image_url: null })), at: new Date().toISOString() };
  });
}
