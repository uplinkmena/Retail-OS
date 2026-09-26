import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { num, q4, syncReserved } from '../inventory/service';

/**
 * Where an order should be filled from, and what to do when the answer is "nowhere near the customer".
 *
 * **Routing** answers one question honestly: which branch can actually put this basket in a bag today?
 * Not which is nearest, not which is biggest — which one has the goods. A branch that has everything beats
 * a branch that has most of it, and among branches that can, the one with the most headroom wins, because
 * taking the last unit from a shelf that is about to need it is how a shop creates its own shortage. The
 * answer always carries the reason, and it is written onto the order, so nobody has to guess later why a
 * customer's order came from the other side of town.
 *
 * **The endless aisle** is the other half: the customer is standing in a branch that does not have it. The
 * question then is not "can I sell this" but "where is it, and what are the three honest things I can
 * offer" — hold it there and let them collect, move it here, or send it to them.
 */

export type Line = { variant_id: string; qty: number };
export type Candidate = {
  branch_id: string; branch: string; warehouse_id: string; warehouse: string;
  complete: boolean; have: number; missing: { variant_id: string; name: string; short: number }[];
  headroom: number;
};

/** Every branch, and exactly how much of this basket it could fill from its own shelf right now. */
export async function candidates(c: PoolClient, tenantId: string, lines: Line[]): Promise<Candidate[]> {
  if (!lines.length) return [];
  const ids = [...new Set(lines.map((l) => l.variant_id))];
  const want = new Map(ids.map((id) => [id, lines.filter((l) => l.variant_id === id).reduce((n, l) => n + q4(l.qty), 0)]));
  const places = await rows<any>(c, `
    SELECT b.id AS branch_id, b.name AS branch, w.id AS warehouse_id, w.name AS warehouse
      FROM branches b
      JOIN LATERAL (
        SELECT w.id, w.name FROM warehouses w
         WHERE w.tenant_id=b.tenant_id AND w.status='active' AND (w.branch_id=b.id OR w.branch_id IS NULL)
         ORDER BY coalesce(w.branch_id = b.id, false) DESC, w.is_default DESC, w.created_at LIMIT 1) w ON true
     WHERE b.tenant_id=$1 AND b.status='active'
     ORDER BY b.is_main DESC, b.name`, [tenantId]);
  if (!places.length) return [];

  const levels = await rows<any>(c, `
    SELECT l.warehouse_id, l.variant_id, (l.on_hand - l.reserved) AS available, coalesce(v.name, p.name) AS name
      FROM stock_levels l
      JOIN product_variants v ON v.id=l.variant_id AND v.tenant_id=l.tenant_id
      JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id
     WHERE l.tenant_id=$1 AND l.variant_id = ANY($2::uuid[])`, [tenantId, ids]);
  const names = new Map(levels.map((x) => [x.variant_id, x.name]));
  const at = (wh: string, v: string) => num(levels.find((x) => x.warehouse_id === wh && x.variant_id === v)?.available);

  return places.map((pl) => {
    const missing: Candidate['missing'] = [];
    let have = 0; let headroom = 0;
    for (const [variant, qty] of want) {
      const avail = at(pl.warehouse_id, variant);
      const covered = Math.min(avail, qty);
      have += covered > 0 ? covered / qty : 0;
      headroom += Math.max(0, avail - qty);
      if (avail + 0.0001 < qty) missing.push({ variant_id: variant, name: names.get(variant) || '', short: q4(qty - Math.max(0, avail)) });
    }
    return {
      branch_id: pl.branch_id, branch: pl.branch, warehouse_id: pl.warehouse_id, warehouse: pl.warehouse,
      complete: missing.length === 0,
      have: Math.round((have / want.size) * 1000) / 10,
      missing, headroom: q4(headroom),
    };
  });
}

export type Route = { branch_id: string; warehouse_id: string; branch: string; complete: boolean; reason: string; alternatives: Candidate[] };

/**
 * Picks one. `prefer` is the branch the customer asked for (a pickup they intend to drive to, or the
 * branch a phone order came through) — it wins whenever it can actually fill the basket, because moving
 * an order the customer already has an expectation about is a worse surprise than a slightly emptier shelf.
 */
