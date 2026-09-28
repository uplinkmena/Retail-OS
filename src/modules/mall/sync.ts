import { PoolClient } from 'pg';
import { row } from '../../platform/db';
import { num } from '../inventory/service';

const m2 = (n: number) => Math.round(Number(n) * 100) / 100;

/**
 * Called from the shop's order hook, inside the shop's own transaction, whenever an order that came from a
 * mall moves. The part mirrors the shop's status and the whole follows: ready when every live part is ready,
 * cancelled when every part is. A part its shop cancelled is simply no longer carried or paid for.
 *
 * Kept apart from the mall service so the order hook reaches it without pulling the order engine into a cycle.
 */
export async function syncMallPart(c: PoolClient, tenantId: string, order: { id: string; status: string; pickup_code?: string | null }): Promise<void> {
  const part = await row<any>(c, `UPDATE mall_order_parts SET status=$3, pickup_code=coalesce($4, pickup_code) WHERE tenant_id=$1 AND order_id=$2 RETURNING mall_order_id`,
    [tenantId, order.id, order.status, order.pickup_code ?? null]);
  if (!part) return;
  const mo = await row<any>(c, `SELECT id, status FROM mall_orders WHERE id=$1 FOR UPDATE`, [part.mall_order_id]);
  if (!mo || ['delivered', 'cancelled'].includes(mo.status)) return;
  const parts = await c.query(`SELECT status, total FROM mall_order_parts WHERE mall_order_id=$1`, [mo.id]);
  const live = parts.rows.filter((p: any) => p.status !== 'cancelled');
  if (!live.length) {
    await c.query(`UPDATE mall_orders SET status='cancelled', cancel_reason='المحلات لغت كل الأجزاء' WHERE id=$1`, [mo.id]);
    return;
  }
  // the door price follows what is still coming: a cancelled part is not paid for
  const subtotal = m2(live.reduce((n: number, p: any) => n + num(p.total), 0));
  let next = mo.status;
  if (mo.status !== 'out_for_delivery') {
    if (live.every((p: any) => p.status === 'ready' || p.status === 'completed')) next = 'ready';
    else if (live.some((p: any) => p.status !== 'placed')) next = 'preparing';
    else next = 'placed';
  }
  await c.query(`UPDATE mall_orders SET status=$2, subtotal=$3, total=$3 + delivery_fee WHERE id=$1`, [mo.id, next, subtotal]);
}
