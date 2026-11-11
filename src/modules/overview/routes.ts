import { FastifyInstance } from 'fastify';
import QRCode from 'qrcode';
import { z } from 'zod';
import { config } from '../../config';
import { lanAddresses, lanOn, lanUrl } from '../../platform/network';
import { row, rows, withTenant } from '../../platform/db';
import { can, staff, tenant } from '../../platform/auth';
import { MODULES, BUILT_MILESTONE } from '../../catalog/modules';
import { templateByCode } from '../../catalog/templates';
import { lookByKey } from '../../catalog/themes';
import { num } from '../inventory/service';
import * as an from '../intel/analytics';

/** «2026-11-01» + n days, on the calendar and not in milliseconds (a DST change must not move a day). */
const addDays = (d: string, n: number) => new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)) + n)).toISOString().slice(0, 10);

/** Store home: a real setup checklist (computed from data), counts, and what the store's modules are waiting for. */
export async function overviewRoutes(app: FastifyInstance) {
  /** A QR code as a picture, for anything a screen shows to be scanned: a payment address, a phone's setup link, a page on the shop's network. */
  app.get('/qr', async (req, reply) => {
    staff(req);
    const q = z.object({ text: z.string().min(1).max(1200) }).parse(req.query || {});
    reply.header('Content-Type', 'image/svg+xml').header('Cache-Control', 'private, max-age=600').header('X-Content-Type-Options', 'nosniff');
    return QRCode.toString(q.text, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  });
  /** Where other devices in the shop reach this program: the Windows program's address on the shop's network, when it is open. */
  app.get('/network', async (req) => {
    staff(req);
    return { edition: config.edition, lan: lanOn(), lan_url: lanUrl(), addresses: config.edition === 'desktop' ? lanAddresses() : [], port: config.port };
  });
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

      /* the owner's questions, in order: what is happening, is anything wrong, what needs me — each answered from the rows
         that already exist, in the shop's own day, and only for the screens this person may open */
      const tz = t.timezone || 'Africa/Cairo';
      const todayStr = new Date().toLocaleDateString('en-CA', { timeZone: tz });
      const cost = can(req, 'product.cost');
      let trend: any = null;
      if (today) {
        // 14 full days and today; the last full week against the one before it is a fair comparison, today (still open) is not
        const days = await an.series(c, t.id, { from: addDays(todayStr, -14), to: todayStr, timezone: tz }, cost);
        const row14 = days.map((d: any) => ({ day: d.day, revenue: num(d.revenue), invoices: Number(d.invoices), ...(cost ? { profit: num(d.profit) } : {}) }));
        const sum = (rs: any[]) => ({ revenue: Math.round(rs.reduce((n, x) => n + x.revenue, 0) * 100) / 100, invoices: rs.reduce((n, x) => n + x.invoices, 0) });
        const full = row14.slice(0, 14); // the 14 days before today
        const top = can(req, 'report.view') ? (await an.topItems(c, t.id, { from: addDays(todayStr, -6), to: todayStr, timezone: tz }, false, 5)).map((x: any) => ({ name: x.name, qty: num(x.qty), revenue: num(x.revenue) })) : [];
        trend = { days: row14.slice(1), yesterday: row14[13] || null, last7: sum(full.slice(7)), prev7: sum(full.slice(0, 7)), top };
      }
      const attention: any[] = [];
      if (openShifts) {
        const o = await row<any>(c, `SELECT min(opened_at) AS oldest FROM shifts WHERE tenant_id=$1 AND status='open'`, [t.id]);
        attention.push({ key: 'shifts', n: openShifts, since: o?.oldest || null, to: '/shifts' });
      }
      if (t.modules.has('online_store') && can(req, 'order.view')) {
        const o = await row<any>(c, `SELECT count(*)::int AS n, min(created_at) AS oldest FROM orders WHERE tenant_id=$1 AND status='placed'`, [t.id]);
        if (o && o.n > 0) attention.push({ key: 'orders', n: o.n, since: o.oldest, to: '/orders' });
      }
      if (t.modules.has('inventory') && can(req, 'inventory.view')) {
        const n = await row<any>(c, `SELECT count(DISTINCT l.variant_id)::int AS n FROM stock_levels l JOIN products p ON p.id=l.product_id AND p.tenant_id=l.tenant_id
            WHERE l.tenant_id=$1 AND l.reorder_point IS NOT NULL AND l.on_hand <= l.reorder_point AND p.status='active'`, [t.id]);
        if (n && n.n > 0) {
          // the three furthest below their point, one line per item however many warehouses are short
          const names = await rows<any>(c, `SELECT name FROM (SELECT DISTINCT ON (l.variant_id) coalesce(v.name, p.name) AS name, (l.reorder_point - l.on_hand) AS gap FROM stock_levels l
              JOIN product_variants v ON v.id=l.variant_id AND v.tenant_id=l.tenant_id JOIN products p ON p.id=l.product_id AND p.tenant_id=l.tenant_id
             WHERE l.tenant_id=$1 AND l.reorder_point IS NOT NULL AND l.on_hand <= l.reorder_point AND p.status='active' ORDER BY l.variant_id, gap DESC) x ORDER BY gap DESC, name LIMIT 3`, [t.id]);
          attention.push({ key: 'low_stock', n: n.n, names: names.map((x: any) => x.name), to: '/stock?state=low' });
        }
      }
      if (t.modules.has('batches_expiry') && can(req, 'inventory.view')) {
        const o = await row<any>(c, `SELECT count(*)::int AS n, to_char(min(expires_on), 'YYYY-MM-DD') AS first FROM stock_batches WHERE tenant_id=$1 AND qty > 0 AND expires_on IS NOT NULL AND expires_on <= ($2::date + 30)`, [t.id, todayStr]);
        if (o && o.n > 0) attention.push({ key: 'expiry', n: o.n, first: o.first || null, to: '/stock/expiry' });
      }
      if (t.modules.has('crm') && can(req, 'customer.view')) {
        const o = await row<any>(c, `SELECT count(*)::int AS n, coalesce(sum(balance), 0) AS total FROM customers WHERE tenant_id=$1 AND balance > 0`, [t.id]);
        if (o && o.n > 0) attention.push({ key: 'receivables', n: o.n, total: num(o.total), to: '/customers?state=debtors' });
      }
      return {
        store: { name: store.name, template: t.template, template_name: tpl?.ar, look: lookByKey(store.branding?.look).ar },
        today: today ? { ...today, invoices: Number(today.invoices), open_shifts: openShifts } : null,
        trend,
        attention,
        setup,
        counts: { ...counts, modules_enabled: enabled.length, modules_ready: enabled.filter((m) => m.since <= BUILT_MILESTONE).length },
        upcoming: Array.from(upcoming.entries()).sort((a, b) => a[0] - b[0]).map(([milestone, modules]) => ({ milestone, modules })),
        recent,
      };
    });
  });
}
