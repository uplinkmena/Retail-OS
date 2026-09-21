import { PoolClient } from 'pg';
import { attempt, row, rows } from '../../platform/db';
import { money, notify, qty as qtyText, queueMessage, storeInfo, whenText } from '../messaging/service';
import { num } from '../inventory/service';

/**
 * What the outside world hears about a purchase order.
 *
 * The supplier gets the order itself on WhatsApp — the whole list, the total and the one link that lets them
 * answer it — and the shop gets a line in its own notification centre when they do. Each hook runs behind a
 * savepoint inside the transaction that changed the order, so a message that cannot be built never takes the
 * order down with it, and a message is never sent for an order that rolled back.
 */

const line = (l: { name: string; qty: number | string; unit_cost: number | string; supplier_sku?: string | null }) =>
  `• ${l.name}${l.supplier_sku ? ` (${l.supplier_sku})` : ''} — ${qtyText(l.qty)} × ${money(l.unit_cost)}`;

/** The order, in full, to the number the shop has for this supplier. Returns whether it actually went out. */
export async function onPurchaseOrderSent(c: PoolClient, tenantId: string, po: any, link: string): Promise<boolean> {
  const r = await attempt(c, async (cc) => {
    const store = await storeInfo(cc, tenantId);
    if (!store || !store.whatsapp) return false;
    const sup = await row<any>(cc, `SELECT name, phone FROM suppliers WHERE tenant_id=$1 AND id=$2`, [tenantId, po.supplier_id]);
    if (!sup?.phone) return false;
    const lines = await rows<any>(cc, `SELECT name, qty, unit_cost, supplier_sku FROM purchase_order_lines WHERE tenant_id=$1 AND purchase_order_id=$2 ORDER BY sort, id`, [tenantId, po.id]);
    const branch = po.branch_id ? await row<any>(cc, `SELECT name FROM branches WHERE tenant_id=$1 AND id=$2`, [tenantId, po.branch_id]) : null;
    const res = await queueMessage(cc, tenantId, {
      event: 'purchase_order', phone: sup.phone, label: sup.name,
      vars: {
        supplier: sup.name, code: po.code, items: lines.map(line).join('\n'), count: String(lines.length),
        total: money(po.total), expected: po.expected_on ? whenText(po.expected_on, store.timezone, false) : '',
        note: po.note || '', link, branch: branch?.name || '',
      },
      docType: 'purchase_order', docId: po.id, docCode: po.code, branchId: po.branch_id ?? null,
      // a resend is a new message on purpose: the link it carries is a new one
      dedupeKey: `purchase_order:${po.id}:${po.sent_at || ''}:${link.slice(-8)}`,
    }, store);
    return res.ok;
  });
  return !!r;
}

/** The shop's own people hear the answer, on the screen where they can act on it. */
export async function onPurchaseOrderAnswered(c: PoolClient, tenantId: string, po: any, status: 'confirmed' | 'declined'): Promise<void> {
  await attempt(c, async (cc) => {
    const sup = await row<any>(cc, `SELECT name FROM suppliers WHERE tenant_id=$1 AND id=$2`, [tenantId, po.supplier_id]);
    const name = sup?.name || '';
    await notify(cc, tenantId, {
      kind: 'purchase_answered', severity: status === 'confirmed' ? 'success' : 'warn',
      title: status === 'confirmed' ? `«${name}» وافق على ${po.code}` : `«${name}» اعتذر عن ${po.code}`,
      body: status === 'confirmed'
        ? `هيبعت بـ ${money(po.confirmed_total)}${num(po.confirmed_total) < num(po.total) ? ` من أصل ${money(po.total)}` : ''}${po.supplier_note ? ` · ${po.supplier_note}` : ''}`
        : po.supplier_note || null,
      link: `/purchases/${po.id}`, permission: 'purchase.request', branchId: po.branch_id ?? null,
      dedupeKey: `purchase_answered:${po.id}:${po.responded_at || ''}`,
    });
  });
}

/** A receipt for money the shop handed over, to the supplier's own number. */
export async function onSupplierPayment(c: PoolClient, tenantId: string, p: { supplierId: string; amount: number; balance: number; method: string; reference?: string | null }): Promise<void> {
  await attempt(c, async (cc) => {
    const store = await storeInfo(cc, tenantId);
    if (!store || !store.whatsapp) return;
    const sup = await row<any>(cc, `SELECT name, phone FROM suppliers WHERE tenant_id=$1 AND id=$2`, [tenantId, p.supplierId]);
    if (!sup?.phone) return;
    const METHOD_AR: Record<string, string> = { cash: 'كاش', card: 'كارت', wallet: 'محفظة', transfer: 'تحويل', cheque: 'شيك' };
    await queueMessage(cc, tenantId, {
      event: 'supplier_payment', phone: sup.phone, label: sup.name,
      vars: { supplier: sup.name, amount: money(p.amount), balance: money(p.balance), method: METHOD_AR[p.method] || p.method, reference: p.reference || '' },
      docType: 'supplier', docId: p.supplierId, docCode: null,
    }, store);
  });
}
