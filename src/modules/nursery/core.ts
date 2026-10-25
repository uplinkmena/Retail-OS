import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { randomToken, seal, sha256, unseal } from '../../platform/crypto';
import { Actor, auditIn } from '../../platform/audit';
import { nextCounter } from '../catalog/service';
import { phoneCandidates } from '../messaging/render';

/**
 * The nursery's shared vocabulary: its settings, its clock, the child and the people on a child's list.
 *
 * A child is never a customer. A customer is a person with a phone who signs into the parents' app and pays;
 * a person on a child's list may be one (a parent) or not (the driver, a grandmother). One person carries one
 * pickup pass for every child they are listed on, and what they may do is per child.
 */

export type NurseryCtx = { tenantId: string; actor: Actor; userId: string | null; userLabel: string; timezone: string; settings: NurserySettings };

export type NurserySettings = {
  opens_at: string;            // the day starts
  closes_at: string;           // pickup is due by
  half_day_until: string;      // a half-day child is due out by
  late_grace_minutes: number;  // after closing, before a late fee
  late_block_minutes: number;  // a late fee per started block
  late_fee: number;            // per block; 0 = no fee
  absence_alert_at: string;    // the «not arrived» message goes at this hour
  report_at: string;           // day reports go by themselves at this hour
  auto_report: boolean;
  notify_in: boolean;
  notify_out: boolean;
  sibling_discount_pct: number; // off the second child and after, on fees that allow it
  bill_day: number;            // the bills are issued on this day of the month (1–28)
  due_days: number;            // and are due this many days later
  working_days: number[];      // Sunday = 0
};

export const NURSERY_DEFAULTS: NurserySettings = {
  opens_at: '07:30', closes_at: '15:00', half_day_until: '12:00', late_grace_minutes: 10, late_block_minutes: 15, late_fee: 0,
  absence_alert_at: '09:30', report_at: '15:30', auto_report: true, notify_in: true, notify_out: true,
  sibling_discount_pct: 10, bill_day: 1, due_days: 7, working_days: [0, 1, 2, 3, 4],
};

export function nurserySettings(settings: any): NurserySettings {
  const n = settings?.nursery || {};
  const out: any = { ...NURSERY_DEFAULTS };
  for (const k of Object.keys(NURSERY_DEFAULTS) as (keyof NurserySettings)[]) if (n[k] !== undefined && n[k] !== null) out[k] = n[k];
  return out;
}

/* ------------------------------------------------------------------ the nursery's clock */

