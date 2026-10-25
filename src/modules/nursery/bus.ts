import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { NurseryCtx, localDay, expectedOn } from './core';
import { tellFamily } from './notify';

/**
 * The bus. A route is an ordered list of stops with a morning and an afternoon time; a child rides from one stop,
 * mornings, afternoons or both. The supervisor runs today's trip on her phone, stop by stop: «قرّبنا» tells every
 * family at the next stop, and each child is marked on or off the bus — so the nursery always knows whether a
 * child is at home, on the bus, or inside.
 */

export async function routeView(c: PoolClient, ctx: NurseryCtx, routeId: string): Promise<any> {
  const r = await row<any>(c, `SELECT r.*, u.name AS supervisor FROM nursery_bus_routes r LEFT JOIN users u ON u.id=r.supervisor_id AND u.tenant_id=r.tenant_id WHERE r.tenant_id=$1 AND r.id=$2`, [ctx.tenantId, routeId]);
  if (!r) throw errors.notFound('Route');
  const stops = await rows<any>(c, `SELECT * FROM nursery_bus_stops WHERE tenant_id=$1 AND route_id=$2 ORDER BY sort, name`, [ctx.tenantId, routeId]);
  const riders = await rows<any>(c, `SELECT b.child_id, b.stop_id, b.am, b.pm, k.name, k.nickname, k.code, k.photo_media_id, k.status, k.days, k.starts_on
      FROM nursery_bus_riders b JOIN nursery_children k ON k.id=b.child_id AND k.tenant_id=b.tenant_id WHERE b.tenant_id=$1 AND b.route_id=$2 ORDER BY k.name`, [ctx.tenantId, routeId]);
  return { route: r, stops: stops.map((s) => ({ ...s, riders: riders.filter((x) => x.stop_id === s.id) })) };
}

export async function setRider(c: PoolClient, ctx: NurseryCtx, input: { child_id: string; route_id: string | null; stop_id?: string | null; am?: boolean; pm?: boolean }): Promise<void> {
  if (!input.route_id) { await c.query(`DELETE FROM nursery_bus_riders WHERE tenant_id=$1 AND child_id=$2`, [ctx.tenantId, input.child_id]); return; }
  const stop = await row<any>(c, `SELECT id FROM nursery_bus_stops WHERE tenant_id=$1 AND id=$2 AND route_id=$3`, [ctx.tenantId, input.stop_id, input.route_id]);
  if (!stop) throw errors.validation('Pick a stop on that route', 'اختار محطة من محطات الخط ده');
  await c.query(`INSERT INTO nursery_bus_riders (tenant_id, child_id, route_id, stop_id, am, pm) VALUES ($1,$2,$3,$4,$5,$6)
    ON CONFLICT (tenant_id, child_id) DO UPDATE SET route_id=$3, stop_id=$4, am=$5, pm=$6`, [ctx.tenantId, input.child_id, input.route_id, input.stop_id, input.am ?? true, input.pm ?? true]);
}

/** Today's trip for a route and run, started on first open; with each stop's riders and what happened to them. */
export async function trip(c: PoolClient, ctx: NurseryCtx, routeId: string, run: 'am' | 'pm', start = false): Promise<any> {
  const day = localDay(ctx.timezone);
  let t = await row<any>(c, `SELECT * FROM nursery_bus_trips WHERE tenant_id=$1 AND route_id=$2 AND day=$3 AND run=$4`, [ctx.tenantId, routeId, day, run]);
  if (!t && start) t = await row<any>(c, `INSERT INTO nursery_bus_trips (tenant_id, route_id, day, run, by_label) VALUES ($1,$2,$3,$4,$5) RETURNING *`, [ctx.tenantId, routeId, day, run, ctx.userLabel]);
  const view = await routeView(c, ctx, routeId);
  const events = t ? await rows<any>(c, `SELECT stop_id, child_id, kind, at FROM nursery_bus_events WHERE tenant_id=$1 AND trip_id=$2 ORDER BY at`, [ctx.tenantId, t.id]) : [];
  const att = await rows<any>(c, `SELECT child_id, status, in_at, out_at FROM nursery_attendance WHERE tenant_id=$1 AND day=$2`, [ctx.tenantId, day]);
  // afternoon stops run in reverse: the last stop of the morning is the first one home
  const stops = (run === 'pm' ? [...view.stops].reverse() : view.stops).map((s: any) => ({
    ...s, time: run === 'am' ? s.am_time : s.pm_time,
    near_at: events.find((e) => e.stop_id === s.id && e.kind === 'near')?.at ?? null,
    riders: s.riders.filter((k: any) => (run === 'am' ? k.am : k.pm) && k.status === 'enrolled').map((k: any) => {
      const a = att.find((x) => x.child_id === k.child_id);
      const last = [...events].reverse().find((e) => e.child_id === k.child_id);
      return { child_id: k.child_id, name: k.nickname || k.name, code: k.code, photo_media_id: k.photo_media_id, expected: expectedOn(k, day, ctx.settings),
        excused: a?.status === 'excused', state: last?.kind ?? null, at: last?.at ?? null };
    }),
  }));
  return { trip: t, run, day, route: view.route, stops };
}

