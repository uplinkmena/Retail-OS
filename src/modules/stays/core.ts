import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { auditIn } from '../../platform/audit';
import { num } from '../inventory/service';
import { type PosCtx, type PaymentIn } from '../pos/sales';
import { type Method } from '../booking/money';
import { type RentalCtx, addDays, handOver, localDay, takeBack } from '../rental/core';

/**
 * Furnished stays on the rental engine (docs/STAYS.md). A unit is a rental piece priced by the night; check-in is the
 * handover with every guest's ID written down; check-out is the return and leaves the unit to be cleaned. The board says,
 * for today, which units are occupied, who arrives, who leaves (and who is late), and which units are dirty.
 */

export type Guest = { name: string; id_kind?: 'national' | 'passport'; id_number: string; nationality?: string | null; phone?: string | null; relation?: string | null };
const cleanGuests = (gs: Guest[]): Guest[] => {
  const out = gs.map((g) => ({ ...g, name: String(g.name || '').trim(), id_number: String(g.id_number || '').replace(/\s+/g, '') })).filter((g) => g.name.length >= 2);
  if (!out.length) throw errors.validation('At least one guest', 'اكتب بيانات نزيل واحد على الأقل');
  for (const g of out) {
    if ((g.id_kind || 'national') === 'national' && !/^\d{14}$/.test(g.id_number)) throw errors.validation('National ID is 14 digits', `الرقم القومي لـ${g.name} لازم 14 رقم`);
    if (g.id_kind === 'passport' && g.id_number.length < 5) throw errors.validation('Passport number', `رقم باسبور ${g.name} مش كامل`);
  }
  return out;
};

