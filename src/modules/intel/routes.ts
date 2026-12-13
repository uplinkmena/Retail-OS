import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, optText, page } from '../../platform/http';
import { auditIn } from '../../platform/audit';
import { can, need, needAny, needModule, staff, tenant } from '../../platform/auth';
import { num } from '../inventory/service';
import * as an from './analytics';
import { riskBoard, riskEvidence } from './risk';
import { ACTIONS, TRIGGERS, TRIGGER_INFO, RuleCtx, assertRule, runRule } from './automation';
import { candidates, findAcross, holdAcross, route } from './routing';
import { autoPurchaseSettings, draftFromPlan, plan } from './purchasing';
import { alertSettings } from './alerts';

/**
 * The screens that read the shop rather than change it — plus the two that do change something, and both
 * of those stop at a draft or a hold that a person still has to approve.
 */

const dateStr = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/);

/** A window, defaulting to the last thirty days in the store's own calendar. */
function span(req: any): an.Span {
  const t = tenant(req);
  const q = z.object({ from: dateStr.nullish(), to: dateStr.nullish(), branch_id: z.string().uuid().nullish() }).parse(req.query || {});
  const tz = t.timezone || 'Africa/Cairo';
  const today = new Date().toLocaleDateString('en-CA', { timeZone: tz });
  const back = (() => { const [y, m, d] = new Date().toLocaleDateString('en-CA', { timeZone: tz }).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + -29)).toISOString().slice(0, 10); })();
  return { from: q.from || back, to: q.to || today, branchId: q.branch_id ?? null, timezone: tz };
}
/** Profit is the one figure here that is not for everybody. */
const money = (req: any) => can(req, 'report.financial') || can(req, 'product.cost');