export async function route(c: PoolClient, tenantId: string, lines: Line[], prefer?: string | null): Promise<Route | null> {
  const all = await candidates(c, tenantId, lines);
  if (!all.length) return null;
  const complete = all.filter((x) => x.complete);
  const chosen = (prefer && complete.find((x) => x.branch_id === prefer))
    || complete.sort((a, b) => b.headroom - a.headroom)[0]
    || all.sort((a, b) => b.have - a.have || b.headroom - a.headroom)[0];
  const reason = !chosen.complete
    ? `مفيش فرع عنده الطلب كامل؛ «${chosen.branch}» عنده ${chosen.have}% منه`
    : prefer && chosen.branch_id === prefer
      ? `«${chosen.branch}» هو الفرع المطلوب وعنده الطلب كامل`
      : `«${chosen.branch}» عنده الطلب كامل وأكتر رصيد فاضل بعده`;
  return {
    branch_id: chosen.branch_id, warehouse_id: chosen.warehouse_id, branch: chosen.branch,
    complete: chosen.complete, reason,
    alternatives: all.filter((x) => x.branch_id !== chosen.branch_id).sort((a, b) => b.have - a.have).slice(0, 5),
  };
}

/** One item, seen from a counter that does not have it: where it is, and how much of it. */
export async function findAcross(c: PoolClient, tenantId: string, variantId: string, hereWarehouse?: string | null): Promise<any[]> {
  return rows<any>(c, `
    SELECT w.id AS warehouse_id, w.name AS warehouse, b.id AS branch_id, b.name AS branch,
           (l.on_hand - l.reserved) AS available, l.on_hand, l.reserved,
           ($3::uuid IS NOT NULL AND w.id = $3::uuid) AS here
      FROM stock_levels l
      JOIN warehouses w ON w.id=l.warehouse_id AND w.tenant_id=l.tenant_id
      LEFT JOIN branches b ON b.id=w.branch_id AND b.tenant_id=w.tenant_id
     WHERE l.tenant_id=$1 AND l.variant_id=$2 AND w.status='active' AND (l.on_hand - l.reserved) > 0
     ORDER BY here DESC, available DESC`, [tenantId, variantId, hereWarehouse ?? null]);
}

/**
 * Holds one somewhere else for a named customer. This is the whole endless aisle in one row: the shelf
 * over there stops being sellable, and the person who promised it has a reference to point at.
 */
export async function holdAcross(
  c: PoolClient, tenantId: string,
  input: { variant_id: string; warehouse_id: string; qty: number; customer_label: string; note?: string | null; userId?: string | null; hours?: number },
): Promise<any> {
  const v = await row<any>(c, `SELECT v.id, v.product_id, coalesce(v.name, p.name) AS name FROM product_variants v
     JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id WHERE v.tenant_id=$1 AND v.id=$2`, [tenantId, input.variant_id]);
  if (!v) throw errors.notFound('Item');
  const qty = q4(input.qty);
  if (qty <= 0) throw errors.validation('Quantity must be positive', 'الكمية لازم تكون أكبر من صفر');
  const lvl = await row<any>(c, `SELECT on_hand, reserved FROM stock_levels WHERE tenant_id=$1 AND warehouse_id=$2 AND variant_id=$3 FOR UPDATE`,
    [tenantId, input.warehouse_id, input.variant_id]);
  const available = q4(num(lvl?.on_hand) - num(lvl?.reserved));
  if (available + 0.0001 < qty) throw errors.state('Not enough there either', `«${v.name}» المتاح هناك ${available} بس`);
  const hours = Math.min(168, Math.max(1, input.hours || 48));
  const r = await row<any>(c, `
    INSERT INTO stock_reservations(tenant_id, warehouse_id, variant_id, product_id, qty, ref_type, ref_id, customer_label, note, expires_at, created_by)
    VALUES ($1,$2,$3,$4,$5,'manual',NULL,$6,$7, now() + ($8 || ' hours')::interval, $9) RETURNING *`,
    [tenantId, input.warehouse_id, input.variant_id, v.product_id, qty, input.customer_label.slice(0, 80), input.note ?? 'الرف اللانهائي', String(hours), input.userId ?? null]);
  // reserved is never added to by hand: it is re-read from the reservations, so it cannot drift
  await syncReserved(c, tenantId, input.warehouse_id, input.variant_id);
  return r;
}
