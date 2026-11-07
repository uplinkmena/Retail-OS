import { FastifyInstance } from 'fastify';
import { open, readdir, stat, statfs } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { config, VERSION } from '../../config';
import { pone, pq } from '../../platform/db';
import { errors } from '../../platform/errors';
import { staff } from '../../platform/auth';
import { licenseState } from '../../platform/license';

/**
 * «ابعت تقرير للدعم» — one text file the owner of a Windows copy can send to UPLINKO over WhatsApp when something is wrong.
 *
 * It says what the program is, what machine it runs on, what licence it holds, whether the database and the backups are well,
 * and the last warnings and errors the program wrote. It never carries a sale, a customer, a price or a password: log lines are
 * cut down to a time, a level and a message, and anything that looks like a phone number or an email is masked.
 * Only the desktop edition has it; the owner of the shop is the only one who can ask for it.
 */

const MB = 1024 * 1024;
const fmtBytes = (n: number) => (n >= 1024 * MB ? `${(n / (1024 * MB)).toFixed(1)} GB` : `${Math.round(n / MB)} MB`);

/** An email address, a run of nine digits or more, or three groups of three or four digits (0101 234 5678): a date (2026-11-01) is none of those. */
const scrub = (s: string) => s
  .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
  .replace(/\+?\d{9,}|\b\d{3,4}[\s-]\d{3,4}[\s-]\d{3,4}\b/g, '[number]');

/** One log line, boiled down. The program's own lines are JSON; the service wrapper's and the installer's are plain text. */
export function logLine(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  if (t.startsWith('{')) {
    try {
      const j = JSON.parse(t);
      const level = typeof j.level === 'number' ? j.level : 30;
      const msg = String(j.msg ?? '');
      // ordinary chatter (one line per request) stays out; the lines that say how the program started and what it did to itself stay in
      if (level < 40 && !/migrat|listening|started|licen[cs]e|backup|restor|activat/i.test(msg)) return null;
      const when = typeof j.time === 'number' ? new Date(j.time).toISOString() : '';
      const lv = level >= 60 ? 'FATAL' : level >= 50 ? 'ERROR' : level >= 40 ? 'WARN' : 'INFO';
      const err = j.err ? ` | ${String(j.err.type ?? '')} ${String(j.err.message ?? '')}`.trimEnd() : '';
      const stack = level >= 50 && j.err?.stack ? ` ⏎ ${String(j.err.stack).split('\n').slice(0, 6).join(' ⏎ ')}` : '';
      return `${when} ${lv} ${scrub(`${msg}${err}${stack}`)}`.trim().slice(0, 700);
    } catch { /* not JSON after all: falls through as plain text */ }
  }
  return scrub(t).slice(0, 400);
}

/** The last lines of a file, reading no more than its tail. */
async function tailLines(file: string, maxLines: number): Promise<string[]> {
  const fh = await open(file, 'r');
  try {
    const { size } = await fh.stat();
    const len = Math.min(size, 600 * 1024);
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, size - len);
    return buf.toString('utf8').split(/\r?\n/).map(logLine).filter((l): l is string => !!l).slice(-maxLines);
  } finally { await fh.close(); }
}

/**
 * The program window's own log (desktop/shell/src/guard.rs: did the screen open, what it did when it did not), one per Windows user
 * who opened the program. The server's service account may read every user's folder; only the newest two are taken.
 */
async function windowLogs(): Promise<{ file: string; mtime: Date; size: number }[]> {
  if (process.platform !== 'win32') return [];
  const users = path.win32.join(process.env.SystemDrive || 'C:', '\\', 'Users');
  const found: { file: string; mtime: Date; size: number }[] = [];
  for (const u of await readdir(users).catch(() => [] as string[])) {
    const file = path.win32.join(users, u, 'AppData', 'Local', 'com.uplinko.retailos', 'logs', 'window.log');
    const s = await stat(file).catch(() => null);
    if (s?.isFile()) found.push({ file, mtime: s.mtime, size: s.size });
  }
  return found.sort((a, b) => b.mtime.getTime() - a.mtime.getTime()).slice(0, 2);
}

