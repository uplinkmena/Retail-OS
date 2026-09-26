import { PoolClient } from 'pg';
import { attempt, pq, row, rows, withTenant } from '../../platform/db';
import { config } from '../../config';
import { money, moneyOrBlank, queueMessage, storeInfo, whenText } from '../messaging/service';
import { tickDue } from '../messaging/outbox';
import { num } from '../inventory/service';
import { loyaltySettings, tierByKey } from './service';
import { publicUrlNow } from '../../platform/public-url';

/**
 * The messages loyalty owes a customer, and the one job that runs on a clock.
 *
 * Each of these is a promise the shop made — you reached a tier, here is your gift, the thing you asked about
 * is back — so they are queued through the same outbox as everything else and are never sent from a request.
 */

/** Congratulations on climbing. Sent once, when the tier actually changes. */
export async function onTierChanged(c: PoolClient, tenantId: string, customerId: string, tierKey: string | null): Promise<void> {
  if (!tierKey) return;
  await attempt(c, async (cc) => {
    const store = await storeInfo(cc, tenantId);
    if (!store || !store.whatsapp) return;
    const s = loyaltySettings(store.settings);
    const tier = tierByKey(s, tierKey);
    if (!tier) return;
    const cust = await row<any>(cc, `SELECT name, points FROM customers WHERE tenant_id=$1 AND id=$2`, [tenantId, customerId]);
    const benefit = [
      tier.discount_pct > 0 ? `خصم ${tier.discount_pct}٪ على كل مشترياتك` : null,
      tier.earn_multiplier > 1 ? `نقط أسرع ×${tier.earn_multiplier}` : null,
    ].filter(Boolean).join(' · ');
    await queueMessage(cc, tenantId, {
      event: 'tier_up', customerId,
      vars: { customer: cust?.name || '', tier: tier.name, benefit, points: String(cust?.points ?? 0) },
      dedupeKey: `tier:${customerId}:${tier.key}`,
    }, store);
  });
}

/** A gift somebody in the shop decided to give: points, a coupon, or both. */
export async function onRewardGranted(c: PoolClient, tenantId: string, customerId: string, gift: { gift: string; code?: string | null; reason?: string | null; expires?: string | null; key: string }): Promise<void> {
  await attempt(c, async (cc) => {
    const store = await storeInfo(cc, tenantId);
    if (!store || !store.whatsapp) return;
    const cust = await row<any>(cc, `SELECT name FROM customers WHERE tenant_id=$1 AND id=$2`, [tenantId, customerId]);
    await queueMessage(cc, tenantId, {
      event: 'reward_granted', customerId,
      vars: {
        customer: cust?.name || '', gift: gift.gift, code: gift.code || '', reason: gift.reason || '',
        expires: gift.expires ? whenText(gift.expires, store.timezone, false) : '',
      },
      dedupeKey: `reward:${gift.key}`,
    }, store);
  });
}

/** Both sides of a referral hear about it the moment it pays. */
export async function onReferralPaid(c: PoolClient, tenantId: string, referrerId: string, friendName: string, points: number): Promise<void> {
  await attempt(c, async (cc) => {
    const store = await storeInfo(cc, tenantId);
    if (!store || !store.whatsapp) return;
    const cust = await row<any>(cc, `SELECT name, points FROM customers WHERE tenant_id=$1 AND id=$2`, [tenantId, referrerId]);
    await queueMessage(cc, tenantId, {
      event: 'referral_reward', customerId: referrerId,
      vars: { customer: cust?.name || '', friend: friendName, points: String(points), balance: String(cust?.points ?? 0) },
      dedupeKey: `referral:${referrerId}:${friendName}:${points}`,
    }, store);
  });
}

