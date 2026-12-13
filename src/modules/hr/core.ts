import { PoolClient } from 'pg';
import { randomBytes, randomInt } from 'node:crypto';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor, auditIn } from '../../platform/audit';
import { randomToken, sha256 } from '../../platform/crypto';
import { nextCounter } from '../catalog/service';
import { num } from '../inventory/service';
import { m2 } from '../pos/service';

/**
 * Staff and attendance («الموظفين والحضور»), for any kind of shop. An employee is a person on the payroll, not a login: they clock
 * in and out with a secret number (PIN) on the shop's screen — the camera takes their photo — or from their own phone at the shop.
 * A punch is never edited or deleted: a wrong one is voided with a reason and a manager may type a missing one, marked as typed.
 * The working day a punch counts for follows the person's shift, so a night shift's morning belongs to the evening before.
 */

export type HrCtx = { tenantId: string; actor: Actor; userId: string | null; userLabel: string; timezone: string };
export const LEAVE_KINDS = ['annual', 'casual', 'sick', 'unpaid', 'other'] as const;
export const SOURCES = ['screen', 'phone', 'device', 'manual'] as const;
export type Source = typeof SOURCES[number];
const cleanText = (s?: string | null) => { const v = String(s ?? '').trim(); return v ? v : null; };
const code = async (c: PoolClient, tenantId: string, key: string, prefix: string, pad = 6) => `${prefix}-${String(await nextCounter(c, tenantId, key)).padStart(pad, '0')}`;
export const minOf = (t: string) => { const [h, m] = String(t).split(':').map(Number); return (h || 0) * 60 + (m || 0); };
export const hm = (min: number) => `${String(Math.floor((((min % 1440) + 1440) % 1440) / 60)).padStart(2, '0')}:${String((((min % 1440) + 1440) % 1440) % 60).padStart(2, '0')}`;

/* ================================================================ settings */

export type HrSettings = { grace_minutes: number; photo_on_punch: boolean; phone_punch: boolean; phone_check: 'place' | 'network' | 'either'; radius_m: number; pin_salt: string };
export async function hrSettings(c: PoolClient, tenantId: string): Promise<HrSettings> {
  const s = await row<any>(c, `SELECT * FROM hr_settings WHERE tenant_id=$1`, [tenantId]);
  if (s) return s;
  return (await row<any>(c, `INSERT INTO hr_settings(tenant_id, pin_salt) VALUES ($1,$2) ON CONFLICT (tenant_id) DO UPDATE SET updated_at=hr_settings.updated_at RETURNING *`, [tenantId, randomBytes(16).toString('hex')]))!;
}
export async function saveSettings(c: PoolClient, ctx: HrCtx, b: Partial<Omit<HrSettings, 'pin_salt'>>): Promise<HrSettings> {
  const before = await hrSettings(c, ctx.tenantId);
  const s = await row<any>(c, `UPDATE hr_settings SET grace_minutes=coalesce($2, grace_minutes), photo_on_punch=coalesce($3, photo_on_punch), phone_punch=coalesce($4, phone_punch),
      phone_check=coalesce($5, phone_check), radius_m=coalesce($6, radius_m), updated_at=now() WHERE tenant_id=$1 RETURNING *`,
  [ctx.tenantId, b.grace_minutes ?? null, b.photo_on_punch ?? null, b.phone_punch ?? null, b.phone_check ?? null, b.radius_m ?? null]);
  const { pin_salt: _a, ...was } = before as any; const { pin_salt: _b, ...now } = s;
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'hr.settings', target: { type: 'hr_settings', id: ctx.tenantId }, before: was, after: now });
  return s;
}

/* ================================================================ people */