/** Check-in: the guests written down, the rest of the stay paid and the security held (the rental handover). */
export async function checkIn(c: PoolClient, ctx: RentalCtx, pos: PosCtx, orderId: string, b: { guests: Guest[]; rest: PaymentIn[]; security: number; security_method: Method }): Promise<any> {
  const guests = cleanGuests(b.guests);
  const r = await handOver(c, ctx, pos, orderId, { rest: b.rest, security: b.security, security_method: b.security_method });
  for (const g of guests) await c.query(`INSERT INTO st_guests (tenant_id, order_id, name, id_kind, id_number, nationality, phone, relation, by_label) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [ctx.tenantId, orderId, g.name, g.id_kind || 'national', g.id_number, g.nationality ?? null, g.phone ?? null, g.relation ?? null, ctx.userLabel]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'stays.checked_in', target: { type: 'rental_order', id: orderId }, after: { guests: guests.length } });
  return { ...r, guests: guests.length };
}
/** Check-out: the return (late nights, damage, the security back), and the units are left to be cleaned. */
export async function checkOut(c: PoolClient, ctx: RentalCtx, pos: PosCtx | null, orderId: string, b: { damage: number; damage_note?: string | null; waive_late?: boolean; rest?: PaymentIn[] }): Promise<any> {
  const r = await takeBack(c, ctx, pos, orderId, b);
  const units = (r.order.lines || []).map((l: any) => l.unit_id);
  await c.query(`UPDATE rental_units SET clean_state='dirty' WHERE tenant_id=$1 AND id = ANY($2::uuid[])`, [ctx.tenantId, units]);
  return r;
}
export async function setClean(c: PoolClient, ctx: RentalCtx, unitId: string, state: 'clean' | 'dirty' | 'cleaning'): Promise<any> {
  const u = await row<any>(c, `UPDATE rental_units SET clean_state=$3, cleaned_at = CASE WHEN $3='clean' THEN now() ELSE cleaned_at END, cleaned_by = CASE WHEN $3='clean' THEN $4 ELSE cleaned_by END
      WHERE tenant_id=$1 AND id=$2 RETURNING id, code, clean_state, cleaned_at, cleaned_by`, [ctx.tenantId, unitId, state, ctx.userLabel]);
  if (!u) throw errors.notFound('Unit');
  return u;
}

/** Today in every unit: who is in it, who arrives, who leaves (or should have), and whether it is clean. */
export async function board(c: PoolClient, tenantId: string, tz: string): Promise<any> {
  const today = localDay(tz);
  const units = await rows<any>(c, `SELECT u.id, u.code, u.size, u.status, u.clean_state, u.cleaned_at, i.name AS item_name, i.price, i.pricing FROM rental_units u JOIN rental_items i ON i.id=u.item_id AND i.tenant_id=u.tenant_id
     WHERE u.tenant_id=$1 AND u.status<>'retired' AND i.status='active' ORDER BY i.sort, i.name, u.code`, [tenantId]);
  const orders = await rows<any>(c, `SELECT o.id, o.code, o.customer_label, o.phone, o.status, to_char(o.starts_on,'YYYY-MM-DD') AS s_on, to_char(o.ends_on,'YYYY-MM-DD') AS e_on, o.total, o.paid, o.lines,
        (SELECT count(*)::int FROM st_guests g WHERE g.tenant_id=o.tenant_id AND g.order_id=o.id) AS guests
      FROM rental_orders o WHERE o.tenant_id=$1 AND ((o.status='out') OR (o.status='reserved' AND o.starts_on <= $2::date + 1 AND o.ends_on >= $2::date))`, [tenantId, today]);
  const byUnit = new Map<string, any[]>();
  for (const o of orders) for (const l of o.lines || []) (byUnit.get(l.unit_id) || byUnit.set(l.unit_id, []).get(l.unit_id)!).push(o);
  const out = units.map((u) => {
    const os = byUnit.get(u.id) || [];
    const inHouse = os.find((o) => o.status === 'out') || null;
    const arriving = os.find((o) => o.status === 'reserved' && o.s_on === today) || null;
    const tomorrow = os.find((o) => o.status === 'reserved' && o.s_on === addDays(today, 1)) || null;
    const state = u.status === 'maintenance' ? 'maintenance' : inHouse ? (inHouse.e_on < today ? 'late' : inHouse.e_on === today ? 'leaving' : 'occupied') : arriving ? 'arriving' : 'free';
    const brief = (o: any) => o && { id: o.id, code: o.code, guest: o.customer_label, phone: o.phone, from: o.s_on, to: o.e_on, nights: Math.max(1, Math.round((Date.parse(o.e_on) - Date.parse(o.s_on)) / 86400000)), guests: o.guests, total: num(o.total), paid: num(o.paid) };
    return { ...u, price: num(u.price), state, stay: brief(inHouse), arriving: brief(arriving), tomorrow: brief(tomorrow) };
  });
  const count = (k: string) => out.filter((u) => u.state === k).length;
  const occ = out.filter((u) => ['occupied', 'leaving', 'late'].includes(u.state)).length;
  return { today, units: out, counts: { units: out.length, occupied: occ, occupancy_pct: out.length ? Math.round((occ / out.length) * 100) : 0, arriving: count('arriving'), leaving: count('leaving'), late: count('late'),
    dirty: out.filter((u) => u.clean_state !== 'clean').length, free: count('free') } };
}

/** سجل النزلاء of a night: everyone staying, with their ID, the unit and the dates. */
export async function register(c: PoolClient, tenantId: string, date: string): Promise<any[]> {
  return rows<any>(c, `SELECT g.name, g.id_kind, g.id_number, g.nationality, g.phone, g.relation, g.at, o.code, o.customer_label, to_char(o.starts_on,'YYYY-MM-DD') AS s_on, to_char(o.ends_on,'YYYY-MM-DD') AS e_on,
        (SELECT string_agg(l->>'code', '، ') FROM jsonb_array_elements(o.lines) l) AS units
      FROM st_guests g JOIN rental_orders o ON o.id=g.order_id AND o.tenant_id=g.tenant_id
     WHERE g.tenant_id=$1 AND o.starts_on <= $2::date AND o.ends_on > $2::date AND o.status IN ('out','returned') ORDER BY o.code, g.id`, [tenantId, date]);
}

/** «ابدأ بالوحدات»: a kind of unit priced by the night, and that many units of it numbered from the first code. */
export async function addUnits(c: PoolClient, ctx: RentalCtx, b: { name: string; price: number; security: number; count: number; first_code: string; size?: string | null }): Promise<{ item_id: string; units: string[] }> {
  const i = await row<any>(c, `INSERT INTO rental_items (tenant_id, name, category, pricing, price, security, late_fee, rental_days, buffer_days, online, sort) VALUES ($1,$2,'وحدات','per_night',$3,$4,$3,1,0,true,0) RETURNING id`,
    [ctx.tenantId, b.name, b.price, b.security]);
  const m = /^(.*?)(\d+)$/.exec(b.first_code.trim()) || [b.first_code, `${b.first_code.trim()}-`, '1'];
  const prefix = m[1], start = Number(m[2]), width = m[2].length;
  const codes: string[] = [];
  for (let k = 0; k < b.count; k++) {
    const code = `${prefix}${String(start + k).padStart(width, '0')}`;
    if (await row(c, `SELECT 1 FROM rental_units WHERE tenant_id=$1 AND code=$2`, [ctx.tenantId, code])) throw errors.state('Code taken', `الكود ${code} مستخدم`);
    await c.query(`INSERT INTO rental_units (tenant_id, item_id, code, size) VALUES ($1,$2,$3,$4)`, [ctx.tenantId, i!.id, code, b.size ?? null]);
    codes.push(code);
  }
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'stays.units', target: { type: 'rental_item', id: i!.id, label: b.name }, after: { units: codes } });
  return { item_id: i!.id, units: codes };
}
