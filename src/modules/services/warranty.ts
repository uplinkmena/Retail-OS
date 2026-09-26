import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { auditIn } from '../../platform/audit';
import { Actor } from '../../platform/audit';
import { nextWarrantyCode } from './service';

/** Everything issuing a warranty needs to know — small on purpose, so the till can call it too. */
export type WarrantyCtx = { tenantId: string; actor: Actor; userId: string | null; modules: Set<string> };

/**
 * A warranty is a promise with an end date, so it is written down as one: what was covered, for whom, from
 * when, until when. Nothing here decides whether a claim is fair — that is a person's job — but a shop can
 * always answer "هو لسه في الضمان؟" with a date instead of a memory, and the customer is told before it runs
 * out rather than after.
 */

export type WarrantyIn = {
  source: 'sale' | 'repair' | 'manual';
  customer_id?: string | null; customer_label?: string | null; phone?: string | null;
  product_id?: string | null; variant_id?: string | null;
  item_label: string; serial?: string | null;
  sale_id?: string | null; repair_id?: string | null;
  months?: number | null; days?: number | null; starts_on?: string | null;
  terms?: string | null; note?: string | null;
};

export async function issueWarranty(c: PoolClient, ctx: WarrantyCtx, input: WarrantyIn): Promise<any> {
  const months = input.months ? Math.max(1, Math.round(input.months)) : null;
  const days = input.days ? Math.max(1, Math.round(input.days)) : null;
  if (!months && !days) throw errors.validation('How long is it covered for?', 'الضمان مدته قد إيه؟');
  const code = await nextWarrantyCode(c, ctx.tenantId);
  const w = await row<any>(c, `
    INSERT INTO warranties(tenant_id, code, source, customer_id, customer_label, phone, product_id, variant_id, item_label,
                           serial, sale_id, repair_id, months, starts_on, ends_on, terms, note, created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13, coalesce($14::date, current_date),
            coalesce($14::date, current_date) + CASE WHEN $13::int IS NOT NULL THEN ($13::int || ' months')::interval ELSE ($15::int || ' days')::interval END,
            $16,$17,$18) RETURNING *`,
    [ctx.tenantId, code, input.source, input.customer_id ?? null, input.customer_label ?? null, input.phone ?? null,
     input.product_id ?? null, input.variant_id ?? null, input.item_label, input.serial?.trim() || null,
     input.sale_id ?? null, input.repair_id ?? null, months, input.starts_on ?? null, days, input.terms ?? null, input.note ?? null, ctx.userId]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'warranty.issued', target: { type: 'warranty', id: w!.id, label: code }, after: { item: input.item_label, ends_on: w!.ends_on } });
  return w;
}

/**
 * The warranties a sale earns on its own. A product that says it carries twelve months carries them for
 * every piece sold, and a serialised piece carries its own number with it.
 */
export async function warrantiesForSale(c: PoolClient, ctx: WarrantyCtx, sale: any): Promise<any[]> {
  if (!ctx.modules.has('warranty')) return [];
  const lines = await rows<any>(c, `
    SELECT l.name, l.qty, l.serials, l.product_id, l.variant_id, p.warranty_months
      FROM sale_lines l JOIN products p ON p.id=l.product_id AND p.tenant_id=l.tenant_id
     WHERE l.tenant_id=$1 AND l.sale_id=$2 AND p.warranty_months IS NOT NULL AND p.warranty_months > 0`, [ctx.tenantId, sale.id]);
  const made: any[] = [];
  for (const l of lines) {
    const serials: string[] = l.serials?.length ? l.serials : [null as any];
    for (const serial of serials) {
      made.push(await issueWarranty(c, ctx, {
        source: 'sale', customer_id: sale.customer_id, customer_label: sale.customer_label, phone: null,
        product_id: l.product_id, variant_id: l.variant_id, item_label: l.name, serial,
        sale_id: sale.id, months: Number(l.warranty_months),
      }));
    }
  }
  return made;
}

/** Warranties whose day has passed are closed on the clock, so "active" always means active. */
export async function expireWarranties(c: PoolClient, tenantId: string): Promise<number> {
  const r = await c.query(`UPDATE warranties SET status='expired' WHERE tenant_id=$1 AND status='active' AND ends_on < current_date`, [tenantId]);
  return r.rowCount || 0;
}

export async function warrantyView(c: PoolClient, tenantId: string, id: string): Promise<any> {
  const w = await row<any>(c, `
    SELECT w.*, cu.name AS customer_name, s.code AS sale_code, r.code AS repair_code
      FROM warranties w
      LEFT JOIN customers cu ON cu.id=w.customer_id AND cu.tenant_id=w.tenant_id
      LEFT JOIN sales s ON s.id=w.sale_id AND s.tenant_id=w.tenant_id
      LEFT JOIN repair_tickets r ON r.id=w.repair_id AND r.tenant_id=w.tenant_id
     WHERE w.tenant_id=$1 AND w.id=$2`, [tenantId, id]);
  if (!w) throw errors.notFound('Warranty');
  return { warranty: w };
}