export type EmployeeIn = {
  name?: string; phone?: string | null; national_id?: string | null; job?: string | null; branch_id?: string; user_id?: string | null;
  pay_type?: 'monthly' | 'daily'; salary?: number; shift_start?: string; shift_end?: string; days_off?: number[]; grace_minutes?: number | null;
  annual_leave?: number; phone_punch?: boolean; zk_user?: string | null; hired_on?: string | null; note?: string | null;
};
async function branchOf(c: PoolClient, tenantId: string, id: string) {
  const b = await row<any>(c, `SELECT id, name, status, location FROM branches WHERE tenant_id=$1 AND id=$2`, [tenantId, id]);
  if (!b || b.status !== 'active') throw errors.notFound('Branch');
  return b;
}
export async function loadEmployee(c: PoolClient, tenantId: string, id: string, lock = false): Promise<any> {
  const e = await row<any>(c, `SELECT * FROM hr_employees WHERE tenant_id=$1 AND id=$2${lock ? ' FOR UPDATE' : ''}`, [tenantId, id]);
  if (!e) throw errors.notFound('Employee');
  return e;
}
function checkShape(e: EmployeeIn) {
  if (e.days_off && (e.days_off.length > 6 || e.days_off.some((d) => !Number.isInteger(d) || d < 0 || d > 6))) throw errors.validation('Days off', 'أيام الراحة غلط');
  if (e.shift_start && e.shift_end && e.shift_start === e.shift_end) throw errors.validation('Shift', 'ميعاد الحضور والانصراف مينفعش يبقوا واحد');
}
export async function createEmployee(c: PoolClient, ctx: HrCtx, e: EmployeeIn): Promise<any> {
  if (!cleanText(e.name)) throw errors.validation('Name', 'اكتب اسم الموظف');
  if (!e.branch_id) throw errors.validation('Branch', 'اختار الفرع');
  await branchOf(c, ctx.tenantId, e.branch_id);
  checkShape(e);
  if (e.user_id && !(await row(c, `SELECT 1 FROM users WHERE tenant_id=$1 AND id=$2 AND deleted_at IS NULL`, [ctx.tenantId, e.user_id]))) throw errors.notFound('User');
  const k = await code(c, ctx.tenantId, 'hr_employee', 'E', 4);
  const r = await row<any>(c, `INSERT INTO hr_employees(tenant_id, code, name, phone, national_id, job, branch_id, user_id, pay_type, salary, shift_start, shift_end, days_off,
      grace_minutes, annual_leave, phone_punch, zk_user, hired_on, note, created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,coalesce($9,'monthly'),coalesce($10,0),coalesce($11::time,'09:00'),coalesce($12::time,'17:00'),coalesce($13::smallint[],'{5}'),$14,coalesce($15,21),coalesce($16,true),$17,$18,$19,$20)
    RETURNING *`,
  [ctx.tenantId, k, cleanText(e.name), cleanText(e.phone), cleanText(e.national_id), cleanText(e.job), e.branch_id, e.user_id || null, e.pay_type ?? null, e.salary == null ? null : m2(e.salary),
    e.shift_start ?? null, e.shift_end ?? null, e.days_off ?? null, e.grace_minutes ?? null, e.annual_leave ?? null, e.phone_punch ?? null, cleanText(e.zk_user), e.hired_on || null, cleanText(e.note), ctx.userId]).catch(dupZk);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'hr.employee_created', branchId: e.branch_id, target: { type: 'hr_employee', id: r!.id, label: `${r!.code} ${r!.name}` } });
  return r;
}
function dupZk(err: any): never {
  if (err?.code === '23505' && /zk/.test(err?.constraint || '')) throw errors.conflict('Device number taken', 'رقم جهاز البصمة ده متسجل لموظف تاني');
  throw err;
}
const EDITABLE = ['name', 'phone', 'national_id', 'job', 'branch_id', 'user_id', 'pay_type', 'salary', 'shift_start', 'shift_end', 'days_off', 'grace_minutes', 'annual_leave', 'phone_punch', 'zk_user', 'hired_on', 'note'] as const;
export async function updateEmployee(c: PoolClient, ctx: HrCtx, id: string, e: EmployeeIn): Promise<any> {
  const before = await loadEmployee(c, ctx.tenantId, id, true);
  if (e.branch_id) await branchOf(c, ctx.tenantId, e.branch_id);
  if (e.name !== undefined && !cleanText(e.name)) throw errors.validation('Name', 'اكتب اسم الموظف');
  checkShape({ shift_start: e.shift_start ?? String(before.shift_start).slice(0, 5), shift_end: e.shift_end ?? String(before.shift_end).slice(0, 5), days_off: e.days_off });
  if (e.user_id && !(await row(c, `SELECT 1 FROM users WHERE tenant_id=$1 AND id=$2 AND deleted_at IS NULL`, [ctx.tenantId, e.user_id]))) throw errors.notFound('User');
  const sets: string[] = []; const vals: any[] = [ctx.tenantId, id];
  for (const k of EDITABLE) {
    if ((e as any)[k] === undefined) continue;
    let v: any = (e as any)[k];
    if (['name', 'phone', 'national_id', 'job', 'zk_user', 'note'].includes(k)) v = cleanText(v);
    if (k === 'salary') v = m2(v);
    if (k === 'user_id' || k === 'hired_on') v = v || null;
    vals.push(v);
    sets.push(`${k}=$${vals.length}${k === 'days_off' ? '::smallint[]' : k === 'shift_start' || k === 'shift_end' ? '::time' : ''}`);
  }
  if (!sets.length) return before;
  const r = await row<any>(c, `UPDATE hr_employees SET ${sets.join(', ')}, updated_at=now() WHERE tenant_id=$1 AND id=$2 RETURNING *`, vals).catch(dupZk);
  const changed = Object.fromEntries(EDITABLE.filter((k) => (e as any)[k] !== undefined).map((k) => [k, r![k]]));
  const was = Object.fromEntries(Object.keys(changed).map((k) => [k, before[k]]));
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'hr.employee_updated', target: { type: 'hr_employee', id, label: `${r!.code} ${r!.name}` }, before: was, after: changed });
  return r;
}
export async function setLeft(c: PoolClient, ctx: HrCtx, id: string, b: { left_on?: string | null; note?: string | null }): Promise<any> {
  const e = await loadEmployee(c, ctx.tenantId, id, true);
  if (e.status === 'left') return e;
  const r = await row<any>(c, `UPDATE hr_employees SET status='left', left_on=coalesce($3::date, (now() AT TIME ZONE $4)::date), pin_lookup=NULL, link_hash=NULL,
      note=coalesce($5, note), updated_at=now() WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, b.left_on || null, ctx.timezone, cleanText(b.note)]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'hr.employee_left', target: { type: 'hr_employee', id, label: `${e.code} ${e.name}` }, after: { left_on: r!.left_on } });
  return r;
}
export async function rehire(c: PoolClient, ctx: HrCtx, id: string): Promise<any> {
  const e = await loadEmployee(c, ctx.tenantId, id, true);
  const r = await row<any>(c, `UPDATE hr_employees SET status='active', left_on=NULL, updated_at=now() WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'hr.employee_back', target: { type: 'hr_employee', id, label: `${e.code} ${e.name}` } });
  return r;
}

/* ---------------------------------------------------------------- the secret number */

export const pinHash = (salt: string, pin: string) => sha256(`hr-pin:${salt}:${pin}`);
/** 0000, 1111, 1234, 4321, 2580 … are the first numbers anyone tries. */
export function weakPin(pin: string): boolean {
  if (/^(\d)\1+$/.test(pin)) return true;
  const d = pin.split('').map(Number);
  const up = d.every((x, i) => i === 0 || x === (d[i - 1] + 1) % 10); const down = d.every((x, i) => i === 0 || x === (d[i - 1] + 9) % 10);
  return up || down || ['2580', '0852', '1122', '1212', '6969', '1004', '2000', '1010'].includes(pin);
}
/**
 * Sets a person's PIN (or makes a new one): 4–6 digits, not an easy one, and not another active person's — it is how the screen
 * knows who is clocking in. The number is returned once to show; only its salted hash is kept.
 */
