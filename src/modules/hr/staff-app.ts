import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { asPlatform, row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { sha256 } from '../../platform/crypto';
import { hit } from '../../platform/redis';
import { fromInternet } from '../../platform/auth';
import { IMAGE_TYPES, MAX_IMAGE_BYTES } from '../../platform/media';
import { num } from '../inventory/service';
import { type HrCtx, LEAVE_KINDS, atShop, hrSettings, leaveBalance, loadEmployee, pinMatches, punch, requestLeave, setPin, sheet, totals } from './core';
import { clientIp, insertMedia, pinFailed, pinLocked, savePhoto } from './routes';

/**
 * The employee's own page on their phone, opened from the personal link the shop sent them (/e/<link>): their PIN to clock in
 * or out — at the shop only (its place or its network, as the shop chose), with a selfie when the shop asks for photos — this
 * month's days, and leave asked for. The link names one person of one shop; nothing else is reachable through it.
 */
type Who = { tenantId: string; timezone: string; store: string; employee: any; modules: boolean };
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

async function who(req: FastifyRequest): Promise<Who> {
  const token = String(req.headers['x-staff-link'] || '');
  if (!(await hit(`rl:staffapp:${clientIp(req)}`, 120, 60))) throw errors.rateLimited();
  if (token.length < 20 || token.length > 64) throw errors.unauthorized('Link');
  const r = await asPlatform((c) => row<any>(c, `SELECT e.id, e.tenant_id, t.timezone, t.name AS store, t.status,
        EXISTS (SELECT 1 FROM tenant_modules m WHERE m.tenant_id=t.id AND m.module='hr' AND m.enabled) AS hr_on
      FROM hr_employees e JOIN tenants t ON t.id=e.tenant_id WHERE e.link_hash=$1 AND e.status='active'`, [sha256(token)]));
  if (!r || r.status !== 'active' || !r.hr_on) throw errors.unauthorized('Link');
  const employee = await withTenant(r.tenant_id, (c) => loadEmployee(c, r.tenant_id, r.id));
  return { tenantId: r.tenant_id, timezone: r.timezone, store: r.store, employee, modules: r.hr_on };
}
const ctxOf = (w: Who, req: FastifyRequest): HrCtx => ({ tenantId: w.tenantId, actor: { type: 'user', id: null, label: `${w.employee.name} (موبايل)`, ip: req.ip, ua: String(req.headers['user-agent'] || '') }, userId: null, userLabel: w.employee.name, timezone: w.timezone });

export async function staffAppRoutes(app: FastifyInstance) {
  app.addContentTypeParser(IMAGE_TYPES, { parseAs: 'buffer', bodyLimit: MAX_IMAGE_BYTES }, (_req, body, done) => done(null, body));

  app.get('/me', async (req) => {
    const w = await who(req);
    return withTenant(w.tenantId, async (c) => {
      const s = await hrSettings(c, w.tenantId);
      const e = w.employee;
      const d = await row<any>(c, `SELECT to_char(hr_work_day(now(), $1, $2::time, $3::time), 'YYYY-MM-DD') AS d`, [w.timezone, e.shift_start, e.shift_end]);
      const m = d!.d.slice(0, 7);
      const last = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate();
      const sh = await sheet(c, w.tenantId, w.timezone, { from: `${m}-01`, to: `${m}-${String(last).padStart(2, '0')}`, employee_ids: [e.id] });
      const days = sh.people[0]?.days || [];
      const todayRow = days.find((x: any) => x.day === d!.d) || null;
      const branch = await row<any>(c, `SELECT name, location FROM branches WHERE tenant_id=$1 AND id=$2`, [w.tenantId, e.branch_id]);
      const bal = await leaveBalance(c, w.tenantId, e, Number(d!.d.slice(0, 4)));
      const leaves = await rows<any>(c, `SELECT code, kind, to_char(from_day,'YYYY-MM-DD') AS from_day, to_char(to_day,'YYYY-MM-DD') AS to_day, days, status, decision_note FROM hr_leaves
          WHERE tenant_id=$1 AND employee_id=$2 ORDER BY created_at DESC LIMIT 10`, [w.tenantId, e.id]);
      const adv = await row<any>(c, `SELECT coalesce(sum(remaining),0) AS s, count(*)::int AS n FROM hr_advances WHERE tenant_id=$1 AND employee_id=$2 AND status='open'`, [w.tenantId, e.id]);
      return {
        store: w.store, name: e.name, code: e.code, job: e.job, branch: branch?.name, shift_start: String(e.shift_start).slice(0, 5), shift_end: String(e.shift_end).slice(0, 5),
        has_pin: !!e.pin_lookup, phone_punch: s.phone_punch && e.phone_punch, phone_check: s.phone_check, photo_on_punch: s.photo_on_punch, place_set: !!branch?.location?.lat,
        today: todayRow ? { day: todayRow.day, status: todayRow.status, first_in: todayRow.first_in_hm, last_out: todayRow.last_out_hm, late_min: todayRow.late_min, worked_min: todayRow.worked_min,
          punches: todayRow.punches.map((p: any) => ({ kind: p.kind, at: p.at, source: p.source })) } : null,
        month: { month: m, totals: totals(days), days: days.map((x: any) => ({ day: x.day, status: x.status, first_in: x.first_in_hm, last_out: x.last_out_hm, late_min: x.late_min, worked_min: x.worked_min, leave: x.leave, holiday: x.holiday })) },
        balance: bal, leaves: leaves.map((l) => ({ ...l, days: num(l.days) })), advances: { count: adv!.n, remaining: num(adv!.s) },
      };
    });
  });
  /** The first time, the person chooses their own PIN here (a manager can always reset it). */
  app.post('/pin', async (req) => {
    const w = await who(req);
    const b = z.object({ pin: z.string().trim().regex(/^\d{4,6}$/), old: z.string().trim().max(6).nullish() }).parse(req.body);
    const key = `hrpin:link:${w.employee.id}`;
    if (await pinLocked(key)) throw errors.locked(1);
    return withTenant(w.tenantId, async (c) => {
      if (w.employee.pin_lookup && !(await pinMatches(c, w.tenantId, w.employee, b.old || ''))) { await pinFailed(key); throw errors.validation('Wrong PIN', 'الرقم السري القديم غلط'); }
      await setPin(c, ctxOf(w, req), w.employee.id, b.pin, 'self');
      return { ok: true };
    });
  });
  app.post('/photo', { bodyLimit: MAX_IMAGE_BYTES }, async (req, reply) => {
    const w = await who(req);
    if (!(await hit(`rl:staffphoto:${w.employee.id}`, 20, 3600))) throw errors.rateLimited();
    const m = await savePhoto(req, 'attendance');
    const id = await withTenant(w.tenantId, (c) => insertMedia(c, req, m, 'attendance', w.tenantId, null));
    reply.code(201);
    return { media_id: id };
  });
  app.post('/punch', async (req) => {
    const w = await who(req);
    const b = z.object({ pin: z.string().trim().max(8), photo_id: z.string().uuid().nullish(), lat: z.number().min(-90).max(90).nullish(), lng: z.number().min(-180).max(180).nullish(),
      accuracy: z.number().min(0).max(100000).nullish() }).parse(req.body);
    const key = `hrpin:link:${w.employee.id}`;
    if (await pinLocked(key)) throw errors.locked(1);
    return withTenant(w.tenantId, async (c) => {
      const s = await hrSettings(c, w.tenantId);
      if (!s.phone_punch || !w.employee.phone_punch) throw errors.denied('Phone punch off', 'الحضور من الموبايل مش مفعّل. سجّل من شاشة المحل.');
      if (!(await pinMatches(c, w.tenantId, w.employee, b.pin))) { await pinFailed(key); throw errors.validation('Wrong PIN', 'الرقم السري غلط'); }
      if (s.photo_on_punch && !b.photo_id) throw errors.validation('Photo', 'صوّر نفسك الأول');
      const branch = await row<any>(c, `SELECT id, name, location FROM branches WHERE tenant_id=$1 AND id=$2`, [w.tenantId, w.employee.branch_id]);
      const here = await atShop(c, w.tenantId, branch, s, { ip: clientIp(req), internet: fromInternet(req), lat: b.lat, lng: b.lng, accuracy: b.accuracy });
      if (!here.ok) throw errors.denied('Not at the shop', here.why || 'لازم تكون في المحل');
      const r = await punch(c, ctxOf(w, req), w.employee.id, { source: 'phone', photo_id: b.photo_id ?? null, lat: b.lat ?? null, lng: b.lng ?? null, accuracy_m: b.accuracy ?? null,
        distance_m: here.distance, network: here.network, device_label: 'موبايل' });
      return { kind: r.punch.kind, at: r.punch.at, repeat: r.repeat, late_min: r.late_min, network: here.network, distance_m: here.distance };
    });
  });
  app.post('/leave', async (req) => {
    const w = await who(req);
    const b = z.object({ kind: z.enum(LEAVE_KINDS), from: day, to: day, reason: z.string().trim().max(300).nullish() }).parse(req.body);
    if (!(await hit(`rl:staffleave:${w.employee.id}`, 10, 3600))) throw errors.rateLimited();
    return withTenant(w.tenantId, async (c) => {
      const l = await requestLeave(c, ctxOf(w, req), { employee_id: w.employee.id, kind: b.kind, from: b.from, to: b.to, reason: b.reason ?? null }, 'phone', false);
      return { code: l.code, status: l.status, days: num(l.days) };
    });
  });
}
