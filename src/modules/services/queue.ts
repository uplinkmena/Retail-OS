import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { auditIn } from '../../platform/audit';
import { AppointmentCtx } from './appointments';
import { serviceList } from './service';
import { onQueueCalled, onQueueNearlyUp } from './hooks';

/**
 * The people who did not book.
 *
 * A ticket is a number and a place in line, nothing more. The number restarts every morning per branch —
 * that is what the customer is told out loud — and the place is the order the tickets were taken in, so
 * nobody can be quietly moved up. The wait shown is an estimate built from the services people are actually
 * waiting for, never a promise.
 */

export type QueueStatus = 'waiting' | 'called' | 'serving' | 'done' | 'left';
const OPEN: QueueStatus[] = ['waiting', 'called', 'serving'];

/** Today, in the shop's own calendar — a barber who works past midnight still has one Tuesday. */
export async function shopToday(c: PoolClient, timezone: string): Promise<string> {
  const r = await row<any>(c, `SELECT to_char((now() AT TIME ZONE $1)::date, 'YYYY-MM-DD') AS d`, [timezone]);
  return String(r!.d);
}

export async function takeTicket(
  c: PoolClient, ctx: AppointmentCtx,
  input: { branch_id: string; customer_id?: string | null; customer_label?: string | null; phone?: string | null; product_id?: string | null; staff_id?: string | null; note?: string | null },
): Promise<any> {
  const branch = await row<any>(c, `SELECT id, status FROM branches WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, input.branch_id]);
  if (!branch || branch.status !== 'active') throw errors.notFound('Branch');
  const day = await shopToday(c, ctx.timezone);

  let label = input.customer_label ?? null;
  let phone = input.phone ?? null;
  if (input.customer_id) {
    const cust = await row<any>(c, `SELECT name, phone, status FROM customers WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, input.customer_id]);
    if (!cust) throw errors.notFound('Customer');
    if (cust.status !== 'active') throw errors.state('This account is blocked', 'الحساب ده موقوف');
    label = label || cust.name; phone = phone || cust.phone;
  }
  if (!label) throw errors.validation('Who is waiting?', 'اكتب اسم الزبون');

  // one number per person per day, handed out in the order they walked in
  await c.query('SELECT pg_advisory_xact_lock(7302, hashtext($1))', [`${ctx.tenantId}:${input.branch_id}:${day}`]);
  const last = await row<any>(c, `SELECT coalesce(max(number), 0) AS n FROM queue_tickets WHERE tenant_id=$1 AND branch_id=$2 AND day=$3`, [ctx.tenantId, input.branch_id, day]);
  const est = input.product_id ? (await serviceList(c, ctx.tenantId, [input.product_id]))[0]?.duration_minutes ?? null : null;
  const t = await row<any>(c, `
    INSERT INTO queue_tickets(tenant_id, branch_id, day, number, customer_id, customer_label, phone, product_id, staff_id, est_minutes, note, created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [ctx.tenantId, input.branch_id, day, Number(last!.n) + 1, input.customer_id ?? null, label, phone,
     input.product_id ?? null, input.staff_id ?? null, est, input.note ?? null, ctx.userId]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'queue.ticket', branchId: input.branch_id, target: { type: 'queue', id: t!.id, label: `#${t!.number}` }, after: { name: label } });
  return t;
}

