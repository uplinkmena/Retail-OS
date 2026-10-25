import { pq, row, rows, withTenant } from '../../platform/db';
import { tickDue } from '../messaging/outbox';
import { notify } from '../messaging/service';
import { num } from '../inventory/service';
import { NurseryCtx, nurserySettings, localDay, localMinutes, hm, expectedOn } from './core';
import { appLink, tellFamily } from './notify';
import { sendReport } from './daybook';
import { periodText } from './fees';

/**
 * The nursery's clock, every few minutes:
 *   · at the absence hour, a child expected today who has not come in and was not excused is marked absent and
 *     the family is asked — once a day;
 *   · at the report hour, every child who was in today and has no report yet gets it;
 *   · three days after a bill's due date, one reminder for what is left;
 *   · a vaccine due within a week is put in front of the staff, once.
 * Every step is idempotent on its own marker, so a restart or a slow minute never sends anything twice.
 */

async function nurseries(): Promise<{ id: string; timezone: string; settings: any }[]> {
  return pq(`SELECT t.id, t.timezone, t.settings FROM tenants t JOIN tenant_modules m ON m.tenant_id=t.id AND m.module='nursery' AND m.enabled WHERE t.status='active'`);
}

export function systemCtx(t: { id: string; timezone: string; settings: any }): NurseryCtx {
  return { tenantId: t.id, actor: { type: 'system', label: 'الحضانة' }, userId: null, userLabel: 'النظام', timezone: t.timezone, settings: nurserySettings(t.settings) };
}

export async function nurseryTick(force = false, now: Date = new Date()): Promise<void> {
  if (!force && !(await tickDue('nursery', 290))) return;
  for (const t of await nurseries()) {
    const ctx = systemCtx(t);
    const s = ctx.settings;
    const day = localDay(t.timezone, 0, now);
    const minutes = localMinutes(t.timezone, now);
    try {
      await withTenant(t.id, async (c) => {
        // --- absence
        if (minutes >= hm(s.absence_alert_at) && minutes < hm(s.closes_at)) {
          const kids = await rows<any>(c, `SELECT k.id, k.name, k.nickname, k.status, k.days, k.starts_on, k.room_id FROM nursery_children k
             WHERE k.tenant_id=$1 AND k.status='enrolled' AND NOT EXISTS (SELECT 1 FROM nursery_attendance a WHERE a.tenant_id=k.tenant_id AND a.child_id=k.id AND a.day=$2)`, [t.id, day]);
          const link = kids.length ? await appLink(c, t.id) : '';
          for (const k of kids) {
            if (!expectedOn(k, day, s)) continue;
            const r = await row(c, `INSERT INTO nursery_attendance (tenant_id, child_id, day, room_id, status, alerted_at) VALUES ($1,$2,$3,$4,'absent',now()) ON CONFLICT DO NOTHING RETURNING child_id`, [t.id, k.id, day, k.room_id]);
            if (r) await tellFamily(c, t.id, k.id, { event: 'nursery_absent', vars: { child: k.nickname || k.name, link }, dedupe: `nabs:${k.id}:${day}` });
          }
        }
        // --- day reports
        if (s.auto_report && minutes >= hm(s.report_at)) {
          const kids = await rows<any>(c, `SELECT a.child_id FROM nursery_attendance a WHERE a.tenant_id=$1 AND a.day=$2 AND a.status='present' AND a.in_at IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM nursery_day_reports d WHERE d.tenant_id=a.tenant_id AND d.child_id=a.child_id AND d.day=a.day AND d.sent_at IS NOT NULL) LIMIT 200`, [t.id, day]);
          for (const k of kids) await sendReport(c, ctx, k.child_id, day).catch((e) => console.error('nursery report failed', t.id, k.child_id, e));
        }
        // --- overdue fees
        const late = await rows<any>(c, `SELECT b.id, b.code, b.period, b.total, b.paid, b.child_id, k.name, k.nickname FROM nursery_bills b JOIN nursery_children k ON k.id=b.child_id AND k.tenant_id=b.tenant_id
           WHERE b.tenant_id=$1 AND b.status IN ('open','partial') AND b.reminded_at IS NULL AND b.due_on + 3 <= $2::date LIMIT 200`, [t.id, day]);
        for (const b of late) {
          await c.query(`UPDATE nursery_bills SET reminded_at=now() WHERE tenant_id=$1 AND id=$2`, [t.id, b.id]);
          await tellFamily(c, t.id, b.child_id, { event: 'nursery_bill_overdue', payerOnly: true, vars: { child: b.nickname || b.name, period: periodText(b.period), remaining: (num(b.total) - num(b.paid)).toFixed(2), code: b.code }, dedupe: `nlate:${b.id}`, docType: 'nursery_bill', docId: b.id, docCode: b.code });
        }
        // --- vaccines due
        const vax = await rows<any>(c, `SELECT v.id, v.name, to_char(v.next_due_on, 'YYYY-MM-DD') AS due, k.id AS child_id, k.name AS child FROM nursery_vaccines v JOIN nursery_children k ON k.id=v.child_id AND k.tenant_id=v.tenant_id
           WHERE v.tenant_id=$1 AND v.reminded_at IS NULL AND v.next_due_on IS NOT NULL AND v.next_due_on <= $2::date + 7 AND k.status='enrolled' LIMIT 100`, [t.id, day]);
        for (const v of vax) {
          await c.query(`UPDATE nursery_vaccines SET reminded_at=now() WHERE tenant_id=$1 AND id=$2`, [t.id, v.id]);
          await notify(c, t.id, { kind: 'nursery_vaccine', severity: 'info', title: `تطعيم ${v.name} — ${v.child}`, body: `ميعاده ${v.due}`, link: `/children/${v.child_id}`, permission: 'nursery.health', dedupeKey: `nvax:${v.id}` });
        }
      });
    } catch (e) { console.error('nursery tick failed', t.id, e); }
  }
}