/** The nursery's calendar day — calendar arithmetic, never 24-hour steps (those slip a day across DST). */
export function localDay(tz: string, plus = 0, from: Date = new Date()): string {
  const [y, m, d] = from.toLocaleDateString('en-CA', { timeZone: tz }).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + plus)).toISOString().slice(0, 10);
}
/** Minutes since midnight on the nursery's clock. */
export function localMinutes(tz: string, at: Date = new Date()): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).formatToParts(at).map((x) => [x.type, x.value]));
  return Number(p.hour) * 60 + Number(p.minute);
}
export const hm = (s: string): number => { const [h, m] = String(s || '0:0').split(':').map(Number); return (h || 0) * 60 + (m || 0); };
/** The day of the week of a calendar day (Sunday = 0), whatever the server's own timezone is. */
export const dow = (day: string): number => new Date(`${day}T12:00:00Z`).getUTCDay();
/** «7:42 ص» on the nursery's clock. */
export function timeText(at: Date | string, tz: string): string {
  try { return new Intl.DateTimeFormat('ar-EG', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(at instanceof Date ? at : new Date(at)); }
  catch { return String(at).slice(11, 16); }
}
export const ymd = (d: any): string | null => (d ? (d instanceof Date ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : String(d).slice(0, 10)) : null);

/** Age in whole months on a day, from a birthdate. */
export function ageMonths(birthdate: string | null, on: string): number | null {
  if (!birthdate) return null;
  const [by, bm, bd] = birthdate.split('-').map(Number); const [y, m, d] = on.split('-').map(Number);
  return Math.max(0, (y - by) * 12 + (m - bm) - (d < bd ? 1 : 0));
}
/** «سنة و 4 شهور» — how a nursery says an age. */
export function ageText(months: number | null): string {
  if (months === null) return '';
  const y = Math.floor(months / 12); const m = months % 12;
  const ys = y === 0 ? '' : y === 1 ? 'سنة' : y === 2 ? 'سنتين' : `${y} سنين`;
  const ms = m === 0 ? '' : m === 1 ? 'شهر' : m === 2 ? 'شهرين' : `${m} شهور`;
  return [ys, ms].filter(Boolean).join(' و ') || 'أقل من شهر';
}

/** Is a child expected on this day: enrolled, started, a working day, and one of the child's days. */
export function expectedOn(child: { status: string; days: number[]; starts_on: any }, day: string, s: NurserySettings): boolean {
  if (child.status !== 'enrolled') return false;
  if (child.starts_on && ymd(child.starts_on)! > day) return false;
  const d = dow(day);
  return s.working_days.includes(d) && (child.days || []).includes(d);
}

/* ------------------------------------------------------------------ codes */

async function freeCode(c: PoolClient, tenantId: string, prefix: string, table: string, column: string): Promise<string> {
  for (let i = 0; i < 10; i++) {
    const code = `${prefix}-${String(100000 + Math.floor(Math.random() * 900000))}`;
    if (!(await row(c, `SELECT 1 FROM ${table} WHERE tenant_id=$1 AND ${column}=$2`, [tenantId, code]))) return code;
  }
  throw errors.conflict('Could not allocate a code');
}
export const newChildCode = (c: PoolClient, tenantId: string) => freeCode(c, tenantId, 'K', 'nursery_children', 'code');
export async function seqCode(c: PoolClient, tenantId: string, key: string, prefix: string, width = 6): Promise<string> {
  return `${prefix}-${String(await nextCounter(c, tenantId, key)).padStart(width, '0')}`;
}

/* ------------------------------------------------------------------ the people on a child's list */

export type PersonIn = { customer_id?: string | null; name: string; phone?: string | null; id_hint?: string | null };

/**
 * One person, one pass. A customer is looked up by id (a parent who already has the app); a phone that already
 * belongs to a person of this nursery is the same person; otherwise a new person with a fresh pass.
 */
export async function upsertPerson(c: PoolClient, tenantId: string, p: PersonIn, country = 'EG'): Promise<any> {
  if (p.customer_id) {
    const had = await row<any>(c, `SELECT * FROM nursery_people WHERE tenant_id=$1 AND customer_id=$2`, [tenantId, p.customer_id]);
    if (had) return had;
    const cu = await row<any>(c, `SELECT id, name, phone FROM customers WHERE tenant_id=$1 AND id=$2`, [tenantId, p.customer_id]);
    if (!cu) throw errors.notFound('Customer');
    const byPhone = cu.phone ? await row<any>(c, `SELECT * FROM nursery_people WHERE tenant_id=$1 AND customer_id IS NULL AND phone=$2`, [tenantId, cu.phone]) : null;
    if (byPhone) return row(c, `UPDATE nursery_people SET customer_id=$3 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [tenantId, byPhone.id, cu.id]);
    return insertPerson(c, tenantId, { customer_id: cu.id, name: cu.name, phone: cu.phone, id_hint: p.id_hint ?? null });
  }
  const phones = p.phone ? phoneCandidates(p.phone, country) : [];
  if (phones.length) {
    const had = await row<any>(c, `SELECT * FROM nursery_people WHERE tenant_id=$1 AND phone = ANY($2::text[])`, [tenantId, phones]);
    if (had) return had;
  }
  return insertPerson(c, tenantId, { customer_id: null, name: p.name, phone: phones[0] ?? p.phone ?? null, id_hint: p.id_hint ?? null });
}

async function insertPerson(c: PoolClient, tenantId: string, p: { customer_id: string | null; name: string; phone: string | null; id_hint: string | null }): Promise<any> {
  const token = randomToken(18);
  const code = await freeCode(c, tenantId, 'P', 'nursery_people', 'pass_code');
  return row(c, `INSERT INTO nursery_people (tenant_id, customer_id, name, phone, id_hint, pass_code, pass_token_hash, pass_token_sealed) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [tenantId, p.customer_id, p.name, p.phone, p.id_hint, code, sha256(token), seal(token)]);
}

/** The pass link a person keeps on their phone. `rotate` (a lost phone) kills the old link and keeps the code. */
export async function passToken(c: PoolClient, tenantId: string, personId: string, rotate = false, mint = true): Promise<{ code: string; token: string | null }> {
  const p = await row<any>(c, `SELECT pass_code, pass_token_sealed FROM nursery_people WHERE tenant_id=$1 AND id=$2`, [tenantId, personId]);
  if (!p) throw errors.notFound('Person');
  if (!rotate) { try { return { code: p.pass_code, token: unseal(p.pass_token_sealed) }; } catch { if (!mint) return { code: p.pass_code, token: null }; /* a key that changed: mint below */ } }
  const token = randomToken(18);
  await c.query(`UPDATE nursery_people SET pass_token_hash=$3, pass_token_sealed=$4 WHERE tenant_id=$1 AND id=$2`, [tenantId, personId, sha256(token), seal(token)]);
  return { code: p.pass_code, token };
}

/** Puts a person on a child's list (or changes what they may do for that child). One payer per child. */
export async function linkPerson(c: PoolClient, ctx: NurseryCtx, childId: string, personId: string, o: { relation: string; is_payer?: boolean; can_pickup?: boolean; receives_updates?: boolean }): Promise<void> {
  if (o.is_payer) {
    const p = await row<any>(c, `SELECT customer_id FROM nursery_people WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, personId]);
    if (!p?.customer_id) throw errors.validation('A payer needs a phone account', 'اللي بيدفع لازم يكون ولي أمر برقم موبايل (عميل)');
    await c.query(`UPDATE nursery_child_people SET is_payer=false WHERE tenant_id=$1 AND child_id=$2 AND person_id<>$3`, [ctx.tenantId, childId, personId]);
  }
  await c.query(`INSERT INTO nursery_child_people (tenant_id, child_id, person_id, relation, is_payer, can_pickup, receives_updates) VALUES ($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT (tenant_id, child_id, person_id) DO UPDATE SET relation=$4, is_payer=$5, can_pickup=$6, receives_updates=$7`,
    [ctx.tenantId, childId, personId, o.relation, !!o.is_payer, o.can_pickup ?? true, o.receives_updates ?? true]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'nursery.person_linked', target: { type: 'nursery_child', id: childId }, after: { person_id: personId, ...o } });
}

export async function unlinkPerson(c: PoolClient, ctx: NurseryCtx, childId: string, personId: string): Promise<void> {
  const r = await row<any>(c, `DELETE FROM nursery_child_people WHERE tenant_id=$1 AND child_id=$2 AND person_id=$3 RETURNING relation, is_payer, can_pickup`, [ctx.tenantId, childId, personId]);
  if (!r) throw errors.notFound('Person on this child');
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'nursery.person_removed', target: { type: 'nursery_child', id: childId }, before: { person_id: personId, ...r } });
}

/** Everybody on a child's list, payer first, with what each may do. */
export async function childPeople(c: PoolClient, tenantId: string, childId: string): Promise<any[]> {
  return rows<any>(c, `SELECT p.id, p.customer_id, p.name, p.phone, p.photo_media_id, p.id_hint, p.pass_code, p.status, l.relation, l.is_payer, l.can_pickup, l.receives_updates
      FROM nursery_child_people l JOIN nursery_people p ON p.id=l.person_id AND p.tenant_id=l.tenant_id
     WHERE l.tenant_id=$1 AND l.child_id=$2 ORDER BY l.is_payer DESC, l.sort, p.name`, [tenantId, childId]);
}

export const RELATION_AR: Record<string, string> = { mother: 'الأم', father: 'الأب', grandparent: 'الجد / الجدة', sibling: 'أخ / أخت', relative: 'قريب', driver: 'السواق', nanny: 'المربية', other: 'آخر' };

/* ------------------------------------------------------------------ the child */

export type ChildIn = {
  name: string; nickname?: string | null; birthdate?: string | null; gender?: 'm' | 'f' | null; branch_id: string; room_id?: string | null;
  status?: 'waitlist' | 'enrolled'; program?: 'full' | 'half' | 'custom'; days?: number[]; starts_on?: string | null;
  allergies?: { name: string; severity: 'mild' | 'severe'; note?: string | null }[]; medical_notes?: string | null; diet?: string | null;
  blood_type?: string | null; doctor_name?: string | null; doctor_phone?: string | null; notes?: string | null;
};

export async function createChild(c: PoolClient, ctx: NurseryCtx, b: ChildIn): Promise<any> {
  if (b.room_id && (b.status || 'enrolled') === 'enrolled') await roomFits(c, ctx.tenantId, b.room_id, null);
  const code = await newChildCode(c, ctx.tenantId);
  const ch = await row<any>(c, `INSERT INTO nursery_children (tenant_id, code, name, nickname, birthdate, gender, branch_id, room_id, status, program, days, starts_on, allergies, medical_notes, diet, blood_type, doctor_name, doctor_phone, notes, created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) RETURNING *`,
    [ctx.tenantId, code, b.name, b.nickname ?? null, b.birthdate ?? null, b.gender ?? null, b.branch_id, b.room_id ?? null, b.status || 'enrolled', b.program || 'full',
     b.days ?? [0, 1, 2, 3, 4], b.starts_on ?? null, JSON.stringify(b.allergies || []), b.medical_notes ?? null, b.diet ?? null, b.blood_type ?? null, b.doctor_name ?? null, b.doctor_phone ?? null, b.notes ?? null, ctx.userId]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'nursery.child_created', target: { type: 'nursery_child', id: ch.id, label: `${ch.code} ${ch.name}` }, after: { status: ch.status, room_id: ch.room_id, program: ch.program } });
  return ch;
}

/** A room that is full refuses one more enrolled child — the capacity is the licence the nursery holds. */
export async function roomFits(c: PoolClient, tenantId: string, roomId: string, childId: string | null): Promise<void> {
  const r = await row<any>(c, `SELECT name, capacity, status, (SELECT count(*)::int FROM nursery_children k WHERE k.tenant_id=r.tenant_id AND k.room_id=r.id AND k.status='enrolled' AND k.id IS DISTINCT FROM $3) AS n
      FROM nursery_rooms r WHERE r.tenant_id=$1 AND r.id=$2 FOR UPDATE`, [tenantId, roomId, childId]);
  if (!r || r.status !== 'active') throw errors.notFound('Room');
  if (r.n >= r.capacity) throw errors.state('The room is full', `فصل «${r.name}» كامل (${r.capacity} طفل) — زوّد السعة أو حطّه على قائمة الانتظار`);
}

export async function updateChild(c: PoolClient, ctx: NurseryCtx, id: string, b: ChildIn & { status?: any }): Promise<any> {
  const cur = await row<any>(c, `SELECT * FROM nursery_children WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, id]);
  if (!cur) throw errors.notFound('Child');
  const status = b.status || cur.status;
  if (b.room_id && status === 'enrolled' && (b.room_id !== cur.room_id || cur.status !== 'enrolled')) await roomFits(c, ctx.tenantId, b.room_id, id);
  const ch = await row<any>(c, `UPDATE nursery_children SET name=$3, nickname=$4, birthdate=$5, gender=$6, branch_id=$7, room_id=$8, status=$9, program=$10, days=$11, starts_on=$12,
      allergies=$13, medical_notes=$14, diet=$15, blood_type=$16, doctor_name=$17, doctor_phone=$18, notes=$19 WHERE tenant_id=$1 AND id=$2 RETURNING *`,
    [ctx.tenantId, id, b.name, b.nickname ?? null, b.birthdate ?? null, b.gender ?? null, b.branch_id, b.room_id ?? null, status, b.program || cur.program, b.days ?? cur.days,
     b.starts_on ?? null, JSON.stringify(b.allergies ?? cur.allergies ?? []), b.medical_notes ?? null, b.diet ?? null, b.blood_type ?? null, b.doctor_name ?? null, b.doctor_phone ?? null, b.notes ?? null]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'nursery.child_updated', target: { type: 'nursery_child', id, label: `${ch.code} ${ch.name}` },
    before: { status: cur.status, room_id: cur.room_id, allergies: cur.allergies }, after: { status: ch.status, room_id: ch.room_id, allergies: ch.allergies } });
  return ch;
}

/** Leaving: withdrawn or graduated, on a day, with a reason. The file stays — history is the nursery's record. */
export async function leaveChild(c: PoolClient, ctx: NurseryCtx, id: string, how: 'withdrawn' | 'graduated', reason: string | null): Promise<any> {
  const on = localDay(ctx.timezone);
  const ch = await row<any>(c, `UPDATE nursery_children SET status=$3, left_on=$4, left_reason=$5 WHERE tenant_id=$1 AND id=$2 AND status IN ('enrolled','waitlist') RETURNING *`, [ctx.tenantId, id, how, on, reason]);
  if (!ch) throw errors.state('Not enrolled', 'الطفل مش مسجّل حاليًا');
  await c.query(`DELETE FROM nursery_bus_riders WHERE tenant_id=$1 AND child_id=$2`, [ctx.tenantId, id]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: `nursery.child_${how}`, target: { type: 'nursery_child', id, label: `${ch.code} ${ch.name}` }, reason });
  return ch;
}

/** A scan (K-… on the child card), a few letters of a name, or a guardian's phone → the children it could be. */
export async function findChildren(c: PoolClient, tenantId: string, q: string, country: string, opts: { status?: string[] } = {}): Promise<any[]> {
  const s = q.trim();
  if (!s) return [];
  const code = /^k-?\d{6}$/i.test(s) ? `K-${s.replace(/\D/g, '')}` : null;
  const digits = s.replace(/[^\d+]/g, '');
  const phones = digits.length >= 8 ? phoneCandidates(digits, country) : [];
  return rows<any>(c, `
    SELECT DISTINCT k.id, k.code, k.name, k.nickname, k.photo_media_id, k.status, k.allergies, r.name AS room
      FROM nursery_children k LEFT JOIN nursery_rooms r ON r.id=k.room_id AND r.tenant_id=k.tenant_id
      LEFT JOIN nursery_child_people l ON l.child_id=k.id AND l.tenant_id=k.tenant_id LEFT JOIN nursery_people p ON p.id=l.person_id AND p.tenant_id=l.tenant_id
     WHERE k.tenant_id=$1 AND k.status = ANY($5::text[])
       AND (($2::text IS NOT NULL AND k.code=$2) OR (cardinality($3::text[]) > 0 AND p.phone = ANY($3::text[]))
            OR ($2::text IS NULL AND cardinality($3::text[]) = 0 AND (k.name ILIKE $4 OR k.nickname ILIKE $4)))
     ORDER BY k.name LIMIT 20`, [tenantId, code, phones, `%${s.replace(/[%_\\]/g, (m) => '\\' + m)}%`, opts.status || ['enrolled']]);
}

/** Severe allergies first: they are the ones a gate officer and a teacher must not miss. */
export function allergyLine(allergies: any[]): string {
  return (allergies || []).slice().sort((a, b) => (a.severity === 'severe' ? -1 : 1) - (b.severity === 'severe' ? -1 : 1)).map((a) => a.name).join('، ');
}

/**
 * A parent who pays or uses the app is a customer of the nursery. Found by phone (one number, one person),
 * created with the next customer code otherwise. No welcome message: a nursery greets its families itself.
 */
export async function ensureCustomer(c: PoolClient, tenantId: string, name: string, phoneIn: string, country: string, userId: string | null): Promise<string> {
  const phones = phoneCandidates(phoneIn, country);
  const had = phones.length ? await row<any>(c, `SELECT id FROM customers WHERE tenant_id=$1 AND phone = ANY($2::text[]) LIMIT 1`, [tenantId, phones]) : null;
  if (had) return had.id;
  const code = `CUS-${String(await nextCounter(c, tenantId, 'customer')).padStart(6, '0')}`;
  const r = await row<any>(c, `INSERT INTO customers(tenant_id, code, name, phone, status, created_by, tags) VALUES ($1,$2,$3,$4,'active',$5,$6) RETURNING id`, [tenantId, code, name, phones[0] ?? phoneIn, userId, ['ولي أمر']]);
  return r!.id;
}
