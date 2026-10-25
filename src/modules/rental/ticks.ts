import { pq, rows, withTenant } from '../../platform/db';
import { tickDue } from '../messaging/outbox';
import { notify } from '../messaging/service';
import { rentalSettings, tell } from './core';

/**
 * The rental shop's clock: the day before a fitting, a pickup or a return, one reminder each; the day after a
 * piece was due and is still out, one message to the customer and one alert to the shop. Each is marked once.
 */
export async function rentalTick(force = false): Promise<void> {
  if (!force && !(await tickDue('rental', 290))) return;
  const shops = await pq<any>(`SELECT t.id, t.timezone, t.settings FROM tenants t JOIN tenant_modules m ON m.tenant_id=t.id AND m.module='rental' AND m.enabled WHERE t.status='active'`);
  for (const t of shops) {
    if (!rentalSettings(t.settings).reminders) continue;
    const ctx = { tenantId: t.id, timezone: t.timezone };
    try {
      await withTenant(t.id, async (c) => {
        const tomorrow = `(now() AT TIME ZONE $2)::date + 1`;
        for (const o of await rows<any>(c, `UPDATE rental_orders SET reminded_fitting_at=now() WHERE tenant_id=$1 AND status IN ('reserved','request') AND reminded_fitting_at IS NULL AND fitting_on = ${tomorrow} RETURNING *`, [t.id, t.timezone]))
          await tell(c, ctx, o, 'rental_fitting');
        for (const o of await rows<any>(c, `UPDATE rental_orders SET reminded_pickup_at=now() WHERE tenant_id=$1 AND status='reserved' AND reminded_pickup_at IS NULL AND starts_on = ${tomorrow} RETURNING *`, [t.id, t.timezone]))
          await tell(c, ctx, o, 'rental_pickup');
        for (const o of await rows<any>(c, `UPDATE rental_orders SET reminded_return_at=now() WHERE tenant_id=$1 AND status='out' AND reminded_return_at IS NULL AND ends_on = ${tomorrow} RETURNING *`, [t.id, t.timezone]))
          await tell(c, ctx, o, 'rental_return');
        for (const o of await rows<any>(c, `UPDATE rental_orders SET reminded_late_at=now() WHERE tenant_id=$1 AND status='out' AND reminded_late_at IS NULL AND ends_on < (now() AT TIME ZONE $2)::date RETURNING *`, [t.id, t.timezone])) {
          await tell(c, ctx, o, 'rental_late');
          await notify(c, t.id, { kind: 'rental_late', severity: 'warn', title: `متأخر: ${o.code}`, body: `${o.customer_label} — كان المفروض يرجع`, link: `/rentals/${o.id}`, permission: 'rental.view', dedupeKey: `rntlate:${o.id}` });
        }
      });
    } catch (e) { console.error('rental tick failed', t.id, e); }
  }
}
