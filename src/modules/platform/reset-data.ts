import { FastifyInstance } from 'fastify';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { config } from '../../config';
import { rows, row, withTenant } from '../../platform/db';
import { verifyPassword } from '../../platform/crypto';
import { auditIn, type Actor } from '../../platform/audit';
import { ApiError, errors } from '../../platform/errors';
import { hit } from '../../platform/redis';
import { actorOf } from '../../platform/http';
import { staff, tenant } from '../../platform/auth';
import { runBackup } from '../../platform/backup';
import { seedCatalog } from '../catalog/service';
import { templateByCode } from '../../catalog/templates';

/**
 * «صفّر بيانات المحل» — the Windows program, the shop's owner only.
 *
 * Whoever sets the program up at a shop tries it there first: items, sales, a customer or two. Before the shop starts for real, this
 * wipes all of that at once, so the shop adds its own items and its numbers start again from 1:
 *   · wiped: everything this shop keeps as it works (items, prices, stock, sales and invoices, customers and suppliers, shifts and
 *     expenses, bookings and orders, whatever each business type keeps) and its numbering (receipts, codes),
 *   · kept: the shop itself (its name, type, look and settings), its branches, tills and warehouses, its staff with their passwords
 *     and roles, its licence, WhatsApp and devices, its places (tables, rooms, halls, pitches), taxes and units, and its audit log,
 *     which records the reset itself; the template's own categories come back, as on the first day,
 *   · a backup of everything is taken first, and if it fails nothing is wiped; the owner's password is asked again, and «صفّر» typed.
 * Which tables are which is read from the database itself (every table of a shop has a tenant_id column), so a table a later version
 * adds is wiped too unless it is named here as kept.
 */
export const KEEP = new Set([
  // the shop's licence and what the platform keeps about it
  'licenses', 'tenant_modules', 'trial_provisions', 'trial_notices', 'platform_audit_log', 'audit_log',
  // its places, people and devices
  'branches', 'warehouses', 'registers', 'users', 'roles', 'user_roles', 'user_branches', 'staff_login_links', 'work_hours',
  'kiosk_devices', 'wa_connections', 'message_templates', 'api_keys', 'webhook_endpoints', 'mall_members',
  // its rules and layout
  'tax_rates', 'units', 'dining_areas', 'dining_tables', 'kitchen_stations', 'delivery_zones', 'facilities', 'sports',
  'nursery_rooms', 'nursery_bus_routes', 'nursery_bus_stops', 'event_spaces',
]);

type Fk = { child: string; parent: string; cols: string[]; nullable: boolean };
export type ResetPlan = {
  /** The tables to empty, children before parents. */
  order: string[];
  /** Links to set empty first: from a kept table into a wiped one, and the one link that breaks each circle of wiped tables. */
  nullify: { table: string; cols: string[] }[];
  /** Rows a table outside any shop still points at (a photo in the shared catalogue): those stay. */
  guards: Record<string, { from: string; col: string; to: string }[]>;
};

const q = (id: string) => `"${id.replace(/"/g, '""')}"`;

/** Read the tables and their links from the database, and work out the order. */
export async function resetPlan(c: PoolClient): Promise<ResetPlan> {
  const tenantTables = new Set((await rows<{ t: string }>(c, `
    SELECT k.table_name AS t FROM information_schema.columns k
      JOIN pg_class r ON r.relname = k.table_name AND r.relkind = 'r'
      JOIN pg_namespace n ON n.oid = r.relnamespace AND n.nspname = 'public'
     WHERE k.table_schema = 'public' AND k.column_name = 'tenant_id'`)).map((x) => x.t));
  const wipe = new Set([...tenantTables].filter((t) => !KEEP.has(t)));
  const fks = await rows<Fk>(c, `
    SELECT c.conrelid::regclass::text AS child, c.confrelid::regclass::text AS parent,
           array_agg(a.attname::text ORDER BY k.i) FILTER (WHERE a.attname <> 'tenant_id') AS cols,
           bool_and(NOT a.attnotnull) FILTER (WHERE a.attname <> 'tenant_id') AS nullable
      FROM pg_constraint c
      CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, i)
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
     WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace
     GROUP BY c.oid, c.conrelid, c.confrelid`);
  const nullify: ResetPlan['nullify'] = [];
  const guards: ResetPlan['guards'] = {};
  const edges = new Map<string, Fk[]>(); // parent -> the links pointing at it from wiped tables
  for (const f of fks) {
    if (!wipe.has(f.parent) || f.child === f.parent) continue;
    if (wipe.has(f.child)) { (edges.get(f.parent) ?? edges.set(f.parent, []).get(f.parent)!).push(f); continue; }
    if (tenantTables.has(f.child)) {
      // a kept table pointing into a wiped one: the link is emptied first, or the reset cannot be done at all
      if (!f.nullable || !f.cols?.length) throw new Error(`reset: kept table ${f.child} must point at ${f.parent} (${(f.cols || []).join(',')})`);
      nullify.push({ table: f.child, cols: f.cols });
      continue;
    }
    // a table outside any shop (the shared catalogue) pointing at a row of this shop: that row stays
    const ref = await row<{ col: string }>(c, `
      SELECT a.attname::text AS col FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = c.confkey[1]
       WHERE c.contype = 'f' AND c.conrelid = $1::regclass AND c.confrelid = $2::regclass LIMIT 1`, [f.child, f.parent]);
    (guards[f.parent] ??= []).push({ from: f.child, col: (f.cols || [])[0], to: ref?.col || 'id' });
  }
  // children before parents (Kahn): a table goes once nothing left still points at it
  const order: string[] = [];
  const left = new Set(wipe);
  const pointing = (t: string) => (edges.get(t) || []).filter((f) => left.has(f.child) && !nullify.some((n) => n.table === f.child && n.cols.join() === (f.cols || []).join()));
  while (left.size) {
    const free = [...left].filter((t) => pointing(t).length === 0).sort();
    if (free.length) { for (const t of free) { order.push(t); left.delete(t); } continue; }
    // a circle of wiped tables: break it at a link that may be empty
    const breakable = [...left].flatMap((t) => pointing(t)).find((f) => f.nullable && f.cols?.length);
    if (!breakable) throw new Error(`reset: a circle of links among ${[...left].join(', ')} cannot be broken`);
    nullify.push({ table: breakable.child, cols: breakable.cols });
  }
  return { order, nullify, guards };
}

