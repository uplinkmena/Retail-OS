import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';

/**
 * «البيع السريع»: a sale by amount, with no product picked. The cashier types what the customer bought for (300), Enter, and Enter
 * again: the invoice closes in cash and prints, and the till is ready for the next one. Each department the owner names («1
 * مشتريات», «2 خضار», …) is a hidden service item of its own (SKU `__quick_<n>`, no stock, price 0): the receipt and the reports
 * carry its name, and only these items may have their price typed at the till without the price-override right — the owner
 * turning quick sale on is what allows it.
 */

export type QuickDept = { code: string; name: string };
export type QuickSettings = { enabled: boolean; start: boolean; departments: QuickDept[] };
export const QUICK_PREFIX = '__quick_';
export const quickSku = (code: string) => `${QUICK_PREFIX}${code}`;
export const isQuickSku = (sku: string | null | undefined) => !!sku && sku.startsWith(QUICK_PREFIX);
const DEFAULT: QuickSettings = { enabled: false, start: true, departments: [{ code: '1', name: 'مشتريات' }] };

export function quickSettings(settings: any): QuickSettings {
  const q = settings?.quick_sale || {};
  const depts = Array.isArray(q.departments) ? q.departments.filter((d: any) => /^[1-9]$/.test(String(d?.code)) && String(d?.name || '').trim()) : [];
  return {
    enabled: q.enabled === true,
    start: q.start !== false,
    departments: depts.length ? depts.map((d: any) => ({ code: String(d.code), name: String(d.name).trim().slice(0, 40) })) : DEFAULT.departments,
  };
}

/** The hidden item of every department, made or renamed to match; an item whose department went is put away, never deleted. */
export async function ensureQuickItems(c: PoolClient, tenantId: string, depts: QuickDept[]): Promise<void> {
  const unit = await row<any>(c, `SELECT id FROM units WHERE tenant_id=$1 ORDER BY (code='service') DESC, (code='piece') DESC, sort LIMIT 1`, [tenantId]);
  if (!unit) throw errors.state('The store has no units yet', 'لسه مافيش وحدات قياس');
  for (const d of depts) {
    const sku = quickSku(d.code);
    const had = await row<any>(c, `SELECT id FROM products WHERE tenant_id=$1 AND sku=$2 LIMIT 1`, [tenantId, sku]);
    if (had) {
      await c.query(`UPDATE products SET name=$3, status='active', updated_at=now() WHERE id=$1 AND tenant_id=$2 AND (name<>$3 OR status<>'active')`, [had.id, tenantId, d.name]);
      continue;
    }
    const p = await row<any>(c, `INSERT INTO products(tenant_id, kind, name, sku, base_unit_id, track_inventory, status) VALUES ($1,'service',$2,$3,$4,false,'active') RETURNING id`,
      [tenantId, d.name, sku, unit.id]);
    await c.query(`INSERT INTO product_variants(tenant_id, product_id, sku, price, cost, is_default) VALUES ($1,$2,$3,0,0,true)`, [tenantId, p!.id, sku]);
  }
  const keep = depts.map((d) => quickSku(d.code));
  await c.query(`UPDATE products SET status='archived', updated_at=now() WHERE tenant_id=$1 AND left(sku, ${QUICK_PREFIX.length})=$2 AND NOT (sku = ANY($3::text[])) AND status<>'archived'`, [tenantId, QUICK_PREFIX, keep]);
}

/** What the till needs: on or off, where it opens, and each department with the item it sells. */
export async function quickView(c: PoolClient, tenantId: string, settings: any) {
  const q = quickSettings(settings);
  if (!q.enabled) return { ...q, departments: q.departments.map((d) => ({ ...d, variant_id: null as string | null, product_id: null as string | null })) };
  const items = await rows<any>(c, `SELECT p.sku, p.id AS product_id, v.id AS variant_id, u.symbol AS unit_label FROM products p
      JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id AND v.is_default JOIN units u ON u.id=p.base_unit_id AND u.tenant_id=p.tenant_id
     WHERE p.tenant_id=$1 AND p.status='active' AND p.sku = ANY($2::text[])`, [tenantId, q.departments.map((d) => quickSku(d.code))]);
  const by = new Map(items.map((i) => [i.sku, i]));
  return { ...q, departments: q.departments.map((d) => { const i = by.get(quickSku(d.code)); return { ...d, variant_id: i?.variant_id ?? null, product_id: i?.product_id ?? null, unit_label: i?.unit_label ?? null }; }) };
}