export async function setPin(c: PoolClient, ctx: HrCtx, id: string, pin?: string | null, by: 'manager' | 'self' = 'manager'): Promise<{ pin: string }> {
  const e = await loadEmployee(c, ctx.tenantId, id, true);
  if (e.status !== 'active') throw errors.state('Left', 'الموظف ده ساب الشغل');
  const s = await hrSettings(c, ctx.tenantId);
  await c.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`hr_pin:${ctx.tenantId}`]);
  const taken = async (p: string) => !!(await row(c, `SELECT 1 FROM hr_employees WHERE tenant_id=$1 AND pin_lookup=$2 AND status='active' AND id<>$3`, [ctx.tenantId, pinHash(s.pin_salt, p), id]));
  let p = String(pin ?? '').trim();
  if (p) {
    if (!/^\d{4,6}$/.test(p)) throw errors.validation('PIN', 'الرقم السري 4 لـ 6 أرقام');
    if (weakPin(p)) throw errors.validation('Easy PIN', 'الرقم ده سهل يتخمّن. اختار رقم تاني');
    if (await taken(p)) throw errors.conflict('PIN taken', 'الرقم ده مستخدم. اختار رقم تاني');
  } else {
    for (let i = 0; i < 50 && !p; i++) { const x = String(randomInt(0, 10000)).padStart(4, '0'); if (!weakPin(x) && !(await taken(x))) p = x; }
    for (let i = 0; i < 50 && !p; i++) { const x = String(randomInt(0, 1000000)).padStart(6, '0'); if (!weakPin(x) && !(await taken(x))) p = x; }
    if (!p) throw errors.state('No free PIN', 'مش لاقيين رقم فاضي، اكتبه بنفسك');
  }
  await c.query(`UPDATE hr_employees SET pin_lookup=$3, pin_set_at=now(), updated_at=now() WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id, pinHash(s.pin_salt, p)]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: by === 'self' ? 'hr.pin_self' : 'hr.pin_set', target: { type: 'hr_employee', id, label: `${e.code} ${e.name}` } });
  return { pin: p };
}
export async function clearPin(c: PoolClient, ctx: HrCtx, id: string): Promise<void> {
  const e = await loadEmployee(c, ctx.tenantId, id, true);
  await c.query(`UPDATE hr_employees SET pin_lookup=NULL, pin_set_at=NULL, updated_at=now() WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'hr.pin_cleared', target: { type: 'hr_employee', id, label: `${e.code} ${e.name}` } });
}
/** Who this PIN belongs to (active people only), or null. */
export async function byPin(c: PoolClient, tenantId: string, pin: string): Promise<any | null> {
  if (!/^\d{4,6}$/.test(String(pin))) return null;
  const s = await hrSettings(c, tenantId);
  return row<any>(c, `SELECT * FROM hr_employees WHERE tenant_id=$1 AND pin_lookup=$2 AND status='active'`, [tenantId, pinHash(s.pin_salt, String(pin))]);
}
export async function pinMatches(c: PoolClient, tenantId: string, e: any, pin: string): Promise<boolean> {
  if (!e.pin_lookup || !/^\d{4,6}$/.test(String(pin))) return false;
  const s = await hrSettings(c, tenantId);
  return pinHash(s.pin_salt, String(pin)) === e.pin_lookup;
}

/* ---------------------------------------------------------------- the phone link */

/** A new personal link for the person's phone (the old one stops working). Returned once; only its hash is kept. */
export async function newLink(c: PoolClient, ctx: HrCtx, id: string): Promise<string> {
  const e = await loadEmployee(c, ctx.tenantId, id, true);
  if (e.status !== 'active') throw errors.state('Left', 'الموظف ده ساب الشغل');
  const token = randomToken(24);
  await c.query(`UPDATE hr_employees SET link_hash=$3, link_at=now(), updated_at=now() WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id, sha256(token)]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'hr.link_made', target: { type: 'hr_employee', id, label: `${e.code} ${e.name}` } });
  return token;
}
export async function dropLink(c: PoolClient, ctx: HrCtx, id: string): Promise<void> {
  const e = await loadEmployee(c, ctx.tenantId, id, true);
  await c.query(`UPDATE hr_employees SET link_hash=NULL, link_at=NULL, updated_at=now() WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'hr.link_dropped', target: { type: 'hr_employee', id, label: `${e.code} ${e.name}` } });
}

/* ================================================================ punches */

export async function workDayOf(c: PoolClient, tz: string, at: Date | string, e: { shift_start: string; shift_end: string }): Promise<string> {
  return (await row<any>(c, `SELECT to_char(hr_work_day($1::timestamptz, $2, $3::time, $4::time), 'YYYY-MM-DD') AS d`, [at, tz, e.shift_start, e.shift_end]))!.d;
}
async function ownMedia(c: PoolClient, tenantId: string, id: string | null | undefined, kind: string): Promise<string | null> {
  if (!id) return null;
  const m = await row(c, `SELECT 1 FROM media_assets WHERE tenant_id=$1 AND id=$2 AND kind=$3 AND status='active'`, [tenantId, id, kind]);
  if (!m) throw errors.notFound('Photo');
  return id;
}
export type PunchIn = {
  source: Source; branch_id?: string | null; at?: string | null; kind?: 'in' | 'out' | null; photo_id?: string | null;
  lat?: number | null; lng?: number | null; accuracy_m?: number | null; distance_m?: number | null; network?: 'lan' | 'shop' | 'other' | null;
  flag?: string | null; device_label?: string | null; note?: string | null;
};
/** A clock-in or out a second time within this long is the same one (a double tap, a second try). */
export const REPEAT_SECONDS = 120;
/**
 * One punch. «In» or «out» follows the person's last punch of that working day unless it is given (a manager's typed punch, the
 * fingerprint device's own reading). Punches of one person are taken one at a time (row lock), so two taps cannot both be «in».
 */
