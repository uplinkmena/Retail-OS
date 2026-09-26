import { pq, row, rows, withTenant } from '../../platform/db';
import { tickDue } from '../messaging/outbox';
import { storeInfo } from '../messaging/service';
import { askDueBaskets } from '../orders/recurring';
import { expireMemberships } from './memberships';
import { remindAppointment, tellInstalmentDue, tellWarrantyEnding } from './hooks';
import { serviceSettings } from './service';
import { expireWarranties } from './warranty';

/**
 * The jobs that run on a clock rather than on somebody pressing something: the reminder before an hour, the
 * warning before a warranty ends, the month before an instalment falls due, and the weekly basket.
 *
 * Every one of them is idempotent and marks what it has done on the row itself, so a dispatcher that runs
 * twice, or a server that restarts mid-sweep, never sends the same person the same message again.
 */

const SYSTEM = { type: 'system' as const, id: null, label: 'system' };
const ctx = (tenantId: string) => ({ tenantId, actor: SYSTEM, userId: null, userLabel: 'النظام' });

async function storesWith(module: string): Promise<{ id: string; timezone: string; slug: string; settings: any }[]> {
  return pq<any>(`SELECT t.id, t.timezone, t.slug, t.settings FROM tenants t
     WHERE t.status='active' AND EXISTS (SELECT 1 FROM tenant_modules m WHERE m.tenant_id=t.id AND m.module=$1 AND m.enabled)`, [module]);
}

/** "فاكر ميعادك؟" — once per booking, the number of hours before it that the shop chose. */
export async function appointmentReminderTick(force = false): Promise<number> {
  if (!force && !(await tickDue('appointment_reminder', 290))) return 0;
  let sent = 0;
  for (const t of await storesWith('appointments')) {
    const cfg = serviceSettings(t.settings);
    if (!cfg.reminder_hours) continue;
    try {
      await withTenant(t.id, async (c) => {
        const store = await storeInfo(c, t.id);
        if (!store || !store.whatsapp) return;
        const due = await rows<any>(c, `
          SELECT * FROM appointments
           WHERE tenant_id=$1 AND status IN ('booked','confirmed') AND reminded_at IS NULL AND phone IS NOT NULL
             AND starts_at > now() AND starts_at <= now() + ($2 || ' hours')::interval
           ORDER BY starts_at LIMIT 200`, [t.id, String(cfg.reminder_hours)]);
        for (const a of due) {
          // marked first: a message that failed to build must not be retried for ever
          await c.query(`UPDATE appointments SET reminded_at=now() WHERE tenant_id=$1 AND id=$2`, [t.id, a.id]);
          if (await remindAppointment(c, t.id, a)) sent++;
        }
      });
    } catch (e) { console.error('appointment reminder failed', t.id, e); }
  }
  return sent;
}

/** Warranties that end soon get one warning; the ones whose day has passed are simply closed. */
export async function warrantyTick(force = false): Promise<number> {
  if (!force && !(await tickDue('warranty', 3500))) return 0;
  const AHEAD = 14;
  let sent = 0;
  for (const t of await storesWith('warranty')) {
    try {
      await withTenant(t.id, async (c) => {
        await expireWarranties(c, t.id);
        const store = await storeInfo(c, t.id);
        if (!store || !store.whatsapp) return;
        const soon = await rows<any>(c, `
          SELECT * FROM warranties
           WHERE tenant_id=$1 AND status='active' AND notified_at IS NULL AND phone IS NOT NULL
             AND ends_on BETWEEN current_date AND current_date + $2 LIMIT 200`, [t.id, AHEAD]);
        for (const w of soon) {
          await c.query(`UPDATE warranties SET notified_at=now() WHERE tenant_id=$1 AND id=$2`, [t.id, w.id]);
          const days = Math.max(0, Math.round((new Date(w.ends_on).getTime() - Date.now()) / 86400_000));
          if (await tellWarrantyEnding(c, t.id, w, days)) sent++;
        }
      });
    } catch (e) { console.error('warranty tick failed', t.id, e); }
  }
  return sent;
}

/** Packages whose day has passed are closed, once, with a line in their own book saying why. */
export async function membershipTick(force = false): Promise<number> {
  if (!force && !(await tickDue('memberships', 3500))) return 0;
  let closed = 0;
  for (const t of await storesWith('memberships')) {
    try { await withTenant(t.id, async (c) => { closed += await expireMemberships(c, ctx(t.id)); }); }
    catch (e) { console.error('membership tick failed', t.id, e); }
  }
  return closed;
}

/** A month coming up, and a month that has gone past: one reminder each, never a daily nag. */
export async function installmentTick(force = false): Promise<number> {
  if (!force && !(await tickDue('installments', 3500))) return 0;
  const AHEAD = 3;
  let sent = 0;
  for (const t of await storesWith('installments')) {
    try {
      await withTenant(t.id, async (c) => {
        const store = await storeInfo(c, t.id);
        if (!store || !store.whatsapp) return;
        const due = await rows<any>(c, `
          SELECT d.*, p.code, p.customer_id, p.months, p.total,
                 (SELECT coalesce(sum(x.paid_amount), 0) FROM installment_dues x WHERE x.tenant_id=d.tenant_id AND x.plan_id=d.plan_id) AS paid_total
            FROM installment_dues d
            JOIN installment_plans p ON p.id=d.plan_id AND p.tenant_id=d.tenant_id
           WHERE d.tenant_id=$1 AND p.status='active' AND d.status IN ('due','partial') AND d.reminded_at IS NULL
             AND d.due_on <= current_date + $2 LIMIT 200`, [t.id, AHEAD]);
        for (const d of due) {
          await c.query(`UPDATE installment_dues SET reminded_at=now() WHERE tenant_id=$1 AND id=$2`, [t.id, d.id]);
          const days = Math.round((new Date(d.due_on).getTime() - Date.now()) / 86400_000);
          if (await tellInstalmentDue(c, t.id, d, d, days)) sent++;
        }
      });
    } catch (e) { console.error('installment tick failed', t.id, e); }
  }
  return sent;
}

/** The weekly basket: one message on its day, with a link the customer taps to confirm. */
export async function recurringBasketTick(force = false): Promise<number> {
  if (!force && !(await tickDue('recurring', 290))) return 0;
  let sent = 0;
  for (const t of await storesWith('recurring_orders')) {
    try {
      await withTenant(t.id, async (c) => {
        const store = await storeInfo(c, t.id);
        if (!store || !store.whatsapp) return;
        sent += await askDueBaskets(c, { ...ctx(t.id), timezone: t.timezone, slug: t.slug });
      });
    } catch (e) { console.error('recurring basket tick failed', t.id, e); }
  }
  return sent;
}
