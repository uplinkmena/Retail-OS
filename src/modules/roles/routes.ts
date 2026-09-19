import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { auditIn } from '../../platform/audit';
import { actorOf, idParam, optText } from '../../platform/http';
import { need, staff, tenant } from '../../platform/auth';
import { errors } from '../../platform/errors';
import { PERMISSION_GROUPS, ROLE_PRESETS, isPermission } from '../../catalog/permissions';

const roleBody = z.object({
  name: z.string().trim().min(2).max(60),
  description: optText(300),
  permissions: z.array(z.string().max(60)).max(200),
});

/** A non-owner can only put permissions they hold themselves into a role (no self-made super roles). */
function checkPerms(req: FastifyRequest, perms: string[], previous: string[] = []) {
  const me = staff(req);
  const unknown = perms.filter((p) => !isPermission(p));
  if (unknown.length) throw errors.validation(`Unknown permission ${unknown[0]}`, 'صلاحية غير معروفة');
  if (me.isOwner) return;
  const added = perms.filter((p) => !previous.includes(p));
  const extra = added.filter((p) => !me.permissions.has(p));
  if (extra.length) throw errors.forbidden('You cannot grant a permission you do not have', extra[0]);
}
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30);

export async function roleRoutes(app: FastifyInstance) {
  app.get('/permissions', { preHandler: need('role.view') }, async () => ({
    groups: PERMISSION_GROUPS.map((g) => ({ key: g.key, ar: g.ar, en: g.en, permissions: g.perms.map(([key, ar, en]) => ({ key, ar, en })) })),
    presets: Object.entries(ROLE_PRESETS).map(([code, p]) => ({ code, ar: p.ar, en: p.en, permissions: p.perms })),
  }));

  app.get('/roles', { preHandler: need('role.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, (c) => rows<any>(c, `SELECT r.id, r.code, r.name, r.description, r.permissions, r.is_system, r.updated_at,
      (SELECT count(*)::int FROM user_roles ur JOIN users u ON u.id=ur.user_id AND u.tenant_id=ur.tenant_id WHERE ur.role_id=r.id AND ur.tenant_id=r.tenant_id AND u.deleted_at IS NULL) AS user_count
      FROM roles r WHERE r.tenant_id=$1 ORDER BY r.is_system DESC, r.name`, [t.id]));
  });

  app.post('/roles', { preHandler: need('role.manage') }, async (req, reply) => {
    const b = roleBody.extend({ code: z.string().trim().max(30).regex(/^[a-z0-9_]*$/).optional() }).parse(req.body);
    checkPerms(req, b.permissions);
    const t = tenant(req);
    const r = await withTenant(t.id, async (c) => {
      let code = b.code || slugify(b.name) || 'role';
      if (await row(c, `SELECT 1 FROM roles WHERE tenant_id=$1 AND lower(code)=lower($2)`, [t.id, code])) code = `${code}_${Date.now().toString(36).slice(-4)}`;
      const r = await row<any>(c, `INSERT INTO roles(tenant_id, code, name, description, permissions) VALUES ($1,$2,$3,$4,$5) RETURNING *`, [t.id, code, b.name, b.description, Array.from(new Set(b.permissions))]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'role.created', target: { type: 'role', id: r!.id, label: b.name }, after: { code, permissions: r!.permissions } });
      return r;
    });
    reply.code(201);
    return r;
  });

  app.put('/roles/:id', { preHandler: need('role.manage') }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = roleBody.parse(req.body);
    const t = tenant(req), me = staff(req);
    return withTenant(t.id, async (c) => {
      const cur = await row<any>(c, `SELECT * FROM roles WHERE id=$1 AND tenant_id=$2 FOR UPDATE`, [id, t.id]);
      if (!cur) throw errors.notFound('Role');
      if (cur.is_system) throw errors.state('The owner role cannot be changed', 'دور المالك ثابت ولا يمكن تعديله');
      checkPerms(req, b.permissions, cur.permissions);
      // removing permissions a non-owner doesn't hold would also be an escalation path for others, so require holding every removed one too
      if (!me.isOwner) { const removed = (cur.permissions as string[]).filter((p) => !b.permissions.includes(p) && !me.permissions.has(p)); if (removed.length) throw errors.forbidden('You cannot change a permission you do not have', removed[0]); }
      const next = await row<any>(c, `UPDATE roles SET name=$3, description=$4, permissions=$5 WHERE id=$1 AND tenant_id=$2 RETURNING *`, [id, t.id, b.name, b.description, Array.from(new Set(b.permissions))]);
      // everyone holding this role gets fresh permissions on their next request (loaded per request); no session bump needed
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'role.updated', target: { type: 'role', id, label: b.name }, before: { name: cur.name, permissions: cur.permissions }, after: { name: next!.name, permissions: next!.permissions } });
      return next;
    });
  });

  app.delete('/roles/:id', { preHandler: need('role.manage') }, async (req) => {
    const { id } = idParam.parse(req.params);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const cur = await row<any>(c, `SELECT * FROM roles WHERE id=$1 AND tenant_id=$2 FOR UPDATE`, [id, t.id]);
      if (!cur) throw errors.notFound('Role');
      if (cur.is_system) throw errors.state('The owner role cannot be deleted', 'لا يمكن حذف دور المالك');
      const n = (await row<any>(c, `SELECT count(*)::int AS n FROM user_roles WHERE role_id=$1 AND tenant_id=$2`, [id, t.id]))!.n;
      if (n) throw errors.state('Role is assigned to staff', `الدور مستخدم مع ${n} موظف، غيّر أدوارهم أولًا`);
      const me = staff(req);
      if (!me.isOwner && (cur.permissions as string[]).some((p) => !me.permissions.has(p))) throw errors.forbidden('This role has permissions you do not have');
      await c.query(`DELETE FROM roles WHERE id=$1 AND tenant_id=$2`, [id, t.id]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'role.deleted', target: { type: 'role', id, label: cur.name }, before: { code: cur.code, permissions: cur.permissions } });
      return { ok: true };
    });
  });
}