export async function punch(c: PoolClient, ctx: HrCtx, employeeId: string, p: PunchIn): Promise<{ punch: any; repeat: boolean; late_min: number; employee: any; day: string }> {
  const e = await loadEmployee(c, ctx.tenantId, employeeId, true);
  if (e.status !== 'active') throw errors.state('Left', 'الموظف ده ساب الشغل');
  const branchId = p.branch_id || e.branch_id;
  if (p.branch_id && p.branch_id !== e.branch_id) await branchOf(c, ctx.tenantId, p.branch_id);
  const at = p.at ? new Date(p.at) : new Date();
  if (Number.isNaN(at.getTime())) throw errors.validation('Time', 'الوقت غلط');
  if (at.getTime() > Date.now() + 5 * 60000) throw errors.validation('Future', 'مينفعش تسجّل وقت لسه مجاش');
  const day = await workDayOf(c, ctx.timezone, at, e);
  const last = await row<any>(c, `SELECT * FROM hr_punches WHERE tenant_id=$1 AND employee_id=$2 AND work_day=$3 AND voided_at IS NULL AND at <= $4 ORDER BY at DESC LIMIT 1`, [ctx.tenantId, e.id, day, at]);
  if (last && (p.source === 'screen' || p.source === 'phone' || (p.source === 'device' && !p.kind)) && Math.abs(at.getTime() - new Date(last.at).getTime()) < REPEAT_SECONDS * 1000) {
    return { punch: last, repeat: true, late_min: 0, employee: e, day };
  }
  const kind = p.kind || (last?.kind === 'in' ? 'out' : 'in');
  const photo = await ownMedia(c, ctx.tenantId, p.photo_id, 'attendance');
  const s = await hrSettings(c, ctx.tenantId);
  const flag = p.flag || ((p.source === 'screen' || p.source === 'phone') && s.photo_on_punch && !photo ? 'no_photo' : null);
  const r = await row<any>(c, `INSERT INTO hr_punches(tenant_id, employee_id, branch_id, work_day, at, kind, source, photo_id, lat, lng, accuracy_m, distance_m, network, flag, device_label, by_user, by_label, note)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING *, hr_day_min(at, $19, work_day) AS m`,
  [ctx.tenantId, e.id, branchId, day, at, kind, p.source, photo, p.lat ?? null, p.lng ?? null, p.accuracy_m == null ? null : Math.round(p.accuracy_m), p.distance_m == null ? null : Math.round(p.distance_m),
    p.network ?? null, flag, cleanText(p.device_label), ctx.userId, ctx.userLabel, cleanText(p.note), ctx.timezone]);
  let late = 0;
  if (kind === 'in') {
    const firstIn = !(await row(c, `SELECT 1 FROM hr_punches WHERE tenant_id=$1 AND employee_id=$2 AND work_day=$3 AND voided_at IS NULL AND kind='in' AND id<>$4 AND at < $5`, [ctx.tenantId, e.id, day, r!.id, at]));
    if (firstIn && (await expectedOn(c, ctx.tenantId, e, day))) late = lateMinutes(Number(r!.m), e, s);
  }
  return { punch: r, repeat: false, late_min: late, employee: e, day };
}
export function lateMinutes(firstInMin: number, e: any, s: { grace_minutes: number }): number {
  const grace = e.grace_minutes ?? s.grace_minutes;
  const late = firstInMin - minOf(String(e.shift_start));
  return late > grace ? late : 0;
}
/** Is this a working day for the person (not their day off, not a holiday, not on approved leave)? */
export async function expectedOn(c: PoolClient, tenantId: string, e: any, day: string): Promise<boolean> {
  const wd = new Date(`${day}T00:00:00Z`).getUTCDay();
  if ((e.days_off || []).map(Number).includes(wd)) return false;
  if (await row(c, `SELECT 1 FROM hr_holidays WHERE tenant_id=$1 AND day=$2`, [tenantId, day])) return false;
  return !(await row(c, `SELECT 1 FROM hr_leaves WHERE tenant_id=$1 AND employee_id=$2 AND status='approved' AND $3::date BETWEEN from_day AND to_day`, [tenantId, e.id, day]));
}
/** A manager types a punch that was missed (forgot to clock out, the screen was off): it is marked as typed, with who and why. */
export async function manualPunch(c: PoolClient, ctx: HrCtx, b: { employee_id: string; local: string; kind: 'in' | 'out'; note: string }): Promise<any> {
  if (!cleanText(b.note)) throw errors.validation('Why', 'اكتب السبب');
  const at = (await row<any>(c, `SELECT ($1::timestamp AT TIME ZONE $2) AS at`, [b.local, ctx.timezone]))!.at;
  const r = await punch(c, ctx, b.employee_id, { source: 'manual', at: new Date(at).toISOString(), kind: b.kind, flag: 'typed', note: b.note });
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'hr.punch_typed', target: { type: 'hr_punch', id: r.punch.id, label: `${r.employee.code} ${r.employee.name}` }, after: { at, kind: b.kind, note: b.note } });
  return r.punch;
}
export async function voidPunch(c: PoolClient, ctx: HrCtx, id: string, reason: string): Promise<any> {
  if (!cleanText(reason)) throw errors.validation('Why', 'اكتب السبب');
  const p = await row<any>(c, `SELECT p.*, e.code, e.name FROM hr_punches p JOIN hr_employees e ON e.id=p.employee_id AND e.tenant_id=p.tenant_id WHERE p.tenant_id=$1 AND p.id=$2 FOR UPDATE OF p`, [ctx.tenantId, id]);
  if (!p) throw errors.notFound('Punch');
  if (p.voided_at) throw errors.state('Already voided', 'البصمة دي اتلغت قبل كده');
  const r = await row<any>(c, `UPDATE hr_punches SET voided_at=now(), voided_by=$3, void_reason=$4 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, ctx.userLabel, cleanText(reason)]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'hr.punch_voided', target: { type: 'hr_punch', id, label: `${p.code} ${p.name}` }, before: { at: p.at, kind: p.kind }, after: { reason } });
  return r;
}

/* ---------------------------------------------------------------- the phone at the shop */

/** Metres between two points on the earth. */
export function metres(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371000, rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
const PRIVATE = [/^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^127\./, /^::1$/, /^f[cd][0-9a-f]{2}:/i, /^fe80:/i, /^::ffff:(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.)/];
export const privateIp = (ip: string) => PRIVATE.some((r) => r.test(ip));
/**
 * Is a phone at the shop? By place: its location within the branch's radius (a reading less exact than 250 m is not trusted).
 * By network: it reached this server from inside the shop (the Windows program on the shop's own network), or from an internet
 * address the owner marked as the shop's. The shop chooses which of the two it accepts.
 */
export async function atShop(c: PoolClient, tenantId: string, branch: any, s: HrSettings, q: { ip: string; internet: boolean; lat?: number | null; lng?: number | null; accuracy?: number | null }):
  Promise<{ ok: boolean; network: 'lan' | 'shop' | 'other'; distance: number | null; why: string | null }> {
  const network: 'lan' | 'shop' | 'other' = !q.internet && privateIp(q.ip) ? 'lan'
    : (await row(c, `SELECT 1 FROM hr_networks WHERE tenant_id=$1 AND branch_id=$2 AND ip=$3`, [tenantId, branch.id, q.ip])) ? 'shop' : 'other';
  const loc = branch.location && Number.isFinite(Number(branch.location.lat)) ? { lat: Number(branch.location.lat), lng: Number(branch.location.lng) } : null;
  const distance = loc && q.lat != null && q.lng != null ? Math.round(metres(loc, { lat: Number(q.lat), lng: Number(q.lng) })) : null;
  const placeOk = distance != null && distance <= s.radius_m && (q.accuracy == null || q.accuracy <= 250);
  const netOk = network !== 'other';
  const ok = s.phone_check === 'place' ? placeOk : s.phone_check === 'network' ? netOk : placeOk || netOk;
  let why: string | null = null;
  if (!ok) {
    if (s.phone_check !== 'network' && !loc) why = 'مكان الفرع مش متسجل. قول للمدير يسجّله من إعدادات الحضور.';
    else if (s.phone_check !== 'network' && distance == null) why = s.phone_check === 'place' ? 'افتح الـ Location في الموبايل واسمح للصفحة تشوف مكانك.' : 'افتح الـ Location أو اتصل بواي فاي المحل.';
    else if (s.phone_check !== 'network' && q.accuracy != null && q.accuracy > 250) why = 'مكانك مش واضح كفاية. اطلع قريب من الباب أو اتصل بواي فاي المحل.';
    else if (s.phone_check === 'network') why = 'اتصل بواي فاي المحل وجرّب تاني.';
    else why = `انت بعيد عن المحل حوالي ${distance} متر. لازم تكون في المحل${s.phone_check === 'either' ? ' أو على الواي فاي بتاعه' : ''}.`;
  }
  return { ok, network, distance, why };
}

/* ================================================================ a day, a month */

export type DayStatus = 'in' | 'out' | 'late_in' | 'absent' | 'not_yet' | 'off' | 'holiday' | 'leave' | 'off_worked' | 'missing_out';
/**
 * What one person's working day looks like from its punches: first in, last out, minutes late (past the grace), left early,
 * worked (in→out pairs; still in today counts up to now) and over the shift's length. `nowMin` is minutes into this working
 * day when it is today, else null.
 */
export function summarizeDay(e: any, punches: { kind: string; m: number }[], o: { grace: number; expected: boolean; holiday?: string | null; leave?: string | null; off: boolean; nowMin: number | null }) {
  const start = minOf(String(e.shift_start)); let end = minOf(String(e.shift_end)); if (end <= start) end += 1440;
  const ps = [...punches].sort((a, b) => a.m - b.m);
  let worked = 0; let open: number | null = null; let firstIn: number | null = null; let lastOut: number | null = null;
  for (const p of ps) {
    if (p.kind === 'in') { if (open == null) open = p.m; if (firstIn == null) firstIn = p.m; }
    else { if (open != null) { worked += Math.max(0, p.m - open); open = null; } lastOut = p.m; }
  }
  const stillIn = open != null && o.nowMin != null;
  if (stillIn) worked += Math.max(0, o.nowMin! - open!);
  const missingOut = open != null && o.nowMin == null;
  const grace = e.grace_minutes ?? o.grace;
  const late = o.expected && firstIn != null && firstIn - start > grace ? firstIn - start : 0;
  const early = o.expected && !stillIn && !missingOut && lastOut != null && lastOut < end ? end - lastOut : 0;
  const overtime = Math.max(0, worked - (end - start));
  let status: DayStatus;
  if (!ps.length) status = o.leave ? 'leave' : o.holiday ? 'holiday' : o.off ? 'off' : o.nowMin != null && o.nowMin <= start + grace ? 'not_yet' : 'absent';
  else if (!o.expected && !o.leave && !o.holiday) status = stillIn ? 'in' : 'off_worked';
  else status = stillIn ? (late ? 'late_in' : 'in') : missingOut ? 'missing_out' : 'out';
  return { status, first_in: firstIn, last_out: lastOut, late_min: late, early_min: early, worked_min: Math.round(worked), overtime_min: overtime, still_in: stillIn, missing_out: missingOut,
    shift: { start, end }, first_in_hm: firstIn == null ? null : hm(firstIn), last_out_hm: lastOut == null ? null : hm(lastOut) };
}

const isoDays = (from: string, to: string) => { const out: string[] = []; for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10)); return out; };
/** Each person's days from `from` to `to`, with punches, leave and holidays — the board, a person's month and (057) the payslip read this. */
export async function sheet(c: PoolClient, tenantId: string, tz: string, q: { from: string; to: string; employee_ids?: string[]; branch_id?: string | null; status?: 'active' | 'all' }) {
  const s = await hrSettings(c, tenantId);
  const people = await rows<any>(c, `SELECT e.*, to_char(hr_work_day(now(), $2, e.shift_start, e.shift_end), 'YYYY-MM-DD') AS today, b.name AS branch_name
      FROM hr_employees e JOIN branches b ON b.id=e.branch_id AND b.tenant_id=e.tenant_id
     WHERE e.tenant_id=$1 AND ($3::uuid[] IS NULL OR e.id = ANY($3)) AND ($4::uuid IS NULL OR e.branch_id=$4) AND ($5 = 'all' OR e.status='active') ORDER BY e.name`,
  [tenantId, tz, q.employee_ids ?? null, q.branch_id ?? null, q.status ?? 'active']);
  if (!people.length) return { settings: s, people: [] as any[] };
  const ids = people.map((p) => p.id);
  const punches = await rows<any>(c, `SELECT p.id, p.employee_id, to_char(p.work_day, 'YYYY-MM-DD') AS day, p.kind, p.source, p.at, p.flag, p.photo_id, p.distance_m, p.network, p.note, p.by_label,
        hr_day_min(p.at, $2, p.work_day) AS m FROM hr_punches p WHERE p.tenant_id=$1 AND p.employee_id = ANY($3) AND p.work_day BETWEEN $4 AND $5 AND p.voided_at IS NULL ORDER BY p.at`,
  [tenantId, tz, ids, q.from, q.to]);
  const leaves = await rows<any>(c, `SELECT employee_id, kind, code, to_char(from_day, 'YYYY-MM-DD') AS f, to_char(to_day, 'YYYY-MM-DD') AS t FROM hr_leaves
     WHERE tenant_id=$1 AND employee_id = ANY($2) AND status='approved' AND to_day >= $3 AND from_day <= $4`, [tenantId, ids, q.from, q.to]);
  const hol = new Map((await rows<any>(c, `SELECT to_char(day, 'YYYY-MM-DD') AS d, name FROM hr_holidays WHERE tenant_id=$1 AND day BETWEEN $2 AND $3`, [tenantId, q.from, q.to])).map((h) => [h.d, h.name]));
  const nowMin = new Map((await rows<any>(c, `SELECT e.id, hr_day_min(now(), $2, hr_work_day(now(), $2, e.shift_start, e.shift_end)) AS m FROM hr_employees e WHERE e.tenant_id=$1 AND e.id = ANY($3)`, [tenantId, tz, ids])).map((r) => [r.id, Number(r.m)]));
  const days = isoDays(q.from, q.to);
  return {
    settings: s,
    people: people.map((e) => {
      const mine = punches.filter((p) => p.employee_id === e.id);
      return {
        employee: e,
        days: days.filter((d) => d <= e.today && (!e.hired_on || d >= ymd(e.hired_on)) && (!e.left_on || d <= ymd(e.left_on))).map((d) => {
          const ps = mine.filter((p) => p.day === d).map((p) => ({ ...p, m: Number(p.m) }));
          const leave = leaves.find((l) => l.employee_id === e.id && d >= l.f && d <= l.t);
          const off = (e.days_off || []).map(Number).includes(new Date(`${d}T00:00:00Z`).getUTCDay());
          const holiday = hol.get(d) || null;
          const expected = !off && !holiday && !leave;
          return { day: d, off, holiday, leave: leave ? { kind: leave.kind, code: leave.code } : null, punches: ps, ...summarizeDay(e, ps, { grace: s.grace_minutes, expected, holiday, leave: leave?.kind ?? null, off, nowMin: d === e.today ? nowMin.get(e.id)! : null }) };
        }),
      };
    }),
  };
}
const ymd = (v: any) => (v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : String(v).slice(0, 10));
export function totals(days: any[]) {
  const t = { work_days: 0, present: 0, absent: 0, late_days: 0, late_min: 0, early_min: 0, worked_min: 0, overtime_min: 0, leave_days: 0, off_worked: 0, missing_out: 0 };
  for (const d of days) {
    if (!d.off && !d.holiday && !d.leave) t.work_days++;
    if (d.punches.length) t.present++;
    if (d.status === 'absent') t.absent++;
    if (d.late_min) { t.late_days++; t.late_min += d.late_min; }
    t.early_min += d.early_min; t.worked_min += d.worked_min; t.overtime_min += d.overtime_min;
    if (d.leave) t.leave_days++;
    if (d.status === 'off_worked') t.off_worked++;
    if (d.missing_out) t.missing_out++;
  }
  return t;
}

/* ================================================================ leave */

export async function workingDays(c: PoolClient, tenantId: string, e: any, from: string, to: string): Promise<number> {
  const hol = new Set((await rows<any>(c, `SELECT to_char(day, 'YYYY-MM-DD') AS d FROM hr_holidays WHERE tenant_id=$1 AND day BETWEEN $2 AND $3`, [tenantId, from, to])).map((h) => h.d));
  const off = (e.days_off || []).map(Number);
  return isoDays(from, to).filter((d) => !off.includes(new Date(`${d}T00:00:00Z`).getUTCDay()) && !hol.has(d)).length;
}
export async function leaveBalance(c: PoolClient, tenantId: string, e: any, year: number) {
  const used = num((await row<any>(c, `SELECT coalesce(sum(days),0) AS s FROM hr_leaves WHERE tenant_id=$1 AND employee_id=$2 AND status='approved' AND kind IN ('annual','casual') AND extract(year FROM from_day)=$3`, [tenantId, e.id, year]))!.s);
  const pending = num((await row<any>(c, `SELECT coalesce(sum(days),0) AS s FROM hr_leaves WHERE tenant_id=$1 AND employee_id=$2 AND status='pending' AND kind IN ('annual','casual') AND extract(year FROM from_day)=$3`, [tenantId, e.id, year]))!.s);
  const allowed = num(e.annual_leave);
  return { year, allowed, used, pending, left: Math.round((allowed - used) * 10) / 10 };
}
export type LeaveIn = { employee_id: string; kind: typeof LEAVE_KINDS[number]; from: string; to: string; reason?: string | null };
/**
 * Leave asked for (from the phone: waits for a manager) or written by a manager (approved at once). Its days are the working days
 * in the range; annual and casual leave come out of the year's balance and cannot go past it (the rest is «بدون مرتب»).
 */
export async function requestLeave(c: PoolClient, ctx: HrCtx, b: LeaveIn, via: 'staff' | 'phone', approve: boolean): Promise<any> {
  const e = await loadEmployee(c, ctx.tenantId, b.employee_id, true);
  if (e.status !== 'active') throw errors.state('Left', 'الموظف ده ساب الشغل');
  if (b.to < b.from) throw errors.validation('Range', 'آخر يوم قبل أول يوم');
  if ((new Date(`${b.to}T00:00:00Z`).getTime() - new Date(`${b.from}T00:00:00Z`).getTime()) / 86400000 > 62) throw errors.validation('Too long', 'الإجازة مينفعش تزيد عن شهرين مرة واحدة');
  const clash = await row<any>(c, `SELECT code FROM hr_leaves WHERE tenant_id=$1 AND employee_id=$2 AND status IN ('pending','approved') AND to_day >= $3 AND from_day <= $4 LIMIT 1`, [ctx.tenantId, e.id, b.from, b.to]);
  if (clash) throw errors.conflict('Overlaps', `فيه إجازة تانية في نفس الأيام (${clash.code})`);
  const days = await workingDays(c, ctx.tenantId, e, b.from, b.to);
  if (!days) throw errors.validation('No working days', 'الأيام دي كلها راحة أو إجازة رسمية');
  if (b.kind === 'annual' || b.kind === 'casual') {
    const bal = await leaveBalance(c, ctx.tenantId, e, Number(b.from.slice(0, 4)));
    if (days > bal.left - (approve ? 0 : bal.pending)) throw errors.validation('Over balance', `رصيده ${Math.max(0, bal.left)} يوم بس. خلّي الباقي «بدون مرتب».`);
  }
  const k = await code(c, ctx.tenantId, 'hr_leave', 'LV');
  const r = await row<any>(c, `INSERT INTO hr_leaves(tenant_id, code, employee_id, kind, from_day, to_day, days, status, reason, asked_via, asked_label, decided_by, decided_label, decided_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
  [ctx.tenantId, k, e.id, b.kind, b.from, b.to, days, approve ? 'approved' : 'pending', cleanText(b.reason), via, via === 'phone' ? e.name : ctx.userLabel,
    approve ? ctx.userId : null, approve ? ctx.userLabel : null, approve ? new Date() : null]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: approve ? 'hr.leave_written' : 'hr.leave_asked', target: { type: 'hr_leave', id: r!.id, label: `${k} ${e.name}` }, after: { kind: b.kind, from: b.from, to: b.to, days } });
  return r;
}
export async function decideLeave(c: PoolClient, ctx: HrCtx, id: string, approve: boolean, note?: string | null): Promise<any> {
  const l = await row<any>(c, `SELECT * FROM hr_leaves WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, id]);
  if (!l) throw errors.notFound('Leave');
  if (l.status !== 'pending') throw errors.state('Decided', 'الطلب ده اتردّ عليه قبل كده');
  if (approve && (l.kind === 'annual' || l.kind === 'casual')) {
    const e = await loadEmployee(c, ctx.tenantId, l.employee_id);
    const bal = await leaveBalance(c, ctx.tenantId, e, Number(ymd(l.from_day).slice(0, 4)));
    if (num(l.days) > bal.left) throw errors.validation('Over balance', `رصيده ${Math.max(0, bal.left)} يوم بس`);
  }
  const r = await row<any>(c, `UPDATE hr_leaves SET status=$3, decided_by=$4, decided_label=$5, decided_at=now(), decision_note=$6 WHERE tenant_id=$1 AND id=$2 RETURNING *`,
    [ctx.tenantId, id, approve ? 'approved' : 'rejected', ctx.userId, ctx.userLabel, cleanText(note)]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: approve ? 'hr.leave_approved' : 'hr.leave_rejected', target: { type: 'hr_leave', id, label: l.code }, after: { note } });
  return r;
}
export async function cancelLeave(c: PoolClient, ctx: HrCtx, id: string, reason?: string | null): Promise<any> {
  const l = await row<any>(c, `SELECT * FROM hr_leaves WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, id]);
  if (!l) throw errors.notFound('Leave');
  if (!['pending', 'approved'].includes(l.status)) throw errors.state('Closed', 'الإجازة دي مش مفتوحة');
  const r = await row<any>(c, `UPDATE hr_leaves SET status='cancelled', decided_by=$3, decided_label=$4, decided_at=now(), decision_note=coalesce($5, decision_note) WHERE tenant_id=$1 AND id=$2 RETURNING *`,
    [ctx.tenantId, id, ctx.userId, ctx.userLabel, cleanText(reason)]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'hr.leave_cancelled', target: { type: 'hr_leave', id, label: l.code }, after: { reason } });
  return r;
}

