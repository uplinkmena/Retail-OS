import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { Actor, auditIn } from '../../platform/audit';
import { num } from '../inventory/service';
import { m2 } from '../pos/service';
import { completeSale, PosCtx, type PaymentIn } from '../pos/sales';
import { nextCounter } from '../catalog/service';
import { unitDef } from '../../catalog/units';
import { phoneCandidates } from '../messaging/render';
import { queueMessage, storeInfo, money } from '../messaging/service';
import { notify } from '../messaging/service';

/**
 * The vet clinic. A pet belongs to an owner (a customer); it takes a number in the day's queue, the doctor sees
 * it and writes what was found, prescribed and done; one invoice closes the visit with the medicines and vaccines
 * out of the stock. Every vaccine has a next date and the owner hears about it before it comes.
 */

export const SPECIES = ['cat', 'dog', 'bird', 'rabbit', 'turtle', 'hamster', 'horse', 'other'] as const;
export const VISIT_KINDS = ['consult', 'vaccine', 'grooming', 'followup', 'surgery', 'emergency'] as const;
export type VetSettings = { remind_days: number; reminders: boolean; followups: boolean; boarding_rate: number; seeded: boolean };
export const VET_DEFAULTS: VetSettings = { remind_days: 3, reminders: true, followups: true, boarding_rate: 150, seeded: false };
export const vetSettings = (s: any): VetSettings => ({ ...VET_DEFAULTS, ...(s?.vet || {}) });
export type VetCtx = { tenantId: string; actor: Actor; userId: string | null; userLabel: string; timezone: string; country: string };

export const localDay = (tz: string, d = new Date()) => d.toLocaleDateString('en-CA', { timeZone: tz });

/* ---------------------------------------------------------------- the shop's starting kit */

async function unitId(c: PoolClient, tenantId: string, code: string): Promise<string> {
  const u = unitDef(code)!;
  await c.query(`INSERT INTO units(tenant_id, code, name, name_en, symbol, kind, allows_decimal, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,90) ON CONFLICT (tenant_id, lower(code)) DO NOTHING`,
    [tenantId, u.code, u.ar, u.en, u.symbol, u.kind, u.decimal]);
  return (await row<any>(c, `SELECT id FROM units WHERE tenant_id=$1 AND lower(code)=lower($2)`, [tenantId, code]))!.id;
}
async function categoryId(c: PoolClient, tenantId: string, name: string): Promise<string> {
  const had = await row<any>(c, `SELECT id FROM categories WHERE tenant_id=$1 AND name=$2`, [tenantId, name]);
  if (had) return had.id;
  return (await row<any>(c, `INSERT INTO categories(tenant_id, name, sort) VALUES ($1,$2,90) RETURNING id`, [tenantId, name]))!.id;
}
/** A clinic service («كشف») or a stock item («تطعيم ثلاثي قطط»), found by name or made once. */
export async function catalogItem(c: PoolClient, tenantId: string, o: { name: string; kind: 'service' | 'product'; price: number; cost?: number; category: string }): Promise<string> {
  const had = await row<any>(c, `SELECT v.id FROM products p JOIN product_variants v ON v.product_id=p.id AND v.tenant_id=p.tenant_id WHERE p.tenant_id=$1 AND p.name=$2 AND p.status<>'archived' LIMIT 1`, [tenantId, o.name]);
  if (had) return had.id;
  const service = o.kind === 'service';
  // clock_timestamp: the starter services keep the order they were written in, which is the order they are used
  const p = await row<any>(c, `INSERT INTO products(tenant_id, kind, name, base_unit_id, category_id, track_inventory, status, created_at) VALUES ($1,$2,$3,$4,$5,$6,'active',clock_timestamp()) RETURNING id`,
    [tenantId, o.kind, o.name, await unitId(c, tenantId, service ? 'service' : 'piece'), await categoryId(c, tenantId, o.category), !service]);
  return (await row<any>(c, `INSERT INTO product_variants(tenant_id, product_id, price, cost, is_default) VALUES ($1,$2,$3,$4,true) RETURNING id`, [tenantId, p!.id, o.price, o.cost ?? 0]))!.id;
}

