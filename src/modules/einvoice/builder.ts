import { createHash } from 'crypto';
import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';

/**
 * A receipt in the shape Egypt's tax authority (ETA) takes on its receipt API.
 *
 * Everything here is arithmetic over rows the till already wrote. Three things are worth knowing:
 *
 * **Amounts are in the store's currency and always to two places.** ETA rejects a document whose totals do
 * not add up to the piastre, so the line totals are recomputed from the stored line amounts rather than
 * trusted from the header, and the header totals are the sums of those.
 *
 * **The UUID is derived from the document, and chained.** ETA requires each receipt's `uuid` to be the
 * SHA-256 of its serialised content with the uuid field blank, and `previousUUID` to be the last receipt's,
 * so a gap or a swap is visible to them. The serialisation rule is theirs (`"key""value"` pairs, keys in
 * upper case, arrays flattened under the parent key), and it is implemented here once.
 *
 * **What we do not know, we do not invent.** A product with no item code makes the document `skipped`,
 * with the product named, rather than a receipt with a made-up code that the state would accept today and
 * audit tomorrow.
 */

export type EtaSettings = {
  enabled: boolean;
  environment: 'preprod' | 'prod';
  activity_code: string;        // the taxpayer's activity code
  branch_code: string;          // branch id in the taxpayer profile
  pos_serial: string;           // the registered POS device serial
  pos_os_version: string;
  seller: { rin: string; name: string; country: string; governate: string; region_city: string; street: string; building_number: string };
  client_id: string;            // sealed in settings; never returned
  client_secret: string;        // sealed in settings; never returned
};

export function etaSettings(settings: any): EtaSettings {
  const e = settings?.eta || {};
  const s = e.seller || {};
  return {
    enabled: !!e.enabled,
    environment: e.environment === 'prod' ? 'prod' : 'preprod',
    activity_code: String(e.activity_code || ''), branch_code: String(e.branch_code || '0'),
    pos_serial: String(e.pos_serial || ''), pos_os_version: String(e.pos_os_version || 'linux'),
    seller: { rin: String(s.rin || ''), name: String(s.name || ''), country: String(s.country || 'EG'), governate: String(s.governate || ''), region_city: String(s.region_city || ''), street: String(s.street || ''), building_number: String(s.building_number || '') },
    client_id: String(e.client_id || ''), client_secret: String(e.client_secret || ''),
  };
}

/** Everything a receipt needs before one can be built. Missing pieces are named so the screen can say so. */
export function etaMissing(s: EtaSettings): string[] {
  const out: string[] = [];
  if (!s.seller.rin) out.push('seller.rin');
  if (!s.seller.name) out.push('seller.name');
  if (!s.activity_code) out.push('activity_code');
  if (!s.pos_serial) out.push('pos_serial');
  if (!s.client_id || !s.client_secret) out.push('credentials');
  return out;
}

const m2 = (n: number) => Math.round(Number(n) * 100) / 100;
const fx = (n: number) => m2(n).toFixed(2);

/**
 * ETA's canonical serialisation: for every property, `"KEY"` then the value; strings quoted, numbers as
 * they are, objects recursed, arrays written as the key repeated before each element. Whitespace none.
 */
export function canonical(value: any, key?: string): string {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map((v) => `"${(key || '').toUpperCase()}"${canonical(v)}`).join('');
  if (typeof value === 'object') return Object.entries(value).map(([k, v]) => (Array.isArray(v) ? canonical(v, k) : `"${k.toUpperCase()}"${canonical(v, k)}`)).join('');
  if (typeof value === 'string') return `"${value}"`;
  return `"${String(value)}"`;
}

export const uuidOf = (doc: any) => createHash('sha256').update(canonical({ ...doc, header: { ...doc.header, uuid: '' } })).digest('hex');

export type BuildResult = { ok: true; document: any; uuid: string; previousUuid: string | null } | { ok: false; reason: string; reason_ar: string };

