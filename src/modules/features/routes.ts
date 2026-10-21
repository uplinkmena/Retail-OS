import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { rows, withTenant } from '../../platform/db';
import { auditIn } from '../../platform/audit';
import { actorOf } from '../../platform/http';
import { need, staff, tenant } from '../../platform/auth';
import { ApiError, errors } from '../../platform/errors';
import { MODULES, MODULE_GROUPS, BUILT_MILESTONE, isBuilt, moduleByKey, withDependencies, dependentsOf } from '../../catalog/modules';
import { TEMPLATES, templateByCode } from '../../catalog/templates';
import { applyTemplate } from '../platform/service';
import { licenseAllowsModule } from '../../platform/license';

export function moduleView(enabled: Set<string>, templateCode?: string) {
  const tpl = templateCode ? templateByCode(templateCode) : undefined;
  return {
    built_milestone: BUILT_MILESTONE,
    groups: MODULE_GROUPS.map((g) => ({
      ...g,
      modules: MODULES.filter((m) => m.group === g.key).map((m) => ({ key: m.key, ar: m.ar, en: m.en, desc: m.desc, since: m.since, core: !!m.core, requires: m.requires || [], available: isBuilt(m), enabled: enabled.has(m.key), in_template: !!tpl?.modules.includes(m.key) })),
    })),
  };
}
export function templateList(current?: string) {
  return TEMPLATES.map((t) => ({ code: t.code, ar: t.ar, en: t.en, desc: t.desc, icon: t.icon, look: t.look, modules: t.modules, roles: t.roles, current: t.code === current }));
}

export async function featureRoutes(app: FastifyInstance) {
  app.get('/modules', { preHandler: need('settings.view') }, async (req) => moduleView(tenant(req).modules, tenant(req).template));

  app.put('/modules/:key', { preHandler: need('modules.manage') }, async (req) => {
    const { key } = z.object({ key: z.string().max(40) }).parse(req.params);
    const b = z.object({ enabled: z.boolean(), cascade: z.boolean().optional() }).parse(req.body);
    const m = moduleByKey(key);
    if (!m) throw errors.notFound('Module');
    if (m.core && !b.enabled) throw errors.state('Core module cannot be turned off', 'هذه خاصية أساسية لا يمكن إيقافها');
    const t = tenant(req), s = staff(req);
    // a licence that names its features narrows what may be switched on; one that names none narrows nothing
    if (b.enabled && !(await licenseAllowsModule(key, t.id))) {
      throw new ApiError(403, 'license_feature', `The licence does not cover ${key}`, 'الخاصية دي مش داخلة في ترخيصك — كلّم UPLINKO');
    }
    return withTenant(t.id, async (c) => {
      const current = new Set((await rows<any>(c, `SELECT module FROM tenant_modules WHERE tenant_id=$1 AND enabled`, [t.id])).map((r) => r.module));
      let changed: string[];
      if (b.enabled) {
        changed = withDependencies([key]).filter((k) => !current.has(k));
      } else {
        const deps = dependentsOf(key, Array.from(current));
        if (deps.length && !b.cascade) throw new ApiError(409, 'has_dependents', `Other enabled modules depend on ${key}`, 'خصائص أخرى مفعّلة تعتمد على هذه الخاصية', { dependents: deps });
        // turn off the module and, when cascading, everything that (transitively) needs it
        const off = new Set<string>([key]);
        let grew = true;
        while (grew) { grew = false; for (const d of MODULES) if (current.has(d.key) && !off.has(d.key) && (d.requires || []).some((r) => off.has(r))) { off.add(d.key); grew = true; } }
        changed = Array.from(off).filter((k) => current.has(k));
      }
      for (const k of changed) {
        await c.query(`INSERT INTO tenant_modules(tenant_id, module, enabled, updated_by) VALUES ($1,$2,$3,$4) ON CONFLICT (tenant_id, module) DO UPDATE SET enabled=EXCLUDED.enabled, updated_by=EXCLUDED.updated_by, updated_at=now()`, [t.id, k, b.enabled, s.id]);
      }
      if (changed.length) await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: b.enabled ? 'modules.enabled' : 'modules.disabled', target: { type: 'module', id: key, label: m.ar }, after: { changed } });
      const now = new Set((await rows<any>(c, `SELECT module FROM tenant_modules WHERE tenant_id=$1 AND enabled`, [t.id])).map((r) => r.module));
      return { changed, ...moduleView(now, t.template) };
    });
  });

  /** The owner confirms the module selection once (setup checklist). */
  app.post('/modules/reviewed', { preHandler: need('modules.manage') }, async (req) => {
    const t = tenant(req);
    await withTenant(t.id, (c) => c.query(`UPDATE tenants SET settings = settings || '{"modules_reviewed": true}'::jsonb WHERE id=$1`, [t.id]));
    return { ok: true };
  });

  app.get('/templates', { preHandler: need('settings.view') }, async (req) => templateList(tenant(req).template));

  app.post('/templates/apply', { preHandler: need('modules.manage') }, async (req) => {
    const b = z.object({ code: z.string().max(40), apply_look: z.boolean().default(false) }).parse(req.body);
    const t = tenant(req), s = staff(req);
    return withTenant(t.id, async (c) => {
      const r = await applyTemplate(c, t.id, b.code, { applyLook: b.apply_look, by: s.id });
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'store.template_applied', target: { type: 'template', id: b.code }, before: r.before, after: { ...r.after, apply_look: b.apply_look } });
      return { ok: true, ...r.after };
    });
  });
}
