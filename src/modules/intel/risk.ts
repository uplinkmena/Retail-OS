import { PoolClient } from 'pg';
import { rows } from '../../platform/db';
import { num } from '../inventory/service';

/**
 * The cashier risk score.
 *
 * This is the most easily abused screen in the system, so it is built to be argued with. It never says
 * somebody stole anything; it says **this person is unlike the rest of this shop, by this much, on this
 * measure** — and it shows the measure. The comparison is always against the shop's own median, never a
 * number we invented, because a busy supermarket and a phone repair bench have nothing in common and a
 * fixed threshold would libel one of them.
 *
 * Every flag names the invoices behind it, so a manager can open them instead of accusing somebody.
 */

export type RiskWindow = { from: string; to: string; timezone: string; branchId?: string | null };

export type RiskRow = {
  user_id: string; name: string;
  invoices: number; revenue: number;
  returns: number; return_rate: number;
  voids: number; void_rate: number;
  discounted: number; discount_rate: number; discount_amount: number;
  after_hours: number;
  no_sale: number;
  score: number;
  flags: { key: string; value: number; median: number; text: string }[];
};

const rate = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);
const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * One row per person who served somebody in the window. A shop with fewer than three cashiers has no
 * median worth the name, so nothing is flagged — an accusation needs a crowd to stand out from.
 */
export async function riskBoard(c: PoolClient, tenantId: string, q: RiskWindow): Promise<{ items: RiskRow[]; comparable: boolean; medians: any }> {
  const raw = await rows<any>(c, `
    SELECT u.id AS user_id, u.name,
           count(s.id) FILTER (WHERE s.kind='sale' AND s.status='completed')::int AS invoices,
           coalesce(sum(s.total) FILTER (WHERE s.kind='sale' AND s.status='completed'), 0) AS revenue,
           count(s.id) FILTER (WHERE s.kind='return')::int AS returns,
           count(s.id) FILTER (WHERE s.status='voided')::int AS voids,
           count(s.id) FILTER (WHERE s.kind='sale' AND s.status='completed' AND s.discount_total > 0)::int AS discounted,
           coalesce(sum(s.discount_total) FILTER (WHERE s.kind='sale' AND s.status='completed'), 0) AS discount_amount,
           count(s.id) FILTER (WHERE s.kind='sale' AND s.status='completed'
                 AND extract(hour FROM (s.completed_at AT TIME ZONE $4)) NOT BETWEEN 6 AND 23)::int AS after_hours
      FROM users u
      JOIN sales s ON s.tenant_id=u.tenant_id AND s.sold_by=u.id
       AND (coalesce(s.completed_at, s.created_at) AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date
       AND ($5::uuid IS NULL OR s.branch_id=$5)
     WHERE u.tenant_id=$1
     GROUP BY u.id, u.name`, [tenantId, q.from, q.to, q.timezone, q.branchId ?? null]);

  // a drawer opened with nothing sold is the oldest trick there is, and it is a row like any other
  const noSale = await rows<any>(c, `
    SELECT sh.user_id, count(*)::int AS n
      FROM cash_movements m
      JOIN shifts sh ON sh.id=m.shift_id AND sh.tenant_id=m.tenant_id
     WHERE m.tenant_id=$1 AND m.kind IN ('in', 'out')
       AND (m.at AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date
     GROUP BY sh.user_id`, [tenantId, q.from, q.to, q.timezone]);
  const noSaleBy = new Map(noSale.map((x) => [x.user_id, Number(x.n)]));

  const items: RiskRow[] = raw.map((x) => {
    const invoices = Number(x.invoices);
    return {
      user_id: x.user_id, name: x.name, invoices, revenue: num(x.revenue),
      returns: Number(x.returns), return_rate: rate(Number(x.returns), invoices),
      voids: Number(x.voids), void_rate: rate(Number(x.voids), invoices),
      discounted: Number(x.discounted), discount_rate: rate(Number(x.discounted), invoices),
      discount_amount: num(x.discount_amount),
      after_hours: Number(x.after_hours),
      no_sale: noSaleBy.get(x.user_id) || 0,
      score: 0, flags: [],
    };
  });

  // somebody who served five people in a month tells you nothing; they are counted but never compared
  const busy = items.filter((x) => x.invoices >= 20);
  const comparable = busy.length >= 3;
  const medians = {
    return_rate: median(busy.map((x) => x.return_rate)),
    void_rate: median(busy.map((x) => x.void_rate)),
    discount_rate: median(busy.map((x) => x.discount_rate)),
  };
  if (comparable) {
    for (const x of items) {
      if (x.invoices < 20) continue;
      const check = (key: keyof typeof medians, value: number, floor: number, text: string) => {
        const m = medians[key];
        // twice the shop's own median, and past a floor so a shop where nobody ever returns anything
        // does not flag the one person who took a single return back
        if (value >= floor && value >= Math.max(m * 2, floor)) {
          x.flags.push({ key, value, median: m, text });
          x.score += Math.min(40, Math.round((value / Math.max(m, floor)) * 10));
        }
      };
      check('return_rate', x.return_rate, 5, 'مرتجعات أكتر من باقي الزملاء');
      check('void_rate', x.void_rate, 3, 'فواتير ملغية أكتر من باقي الزملاء');
      check('discount_rate', x.discount_rate, 15, 'خصومات على فواتير أكتر من باقي الزملاء');
      if (x.after_hours >= 3) { x.flags.push({ key: 'after_hours', value: x.after_hours, median: 0, text: 'بيع بره ساعات الشغل' }); x.score += 15; }
      if (x.no_sale >= 10) { x.flags.push({ key: 'no_sale', value: x.no_sale, median: 0, text: 'فتح الدرج كتير من غير بيع' }); x.score += 10; }
      x.score = Math.min(100, x.score);
    }
  }
  items.sort((a, b) => b.score - a.score || b.revenue - a.revenue);
  return { items, comparable, medians };
}

/** The invoices behind one flag, so a conversation starts from evidence rather than a number. */
export async function riskEvidence(c: PoolClient, tenantId: string, q: RiskWindow & { userId: string; flag: string }): Promise<any[]> {
  const where: Record<string, string> = {
    return_rate: `s.kind='return'`,
    void_rate: `s.status='voided'`,
    discount_rate: `s.kind='sale' AND s.discount_total > 0`,
    after_hours: `s.kind='sale' AND extract(hour FROM (s.completed_at AT TIME ZONE $4)) NOT BETWEEN 6 AND 23`,
  };
  const clause = where[q.flag] || `s.kind='sale'`;
  return rows<any>(c, `
    SELECT s.id, s.code, s.kind, s.status, s.total, s.discount_total, s.discount_reason, s.completed_at, s.void_reason,
           s.customer_label, b.name AS branch_name
      FROM sales s LEFT JOIN branches b ON b.id=s.branch_id AND b.tenant_id=s.tenant_id
     WHERE s.tenant_id=$1 AND s.sold_by=$6
       AND (coalesce(s.completed_at, s.created_at) AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date
       AND ($5::uuid IS NULL OR s.branch_id=$5) AND ${clause}
     ORDER BY coalesce(s.completed_at, s.created_at) DESC LIMIT 100`,
    [tenantId, q.from, q.to, q.timezone, q.branchId ?? null, q.userId]);
}
