import { pone, pq, rows, withTenant } from './db';
import { config, VERSION } from '../config';
import { num } from '../modules/inventory/service';
import { shiftTotals } from '../modules/pos/shifts';

/**
 * «المبيعات على موبايلك» (the Windows program): when the owner switches it on, today's sales summary goes to their own account on
 * UPLINKO Control every ten minutes while there is a line, and they read it on their portal page from anywhere. Only the summary —
 * totals, by payment method, by hour, the five best sellers, what each drawer should hold — and nothing at all until it is on.
 */

const EVERY = 10 * 60_000;
export async function pulseState(): Promise<{ on: boolean; at: string | null; ok: boolean | null; reason: string | null }> {
  const r = await pone<any>(`SELECT value FROM platform_settings WHERE key='sales_pulse'`).catch(() => null);
  const v = r?.value || {};
  return { on: !!v.on, at: v.at ?? null, ok: v.ok ?? null, reason: v.reason ?? null };
}
async function save(v: any) {
  await pq(`INSERT INTO platform_settings(key, value) VALUES ('sales_pulse', $1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()`, [JSON.stringify(v)]);
}
export async function setPulse(on: boolean): Promise<void> { const s = await pulseState(); await save({ ...s, on, ...(on ? {} : { at: null, ok: null, reason: null }) }); }

/** Today's summary of the shop on this PC, in its own timezone. */
export async function summary(tenantId: string): Promise<any> {
  return withTenant(tenantId, async (c) => {
    const t = (await c.query(`SELECT name, currency, timezone FROM tenants WHERE id=$1`, [tenantId])).rows[0];
    const tz = t.timezone || 'Africa/Cairo';
    const day = new Date().toLocaleDateString('en-CA', { timeZone: tz });
    const today = `(s.created_at AT TIME ZONE $2)::date = $3::date`;
    const totals = (await c.query(`SELECT count(*) FILTER (WHERE s.kind='sale')::int AS n, coalesce(sum(s.total) FILTER (WHERE s.kind='sale'),0) AS total, coalesce(sum(s.total) FILTER (WHERE s.kind='return'),0) AS returns, max(s.created_at) AS last_at
        FROM sales s WHERE s.tenant_id=$1 AND s.status='completed' AND ${today}`, [tenantId, tz, day])).rows[0];
    const yesterday = (await c.query(`SELECT coalesce(sum(s.total),0) AS total FROM sales s WHERE s.tenant_id=$1 AND s.status='completed' AND s.kind='sale' AND (s.created_at AT TIME ZONE $2)::date = $3::date - 1`, [tenantId, tz, day])).rows[0];
    const methods = await rows<any>(c, `SELECT p.method, coalesce(sum(p.amount),0) AS amount FROM sale_payments p JOIN sales s ON s.id=p.sale_id AND s.tenant_id=p.tenant_id
        WHERE p.tenant_id=$1 AND s.status='completed' AND s.kind='sale' AND ${today} GROUP BY p.method ORDER BY 2 DESC`, [tenantId, tz, day]);
    const hours = await rows<any>(c, `SELECT extract(hour FROM s.created_at AT TIME ZONE $2)::int AS h, coalesce(sum(s.total),0) AS total FROM sales s
        WHERE s.tenant_id=$1 AND s.status='completed' AND s.kind='sale' AND ${today} GROUP BY 1`, [tenantId, tz, day]);
    const top = await rows<any>(c, `SELECT l.name, sum(l.qty) AS qty, sum(l.total) AS total FROM sale_lines l JOIN sales s ON s.id=l.sale_id AND s.tenant_id=l.tenant_id
        WHERE l.tenant_id=$1 AND s.status='completed' AND s.kind='sale' AND ${today} GROUP BY l.name ORDER BY 3 DESC LIMIT 5`, [tenantId, tz, day]);
    const open = await rows<any>(c, `SELECT sh.id, r.name FROM shifts sh JOIN registers r ON r.id=sh.register_id AND r.tenant_id=sh.tenant_id WHERE sh.tenant_id=$1 AND sh.status='open' LIMIT 8`, [tenantId]);
    const drawers: any[] = [];
    for (const o of open) drawers.push({ name: String(o.name).slice(0, 60), expected_cash: (await shiftTotals(c, tenantId, o.id)).expected_cash });
    const byHour = Array.from({ length: 24 }, (_, h) => num(hours.find((x) => x.h === h)?.total));
    return { day, store: String(t.name).slice(0, 80), currency: t.currency || 'EGP', sales_count: totals.n, sales_total: num(totals.total), returns_total: num(totals.returns),
      by_method: methods.map((m) => ({ method: m.method, amount: num(m.amount) })), hours: byHour, top: top.map((x) => ({ name: String(x.name).slice(0, 80), qty: num(x.qty), total: num(x.total) })),
      drawers, yesterday_total: num(yesterday.total), last_sale_at: totals.last_at ? new Date(totals.last_at).toISOString() : null };
  });
}

/** Sends one summary now. */
export async function pulseNow(): Promise<{ ok: boolean; reason?: string }> {
  if (config.edition !== 'desktop' || !config.controlUrl) return { ok: false, reason: 'not_desktop' };
  const lic = await pone<any>(`SELECT format, token FROM licenses WHERE tenant_id IS NULL`).catch(() => null);
  if (lic?.format !== 'uca1' || !lic.token) return { ok: false, reason: 'not_activated' };
  const shop = await pone<any>(`SELECT id FROM tenants WHERE status='active' ORDER BY created_at LIMIT 1`);
  if (!shop) return { ok: false, reason: 'no_shop' };
  const data = await summary(shop.id);
  try {
    const r = await fetch(`${config.controlUrl}/api/v1/desktop/pulse`, { method: 'POST', signal: AbortSignal.timeout(15000),
      headers: { 'content-type': 'application/json', 'user-agent': `UPLINKO-RetailOS/${VERSION}` }, body: JSON.stringify({ product: 'retail-os', grant: lic.token, data }) });
    return r.ok ? { ok: true } : { ok: false, reason: `control_${r.status}` };
  } catch { return { ok: false, reason: 'no_line' }; }
}

/** Every ten minutes while it is on. A missed one waits for the next; nothing in the shop waits for it. */
export async function salesPulseTick(): Promise<void> {
  if (config.edition !== 'desktop') return;
  const s = await pulseState();
  if (!s.on || (s.at && Date.now() - new Date(s.at).getTime() < EVERY)) return;
  const r = await pulseNow();
  await save({ ...s, at: new Date().toISOString(), ok: r.ok, reason: r.reason ?? null });
}