/** One tap on the supervisor's phone: the bus is near a stop, a child got on, got off, or did not come out. */
export async function tripEvent(c: PoolClient, ctx: NurseryCtx, input: { trip_id: string; kind: 'near' | 'boarded' | 'dropped' | 'no_show'; stop_id?: string | null; child_id?: string | null }): Promise<any> {
  const t = await row<any>(c, `SELECT * FROM nursery_bus_trips WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, input.trip_id]);
  if (!t) throw errors.notFound('Trip');
  if (t.finished_at) throw errors.state('The trip is over', 'الرحلة خلصت');
  if (input.kind === 'near') {
    const s = await row<any>(c, `SELECT id, name FROM nursery_bus_stops WHERE tenant_id=$1 AND id=$2 AND route_id=$3`, [ctx.tenantId, input.stop_id, t.route_id]);
    if (!s) throw errors.notFound('Stop');
    await c.query(`INSERT INTO nursery_bus_events (tenant_id, trip_id, stop_id, kind, by_label) VALUES ($1,$2,$3,'near',$4)`, [ctx.tenantId, t.id, s.id, ctx.userLabel]);
    const kids = await rows<any>(c, `SELECT b.child_id, k.name, k.nickname FROM nursery_bus_riders b JOIN nursery_children k ON k.id=b.child_id AND k.tenant_id=b.tenant_id
       WHERE b.tenant_id=$1 AND b.stop_id=$2 AND k.status='enrolled' AND ${t.run === 'am' ? 'b.am' : 'b.pm'}`, [ctx.tenantId, s.id]);
    let sent = 0;
    for (const k of kids) {
      const name = k.nickname || k.name;
      sent += await tellFamily(c, ctx.tenantId, k.child_id, { event: 'nursery_bus_near', vars: { child: name, stop: s.name, note: t.run === 'am' ? `جهّزوا ${name}، الباص على بعد دقايق 🚌` : `${name} قرّب يوصل، الباص على بعد دقايق 🚌` }, dedupe: `nbus:${t.id}:${s.id}:${k.child_id}` });
    }
    return { ok: true, told: sent };
  }
  if (!input.child_id) throw errors.validation('Which child?', 'اختار الطفل');
  await c.query(`INSERT INTO nursery_bus_events (tenant_id, trip_id, stop_id, child_id, kind, by_label) VALUES ($1,$2,$3,$4,$5,$6)`, [ctx.tenantId, t.id, input.stop_id ?? null, input.child_id, input.kind, ctx.userLabel]);
  return { ok: true };
}

export async function finishTrip(c: PoolClient, ctx: NurseryCtx, tripId: string): Promise<any> {
  const t = await row<any>(c, `UPDATE nursery_bus_trips SET finished_at=now() WHERE tenant_id=$1 AND id=$2 AND finished_at IS NULL RETURNING *`, [ctx.tenantId, tripId]);
  if (!t) throw errors.state('Not running', 'الرحلة مش شغّالة');
  // a child the afternoon bus took and never set down is the one thing a finished trip must shout about
  const still = await rows<any>(c, `SELECT DISTINCT ON (e.child_id) e.child_id, e.kind, k.name FROM nursery_bus_events e JOIN nursery_children k ON k.id=e.child_id AND k.tenant_id=e.tenant_id
     WHERE e.tenant_id=$1 AND e.trip_id=$2 AND e.child_id IS NOT NULL ORDER BY e.child_id, e.at DESC`, [ctx.tenantId, tripId]);
  return { trip: t, still_on_bus: t.run === 'pm' ? still.filter((x) => x.kind === 'boarded').map((x) => x.name) : [] };
}