export const SERVICES_CATEGORY = 'خدمات العيادة';
const STARTER_SERVICES: [string, number][] = [['كشف', 200], ['متابعة', 100], ['كشف طوارئ', 350], ['حقنة', 50], ['جلسة محاليل', 150], ['قص ضوافر', 75],
  ['تنظيف ودان', 100], ['جرومينج قطط', 350], ['جرومينج كلاب', 500], ['تحليل دم شامل', 450], ['أشعة', 400], ['خياطة جرح', 250]];
const STARTER_VACCINES: { name: string; kind: 'vaccine' | 'deworm' | 'parasite'; species: string[]; every: number; price: number; cost: number }[] = [
  { name: 'الثلاثي (قطط)', kind: 'vaccine', species: ['cat'], every: 365, price: 450, cost: 260 },
  { name: 'السعار', kind: 'vaccine', species: ['cat', 'dog'], every: 365, price: 300, cost: 150 },
  { name: 'السباعي (كلاب)', kind: 'vaccine', species: ['dog'], every: 365, price: 550, cost: 320 },
  { name: 'الكحة (كلاب)', kind: 'vaccine', species: ['dog'], every: 365, price: 400, cost: 230 },
  { name: 'طارد ديدان', kind: 'deworm', species: [], every: 90, price: 120, cost: 45 },
  { name: 'علاج براغيث وقراد', kind: 'parasite', species: ['cat', 'dog'], every: 30, price: 180, cost: 90 },
];

