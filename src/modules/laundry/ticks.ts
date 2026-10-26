import { pq, rows, withTenant } from '../../platform/db';
import { tickDue } from '../messaging/outbox';
import { notify } from '../messaging/service';
import { laundrySettings, tell } from './core';

/**
 * The laundry's clock: a ready ticket nobody collected gets one reminder after the days the shop chose, and a
 * ticket past its promised time and still in the work is flagged to the staff once.
 */
export async function laundryTick(force = false): Promise<void> {
  if (!force && !(await tickDue('laundry', 290))) return;
  const shops = await pq<any>(`SELECT t.id, t.timezone, t.settings FROM tenants t JOIN tenant_modules m ON m.tenant_id=t.id AND m.module='laundry' AND m.enabled WHERE t.status='active'`);
  for (const t of shops) {
    const s = laundrySettings(t.settings);
    const ctx = { tenantId: t.id, timezone: t.timezone };
    try {
      await withTenant(t.id, async (c) => {
        if (s.remind_days > 0) {
          for (const o of await rows<any>(c, `UPDATE laundry_orders SET reminded_at=now() WHERE tenant_id=$1 AND status='ready' AND reminded_at IS NULL AND ready_at < now() - ($2::int * interval '1 day') RETURNING *`, [t.id, s.remind_days]))
            await tell(c, ctx, o, 'laundry_reminder');
        }
        for (const o of await rows<any>(c, `UPDATE laundry_orders SET late_flagged_at=now() WHERE tenant_id=$1 AND status='received' AND late_flagged_at IS NULL AND due_at < now() RETURNING id, code, customer_label, pieces`, [t.id]))
          await notify(c, t.id, { kind: 'laundry_late', severity: 'warn', title: `اتأخرت: ${o.code}`, body: `${o.customer_label} — ${o.pieces} قطعة، ميعادها عدّى`, link: `/laundry/${o.id}`, permission: 'laundry.view', dedupeKey: `llate:${o.id}` });
      });
    } catch (e) { console.error('laundry tick failed', t.id, e); }
  }
}
