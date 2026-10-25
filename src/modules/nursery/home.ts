import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { num } from '../inventory/service';
import { NurseryCtx, localDay, localMinutes, hm } from './core';
import { board } from './gate';
import { dosesDue } from './health';
import { feesSummary } from './fees';

/**
 * The director's first screen. Not a wall of numbers: who is here, is any room short of hands, and what needs
 * someone now — medicine late, an incident a family has not seen, a refused pickup, a child still in after
 * closing, money overdue, a new enquiry — then the month's money and who has a birthday.
 */
export async function home(c: PoolClient, ctx: NurseryCtx, branchId: string | null, modules: Set<string>): Promise<any> {
  const day = localDay(ctx.timezone);
  const b = await board(c, ctx, branchId, day);
  const doses = await dosesDue(c, ctx);
  const now = localMinutes(ctx.timezone);
  const afterClose = now > hm(ctx.settings.closes_at) + ctx.settings.late_grace_minutes;
  const period = day.slice(0, 7);
  const attention: any[] = [];
  const lateDoses = doses.filter((d) => d.state === 'late');
  if (lateDoses.length) attention.push({ key: 'doses_late', tone: 'danger', count: lateDoses.length, to: '/room' });
  const shortRooms = b.rooms.filter((r: any) => r.short);
  if (shortRooms.length) attention.push({ key: 'rooms_short', tone: 'warning', count: shortRooms.length, names: shortRooms.map((r: any) => r.name), to: '/gate' });
  const unacked = await row<any>(c, `SELECT count(*)::int AS n FROM nursery_incidents WHERE tenant_id=$1 AND parent_ack_at IS NULL AND at > now() - interval '7 days'`, [ctx.tenantId]);
  if (unacked?.n) attention.push({ key: 'incidents_unacked', tone: 'warning', count: unacked.n, to: '/children' });
  const refused = await row<any>(c, `SELECT count(*)::int AS n FROM nursery_gate_log WHERE tenant_id=$1 AND kind IN ('refused','override') AND (at AT TIME ZONE $2)::date = $3::date`, [ctx.tenantId, ctx.timezone, day]);
  if (refused?.n) attention.push({ key: 'pickups_refused', tone: 'danger', count: refused.n, to: '/gate' });
  if (afterClose) {
    const still = b.children.filter((k: any) => k.state === 'in');
    if (still.length) attention.push({ key: 'still_in', tone: 'warning', count: still.length, names: still.slice(0, 5).map((k: any) => k.nickname || k.name), to: '/gate' });
  }
  const enquiries = await row<any>(c, `SELECT count(*)::int AS n FROM nursery_enquiries WHERE tenant_id=$1 AND status='new'`, [ctx.tenantId]);
  if (enquiries?.n) attention.push({ key: 'enquiries_new', tone: 'info', count: enquiries.n, to: '/enquiries' });
  let fees: any = null;
  if (modules.has('nursery_fees')) {
    fees = await feesSummary(c, ctx, period);
    if (fees.overdue_bills) attention.push({ key: 'fees_overdue', tone: 'warning', count: fees.overdue_bills, amount: fees.overdue, to: '/nursery-fees' });
    const unbilled = await row<any>(c, `SELECT count(*)::int AS n FROM nursery_children k WHERE k.tenant_id=$1 AND k.status='enrolled'
        AND EXISTS (SELECT 1 FROM nursery_child_fees f WHERE f.tenant_id=k.tenant_id AND f.child_id=k.id)
        AND NOT EXISTS (SELECT 1 FROM nursery_bills x WHERE x.tenant_id=k.tenant_id AND x.child_id=k.id AND x.period=$2 AND x.status<>'void')`, [ctx.tenantId, period]);
    if (unbilled?.n && Number(day.slice(8)) >= ctx.settings.bill_day) attention.push({ key: 'bills_not_issued', tone: 'info', count: unbilled.n, to: '/nursery-fees' });
  }
  // the next seven days, across the turn of the year too
  const bdays = await rows<any>(c, `SELECT id, name, nickname, photo_media_id, to_char(birthdate, 'YYYY-MM-DD') AS bd FROM nursery_children WHERE tenant_id=$1 AND status='enrolled' AND birthdate IS NOT NULL`, [ctx.tenantId]);
  const [ty, tm, td] = day.split('-').map(Number);
  const birthdays = bdays.map((k) => {
    const [y, m, d] = k.bd.split('-').map(Number);
    let next = Date.UTC(ty, m - 1, d); if (next < Date.UTC(ty, tm - 1, td)) next = Date.UTC(ty + 1, m - 1, d);
    const inDays = Math.round((next - Date.UTC(ty, tm - 1, td)) / 86400000);
    return { id: k.id, name: k.name, nickname: k.nickname, photo_media_id: k.photo_media_id, in_days: inDays, turns: new Date(next).getUTCFullYear() - y };
  }).filter((k) => k.in_days <= 6).sort((a, b) => a.in_days - b.in_days).slice(0, 10);
  const setup = {
    rooms: !!(await row(c, `SELECT 1 FROM nursery_rooms WHERE tenant_id=$1 AND status='active' LIMIT 1`, [ctx.tenantId])),
    fees: !modules.has('nursery_fees') || !!(await row(c, `SELECT 1 FROM nursery_fees WHERE tenant_id=$1 AND status='active' LIMIT 1`, [ctx.tenantId])),
    children: b.totals.enrolled > 0,
    whatsapp: !!(await row(c, `SELECT 1 FROM wa_connections WHERE tenant_id=$1 AND status NOT IN ('disabled') LIMIT 1`, [ctx.tenantId])),
    staff: !!(await row(c, `SELECT 1 FROM nursery_room_staff WHERE tenant_id=$1 LIMIT 1`, [ctx.tenantId])),
  };
  const week = await rows<any>(c, `SELECT to_char(day, 'YYYY-MM-DD') AS day, count(*) FILTER (WHERE status='present')::int AS present, count(*) FILTER (WHERE status IN ('absent','excused'))::int AS away
      FROM nursery_attendance WHERE tenant_id=$1 AND day > $2::date - 14 AND day <= $2::date GROUP BY day ORDER BY day`, [ctx.tenantId, day]);
  return { day, totals: b.totals, rooms: b.rooms, attention, doses: doses.filter((d) => d.state !== 'later').slice(0, 8), fees, birthdays, setup, week,
    settings: { opens_at: ctx.settings.opens_at, closes_at: ctx.settings.closes_at }, outstanding: fees ? num(fees.outstanding_all) : null };
}
