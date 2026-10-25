import { PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { row, rows } from '../../platform/db';
import { errors } from '../../platform/errors';
import { auditIn } from '../../platform/audit';
import { NurseryCtx, localDay, timeText, hm } from './core';
import { appLink, tellFamily } from './notify';

/**
 * The day book: what a child ate, slept, did and felt, written by the room as it happens — one tap for one
 * child or for the whole table at once — and folded into the short report the family gets at the end of the day.
 * Photos ride on entries; a group photo is one file attached to every child in it, so each family sees it from
 * their own child and from nobody else's.
 */

export const MEAL_AR: Record<string, string> = { breakfast: 'الفطار', snack: 'السناك', lunch: 'الغدا', bottle: 'الرضعة', fruit: 'الفاكهة' };
export const AMOUNT_AR: Record<string, string> = { all: 'كله', most: 'أغلبه', half: 'نصه', little: 'شوية', none: 'ماكلش' };
export const TOILET_AR: Record<string, string> = { wet: 'حفاضة مبلولة', bm: 'حفاضة براز', potty: 'دخل الحمام', accident: 'حادثة صغيرة' };
export const MOOD_AR: Record<string, string> = { happy: 'مبسوط 😊', calm: 'هادي 🙂', tired: 'تعبان 😴', sad: 'زعلان 😢', cranky: 'متضايق 😣' };

export type EntryIn = {
  child_ids: string[]; kind: 'meal' | 'nap' | 'toilet' | 'mood' | 'activity' | 'health' | 'note' | 'photo';
  payload?: Record<string, any>; text?: string | null; media_ids?: string[]; for_parents?: boolean;
};

export async function addEntry(c: PoolClient, ctx: NurseryCtx, b: EntryIn): Promise<{ ids: string[]; group_id: string | null }> {
  const ids = [...new Set(b.child_ids)];
  if (!ids.length) throw errors.validation('Pick a child', 'اختار طفل واحد على الأقل');
  const kids = await rows<any>(c, `SELECT id FROM nursery_children WHERE tenant_id=$1 AND id = ANY($2::uuid[]) AND status='enrolled'`, [ctx.tenantId, ids]);
  if (kids.length !== ids.length) throw errors.notFound('Child');
  const media = [...new Set(b.media_ids || [])];
  if (media.length) {
    const ok = await row<any>(c, `SELECT count(*)::int AS n FROM media_assets WHERE tenant_id=$1 AND id = ANY($2::uuid[]) AND kind='nursery' AND status='active'`, [ctx.tenantId, media]);
    if (ok?.n !== media.length) throw errors.validation('Unknown photo', 'صورة مش معروفة — ارفعها تاني');
  }
  if (b.kind === 'photo' && !media.length) throw errors.validation('A photo entry needs a photo', 'ضيف صورة');
  const day = localDay(ctx.timezone);
  const group = ids.length > 1 ? randomUUID() : null;
  const out: string[] = [];
  for (const id of ids) {
    const r = await row<any>(c, `INSERT INTO nursery_entries (tenant_id, child_id, day, kind, payload, text, media_ids, group_id, for_parents, by_id, by_label)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`, [ctx.tenantId, id, day, b.kind, JSON.stringify(b.payload || {}), b.text ?? null, media, group, b.for_parents ?? true, ctx.userId, ctx.userLabel]);
    out.push(r!.id);
  }
  return { ids: out, group_id: group };
}

/** A wrong entry is taken back the same day by whoever wrote it (or a manager); it is hidden, not erased. */
export async function removeEntry(c: PoolClient, ctx: NurseryCtx, id: string, manager: boolean): Promise<void> {
  const e = await row<any>(c, `SELECT *, to_char(day, 'YYYY-MM-DD') AS dayk FROM nursery_entries WHERE tenant_id=$1 AND id=$2 AND deleted_at IS NULL FOR UPDATE`, [ctx.tenantId, id]);
  if (!e) throw errors.notFound('Entry');
  if (!manager && e.by_id !== ctx.userId) throw errors.forbidden('Only the author can remove it', 'اللي كتبها أو المدير بس يقدر يشيلها');
  if (!manager && e.dayk !== localDay(ctx.timezone)) throw errors.state('Only today', 'تقدر تشيل تسجيلات النهارده بس');
  await c.query(`UPDATE nursery_entries SET deleted_at=now(), deleted_by=$3 WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id, ctx.userLabel]);
  await auditIn(c, { tenantId: ctx.tenantId, actor: ctx.actor, action: 'nursery.entry_removed', target: { type: 'nursery_entry', id }, before: { kind: e.kind, child_id: e.child_id } });
}

/** A child's day, in order, as the room and the family see it. */
export async function dayTimeline(c: PoolClient, tenantId: string, childId: string, day: string, parents = false): Promise<any[]> {
  return rows<any>(c, `SELECT id, kind, payload, text, media_ids, at, by_label, group_id, for_parents FROM nursery_entries
     WHERE tenant_id=$1 AND child_id=$2 AND day=$3 AND deleted_at IS NULL ${parents ? 'AND for_parents' : ''} ORDER BY at`, [tenantId, childId, day]);
}

const minutesText = (m: number) => { const h = Math.floor(m / 60); const r = m % 60; return [h ? (h === 1 ? 'ساعة' : h === 2 ? 'ساعتين' : `${h} ساعات`) : '', r ? `${r} دقيقة` : ''].filter(Boolean).join(' و ') || 'دقايق'; };

/** The day folded into a few lines a parent reads in ten seconds. */
export function compile(entries: any[], tz: string, att?: any): { text: string; photos: number } {
  const lines: string[] = [];
  if (att?.in_at) lines.push(`🕗 وصل ${timeText(att.in_at, tz)}${att.out_at ? ` · اتسلّم ${timeText(att.out_at, tz)}` : ''}`);
  const meals = entries.filter((e) => e.kind === 'meal');
  if (meals.length) lines.push(`🍽 ${meals.map((e) => `${MEAL_AR[e.payload?.meal] || 'أكل'}: ${AMOUNT_AR[e.payload?.amount] || '—'}`).join(' · ')}`);
  const naps = entries.filter((e) => e.kind === 'nap' && e.payload?.from);
  if (naps.length) {
    const total = naps.reduce((n, e) => n + Math.max(0, hm(e.payload.to || e.payload.from) - hm(e.payload.from)), 0);
    lines.push(`😴 نام ${naps.map((e) => `من ${e.payload.from}${e.payload.to ? ` لـ ${e.payload.to}` : ''}`).join(' و ')}${total ? ` (${minutesText(total)})` : ''}`);
  }
  const toilet = entries.filter((e) => e.kind === 'toilet');
  if (toilet.length) {
    const by: Record<string, number> = {};
    for (const e of toilet) by[e.payload?.what || 'wet'] = (by[e.payload?.what || 'wet'] || 0) + 1;
    lines.push(`🚼 ${Object.entries(by).map(([k, n]) => `${TOILET_AR[k] || k}${n > 1 ? ` ×${n}` : ''}`).join(' · ')}`);
  }
  const mood = entries.filter((e) => e.kind === 'mood').pop();
  if (mood) lines.push(`💛 المزاج: ${MOOD_AR[mood.payload?.mood] || mood.payload?.mood || ''}`);
  const acts = entries.filter((e) => e.kind === 'activity');
  if (acts.length) lines.push(`🎨 ${acts.map((e) => e.payload?.title || e.text).filter(Boolean).join(' · ')}`);
  const health = entries.filter((e) => e.kind === 'health');
  for (const e of health) lines.push(`🌡 ${e.payload?.temp ? `حرارة ${e.payload.temp}° ` : ''}${e.text || ''}`.trim());
  const notes = entries.filter((e) => e.kind === 'note' && e.text);
  for (const e of notes) lines.push(`📝 ${e.text}`);
  const photos = new Set(entries.flatMap((e) => e.media_ids || [])).size;
  if (photos) lines.push(`📷 ${photos === 1 ? 'صورة' : photos === 2 ? 'صورتين' : `${photos} صور`} في التطبيق`);
  return { text: lines.join('\n') || 'يوم هادي 🌼', photos };
}

/**
 * Sends the day report for one child (by hand from the room, or by the clock). Once a day per child: a second
 * press says it already went, so a family never gets the same day twice.
 */
export async function sendReport(c: PoolClient, ctx: NurseryCtx, childId: string, day = localDay(ctx.timezone)): Promise<{ sent: number; already: boolean; body: string }> {
  const k = await row<any>(c, `SELECT id, name, nickname FROM nursery_children WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, childId]);
  if (!k) throw errors.notFound('Child');
  const had = await row<any>(c, `SELECT sent_at, body FROM nursery_day_reports WHERE tenant_id=$1 AND child_id=$2 AND day=$3 FOR UPDATE`, [ctx.tenantId, childId, day]);
  if (had?.sent_at) return { sent: 0, already: true, body: had.body };
  const att = await row<any>(c, `SELECT in_at, out_at FROM nursery_attendance WHERE tenant_id=$1 AND child_id=$2 AND day=$3`, [ctx.tenantId, childId, day]);
  const entries = await dayTimeline(c, ctx.tenantId, childId, day, true);
  const { text, photos } = compile(entries, ctx.timezone, att);
  const sent = await tellFamily(c, ctx.tenantId, childId, { event: 'nursery_day_report', vars: { child: k.nickname || k.name, report: text, photos: String(photos), link: await appLink(c, ctx.tenantId) }, dedupe: `nrep:${childId}:${day}` });
  // nothing went (no line, no phone): keep the text but not the mark, so it goes once WhatsApp is back
  await c.query(`INSERT INTO nursery_day_reports (tenant_id, child_id, day, body, sent_at, sent_by_label) VALUES ($1,$2,$3,$4,CASE WHEN $6 THEN now() END,$5)
    ON CONFLICT (tenant_id, child_id, day) DO UPDATE SET body=$4, sent_at=CASE WHEN $6 THEN now() END, sent_by_label=$5`, [ctx.tenantId, childId, day, text, ctx.userLabel, sent > 0]);
  return { sent, already: false, body: text };
}

