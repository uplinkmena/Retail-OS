import { PoolClient } from 'pg';
import { attempt, pq, row, rows, withTenant } from '../../platform/db';
import { Actor, auditIn } from '../../platform/audit';
import { errors } from '../../platform/errors';
import { num } from '../inventory/service';
import { nextCounter } from '../catalog/service';
import { notify, queueMessage } from '../messaging/service';
import { movePoints } from '../loyalty/service';
import { cover } from './analytics';

/**
 * "If this, then that" — the rules a shop writes for itself.
 *
 * The whole design is about not being a nuisance. A rule finds **subjects** (a customer, an item, an
 * order), and before it does anything to one it asks `automation_runs` whether it has touched that same
 * subject before; a cooldown of zero means once, ever. Every run is written down whether it fired or
 * skipped, so "why did this customer get two offers" is a question with an answer. And every rule carries
 * a ceiling on how many subjects one pass may touch, because the difference between an automation and an
 * accident is usually just a missing LIMIT.
 *
 * Nothing here decides anything a person could not have decided: the actions are the ones a manager
 * already has buttons for — send the shop's own template, give a coupon, give points, tag, or just say so
 * in the notification centre.
 */

export type RuleCtx = { tenantId: string; actor: Actor; userId: string | null; userLabel: string; timezone: string; modules: Set<string> };

export const TRIGGERS = ['customer_quiet', 'after_sale', 'big_basket', 'membership_ending', 'stock_cover', 'order_late', 'po_silent'] as const;
export const ACTIONS = ['whatsapp', 'coupon', 'points', 'notify', 'tag'] as const;
export type Trigger = (typeof TRIGGERS)[number];
export type Action = (typeof ACTIONS)[number];

/** What each trigger needs, what it hands to an action, and which module has to be on for it to mean anything. */
export const TRIGGER_INFO: Record<Trigger, { ar: string; en: string; subject: 'customer' | 'item' | 'order' | 'purchase_order'; module?: string; params: string[] }> = {
  customer_quiet: { ar: 'عميل غاب', en: 'A customer stopped coming', subject: 'customer', module: 'crm', params: ['days', 'min_spent'] },
  after_sale: { ar: 'بعد الشراء بمدة', en: 'A while after a purchase', subject: 'customer', module: 'crm', params: ['days', 'min_total'] },
  big_basket: { ar: 'فاتورة كبيرة', en: 'A big basket', subject: 'customer', module: 'crm', params: ['amount', 'days'] },
  membership_ending: { ar: 'باقة قربت تخلص', en: 'A package about to run out', subject: 'customer', module: 'memberships', params: ['days', 'sessions_left'] },
  stock_cover: { ar: 'صنف هيخلص', en: 'An item about to run out', subject: 'item', module: 'inventory', params: ['days'] },
  order_late: { ar: 'طلب اتأخر', en: 'An order sitting too long', subject: 'order', module: 'online_store', params: ['hours'] },
  po_silent: { ar: 'مورد مارّدش', en: 'A supplier who never answered', subject: 'purchase_order', module: 'purchasing', params: ['days'] },
};

export type Subject = { type: string; id: string | null; label: string; phone?: string | null; data?: any };

const p = (r: any, key: string, dflt: number) => Math.max(0, Number(r.params?.[key] ?? dflt) || dflt);

/* ------------------------------------------------------------------ finding who a rule is about */