export async function intelRoutes(app: FastifyInstance) {
  /* ================= the numbers ================= */

  app.get('/analytics', { preHandler: [need('report.view'), needModule('analytics')] }, async (req) => {
    const t = tenant(req); const q = span(req); const cost = money(req);
    return withTenant(t.id, async (c) => {
      const [now, prev] = await Promise.all([
        an.totals(c, t.id, q, cost),
        // the same length of time, immediately before it — a number with nothing to compare it to says little
        an.totals(c, t.id, { ...q, ...shift(q) }, cost),
      ]);
      return {
        span: q,
        totals: now,
        previous: prev,
        series: await an.series(c, t.id, q, cost),
        by_branch: await an.byBranch(c, t.id, q, cost),
        by_hour: await an.byHour(c, t.id, q),
        by_payment: await an.byPayment(c, t.id, q),
        top_items: await an.topItems(c, t.id, q, cost, 15),
        by_staff: can(req, 'report.view') ? await an.byStaff(c, t.id, q) : [],
        can_see_profit: cost,
      };
    });
  });

  app.get('/analytics/dead-stock', { preHandler: [needAny('report.view', 'inventory.view'), needModule('analytics')] }, async (req) => {
    const b = z.object({ days: z.coerce.number().int().min(7).max(730).default(90), limit: z.coerce.number().int().min(1).max(200).default(50) }).parse(req.query || {});
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({ items: await an.deadStock(c, t.id, b) }));
  });

  app.get('/analytics/cover', { preHandler: [needAny('report.view', 'inventory.view'), needModule('analytics')] }, async (req) => {
    const b = z.object({ within: z.coerce.number().int().min(1).max(90).default(14), days: z.coerce.number().int().min(7).max(180).default(30), limit: z.coerce.number().int().min(1).max(200).default(50) }).parse(req.query || {});
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({ items: await an.cover(c, t.id, b) }));
  });

  /* ================= who is unlike the rest ================= */

  app.get('/risk', { preHandler: [need('report.view'), needModule('cashier_risk')] }, async (req) => {
    const t = tenant(req); const q = span(req);
    return withTenant(t.id, (c) => riskBoard(c, t.id, { from: q.from, to: q.to, timezone: q.timezone, branchId: q.branchId }));
  });

  app.get('/risk/:id/evidence', { preHandler: [need('report.view'), needModule('cashier_risk')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const f = z.object({ flag: z.string().trim().max(30).default('return_rate') }).parse(req.query || {});
    const t = tenant(req); const q = span(req);
    return withTenant(t.id, async (c) => ({ items: await riskEvidence(c, t.id, { ...q, branchId: q.branchId, userId: id, flag: f.flag }) }));
  });

  /* ================= if this, then that ================= */

  app.get('/automation/meta', { preHandler: [need('settings.view'), needModule('automation')] }, async (req) => {
    const t = tenant(req);
    return {
      triggers: TRIGGERS.map((k) => ({ key: k, ...TRIGGER_INFO[k], available: !TRIGGER_INFO[k].module || t.modules.has(TRIGGER_INFO[k].module!) })),
      actions: ACTIONS.map((k) => ({ key: k, available: k === 'notify'
        || (k === 'whatsapp' && t.modules.has('whatsapp'))
        || (k === 'coupon' && t.modules.has('promotions'))
        || (k === 'points' && t.modules.has('loyalty'))
        || (k === 'tag' && t.modules.has('crm')) })),
    };
  });

  app.get('/automation', { preHandler: [need('settings.view'), needModule('automation')] }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({
      items: await rows<any>(c, `
        SELECT r.*, (SELECT count(*)::int FROM automation_runs u WHERE u.tenant_id=r.tenant_id AND u.rule_id=r.id AND u.outcome='done') AS done_count
          FROM automation_rules r WHERE r.tenant_id=$1 ORDER BY r.status, r.created_at DESC`, [t.id]),
    }));
  });

  const ruleIn = z.object({
    code: z.string().trim().min(2).max(24).regex(/^[A-Za-z0-9_-]+$/),
    name: z.string().trim().min(2).max(80),
    trigger: z.enum(TRIGGERS),
    params: z.record(z.string(), z.any()).default({}),
    action: z.enum(ACTIONS),
    action_params: z.record(z.string(), z.any()).default({}),
    branch_ids: z.array(z.string().uuid()).max(50).default([]),
    cooldown_days: z.coerce.number().int().min(0).max(365).default(0),
    max_per_run: z.coerce.number().int().min(1).max(500).default(25),
    status: z.enum(['active', 'paused']).default('paused'),
    note: optText(300),
  });

  app.post('/automation', { preHandler: [need('settings.manage'), needModule('automation')] }, async (req, reply) => {
    const b = ruleIn.parse(req.body);
    assertRule(b);
    const t = tenant(req);
    const out = await withTenant(t.id, async (c) => {
      if (await row(c, `SELECT 1 FROM automation_rules WHERE tenant_id=$1 AND lower(code)=lower($2)`, [t.id, b.code])) {
        throw errors.conflict('That code is taken', 'الكود ده مستخدم');
      }
      const r = await row<any>(c, `
        INSERT INTO automation_rules(tenant_id, code, name, trigger, params, action, action_params, branch_ids, cooldown_days, max_per_run, status, note, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
        [t.id, b.code, b.name, b.trigger, JSON.stringify(b.params), b.action, JSON.stringify(b.action_params), b.branch_ids, b.cooldown_days, b.max_per_run, b.status, b.note, staff(req).id]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'automation.created', target: { type: 'automation', id: r!.id, label: b.code }, after: { trigger: b.trigger, action: b.action, status: b.status } });
      return r;
    });
    reply.code(201); return out;
  });

  app.put('/automation/:id', { preHandler: [need('settings.manage'), needModule('automation')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = ruleIn.parse(req.body);
    assertRule(b);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const cur = await row<any>(c, `SELECT * FROM automation_rules WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!cur) throw errors.notFound('Rule');
      const r = await row<any>(c, `
        UPDATE automation_rules SET name=$3, trigger=$4, params=$5, action=$6, action_params=$7, branch_ids=$8,
               cooldown_days=$9, max_per_run=$10, status=$11, note=$12, updated_at=now()
         WHERE tenant_id=$1 AND id=$2 RETURNING *`,
        [t.id, id, b.name, b.trigger, JSON.stringify(b.params), b.action, JSON.stringify(b.action_params), b.branch_ids, b.cooldown_days, b.max_per_run, b.status, b.note]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'automation.updated', target: { type: 'automation', id, label: cur.code }, before: { status: cur.status, trigger: cur.trigger }, after: { status: b.status, trigger: b.trigger } });
      return r;
    });
  });

  app.delete('/automation/:id', { preHandler: [need('settings.manage'), needModule('automation')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const gone = await row<any>(c, `DELETE FROM automation_rules WHERE tenant_id=$1 AND id=$2 RETURNING code`, [t.id, id]);
      if (!gone) throw errors.notFound('Rule');
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'automation.deleted', target: { type: 'automation', id, label: gone.code } });
      return { ok: true };
    });
  });

  /** Who it would touch right now, without touching anybody. The button everybody presses first. */
  app.post('/automation/:id/preview', { preHandler: [need('settings.view'), needModule('automation')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const t = tenant(req); const s = staff(req);
    return withTenant(t.id, async (c) => {
      const rule = await row<any>(c, `SELECT * FROM automation_rules WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!rule) throw errors.notFound('Rule');
      const ctx: RuleCtx = { tenantId: t.id, actor: actorOf(req), userId: s.id, userLabel: s.name, timezone: t.timezone || 'Africa/Cairo', modules: t.modules };
      return runRule(c, ctx, rule, { dryRun: true });
    });
  });

  /** And the one that really does it, once, now. */
  app.post('/automation/:id/run', { preHandler: [need('settings.manage'), needModule('automation')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const t = tenant(req); const s = staff(req);
    return withTenant(t.id, async (c) => {
      const rule = await row<any>(c, `SELECT * FROM automation_rules WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!rule) throw errors.notFound('Rule');
      const ctx: RuleCtx = { tenantId: t.id, actor: actorOf(req), userId: s.id, userLabel: s.name, timezone: t.timezone || 'Africa/Cairo', modules: t.modules };
      const out = await runRule(c, ctx, rule);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'automation.ran', target: { type: 'automation', id, label: rule.code }, after: { found: out.found, fired: out.fired } });
      return out;
    });
  });

  app.get('/automation/:id/runs', { preHandler: [need('settings.view'), needModule('automation')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const { limit, offset } = page(req.query);
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({
      items: await rows<any>(c, `SELECT * FROM automation_runs WHERE tenant_id=$1 AND rule_id=$2 ORDER BY at DESC LIMIT $3 OFFSET $4`, [t.id, id, limit, offset]),
      total: (await row<any>(c, `SELECT count(*)::int AS n FROM automation_runs WHERE tenant_id=$1 AND rule_id=$2`, [t.id, id]))!.n,
      limit, offset,
    }));
  });

  /* ================= where an order should come from ================= */

  app.post('/routing/plan', { preHandler: [needAny('order.manage', 'inventory.view'), needModule('orchestration')] }, async (req) => {
    const b = z.object({
      lines: z.array(z.object({ variant_id: z.string().uuid(), qty: z.coerce.number().positive().max(1e6) })).min(1).max(200),
      prefer_branch_id: z.string().uuid().nullish(),
    }).parse(req.body);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const chosen = await route(c, t.id, b.lines, b.prefer_branch_id ?? null);
      return { route: chosen, candidates: await candidates(c, t.id, b.lines) };
    });
  });

  /* ================= the shelf in the other branch ================= */

  app.get('/endless-aisle', { preHandler: [needAny('pos.sell', 'inventory.view', 'order.manage'), needModule('endless_aisle')] }, async (req) => {
    const q = z.object({ variant_id: z.string().uuid(), warehouse_id: z.string().uuid().nullish() }).parse(req.query || {});
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({ items: await findAcross(c, t.id, q.variant_id, q.warehouse_id ?? null) }));
  });

  app.post('/endless-aisle/hold', { preHandler: [needAny('pos.sell', 'order.manage'), needModule('endless_aisle')] }, async (req, reply) => {
    const b = z.object({
      variant_id: z.string().uuid(), warehouse_id: z.string().uuid(),
      qty: z.coerce.number().positive().max(1e4), customer_label: z.string().trim().min(2).max(80),
      hours: z.coerce.number().int().min(1).max(168).default(48), note: optText(200),
    }).parse(req.body);
    const t = tenant(req); const s = staff(req);
    const out = await withTenant(t.id, async (c) => {
      const r = await holdAcross(c, t.id, { ...b, userId: s.id });
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'endless_aisle.held', target: { type: 'reservation', id: r.id, label: b.customer_label }, after: { qty: b.qty, warehouse_id: b.warehouse_id } });
      return r;
    });
    reply.code(201); return out;
  });

  /* ================= the order that writes itself ================= */

  app.get('/auto-purchase', { preHandler: [need('purchase.request'), needModule('auto_purchase')] }, async (req) => {
    const t = tenant(req);
    const s = autoPurchaseSettings(t.settings);
    return withTenant(t.id, async (c) => ({ settings: s, groups: await plan(c, t.id, s) }));
  });

  app.put('/auto-purchase/settings', { preHandler: [need('settings.manage'), needModule('auto_purchase')] }, async (req) => {
    const b = z.object({
      enabled: z.boolean(), horizon_days: z.coerce.number().int().min(1).max(60),
      send: z.boolean(), max_value: z.coerce.number().min(0).max(1e9),
    }).parse(req.body);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const cur = await row<any>(c, `SELECT settings FROM tenants WHERE id=$1 FOR UPDATE`, [t.id]);
      await c.query(`UPDATE tenants SET settings=$2 WHERE id=$1`, [t.id, JSON.stringify({ ...(cur!.settings || {}), auto_purchase: b })]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'auto_purchase.settings', target: { type: 'settings', id: t.id, label: 'auto_purchase' }, after: b });
      return { settings: autoPurchaseSettings({ auto_purchase: b }) };
    });
  });

  app.post('/auto-purchase/draft', { preHandler: [need('purchase.request'), needModule('auto_purchase')] }, async (req, reply) => {
    const t = tenant(req); const s = staff(req);
    const out = await withTenant(t.id, (c) => draftFromPlan(c, t.id, autoPurchaseSettings(t.settings), s.id));
    reply.code(out.created.length ? 201 : 200);
    return out;
  });

  /* ================= the numbers behind the alerts ================= */

  app.get('/intel/settings', { preHandler: need('settings.view') }, async (req) => {
    const t = tenant(req);
    return { alerts: alertSettings(t.settings), auto_purchase: autoPurchaseSettings(t.settings) };
  });

  app.put('/intel/settings', { preHandler: need('settings.manage') }, async (req) => {
    const b = z.object({
      cover_days: z.coerce.number().int().min(1).max(60),
      po_silent_days: z.coerce.number().int().min(1).max(30),
      order_stuck_hours: z.coerce.number().int().min(1).max(72),
    }).parse(req.body);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const cur = await row<any>(c, `SELECT settings FROM tenants WHERE id=$1 FOR UPDATE`, [t.id]);
      await c.query(`UPDATE tenants SET settings=$2 WHERE id=$1`, [t.id, JSON.stringify({ ...(cur!.settings || {}), alerts: b })]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'alerts.settings', target: { type: 'settings', id: t.id, label: 'alerts' }, after: b });
      return { alerts: alertSettings({ alerts: b }) };
    });
  });
}

/** The window immediately before this one, the same number of days long. */
function shift(q: an.Span): { from: string; to: string } {
  const from = new Date(`${q.from}T00:00:00Z`);
  const to = new Date(`${q.to}T00:00:00Z`);
  const days = Math.max(1, Math.round((to.getTime() - from.getTime()) / 86400000) + 1);
  const prevTo = new Date(from.getTime() - 86400000);
  const prevFrom = new Date(prevTo.getTime() - (days - 1) * 86400000);
  return { from: prevFrom.toISOString().slice(0, 10), to: prevTo.toISOString().slice(0, 10) };
}
