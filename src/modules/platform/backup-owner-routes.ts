import { FastifyInstance, FastifyRequest } from 'fastify';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { config } from '../../config';
import { pone, pq } from '../../platform/db';
import { errors } from '../../platform/errors';
import { staff } from '../../platform/auth';
import { platformAudit } from '../../platform/audit';
import { backupSettings, findRemovable, runBackup } from '../../platform/backup';
import { listDrives, placeFor, tryPlace } from '../../platform/backup-places';

/**
 * «النسخ الاحتياطي» in the Windows program's settings, for the owner of the shop: where the copy goes on this PC (a drive and a
 * folder), a flash drive to copy to as well, when it runs, and a button to take one now. The platform console keeps the rest
 * (off-site WebDAV, encryption, retention), which a shop owner should not have to think about.
 * Only the desktop edition, only the owner; changes sit behind the owner's password like the rest of Administration.
 */
const KEY = 'backup';
const DEFAULT_FOLDER = 'UPLINKO Backups';

async function current() { return backupSettings((await pone<any>(`SELECT value FROM platform_settings WHERE key=$1`, [KEY]))?.value); }
async function save(next: ReturnType<typeof backupSettings>, by: string | null) {
  await pq(`INSERT INTO platform_settings(key, value, updated_by) VALUES ($1, $2, $3) ON CONFLICT (key) DO UPDATE SET value=$2, updated_by=$3, updated_at=now()`, [KEY, JSON.stringify(next), by]);
}

export async function backupView() {
  const s = await current();
  const [drives, last] = await Promise.all([
    listDrives(s.removable.marker).catch(() => [] as Awaited<ReturnType<typeof listDrives>>),
    pone<any>(`SELECT code, status, finished_at, size_bytes, error, destinations FROM backups WHERE status <> 'running' ORDER BY started_at DESC LIMIT 1`).catch(() => null),
  ]);
  const place = tryPlace(s.local_dir);
  const onDrive = drives.find((d) => s.local_dir.toLowerCase().startsWith(d.root.toLowerCase()) && d.root !== '/') || null;
  const local = (last?.destinations || []).find((x: any) => x.kind === 'local');
  const removable = (last?.destinations || []).find((x: any) => x.kind === 'removable');
  return {
    enabled: s.enabled,
    at: s.at,
    dir: s.local_dir,
    default_dir: config.backupDir,
    default_folder: DEFAULT_FOLDER,
    place: place.ok ? { ok: true, free: place.free, total: place.total } : { ok: false, error_ar: place.error_ar },
    on_drive: onDrive?.root ?? null,
    drives,
    removable: { enabled: s.removable.enabled, marker: s.removable.marker, now: s.removable.enabled ? findRemovable(s) : null },
    last: last ? {
      code: last.code, ok: last.status === 'ok', at: last.finished_at, size: Number(last.size_bytes || 0), error: last.error ?? null,
      path: local?.ok ? local.path : null, fallback: !!local?.fallback, wanted: local?.wanted ?? null, local_error: local && !local.ok ? local.error : null,
      removable: removable ? { ok: !!removable.ok, path: removable.path ?? null, error: removable.error ?? null } : null,
    } : null,
  };
}