/** The clinic opens ready: its usual services with prices, the usual vaccines as stock and as a schedule — once. */
export async function ensureSetup(c: PoolClient, tenantId: string, tenantSettings: any): Promise<VetSettings> {
  const s = vetSettings(tenantSettings);
  if (s.seeded) return s;
  const fresh = await row<any>(c, `SELECT settings->'vet' AS v FROM tenants WHERE id=$1 FOR UPDATE`, [tenantId]);
  if (fresh?.v?.seeded) return vetSettings({ vet: fresh.v });
  for (const [name, price] of STARTER_SERVICES) await catalogItem(c, tenantId, { name, kind: 'service', price, category: SERVICES_CATEGORY });
  if (!(await row<any>(c, `SELECT 1 FROM vet_vaccine_types WHERE tenant_id=$1 LIMIT 1`, [tenantId]))) {
    for (const [i, v] of STARTER_VACCINES.entries()) {
      const variant = await catalogItem(c, tenantId, { name: v.kind === 'vaccine' ? `تطعيم ${v.name}` : v.name, kind: 'product', price: v.price, cost: v.cost, category: 'تطعيمات وأدوية' });
      await c.query(`INSERT INTO vet_vaccine_types (tenant_id, name, kind, species, every_days, variant_id, sort) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [tenantId, v.name, v.kind, v.species, v.every, variant, i]);
    }
  }
  const out = { ...s, seeded: true };
  await c.query(`UPDATE tenants SET settings = jsonb_set(coalesce(settings,'{}'::jsonb), '{vet}', $2::jsonb, true) WHERE id=$1`, [tenantId, JSON.stringify(out)]);
  return out;
}

/* ---------------------------------------------------------------- owners and pets */

/** An owner is a customer, found by phone (one number, one person) or made with the next customer code. */
export async function ensureOwner(c: PoolClient, ctx: VetCtx, name: string, phoneIn: string): Promise<string> {
  const phones = phoneCandidates(phoneIn, ctx.country);
  const had = phones.length ? await row<any>(c, `SELECT id FROM customers WHERE tenant_id=$1 AND phone = ANY($2::text[]) LIMIT 1`, [ctx.tenantId, phones]) : null;
  if (had) return had.id;
  const code = `CUS-${String(await nextCounter(c, ctx.tenantId, 'customer')).padStart(6, '0')}`;
  return (await row<any>(c, `INSERT INTO customers(tenant_id, code, name, phone, status, created_by, tags) VALUES ($1,$2,$3,$4,'active',$5,$6) RETURNING id`,
    [ctx.tenantId, code, name, phones[0] ?? phoneIn, ctx.userId, ['صاحب حيوان']]))!.id;
}

export type PetIn = { name: string; species: string; breed?: string | null; sex?: string; birth_date?: string | null; color?: string | null; neutered?: boolean; microchip?: string | null; alerts?: string | null; notes?: string | null; weight_kg?: number | null };
export async function createPet(c: PoolClient, ctx: VetCtx, customerId: string, p: PetIn): Promise<any> {
  const owner = await row<any>(c, `SELECT id FROM customers WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, customerId]);
  if (!owner) throw errors.notFound('Owner');
  const code = `PET-${String(await nextCounter(c, ctx.tenantId, 'vet_pet')).padStart(5, '0')}`;
  const pet = await row<any>(c, `INSERT INTO vet_pets (tenant_id, code, customer_id, name, species, breed, sex, birth_date, color, neutered, microchip, alerts, notes, weight_kg, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
    [ctx.tenantId, code, customerId, p.name, p.species, p.breed ?? null, p.sex ?? 'unknown', p.birth_date ?? null, p.color ?? null, !!p.neutered, p.microchip ?? null, p.alerts ?? null, p.notes ?? null, p.weight_kg ?? null, ctx.userId]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'vet.pet_created', target: { type: 'vet_pet', id: pet!.id, label: `${pet!.code} ${pet!.name}` } });
  return pet;
}

/* ---------------------------------------------------------------- the day's queue */

/** A pet takes the next number of the day at the branch. Already waiting or inside? The same visit comes back. */
export async function checkIn(c: PoolClient, ctx: VetCtx, branchId: string, b: { pet_id: string; kind: string; complaint?: string | null; appointment_id?: string | null }): Promise<{ visit: any; again: boolean }> {
  const pet = await row<any>(c, `SELECT id, customer_id, status, name FROM vet_pets WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, b.pet_id]);
  if (!pet) throw errors.notFound('Pet');
  if (pet.status !== 'active') throw errors.state('Pet is not active', `${pet.name} مش في الملفات النشطة`);
  const open = await row<any>(c, `SELECT * FROM vet_visits WHERE tenant_id=$1 AND pet_id=$2 AND status IN ('waiting','in_room')`, [ctx.tenantId, b.pet_id]);
  if (open) return { visit: open, again: true };
  const day = localDay(ctx.timezone);
  await c.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`vetq:${ctx.tenantId}:${branchId}:${day}`]);
  const n = (await row<any>(c, `SELECT coalesce(max(queue_no),0)+1 AS n FROM vet_visits WHERE tenant_id=$1 AND branch_id=$2 AND day=$3`, [ctx.tenantId, branchId, day]))!.n;
  const code = `V-${String(await nextCounter(c, ctx.tenantId, 'vet_visit')).padStart(5, '0')}`;
  const v = await row<any>(c, `INSERT INTO vet_visits (tenant_id, code, branch_id, pet_id, customer_id, appointment_id, kind, queue_no, day, complaint, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`, [ctx.tenantId, code, branchId, pet.id, pet.customer_id, b.appointment_id ?? null, b.kind, n, day, b.complaint ?? null, ctx.userId]);
  if (b.appointment_id) await c.query(`UPDATE appointments SET status='arrived', arrived_at=coalesce(arrived_at, now()) WHERE tenant_id=$1 AND id=$2 AND status IN ('booked','confirmed')`, [ctx.tenantId, b.appointment_id]);
  return { visit: v, again: false };
}

export async function getVisit(c: PoolClient, tenantId: string, id: string): Promise<any> {
  const v = await row<any>(c, `SELECT * FROM vet_visits WHERE tenant_id=$1 AND id=$2`, [tenantId, id]);
  if (!v) throw errors.notFound('Visit');
  return v;
}

/** The doctor calls the pet in. */
export async function startVisit(c: PoolClient, ctx: VetCtx, id: string): Promise<any> {
  const v = await row<any>(c, `UPDATE vet_visits SET status='in_room', started_at=coalesce(started_at, now()), vet_id=coalesce(vet_id, $3), vet_label=coalesce(vet_label, $4)
      WHERE tenant_id=$1 AND id=$2 AND status IN ('waiting','in_room') RETURNING *`, [ctx.tenantId, id, ctx.userId, ctx.userLabel]);
  if (!v) throw errors.state('Visit is closed', 'الزيارة دي اتقفلت');
  if (v.appointment_id) await c.query(`UPDATE appointments SET status='in_progress', started_at=coalesce(started_at, now()) WHERE tenant_id=$1 AND id=$2 AND status IN ('booked','confirmed','arrived')`, [ctx.tenantId, v.appointment_id]);
  return v;
}

