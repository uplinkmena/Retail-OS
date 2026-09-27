import { FastifyInstance, FastifyRequest } from 'fastify';
import { PoolClient } from 'pg';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { auditIn } from '../../platform/audit';
import { actorOf, idParam, like, optText, page, passwordSchema, phone, usernameSchema } from '../../platform/http';
import { need, staff, tenant } from '../../platform/auth';
import { errors } from '../../platform/errors';
import { hashPassword, tempPassword } from '../../platform/crypto';
import { assertGrowthAllowed } from '../../platform/license';

const USER_COLS = `u.id, u.username, u.name, u.phone, u.email, u.status, u.is_owner, u.all_branches, u.must_change_password, u.last_login_at, u.created_at, u.updated_at`;
const ROLES_JSON = `coalesce((SELECT json_agg(json_build_object('id', r.id, 'code', r.code, 'name', r.name) ORDER BY r.name) FROM user_roles ur JOIN roles r ON r.id=ur.role_id AND r.tenant_id=ur.tenant_id WHERE ur.user_id=u.id AND ur.tenant_id=u.tenant_id), '[]') AS roles`;
const BRANCHES_JSON = `coalesce((SELECT json_agg(json_build_object('id', b.id, 'name', b.name) ORDER BY b.name) FROM user_branches ub JOIN branches b ON b.id=ub.branch_id AND b.tenant_id=ub.tenant_id WHERE ub.user_id=u.id AND ub.tenant_id=u.tenant_id), '[]') AS branches`;

const assignBody = z.object({
  role_ids: z.array(z.string().uuid()).min(1, 'choose at least one role').max(10),
  all_branches: z.boolean().default(false),
  branch_ids: z.array(z.string().uuid()).max(200).default([]),
});
const profileBody = z.object({ name: z.string().trim().min(2).max(80), username: usernameSchema, phone, email: z.string().trim().email().max(160).nullish().or(z.literal('')).transform((v) => v || null) });

async function getUser(c: PoolClient, tenantId: string, id: string) {
  return row<any>(c, `SELECT ${USER_COLS}, ${ROLES_JSON}, ${BRANCHES_JSON} FROM users u WHERE u.id=$1 AND u.tenant_id=$2 AND u.deleted_at IS NULL`, [id, tenantId]);
}
async function userPerms(c: PoolClient, tenantId: string, userId: string): Promise<Set<string>> {
  const r = await rows<any>(c, `SELECT r.permissions FROM user_roles ur JOIN roles r ON r.id=ur.role_id AND r.tenant_id=ur.tenant_id WHERE ur.user_id=$1 AND ur.tenant_id=$2`, [userId, tenantId]);
  return new Set(r.flatMap((x) => x.permissions || []));
}
async function activeOwners(c: PoolClient, tenantId: string): Promise<number> {
  return (await row<any>(c, `SELECT count(*)::int AS n FROM users WHERE tenant_id=$1 AND is_owner AND status='active' AND deleted_at IS NULL`, [tenantId]))!.n;
}

/**
 * Anti-escalation: nobody can hand out (or act on someone holding) permissions they do not have themselves.
 * Only an owner can grant the owner role or manage another owner.
 */
async function checkGrant(c: PoolClient, req: FastifyRequest, a: z.infer<typeof assignBody>) {
  const me = staff(req), t = tenant(req);
  const roles = await rows<any>(c, `SELECT id, code, permissions, is_system FROM roles WHERE tenant_id=$1 AND id = ANY($2::uuid[])`, [t.id, a.role_ids]);
  if (roles.length !== new Set(a.role_ids).size) throw errors.validation('Unknown role', 'دور غير موجود');
  if (!me.isOwner) {
    for (const r of roles) {
      if (r.is_system) throw errors.forbidden('Only an owner can grant the owner role');
      const extra = (r.permissions as string[]).filter((p) => !me.permissions.has(p));
      if (extra.length) throw errors.forbidden(`Role "${r.code}" has permissions you do not have`, extra[0]);
    }
    if (a.all_branches && !me.allBranches) throw errors.forbidden('You can only grant branches in your own scope');
    if (a.branch_ids.some((b) => !me.branchIds.includes(b))) throw errors.forbidden('You can only grant branches in your own scope');
  }
  if (!a.all_branches) {
    if (!a.branch_ids.length) throw errors.validation('Choose at least one branch or all branches', 'اختر فرعًا واحدًا على الأقل أو كل الفروع');
    const n = (await row<any>(c, `SELECT count(*)::int AS n FROM branches WHERE tenant_id=$1 AND id = ANY($2::uuid[])`, [t.id, a.branch_ids]))!.n;
    if (n !== new Set(a.branch_ids).size) throw errors.validation('Unknown branch', 'فرع غير موجود');
  }
  return { isOwner: roles.some((r) => r.is_system) };
}
async function checkTarget(c: PoolClient, req: FastifyRequest, target: any) {
  const me = staff(req), t = tenant(req);
  if (me.isOwner) return;
  if (target.is_owner) throw errors.forbidden('Only an owner can manage another owner');
  const theirs = await userPerms(c, t.id, target.id);
  const extra = Array.from(theirs).filter((p) => !me.permissions.has(p));
  if (extra.length) throw errors.forbidden('This staff member has permissions you do not have', extra[0]);
}
async function writeAssignments(c: PoolClient, tenantId: string, userId: string, a: z.infer<typeof assignBody>) {
  await c.query(`DELETE FROM user_roles WHERE tenant_id=$1 AND user_id=$2`, [tenantId, userId]);
  for (const r of new Set(a.role_ids)) await c.query(`INSERT INTO user_roles(tenant_id, user_id, role_id) VALUES ($1,$2,$3)`, [tenantId, userId, r]);
  await c.query(`DELETE FROM user_branches WHERE tenant_id=$1 AND user_id=$2`, [tenantId, userId]);
  if (!a.all_branches) for (const b of new Set(a.branch_ids)) await c.query(`INSERT INTO user_branches(tenant_id, user_id, branch_id) VALUES ($1,$2,$3)`, [tenantId, userId, b]);
}
const brief = (u: any) => (u ? { username: u.username, name: u.name, phone: u.phone, email: u.email, status: u.status, all_branches: u.all_branches, roles: (u.roles || []).map((r: any) => r.code), branches: (u.branches || []).map((b: any) => b.name) } : null);