export async function backupOwnerRoutes(app: FastifyInstance) {
  const owner = (req: FastifyRequest) => {
    if (config.edition !== 'desktop') throw errors.notFound('Backup settings');
    const s = staff(req);
    if (!s.isOwner) throw errors.denied('Only the owner of the shop can change where backups go', 'النسخ الاحتياطي لصاحب المحل بس.');
    return s;
  };
  const who = (req: FastifyRequest) => { const s = staff(req); return { type: 'user' as const, id: s.id, label: s.username, ip: req.ip }; };

  app.get('/backup', async (req) => { owner(req); return backupView(); });

  /** The place, as a drive and a folder name (or a full path typed by hand), the time, on or off. */
  app.put('/backup', async (req) => {
    const s = owner(req);
    const b = z.object({
      root: z.string().trim().max(200).optional(), folder: z.string().trim().max(80).optional(),
      dir: z.string().trim().max(240).optional(),
      enabled: z.boolean().optional(), at: z.string().regex(/^\d{2}:\d{2}$/).optional(),
    }).parse(req.body);
    const cur = await current();
    let dir = cur.local_dir;
    if (b.dir !== undefined || b.root !== undefined) {
      // a folder NAME on the drive, never a path: the slashes and the characters Windows refuses in a name
      if (b.folder !== undefined && /[<>:"|?*\\/]/.test(b.folder)) throw errors.validation('A folder name, not a path', 'اسم المجلد من غير علامات زي / أو \\ أو : أو ?');
      dir = b.dir !== undefined ? b.dir : placeFor(b.root!, b.folder ?? DEFAULT_FOLDER);
      const t = tryPlace(dir);
      if (!t.ok) throw errors.validation(`Cannot use ${dir}`, t.error_ar);
    }
    const next = backupSettings({ ...cur, local_dir: dir, enabled: b.enabled ?? cur.enabled, at: b.at ?? cur.at });
    await save(next, s.id);
    await platformAudit({ actor: who(req), action: 'backup.place_updated', before: { dir: cur.local_dir, enabled: cur.enabled, at: cur.at }, after: { dir: next.local_dir, enabled: next.enabled, at: next.at } }).catch(() => undefined);
    return backupView();
  });

  /** Take one now. It can take a minute; the answer says where the copy landed. */
  app.post('/backup/run', async (req) => {
    const s = owner(req);
    const r = await runBackup({ trigger: 'manual', by: s.id });
    const local = r.destinations.find((x: any) => x.kind === 'local');
    const removable = r.destinations.find((x: any) => x.kind === 'removable');
    return {
      ok: r.status === 'ok', code: r.code, size: r.size, error: r.error ?? null,
      path: local?.ok ? local.path : null, fallback: !!local?.fallback, local_error: local && !local.ok ? local.error : null,
      removable: removable ? { ok: !!removable.ok, path: removable.path ?? null, error: removable.error ?? null } : null,
      view: await backupView(),
    };
  });

  /** A flash drive (or any drive that is not Windows' own) gets the marker: from now on every backup is also copied to it. */
  app.post('/backup/mark-drive', async (req) => {
    owner(req);
    const b = z.object({ root: z.string().trim().min(1).max(200), on: z.boolean().default(true) }).parse(req.body);
    const cur = await current();
    const drives = await listDrives(cur.removable.marker);
    const d = drives.find((x) => x.root.toLowerCase() === b.root.toLowerCase());
    if (!d) throw errors.validation('No such drive', 'القرص ده مش موجود دلوقتي. اتأكد إنه متركّب وجرّب تاني.');
    if (d.system) throw errors.validation('Not the system drive', 'ده قرص ويندوز نفسه. علامة الفلاشة بتتحط على فلاشة أو هارد خارجي.');
    const marker = path.join(d.root, cur.removable.marker);
    try {
      if (b.on) fs.writeFileSync(marker, 'UPLINKO Retail OS بينسخ هنا نسخة احتياطية من بيانات المحل كل ما الفلاشة دي تكون متركّبة. ماتمسحش الملف ده.\r\n');
      else fs.rmSync(marker, { force: true });
    } catch (e: any) {
      throw errors.validation(`Cannot write the marker: ${e?.message}`, 'مقدرناش نكتب على القرص ده. اتأكد إنه مش محمي من الكتابة.');
    }
    if (!cur.removable.enabled) await save(backupSettings({ ...cur, removable: { ...cur.removable, enabled: true } }), staff(req).id);
    await platformAudit({ actor: who(req), action: b.on ? 'backup.drive_marked' : 'backup.drive_unmarked', after: { root: d.root, label: d.label } }).catch(() => undefined);
    return backupView();
  });
}