export type RxLine = { name: string; dose?: string | null; times?: string | null; days?: number | null; notes?: string | null };
export type ItemIn = { variant_id: string; qty: number; unit_price?: number | null };
/** What is billed, priced from the catalogue now; a changed price is kept and judged at checkout. */
export async function priceItems(c: PoolClient, tenantId: string, items: ItemIn[]): Promise<any[]> {
  if (!items.length) return [];
  const vs = await rows<any>(c, `SELECT v.id, v.price, p.name, p.kind, p.track_inventory FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id WHERE v.tenant_id=$1 AND v.id = ANY($2::uuid[])`,
    [tenantId, items.map((i) => i.variant_id)]);
  const by = new Map(vs.map((v) => [v.id, v]));
  return items.map((i) => {
    const v = by.get(i.variant_id);
    if (!v) throw errors.notFound('Item');
    const price = i.unit_price != null && i.unit_price >= 0 ? m2(i.unit_price) : num(v.price);
    return { variant_id: v.id, name: v.name, kind: v.kind, qty: Math.max(0.001, num(i.qty)), unit_price: price, list_price: num(v.price), stock: !!v.track_inventory };
  });
}
const itemsTotal = (items: any[]) => m2(items.reduce((s, i) => s + num(i.qty) * num(i.unit_price), 0));

export type ExamIn = { complaint?: string | null; weight_kg?: number | null; temp_c?: number | null; heart_rate?: number | null; findings?: string | null; diagnosis?: string | null; notes?: string | null;
  rx?: RxLine[]; items?: ItemIn[]; next_visit_on?: string | null; next_visit_note?: string | null; kind?: string };
