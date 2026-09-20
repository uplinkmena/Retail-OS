import { FastifyInstance } from 'fastify';
import { row, rows, withTenant } from '../../platform/db';
import { can, staff, tenant } from '../../platform/auth';
import { MODULES, BUILT_MILESTONE } from '../../catalog/modules';
import { templateByCode } from '../../catalog/templates';
import { lookByKey } from '../../catalog/themes';

/** Store home: a real setup checklist (computed from data), counts, and what the store's modules are waiting for. */
export async function overviewRoutes(app: FastifyInstance) {
  app.get('/overview', async (req) => {
    const t = tenant(req), s = staff(req);
    return withTenant(t.id, async (c) => {
      const store = await row<any>(c, `SELECT name, phone, address, city, branding, settings FROM tenants WHERE id=$1`, [t.id]);
      const counts = await row<any>(c, `SELECT
        (SELECT count(*)::int FROM branches WHERE tenant_id=$1 AND status='active') AS branches,
        (SELECT count(*)::int FROM warehouses WHERE tenant_id=$1 AND status='active') AS warehouses,
        (SELECT count(*)::int FROM users WHERE tenant_id=$1 AND status='active' AND deleted_at IS NULL) AS staff_active,
        (SELECT count(*)::int FROM users WHERE tenant_id=$1 AND status='disabled' AND deleted_at IS NULL) AS staff_disabled,
        (SELECT count(*)::int FROM roles WHERE tenant_id=$1) AS roles,
        (SELECT count(*)::int FROM products WHERE tenant_id=$1 AND status<>'archived') AS products,
        (SELECT count(*)::int FROM products WHERE tenant_id=$1 AND status<>'archived' AND kind='product' AND image_media_id IS NULL) AS products_without_image`, [t.id]);
      const main = await row<any>(c, `SELECT address, phone FROM branches WHERE tenant_id=$1 AND is_main`, [t.id]);
      const recent = can(req, 'audit.view') ? await rows<any>(c, `SELECT id, at, actor_label, action, target_label, result FROM audit_log WHERE tenant_id=$1 ORDER BY id DESC LIMIT 8`, [t.id]) : [];
      const enabled = MODULES.filter((m) => t.modules.has(m.key));
      const upcoming = new Map<number, string[]>();
      for (const m of enabled.filter((m) => m.since > BUILT_MILESTONE)) upcoming.set(m.since, [...(upcoming.get(m.since) || []), m.ar]);
      const setup = [
        { key: 'password', done: !s.mustChangePassword, to: '/account', perm: null },
        { key: 'logo', done: !!store.branding?.logo_media_id, to: '/settings/branding', perm: 'settings.manage' },
        { key: 'profile', done: !!(store.phone && (store.address || store.city)), to: '/settings/profile', perm: 'settings.manage' },
        { key: 'branch', done: !!(main?.address && main?.phone), to: '/branches', perm: 'branch.manage' },
        { key: 'products', done: counts.products >= 5, to: '/products', perm: 'product.manage' },
        { key: 'staff', done: counts.staff_active > 1, to: '/staff', perm: 'user.manage' },
        { key: 'modules', done: !!store.settings?.modules_reviewed, to: '/modules', perm: 'modules.manage' },
      ].filter((x) => !x.perm || can(req, x.perm as any));
      const tpl = templateByCode(t.template);
      // what the shop did today, in the store's own timezone — the first thing an owner opens the app for
      const today = t.modules.has('pos') && (can(req, 'report.view') || can(req, 'pos.sell'))
        ? await row<any>(c, `
            SELECT coalesce(sum(total) FILTER (WHERE kind='sale'), 0) AS sales,
                   count(*) FILTER (WHERE kind='sale') AS invoices,
                   coalesce(sum(total) FILTER (WHERE kind='return'), 0) AS returns,
                   coalesce(sum(credit_total) FILTER (WHERE kind='sale'), 0) AS credit
                   ${can(req, 'product.cost') ? `, coalesce(sum(total - tax_total - cost_total) FILTER (WHERE kind='sale'), 0) AS profit` : ''}
              FROM sales
             WHERE tenant_id=$1 AND status='completed'
               AND completed_at >= date_trunc('day', now() AT TIME ZONE $2) AT TIME ZONE $2`, [t.id, t.timezone || 'Africa/Cairo'])
        : null;
      const openShifts = t.modules.has('cash_register') && can(req, 'cash.view_all')
        ? (await row<any>(c, `SELECT count(*)::int AS n FROM shifts WHERE tenant_id=$1 AND status='open'`, [t.id]))!.n : null;
      return {
        store: { name: store.name, template: t.template, template_name: tpl?.ar, look: lookByKey(store.branding?.look).ar },
        today: today ? { ...today, invoices: Number(today.invoices), open_shifts: openShifts } : null,
        setup,
        counts: { ...counts, modules_enabled: enabled.length, modules_ready: enabled.filter((m) => m.since <= BUILT_MILESTONE).length },
        upcoming: Array.from(upcoming.entries()).sort((a, b) => a[0] - b[0]).map(([milestone, modules]) => ({ milestone, modules })),
        recent,
      };
    });
  });
}
