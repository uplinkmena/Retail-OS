import { FastifyInstance, FastifyRequest } from 'fastify';
import { PoolClient } from 'pg';
import { z } from 'zod';
import { asPlatform, row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, optText } from '../../platform/http';
import { need, needModule, tenant, staff } from '../../platform/auth';
import { auditIn } from '../../platform/audit';
import { hit } from '../../platform/redis';
import { config } from '../../config';
import { lanAddresses, lanOn } from '../../platform/network';
import { publicUrlNow } from '../../platform/public-url';
import { type HrCtx, punch } from './core';
import { clientIp, ctxOf } from './routes';

/**
 * Fingerprint and face devices. Two roads in:
 * - push («ADMS», «Cloud server» in a ZKTeco menu): the device calls /iclock/cdata with its serial number and sends every
 *   reading (attendance log lines) as it happens, and again whatever it could not send while the network was down;
 * - file: the attendance log exported to a USB stick (…attlog.dat / .txt), imported from Settings.
 * A reading carries the person's number on the device; the employee with that «device number» gets the punch. The same reading
 * sent twice is one punch (hr_punches_device_once).
 */

const STATUS_KIND: Record<string, 'in' | 'out'> = { '0': 'in', '1': 'out', '2': 'out', '3': 'in', '4': 'in', '5': 'out' };
export type Reading = { user: string; local: string; status: string | null };
/** «1\t2026-03-09 09:00:05\t0\t1…» or the same with spaces: the person's number, the device's local time, the key pressed. */
export function parseReadings(text: string): { readings: Reading[]; bad: number } {
  const readings: Reading[] = []; let bad = 0;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^(\S+)\s+(\d{4}-\d{2}-\d{2})[ T](\d{1,2}:\d{2}(?::\d{2})?)(?:\s+(\d+))?/.exec(line);
    if (!m) { bad++; continue; }
    const [h, mi, s] = m[3].split(':');
    readings.push({ user: m[1].replace(/^0+(?=\d)/, ''), local: `${m[2]} ${h.padStart(2, '0')}:${mi}:${s || '00'}`, status: m[4] ?? null });
  }
  readings.sort((a, b) => a.local.localeCompare(b.local));
  return { readings, bad };
}
/** Turns readings into punches for one store; what was already there, and numbers with no employee, are counted, not failed. */
export async function ingest(c: PoolClient, ctx: HrCtx, device: { id?: string | null; branch_id: string; kinds: 'auto' | 'status'; name: string }, readings: Reading[]) {
  let added = 0, again = 0; const unknown = new Set<string>();
  const people = new Map((await rows<any>(c, `SELECT id, zk_user FROM hr_employees WHERE tenant_id=$1 AND zk_user IS NOT NULL AND status='active'`, [ctx.tenantId])).map((e) => [String(e.zk_user).replace(/^0+(?=\d)/, ''), e.id]));
  let last: Date | null = null;
  for (const r of readings.slice(0, 5000)) {
    const empId = people.get(r.user);
    if (!empId) { unknown.add(r.user); continue; }
    const at = (await row<any>(c, `SELECT ($1::timestamp AT TIME ZONE $2) AS at`, [r.local, ctx.timezone]))!.at as Date;
    if (await row(c, `SELECT 1 FROM hr_punches WHERE tenant_id=$1 AND employee_id=$2 AND at=$3 AND source='device'`, [ctx.tenantId, empId, at])) { again++; continue; }
    const kind = device.kinds === 'status' && r.status != null ? STATUS_KIND[r.status] ?? null : null;
    const res = await punch(c, ctx, empId, { source: 'device', at: at.toISOString(), kind, branch_id: device.branch_id, device_label: device.name });
    if (res.repeat) again++; else { added++; if (!last || at > last) last = at; }
  }
  return { added, again, unknown: [...unknown], last };
}

const deviceCtx = (d: any): HrCtx => ({ tenantId: d.tenant_id, actor: { type: 'system', id: null, label: `جهاز ${d.name}` }, userId: null, userLabel: `جهاز ${d.name}`, timezone: d.timezone });