/** The exam as the doctor writes it — saved as many times as they like until the visit is closed. */
export async function saveVisit(c: PoolClient, ctx: VetCtx, id: string, b: ExamIn): Promise<any> {
  const v = await getVisit(c, ctx.tenantId, id);
  if (!['waiting', 'in_room'].includes(v.status)) throw errors.state('Visit is closed', 'الزيارة دي اتقفلت');
  const items = b.items ? await priceItems(c, ctx.tenantId, b.items) : v.items;
  const out = await row<any>(c, `UPDATE vet_visits SET complaint=$3, weight_kg=$4, temp_c=$5, heart_rate=$6, findings=$7, diagnosis=$8, notes=$9, rx=$10, items=$11, total=$12, next_visit_on=$13, next_visit_note=$14, kind=$15
      WHERE tenant_id=$1 AND id=$2 RETURNING *`,
    [ctx.tenantId, id, pick(b.complaint, v.complaint), pick(b.weight_kg, v.weight_kg), pick(b.temp_c, v.temp_c), pick(b.heart_rate, v.heart_rate), pick(b.findings, v.findings), pick(b.diagnosis, v.diagnosis),
      pick(b.notes, v.notes), JSON.stringify(b.rx ?? v.rx), JSON.stringify(items), itemsTotal(items), pick(b.next_visit_on, v.next_visit_on), pick(b.next_visit_note, v.next_visit_note), b.kind ?? v.kind]);
  if (b.weight_kg != null) await c.query(`UPDATE vet_pets SET weight_kg=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, v.pet_id, b.weight_kg]);
  return out;
}
const pick = <T>(a: T | undefined, b: T) => (a === undefined ? b : a);

/* ---------------------------------------------------------------- vaccines */

const addDays = (day: string, n: number) => { const [y, m, d] = day.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };

/**
 * A vaccine given (or written down from another clinic). The next date comes from the schedule unless the doctor
 * sets it — a kitten's second dose is weeks, not a year. Given in a visit, its vial goes on that visit's bill.
 */
export async function giveVaccine(c: PoolClient, ctx: VetCtx, petId: string, b: { type_id: string; visit_id?: string | null; given_on?: string | null; next_due_on?: string | null; batch_no?: string | null; elsewhere?: boolean; notes?: string | null }): Promise<any> {
  const type = await row<any>(c, `SELECT * FROM vet_vaccine_types WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, b.type_id]);
  if (!type) throw errors.notFound('Vaccine');
  const pet = await row<any>(c, `SELECT id FROM vet_pets WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, petId]);
  if (!pet) throw errors.notFound('Pet');
  let visit: any = null;
  if (b.visit_id) {
    visit = await getVisit(c, ctx.tenantId, b.visit_id);
    if (visit.pet_id !== petId) throw errors.validation('Another pet', 'الزيارة دي لحيوان تاني');
    if (!['waiting', 'in_room'].includes(visit.status)) throw errors.state('Visit is closed', 'الزيارة دي اتقفلت');
  }
  const given = b.given_on ?? localDay(ctx.timezone);
  const next = b.next_due_on === undefined ? addDays(given, type.every_days) : b.next_due_on;
  const v = await row<any>(c, `INSERT INTO vet_vaccinations (tenant_id, pet_id, type_id, name, kind, given_on, next_due_on, visit_id, elsewhere, batch_no, given_by, notes)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [ctx.tenantId, petId, type.id, type.name, type.kind, given, next, visit?.id ?? null, !!b.elsewhere, b.batch_no ?? null, b.elsewhere ? null : ctx.userLabel, b.notes ?? null]);
  if (visit && type.variant_id && !b.elsewhere) {
    const items = [...(visit.items || []), ...(await priceItems(c, ctx.tenantId, [{ variant_id: type.variant_id, qty: 1 }])).map((i) => ({ ...i, vaccination_id: v!.id }))];
    await c.query(`UPDATE vet_visits SET items=$3, total=$4 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, visit.id, JSON.stringify(items), itemsTotal(items)]);
  }
  return v;
}
/** A vaccine written by mistake: struck through, and off the bill if the visit is still open. */
export async function voidVaccination(c: PoolClient, ctx: VetCtx, id: string): Promise<void> {
  const v = await row<any>(c, `UPDATE vet_vaccinations SET status='void' WHERE tenant_id=$1 AND id=$2 AND status='given' RETURNING *`, [ctx.tenantId, id]);
  if (!v) throw errors.notFound('Vaccine');
  if (v.visit_id) {
    const visit = await row<any>(c, `SELECT id, items, status FROM vet_visits WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, v.visit_id]);
    if (visit && ['waiting', 'in_room'].includes(visit.status)) {
      const items = (visit.items || []).filter((i: any) => i.vaccination_id !== v.id);
      await c.query(`UPDATE vet_visits SET items=$3, total=$4 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, visit.id, JSON.stringify(items), itemsTotal(items)]);
    }
  }
}

/** Each pet's latest dose of each vaccine whose next date falls within `days` (or has passed) — what to remind. */
export async function dueVaccines(c: PoolClient, tenantId: string, today: string, days: number, petId?: string | null): Promise<any[]> {
  return rows<any>(c, `SELECT * FROM (
        SELECT DISTINCT ON (x.pet_id, coalesce(x.type_id::text, x.name)) x.id, x.pet_id, x.type_id, x.name, x.kind, to_char(x.given_on,'YYYY-MM-DD') AS given_on, to_char(x.next_due_on,'YYYY-MM-DD') AS next_due_on,
               x.reminded_at, p.name AS pet_name, p.species, p.photo_media_id, p.customer_id, cu.name AS owner_name, cu.phone AS owner_phone, (x.next_due_on - $2::date) AS days_left
          FROM vet_vaccinations x JOIN vet_pets p ON p.id=x.pet_id AND p.tenant_id=x.tenant_id AND p.status='active'
          LEFT JOIN customers cu ON cu.id=p.customer_id AND cu.tenant_id=p.tenant_id
         WHERE x.tenant_id=$1 AND x.status='given' AND ($4::uuid IS NULL OR x.pet_id=$4)
         ORDER BY x.pet_id, coalesce(x.type_id::text, x.name), x.given_on DESC, x.created_at DESC) d
      WHERE d.next_due_on IS NOT NULL AND d.next_due_on::date <= $2::date + $3::int ORDER BY d.next_due_on, d.pet_name`, [tenantId, today, days, petId ?? null]);
}

/* ---------------------------------------------------------------- closing a visit */

/** The visit ends: one invoice for what was done and used (the medicines and vaccines leave the stock), the pet's file updated. */
export async function checkout(c: PoolClient, ctx: VetCtx, pos: PosCtx | null, id: string, payments: PaymentIn[]): Promise<{ visit: any; sale: any | null }> {
  const v = await getVisit(c, ctx.tenantId, id);
  if (!['waiting', 'in_room'].includes(v.status)) throw errors.state('Visit is closed', 'الزيارة دي اتقفلت');
  const items = (v.items || []) as any[];
  let sale: any = null;
  if (items.length && items.some((i) => num(i.unit_price) > 0)) {
    if (!pos) throw errors.validation('Pick a till', 'اختار الخزنة عشان تحصّل');
    const pet = await row<any>(c, `SELECT name FROM vet_pets WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, v.pet_id]);
    sale = await completeSale(c, pos, { lines: items.map((i) => ({ variant_id: i.variant_id, qty: num(i.qty), unit_price: num(i.unit_price) !== num(i.list_price) ? num(i.unit_price) : null, note: i.vaccination_id ? `${pet?.name}` : null })),
      customer_id: v.customer_id, payments, note: `${v.code} · ${pet?.name ?? ''}` } as any);
  }
  const done = await row<any>(c, `UPDATE vet_visits SET status='done', finished_at=now(), started_at=coalesce(started_at, now()), sale_id=$3, total=$4, vet_id=coalesce(vet_id,$5), vet_label=coalesce(vet_label,$6)
      WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, sale?.id ?? null, sale ? num(sale.total) : itemsTotal(items), ctx.userId, ctx.userLabel]);
  await c.query(`UPDATE vet_pets SET last_visit_at=now(), weight_kg=coalesce($3, weight_kg) WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, v.pet_id, v.weight_kg]);
  if (v.appointment_id) await c.query(`UPDATE appointments SET status='done', done_at=now(), sale_id=coalesce(sale_id,$3) WHERE tenant_id=$1 AND id=$2 AND status NOT IN ('done','cancelled')`, [ctx.tenantId, v.appointment_id, sale?.id ?? null]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'vet.visit_done', target: { type: 'vet_visit', id, label: v.code }, after: { total: num(done!.total), sale: sale?.code ?? null } });
  return { visit: done, sale };
}