/** Wipe this shop's business, in one transaction. Returns the rows wiped per table (only those that had any). */
export async function resetShopData(tenantId: string, actor: Actor): Promise<{ tables: number; rows: number; per: Record<string, number> }> {
  return withTenant(tenantId, async (c) => {
    // the records written once (stock moves, ledgers, the sales kept on the PC…) may go too, for this shop, in this transaction only
    // (migration 041: audit_append_only lets app.reset_tenant's own rows through and refuses everything else as before)
    await c.query(`SELECT set_config('app.reset_tenant', $1, true)`, [tenantId]);
    const plan = await resetPlan(c);
    for (const n of plan.nullify) {
      await c.query(`UPDATE ${q(n.table)} SET ${n.cols.map((x) => `${q(x)} = NULL`).join(', ')} WHERE tenant_id = $1 AND (${n.cols.map((x) => `${q(x)} IS NOT NULL`).join(' OR ')})`, [tenantId]);
    }
    const per: Record<string, number> = {};
    let total = 0;
    for (const t of plan.order) {
      const keep = (plan.guards[t] || []).map((g) => ` AND NOT EXISTS (SELECT 1 FROM ${q(g.from)} x WHERE x.${q(g.col)} = ${q(t)}.${q(g.to)})`).join('');
      const r = await c.query(`DELETE FROM ${q(t)} WHERE tenant_id = $1${keep}`, [tenantId]);
      if (r.rowCount) { per[t] = r.rowCount; total += r.rowCount; }
    }
    // the first day's categories come back, as a new shop of this kind gets them
    const shop = await row<{ business_template: string }>(c, `SELECT business_template FROM tenants WHERE id = $1`, [tenantId]);
    const tpl = shop ? templateByCode(shop.business_template) : undefined;
    await seedCatalog(c, tenantId, { units: tpl?.units || [], categories: tpl?.categories || [] });
    await auditIn(c, { tenantId, actor, action: 'shop.data_reset', after: { rows: total, tables: Object.keys(per).length } });
    return { tables: Object.keys(per).length, rows: total, per };
  });
}

/** «صفّر» as typed: with or without its shadda. */
export const isConfirmWord = (s: string) => s.replace(/[ً-ْـ]/g, '').trim() === 'صفر';

export async function resetDataRoutes(app: FastifyInstance) {
  app.post('/settings/reset-data', async (req) => {
    if (config.edition !== 'desktop') throw errors.notFound('Reset');
    const t = tenant(req), s = staff(req);
    if (!s.isOwner) throw errors.forbidden('Only the owner of the shop can reset its data');
    const { password, confirm } = z.object({ password: z.string().min(1).max(200), confirm: z.string().max(40) }).parse(req.body);
    if (!isConfirmWord(confirm)) throw new ApiError(400, 'confirm_word', 'Type the confirmation word', 'اكتب كلمة «صفّر» في الخانة عشان تأكد');
    if (!(await hit(`rl:resetdata:${t.id}`, 5, 600))) throw errors.rateLimited();
    const ok = await withTenant(t.id, async (c) => {
      const me = await row<{ password_hash: string }>(c, `SELECT password_hash FROM users WHERE id = $1 AND tenant_id = $2 AND is_owner AND status = 'active' AND deleted_at IS NULL`, [s.id, t.id]);
      const match = !!me && verifyPassword(password, me.password_hash);
      if (!match) await auditIn(c, { tenantId: t.id, actor: { ...actorOf(req), type: 'user', id: s.id, label: s.username }, action: 'shop.data_reset', result: 'denied', reason: 'bad_password' });
      return match;
    });
    // not 401: that would throw the owner out to the login page, when all that happened is a mistyped password
    if (!ok) throw new ApiError(403, 'bad_password', 'Wrong password', 'كلمة السر غلط');
    const backup = await runBackup({ trigger: 'manual', by: s.id });
    if (backup.status !== 'ok') {
      throw new ApiError(409, 'backup_failed', 'The backup before the reset failed; nothing was wiped',
        `مقدرناش ناخد نسخة احتياطية الأول، فمامسحناش حاجة. شوف مكان النسخ الاحتياطي في الإعدادات وجرّب تاني.${backup.error ? ` (${String(backup.error).slice(0, 120)})` : ''}`);
    }
    const done = await resetShopData(t.id, { ...actorOf(req), type: 'user', id: s.id, label: s.username });
    req.log.warn({ tenant: t.id, rows: done.rows, tables: done.tables, backup: backup.code }, 'shop data reset by its owner');
    return { ok: true, backup: backup.code, rows: done.rows, tables: done.tables };
  });
}
