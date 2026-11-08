import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, optText } from '../../platform/http';
import { need, needModule, staff, tenant } from '../../platform/auth';
import { auditIn } from '../../platform/audit';
import { num } from '../inventory/service';
import { posCtx } from '../pos/routes';
import { type GmCtx, addItem, board, cancel, close, gmSettings, sessionOut, start, switchMode } from './core';

/** The gaming lounge's doors: the board, a session's life (start, switch, tab, close), the consoles and their rates. */

const uuid = z.string().uuid();
const mode = z.enum(['single', 'double', 'multi']);
const gctx = (req: FastifyRequest): GmCtx => {
  const t = tenant(req); const s = staff(req);
  return { tenantId: t.id, actor: actorOf(req), userId: s?.id ?? null, userLabel: s?.name ?? 'النظام', timezone: t.timezone, settings: t.settings };
};

export async function gamingRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('gaming'));

  app.get('/gaming/board', { preHandler: need('gaming.view') }, async (req) => {
    const t = tenant(req); const today = new Date().toLocaleDateString('en-CA', { timeZone: t.timezone });
    return withTenant(t.id, async (c) => {
      const day = await row<any>(c, `SELECT count(*)::int AS n, coalesce(sum(total),0) AS total, coalesce(sum(minutes),0)::int AS minutes FROM gm_sessions WHERE tenant_id=$1 AND status='closed' AND (closed_at AT TIME ZONE $3)::date=$2::date`, [t.id, today, t.timezone]);
      const recent = (await rows<any>(c, `SELECT s.*, d.name AS device_name FROM gm_sessions s JOIN gm_devices d ON d.id=s.device_id AND d.tenant_id=s.tenant_id WHERE s.tenant_id=$1 AND s.status='closed' ORDER BY s.closed_at DESC LIMIT 12`, [t.id])).map((s) => sessionOut(s));
      return { now: new Date().toISOString(), settings: gmSettings(t.settings), devices: await board(c, gctx(req)), recent, counts: { sessions: day?.n ?? 0, total: num(day?.total), minutes: day?.minutes ?? 0 } };
    });
  });
  /** Drinks and snacks for the tab: what the lounge sells that is not time. */
  app.get('/gaming/menu', { preHandler: need('gaming.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({ items: (await rows<any>(c, `SELECT v.id AS variant_id, p.name || coalesce(' — ' || nullif(v.name, ''), '') AS name, v.price, cat.name AS category
        FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id LEFT JOIN categories cat ON cat.id=p.category_id AND cat.tenant_id=p.tenant_id
       WHERE v.tenant_id=$1 AND p.status='active' AND p.kind='product' AND coalesce(p.sku,'') NOT LIKE '\\_\\_%' ORDER BY cat.sort NULLS LAST, p.name LIMIT 200`, [t.id])).map((x) => ({ ...x, price: num(x.price) })) }));
  });
  app.post('/gaming/sessions', { preHandler: need('gaming.run') }, async (req, reply) => {
    const t = tenant(req); const b = z.object({ device_id: uuid, mode: mode.default('single'), label: optText(60), customer_id: uuid.nullish(), fixed_minutes: z.coerce.number().int().min(10).max(720).nullish() }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, (c) => start(c, gctx(req), b));
  });
  app.post('/gaming/sessions/:id/mode', { preHandler: need('gaming.run') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ mode }).parse(req.body);
    return withTenant(t.id, (c) => switchMode(c, gctx(req), id, b.mode));
  });
  app.post('/gaming/sessions/:id/items', { preHandler: need('gaming.run') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ variant_id: uuid, qty: z.coerce.number().min(-100).max(100).refine((n) => n !== 0) }).parse(req.body);
    return withTenant(t.id, (c) => addItem(c, gctx(req), id, b));
  });
  app.post('/gaming/sessions/:id/close', { preHandler: [need('gaming.run'), need('pos.sell')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ register_id: uuid, payments: z.array(z.object({ method: z.enum(['cash', 'card', 'wallet', 'transfer', 'credit']), amount: z.coerce.number().min(0).max(1e7).nullish(), reference: optText(60) })).min(1).max(3), discount: z.coerce.number().min(0).max(1e6).nullish() }).parse(req.body);
    return withTenant(t.id, async (c) => close(c, gctx(req), await posCtx(app, c, req, b.register_id), id, b));
  });
  app.post('/gaming/sessions/:id/cancel', { preHandler: need('gaming.run') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ reason: z.string().trim().min(3).max(200) }).parse(req.body);
    return withTenant(t.id, (c) => cancel(c, gctx(req), id, b.reason));
  });

  /* ---------------- consoles and rates */
  const rates = z.object({ single: z.coerce.number().min(0).max(1e5), double: z.coerce.number().min(0).max(1e5), multi: z.coerce.number().min(0).max(1e5) });
  const deviceIn = z.object({ name: z.string().trim().min(1).max(40), kind: z.string().trim().max(20).default('ps5'), rates, status: z.enum(['active', 'maintenance', 'archived']).default('active'), sort: z.coerce.number().int().min(0).max(999).default(0) });
  app.post('/gaming/devices', { preHandler: need('gaming.manage') }, async (req, reply) => {
    const t = tenant(req); const b = deviceIn.parse(req.body); reply.code(201);
    return withTenant(t.id, async (c) => {
      const d = await row<any>(c, `INSERT INTO gm_devices (tenant_id, name, kind, rates, status, sort) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [t.id, b.name, b.kind, JSON.stringify(b.rates), b.status, b.sort]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'gaming.device', target: { type: 'gm_device', id: d!.id, label: b.name } });
      return d;
    });
  });
  app.put('/gaming/devices/:id', { preHandler: need('gaming.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = deviceIn.parse(req.body);
    return withTenant(t.id, async (c) => {
      const d = await row<any>(c, `UPDATE gm_devices SET name=$3, kind=$4, rates=$5, status=$6, sort=$7 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [t.id, id, b.name, b.kind, JSON.stringify(b.rates), b.status, b.sort]);
      if (!d) throw errors.notFound('Console');
      return d;
    });
  });
  app.put('/gaming/settings', { preHandler: need('gaming.manage') }, async (req) => {
    const t = tenant(req); const b = z.object({ min_minutes: z.coerce.number().int().min(0).max(120), round_to: z.coerce.number().int().min(1).max(60) }).parse(req.body);
    await withTenant(t.id, (c) => c.query(`UPDATE tenants SET settings = jsonb_set(coalesce(settings,'{}'::jsonb), '{gaming}', $2::jsonb, true) WHERE id=$1`, [t.id, JSON.stringify(b)]));
    return b;
  });
}
