import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, optText } from '../../platform/http';
import { need, needModule, staff, tenant } from '../../platform/auth';
import { num } from '../inventory/service';
import { posCtx } from '../pos/routes';
import { type TuCtx, DAYS_AR, addGrades, collectFee, enroll, feesOf, groupOut, groupsOn, localNow, markByHand, notifyAbsent, payTeacher, roll, saveStudent, scan, settlement } from './core';

/** The tutoring centre's doors: today, the card at the door, groups, students, fees, grades and teachers' shares. */

const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const month = z.string().regex(/^\d{4}-\d{2}$/);
const tctx = (req: FastifyRequest): TuCtx => {
  const t = tenant(req); const s = staff(req);
  return { tenantId: t.id, actor: actorOf(req), userId: s?.id ?? null, userLabel: s?.name ?? 'النظام', timezone: t.timezone, settings: t.settings };
};
const payMethod = z.enum(['cash', 'card', 'wallet', 'transfer']);

export async function tutoringRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('tutoring'));

  app.get('/tutoring/today', { preHandler: need('tutor.view') }, async (req) => {
    const t = tenant(req); const now = localNow(t.timezone);
    return withTenant(t.id, async (c) => {
      const groups = await groupsOn(c, t.id, now.date);
      const fees = await row<any>(c, `SELECT coalesce(sum(amount),0) AS total, count(*)::int AS n FROM tu_fees WHERE tenant_id=$1 AND month=$2`, [t.id, now.month]);
      const owed = (await feesOf(c, t.id, now.month)).filter((x) => !x.paid);
      const counts = await row<any>(c, `SELECT (SELECT count(*)::int FROM tu_students WHERE tenant_id=$1 AND status='active') AS students, (SELECT count(*)::int FROM tu_groups WHERE tenant_id=$1 AND status='active') AS groups`, [t.id]);
      return { today: now.date, minutes: now.minutes, month: now.month, groups, counts: { students: counts!.students, groups: counts!.groups, today: groups.length, present: groups.reduce((s, g) => s + g.present, 0),
        enrolled: groups.reduce((s, g) => s + g.enrolled, 0), fees: num(fees?.total), fees_n: fees?.n ?? 0, owed: owed.length, owed_total: owed.reduce((s, x) => s + x.amount, 0) } };
    });
  });

  /* ---------------- the card at the door */
  app.post('/tutoring/scan', { preHandler: need('tutor.attend') }, async (req) => {
    const t = tenant(req); const b = z.object({ code: z.string().trim().min(2).max(40), group_id: uuid.nullish() }).parse(req.body);
    return withTenant(t.id, (c) => scan(c, tctx(req), b.code, b.group_id ?? null));
  });
  app.get('/tutoring/groups/:id/roll', { preHandler: need('tutor.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const q = z.object({ date: day.optional() }).parse(req.query || {});
    const d = q.date || localNow(t.timezone).date;
    return withTenant(t.id, async (c) => ({ date: d, items: await roll(c, t.id, id, d) }));
  });
  app.post('/tutoring/groups/:id/mark', { preHandler: need('tutor.attend') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ student_id: uuid, date: day, present: z.boolean() }).parse(req.body);
    await withTenant(t.id, (c) => markByHand(c, tctx(req), id, b.student_id, b.date, b.present));
    return { ok: true };
  });
  app.post('/tutoring/groups/:id/absent', { preHandler: need('tutor.attend') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ date: day }).parse(req.body);
    return withTenant(t.id, (c) => notifyAbsent(c, tctx(req), id, b.date));
  });

  /* ---------------- groups and teachers */
  app.get('/tutoring/groups', { preHandler: need('tutor.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => ({ days: DAYS_AR, items: (await rows<any>(c, `SELECT g.*, t.name AS teacher_name, (SELECT count(*)::int FROM tu_enrollments e WHERE e.tenant_id=g.tenant_id AND e.group_id=g.id AND e.status='active') AS enrolled
        FROM tu_groups g LEFT JOIN tu_teachers t ON t.id=g.teacher_id AND t.tenant_id=g.tenant_id WHERE g.tenant_id=$1 AND g.status='active' ORDER BY g.subject, g.grade, g.starts_at`, [t.id])).map(groupOut),
      teachers: (await rows<any>(c, `SELECT * FROM tu_teachers WHERE tenant_id=$1 AND status='active' ORDER BY name`, [t.id])).map((x) => ({ ...x, share_pct: num(x.share_pct) })) }));
  });
  const groupIn = z.object({ name: z.string().trim().min(2).max(100), subject: z.string().trim().min(2).max(60), grade: z.string().trim().min(1).max(60), teacher_id: uuid.nullish(), room: optText(40),
    days: z.array(z.coerce.number().int().min(0).max(6)).min(1).max(7), starts_at: z.string().regex(/^\d{2}:\d{2}$/), minutes: z.coerce.number().int().min(15).max(600).default(120),
    monthly_fee: z.coerce.number().min(0).max(1e6).default(0), capacity: z.coerce.number().int().min(1).max(1000).nullish() });
  app.post('/tutoring/groups', { preHandler: need('tutor.manage') }, async (req, reply) => {
    const t = tenant(req); const b = groupIn.parse(req.body); reply.code(201);
    return withTenant(t.id, async (c) => groupOut(await row<any>(c, `INSERT INTO tu_groups (tenant_id, name, subject, grade, teacher_id, room, days, starts_at, minutes, monthly_fee, capacity) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [t.id, b.name, b.subject, b.grade, b.teacher_id ?? null, b.room ?? null, [...new Set(b.days)], b.starts_at, b.minutes, b.monthly_fee, b.capacity ?? null])));
  });
  app.put('/tutoring/groups/:id', { preHandler: need('tutor.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = groupIn.extend({ status: z.enum(['active', 'archived']).default('active') }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const g = await row<any>(c, `UPDATE tu_groups SET name=$3, subject=$4, grade=$5, teacher_id=$6, room=$7, days=$8, starts_at=$9, minutes=$10, monthly_fee=$11, capacity=$12, status=$13 WHERE tenant_id=$1 AND id=$2 RETURNING *`,
        [t.id, id, b.name, b.subject, b.grade, b.teacher_id ?? null, b.room ?? null, [...new Set(b.days)], b.starts_at, b.minutes, b.monthly_fee, b.capacity ?? null, b.status]);
      if (!g) throw errors.notFound('Group');
      return groupOut(g);
    });
  });
  const teacherIn = z.object({ name: z.string().trim().min(2).max(80), phone: optText(30), subject: optText(60), share_pct: z.coerce.number().min(0).max(100).default(70) });
  app.post('/tutoring/teachers', { preHandler: need('tutor.manage') }, async (req, reply) => {
    const t = tenant(req); const b = teacherIn.parse(req.body); reply.code(201);
    return withTenant(t.id, (c) => row<any>(c, `INSERT INTO tu_teachers (tenant_id, name, phone, subject, share_pct) VALUES ($1,$2,$3,$4,$5) RETURNING *`, [t.id, b.name, b.phone ?? null, b.subject ?? null, b.share_pct]));
  });
  app.put('/tutoring/teachers/:id', { preHandler: need('tutor.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = teacherIn.extend({ status: z.enum(['active', 'archived']).default('active') }).parse(req.body);
    return withTenant(t.id, async (c) => { const r = await row<any>(c, `UPDATE tu_teachers SET name=$3, phone=$4, subject=$5, share_pct=$6, status=$7 WHERE tenant_id=$1 AND id=$2 RETURNING *`, [t.id, id, b.name, b.phone ?? null, b.subject ?? null, b.share_pct, b.status]); if (!r) throw errors.notFound('Teacher'); return r; });
  });

  /* ---------------- students */
  app.get('/tutoring/students', { preHandler: need('tutor.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ q: z.string().trim().max(60).default(''), group_id: uuid.optional() }).parse(req.query || {});
    const like = `%${q.q.replace(/[%_\\]/g, (m) => '\\' + m)}%`;
    return withTenant(t.id, async (c) => ({ items: await rows<any>(c, `SELECT s.*, (SELECT string_agg(g.name, '، ' ORDER BY g.name) FROM tu_enrollments e JOIN tu_groups g ON g.id=e.group_id AND g.tenant_id=e.tenant_id WHERE e.tenant_id=s.tenant_id AND e.student_id=s.id AND e.status='active') AS groups
        FROM tu_students s WHERE s.tenant_id=$1 AND s.status='active' AND ($2 = '' OR s.name ILIKE $3 OR s.code ILIKE $3 OR s.parent_phone ILIKE $3 OR s.phone ILIKE $3)
          AND ($4::uuid IS NULL OR EXISTS (SELECT 1 FROM tu_enrollments e WHERE e.tenant_id=s.tenant_id AND e.student_id=s.id AND e.group_id=$4 AND e.status='active'))
        ORDER BY s.name LIMIT 300`, [t.id, q.q, like, q.group_id ?? null]) }));
  });
  app.get('/tutoring/students/:id', { preHandler: need('tutor.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const s = await row<any>(c, `SELECT * FROM tu_students WHERE tenant_id=$1 AND id=$2`, [t.id, id]);
      if (!s) throw errors.notFound('Student');
      const groups = (await rows<any>(c, `SELECT g.*, e.fee AS own_fee, (SELECT count(*)::int FROM tu_attendance a WHERE a.tenant_id=g.tenant_id AND a.group_id=g.id AND a.student_id=$2 AND a.on_date > current_date - 30) AS came_30
          FROM tu_enrollments e JOIN tu_groups g ON g.id=e.group_id AND g.tenant_id=e.tenant_id WHERE e.tenant_id=$1 AND e.student_id=$2 AND e.status='active'`, [t.id, id])).map((g) => ({ ...groupOut(g), own_fee: g.own_fee == null ? null : num(g.own_fee) }));
      const fees = await rows<any>(c, `SELECT f.*, g.name AS group_name FROM tu_fees f JOIN tu_groups g ON g.id=f.group_id AND g.tenant_id=f.tenant_id WHERE f.tenant_id=$1 AND f.student_id=$2 ORDER BY f.month DESC LIMIT 24`, [t.id, id]);
      const grades = await rows<any>(c, `SELECT gr.*, g.name AS group_name FROM tu_grades gr JOIN tu_groups g ON g.id=gr.group_id AND g.tenant_id=gr.tenant_id WHERE gr.tenant_id=$1 AND gr.student_id=$2 ORDER BY gr.on_date DESC, gr.id DESC LIMIT 30`, [t.id, id]);
      return { student: s, groups, fees: fees.map((f) => ({ ...f, amount: num(f.amount) })), grades: grades.map((g) => ({ ...g, score: num(g.score), out_of: num(g.out_of) })) };
    });
  });
  const studentIn = z.object({ name: z.string().trim().min(2).max(80), grade: optText(60), school: optText(80), phone: optText(30), parent_name: optText(80), parent_phone: optText(30), notes: optText(300), groups: z.array(uuid).max(20).default([]) });
  app.post('/tutoring/students', { preHandler: need('tutor.fees') }, async (req, reply) => {
    const t = tenant(req); const b = studentIn.parse(req.body); reply.code(201);
    return withTenant(t.id, (c) => saveStudent(c, tctx(req), b));
  });
  app.put('/tutoring/students/:id', { preHandler: need('tutor.fees') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = studentIn.extend({ status: z.enum(['active', 'left']).optional() }).parse(req.body);
    return withTenant(t.id, (c) => saveStudent(c, tctx(req), { ...b, id }));
  });
  app.post('/tutoring/students/:id/enroll', { preHandler: need('tutor.fees') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ group_id: uuid, fee: z.coerce.number().min(0).max(1e6).nullish(), leave: z.boolean().default(false) }).parse(req.body);
    await withTenant(t.id, async (c) => {
      if (b.leave) await c.query(`UPDATE tu_enrollments SET status='left' WHERE tenant_id=$1 AND student_id=$2 AND group_id=$3`, [t.id, id, b.group_id]);
      else await enroll(c, tctx(req), id, b.group_id, b.fee ?? null);
    });
    return { ok: true };
  });

  /* ---------------- fees */
  app.get('/tutoring/fees', { preHandler: need('tutor.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ month: month.optional(), group_id: uuid.optional() }).parse(req.query || {});
    const m = q.month || localNow(t.timezone).month;
    return withTenant(t.id, async (c) => ({ month: m, items: await feesOf(c, t.id, m, q.group_id ?? null) }));
  });
  app.post('/tutoring/fees', { preHandler: [need('tutor.fees'), need('pos.sell')] }, async (req) => {
    const t = tenant(req); const b = z.object({ register_id: uuid, student_id: uuid, group_id: uuid, month, method: payMethod }).parse(req.body);
    return withTenant(t.id, async (c) => collectFee(c, tctx(req), await posCtx(app, c, req, b.register_id), b));
  });

  /* ---------------- grades */
  app.post('/tutoring/grades', { preHandler: need('tutor.grades') }, async (req) => {
    const t = tenant(req);
    const b = z.object({ group_id: uuid, title: z.string().trim().min(2).max(60), out_of: z.coerce.number().positive().max(1000), on_date: day.nullish(), notify: z.boolean().default(true),
      scores: z.array(z.object({ student_id: uuid, score: z.coerce.number().min(0).max(1000) })).min(1).max(500) }).parse(req.body);
    return withTenant(t.id, (c) => addGrades(c, tctx(req), b));
  });

  /* ---------------- teachers' shares */
  app.get('/tutoring/settlement', { preHandler: need('tutor.manage') }, async (req) => {
    const t = tenant(req); const q = z.object({ month: month.optional() }).parse(req.query || {});
    const m = q.month || localNow(t.timezone).month;
    return withTenant(t.id, async (c) => ({ month: m, items: await settlement(c, t.id, m) }));
  });
  app.post('/tutoring/settlement', { preHandler: need('tutor.manage') }, async (req) => {
    const t = tenant(req); const b = z.object({ teacher_id: uuid, month, method: payMethod, shift_id: uuid.nullish() }).parse(req.body);
    return withTenant(t.id, (c) => payTeacher(c, tctx(req), b));
  });
}
