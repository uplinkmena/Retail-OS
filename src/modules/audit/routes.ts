import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { verifyChain, auditIn } from '../../platform/audit';
import { actorOf, like, page } from '../../platform/http';
import { need, tenant } from '../../platform/auth';

const filters = z.object({
  q: z.string().max(80).optional(), action: z.string().max(60).optional(), actor_id: z.string().uuid().optional(),
  result: z.enum(['ok', 'denied', 'failed']).optional(), from: z.string().datetime({ offset: true }).optional(), to: z.string().datetime({ offset: true }).optional(),
});
function build(tenantId: string, f: z.infer<typeof filters>) {
  const where = ['tenant_id=$1'];
  const params: any[] = [tenantId];
  if (f.action) { params.push(f.action + '%'); where.push(`action LIKE $${params.length}`); }
  if (f.actor_id) { params.push(f.actor_id); where.push(`actor_id=$${params.length}`); }
  if (f.result) { params.push(f.result); where.push(`result=$${params.length}`); }
  if (f.from) { params.push(f.from); where.push(`at >= $${params.length}`); }
  if (f.to) { params.push(f.to); where.push(`at <= $${params.length}`); }
  if (f.q) { params.push(like(f.q)); where.push(`(actor_label ILIKE $${params.length} OR target_label ILIKE $${params.length} OR action ILIKE $${params.length})`); }
  return { where: where.join(' AND '), params };
}
const csvCell = (v: any) => { const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v); return /[",\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"` : s; };

export async function auditRoutes(app: FastifyInstance) {
  app.get('/audit', { preHandler: need('audit.view') }, async (req) => {
    const t = tenant(req);
    const f = filters.parse(req.query || {});
    const { limit, offset } = page(req.query);
    const { where, params } = build(t.id, f);
    return withTenant(t.id, async (c) => {
      const total = (await row<any>(c, `SELECT count(*)::int AS n FROM audit_log WHERE ${where}`, params))!.n;
      const items = await rows<any>(c, `SELECT id, at, actor_type, actor_id, actor_label, action, target_type, target_id, target_label, branch_id, before, after, result, reason, ip, request_id FROM audit_log WHERE ${where} ORDER BY id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, limit, offset]);
      return { total, items };
    });
  });

  app.get('/audit/verify', { preHandler: need('audit.view') }, async (req) => withTenant(tenant(req).id, (c) => verifyChain(c, tenant(req).id)));

  app.get('/audit/export', { preHandler: need('audit.export') }, async (req, reply) => {
    const t = tenant(req);
    const { where, params } = build(t.id, filters.parse(req.query || {}));
    const csv = await withTenant(t.id, async (c) => {
      const items = await rows<any>(c, `SELECT id, at, actor_label, action, target_type, target_label, result, reason, ip, before, after FROM audit_log WHERE ${where} ORDER BY id DESC LIMIT 20000`, params);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'audit.exported', after: { rows: items.length } });
      return ['id,at,actor,action,target_type,target,result,reason,ip,before,after', ...items.map((r) => [r.id, new Date(r.at).toISOString(), r.actor_label, r.action, r.target_type, r.target_label, r.result, r.reason, r.ip, r.before, r.after].map(csvCell).join(','))].join('\n');
    });
    reply.header('Content-Type', 'text/csv; charset=utf-8').header('Content-Disposition', `attachment; filename="audit-${t.slug}.csv"`);
    return '﻿' + csv;
  });
}