async function subjects(c: PoolClient, ctx: RuleCtx, r: any): Promise<Subject[]> {
  const limit = Math.max(1, Math.min(500, Number(r.max_per_run) || 25));
  const branches = (r.branch_ids || []) as string[];
  switch (r.trigger as Trigger) {
    case 'customer_quiet': {
      const days = p(r, 'days', 60);
      const minSpent = p(r, 'min_spent', 0);
      return (await rows<any>(c, `
        SELECT cu.id, cu.name, cu.phone, cu.last_order_at, cu.total_spent
          FROM customers cu
         WHERE cu.tenant_id=$1 AND cu.status='active' AND cu.phone IS NOT NULL
           AND cu.last_order_at IS NOT NULL
           AND cu.last_order_at < now() - ($2 || ' days')::interval
           AND cu.total_spent >= $3
         ORDER BY cu.total_spent DESC LIMIT $4`, [ctx.tenantId, days, minSpent, limit]))
        .map((x) => ({ type: 'customer', id: x.id, label: x.name, phone: x.phone, data: { days: days, spent: num(x.total_spent) } }));
    }
    case 'after_sale': {
      const days = p(r, 'days', 3);
      const minTotal = p(r, 'min_total', 0);
      return (await rows<any>(c, `
        SELECT DISTINCT ON (s.customer_id) s.customer_id AS id, cu.name, cu.phone, s.code, s.total
          FROM sales s JOIN customers cu ON cu.id=s.customer_id AND cu.tenant_id=s.tenant_id
         WHERE s.tenant_id=$1 AND s.status='completed' AND s.kind='sale' AND cu.phone IS NOT NULL
           AND s.completed_at::date = (now() - ($2 || ' days')::interval)::date
           AND s.total >= $3
           AND ($4::uuid[] = '{}' OR s.branch_id = ANY($4::uuid[]))
         ORDER BY s.customer_id, s.completed_at DESC LIMIT $5`, [ctx.tenantId, days, minTotal, branches, limit]))
        .map((x) => ({ type: 'customer', id: x.id, label: x.name, phone: x.phone, data: { code: x.code, total: num(x.total) } }));
    }
    case 'big_basket': {
      const amount = p(r, 'amount', 1000);
      const days = p(r, 'days', 1);
      return (await rows<any>(c, `
        SELECT s.customer_id AS id, cu.name, cu.phone, s.code, s.total
          FROM sales s JOIN customers cu ON cu.id=s.customer_id AND cu.tenant_id=s.tenant_id
         WHERE s.tenant_id=$1 AND s.status='completed' AND s.kind='sale' AND cu.phone IS NOT NULL
           AND s.completed_at > now() - ($2 || ' days')::interval AND s.total >= $3
           AND ($4::uuid[] = '{}' OR s.branch_id = ANY($4::uuid[]))
         ORDER BY s.total DESC LIMIT $5`, [ctx.tenantId, days, amount, branches, limit]))
        .map((x) => ({ type: 'customer', id: x.id, label: x.name, phone: x.phone, data: { code: x.code, total: num(x.total) } }));
    }
    case 'membership_ending': {
      const days = p(r, 'days', 7);
      const left = p(r, 'sessions_left', 1);
      return (await rows<any>(c, `
        SELECT m.id AS membership_id, m.customer_id AS id, cu.name, cu.phone, m.name AS package,
               (m.sessions_total - m.sessions_used) AS sessions_left, m.expires_on
          FROM memberships m JOIN customers cu ON cu.id=m.customer_id AND cu.tenant_id=m.tenant_id
         WHERE m.tenant_id=$1 AND m.status='active' AND cu.phone IS NOT NULL
           AND ((m.expires_on IS NOT NULL AND m.expires_on <= current_date + $2)
             OR (m.kind='sessions' AND (m.sessions_total - m.sessions_used) <= $3))
         ORDER BY m.expires_on NULLS LAST LIMIT $4`, [ctx.tenantId, days, left, limit]))
        .map((x) => ({ type: 'customer', id: x.id, label: x.name, phone: x.phone, data: { package: x.package, sessions_left: Number(x.sessions_left), expires_on: x.expires_on } }));
    }
    case 'stock_cover': {
      const days = p(r, 'days', 7);
      return (await cover(c, ctx.tenantId, { days: 30, within: days, limit }))
        .map((x) => ({ type: 'item', id: x.variant_id, label: x.name, data: { days_left: x.days_left, available: x.available, warehouse: x.warehouse } }));
    }
    case 'order_late': {
      const hours = p(r, 'hours', 6);
      return (await rows<any>(c, `
        SELECT o.id, o.code, o.status, o.customer_label, o.updated_at
          FROM orders o
         WHERE o.tenant_id=$1 AND o.status IN ('placed','confirmed','preparing','ready','out_for_delivery')
           AND o.updated_at < now() - ($2 || ' hours')::interval
           AND ($3::uuid[] = '{}' OR o.branch_id = ANY($3::uuid[]))
         ORDER BY o.updated_at LIMIT $4`, [ctx.tenantId, hours, branches, limit]))
        .map((x) => ({ type: 'order', id: x.id, label: `${x.code} — ${x.customer_label || ''}`.trim(), data: { status: x.status, code: x.code } }));
    }
    case 'po_silent': {
      const days = p(r, 'days', 3);
      return (await rows<any>(c, `
        SELECT po.id, po.code, su.name AS supplier, po.sent_at
          FROM purchase_orders po JOIN suppliers su ON su.id=po.supplier_id AND su.tenant_id=po.tenant_id
         WHERE po.tenant_id=$1 AND po.status='sent' AND po.sent_at < now() - ($2 || ' days')::interval
         ORDER BY po.sent_at LIMIT $3`, [ctx.tenantId, days, limit]))
        .map((x) => ({ type: 'purchase_order', id: x.id, label: `${x.code} — ${x.supplier}`, data: { code: x.code, supplier: x.supplier } }));
    }
    default:
      return [];
  }
}

/* ------------------------------------------------------------------ doing something about it */

