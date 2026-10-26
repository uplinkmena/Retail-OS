import { pq, rows, withTenant } from '../../platform/db';
import { tickDue } from '../messaging/outbox';
import { vetSettings, localDay, tellOwner } from './core';
import { dueText } from './routes';

/**
 * The clinic's clock: each pet's latest dose of each vaccine is remembered to its owner once, the days before it
 * is due that the clinic chose; a follow-up the doctor set is remembered the day before.
 */
export async function vetTick(force = false): Promise<void> {
  if (!force && !(await tickDue('vet', 290))) return;
  const clinics = await pq<any>(`SELECT t.id, t.timezone, t.settings FROM tenants t JOIN tenant_modules m ON m.tenant_id=t.id AND m.module='vet_clinic' AND m.enabled WHERE t.status='active'`);
  for (const t of clinics) {
    const s = vetSettings(t.settings); const today = localDay(t.timezone);
    try {
      await withTenant(t.id, async (c) => {
        if (s.reminders) {
          const due = await rows<any>(c, `SELECT * FROM (
                SELECT DISTINCT ON (x.pet_id, coalesce(x.type_id::text, x.name)) x.id, x.name, x.next_due_on, x.reminded_at, p.name AS pet, p.customer_id
                  FROM vet_vaccinations x JOIN vet_pets p ON p.id=x.pet_id AND p.tenant_id=x.tenant_id AND p.status='active'
                 WHERE x.tenant_id=$1 AND x.status='given' ORDER BY x.pet_id, coalesce(x.type_id::text, x.name), x.given_on DESC, x.created_at DESC) d
              WHERE d.reminded_at IS NULL AND d.next_due_on IS NOT NULL AND d.next_due_on BETWEEN $2::date AND $2::date + $3::int`, [t.id, today, s.remind_days]);
          for (const x of due) {
            const day = x.next_due_on instanceof Date ? x.next_due_on.toISOString().slice(0, 10) : String(x.next_due_on).slice(0, 10);
            await c.query(`UPDATE vet_vaccinations SET reminded_at=now() WHERE tenant_id=$1 AND id=$2`, [t.id, x.id]);
            await tellOwner(c, { tenantId: t.id }, 'vet_vaccine_due', { customer_id: x.customer_id, pet: x.pet, key: x.id, vars: { vaccine: x.name, due: dueText(day, today) } });
          }
        }
        if (s.followups) {
          for (const v of await rows<any>(c, `UPDATE vet_visits v SET followup_sent_at=now() FROM vet_pets p WHERE v.tenant_id=$1 AND p.tenant_id=v.tenant_id AND p.id=v.pet_id AND v.status='done'
                AND v.followup_sent_at IS NULL AND v.next_visit_on = $2::date + 1 RETURNING v.id, v.customer_id, v.next_visit_note, p.name AS pet`, [t.id, today]))
            await tellOwner(c, { tenantId: t.id }, 'vet_followup', { customer_id: v.customer_id, pet: v.pet, key: v.id, vars: { note: v.next_visit_note ? `(${v.next_visit_note})` : '' } });
        }
      });
    } catch (e) { console.error('vet tick failed', t.id, e); }
  }
}
