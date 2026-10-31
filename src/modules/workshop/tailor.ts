import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor, auditIn } from '../../platform/audit';
import { num } from '../inventory/service';

/**
 * The tailor's side of the job engine: the people a customer has things made for, and every time each of them was
 * measured. The newest set is the one in use; the older ones stay, so «الصدر زاد 2 سم عن آخر مرة» can be said.
 * Sizes are centimetres. No import from core.ts — core imports this.
 */

/** The measurements, in the order the card numbers them. */
export const MEASURES: { key: string; ar: string }[] = [
  { key: 'neck', ar: 'الرقبة' }, { key: 'shoulder', ar: 'الكتف' }, { key: 'chest', ar: 'الصدر' }, { key: 'waist', ar: 'الوسط' }, { key: 'hips', ar: 'الحوض' },
  { key: 'sleeve', ar: 'طول الكم' }, { key: 'length', ar: 'الطول' }, { key: 'rise', ar: 'الدور' }, { key: 'thigh', ar: 'الفخذ' }, { key: 'trouser_length', ar: 'طول البنطلون' }, { key: 'bottom', ar: 'الأسفل' },
];
const KEYS = new Set(MEASURES.map((m) => m.key));
export type Sizes = Record<string, number>;
export type TlCtx = { tenantId: string; actor: Actor; userId: string | null; userLabel: string };

/** Only known measurements, only sensible numbers (5–300 cm), one decimal. Anything else is dropped, not guessed. */
export function cleanSizes(input: any): Sizes {
  const out: Sizes = {};
  for (const [k, v] of Object.entries(input && typeof input === 'object' ? input : {})) {
    const n = Math.round(Number(v) * 10) / 10;
    if (KEYS.has(k) && Number.isFinite(n) && n >= 5 && n <= 300) out[k] = n;
  }
  return out;
}
const same = (a: Sizes, b: Sizes) => { const ka = Object.keys(a).sort(), kb = Object.keys(b).sort(); return ka.length === kb.length && ka.every((k, i) => k === kb[i] && a[k] === b[k]); };
const parsed = (m: any) => (m ? { sizes: m.sizes as Sizes, at: m.at, by_label: m.by_label } : null);

/** What changed between two sets: {chest: +2, waist: -1.5} — the numbers the tailor wants to be told about. */
export function sizeDiff(now: Sizes, before: Sizes | null): Record<string, number> {
  const d: Record<string, number> = {};
  if (!before) return d;
  for (const k of Object.keys(now)) if (before[k] != null && now[k] !== before[k]) d[k] = Math.round((now[k] - before[k]) * 10) / 10;
  return d;
}

export async function listProfiles(c: PoolClient, tenantId: string, customerId: string): Promise<any[]> {
  const ps = await rows<any>(c, `SELECT id, customer_id, person, gender, notes, status, created_at FROM tl_profiles WHERE tenant_id=$1 AND customer_id=$2 AND status='active' ORDER BY created_at`, [tenantId, customerId]);
  const out = [];
  for (const p of ps) {
    const ms = await rows<any>(c, `SELECT sizes, at, by_label FROM tl_measures WHERE tenant_id=$1 AND profile_id=$2 ORDER BY at DESC, id DESC LIMIT 2`, [tenantId, p.id]);
    const n = await row<any>(c, `SELECT count(*)::int AS n FROM tl_measures WHERE tenant_id=$1 AND profile_id=$2`, [tenantId, p.id]);
    out.push({ ...p, latest: parsed(ms[0]), previous: parsed(ms[1]), times: n?.n ?? 0, diff: ms[0] ? sizeDiff(ms[0].sizes, ms[1]?.sizes ?? null) : {} });
  }
  return out;
}
export async function profileHistory(c: PoolClient, tenantId: string, profileId: string): Promise<any[]> {
  return rows<any>(c, `SELECT m.sizes, m.at, m.by_label, j.code AS job_code FROM tl_measures m LEFT JOIN ws_jobs j ON j.id=m.job_id AND j.tenant_id=m.tenant_id WHERE m.tenant_id=$1 AND m.profile_id=$2 ORDER BY m.at DESC, m.id DESC LIMIT 30`, [tenantId, profileId]);
}