/* ================================================================ advances («السلف») */

async function myShift(c: PoolClient, ctx: HrCtx, shiftId: string): Promise<any> {
  const sh = await row<any>(c, `SELECT id, status, user_id, branch_id FROM shifts WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, shiftId]);
  if (!sh || sh.status !== 'open' || sh.user_id !== ctx.userId) throw errors.state('No open shift', 'مفيش وردية مفتوحة باسمك. افتح الوردية من الكاشير الأول.');
  return sh;
}
async function drawer(c: PoolClient, ctx: HrCtx, shiftId: string, kind: 'in' | 'out', amount: number, reason: string) {
  await c.query(`INSERT INTO cash_movements(tenant_id, shift_id, kind, amount, reason, actor_id, actor_label) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [ctx.tenantId, shiftId, kind, amount, reason, ctx.userId, ctx.userLabel]);
}
export type AdvanceIn = { employee_id: string; amount: number; installments?: number; start_month?: string | null; paid_from: 'drawer' | 'outside'; shift_id?: string | null; note?: string | null };
/**
 * An advance on salary. From the drawer it leaves the cashier's own open shift as cash out (so the drawer still counts right at
 * closing); from outside (the owner's pocket, a transfer) it only goes on the person's account. It is paid back in instalments
 * taken from salaries (month closing) or in cash.
 */