export async function userRoutes(app: FastifyInstance) {
  app.get('/users', { preHandler: need('user.view') }, async (req) => {
    const t = tenant(req);
    const f = z.object({ q: z.string().max(80).optional(), status: z.enum(['active', 'disabled']).optional(), role_id: z.string().uuid().optional(), branch_id: z.string().uuid().optional() }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    return withTenant(t.id, async (c) => {
      const where = [`u.tenant_id=$1`, `u.deleted_at IS NULL`];
      const params: any[] = [t.id];
      if (f.q) { params.push(like(f.q)); where.push(`(u.name ILIKE $${params.length} OR u.username ILIKE $${params.length} OR u.phone ILIKE $${params.length})`); }
      if (f.status) { params.push(f.status); where.push(`u.status=$${params.length}`); }
      if (f.role_id) { params.push(f.role_id); where.push(`EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id=u.id AND ur.tenant_id=u.tenant_id AND ur.role_id=$${params.length})`); }
      if (f.branch_id) { params.push(f.branch_id); where.push(`(u.all_branches OR EXISTS (SELECT 1 FROM user_branches ub WHERE ub.user_id=u.id AND ub.tenant_id=u.tenant_id AND ub.branch_id=$${params.length}))`); }
      const total = (await row<any>(c, `SELECT count(*)::int AS n FROM users u WHERE ${where.join(' AND ')}`, params))!.n;
      params.push(limit, offset);
      const items = await rows<any>(c, `SELECT ${USER_COLS}, ${ROLES_JSON}, ${BRANCHES_JSON} FROM users u WHERE ${where.join(' AND ')} ORDER BY u.is_owner DESC, u.status, u.name LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
      return { total, items };
    });
  });

  app.get('/users/:id', { preHandler: need('user.view') }, async (req) => {
    const { id } = idParam.parse(req.params);
    const t = tenant(req);
    const u = await withTenant(t.id, (c) => getUser(c, t.id, id));
    if (!u) throw errors.notFound('Staff member');
    return u;
  });

  app.post('/users', { preHandler: need('user.manage') }, async (req, reply) => {
    const b = profileBody.merge(assignBody).extend({ password: passwordSchema.optional() }).parse(req.body);
    const t = tenant(req), me = staff(req);
    const pw = b.password || tempPassword();
    const u = await withTenant(t.id, async (c) => {
      const g = await checkGrant(c, req, b);
      if (await row(c, `SELECT 1 FROM users WHERE tenant_id=$1 AND lower(username)=lower($2) AND deleted_at IS NULL`, [t.id, b.username])) throw errors.conflict('Username is taken', 'اسم المستخدم مستخدم لموظف آخر');
      await assertGrowthAllowed('user', t.id);
      const ins = await row<any>(c, `INSERT INTO users(tenant_id, username, name, phone, email, password_hash, is_owner, all_branches, must_change_password, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,true,$9) RETURNING id`, [t.id, b.username, b.name, b.phone, b.email, hashPassword(pw), g.isOwner, b.all_branches || g.isOwner, me.id]);
      await writeAssignments(c, t.id, ins!.id, b);
      const full = await getUser(c, t.id, ins!.id);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'user.created', target: { type: 'user', id: ins!.id, label: b.username }, after: brief(full) });
      return full;
    });
    reply.code(201);
    return { user: u, temp_password: b.password ? undefined : pw };
  });

  app.put('/users/:id', { preHandler: need('user.manage') }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = profileBody.merge(assignBody).parse(req.body);
    const t = tenant(req), me = staff(req);
    return withTenant(t.id, async (c) => {
      const cur = await getUser(c, t.id, id);
      if (!cur) throw errors.notFound('Staff member');
      await checkTarget(c, req, cur);
      const g = await checkGrant(c, req, b);
      const rolesChanged = JSON.stringify((cur.roles as any[]).map((r) => r.id).sort()) !== JSON.stringify(Array.from(new Set(b.role_ids)).sort());
      if (id === me.id && rolesChanged) throw errors.state('You cannot change your own roles', 'لا يمكنك تغيير أدوارك بنفسك');
      if (cur.is_owner && !g.isOwner && cur.status === 'active' && (await activeOwners(c, t.id)) <= 1) throw errors.state('The store needs at least one owner', 'لازم يفضل مالك واحد على الأقل للمتجر');
      if (b.username.toLowerCase() !== cur.username.toLowerCase() && await row(c, `SELECT 1 FROM users WHERE tenant_id=$1 AND lower(username)=lower($2) AND deleted_at IS NULL AND id<>$3`, [t.id, b.username, id])) throw errors.conflict('Username is taken', 'اسم المستخدم مستخدم لموظف آخر');
      await c.query(`UPDATE users SET name=$3, username=$4, phone=$5, email=$6, is_owner=$7, all_branches=$8, session_version = session_version + CASE WHEN $9 THEN 1 ELSE 0 END WHERE id=$1 AND tenant_id=$2`,
        [id, t.id, b.name, b.username, b.phone, b.email, g.isOwner, b.all_branches || g.isOwner, rolesChanged && id !== me.id]);
      await writeAssignments(c, t.id, id, b);
      const next = await getUser(c, t.id, id);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: cur.username !== next.username ? 'user.updated.username' : 'user.updated', target: { type: 'user', id, label: next.username }, before: brief(cur), after: brief(next) });
      return next;
    });
  });

  app.post('/users/:id/password', { preHandler: need('user.password') }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({ password: passwordSchema.optional() }).parse(req.body || {});
    const t = tenant(req), me = staff(req);
    if (id === me.id) throw errors.state('Use "change my password" for your own account', 'لتغيير كلمة مرورك استخدم صفحة حسابك');
    const pw = b.password || tempPassword();
    await withTenant(t.id, async (c) => {
      const cur = await getUser(c, t.id, id);
      if (!cur) throw errors.notFound('Staff member');
      await checkTarget(c, req, cur);
      await c.query(`UPDATE users SET password_hash=$3, must_change_password=true, session_version=session_version+1, failed_logins=0, locked_until=NULL WHERE id=$1 AND tenant_id=$2`, [id, t.id, hashPassword(pw)]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'user.password_reset', target: { type: 'user', id, label: cur.username } });
    });
    return { ok: true, temp_password: b.password ? undefined : pw };
  });

  app.post('/users/:id/status', { preHandler: need('user.manage') }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({ status: z.enum(['active', 'disabled']), reason: optText(200) }).parse(req.body);
    const t = tenant(req), me = staff(req);
    if (id === me.id) throw errors.state('You cannot change your own status', 'لا يمكنك إيقاف حسابك بنفسك');
    return withTenant(t.id, async (c) => {
      const cur = await getUser(c, t.id, id);
      if (!cur) throw errors.notFound('Staff member');
      await checkTarget(c, req, cur);
      if (b.status === 'disabled' && cur.is_owner && (await activeOwners(c, t.id)) <= 1) throw errors.state('The store needs at least one owner', 'لازم يفضل مالك واحد على الأقل للمتجر');
      await c.query(`UPDATE users SET status=$3, session_version=session_version+1 WHERE id=$1 AND tenant_id=$2`, [id, t.id, b.status]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: b.status === 'disabled' ? 'user.disabled' : 'user.enabled', target: { type: 'user', id, label: cur.username }, before: { status: cur.status }, after: { status: b.status }, reason: b.reason });
      return { ok: true };
    });
  });

  app.delete('/users/:id', { preHandler: need('user.manage') }, async (req) => {
    const { id } = idParam.parse(req.params);
    const t = tenant(req), me = staff(req);
    if (id === me.id) throw errors.state('You cannot delete your own account', 'لا يمكنك حذف حسابك');
    return withTenant(t.id, async (c) => {
      const cur = await getUser(c, t.id, id);
      if (!cur) throw errors.notFound('Staff member');
      await checkTarget(c, req, cur);
      if (cur.is_owner && (await activeOwners(c, t.id)) <= 1) throw errors.state('The store needs at least one owner', 'لازم يفضل مالك واحد على الأقل للمتجر');
      // soft delete: history (sales, audit) keeps pointing at this person; the username becomes free again
      await c.query(`UPDATE users SET deleted_at=now(), status='disabled', session_version=session_version+1 WHERE id=$1 AND tenant_id=$2`, [id, t.id]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'user.deleted', target: { type: 'user', id, label: cur.username }, before: brief(cur) });
      return { ok: true };
    });
  });
}