/** Builds the receipt for one completed sale. Reads only; the caller stores it. */
export async function buildReceipt(c: PoolClient, tenantId: string, saleId: string, s: EtaSettings, store: { currency: string; timezone: string }): Promise<BuildResult> {
  const sale = await row<any>(c, `SELECT s.*, b.name AS branch_name FROM sales s LEFT JOIN branches b ON b.id = s.branch_id AND b.tenant_id = s.tenant_id WHERE s.tenant_id=$1 AND s.id=$2`, [tenantId, saleId]);
  if (!sale) return { ok: false, reason: 'Sale not found', reason_ar: 'الفاتورة مش موجودة' };
  if (sale.status !== 'completed') return { ok: false, reason: `Sale is ${sale.status}`, reason_ar: 'الفاتورة مش مقفولة' };
  const lines = await rows<any>(c, `
    SELECT l.name, l.qty, l.unit_price, l.discount_amount, l.tax_rate, l.tax_amount, l.total,
           p.item_code, p.item_code_type, u.code AS unit_code, l.variant_id
      FROM sale_lines l
      JOIN product_variants v ON v.id = l.variant_id AND v.tenant_id = l.tenant_id
      JOIN products p ON p.id = v.product_id AND p.tenant_id = v.tenant_id
      LEFT JOIN units u ON u.id = p.base_unit_id AND u.tenant_id = p.tenant_id
     WHERE l.tenant_id=$1 AND l.sale_id=$2 ORDER BY l.sort`, [tenantId, saleId]);
  if (!lines.length) return { ok: false, reason: 'No lines', reason_ar: 'الفاتورة مافيهاش سطور' };
  const nameless = lines.find((l) => !l.item_code || !l.item_code_type);
  if (nameless) return { ok: false, reason: `No item code on "${nameless.name}"`, reason_ar: `الصنف «${nameless.name}» مالوش كود ضريبي (GS1 أو EGS)` };

  const prev = await row<any>(c, `SELECT receipt_uuid FROM eta_documents WHERE tenant_id=$1 AND branch_id IS NOT DISTINCT FROM $2 AND status IN ('submitted','accepted') ORDER BY built_at DESC LIMIT 1`, [tenantId, sale.branch_id]);

  let net = 0, tax = 0, discount = 0, gross = 0;
  const itemData = lines.map((l) => {
    const qty = Number(l.qty); const unit = Number(l.unit_price);
    const lineGrossBeforeTax = m2(qty * unit);
    const disc = m2(l.discount_amount);
    const netSale = m2(lineGrossBeforeTax - disc);
    const t = m2(l.tax_amount);
    net += netSale; tax += t; discount += disc; gross += m2(netSale + t);
    return {
      internalCode: l.variant_id, description: l.name, itemType: l.item_code_type, itemCode: l.item_code,
      unitType: (l.unit_code || 'EA').toUpperCase().slice(0, 3), quantity: qty,
      unitPrice: fx(unit), netSale: fx(netSale), totalSale: fx(lineGrossBeforeTax), total: fx(netSale + t),
      commercialDiscountData: disc > 0 ? [{ amount: fx(disc), description: 'discount' }] : [],
      taxableItems: t > 0 ? [{ taxType: 'T1', amount: fx(t), subType: 'V009', rate: Number(l.tax_rate) }] : [],
    };
  });
  const document: any = {
    header: {
      dateTimeIssued: new Date(sale.completed_at).toISOString().replace(/\.\d{3}Z$/, 'Z'),
      receiptNumber: sale.code, uuid: '', previousUUID: prev?.receipt_uuid || '',
      referenceOldUUID: '', currency: store.currency, exchangeRate: 0, sOrderNameCode: '', orderdeliveryMode: '', grossWeight: 0, netWeight: 0,
    },
    documentType: { receiptType: sale.kind === 'return' ? 'r' : 's', typeVersion: '1.2' },
    seller: {
      rin: s.seller.rin, companyTradeName: s.seller.name, branchCode: s.branch_code,
      branchAddress: { country: s.seller.country, governate: s.seller.governate, regionCity: s.seller.region_city, street: s.seller.street, buildingNumber: s.seller.building_number },
      deviceSerialNumber: s.pos_serial, syndicateLicenseNumber: '', activityCode: s.activity_code,
    },
    buyer: { type: 'P', id: '', name: sale.customer_label || '', mobileNumber: '', paymentNumber: '' },
    itemData,
    totalSales: fx(net + discount), totalCommercialDiscount: fx(discount), netAmount: fx(net), feesAmount: '0.00',
    totalAmount: fx(gross), taxTotals: tax > 0 ? [{ taxType: 'T1', amount: fx(tax) }] : [],
    paymentMethod: 'C', adjustment: 0,
  };
  const uuid = uuidOf(document);
  document.header.uuid = uuid;
  return { ok: true, document, uuid, previousUuid: prev?.receipt_uuid || null };
}