/** The device's own protocol, outside /api and outside any sign-in: the serial number is how it is known. */
export async function admsRoutes(app: FastifyInstance) {
  app.addContentTypeParser('*', { parseAs: 'string', bodyLimit: 2 * 1024 * 1024 }, (_req, body, done) => done(null, body));
  const find = async (req: FastifyRequest) => {
    const sn = String((req.query as any)?.SN || '').trim();
    if (!sn || sn.length > 40 || !(await hit(`rl:adms:${clientIp(req)}`, 600, 60))) return null;
    const d = await asPlatform((c) => row<any>(c, `SELECT d.*, t.timezone, t.status AS tstatus,
        EXISTS (SELECT 1 FROM tenant_modules m WHERE m.tenant_id=d.tenant_id AND m.module='hr' AND m.enabled) AS hr_on
      FROM hr_devices d JOIN tenants t ON t.id=d.tenant_id WHERE upper(d.serial)=upper($1)`, [sn]));
    if (!d || d.status !== 'active' || d.tstatus !== 'active' || !d.hr_on) return null;
    await asPlatform((c) => c.query(`UPDATE hr_devices SET last_seen_at=now(), last_ip=$2 WHERE id=$1`, [d.id, clientIp(req)]));
    return d;
  };
  const text = (reply: any, s: string) => reply.header('Content-Type', 'text/plain').send(s);
  /** The first call: the device asks how to talk; it is told to send every attendance reading at once. */
  app.get('/iclock/cdata', async (req, reply) => {
    const d = await find(req);
    if (!d) return reply.code(404).send('unknown device');
    const sn = String((req.query as any).SN);
    return text(reply, [`GET OPTION FROM: ${sn}`, 'ATTLOGStamp=None', 'OPERLOGStamp=9999', 'ATTPHOTOStamp=None', 'ErrorDelay=30', 'Delay=10', 'TransTimes=00:00;14:05',
      'TransInterval=1', 'TransFlag=TransData AttLog', 'Realtime=1', 'Encrypt=None', ''].join('\r\n'));
  });
  app.post('/iclock/cdata', async (req, reply) => {
    const d = await find(req);
    if (!d) return reply.code(404).send('unknown device');
    const table = String((req.query as any).table || '').toUpperCase();
    if (table !== 'ATTLOG') return text(reply, 'OK');
    const { readings } = parseReadings(String(req.body || ''));
    const r = await withTenant(d.tenant_id, (c) => ingest(c, deviceCtx(d), d, readings));
    await asPlatform((c) => c.query(`UPDATE hr_devices SET readings = readings + $2, last_punch_at = coalesce($3, last_punch_at),
        unknown_users = (SELECT coalesce(array_agg(DISTINCT u), '{}') FROM unnest(unknown_users || $4::text[]) u) WHERE id=$1`, [d.id, r.added, r.last, r.unknown.slice(0, 50)]));
    return text(reply, `OK: ${readings.length}`);
  });
  app.get('/iclock/getrequest', async (req, reply) => { await find(req); return text(reply, 'OK'); });
  app.post('/iclock/devicecmd', async (_req, reply) => text(reply, 'OK'));
}

