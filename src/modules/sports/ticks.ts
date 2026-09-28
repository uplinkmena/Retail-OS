import { pq, row, rows, withTenant } from '../../platform/db';
import { tickDue } from '../messaging/outbox';
import { queueMessage, storeInfo, whenText } from '../messaging/service';
import { publicUrlNow } from '../../platform/public-url';
import { issueCard } from './members';

/**
 * The club's clock, once an hour: a subscription ending in three days gets one reminder with the card link,
 * a freeze that has used up its allowance thaws by itself, and a booked pitch gets a reminder two hours before.
 */

const SYSTEM_LABEL = 'النظام';

async function clubs(): Promise<{ id: string; timezone: string; slug: string }[]> {
  return pq(`SELECT t.id, t.timezone, t.slug FROM tenants t JOIN tenant_modules m ON m.tenant_id=t.id AND m.module='sports_club' AND m.enabled WHERE t.status='active'`);
}

export async function sportsTick(force = false): Promise<void> {
  if (!force && !(await tickDue('sports', 3500))) return;
  for (const t of await clubs()) {
    try {
      await withTenant(t.id, async (c) => {
        // a freeze thaws when its allowance is spent, adding exactly those days
        await c.query(`UPDATE memberships SET status='active', freeze_days_used = max_freeze_days,
            expires_on = CASE WHEN expires_on IS NULL THEN NULL ELSE expires_on + (max_freeze_days - freeze_days_used) END, frozen_from=NULL
          WHERE tenant_id=$1 AND status='frozen' AND frozen_from + (max_freeze_days - freeze_days_used) <= (now() AT TIME ZONE $2)::date`, [t.id, t.timezone]);
        const store = await storeInfo(c, t.id);
        if (!store?.whatsapp) return;
        // no line yet: nothing is marked reminded, so the reminder still goes once a line is connected
        const line = await row<any>(c, `SELECT status FROM wa_connections WHERE tenant_id=$1`, [t.id]);
        if (!line || line.status === 'disabled') return;
        const ending = await rows<any>(c, `SELECT m.id, m.code, m.name, m.customer_id, m.expires_on, cu.name AS customer FROM memberships m JOIN customers cu ON cu.id=m.customer_id AND cu.tenant_id=m.tenant_id
           WHERE m.tenant_id=$1 AND m.status='active' AND m.kind IN ('period','sessions') AND m.reminded_at IS NULL AND m.expires_on IS NOT NULL
             AND m.expires_on BETWEEN (now() AT TIME ZONE $2)::date AND (now() AT TIME ZONE $2)::date + 3 LIMIT 100`, [t.id, t.timezone]);
        for (const m of ending) {
          const card = await issueCard(c, t.id, m.customer_id);
          await c.query(`UPDATE memberships SET reminded_at=now() WHERE tenant_id=$1 AND id=$2`, [t.id, m.id]);
          await queueMessage(c, t.id, { event: 'membership_expiring', customerId: m.customer_id, label: m.customer,
            vars: { store: store.name, customer: m.customer, plan: m.name, until: whenText(m.expires_on, store.timezone, false), card: `${publicUrlNow()}/card/${card.token}` },
            docType: 'membership', docId: m.id, docCode: m.code, dedupeKey: `membership_expiring:${m.id}` }, store).catch(() => undefined);
        }
        const soon = await rows<any>(c, `SELECT b.*, f.name AS facility FROM facility_bookings b JOIN facilities f ON f.id=b.facility_id AND f.tenant_id=b.tenant_id
           WHERE b.tenant_id=$1 AND b.status='booked' AND b.reminded_at IS NULL AND b.starts_at BETWEEN now() + interval '30 minutes' AND now() + interval '2 hours' LIMIT 100`, [t.id]);
        for (const b of soon) {
          await c.query(`UPDATE facility_bookings SET reminded_at=now() WHERE tenant_id=$1 AND id=$2`, [t.id, b.id]);
          await queueMessage(c, t.id, { event: 'facility_reminder', customerId: b.customer_id, phone: b.customer_id ? null : b.phone, label: b.customer_label,
            vars: { store: store.name, customer: b.customer_label, facility: b.facility, when: whenText(b.starts_at, store.timezone), code: b.code },
            docType: 'facility_booking', docId: b.id, docCode: b.code, dedupeKey: `facility_reminder:${b.id}` }, store).catch(() => undefined);
        }
      });
    } catch (e) { console.error('sports tick failed', t.id, e); }
  }
}

/** A booking confirmed on WhatsApp the moment it is made. */
export async function tellBooked(c: any, tenantId: string, b: any): Promise<void> {
  const store = await storeInfo(c, tenantId);
  if (!store?.whatsapp) return;
  const f = await row<any>(c, `SELECT name FROM facilities WHERE tenant_id=$1 AND id=$2`, [tenantId, b.facility_id]);
  await queueMessage(c, tenantId, { event: 'facility_booked', customerId: b.customer_id, phone: b.customer_id ? null : b.phone, label: b.customer_label,
    vars: { store: store.name, customer: b.customer_label, facility: f?.name || '', when: whenText(b.starts_at, store.timezone), code: b.code, price: String(Number(b.price)), deposit: Number(b.deposit_paid) > 0 ? String(Number(b.deposit_paid)) : '' },
    docType: 'facility_booking', docId: b.id, docCode: b.code, dedupeKey: `facility_booked:${b.id}` }, store).catch(() => undefined);
}

/** The member's card, sent to their WhatsApp. */
export async function sendCard(c: any, tenantId: string, customerId: string, token: string, code: string): Promise<boolean> {
  const store = await storeInfo(c, tenantId);
  if (!store?.whatsapp) return false;
  const cu = await row<any>(c, `SELECT name FROM customers WHERE tenant_id=$1 AND id=$2`, [tenantId, customerId]);
  const r = await queueMessage(c, tenantId, { event: 'member_card', customerId, label: cu?.name,
    vars: { store: store.name, customer: cu?.name || '', code, card: `${publicUrlNow()}/card/${token}` }, docType: 'member_card', docId: customerId, docCode: code, force: true }, store).catch(() => ({ ok: false }));
  return !!(r as any).ok;
}
export { SYSTEM_LABEL };
