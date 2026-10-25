import { pq, rows, withTenant } from '../../platform/db';
import { tickDue } from '../messaging/outbox';
import { notify } from '../messaging/service';
import { num } from '../inventory/service';
import { eventsSettings, tellCustomer, KIND_AR } from './core';

/**
 * The hall's clock, every few minutes: a hold past its time frees the date; a week and a day before an event the
 * family is reminded; three days before, one reminder of what is left to pay; tomorrow's events reach the staff.
 * Each step marks what it did, so nothing is sent twice.
 */
export async function eventsTick(force = false): Promise<void> {
  if (!force && !(await tickDue('events', 290))) return;
  const halls = await pq<any>(`SELECT t.id, t.timezone, t.settings FROM tenants t JOIN tenant_modules m ON m.tenant_id=t.id AND m.module='events_hall' AND m.enabled WHERE t.status='active'`);
  for (const t of halls) {
    const ctx = { tenantId: t.id, timezone: t.timezone };
    const s = eventsSettings(t.settings);
    try {
      await withTenant(t.id, async (c) => {
        const expired = await rows<any>(c, `UPDATE event_bookings SET status='cancelled', cancelled_reason='انتهى الحجز المبدئي' WHERE tenant_id=$1 AND status='hold' AND hold_until < now() AND paid - refunded <= 0 RETURNING *`, [t.id]);
        for (const b of expired) await notify(c, t.id, { kind: 'event_hold_expired', severity: 'warn', title: `الحجز المبدئي ${b.code} انتهى`, body: `${b.customer_label} — التاريخ اتفك`, link: `/events/${b.id}`, permission: 'events.view', dedupeKey: `evexp:${b.id}` });
        if (!s.reminders) return;
        const week = await rows<any>(c, `UPDATE event_bookings SET reminded_week_at=now() WHERE tenant_id=$1 AND status='confirmed' AND reminded_week_at IS NULL
            AND day BETWEEN (now() AT TIME ZONE $2)::date + 6 AND (now() AT TIME ZONE $2)::date + 7 RETURNING *`, [t.id, t.timezone]);
        for (const b of week) await tellCustomer(c, ctx, b, 'event_reminder', { key: 'week', days: 'أسبوع' });
        const day = await rows<any>(c, `UPDATE event_bookings SET reminded_day_at=now() WHERE tenant_id=$1 AND status='confirmed' AND reminded_day_at IS NULL
            AND day = (now() AT TIME ZONE $2)::date + 1 RETURNING *`, [t.id, t.timezone]);
        for (const b of day) {
          await tellCustomer(c, ctx, b, 'event_reminder', { key: 'day', days: 'يوم' });
          await notify(c, t.id, { kind: 'event_tomorrow', severity: 'info', title: `بكرة: ${b.title || KIND_AR[b.kind]}`, body: `${b.customer_label} — ${b.guests} ضيف`, link: `/events/${b.id}`, permission: 'events.view', dedupeKey: `evtmr:${b.id}` });
        }
        const owe = await rows<any>(c, `UPDATE event_bookings SET reminded_balance_at=now() WHERE tenant_id=$1 AND status='confirmed' AND reminded_balance_at IS NULL
            AND total - (paid - refunded) > 0 AND day BETWEEN (now() AT TIME ZONE $2)::date AND (now() AT TIME ZONE $2)::date + 3 RETURNING *`, [t.id, t.timezone]);
        for (const b of owe) if (num(b.total) - num(b.paid) + num(b.refunded) > 0) await tellCustomer(c, ctx, b, 'event_balance', { key: 'balance' });
      });
    } catch (e) { console.error('events tick failed', t.id, e); }
  }
}