/** The devices in Settings: add one by its serial, see when it last spoke, import a USB file. */
export async function deviceRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('hr'));
  app.get('/hr/devices', { preHandler: need('hr.manage') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const list = await rows<any>(c, `SELECT d.*, b.name AS branch_name FROM hr_devices d JOIN branches b ON b.id=d.branch_id AND b.tenant_id=d.tenant_id WHERE d.tenant_id=$1 ORDER BY d.created_at`, [t.id]);
      const linked = (await row<any>(c, `SELECT count(*)::int AS n FROM hr_employees WHERE tenant_id=$1 AND status='active' AND zk_user IS NOT NULL`, [t.id]))!.n;
      const pub = publicUrlNow();
      return {
        items: list, linked,
        connect: { edition: config.edition, lan: lanOn(), addresses: config.edition === 'desktop' ? lanAddresses() : [], port: config.port, public_host: pub ? pub.replace(/^https?:\/\//, '').replace(/\/.*$/, '') : null },
      };
    });
  });
  const body = z.object({ name: z.string().trim().min(2).max(60), serial: z.string().trim().min(4).max(40).regex(/^[A-Za-z0-9_-]+$/), branch_id: z.string().uuid(), kinds: z.enum(['auto', 'status']).default('auto') });
  app.post('/hr/devices', { preHandler: need('hr.manage') }, async (req) => {
    const t = tenant(req); const b = body.parse(req.body);
    // a serial belongs to one store: checked across stores, because the device is found by it alone
    const taken = await asPlatform((c) => row<any>(c, `SELECT tenant_id FROM hr_devices WHERE upper(serial)=upper($1)`, [b.serial]));
    if (taken) throw errors.conflict('Serial taken', taken.tenant_id === t.id ? 'الجهاز ده متسجل عندك قبل كده' : 'الرقم التسلسلي ده متسجل في محل تاني. راجعه من شاشة «معلومات الجهاز».');
    return withTenant(t.id, async (c) => {
      const d = await row<any>(c, `INSERT INTO hr_devices(tenant_id, branch_id, name, serial, kinds, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [t.id, b.branch_id, b.name, b.serial.toUpperCase(), b.kinds, staff(req)?.name ?? null]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'hr.device_added', branchId: b.branch_id, target: { type: 'hr_device', id: d!.id, label: `${b.name} ${b.serial}` } });
      return d;
    });
  });
  app.put('/hr/devices/:id', { preHandler: need('hr.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ name: z.string().trim().min(2).max(60).optional(), branch_id: z.string().uuid().optional(), kinds: z.enum(['auto', 'status']).optional(), status: z.enum(['active', 'off']).optional(), clear_unknown: z.boolean().optional() }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const d = await row<any>(c, `UPDATE hr_devices SET name=coalesce($3,name), branch_id=coalesce($4,branch_id), kinds=coalesce($5,kinds), status=coalesce($6,status),
          unknown_users = CASE WHEN $7 THEN '{}' ELSE unknown_users END WHERE tenant_id=$1 AND id=$2 RETURNING *`, [t.id, id, b.name ?? null, b.branch_id ?? null, b.kinds ?? null, b.status ?? null, !!b.clear_unknown]);
      if (!d) throw errors.notFound('Device');
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'hr.device_changed', target: { type: 'hr_device', id, label: d.name }, after: b });
      return d;
    });
  });
  app.delete('/hr/devices/:id', { preHandler: need('hr.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    return withTenant(t.id, async (c) => {
      const d = await row<any>(c, `DELETE FROM hr_devices WHERE tenant_id=$1 AND id=$2 RETURNING name, serial`, [t.id, id]);
      if (d) await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'hr.device_removed', target: { type: 'hr_device', id, label: `${d.name} ${d.serial}` } });
      return { ok: true };
    });
  });
  /** The attendance log copied from the device to a USB stick. Readings already in are skipped, so a file can be imported twice. */
  app.post('/hr/devices/import', { preHandler: need('hr.attendance'), bodyLimit: 4 * 1024 * 1024 }, async (req) => {
    const t = tenant(req);
    const b = z.object({ text: z.string().max(4_000_000), branch_id: z.string().uuid(), device_id: z.string().uuid().nullish(), kinds: z.enum(['auto', 'status']).default('auto') }).parse(req.body);
    const { readings, bad } = parseReadings(b.text);
    if (!readings.length) throw errors.validation('Empty', 'الملف مفيهوش بصمات بالشكل اللي الجهاز بيطلّعه');
    if (readings.length > 5000) throw errors.validation('Too many', 'الملف فيه أكتر من 5000 بصمة. صدّر فترة أقصر.');
    return withTenant(t.id, async (c) => {
      const ctx = ctxOf(req);
      const r = await ingest(c, ctx, { branch_id: b.branch_id, kinds: b.kinds, name: 'ملف USB' }, readings);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'hr.device_import', branchId: b.branch_id, target: { type: 'hr_device', id: b.device_id ?? t.id }, after: { readings: readings.length, added: r.added, again: r.again, unknown: r.unknown.length } });
      return { readings: readings.length, added: r.added, again: r.again, unknown: r.unknown, bad };
    });
  });
}