/** The board as the shop sees it: who is up, who is next, and roughly how long the tail is. */
export async function queueBoard(c: PoolClient, tenantId: string, branchId: string, day: string): Promise<any> {
  const items = await rows<any>(c, `
    SELECT q.*, p.name AS service_name, u.name AS staff_name
      FROM queue_tickets q
      LEFT JOIN products p ON p.id=q.product_id AND p.tenant_id=q.tenant_id
      LEFT JOIN users u ON u.id=q.staff_id AND u.tenant_id=q.tenant_id
     WHERE q.tenant_id=$1 AND q.branch_id=$2 AND q.day=$3 ORDER BY q.number`, [tenantId, branchId, day]);
  let ahead = 0;
  const out = items.map((t) => {
    const open = OPEN.includes(t.status);
    const wait = open && t.status === 'waiting' ? ahead : 0;
    if (open) ahead += Number(t.est_minutes || 20);
    return { ...t, position: t.status === 'waiting' ? null : undefined, wait_minutes: t.status === 'waiting' ? wait : null };
  });
  let pos = 0;
  for (const t of out) if (t.status === 'waiting') t.position = ++pos;
  return {
    day,
    waiting: out.filter((t) => t.status === 'waiting'),
    active: out.filter((t) => t.status === 'called' || t.status === 'serving'),
    done: out.filter((t) => t.status === 'done' || t.status === 'left'),
    counts: { waiting: out.filter((t) => t.status === 'waiting').length, active: out.filter((t) => ['called', 'serving'].includes(t.status)).length, done: out.filter((t) => ['done', 'left'].includes(t.status)).length },
  };
}

/** Calls the next person in line — the one who has waited longest, never one somebody picked. */
export async function callNext(c: PoolClient, ctx: AppointmentCtx, branchId: string, staffId?: string | null): Promise<any | null> {
  const day = await shopToday(c, ctx.timezone);
  await c.query('SELECT pg_advisory_xact_lock(7302, hashtext($1))', [`${ctx.tenantId}:${branchId}:${day}`]);
  const next = await row<any>(c, `
    SELECT * FROM queue_tickets
     WHERE tenant_id=$1 AND branch_id=$2 AND day=$3 AND status='waiting' AND ($4::uuid IS NULL OR staff_id IS NULL OR staff_id=$4::uuid)
     ORDER BY number LIMIT 1 FOR UPDATE`, [ctx.tenantId, branchId, day, staffId ?? null]);
  if (!next) return null;
  const t = await row<any>(c, `UPDATE queue_tickets SET status='called', called_at=now(), staff_id=coalesce($3::uuid, staff_id) WHERE tenant_id=$1 AND id=$2 RETURNING *`,
    [ctx.tenantId, next.id, staffId ?? null]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'queue.called', branchId, target: { type: 'queue', id: t!.id, label: `#${t!.number}` } });
  await onQueueCalled(c, ctx.tenantId, t);
  await tellWhoIsNext(c, ctx, branchId, day);
  return t;
}

export async function moveTicket(c: PoolClient, ctx: AppointmentCtx, id: string, to: QueueStatus, note?: string | null): Promise<any> {
  const cur = await row<any>(c, `SELECT * FROM queue_tickets WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, id]);
  if (!cur) throw errors.notFound('Ticket');
  if (!OPEN.includes(cur.status)) throw errors.state(`Ticket is ${cur.status}`, 'التذكرة دي اتقفلت خلاص');
  const t = await row<any>(c, `
    UPDATE queue_tickets SET status=$3,
      started_at = CASE WHEN $3='serving' THEN now() ELSE started_at END,
      done_at = CASE WHEN $3 IN ('done','left') THEN now() ELSE done_at END,
      note = coalesce($4, note)
     WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, to, note ?? null]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: `queue.${to}`, branchId: cur.branch_id, target: { type: 'queue', id, label: `#${cur.number}` } });
  if (to === 'done' || to === 'left') await tellWhoIsNext(c, ctx, cur.branch_id, cur.day);
  return t;
}

/** Tells the person who is nearly up, once. A message that arrives twice is worse than none. */
async function tellWhoIsNext(c: PoolClient, ctx: AppointmentCtx, branchId: string, day: string): Promise<void> {
  const ahead = Math.max(0, ctx.services.queue_notify_ahead);
  // zero is off, the way every other number in these settings is off at zero — not "tell the next one anyway"
  if (!ahead) return;
  const soon = await rows<any>(c, `
    SELECT * FROM queue_tickets WHERE tenant_id=$1 AND branch_id=$2 AND day=$3 AND status='waiting' AND notified_at IS NULL
     ORDER BY number LIMIT $4`, [ctx.tenantId, branchId, day, ahead + 1]);
  for (const t of soon) {
    await c.query(`UPDATE queue_tickets SET notified_at=now() WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, t.id]);
    await onQueueNearlyUp(c, ctx.tenantId, t);
  }
}