async function act(c: PoolClient, ctx: RuleCtx, r: any, s: Subject): Promise<{ outcome: 'done' | 'skipped' | 'failed'; detail: string }> {
  const a = r.action_params || {};
  switch (r.action as Action) {
    case 'whatsapp': {
      if (!ctx.modules.has('whatsapp')) return { outcome: 'skipped', detail: 'الواتساب مقفول' };
      if (s.type !== 'customer' || !s.phone) return { outcome: 'skipped', detail: 'مفيش رقم' };
      const text = String(a.text || '').trim();
      if (!text) return { outcome: 'skipped', detail: 'مفيش نص للرسالة' };
      const out = await queueMessage(c, ctx.tenantId, {
        event: 'automation', customerId: s.id, phone: s.phone, label: s.label,
        body: fill(text, s), docType: 'automation', docId: r.id, docCode: r.code,
        dedupeKey: `auto:${r.id}:${s.id}:${new Date().toISOString().slice(0, 10)}`, createdBy: ctx.userId,
      });
      return out.ok ? { outcome: 'done', detail: 'اتبعتت' } : { outcome: 'skipped', detail: out.skip || 'مااتبعتتش' };
    }
    case 'coupon': {
      if (!ctx.modules.has('promotions')) return { outcome: 'skipped', detail: 'العروض مقفولة' };
      if (s.type !== 'customer' || !s.id) return { outcome: 'skipped', detail: 'الكوبون للعملاء بس' };
      const kind = a.kind === 'amount' ? 'amount' : 'percent';
      const value = Math.max(1, Number(a.value) || 10);
      const days = Math.min(365, Math.max(1, Number(a.days) || 30));
      const n = await nextCounter(c, ctx.tenantId, 'coupon');
      const code = `AUTO${String(n).padStart(4, '0')}`;
      await c.query(`
        INSERT INTO coupons(tenant_id, code, name, kind, value, min_order, ends_at, usage_limit, per_customer_limit, customer_id, channels, note, created_by)
        VALUES ($1,$2,$3,$4,$5,$6, now() + ($7 || ' days')::interval, 1, 1, $8, '{pos,online}', $9, $10)`,
        [ctx.tenantId, code, String(r.name).slice(0, 60), kind, value, Math.max(0, Number(a.min_order) || 0), String(days), s.id, `قاعدة: ${r.name}`, ctx.userId]);
      return { outcome: 'done', detail: `كوبون ${code}` };
    }
    case 'points': {
      if (!ctx.modules.has('loyalty')) return { outcome: 'skipped', detail: 'النقط مقفولة' };
      if (s.type !== 'customer' || !s.id) return { outcome: 'skipped', detail: 'النقط للعملاء بس' };
      const points = Math.max(1, Math.round(Number(a.points) || 50));
      await movePoints(c, { tenantId: ctx.tenantId, actor: ctx.actor, userId: ctx.userId, settings: {} } as any, s.id, {
        kind: 'reward', points, note: `قاعدة تلقائية: ${r.name}`,
      });
      return { outcome: 'done', detail: `${points} نقطة` };
    }
    case 'tag': {
      if (s.type !== 'customer' || !s.id) return { outcome: 'skipped', detail: 'الوسم للعملاء بس' };
      const tag = String(a.tag || '').trim().slice(0, 30);
      if (!tag) return { outcome: 'skipped', detail: 'مفيش وسم' };
      await c.query(`UPDATE customers SET tags = (SELECT array_agg(DISTINCT x) FROM unnest(tags || $3::text[]) AS x)
                      WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, s.id, [tag]]);
      return { outcome: 'done', detail: `وسم «${tag}»` };
    }
    case 'notify':
    default: {
      const id = await notify(c, ctx.tenantId, {
        kind: 'automation', severity: (a.severity === 'warn' || a.severity === 'danger') ? a.severity : 'info',
        permission: a.permission || null,
        title: String(a.title || r.name).slice(0, 120),
        body: fill(String(a.text || ''), s) || s.label,
        link: a.link || null,
        dedupeKey: `auto:${r.id}:${s.id}:${new Date().toISOString().slice(0, 10)}`,
      });
      return id ? { outcome: 'done', detail: 'اتكتب تنبيه' } : { outcome: 'skipped', detail: 'التنبيه اتكتب قبل كده' };
    }
  }
}

/** The handful of things a rule's own words may carry. Anything it does not know is left exactly as typed. */
function fill(text: string, s: Subject): string {
  const map: Record<string, string> = {
    '{اسم}': s.label || '',
    '{name}': s.label || '',
    ...Object.fromEntries(Object.entries(s.data || {}).map(([k, v]) => [`{${k}}`, String(v ?? '')])),
  };
  return Object.entries(map).reduce((acc, [k, v]) => acc.split(k).join(v), text);
}

/* ------------------------------------------------------------------ one pass over one rule */

export async function runRule(c: PoolClient, ctx: RuleCtx, rule: any, opts: { dryRun?: boolean } = {}): Promise<{ found: number; fired: number; skipped: number; results: any[] }> {
  const info = TRIGGER_INFO[rule.trigger as Trigger];
  if (info?.module && !ctx.modules.has(info.module)) return { found: 0, fired: 0, skipped: 0, results: [{ outcome: 'skipped', detail: `خاصية «${info.module}» مقفولة` }] };
  const found = await subjects(c, ctx, rule);
  const results: any[] = [];
  let fired = 0; let skipped = 0;

  for (const s of found) {
    // has this rule already touched this one, and is it still too soon?
    if (s.id) {
      const seen = await row<any>(c, `SELECT at FROM automation_runs WHERE tenant_id=$1 AND rule_id=$2 AND subject_id=$3 AND outcome='done' ORDER BY at DESC LIMIT 1`,
        [ctx.tenantId, rule.id, s.id]);
      if (seen) {
        const cooldown = Number(rule.cooldown_days) || 0;
        const tooSoon = cooldown === 0 || (Date.now() - new Date(seen.at).getTime()) < cooldown * 86400000;
        if (tooSoon) {
          // deliberately not written to the log: a daily rule looking at five hundred customers it has
          // already handled would bury the rows that say what it actually did. The earlier 'done' row is
          // the record; this is just the rule declining to repeat it.
          skipped++;
          results.push({ subject: s.label, outcome: 'skipped', detail: cooldown === 0 ? 'اتعملت قبل كده' : 'فاضل وقت على إعادتها' });
          continue;
        }
      }
    }
    if (opts.dryRun) { results.push({ subject: s.label, outcome: 'would', detail: 'هتتنفذ' }); fired++; continue; }
    let out: { outcome: 'done' | 'skipped' | 'failed'; detail: string };
    try { out = await act(c, ctx, rule, s); }
    catch (e: any) { out = { outcome: 'failed', detail: String(e?.messageAr || e?.message || e).slice(0, 200) }; }
    await c.query(`INSERT INTO automation_runs(tenant_id, rule_id, subject_type, subject_id, subject_label, outcome, detail)
                   VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [ctx.tenantId, rule.id, s.type, s.id, s.label?.slice(0, 120) ?? null, out.outcome, out.detail?.slice(0, 200) ?? null]);
    if (out.outcome === 'done') fired++; else skipped++;
    results.push({ subject: s.label, ...out });
  }
  if (!opts.dryRun) {
    await c.query(`UPDATE automation_rules SET last_run_at=now(), run_count=run_count+1, fired_count=fired_count+$3 WHERE tenant_id=$1 AND id=$2`,
      [ctx.tenantId, rule.id, fired]);
  }
  return { found: found.length, fired, skipped, results };
}

/** Every active rule in every store that switched automation on. One pass an hour is plenty. */
let lastHour = -1;
export async function automationTick(): Promise<void> {
  const now = new Date();
  if (now.getHours() === lastHour) return;
  lastHour = now.getHours();
  const shops = await pq<any>(`
    SELECT t.id, t.timezone FROM tenants t
     WHERE t.status='active'
       AND EXISTS (SELECT 1 FROM tenant_modules m WHERE m.tenant_id=t.id AND m.module='automation' AND m.enabled)`);
  for (const t of shops) {
    await withTenant(t.id, async (c) => {
      const modules = new Set((await rows<any>(c, `SELECT module FROM tenant_modules WHERE tenant_id=$1 AND enabled`, [t.id])).map((r) => r.module));
      const live = await rows<any>(c, `SELECT * FROM automation_rules WHERE tenant_id=$1 AND status='active' ORDER BY created_at`, [t.id]);
      for (const rule of live) {
        const ctx: RuleCtx = {
          tenantId: t.id, actor: { type: 'system', id: null, label: 'automation' }, userId: null, userLabel: 'الأتمتة',
          timezone: t.timezone || 'Africa/Cairo', modules,
        };
        await attempt(c, (cc) => runRule(cc, ctx, rule)).catch(() => undefined);
      }
    }).catch(() => undefined);
  }
}

export function assertRule(b: any): void {
  if (!TRIGGERS.includes(b.trigger)) throw errors.validation('Unknown trigger', 'المحفّز ده مش معروف');
  if (!ACTIONS.includes(b.action)) throw errors.validation('Unknown action', 'الإجراء ده مش معروف');
  const info = TRIGGER_INFO[b.trigger as Trigger];
  if (b.action === 'whatsapp' && !String(b.action_params?.text || '').trim()) {
    throw errors.validation('A message needs words', 'اكتب نص الرسالة');
  }
  if ((b.action === 'coupon' || b.action === 'points' || b.action === 'tag') && info.subject !== 'customer') {
    throw errors.validation('That action needs a customer', 'الإجراء ده بيشتغل على العملاء بس، والمحفّز ده مش بيطلّع عملاء');
  }
}
