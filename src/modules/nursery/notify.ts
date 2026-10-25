import { PoolClient } from 'pg';
import { rows } from '../../platform/db';
import { queueMessage, queueToOwners, storeInfo, notify, type StoreInfo } from '../messaging/service';
import { publicUrlNow } from '../../platform/public-url';

/**
 * Telling a child's family. Every person on the child's list who receives updates and has a phone gets the
 * message — by their customer record when they have one (so a blocked customer is respected), by phone
 * otherwise. A dedupe key per person makes a retry or a double tap send nothing twice.
 */
export async function tellFamily(c: PoolClient, tenantId: string, childId: string, input: { event: string; vars: Record<string, string>; dedupe?: string | null; docType?: string; docId?: string; docCode?: string; payerOnly?: boolean }, store?: StoreInfo | null): Promise<number> {
  const s = store ?? (await storeInfo(c, tenantId));
  if (!s?.whatsapp) return 0;
  const people = await rows<any>(c, `SELECT p.id, p.customer_id, p.phone, p.name FROM nursery_child_people l JOIN nursery_people p ON p.id=l.person_id AND p.tenant_id=l.tenant_id
      WHERE l.tenant_id=$1 AND l.child_id=$2 AND p.status='active' AND ${input.payerOnly ? 'l.is_payer' : 'l.receives_updates'} AND (p.customer_id IS NOT NULL OR p.phone IS NOT NULL)`, [tenantId, childId]);
  let n = 0;
  for (const p of people) {
    const r = await queueMessage(c, tenantId, {
      event: input.event, customerId: p.customer_id, phone: p.customer_id ? null : p.phone, label: p.name, vars: input.vars,
      docType: input.docType ?? 'nursery_child', docId: input.docId ?? childId, docCode: input.docCode ?? null,
      dedupeKey: input.dedupe ? `${input.dedupe}:${p.id}` : null,
    }, s).catch(() => ({ ok: false }));
    if ((r as any).ok) n++;
  }
  return n;
}

export async function tellOwners(c: PoolClient, tenantId: string, event: string, vars: Record<string, string>, dedupe: string | null, alert: { title: string; body: string; link: string }): Promise<void> {
  await notify(c, tenantId, { kind: event, severity: 'danger', title: alert.title, body: alert.body, link: alert.link, permission: 'nursery.manage', dedupeKey: dedupe });
  await queueToOwners(c, tenantId, { event, vars, dedupeKey: dedupe }).catch(() => 0);
}

/** The parents' app for this nursery: the store's own app link. */
export async function appLink(c: PoolClient, tenantId: string, path = ''): Promise<string> {
  const s = await storeInfo(c, tenantId);
  return `${publicUrlNow()}/s/${s?.slug || ''}${path}`;
}
