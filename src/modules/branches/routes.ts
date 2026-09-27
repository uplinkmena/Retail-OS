import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { auditIn, snapshot } from '../../platform/audit';
import { actorOf, idParam, optText, phone } from '../../platform/http';
import { branchAllowed, need, tenant } from '../../platform/auth';
import { errors } from '../../platform/errors';
import { assertGrowthAllowed } from '../../platform/license';

const code = z.string().trim().toUpperCase().min(2).max(20).regex(/^[A-Z0-9-]+$/, 'letters, digits and dashes');
const branchBody = z.object({
  name: z.string().trim().min(2).max(80),
  code: code.optional(),
  city: optText(80), address: optText(300), phone,
  location: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).nullish(),
});
const warehouseBody = z.object({ name: z.string().trim().min(2).max(80), code, kind: z.enum(['store', 'central', 'transit', 'damaged']).default('store'), branch_id: z.string().uuid().nullish() });

export async function branchRoutes(app: FastifyInstance) {
  app.get('/branches', { preHandler: need('branch.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const br = await rows<any>(c, `SELECT b.*, (SELECT count(*)::int FROM user_branches ub JOIN users u ON u.id=ub.user_id AND u.tenant_id=ub.tenant_id WHERE ub.branch_id=b.id AND ub.tenant_id=b.tenant_id AND u.deleted_at IS NULL) AS staff_count
        FROM branches b WHERE b.tenant_id=$1 ORDER BY b.is_main DESC, b.name`, [t.id]);
      const wh = await rows<any>(c, `SELECT * FROM warehouses WHERE tenant_id=$1 ORDER BY is_default DESC, name`, [t.id]);
      return {
        multi_branch: t.modules.has('multi_branch'),
        branches: br.filter((b) => branchAllowed(req, b.id)).map((b) => ({ ...b, warehouses: wh.filter((w) => w.branch_id === b.id) })),
        central_warehouses: wh.filter((w) => !w.branch_id),
      };
    });
  });

  app.post('/branches', { preHandler: need('branch.manage') }, async (req, reply) => {
    const b = branchBody.parse(req.body);
    const t = tenant(req);
    const created = await withTenant(t.id, async (c) => {
      const n = (await row<any>(c, `SELECT count(*)::int AS n FROM branches WHERE tenant_id=$1`, [t.id]))!.n;
      if (n >= 1 && !t.modules.has('multi_branch')) throw errors.moduleOff('multi_branch');
      await assertGrowthAllowed('branch', t.id);
      const brCode = b.code || `BR-${String(n + 1).padStart(2, '0')}`;
      if (await row(c, `SELECT 1 FROM branches WHERE tenant_id=$1 AND lower(code)=lower($2)`, [t.id, brCode])) throw errors.conflict('Branch code exists', 'كود الفرع مستخدم');
      const br = await row<any>(c, `INSERT INTO branches(tenant_id, code, name, city, address, phone, location, is_main) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [t.id, brCode, b.name, b.city, b.address, b.phone, b.location ? JSON.stringify(b.location) : null, n === 0]);
      await c.query(`INSERT INTO warehouses(tenant_id, branch_id, code, name, kind, is_default) VALUES ($1,$2,$3,$4,'store',true)`, [t.id, br!.id, `WH-${brCode}`, `مخزن ${b.name}`]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'branch.created', target: { type: 'branch', id: br!.id, label: b.name }, branchId: br!.id, after: snapshot(br) });
      return br;
    });
    reply.code(201);
    return created;
  });

  app.put('/branches/:id', { preHandler: need('branch.manage') }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = branchBody.parse(req.body);
    const t = tenant(req);
    if (!branchAllowed(req, id)) throw errors.forbidden('Branch outside your scope');
    return withTenant(t.id, async (c) => {
      const cur = await row<any>(c, `SELECT * FROM branches WHERE id=$1 AND tenant_id=$2 FOR UPDATE`, [id, t.id]);
      if (!cur) throw errors.notFound('Branch');
      if (b.code && b.code.toLowerCase() !== cur.code.toLowerCase() && await row(c, `SELECT 1 FROM branches WHERE tenant_id=$1 AND lower(code)=lower($2)`, [t.id, b.code])) throw errors.conflict('Branch code exists', 'كود الفرع مستخدم');
      const next = await row<any>(c, `UPDATE branches SET name=$3, code=$4, city=$5, address=$6, phone=$7, location=$8 WHERE id=$1 AND tenant_id=$2 RETURNING *`,
        [id, t.id, b.name, b.code || cur.code, b.city, b.address, b.phone, b.location ? JSON.stringify(b.location) : null]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'branch.updated', target: { type: 'branch', id, label: b.name }, branchId: id, before: snapshot(cur), after: snapshot(next) });
      return next;
    });
  });

  app.post('/branches/:id/status', { preHandler: need('branch.manage') }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({ status: z.enum(['active', 'inactive']) }).parse(req.body);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const cur = await row<any>(c, `SELECT * FROM branches WHERE id=$1 AND tenant_id=$2 FOR UPDATE`, [id, t.id]);
      if (!cur) throw errors.notFound('Branch');
      if (cur.is_main && b.status === 'inactive') throw errors.state('Main branch cannot be deactivated', 'لا يمكن إيقاف الفرع الرئيسي');
      await c.query(`UPDATE branches SET status=$3 WHERE id=$1 AND tenant_id=$2`, [id, t.id, b.status]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'branch.status', target: { type: 'branch', id, label: cur.name }, branchId: id, before: { status: cur.status }, after: { status: b.status } });
      return { ok: true };
    });
  });

  app.post('/warehouses', { preHandler: need('branch.manage') }, async (req, reply) => {
    const b = warehouseBody.parse(req.body);
    const t = tenant(req);
    if ((b.kind === 'central' || !b.branch_id) && !t.modules.has('warehouses')) throw errors.moduleOff('warehouses');
    const w = await withTenant(t.id, async (c) => {
      if (b.branch_id && !(await row(c, `SELECT 1 FROM branches WHERE id=$1 AND tenant_id=$2`, [b.branch_id, t.id]))) throw errors.notFound('Branch');
      if (await row(c, `SELECT 1 FROM warehouses WHERE tenant_id=$1 AND lower(code)=lower($2)`, [t.id, b.code])) throw errors.conflict('Warehouse code exists', 'كود المخزن مستخدم');
      const w = await row<any>(c, `INSERT INTO warehouses(tenant_id, branch_id, code, name, kind) VALUES ($1,$2,$3,$4,$5) RETURNING *`, [t.id, b.branch_id ?? null, b.code, b.name, b.kind]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'warehouse.created', target: { type: 'warehouse', id: w!.id, label: b.name }, branchId: b.branch_id ?? null, after: snapshot(w) });
      return w;
    });
    reply.code(201);
    return w;
  });

  app.put('/warehouses/:id', { preHandler: need('branch.manage') }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({ name: z.string().trim().min(2).max(80), status: z.enum(['active', 'inactive']) }).parse(req.body);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const cur = await row<any>(c, `SELECT * FROM warehouses WHERE id=$1 AND tenant_id=$2 FOR UPDATE`, [id, t.id]);
      if (!cur) throw errors.notFound('Warehouse');
      if (cur.is_default && b.status === 'inactive') throw errors.state('A branch default warehouse cannot be deactivated', 'لا يمكن إيقاف المخزن الأساسي للفرع');
      const next = await row<any>(c, `UPDATE warehouses SET name=$3, status=$4 WHERE id=$1 AND tenant_id=$2 RETURNING *`, [id, t.id, b.name, b.status]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'warehouse.updated', target: { type: 'warehouse', id, label: b.name }, branchId: cur.branch_id, before: snapshot(cur), after: snapshot(next) });
      return next;
    });
  });
}
