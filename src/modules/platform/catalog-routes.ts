import { FastifyInstance } from 'fastify';
import { newChallenge, statusCode } from '../../platform/offline-activation';
import { VERSION } from '../../config';
import { z } from 'zod';
import { asPlatform, pone, pq, row } from '../../platform/db';
import { errors } from '../../platform/errors';
import { platformAudit, platformAuditIn } from '../../platform/audit';
import { actorOf, idParam, like, page } from '../../platform/http';
import { platformRole } from '../../platform/auth';
import { mediaUrl } from '../../platform/media';
import { approveContribution } from '../catalog/service';
import { fallbackUrl, publicUrl, setPublicUrl } from '../../platform/public-url';
import fs from 'fs';
import path from 'path';
import * as lic from '../../platform/license';
import { publicAiSettings, setAiSettings } from '../assistant/service';
import { endSupport, listSupport, openSupport } from '../../platform/support';
import { ccKeys, ccWhoami, publicCcSettings, setCcSettings, updateNews } from '../../platform/control-center';
import { backupSettings, findRemovable, publicBackupSettings, runBackup, safeDir, testWebdav, verifyBackup } from '../../platform/backup';

/** UPLINK review of the shared barcode catalogue (name + photo only; stores never see who contributed). */
export async function platformCatalogRoutes(p: FastifyInstance) {
  p.get('/catalog/contributions', async (req) => {
    const f = z.object({ status: z.enum(['pending', 'approved', 'rejected', 'superseded']).default('pending'), q: z.string().max(80).optional() }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    const params: any[] = [f.status]; let where = 'k.status=$1';
    if (f.q) { params.push(like(f.q)); where += ` AND (k.name ILIKE $2 OR k.barcode ILIKE $2)`; }
    const total = (await pone<any>(`SELECT count(*)::int AS n FROM global_contributions k WHERE ${where}`, params))!.n;
    const items = await pq<any>(`SELECT k.id, k.barcode, k.name, k.brand_name, k.media_id, k.status, k.reason, k.created_at, k.reviewed_at, t.name AS store_name, t.code AS store_code,
        gp.name AS current_name, CASE WHEN gm.status='active' THEN gp.image_media_id END AS current_image
      FROM global_contributions k LEFT JOIN tenants t ON t.id=k.tenant_id LEFT JOIN global_products gp ON gp.barcode=k.barcode LEFT JOIN media_assets gm ON gm.id=gp.image_media_id
      WHERE ${where} ORDER BY k.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, limit, offset]);
    const pending = (await pone<any>(`SELECT count(*)::int AS n FROM global_contributions WHERE status='pending'`))!.n;
    return { total, pending, items: items.map((x) => ({ ...x, image_url: mediaUrl(x.media_id, 'md'), current_image_url: mediaUrl(x.current_image, 'sm') })) };
  });

  p.post('/catalog/contributions/:id/approve', { preHandler: platformRole('owner', 'admin') }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({ name: z.string().trim().min(1).max(160).optional(), name_en: z.string().trim().max(160).nullish(), brand_name: z.string().trim().max(80).nullish() }).parse(req.body || {});
    return asPlatform((c) => approveContribution(c, id, actorOf(req), b));
  });

  p.post('/catalog/contributions/:id/reject', { preHandler: platformRole('owner', 'admin') }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({ reason: z.string().trim().min(3).max(300) }).parse(req.body);
    return asPlatform(async (c) => {
      const k = await row<any>(c, `SELECT * FROM global_contributions WHERE id=$1 FOR UPDATE`, [id]);
      if (!k) throw errors.notFound('Contribution');
      if (k.status !== 'pending') throw errors.state('Already reviewed', 'تمت مراجعة هذا الاقتراح من قبل');
      await c.query(`UPDATE global_contributions SET status='rejected', reason=$2, reviewed_by=$3, reviewed_at=now() WHERE id=$1`, [id, b.reason, actorOf(req).id]);
      await c.query(`UPDATE media_assets SET status='rejected' WHERE id=$1 AND tenant_id IS NULL`, [k.media_id]);
      await platformAuditIn(c, { tenantId: k.tenant_id, actor: actorOf(req), action: 'catalog.rejected', target: { type: 'contribution', id, label: `${k.barcode} ${k.name}` }, reason: b.reason });
      return { ok: true };
    });
  });

  p.get('/catalog/products', async (req) => {
    const f = z.object({ q: z.string().max(80).optional() }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    const params: any[] = []; let where = 'true';
    if (f.q) { params.push(like(f.q)); where = `(gp.name ILIKE $1 OR gp.barcode ILIKE $1 OR gp.brand_name ILIKE $1)`; }
    const total = (await pone<any>(`SELECT count(*)::int AS n FROM global_products gp WHERE ${where}`, params))!.n;
    const items = await pq<any>(`SELECT gp.*, m.status AS image_status FROM global_products gp LEFT JOIN media_assets m ON m.id=gp.image_media_id WHERE ${where} ORDER BY gp.updated_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, limit, offset]);
    return { total, items: items.map((x) => ({ ...x, image_url: x.image_status === 'active' ? mediaUrl(x.image_media_id, 'md') : null })) };
  });

  p.put('/catalog/products/:id', { preHandler: platformRole('owner', 'admin') }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({ name: z.string().trim().min(1).max(160), name_en: z.string().trim().max(160).nullish(), brand_name: z.string().trim().max(80).nullish(), status: z.enum(['approved', 'hidden']) }).parse(req.body);
    return asPlatform(async (c) => {
      const cur = await row<any>(c, `SELECT * FROM global_products WHERE id=$1 FOR UPDATE`, [id]);
      if (!cur) throw errors.notFound('Catalogue product');
      await c.query(`UPDATE global_products SET name=$2, name_en=$3, brand_name=$4, status=$5 WHERE id=$1`, [id, b.name, b.name_en ?? null, b.brand_name ?? null, b.status]);
      await platformAuditIn(c, { actor: actorOf(req), action: 'catalog.product_updated', target: { type: 'global_product', id, label: `${cur.barcode} ${b.name}` }, before: { name: cur.name, status: cur.status }, after: b });
      return { ok: true };
    });
  });

  /**
   * The address the outside world reaches this system at. Every link that leaves the building — a supplier's
   * order, a customer's booking page, the weekly basket — is built from it, so the day a real domain exists
   * it is typed here once instead of redeployed. Empty means "use whatever the deployment was given".
   */
  p.get('/settings/public-url', async () => ({
    url: (await pone<any>(`SELECT value FROM platform_settings WHERE key='public_url'`))?.value?.url || '',
    fallback: fallbackUrl(),
    effective: await publicUrl(),
  }));
  p.put('/settings/public-url', { preHandler: platformRole('owner') }, async (req) => {
    const b = z.object({ url: z.string().trim().max(200) }).parse(req.body);
    if (b.url && !/^https?:\/\/[a-z0-9.-]+(:\d+)?(\/.*)?$/i.test(b.url)) {
      throw errors.validation('That is not an address', 'اكتب العنوان كامل، مثال: https://trendora.example.com');
    }
    const effective = await setPublicUrl(b.url || null, actorOf(req).id ?? null);
    await platformAudit({ actor: actorOf(req), action: 'platform.public_url_set', after: { url: b.url, effective } });
    return { url: b.url, fallback: fallbackUrl(), effective };
  });

  /* ---------------- the licence this copy runs under ---------------- */

  /**
   * Everything a screen needs to explain the state to a person: what the installation runs under, what each
   * shop runs under, what is already used against each ceiling, and the history. The signed tokens are
   * included on purpose — they are receipts, not secrets. The Control Center credential is not.
   */
  p.get('/license', async () => {
    const [state, token, install, cc] = await Promise.all([
      lic.licenseState(null), lic.licenseToken(null), lic.installId(), publicCcSettings(),
    ]);
    const used = await lic.installationCounts();
    const stores = await pq<any>(`SELECT t.id, t.code, t.name, l.code AS license_code, l.source, l.format, l.state, l.mode,
                                         l.expires_at, l.renew_by, l.limits, l.checked_at
                                  FROM tenants t LEFT JOIN licenses l ON l.tenant_id = t.id
                                  WHERE t.status <> 'deleted' ORDER BY t.code`);
    const events = await pq<any>(`SELECT at, event, license_id, status, detail FROM license_events ORDER BY at DESC LIMIT 20`);
    return { state, token, install_id: install, fingerprint: lic.fingerprint(install), control_center: cc, update: await updateNews(), used, stores, events };
  });

  const licenseBody = z.object({ key: z.string().trim().min(20).max(8000), tenant_id: z.string().uuid().nullish() });

  /** A token typed or pasted by hand — the path that works on a machine with no line at all. */
  p.put('/license', { preHandler: platformRole('owner') }, async (req) => {
    const b = licenseBody.parse(req.body);
    const state = await lic.saveLicense(b.key, { tenantId: b.tenant_id ?? null, actor: actorOf(req).id ?? null });
    await platformAudit({ actor: actorOf(req), action: 'license.installed', after: { license_id: state.license_id, status: state.status, mode: state.mode, tenant_id: b.tenant_id ?? null, expires_at: state.expires_at } });
    return { state };
  });

  /**
   * The code this machine reads out to UPLINK when it has no line.
   *
   * Issued fresh every time, because the nonce it carries is what stops an old grant — kept on somebody's
   * phone — from reactivating a till that was deliberately released. The answer comes back through
   * PUT /license like any other licence, since to everything downstream that is what it is.
   */
  p.post('/license/offline-challenge', { preHandler: platformRole('owner') }, async (req) => {
    const b = z.object({ want: z.enum(['activate', 'renew', 'release']).default('activate') }).parse(req.body || {});
    const ch = await newChallenge(b.want);
    await platformAudit({ actor: actorOf(req), action: 'license.offline_challenge', after: { want: ch.want, machine: ch.machine } });
    return ch;
  });

  /**
   * What this machine would read out to UPLINK when something is wrong and there is no line to ask over.
   *
   * Everything in it is already on this screen; the point is that thirty characters travel down a phone and
   * a screenshot does not.
   */
  p.get('/license/status-code', { preHandler: platformRole('owner') }, async () => {
    const s = await lic.licenseState(null);
    const backup = await pone<any>(`SELECT max(finished_at) AS at FROM backups WHERE status='ok'`).catch(() => null);
    const days = backup?.at ? Math.floor((Date.now() - new Date(backup.at).getTime()) / 86400000) : null;
    const regs = await pone<any>(`SELECT count(*) n FROM registers WHERE status='active'`).catch(() => ({ n: 0 }));
    const out = await statusCode({
      version: VERSION, state: s.status === 'ok' ? 'ok' : s.status === 'grace' ? 'grace'
        : s.mode === 'suspended' ? 'suspended' : s.mode === 'blocked' ? 'blocked'
        : s.status === 'none' ? 'none' : 'expired',
      daysLeft: s.days_left ?? null, readOnly: !!s.read_only, blocked: !!s.blocked,
      backupDaysAgo: days, clockSuspect: false,
      registers: Number(regs?.n || 0), pendingDocs: 0, lastError: 0,
    });
    return { ...out, shown: { version: VERSION, state: s.status, days_left: s.days_left ?? null, backup_days_ago: days } };
  });

  p.delete('/license', { preHandler: platformRole('owner') }, async (req) => {
    const q = z.object({ tenant_id: z.string().uuid().nullish() }).parse(req.query || {});
    await lic.clearLicense(actorOf(req).id ?? null, q.tenant_id ?? null);
    await platformAudit({ actor: actorOf(req), action: 'license.cleared', after: { tenant_id: q.tenant_id ?? null } });
    return { state: await lic.licenseState(q.tenant_id ?? null) };
  });

  /**
   * Where UPLINK Control Center lives, and the system credential it issued for this product. The credential
   * is write-only from here: it is never returned, only reported as present, like every other secret.
   */
  p.put('/license/control-center', { preHandler: platformRole('owner') }, async (req) => {
    const b = z.object({
      url: z.string().trim().max(300),
      /** Absent or null means "keep the one you have"; an empty string means "forget it". */
      key: z.string().trim().max(200).nullish(),
      instance_id: z.string().trim().max(120).nullish(),
    }).parse(req.body);
    await setCcSettings({ url: b.url, key: b.key ?? null, instance_id: b.instance_id ?? undefined }, actorOf(req).id ?? null);
    await platformAudit({ actor: actorOf(req), action: 'license.control_center_set', after: { url: b.url, has_key: b.key === undefined || b.key === null ? undefined : !!b.key } });
    return { control_center: await publicCcSettings() };
  });

  /** Checks the credential and pulls the public keys, so a wrong key is found now and not at renewal time. */
  p.post('/license/control-center/check', { preHandler: platformRole('owner', 'admin') }, async () => {
    const who = await ccWhoami();
    const keys = await ccKeys(true);
    return { ok: true, system: who?.system ?? null, scopes: who?.scopes ?? [], keys: Object.keys(keys) };
  });

  /** First contact: hand over the customer's key, come back with a leased licence for that shop. */
  p.post('/license/activate', { preHandler: platformRole('owner') }, async (req) => {
    const b = z.object({ key: z.string().trim().min(6).max(8000), tenant_id: z.string().uuid().nullish() }).parse(req.body);
    const state = await lic.activate(b.key, { tenantId: b.tenant_id ?? null, actor: actorOf(req).id ?? null });
    await platformAudit({ actor: actorOf(req), action: 'license.activated', after: { license_id: state.license_id, status: state.status, tenant_id: b.tenant_id ?? null, expires_at: state.expires_at } });
    return { state };
  });

  /** Renewal, and the one thing the network is genuinely needed for: hearing that a licence was withdrawn. */
  p.post('/license/renew', { preHandler: platformRole('owner', 'admin') }, async (req) => {
    const b = z.object({ tenant_id: z.string().uuid().nullish() }).parse(req.body || {});
    return { state: await lic.renewLease(b.tenant_id ?? null, actorOf(req).id ?? null) };
  });

  /* ---------------- letting UPLINK in, on purpose ---------------- */

  p.get('/support', { preHandler: platformRole('owner', 'admin') }, async () => listSupport());

  /** Only an owner may open the door, and the code comes back exactly once. */
  p.post('/support', { preHandler: platformRole('owner') }, async (req) => {
    const b = z.object({ hours: z.coerce.number().int().min(1).max(72).default(8), note: z.string().trim().max(200).nullish() }).parse(req.body || {});
    const r = await openSupport({ hours: b.hours, note: b.note ?? null, by: actorOf(req).id ?? null, actor: actorOf(req) });
    return { session: r.session, code: r.code };
  });

  p.delete('/support/:id', { preHandler: platformRole('owner') }, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    await endSupport(id, actorOf(req).id ?? null, actorOf(req));
    return listSupport();
  });

  /* ---------------- the assistant's model ---------------- */

  p.get('/assistant', async () => ({ settings: await publicAiSettings() }));

  /** Anything that speaks the OpenAI chat API. The key is sealed and never returned. */
  p.put('/assistant', { preHandler: platformRole('owner') }, async (req) => {
    const b = z.object({ base_url: z.string().trim().max(300), model: z.string().trim().max(120), api_key: z.string().trim().max(400).nullish(), daily_cap: z.coerce.number().int().min(1).max(2000).optional(), max_tool_calls: z.coerce.number().int().min(1).max(12).optional() }).parse(req.body);
    await setAiSettings({ ...b, api_key: b.api_key ?? null }, actorOf(req).id ?? null);
    await platformAudit({ actor: actorOf(req), action: 'assistant.settings_updated', after: { base_url: b.base_url, model: b.model, has_key: b.api_key === undefined || b.api_key === null ? undefined : !!b.api_key } });
    return { settings: await publicAiSettings() };
  });

  /* ---------------- backups ---------------- */

  p.get('/backups', async () => {
    const raw = (await pone<any>(`SELECT value FROM platform_settings WHERE key='backup'`))?.value;
    const s = backupSettings(raw);
    const items = await pq<any>(`SELECT * FROM backups ORDER BY started_at DESC LIMIT 50`);
    const sums = await pone<any>(`SELECT count(*)::int AS runs, count(*) FILTER (WHERE status='failed')::int AS failed, coalesce(sum(size_bytes),0)::bigint AS bytes FROM backups`);
    let disk: any = null;
    try {
      const st = fs.statfsSync(s.local_dir);
      disk = { free: Number(st.bsize) * Number(st.bavail), total: Number(st.bsize) * Number(st.blocks) };
    } catch { /* the folder may not exist until the first run */ }
    return {
      settings: publicBackupSettings(s),
      items,
      counts: { runs: sums!.runs, failed: sums!.failed, bytes: Number(sums!.bytes) },
      removable_now: s.removable.enabled ? findRemovable(s) : null,
      disk,
    };
  });

  p.put('/backups/settings', { preHandler: platformRole('owner') }, async (req) => {
    const b = z.object({
      enabled: z.boolean(),
      at: z.string().regex(/^\d{2}:\d{2}$/),
      local_dir: z.string().trim().min(1).max(200),
      keep_local: z.coerce.number().int().min(0).max(3650),
      removable: z.object({
        enabled: z.boolean(), marker: z.string().trim().min(1).max(60),
        roots: z.array(z.string().trim().min(1).max(200)).max(8), keep: z.coerce.number().int().min(0).max(3650),
      }),
      remote: z.object({
        kind: z.enum(['none', 'webdav']), url: z.string().trim().max(300), user: z.string().trim().max(120),
        /** Absent means "keep the one you have"; an empty string means "forget it". */
        password: z.string().max(300).nullish(),
        dir: z.string().trim().max(120), keep: z.coerce.number().int().min(0).max(3650),
        /** A certificate is public, so it round-trips like any other field — it is not a secret to hide. */
        ca_cert: z.string().trim().max(20000).nullish(),
        /** sha256//BASE64 — the server's own key, pinned on purpose by somebody who looked at it. */
        pin: z.string().trim().max(200).regex(/^(sha256\/\/[A-Za-z0-9+/=]+)?$/, 'A pin looks like sha256//…').nullish(),
      }),
      encrypt: z.boolean(),
      passphrase: z.string().max(200).nullish(),
    }).parse(req.body);
    if (!safeDir(b.local_dir)) throw errors.validation('That is not a place to write backups', 'المسار لازم يكون كامل ومش جوه /proc أو /sys أو /dev');
    const cur = backupSettings((await pone<any>(`SELECT value FROM platform_settings WHERE key='backup'`))?.value);
    const next = backupSettings({
      ...b,
      remote: {
        ...b.remote,
        password: b.remote.password == null ? cur.remote.password : b.remote.password,
        ca_cert: b.remote.ca_cert == null ? cur.remote.ca_cert : b.remote.ca_cert,
        pin: b.remote.pin == null ? cur.remote.pin : b.remote.pin,
      },
      passphrase: b.passphrase == null ? cur.passphrase : b.passphrase,
    });
    if (next.encrypt && !next.passphrase) throw errors.validation('A passphrase is needed to encrypt', 'التشفير محتاج كلمة سرية — ومن غيرها مفيش استرجاع، فاحفظها في مكان أمان');
    await pq(`INSERT INTO platform_settings(key, value, updated_by) VALUES ('backup', $1, $2) ON CONFLICT (key) DO UPDATE SET value=$1, updated_by=$2, updated_at=now()`,
      [JSON.stringify(next), actorOf(req).id ?? null]);
    await platformAudit({
      actor: actorOf(req), action: 'backup.settings_updated',
      after: { enabled: next.enabled, at: next.at, local_dir: next.local_dir, keep_local: next.keep_local, removable: next.removable.enabled, remote: next.remote.kind, encrypted: next.encrypt },
    });
    return { settings: publicBackupSettings(next) };
  });

  /**
   * Knocks on the other server's door with what is saved, so a wrong address or a mistyped app password is
   * found the moment it is typed rather than at three in the morning when nobody is watching.
   */
  p.post('/backups/test', { preHandler: platformRole('owner', 'admin') }, async () => {
    const s = backupSettings((await pone<any>(`SELECT value FROM platform_settings WHERE key='backup'`))?.value);
    return testWebdav(s);
  });

  /** Takes one now. It can take a while, so the row appears first and fills in as it goes. */
  p.post('/backups/run', { preHandler: platformRole('owner', 'admin') }, async (req, reply) => {
    const out = await runBackup({ trigger: 'manual', by: actorOf(req).id ?? null });
    reply.code(out.status === 'ok' ? 201 : 200);
    return out;
  });

  /** Restores a copy into a scratch database and counts what came back. */
  p.post('/backups/:id/verify', { preHandler: platformRole('owner', 'admin') }, async (req) => {
    const { id } = idParam.parse(req.params);
    return verifyBackup(id);
  });

  /** The file itself, for somebody who wants it on their own machine. Owners only, and it is logged. */
  p.get('/backups/:id/download', { preHandler: platformRole('owner') }, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const b = await pone<any>(`SELECT * FROM backups WHERE id=$1`, [id]);
    if (!b) throw errors.notFound('Backup');
    const local = (b.destinations || []).find((x: any) => x.kind === 'local' && x.ok && x.path);
    if (!local || !fs.existsSync(local.path)) throw errors.notFound('Backup file');
    await platformAudit({ actor: actorOf(req), action: 'backup.downloaded', target: { type: 'backup', id, label: b.code } });
    reply.header('Content-Type', 'application/octet-stream')
      .header('Content-Disposition', `attachment; filename="${path.basename(local.path)}"`)
      .header('Cache-Control', 'no-store');
    return fs.createReadStream(local.path);
  });

  p.get('/catalog/settings', async () => (await pone<any>(`SELECT value FROM platform_settings WHERE key='global_catalog'`))?.value || { auto_approve: false });
  p.put('/catalog/settings', { preHandler: platformRole('owner') }, async (req) => {
    const b = z.object({ auto_approve: z.boolean() }).parse(req.body);
    await pq(`INSERT INTO platform_settings(key, value, updated_by) VALUES ('global_catalog', $1, $2) ON CONFLICT (key) DO UPDATE SET value=$1, updated_by=$2, updated_at=now()`, [JSON.stringify(b), actorOf(req).id]);
    await platformAudit({ actor: actorOf(req), action: 'catalog.settings_updated', after: b });
    return b;
  });
}