export async function cancelVisit(c: PoolClient, ctx: VetCtx, id: string): Promise<void> {
  const v = await row<any>(c, `UPDATE vet_visits SET status='cancelled', finished_at=now() WHERE tenant_id=$1 AND id=$2 AND status IN ('waiting','in_room') RETURNING id, code`, [ctx.tenantId, id]);
  if (!v) throw errors.state('Visit is closed', 'الزيارة دي اتقفلت');
  // a vaccine written in a visit that never happened was never given
  await c.query(`UPDATE vet_vaccinations SET status='void' WHERE tenant_id=$1 AND visit_id=$2 AND status='given'`, [ctx.tenantId, id]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'vet.visit_cancelled', target: { type: 'vet_visit', id, label: v.code } });
}

/* ---------------------------------------------------------------- boarding */

const nightsBetween = (from: string, to: string) => Math.max(1, Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000));

export async function createStay(c: PoolClient, ctx: VetCtx, branchId: string, b: { pet_id: string; from_on: string; to_on: string; rate?: number | null; cage?: string | null; food?: string | null; meds?: string | null; notes?: string | null; check_in?: boolean }, settings: VetSettings): Promise<any> {
  const pet = await row<any>(c, `SELECT id, customer_id FROM vet_pets WHERE tenant_id=$1 AND id=$2 AND status='active'`, [ctx.tenantId, b.pet_id]);
  if (!pet) throw errors.notFound('Pet');
  if (b.to_on < b.from_on) throw errors.validation('Ends before it starts', 'يوم الخروج قبل يوم الدخول');
  const clash = await row<any>(c, `SELECT code FROM vet_stays WHERE tenant_id=$1 AND pet_id=$2 AND status IN ('booked','in') AND from_on <= $4::date AND to_on >= $3::date LIMIT 1`, [ctx.tenantId, b.pet_id, b.from_on, b.to_on]);
  if (clash) throw errors.conflict(`Already booked (${clash.code})`, `محجوزله استضافة في نفس الأيام (${clash.code})`);
  const code = `S-${String(await nextCounter(c, ctx.tenantId, 'vet_stay')).padStart(5, '0')}`;
  return row<any>(c, `INSERT INTO vet_stays (tenant_id, code, branch_id, pet_id, customer_id, from_on, to_on, rate, cage, food, meds, notes, status, checked_in_at, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
    [ctx.tenantId, code, branchId, pet.id, pet.customer_id, b.from_on, b.to_on, b.rate ?? settings.boarding_rate, b.cage ?? null, b.food ?? null, b.meds ?? null, b.notes ?? null,
      b.check_in ? 'in' : 'booked', b.check_in ? new Date() : null, ctx.userId]);
}
export async function stayIn(c: PoolClient, ctx: VetCtx, id: string): Promise<any> {
  const s = await row<any>(c, `UPDATE vet_stays SET status='in', checked_in_at=now() WHERE tenant_id=$1 AND id=$2 AND status='booked' RETURNING *`, [ctx.tenantId, id]);
  if (!s) throw errors.state('Not booked', 'الاستضافة دي مش مستنية دخول');
  return s;
}
/** Out: the nights actually stayed (at least one) at the agreed rate, on one invoice. */
export async function stayOut(c: PoolClient, ctx: VetCtx, pos: PosCtx, id: string, payments: PaymentIn[]): Promise<{ stay: any; sale: any }> {
  const s = await row<any>(c, `SELECT st.*, p.name AS pet_name FROM vet_stays st JOIN vet_pets p ON p.id=st.pet_id AND p.tenant_id=st.tenant_id WHERE st.tenant_id=$1 AND st.id=$2`, [ctx.tenantId, id]);
  if (!s || s.status !== 'in') throw errors.state('Not in', 'الحيوان ده مش في الاستضافة دلوقتي');
  const today = localDay(ctx.timezone);
  const fromDay = s.checked_in_at ? localDay(ctx.timezone, new Date(s.checked_in_at)) : String(s.from_on instanceof Date ? s.from_on.toISOString().slice(0, 10) : s.from_on);
  const nights = nightsBetween(fromDay, today);
  const variant = await catalogItem(c, ctx.tenantId, { name: 'استضافة (ليلة)', kind: 'service', price: num(s.rate), category: SERVICES_CATEGORY });
  const sale = await completeSale(c, { ...pos, pos: { ...pos.pos, price_override: true }, can: (p: string) => (p === 'pos.price_override' ? true : pos.can(p)) } as any,
    { lines: [{ variant_id: variant, qty: nights, unit_price: num(s.rate), note: `${s.pet_name} — ${s.code}` }], customer_id: s.customer_id, payments, note: s.code } as any);
  const out = await row<any>(c, `UPDATE vet_stays SET status='out', checked_out_at=now(), nights=$3, total=$4, sale_id=$5 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [ctx.tenantId, id, nights, num(sale.total), sale.id]);
  return { stay: out, sale };
}

/* ---------------------------------------------------------------- the owner's WhatsApp */

export async function tellOwner(c: PoolClient, ctx: { tenantId: string }, event: string, o: { customer_id: string; pet: string; key: string; vars?: Record<string, string> }): Promise<boolean> {
  const store = await storeInfo(c, ctx.tenantId);
  if (!store?.whatsapp) return false;
  const cu = await row<any>(c, `SELECT name FROM customers WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, o.customer_id]);
  const r = await queueMessage(c, ctx.tenantId, {
    event, customerId: o.customer_id, phone: null, label: cu?.name ?? null,
    vars: { customer: cu?.name ?? '', pet: o.pet, ...(o.vars || {}) },
    docType: 'vet_pet', docId: null, docCode: null, dedupeKey: `${event}:${o.key}`,
  } as any, store).catch(() => ({ ok: false }));
  return !!(r as any).ok;
}
export const moneyText = money;
export { notify };