export async function createProfile(c: PoolClient, ctx: TlCtx, b: { customer_id: string; person: string; gender?: 'male' | 'female' | 'child'; notes?: string | null }): Promise<any> {
  if (!(await row(c, `SELECT 1 FROM customers WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, b.customer_id]))) throw errors.notFound('Customer');
  const person = b.person.trim();
  const had = await row<any>(c, `SELECT id FROM tl_profiles WHERE tenant_id=$1 AND customer_id=$2 AND status='active' AND lower(person)=lower($3)`, [ctx.tenantId, b.customer_id, person]);
  if (had) return row<any>(c, `SELECT * FROM tl_profiles WHERE id=$1`, [had.id]);
  const p = await row<any>(c, `INSERT INTO tl_profiles (tenant_id, customer_id, person, gender, notes) VALUES ($1,$2,$3,$4,$5) RETURNING *`, [ctx.tenantId, b.customer_id, person, b.gender || 'male', b.notes ?? null]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'tailor.profile_created', target: { type: 'tl_profile', id: p!.id, label: person } });
  return p;
}
export async function updateProfile(c: PoolClient, ctx: TlCtx, id: string, b: { person?: string; gender?: 'male' | 'female' | 'child'; notes?: string | null; status?: 'active' | 'archived' }): Promise<any> {
  const p = await row<any>(c, `UPDATE tl_profiles SET person=coalesce($3, person), gender=coalesce($4, gender), notes=CASE WHEN $5::boolean THEN $6 ELSE notes END, status=coalesce($7, status) WHERE tenant_id=$1 AND id=$2 RETURNING *`,
    [ctx.tenantId, id, b.person?.trim() || null, b.gender ?? null, b.notes !== undefined, b.notes ?? null, b.status ?? null]);
  if (!p) throw errors.notFound('Person');
  return p;
}

/** A new set of sizes — written only when it differs from the newest, so saving the same card twice leaves one row. */
export async function saveSizes(c: PoolClient, ctx: TlCtx, profileId: string, input: any, jobId?: string | null): Promise<boolean> {
  const sizes = cleanSizes(input);
  if (!Object.keys(sizes).length) return false;
  const p = await row<any>(c, `SELECT id FROM tl_profiles WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [ctx.tenantId, profileId]);
  if (!p) throw errors.notFound('Person');
  const last = await row<any>(c, `SELECT sizes FROM tl_measures WHERE tenant_id=$1 AND profile_id=$2 ORDER BY at DESC, id DESC LIMIT 1`, [ctx.tenantId, profileId]);
  // an order that measures only some points keeps the rest of the newest set, so the card never loses a number it did not touch
  const merged = { ...(last?.sizes || {}), ...sizes };
  if (last && same(last.sizes, merged)) return false;
  await c.query(`INSERT INTO tl_measures (tenant_id, profile_id, sizes, job_id, by_label) VALUES ($1,$2,$3,$4,$5)`, [ctx.tenantId, profileId, JSON.stringify(merged), jobId ?? null, ctx.userLabel]);
  return true;
}

/** The profile an order line points at: the one named, or — for a person not on file yet — a new one under that customer. */
export async function profileFor(c: PoolClient, ctx: TlCtx, customerId: string | null, spec: any): Promise<string | null> {
  if (!customerId) return null;
  if (spec?.profile_id) {
    const p = await row<any>(c, `SELECT id FROM tl_profiles WHERE tenant_id=$1 AND id=$2 AND customer_id=$3`, [ctx.tenantId, spec.profile_id, customerId]);
    if (p) return p.id;
  }
  const person = String(spec?.person || '').trim();
  if (person.length < 2) return null;
  return (await createProfile(c, ctx, { customer_id: customerId, person, gender: spec?.gender })).id;
}

export const sizesOut = (s: any): Sizes => Object.fromEntries(Object.entries(s || {}).map(([k, v]) => [k, num(v as any)]));