export async function buildReport(): Promise<string> {
  const out: string[] = [];
  const add = (...l: string[]) => out.push(...l);
  const now = new Date();
  add('UPLINKO Retail OS — تقرير للدعم', `اتعمل: ${now.toISOString()}`, '');

  add('== البرنامج',
    `النسخة: ${VERSION} (${config.edition})`,
    `Node: ${process.version}  شغال من: ${Math.round(process.uptime() / 60)} دقيقة`);

  const mem = { total: os.totalmem(), free: os.freemem() };
  add('', '== الجهاز',
    `النظام: ${os.type()} ${os.release()} ${os.arch()}`,
    `المعالج: ${os.cpus()[0]?.model ?? '?'} × ${os.cpus().length}`,
    `الرام: ${fmtBytes(mem.free)} فاضي من ${fmtBytes(mem.total)}`,
    `الجهاز شغال من: ${Math.round(os.uptime() / 3600)} ساعة`);

  const dataRoot = path.dirname(config.backupDir);
  try {
    const fs = await statfs(dataRoot);
    add(`المساحة على درايف البيانات: ${fmtBytes(fs.bavail * fs.bsize)} فاضية من ${fmtBytes(fs.blocks * fs.bsize)}`);
  } catch { add('المساحة على درايف البيانات: مش معروفة'); }

  try {
    const l = await licenseState(null);
    add('', '== الترخيص',
      `الحالة: ${l.status} (${l.mode})${l.reason ? ` — ${l.reason}` : ''}`,
      `باسم: ${l.customer ?? '—'}   الخطة: ${l.plan ?? '—'}   النوع: ${l.format ?? '—'}`,
      `ينتهي: ${l.expires_at ?? 'مالوش تاريخ انتهاء'}${l.days_left != null ? ` (باقي ${l.days_left} يوم)` : ''}`,
      `الحدود: ${JSON.stringify(l.limits)}`);
  } catch (e: any) { add('', '== الترخيص', `مقدرناش نقراه: ${scrub(String(e?.message ?? e))}`); }

  try {
    const d = await pone<any>(`SELECT pg_database_size(current_database())::bigint AS size,
        (SELECT count(*) FROM schema_migrations)::int AS migrations, (SELECT max(name) FROM schema_migrations) AS last,
        (SELECT count(*) FROM information_schema.tables WHERE table_schema='public')::int AS tables`);
    add('', '== قاعدة البيانات', `الحجم: ${fmtBytes(Number(d?.size ?? 0))}   جداول: ${d?.tables}   تحديثات اتطبقت: ${d?.migrations} (آخرها ${d?.last})`);
    const b = await pq<any>(`SELECT code, status, trigger, size_bytes, started_at, error, destinations FROM backups ORDER BY started_at DESC LIMIT 4`);
    add('', '== النسخ الاحتياطي', b.length ? '' : 'مفيش نسخة اتعملت لسه');
    for (const r of b) {
      const dest = (Array.isArray(r.destinations) ? r.destinations : []).map((x: any) => `${x.kind}:${x.ok ? 'تمام' : 'فشل'}`).join(' ');
      add(`${new Date(r.started_at).toISOString()}  ${r.status}  ${r.trigger}  ${fmtBytes(Number(r.size_bytes))}  ${dest}${r.error ? `  خطأ: ${scrub(String(r.error)).slice(0, 200)}` : ''}`);
    }
  } catch (e: any) { add('', '== قاعدة البيانات', `مقدرناش نقراها: ${scrub(String(e?.message ?? e))}`); }

  // the service wrapper's, the program's and the installer's own logs, newest first
  const logs = path.join(dataRoot, 'logs');
  try {
    const names = (await readdir(logs)).filter((n) => n.toLowerCase().endsWith('.log'));
    const dated = await Promise.all(names.map(async (n) => ({ n, s: await stat(path.join(logs, n)) })));
    for (const f of dated.sort((a, b) => b.s.mtimeMs - a.s.mtimeMs).slice(0, 6)) {
      add('', `== سجل: ${f.n}  (${fmtBytes(f.s.size)}، آخر تعديل ${f.s.mtime.toISOString()})`);
      const lines = await tailLines(path.join(logs, f.n), 150).catch(() => []);
      add(...(lines.length ? lines : ['(مفيش تحذيرات ولا أخطاء)']));
    }
  } catch { add('', '== السجلات', 'مقدرناش نفتح مجلد السجلات'); }

  for (const w of await windowLogs()) {
    add('', `== سجل شباك البرنامج  (${fmtBytes(w.size)}، آخر تعديل ${w.mtime.toISOString()})`);
    const lines = await tailLines(w.file, 80).catch(() => []);
    add(...(lines.length ? lines : ['(فاضي)']));
  }

  add('', 'آخر التقرير. ابعته لـ UPLINKO على واتساب.');
  return out.join('\n');
}

export async function supportReportRoutes(app: FastifyInstance) {
  app.get('/support/report', async (req, reply) => {
    if (config.edition !== 'desktop') throw errors.notFound('Report');
    if (!staff(req).isOwner) throw errors.forbidden('Only the owner of the shop can make this report');
    const body = await buildReport();
    const day = new Date().toISOString().slice(0, 10);
    return reply
      .header('content-type', 'text/plain; charset=utf-8')
      .header('content-disposition', `attachment; filename="UPLINKO-report-${day}.txt"`)
      .header('cache-control', 'no-store')
      .send(body);
  });
}
