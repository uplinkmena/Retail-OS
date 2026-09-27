import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, page } from '../../platform/http';
import { need, needAny, needModule, tenant } from '../../platform/auth';
import { auditIn } from '../../platform/audit';
import { publicSettings, rebuild, sealSettings, submitFor } from './service';

const view = (d: any) => ({
  id: d.id, sale_id: d.sale_id, sale_number: d.sale_number ?? null, branch_id: d.branch_id, kind: d.kind, status: d.status,
  receipt_uuid: d.receipt_uuid, long_id: d.long_id, submission_id: d.submission_id, attempts: d.attempts, error: d.error,
  built_at: d.built_at, submitted_at: d.submitted_at, decided_at: d.decided_at, next_attempt_at: d.next_attempt_at, total: d.total ?? null,
});

/** The shop's side of the tax authority: what went, what was accepted, what it refused and why, and the settings. */
export async function einvoiceRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('e_invoice'));

  app.get('/einvoice', { preHandler: needAny('report.financial', 'settings.view') }, async (req) => {
    const t = tenant(req); const p = page(req.query);
    const f = z.object({ status: z.string().trim().max(20).nullish() }).parse(req.query || {});
    return withTenant(t.id, async (c) => {
      const where = ['d.tenant_id = $1']; const args: any[] = [t.id];
      if (f.status) { args.push(f.status); where.push(`d.status = $${args.length}`); }
      const w = where.join(' AND ');
      const total = Number((await row<any>(c, `SELECT count(*)::int AS n FROM eta_documents d WHERE ${w}`, args))!.n);
      args.push(p.limit, p.offset);
      const items = await rows<any>(c, `SELECT d.*, s.code AS sale_number, s.total FROM eta_documents d JOIN sales s ON s.id = d.sale_id AND s.tenant_id = d.tenant_id
        WHERE ${w} ORDER BY d.built_at DESC LIMIT $${args.length - 1} OFFSET $${args.length}`, args);
      const counts = await row<any>(c, `SELECT status, count(*)::int AS n FROM eta_documents WHERE tenant_id=$1 GROUP BY status`, [t.id]).then(() => rows<any>(c, `SELECT status, count(*)::int AS n FROM eta_documents WHERE tenant_id=$1 GROUP BY status`, [t.id]));
      const uncoded = await rows<any>(c, `SELECT id, name, sku FROM products WHERE tenant_id=$1 AND status='active' AND (item_code IS NULL OR item_code_type IS NULL) ORDER BY name LIMIT 200`, [t.id]);
      return { items: items.map(view), total, limit: p.limit, offset: p.offset, counts: Object.fromEntries(counts.map((r) => [r.status, r.n])), settings: publicSettings(t.settings), uncoded };
    });
  });

  app.get('/einvoice/:id', { preHandler: needAny('report.financial', 'settings.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const d = await row<any>(c, `SELECT d.*, s.code AS sale_number, s.total FROM eta_documents d JOIN sales s ON s.id = d.sale_id AND s.tenant_id = d.tenant_id WHERE d.tenant_id=$1 AND d.id=$2`, [t.id, id]);
      if (!d) throw errors.notFound('Document');
      const log = await rows<any>(c, `SELECT at, provider, environment, http_status, outcome, detail FROM eta_submissions WHERE tenant_id=$1 AND document_id=$2 ORDER BY at`, [t.id, id]);
      return { ...view(d), document: d.document, log };
    });
  });

  /** Rebuilds a skipped or refused receipt after the shop fixed what it was told, and sends the queue now. */
  app.post('/einvoice/:id/retry', { preHandler: need('settings.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const d = await withTenant(t.id, (c) => rebuild(c, t.id, id));
    if (!d) throw errors.notFound('Document');
    if (d.status === 'queued') await submitFor(t.id).catch(() => undefined);
    const fresh = await withTenant(t.id, (c) => row<any>(c, `SELECT * FROM eta_documents WHERE tenant_id=$1 AND id=$2`, [t.id, id]));
    return view(fresh);
  });

  app.post('/einvoice/submit', { preHandler: need('settings.manage') }, async (req) => {
    const t = tenant(req);
    return { sent: await submitFor(t.id) };
  });

  /** Tax item codes, in bulk: the one thing every product needs before its receipt can be built. */
  app.put('/einvoice/item-codes', { preHandler: need('product.manage') }, async (req) => {
    const t = tenant(req);
    const b = z.object({ items: z.array(z.object({ product_id: z.string().uuid(), item_code: z.string().trim().min(3).max(60).nullable(), item_code_type: z.enum(['GS1', 'EGS']).nullable() })).min(1).max(200) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      let n = 0;
      for (const it of b.items) {
        const r = await c.query(`UPDATE products SET item_code=$3, item_code_type=$4 WHERE tenant_id=$1 AND id=$2`, [t.id, it.product_id, it.item_code, it.item_code ? it.item_code_type : null]);
        n += r.rowCount || 0;
      }
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'product.item_codes_updated', after: { count: n } });
      return { updated: n };
    });
  });

  app.put('/einvoice/settings', { preHandler: need('settings.manage') }, async (req) => {
    const t = tenant(req);
    const b = z.object({
      enabled: z.boolean(), environment: z.enum(['preprod', 'prod']).default('preprod'),
      activity_code: z.string().trim().max(20).default(''), branch_code: z.string().trim().max(20).default('0'),
      pos_serial: z.string().trim().max(60).default(''), pos_os_version: z.string().trim().max(40).default('linux'),
      seller: z.object({ rin: z.string().trim().max(20).default(''), name: z.string().trim().max(160).default(''), country: z.string().trim().max(2).default('EG'), governate: z.string().trim().max(60).default(''), region_city: z.string().trim().max(60).default(''), street: z.string().trim().max(120).default(''), building_number: z.string().trim().max(20).default('') }),
      /** Absent or null keeps what is saved; an empty string forgets it. */
      client_id: z.string().trim().max(200).nullish(), client_secret: z.string().trim().max(200).nullish(),
    }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const cur = await row<any>(c, `SELECT settings FROM tenants WHERE id=$1 FOR UPDATE`, [t.id]);
      const next = { ...(cur!.settings || {}), eta: sealSettings(b, cur!.settings) };
      await c.query(`UPDATE tenants SET settings=$2 WHERE id=$1`, [t.id, JSON.stringify(next)]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'store.eta_updated', after: { enabled: b.enabled, environment: b.environment, rin: b.seller.rin, pos_serial: b.pos_serial, has_credentials: b.client_id !== undefined ? !!b.client_id : undefined } });
      return { settings: publicSettings(next) };
    });
  });
}
