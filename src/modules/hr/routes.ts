import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import fs from 'node:fs';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, like, optText, page } from '../../platform/http';
import { can, fromInternet, need, needAny, needModule, staff, tenant } from '../../platform/auth';
import { auditIn } from '../../platform/audit';
import { redis, hit } from '../../platform/redis';
import { IMAGE_TYPES, MAX_IMAGE_BYTES, storeImage, variantPath } from '../../platform/media';
import { publicUrlNow } from '../../platform/public-url';
import { config } from '../../config';
import { lanOn, lanUrl } from '../../platform/network';
import { num } from '../inventory/service';
import { queueMessage } from '../messaging/service';
import {
  type HrCtx, LEAVE_KINDS, byPin, cancelAdvance, cancelLeave, clearPin, createEmployee, decideLeave, dropLink, employeeOut, giveAdvance, hrSettings,
  leaveBalance, loadEmployee, manualPunch, newLink, privateIp, punch, rehire, repayAdvance, requestLeave, saveSettings, setLeft, setPin, sheet, totals,
  updateEmployee, voidPunch,
} from './core';

const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const ctxOf = (req: FastifyRequest): HrCtx => {
  const t = tenant(req); const s = staff(req);
  return { tenantId: t.id, actor: actorOf(req), userId: s?.id ?? null, userLabel: s?.name ?? 'النظام', timezone: t.timezone };
};
export const clientIp = (req: FastifyRequest) => String(req.headers['cf-connecting-ip'] || req.ip || '');
const seesPay = (req: FastifyRequest) => can(req, 'hr.pay');
const today = (tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const monthRange = (m: string) => { const [y, mo] = m.split('-').map(Number); const last = new Date(Date.UTC(y, mo, 0)).getUTCDate(); return { from: `${m}-01`, to: `${m}-${String(last).padStart(2, '0')}` }; };
export const photoUrls = (id: string | null) => (id ? { id, sm: `/api/v1/hr/photos/${id}/sm`, md: `/api/v1/hr/photos/${id}/md` } : null);

const employeeIn = z.object({
  name: z.string().trim().min(2).max(80), phone: z.string().trim().max(30).nullish(), national_id: optText(30), job: optText(60), branch_id: uuid, user_id: uuid.nullish(),
  pay_type: z.enum(['monthly', 'daily']).optional(), salary: z.coerce.number().min(0).max(10_000_000).optional(), shift_start: time.optional(), shift_end: time.optional(),
  days_off: z.array(z.number().int().min(0).max(6)).max(6).optional(), grace_minutes: z.number().int().min(0).max(120).nullish(), annual_leave: z.number().min(0).max(60).optional(),
  phone_punch: z.boolean().optional(), zk_user: optText(20), hired_on: day.nullish(), note: optText(300),
});

/** Who tries PINs on one screen: five wrong in a row and the screen waits a minute. */
const PIN_TRIES = 5, PIN_LOCK = 60;
export async function pinLocked(key: string) { return !!(await redis.get(`${key}:lock`)); }
export async function pinFailed(key: string) { if (!(await hit(key, PIN_TRIES - 1, 300))) { await redis.set(`${key}:lock`, '1', 'EX', PIN_LOCK); await redis.del(key); } }

export async function hrRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('hr'));
  app.addContentTypeParser(IMAGE_TYPES, { parseAs: 'buffer', bodyLimit: MAX_IMAGE_BYTES }, (_req, body, done) => done(null, body));

  /* ---------------------------------------------------------------- settings, the branch's place and network, holidays */
  app.get('/hr/settings', { preHandler: need('hr.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const { pin_salt: _s, ...s } = await hrSettings(c, t.id) as any;
      const branches = await rows<any>(c, `SELECT id, name, location FROM branches WHERE tenant_id=$1 AND status='active' ORDER BY is_main DESC, name`, [t.id]);
      const networks = await rows<any>(c, `SELECT id, branch_id, ip, label, added_by, created_at FROM hr_networks WHERE tenant_id=$1 ORDER BY created_at`, [t.id]);
      const holidays = await rows<any>(c, `SELECT to_char(day, 'YYYY-MM-DD') AS day, name FROM hr_holidays WHERE tenant_id=$1 AND day >= date_trunc('year', now()) - interval '1 year' ORDER BY day`, [t.id]);
      return { settings: s, branches: branches.map((b) => ({ id: b.id, name: b.name, lat: b.location?.lat ?? null, lng: b.location?.lng ?? null })), networks, holidays,
        here: { ip: clientIp(req), internet: fromInternet(req), private: privateIp(clientIp(req)) } };
    });
  });
  app.put('/hr/settings', { preHandler: need('hr.manage') }, async (req) => {
    const t = tenant(req);
    const b = z.object({ grace_minutes: z.number().int().min(0).max(120).optional(), photo_on_punch: z.boolean().optional(), phone_punch: z.boolean().optional(),
      phone_check: z.enum(['place', 'network', 'either']).optional(), radius_m: z.number().int().min(30).max(2000).optional() }).parse(req.body);
    return withTenant(t.id, async (c) => { const { pin_salt: _s, ...s } = await saveSettings(c, ctxOf(req), b) as any; return s; });
  });
  app.put('/hr/branches/:id/place', { preHandler: need('hr.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const r = await row<any>(c, `UPDATE branches SET location = coalesce(location, '{}'::jsonb) || jsonb_build_object('lat', $3::float8, 'lng', $4::float8), updated_at=now() WHERE tenant_id=$1 AND id=$2 RETURNING id, name, location`, [t.id, id, b.lat, b.lng]);
      if (!r) throw errors.notFound('Branch');
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'hr.branch_place', branchId: id, target: { type: 'branch', id, label: r.name }, after: b });
      return { id: r.id, lat: r.location.lat, lng: r.location.lng };
    });
  });
  /** «ده نت المحل»: the internet address this request came from is the branch's own (pressed from a device on the shop's Wi-Fi). */
  app.post('/hr/networks', { preHandler: need('hr.manage') }, async (req) => {
    const t = tenant(req); const b = z.object({ branch_id: uuid, label: optText(60) }).parse(req.body);
    const ip = clientIp(req);
    if (!fromInternet(req) && privateIp(ip)) throw errors.state('Inside the shop', 'انت داخل على البرنامج من جوه شبكة المحل نفسها، والموبايلات اللي على نفس الواي فاي بتتعرف لوحدها. مفيش داعي تضيفها.');
    return withTenant(t.id, async (c) => {
      const r = await row<any>(c, `INSERT INTO hr_networks(tenant_id, branch_id, ip, label, added_by) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (tenant_id, branch_id, ip) DO UPDATE SET label=coalesce(EXCLUDED.label, hr_networks.label) RETURNING *`,
        [t.id, b.branch_id, ip, b.label, staff(req)?.name ?? null]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'hr.network_added', branchId: b.branch_id, target: { type: 'hr_network', id: r!.id, label: ip } });
      return r;
    });
  });
  app.delete('/hr/networks/:id', { preHandler: need('hr.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => { await c.query(`DELETE FROM hr_networks WHERE tenant_id=$1 AND id=$2`, [t.id, id]); return { ok: true }; });
  });
  app.post('/hr/holidays', { preHandler: need('hr.manage') }, async (req) => {
    const t = tenant(req); const b = z.object({ day, name: z.string().trim().min(2).max(60) }).parse(req.body);
    return withTenant(t.id, async (c) => row(c, `INSERT INTO hr_holidays(tenant_id, day, name) VALUES ($1,$2,$3) ON CONFLICT (tenant_id, day) DO UPDATE SET name=EXCLUDED.name RETURNING to_char(day,'YYYY-MM-DD') AS day, name`, [t.id, b.day, b.name]));
  });
  app.delete('/hr/holidays/:day', { preHandler: need('hr.manage') }, async (req) => {
    const t = tenant(req); const p = z.object({ day }).parse(req.params);
    return withTenant(t.id, async (c) => { await c.query(`DELETE FROM hr_holidays WHERE tenant_id=$1 AND day=$2`, [t.id, p.day]); return { ok: true }; });
  });

  /* ---------------------------------------------------------------- today */
  app.get('/hr/board', { preHandler: need('hr.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ branch_id: uuid.nullish() }).parse(req.query || {});
    return withTenant(t.id, async (c) => {
      const d = today(t.timezone);
      const from = new Date(Date.parse(`${d}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
      const sh = await sheet(c, t.id, t.timezone, { from, to: d, branch_id: q.branch_id ?? null });
      const people = sh.people.map((p) => {
        const cur = p.days.find((x: any) => x.day === p.employee.today) || null;
        const last = cur?.punches.at(-1) || null;
        return { ...employeeOut(p.employee, false), today: p.employee.today, day: cur ? { ...cur, punches: undefined, last_punch: last ? { kind: last.kind, at: last.at, source: last.source, photo: photoUrls(last.photo_id), flag: last.flag } : null } : null };
      });
      const count = (st: string[]) => people.filter((p) => p.day && st.includes(p.day.status)).length;
      const pendingLeaves = (await row<any>(c, `SELECT count(*)::int AS n FROM hr_leaves WHERE tenant_id=$1 AND status='pending'`, [t.id]))!.n;
      const openAdvances = await row<any>(c, `SELECT count(*)::int AS n, coalesce(sum(remaining),0) AS s FROM hr_advances WHERE tenant_id=$1 AND status='open'`, [t.id]);
      const flags = (await row<any>(c, `SELECT count(*)::int AS n FROM hr_punches WHERE tenant_id=$1 AND work_day >= $2::date - 1 AND voided_at IS NULL AND flag IS NOT NULL`, [t.id, d]))!.n;
      return { day: d, people, counts: { total: people.length, in: count(['in', 'late_in']), late: people.filter((p) => p.day?.late_min).length, absent: count(['absent']), not_yet: count(['not_yet']),
        off: count(['off', 'holiday']), leave: count(['leave']), out: count(['out', 'missing_out', 'off_worked']) },
      pending_leaves: pendingLeaves, open_advances: { count: openAdvances!.n, remaining: num(openAdvances!.s) }, flags, settings: { photo_on_punch: sh.settings.photo_on_punch, phone_punch: sh.settings.phone_punch } };
    });
  });

  /* ---------------------------------------------------------------- people */
  app.get('/hr/employees', { preHandler: need('hr.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ q: z.string().trim().max(60).optional(), status: z.enum(['active', 'left', 'all']).default('active'), branch_id: uuid.nullish() }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    return withTenant(t.id, async (c) => {
      const list = await rows<any>(c, `SELECT e.*, b.name AS branch_name, count(*) OVER() AS total FROM hr_employees e JOIN branches b ON b.id=e.branch_id AND b.tenant_id=e.tenant_id
         WHERE e.tenant_id=$1 AND ($2::text IS NULL OR e.name ILIKE $2 OR e.code ILIKE $2 OR e.phone ILIKE $2 OR e.job ILIKE $2) AND ($3='all' OR e.status=$3) AND ($4::uuid IS NULL OR e.branch_id=$4)
         ORDER BY e.status, e.name LIMIT $5 OFFSET $6`, [t.id, like(q.q), q.status, q.branch_id ?? null, limit, offset]);
      return { items: list.map((e) => employeeOut(e, seesPay(req))), total: list[0] ? Number(list[0].total) : 0 };
    });
  });
  app.post('/hr/employees', { preHandler: need('hr.manage') }, async (req) => {
    const t = tenant(req); const b = employeeIn.parse(req.body);
    if ((b.salary != null || b.pay_type) && !seesPay(req)) throw errors.forbidden('Salaries', 'hr.pay');
    return withTenant(t.id, async (c) => employeeOut(await createEmployee(c, ctxOf(req), b), seesPay(req)));
  });
  app.get('/hr/employees/:id', { preHandler: need('hr.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const e = await row<any>(c, `SELECT e.*, b.name AS branch_name, u.name AS user_name FROM hr_employees e JOIN branches b ON b.id=e.branch_id AND b.tenant_id=e.tenant_id
          LEFT JOIN users u ON u.id=e.user_id AND u.tenant_id=e.tenant_id WHERE e.tenant_id=$1 AND e.id=$2`, [t.id, id]);
      if (!e) throw errors.notFound('Employee');
      const bal = await leaveBalance(c, t.id, e, Number(today(t.timezone).slice(0, 4)));
      const advances = can(req, 'hr.advances') || seesPay(req) ? (await rows<any>(c, `SELECT id, code, amount, installments, per_month, to_char(start_month,'YYYY-MM') AS start_month, paid_from, remaining, status, note, by_label, created_at
          FROM hr_advances WHERE tenant_id=$1 AND employee_id=$2 ORDER BY created_at DESC LIMIT 50`, [t.id, id])).map((a) => ({ ...a, amount: num(a.amount), per_month: num(a.per_month), remaining: num(a.remaining) })) : null;
      const leaves = await rows<any>(c, `SELECT id, code, kind, to_char(from_day,'YYYY-MM-DD') AS from_day, to_char(to_day,'YYYY-MM-DD') AS to_day, days, status, reason, asked_via, decided_label, created_at
          FROM hr_leaves WHERE tenant_id=$1 AND employee_id=$2 ORDER BY from_day DESC LIMIT 50`, [t.id, id]);
      return { employee: { ...employeeOut(e, seesPay(req)), user_name: e.user_name }, balance: bal, advances, leaves: leaves.map((l) => ({ ...l, days: num(l.days) })) };
    });
  });
  app.put('/hr/employees/:id', { preHandler: need('hr.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = employeeIn.partial().parse(req.body);
    if ((b.salary != null || b.pay_type) && !seesPay(req)) throw errors.forbidden('Salaries', 'hr.pay');
    return withTenant(t.id, async (c) => employeeOut(await updateEmployee(c, ctxOf(req), id, b), seesPay(req)));
  });
  app.post('/hr/employees/:id/left', { preHandler: need('hr.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ left_on: day.nullish(), note: optText(300) }).parse(req.body || {});
    return withTenant(t.id, async (c) => employeeOut(await setLeft(c, ctxOf(req), id, b), seesPay(req)));
  });
  app.post('/hr/employees/:id/back', { preHandler: need('hr.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => employeeOut(await rehire(c, ctxOf(req), id), seesPay(req)));
  });
  app.post('/hr/employees/:id/pin', { preHandler: need('hr.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ pin: z.string().trim().max(6).nullish() }).parse(req.body || {});
    return withTenant(t.id, async (c) => setPin(c, ctxOf(req), id, b.pin));
  });
  app.delete('/hr/employees/:id/pin', { preHandler: need('hr.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => { await clearPin(c, ctxOf(req), id); return { ok: true }; });
  });
  /** A new phone link for the person; sent to their WhatsApp when asked (and the store's WhatsApp is linked), and shown once. */
  app.post('/hr/employees/:id/link', { preHandler: need('hr.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ send: z.boolean().default(false) }).parse(req.body || {});
    return withTenant(t.id, async (c) => {
      const token = await newLink(c, ctxOf(req), id);
      if (config.edition === 'desktop' && !lanOn()) throw errors.state('Network closed', 'الموبايلات مش هتوصل للبرنامج لحد ما تفتح «شبكة المحل» من الإعدادات (الجهاز والشبكة).');
      const base = (config.edition === 'desktop' ? lanUrl() : publicUrlNow()) || `${req.protocol}://${req.headers.host}`;
      const link = `${base.replace(/\/+$/, '')}/e/${token}`;
      let sent: any = null;
      if (b.send) {
        const e = await loadEmployee(c, t.id, id);
        if (!e.phone) throw errors.validation('Phone', 'اكتب موبايل الموظف الأول');
        sent = await queueMessage(c, t.id, { event: 'hr_staff_link', phone: e.phone, label: e.name, force: true, vars: { person: e.name, link }, docType: 'hr_employee', docId: id, docCode: e.code } as any);
      }
      return { link, sent };
    });
  });
  app.delete('/hr/employees/:id/link', { preHandler: need('hr.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => { await dropLink(c, ctxOf(req), id); return { ok: true }; });
  });
  /** The person's face photo (to compare with what the camera takes at the clock). */
  app.post('/hr/employees/:id/photo', { preHandler: need('hr.manage'), bodyLimit: MAX_IMAGE_BYTES }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const m = await savePhoto(req, 'staff');
    return withTenant(t.id, async (c) => {
      await loadEmployee(c, t.id, id, true);
      const mid = await insertMedia(c, req, m, 'staff');
      await c.query(`UPDATE hr_employees SET photo_id=$3, updated_at=now() WHERE tenant_id=$1 AND id=$2`, [t.id, id, mid]);
      return { photo: photoUrls(mid) };
    });
  });
  app.get('/hr/employees/:id/month', { preHandler: need('hr.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const q = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/).optional() }).parse(req.query || {});
    const m = q.month || today(t.timezone).slice(0, 7);
    return withTenant(t.id, async (c) => {
      const sh = await sheet(c, t.id, t.timezone, { ...monthRange(m), employee_ids: [id], status: 'all' });
      const p = sh.people[0];
      if (!p) throw errors.notFound('Employee');
      return { month: m, days: p.days.map((d: any) => ({ ...d, punches: d.punches.map((x: any) => ({ id: x.id, kind: x.kind, source: x.source, at: x.at, flag: x.flag, note: x.note, by_label: x.by_label, distance_m: x.distance_m, network: x.network, photo: photoUrls(x.photo_id) })) })), totals: totals(p.days) };
    });
  });

  /* ---------------------------------------------------------------- punches */
  app.get('/hr/punches', { preHandler: need('hr.view') }, async (req) => {
    const t = tenant(req);
    const q = z.object({ day: day.optional(), employee_id: uuid.nullish(), branch_id: uuid.nullish(), flagged: z.coerce.boolean().optional(), voided: z.coerce.boolean().optional() }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    return withTenant(t.id, async (c) => {
      const list = await rows<any>(c, `SELECT p.*, e.name, e.code, b.name AS branch_name, to_char(p.work_day,'YYYY-MM-DD') AS day, count(*) OVER() AS total
          FROM hr_punches p JOIN hr_employees e ON e.id=p.employee_id AND e.tenant_id=p.tenant_id JOIN branches b ON b.id=p.branch_id AND b.tenant_id=p.tenant_id
         WHERE p.tenant_id=$1 AND p.work_day = coalesce($2::date, hr_work_day(now(), $3, e.shift_start, e.shift_end)) AND ($4::uuid IS NULL OR p.employee_id=$4) AND ($5::uuid IS NULL OR p.branch_id=$5)
           AND ($6::boolean IS NOT TRUE OR p.flag IS NOT NULL) AND (CASE WHEN $7::boolean THEN p.voided_at IS NOT NULL ELSE p.voided_at IS NULL END)
         ORDER BY p.at DESC LIMIT $8 OFFSET $9`, [t.id, q.day ?? null, t.timezone, q.employee_id ?? null, q.branch_id ?? null, q.flagged ?? null, q.voided ?? false, limit, offset]);
      return { items: list.map((p) => ({ id: p.id, employee_id: p.employee_id, name: p.name, code: p.code, branch_name: p.branch_name, day: p.day, at: p.at, kind: p.kind, source: p.source, flag: p.flag, note: p.note,
        distance_m: p.distance_m, network: p.network, device_label: p.device_label, by_label: p.by_label, photo: photoUrls(p.photo_id), voided_at: p.voided_at, voided_by: p.voided_by, void_reason: p.void_reason })),
      total: list[0] ? Number(list[0].total) : 0 };
    });
  });
  app.post('/hr/punches', { preHandler: need('hr.attendance') }, async (req) => {
    const t = tenant(req);
    const b = z.object({ employee_id: uuid, local: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/), kind: z.enum(['in', 'out']), note: z.string().trim().min(3).max(200) }).parse(req.body);
    return withTenant(t.id, async (c) => manualPunch(c, ctxOf(req), b));
  });
  app.post('/hr/punches/:id/void', { preHandler: need('hr.attendance') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ reason: z.string().trim().min(3).max(200) }).parse(req.body);
    return withTenant(t.id, async (c) => voidPunch(c, ctxOf(req), id, b.reason));
  });
  /** A photo taken at a punch, or a face photo: to whoever sees attendance. */
  app.get('/hr/photos/:id/:size', { preHandler: needAny('hr.view', 'hr.clock') }, async (req, reply) => {
    const t = tenant(req); const p = z.object({ id: uuid, size: z.enum(['sm', 'md']) }).parse(req.params);
    const m = await withTenant(t.id, (c) => row<any>(c, `SELECT storage_key, kind FROM media_assets WHERE tenant_id=$1 AND id=$2 AND kind IN ('attendance','staff') AND status='active'`, [t.id, p.id]));
    if (m && !can(req, 'hr.view') && m.kind !== 'staff') return reply.code(404).send({ error: 'not_found' });
    const file = m ? variantPath(m.storage_key, p.size) : null;
    if (!file) return reply.code(404).send({ error: 'not_found' });
    reply.header('Content-Type', 'image/webp').header('Cache-Control', 'private, max-age=3600').header('X-Content-Type-Options', 'nosniff');
    return reply.send(fs.createReadStream(file));
  });

  /* ---------------------------------------------------------------- the clock-in screen («إثبات حضور») */
  app.get('/hr/clock/boot', { preHandler: need('hr.clock') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const s = await hrSettings(c, t.id);
      const recent = await rows<any>(c, `SELECT p.kind, p.at, e.name FROM hr_punches p JOIN hr_employees e ON e.id=p.employee_id AND e.tenant_id=p.tenant_id
          WHERE p.tenant_id=$1 AND p.at > now() - interval '12 hours' AND p.voided_at IS NULL ORDER BY p.at DESC LIMIT 8`, [t.id]);
      const people = (await row<any>(c, `SELECT count(*)::int AS n, count(*) FILTER (WHERE pin_lookup IS NOT NULL)::int AS with_pin FROM hr_employees WHERE tenant_id=$1 AND status='active'`, [t.id]))!;
      return { store: t.name, photo_on_punch: s.photo_on_punch, recent, people };
    });
  });
  app.post('/hr/clock/photo', { preHandler: need('hr.clock'), bodyLimit: MAX_IMAGE_BYTES }, async (req, reply) => {
    const t = tenant(req);
    if (!(await hit(`rl:hrphoto:${t.id}:${staff(req)!.id}`, 60, 600))) throw errors.rateLimited();
    const m = await savePhoto(req, 'attendance');
    const id = await withTenant(t.id, (c) => insertMedia(c, req, m, 'attendance'));
    reply.code(201);
    return { media_id: id };
  });
  app.post('/hr/clock', { preHandler: need('hr.clock') }, async (req) => {
    const t = tenant(req); const s = staff(req)!;
    const b = z.object({ pin: z.string().trim().max(8), photo_id: uuid.nullish(), branch_id: uuid.nullish() }).parse(req.body);
    const key = `hrpin:${t.id}:${s.id}`;
    if (await pinLocked(key)) throw errors.locked(1);
    return withTenant(t.id, async (c) => {
      const e = await byPin(c, t.id, b.pin);
      if (!e) { await pinFailed(key); throw errors.validation('Wrong PIN', 'الرقم السري غلط'); }
      await redis.del(key);
      const branchId = b.branch_id && (s.allBranches || s.branchIds.includes(b.branch_id)) ? b.branch_id : null;
      const r = await punch(c, ctxOf(req), e.id, { source: 'screen', photo_id: b.photo_id ?? null, branch_id: branchId, device_label: s.name });
      const sum = await row<any>(c, `SELECT to_char(min(at) FILTER (WHERE kind='in') AT TIME ZONE $4, 'HH24:MI') AS first_in FROM hr_punches WHERE tenant_id=$1 AND employee_id=$2 AND work_day=$3 AND voided_at IS NULL`, [t.id, e.id, r.day, t.timezone]);
      return { name: e.name, code: e.code, photo: photoUrls(e.photo_id), kind: r.punch.kind, at: r.punch.at, repeat: r.repeat, late_min: r.late_min, first_in: sum?.first_in ?? null,
        shift_start: String(e.shift_start).slice(0, 5), shift_end: String(e.shift_end).slice(0, 5) };
    });
  });

  /* ---------------------------------------------------------------- leave */
  app.get('/hr/leaves', { preHandler: need('hr.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ status: z.enum(['pending', 'approved', 'rejected', 'cancelled', 'all']).default('all'), employee_id: uuid.nullish(), year: z.coerce.number().int().optional() }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    return withTenant(t.id, async (c) => {
      const list = await rows<any>(c, `SELECT l.*, e.name, e.code AS employee_code, to_char(l.from_day,'YYYY-MM-DD') AS from_day, to_char(l.to_day,'YYYY-MM-DD') AS to_day, count(*) OVER() AS total
          FROM hr_leaves l JOIN hr_employees e ON e.id=l.employee_id AND e.tenant_id=l.tenant_id
         WHERE l.tenant_id=$1 AND ($2='all' OR l.status=$2) AND ($3::uuid IS NULL OR l.employee_id=$3) AND ($4::int IS NULL OR extract(year FROM l.from_day)=$4)
         ORDER BY (l.status='pending') DESC, l.from_day DESC LIMIT $5 OFFSET $6`, [t.id, q.status, q.employee_id ?? null, q.year ?? null, limit, offset]);
      return { items: list.map(({ total: _t, ...l }) => ({ ...l, days: num(l.days) })), total: list[0] ? Number(list[0].total) : 0 };
    });
  });
  app.post('/hr/leaves', { preHandler: need('hr.leaves') }, async (req) => {
    const t = tenant(req); const b = z.object({ employee_id: uuid, kind: z.enum(LEAVE_KINDS), from: day, to: day, reason: optText(300) }).parse(req.body);
    return withTenant(t.id, async (c) => requestLeave(c, ctxOf(req), b, 'staff', true));
  });
  app.post('/hr/leaves/:id/decide', { preHandler: need('hr.leaves') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ approve: z.boolean(), note: optText(200) }).parse(req.body);
    return withTenant(t.id, async (c) => decideLeave(c, ctxOf(req), id, b.approve, b.note));
  });
  app.post('/hr/leaves/:id/cancel', { preHandler: need('hr.leaves') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ reason: optText(200) }).parse(req.body || {});
    return withTenant(t.id, async (c) => cancelLeave(c, ctxOf(req), id, b.reason));
  });

  /* ---------------------------------------------------------------- advances */
  app.get('/hr/advances', { preHandler: needAny('hr.advances', 'hr.pay') }, async (req) => {
    const t = tenant(req); const q = z.object({ status: z.enum(['open', 'done', 'cancelled', 'all']).default('open'), employee_id: uuid.nullish() }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    return withTenant(t.id, async (c) => {
      const list = await rows<any>(c, `SELECT a.*, e.name, e.code AS employee_code, to_char(a.start_month,'YYYY-MM') AS start_month, count(*) OVER() AS total
          FROM hr_advances a JOIN hr_employees e ON e.id=a.employee_id AND e.tenant_id=a.tenant_id
         WHERE a.tenant_id=$1 AND ($2='all' OR a.status=$2) AND ($3::uuid IS NULL OR a.employee_id=$3) ORDER BY a.created_at DESC LIMIT $4 OFFSET $5`, [t.id, q.status, q.employee_id ?? null, limit, offset]);
      const sum = await row<any>(c, `SELECT coalesce(sum(remaining),0) AS s FROM hr_advances WHERE tenant_id=$1 AND status='open'`, [t.id]);
      return { items: list.map(({ total: _t, ...a }) => ({ ...a, amount: num(a.amount), per_month: num(a.per_month), remaining: num(a.remaining) })), total: list[0] ? Number(list[0].total) : 0, open_remaining: num(sum!.s) };
    });
  });
  app.get('/hr/advances/:id', { preHandler: needAny('hr.advances', 'hr.pay') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const a = await row<any>(c, `SELECT a.*, e.name, e.code AS employee_code, to_char(a.start_month,'YYYY-MM') AS start_month FROM hr_advances a JOIN hr_employees e ON e.id=a.employee_id AND e.tenant_id=a.tenant_id WHERE a.tenant_id=$1 AND a.id=$2`, [t.id, id]);
      if (!a) throw errors.notFound('Advance');
      const moves = await rows<any>(c, `SELECT kind, amount, note, by_label, created_at FROM hr_advance_moves WHERE tenant_id=$1 AND advance_id=$2 ORDER BY created_at`, [t.id, id]);
      return { advance: { ...a, amount: num(a.amount), per_month: num(a.per_month), remaining: num(a.remaining) }, moves: moves.map((m) => ({ ...m, amount: num(m.amount) })) };
    });
  });
  app.post('/hr/advances', { preHandler: need('hr.advances') }, async (req) => {
    const t = tenant(req);
    const b = z.object({ employee_id: uuid, amount: z.number().positive().max(10_000_000), installments: z.number().int().min(1).max(24).default(1), start_month: z.string().regex(/^\d{4}-\d{2}$/).nullish(),
      paid_from: z.enum(['drawer', 'outside']), shift_id: uuid.nullish(), note: optText(200) }).parse(req.body);
    return withTenant(t.id, async (c) => giveAdvance(c, ctxOf(req), b));
  });
  app.post('/hr/advances/:id/repay', { preHandler: need('hr.advances') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ amount: z.number().positive(), to: z.enum(['drawer', 'outside']), shift_id: uuid.nullish(), note: optText(200) }).parse(req.body);
    return withTenant(t.id, async (c) => repayAdvance(c, ctxOf(req), id, b));
  });
  app.post('/hr/advances/:id/cancel', { preHandler: need('hr.advances') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ reason: z.string().trim().min(3).max(200), shift_id: uuid.nullish() }).parse(req.body);
    return withTenant(t.id, async (c) => cancelAdvance(c, ctxOf(req), id, b));
  });
  /** The signed-in person's open shift, for money that goes in or out of the drawer here. */
  app.get('/hr/my-shift', { preHandler: needAny('hr.advances') }, async (req) => {
    const t = tenant(req); const s = staff(req)!;
    return withTenant(t.id, async (c) => ({ shift: await row<any>(c, `SELECT s.id, s.branch_id, b.name AS branch_name, s.opened_at FROM shifts s JOIN branches b ON b.id=s.branch_id AND b.tenant_id=s.tenant_id
        WHERE s.tenant_id=$1 AND s.user_id=$2 AND s.status='open' ORDER BY s.opened_at DESC LIMIT 1`, [t.id, s.id]) }));
  });
}

/* ---------------------------------------------------------------- pictures */
export async function savePhoto(req: FastifyRequest, kind: 'attendance' | 'staff') {
  const mime = String(req.headers['content-type'] || '').split(';')[0].trim();
  if (!Buffer.isBuffer(req.body)) throw errors.badMedia();
  return storeImage(req.body as Buffer, mime, kind);
}
export async function insertMedia(c: any, req: FastifyRequest, img: any, kind: string, tenantId?: string, by?: string | null): Promise<string> {
  const tid = tenantId ?? tenant(req).id;
  const r = await row<any>(c, `INSERT INTO media_assets(tenant_id, kind, sha256, mime, bytes, width, height, storage_key, variants, is_public, created_by, original_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,false,$10,NULL) RETURNING id`,
    [tid, kind, img.sha256, img.mime, img.bytes, img.width, img.height, img.storageKey, JSON.stringify(img.variants), by === undefined ? staff(req)?.id ?? null : by]);
  return r!.id;
}
