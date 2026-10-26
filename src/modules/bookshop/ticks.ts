import { pq, rows, withTenant } from '../../platform/db';
import { tickDue } from '../messaging/outbox';
import { invSettings } from '../inventory/service';
import { bookSettings, cancelHold, allocate, warehouseFor, type BookCtx } from './core';

/**
 * The bookshop's clock: a book held past its days goes back on the shelf, and the next parent in its queue gets it.
 */
export async function bookshopTick(force = false): Promise<void> {
  if (!force && !(await tickDue('bookshop', 290))) return;
  const shops = await pq<any>(`SELECT t.id, t.timezone, t.settings FROM tenants t JOIN tenant_modules m ON m.tenant_id=t.id AND m.module='bookshop' AND m.enabled WHERE t.status='active'`);
  for (const t of shops) {
    const ctx: BookCtx = { tenantId: t.id, actor: { type: 'system', id: null, label: 'المكتبة' }, userId: null, userLabel: 'النظام', timezone: t.timezone, settings: bookSettings(t.settings), inv: invSettings(t.settings) };
    try {
      await withTenant(t.id, async (c) => {
        const late = await rows<any>(c, `SELECT id, variant_id FROM book_holds WHERE tenant_id=$1 AND status='held' AND held_until < now()`, [t.id]);
        for (const h of late) await cancelHold(c, ctx, h.id, 'expired');
        const wh = late.length ? await warehouseFor(c, t.id, null) : null;
        for (const v of new Set(late.map((h) => h.variant_id))) await allocate(c, ctx, v, wh!);
      });
    } catch (e) { console.error('bookshop tick failed', t.id, e); }
  }
}