/** The room on a tablet: who is in today, and a count of what has been written for each, to spot a child left out. */
export async function roomBoard(c: PoolClient, ctx: NurseryCtx, roomId: string | null, day = localDay(ctx.timezone)): Promise<any> {
  const kids = await rows<any>(c, `SELECT k.id, k.code, k.name, k.nickname, k.photo_media_id, k.allergies, k.diet, k.room_id, a.status AS att, a.in_at, a.out_at,
        (SELECT count(*)::int FROM nursery_entries e WHERE e.tenant_id=k.tenant_id AND e.child_id=k.id AND e.day=$3 AND e.deleted_at IS NULL) AS entries,
        (SELECT jsonb_agg(DISTINCT e.kind) FROM nursery_entries e WHERE e.tenant_id=k.tenant_id AND e.child_id=k.id AND e.day=$3 AND e.deleted_at IS NULL) AS kinds,
        (SELECT sent_at FROM nursery_day_reports d WHERE d.tenant_id=k.tenant_id AND d.child_id=k.id AND d.day=$3) AS report_sent_at
      FROM nursery_children k LEFT JOIN nursery_attendance a ON a.child_id=k.id AND a.tenant_id=k.tenant_id AND a.day=$3
     WHERE k.tenant_id=$1 AND k.status='enrolled' AND ($2::uuid IS NULL OR k.room_id=$2) ORDER BY (a.status='present' AND a.out_at IS NULL) DESC NULLS LAST, k.name`, [ctx.tenantId, roomId, day]);
  return { day, children: kids.map((k) => ({ ...k, here: k.att === 'present' && !k.out_at, kinds: k.kinds || [] })) };
}