/** The answer to something a customer asked for. */
export async function onRequestAnswered(c: PoolClient, tenantId: string, request: any): Promise<void> {
  await attempt(c, async (cc) => {
    const store = await storeInfo(cc, tenantId);
    if (!store || !store.whatsapp) return;
    const cust = await row<any>(cc, `SELECT name FROM customers WHERE tenant_id=$1 AND id=$2`, [tenantId, request.customer_id]);
    await queueMessage(cc, tenantId, {
      event: 'request_answered', customerId: request.customer_id,
      vars: { customer: cust?.name || '', subject: request.subject, reply: request.reply || '' },
      docType: 'request', docId: request.id, docCode: request.code,
      dedupeKey: `request_answered:${request.id}:${request.replied_at || ''}`,
    }, store);
  });
}

/** After a handover, ask how it went — only when the shop switched this on. */
export async function onOrderCompletedAskReview(c: PoolClient, tenantId: string, order: any): Promise<void> {
  if (!order?.customer_id) return;
  await attempt(c, async (cc) => {
    const store = await storeInfo(cc, tenantId);
    if (!store || !store.whatsapp) return;
    await queueMessage(cc, tenantId, {
      event: 'review_request', customerId: order.customer_id,
      vars: { customer: order.customer_label, code: order.code, link: `${publicUrlNow()}/s/${store.slug}/orders/${order.id}` },
      docType: 'order', docId: order.id, docCode: order.code,
      dedupeKey: `review_request:${order.id}`,
    }, store);
  });
}

/* ------------------------------------------------------------------ the waiting list */

/**
 * Everybody who asked to hear when something came back, told once, when it is really on the shelf.
 *
 * It runs on a clock rather than off a single stock movement so that every way stock arrives — a delivery, a
 * transfer, a return, a stock count — wakes the same list.
 */
export async function backInStockTick(force = false): Promise<number> {
  if (!force && !(await tickDue('back_in_stock', 290))) return 0;
  const stores = await pq<any>(`SELECT t.id FROM tenants t
     WHERE t.status='active' AND EXISTS (SELECT 1 FROM tenant_modules m WHERE m.tenant_id=t.id AND m.module='back_in_stock' AND m.enabled)`);
  let sent = 0;
  for (const t of stores) {
    try {
      await withTenant(t.id, async (c) => {
        const store = await storeInfo(c, t.id);
        if (!store || !store.whatsapp) return;
        const ready = await rows<any>(c, `
          SELECT a.id, a.customer_id, a.variant_id, p.name, v.name AS variant_name, v.price
            FROM stock_alerts a
            JOIN product_variants v ON v.id=a.variant_id AND v.tenant_id=a.tenant_id
            JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
           WHERE a.tenant_id=$1 AND a.status='waiting' AND p.status='active' AND v.status='active'
             AND coalesce((SELECT sum(sl.on_hand - sl.reserved) FROM stock_levels sl
                            JOIN warehouses w ON w.id=sl.warehouse_id AND w.tenant_id=sl.tenant_id AND w.status='active'
                           WHERE sl.tenant_id=a.tenant_id AND sl.variant_id=a.variant_id), 0) > 0
           LIMIT 200`, [t.id]);
        for (const a of ready) {
          const label = a.variant_name ? `${a.name} — ${a.variant_name}` : a.name;
          const cust = await row<any>(c, `SELECT name FROM customers WHERE tenant_id=$1 AND id=$2`, [t.id, a.customer_id]);
          const q = await queueMessage(c, t.id, {
            event: 'back_in_stock', customerId: a.customer_id,
            vars: { customer: cust?.name || '', item: label, price: money(a.price) },
            dedupeKey: `back_in_stock:${a.id}`,
          }, store);
          await c.query(`UPDATE stock_alerts SET status='notified', notified_at=now() WHERE tenant_id=$1 AND id=$2`, [t.id, a.id]);
          if (q.ok) sent++;
        }
      });
    } catch { /* one store's waiting list never blocks another's */ }
  }
  return sent;
}

export { moneyOrBlank, num };
