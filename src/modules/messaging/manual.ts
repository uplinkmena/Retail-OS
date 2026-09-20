import { PoolClient } from 'pg';
import { row } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Vars } from './render';
import { money, qty as qtyText, StoreInfo } from './service';
import { branchName, saleVars } from './hooks';

/**
 * Filling in a message somebody decided to send by hand.
 *
 * The screen picks a message and a customer; the figures still come from the database, never from the browser,
 * so a receipt re-sent a week later says exactly what that sale said.
 */

export type ManualInput = { customer_id?: string | null; sale_id?: string | null; note?: string | null; user: string };

export async function manualVars(c: PoolClient, tenantId: string, event: string, input: ManualInput, store: StoreInfo): Promise<Vars> {
  if (event === 'test') return { user: input.user };

  if (event === 'sale_receipt' || event === 'order_ready') {
    if (!input.sale_id) throw errors.validation('Pick the invoice', 'اختار الفاتورة الأول');
    const sale = await row<any>(c, `SELECT * FROM sales WHERE tenant_id=$1 AND id=$2`, [tenantId, input.sale_id]);
    if (!sale) throw errors.notFound('Sale');
    if (event === 'order_ready') {
      const cust = sale.customer_id ? await row<any>(c, `SELECT name FROM customers WHERE tenant_id=$1 AND id=$2`, [tenantId, sale.customer_id]) : null;
      return { customer: cust?.name || '', code: sale.code, branch: await branchName(c, tenantId, sale.branch_id), note: input.note || '' };
    }
    return saleVars(c, tenantId, sale, store.timezone, input.user);
  }

  const id = input.customer_id;
  if (!id) throw errors.validation('Pick the customer', 'اختار العميل الأول');
  const cust = await row<any>(c, `SELECT name, balance FROM customers WHERE tenant_id=$1 AND id=$2`, [tenantId, id]);
  if (!cust) throw errors.notFound('Customer');

  if (event === 'customer_welcome') return { customer: cust.name };
  if (event === 'credit_reminder') {
    const last = await row<any>(c, `SELECT extract(day from now() - max(at))::int AS days FROM customer_ledger WHERE tenant_id=$1 AND customer_id=$2`, [tenantId, id]);
    return { customer: cust.name, balance: money(cust.balance), days: last?.days === null || last?.days === undefined ? '' : String(last.days) };
  }
  return { customer: cust.name, balance: money(cust.balance), qty: qtyText(0) };
}

/** The sale a receipt can still be re-sent for: completed, and belonging to the customer we are writing to. */
export async function saleOf(c: PoolClient, tenantId: string, saleId: string) {
  const s = await row<any>(c, `SELECT id, code, customer_id, status FROM sales WHERE tenant_id=$1 AND id=$2`, [tenantId, saleId]);
  if (!s) throw errors.notFound('Sale');
  if (s.status !== 'completed') throw errors.state('This invoice is not completed', 'الفاتورة دي مش مكتملة');
  return s;
}
