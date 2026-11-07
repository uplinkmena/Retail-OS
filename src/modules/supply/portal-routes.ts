import { FastifyInstance, FastifyRequest } from 'fastify';
import { customerLook } from '../../catalog/templates';
import { z } from 'zod';
import { pone, row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { hit } from '../../platform/redis';
import { sha256 } from '../../platform/crypto';
import { optText } from '../../platform/http';
import { mediaUrl } from '../../platform/media';
import { PO_STATUS_AR, poEvent, supplierFacing } from './service';
import { answerPo } from './purchasing';

/**
 * The supplier's door.
 *
 * No account, no password, no app to install: one dated link, and behind it exactly one purchase order. The
 * link's key is never stored — only its hash — so a stolen database dump cannot be used to open anybody's
 * order, and the page shows the supplier their own lines and nothing whatsoever about the shop's stock,
 * its margins, its customers or its other suppliers.
 */

type Portal = { tenantId: string; poId: string; token: string };

async function open(req: FastifyRequest): Promise<Portal> {
  const p = z.object({ token: z.string().trim().min(10).max(120) }).parse(req.params);
  if (!(await hit(`rl:po:${req.ip}`, 60, 300))) throw errors.rateLimited();
  const found = await pone<any>(`
    SELECT id, tenant_id, status, portal_expires_at FROM purchase_orders WHERE portal_token_hash = $1`, [sha256(p.token)]);
  if (!found) throw errors.notFound('Purchase order');
  if (found.portal_expires_at && new Date(found.portal_expires_at) < new Date()) {
    throw errors.state('This link has expired', 'اللينك ده انتهت صلاحيته — كلّم المحل يبعتلك واحد جديد');
  }
  return { tenantId: found.tenant_id, poId: found.id, token: p.token };
}

export async function purchasePortalRoutes(app: FastifyInstance) {
  /** The order as the supplier sees it: their lines, their total, and the store's name and number. */
  app.get('/:token', async (req, reply) => {
    const ctx = await open(req);
    const store = await pone<any>(`SELECT name, currency, branding, settings, business_template FROM tenants WHERE id=$1 AND status='active'`, [ctx.tenantId]);
    if (!store) throw errors.notFound('Store');
    return withTenant(ctx.tenantId, async (c) => {
      const po = await row<any>(c, `
        SELECT p.*, s.name AS supplier_name, b.name AS branch_name FROM purchase_orders p
          JOIN suppliers s ON s.id=p.supplier_id AND s.tenant_id=p.tenant_id
          LEFT JOIN branches b ON b.id=p.branch_id AND b.tenant_id=p.tenant_id
         WHERE p.tenant_id=$1 AND p.id=$2`, [ctx.tenantId, ctx.poId]);
      if (!po) throw errors.notFound('Purchase order');
      const lines = await rows<any>(c, `SELECT * FROM purchase_order_lines WHERE tenant_id=$1 AND purchase_order_id=$2 ORDER BY sort, id`, [ctx.tenantId, ctx.poId]);
      const main = await row<any>(c, `SELECT phone FROM branches WHERE tenant_id=$1 AND status='active' ORDER BY is_main DESC LIMIT 1`, [ctx.tenantId]);
      reply.header('Cache-Control', 'no-store');
      const view = supplierFacing(po, lines, { name: store.name, phone: main?.phone || null, currency: store.currency });
      return {
        ...view,
        branding: { look: customerLook(store.branding?.look, store.business_template), mode: store.branding?.mode, brand: store.branding?.brand, logo_url: mediaUrl(store.branding?.logo_media_id, 'md') },
        status_ar: PO_STATUS_AR[po.status as keyof typeof PO_STATUS_AR] || po.status,
        // a door that has already been answered stays readable, so they can see what they agreed to
        can_answer: ['sent', 'confirmed'].includes(po.status),
      };
    });
  });

  /** Their answer. It is recorded as theirs — with the time, the address it came from and their own words. */
  app.post('/:token/respond', async (req) => {
    const ctx = await open(req);
    if (!(await hit(`rl:po:answer:${req.ip}`, 20, 600))) throw errors.rateLimited();
    const b = z.object({
      action: z.enum(['confirm', 'amend', 'decline']),
      note: optText(500),
      by: optText(80),
      lines: z.array(z.object({ id: z.string().uuid(), qty_confirmed: z.coerce.number().min(0).max(1e6), note: optText(200) })).max(300).default([]),
    }).parse(req.body);
    return withTenant(ctx.tenantId, async (c) => {
      const next = await answerPo(c, ctx.tenantId, ctx.poId, b, { label: b.by || 'المورد', ip: req.ip });
      const lines = await rows<any>(c, `SELECT * FROM purchase_order_lines WHERE tenant_id=$1 AND purchase_order_id=$2 ORDER BY sort, id`, [ctx.tenantId, ctx.poId]);
      const store = await pone<any>(`SELECT name, currency FROM tenants WHERE id=$1`, [ctx.tenantId]);
      return {
        ...supplierFacing({ ...next, supplier_name: null, branch_name: null }, lines, { name: store!.name, phone: null, currency: store!.currency }),
        status_ar: PO_STATUS_AR[next.status as keyof typeof PO_STATUS_AR] || next.status,
        can_answer: false,
      };
    });
  });

  /** A supplier who wants the order on paper, in the same shape the shop sees it. */
  app.post('/:token/note', async (req) => {
    const ctx = await open(req);
    if (!(await hit(`rl:po:note:${req.ip}`, 20, 600))) throw errors.rateLimited();
    const b = z.object({ note: z.string().trim().min(1).max(500), by: optText(80) }).parse(req.body);
    return withTenant(ctx.tenantId, async (c) => {
      await poEvent(c, ctx.tenantId, ctx.poId, { status: 'note', source: 'supplier', note: b.note, ip: req.ip, actor: { type: 'system', id: null, label: b.by || 'المورد' } });
      return { ok: true };
    });
  });
}