export async function giveAdvance(c: PoolClient, ctx: HrCtx, b: AdvanceIn): Promise<any> {
  const e = await loadEmployee(c, ctx.tenantId, b.employee_id, true);
  if (e.status !== 'active') throw errors.state('Left', 'الموظف ده ساب الشغل');
  const amount = m2(b.amount);
  if (!(amount > 0)) throw errors.validation('Amount', 'اكتب المبلغ');
  const n = Math.min(24, Math.max(1, Math.round(b.installments || 1)));
  const per = m2(Math.ceil((amount / n) * 100) / 100);
  const month = b.start_month && /^\d{4}-\d{2}$/.test(b.start_month) ? `${b.start_month}-01`
    : (await row<any>(c, `SELECT to_char(date_trunc('month', now() AT TIME ZONE $1), 'YYYY-MM-DD') AS m`, [ctx.timezone]))!.m;
  let shiftId: string | null = null;
  if (b.paid_from === 'drawer') {
    if (!b.shift_id) throw errors.validation('Shift', 'السلفة من الدرج محتاجة وردية مفتوحة');
    shiftId = (await myShift(c, ctx, b.shift_id)).id;
  }
  const k = await code(c, ctx.tenantId, 'hr_advance', 'ADV');
  const a = await row<any>(c, `INSERT INTO hr_advances(tenant_id, code, employee_id, amount, installments, per_month, start_month, paid_from, shift_id, remaining, note, created_by, by_label)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$4,$10,$11,$12) RETURNING *`, [ctx.tenantId, k, e.id, amount, n, per, month, b.paid_from, shiftId, cleanText(b.note), ctx.userId, ctx.userLabel]);
  if (shiftId) await drawer(c, ctx, shiftId, 'out', amount, `سلفة لـ ${e.name} (${k})`);
  await c.query(`INSERT INTO hr_advance_moves(tenant_id, advance_id, kind, amount, shift_id, note, by_label) VALUES ($1,$2,'paid_out',$3,$4,$5,$6)`, [ctx.tenantId, a!.id, amount, shiftId, cleanText(b.note), ctx.userLabel]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'hr.advance_given', target: { type: 'hr_advance', id: a!.id, label: `${k} ${e.name}` }, after: { amount, installments: n, paid_from: b.paid_from, shift_id: shiftId } });
  return a;
}
export async function repayAdvance(c: PoolClient, ctx: HrCtx, id: string, b: { amount: number; to: 'drawer' | 'outside'; shift_id?: string | null; note?: string | null }): Promise<any> {
  const a = await row<any>(c, `SELECT a.*, e.name FROM hr_advances a JOIN hr_employees e ON e.id=a.employee_id AND e.tenant_id=a.tenant_id WHERE a.tenant_id=$1 AND a.id=$2 FOR UPDATE OF a`, [ctx.tenantId, id]);
  if (!a) throw errors.notFound('Advance');
  if (a.status !== 'open') throw errors.state('Closed', 'السلفة دي مقفولة');
  const amount = m2(b.amount);
  if (!(amount > 0)) throw errors.validation('Amount', 'اكتب المبلغ');
  if (amount > num(a.remaining)) throw errors.validation('Too much', `الباقي عليه ${num(a.remaining)} بس`);
  let shiftId: string | null = null;
  if (b.to === 'drawer') { if (!b.shift_id) throw errors.validation('Shift', 'محتاج وردية مفتوحة'); const sid = (await myShift(c, ctx, b.shift_id)).id; shiftId = sid; await drawer(c, ctx, sid, 'in', amount, `سداد سلفة من ${a.name} (${a.code})`); }
  const left = m2(num(a.remaining) - amount);
  const r = await row<any>(c, `UPDATE hr_advances SET remaining=$3::numeric, status=CASE WHEN $3::numeric <= 0 THEN 'done' ELSE status END WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, left]);
  await c.query(`INSERT INTO hr_advance_moves(tenant_id, advance_id, kind, amount, shift_id, note, by_label) VALUES ($1,$2,'repaid',$3,$4,$5,$6)`, [ctx.tenantId, id, amount, shiftId, cleanText(b.note), ctx.userLabel]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'hr.advance_repaid', target: { type: 'hr_advance', id, label: a.code }, after: { amount, to: b.to, remaining: left } });
  return r;
}
/** A mistaken advance: only before anything was paid back; money that left the drawer goes back into the canceller's open shift. */
export async function cancelAdvance(c: PoolClient, ctx: HrCtx, id: string, b: { reason: string; shift_id?: string | null }): Promise<any> {
  if (!cleanText(b.reason)) throw errors.validation('Why', 'اكتب السبب');
  const a = await row<any>(c, `SELECT a.*, e.name FROM hr_advances a JOIN hr_employees e ON e.id=a.employee_id AND e.tenant_id=a.tenant_id WHERE a.tenant_id=$1 AND a.id=$2 FOR UPDATE OF a`, [ctx.tenantId, id]);
  if (!a) throw errors.notFound('Advance');
  if (a.status !== 'open' || num(a.remaining) !== num(a.amount)) throw errors.state('Started', 'اتسدد منها جزء، مينفعش تتلغي. سجّل الباقي سداد.');
  let shiftId: string | null = null;
  if (a.paid_from === 'drawer') { if (!b.shift_id) throw errors.validation('Shift', 'الفلوس هترجع الدرج: محتاج وردية مفتوحة'); const sid = (await myShift(c, ctx, b.shift_id)).id; shiftId = sid; await drawer(c, ctx, sid, 'in', num(a.amount), `إلغاء سلفة ${a.name} (${a.code})`); }
  const r = await row<any>(c, `UPDATE hr_advances SET status='cancelled', remaining=0, cancelled_at=now(), cancel_reason=$3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, cleanText(b.reason)]);
  await c.query(`INSERT INTO hr_advance_moves(tenant_id, advance_id, kind, amount, shift_id, note, by_label) VALUES ($1,$2,'cancelled',$3,$4,$5,$6)`, [ctx.tenantId, id, num(a.amount), shiftId, cleanText(b.reason), ctx.userLabel]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'hr.advance_cancelled', target: { type: 'hr_advance', id, label: a.code }, after: { reason: b.reason } });
  return r;
}

export const employeeOut = (e: any, pay: boolean) => ({
  id: e.id, code: e.code, name: e.name, phone: e.phone, national_id: e.national_id, job: e.job, branch_id: e.branch_id, branch_name: e.branch_name, user_id: e.user_id,
  shift_start: String(e.shift_start).slice(0, 5), shift_end: String(e.shift_end).slice(0, 5), days_off: (e.days_off || []).map(Number), grace_minutes: e.grace_minutes,
  annual_leave: num(e.annual_leave), has_pin: !!e.pin_lookup, pin_set_at: e.pin_set_at, phone_punch: e.phone_punch, has_link: !!e.link_hash, link_at: e.link_at, zk_user: e.zk_user,
  photo: e.photo_id ? { id: e.photo_id, sm: `/api/v1/hr/photos/${e.photo_id}/sm`, md: `/api/v1/hr/photos/${e.photo_id}/md` } : null,
  hired_on: e.hired_on ? ymd(e.hired_on) : null, left_on: e.left_on ? ymd(e.left_on) : null, status: e.status, note: e.note, created_at: e.created_at,
  ...(pay ? { pay_type: e.pay_type, salary: num(e.salary) } : {}),
});
