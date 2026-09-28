import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { rows, withTenant } from '../../platform/db';
import { page } from '../../platform/http';
import { hit } from '../../platform/redis';
import { errors } from '../../platform/errors';
import { need, needModule, staff, tenant } from '../../platform/auth';
import { ask, publicAiSettings } from './service';
import { toolsFor } from './tools';

/** The store's side: ask, and read back what was asked before — with the tools each answer was built from. */
export async function assistantRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('ai'));

  app.get('/assistant', { preHandler: need('report.view') }, async (req) => {
    const t = tenant(req); const s = staff(req); const p = page(req.query);
    const can = (perm: string) => s.permissions.has(perm);
    return withTenant(t.id, async (c) => ({
      settings: await publicAiSettings(),
      tools: toolsFor({ tenantId: t.id, timezone: t.timezone, withCost: can('report.financial') || can('product.cost'), can }).map((x) => x.function.name),
      turns: await rows<any>(c, `SELECT a.id, a.at, a.question, a.answer, a.tools, a.error, u.name AS by FROM assistant_turns a LEFT JOIN users u ON u.id = a.user_id AND u.tenant_id = a.tenant_id
        WHERE a.tenant_id=$1 AND a.user_id=$2 ORDER BY a.at DESC LIMIT $3 OFFSET $4`, [t.id, s.id, p.limit, p.offset]),
    }));
  });

  app.post('/assistant/ask', { preHandler: need('report.view') }, async (req) => {
    const t = tenant(req); const s = staff(req);
    const b = z.object({ question: z.string().trim().min(2).max(2000), history: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(4000) })).max(8).optional() }).parse(req.body);
    if (!(await hit(`rl:ai:${t.id}:${s.id}`, 20, 600))) throw errors.rateLimited('Twenty questions in ten minutes is the ceiling for one person');
    return ask({ tenantId: t.id, userId: s.id, store: { name: t.name, currency: t.currency, timezone: t.timezone }, can: (perm) => s.permissions.has(perm), question: b.question, history: b.history });
  });
}
