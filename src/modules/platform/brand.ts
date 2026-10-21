import { FastifyInstance } from 'fastify';
import fs from 'node:fs';
import { z } from 'zod';
import { asPlatform, pone, row } from '../../platform/db';
import { errors } from '../../platform/errors';
import { platformAudit, platformAuditIn, Actor } from '../../platform/audit';
import { actorOf } from '../../platform/http';
import { platformRole } from '../../platform/auth';
import { IMAGE_TYPES, MAX_IMAGE_BYTES, mediaUrl, storeImage, variantPath } from '../../platform/media';

/**
 * The platform's own face: the name and logo people see wherever the system speaks for itself — the console,
 * the staff sign-in, the browser tab, the icon an installed app gets. A store's own logo still wins on that
 * store's screens (its back office, its shop, its receipts); this one is what shows when nobody else's does.
 *
 * The logo lives in platform_settings('branding') as a media id, and the media row is platform-global
 * (tenant_id NULL), so the ordinary /media door serves it. /brand/icon/{sm,md}.webp is a stable address for
 * the favicon and manifests: it never changes when the logo does, and falls back to the built-in icon.
 */
export const PRODUCT_NAME = 'UPLINKO Retail OS';
const DEFAULT_ICON = '/icons/icon.svg';

type Brand = { name: string; logo_media_id: string | null };
let cached: { at: number; value: Brand } | null = null;

export async function platformBrand(): Promise<Brand> {
  if (cached && Date.now() - cached.at < 30_000) return cached.value;
  const v = (await pone<any>(`SELECT value FROM platform_settings WHERE key='branding'`).catch(() => null))?.value || {};
  // a logo that was deleted underneath us is no logo, not a broken image
  const ok = v.logo_media_id ? await pone<any>(`SELECT 1 FROM media_assets WHERE id=$1 AND tenant_id IS NULL AND status='active'`, [v.logo_media_id]).catch(() => null) : null;
  cached = { at: Date.now(), value: { name: PRODUCT_NAME, logo_media_id: ok ? v.logo_media_id : null } };
  return cached.value;
}

/** What any screen needs to draw the platform brand; the same shape everywhere. */
export async function brandView() {
  const b = await platformBrand();
  return {
    name: b.name,
    logo_url: mediaUrl(b.logo_media_id, 'md'),
    // the stable addresses: these keep working (and fall back) whatever the logo is
    icon_url: b.logo_media_id ? '/brand/icon/sm.webp' : DEFAULT_ICON,
    icon_large_url: b.logo_media_id ? '/brand/icon/md.webp' : DEFAULT_ICON,
  };
}

/** Replaces the platform logo. Exported so an operator can set it from a file without a browser. */
export async function setPlatformLogo(buf: Buffer, mime: string, actor: Actor, name?: string | null): Promise<string> {
  const img = await storeImage(buf, mime, 'logo');
  const id = await asPlatform(async (c) => {
    const m = await row<any>(c, `INSERT INTO media_assets(tenant_id, kind, sha256, mime, bytes, width, height, storage_key, variants, is_public, status, created_by, original_name)
      VALUES (NULL,'logo',$1,$2,$3,$4,$5,$6,$7,true,'active',$8,$9) RETURNING id`,
      [img.sha256, img.mime, img.bytes, img.width, img.height, img.storageKey, JSON.stringify(img.variants), actor.type === 'platform' ? actor.id ?? null : null, (name || 'platform-logo').slice(0, 200)]);
    const cur = (await row<any>(c, `SELECT value FROM platform_settings WHERE key='branding' FOR UPDATE`))?.value || {};
    await c.query(`INSERT INTO platform_settings(key, value, updated_by) VALUES ('branding', $1, $2) ON CONFLICT (key) DO UPDATE SET value=$1, updated_by=$2, updated_at=now()`,
      [JSON.stringify({ ...cur, logo_media_id: m.id }), actor.type === 'platform' ? actor.id ?? null : null]);
    await platformAuditIn(c, { actor, action: 'platform.logo_set', target: { type: 'media', id: m.id }, before: { logo_media_id: cur.logo_media_id ?? null }, after: { logo_media_id: m.id, bytes: img.bytes, width: img.width, height: img.height } });
    return m.id as string;
  });
  cached = null;
  return id;
}

export async function clearPlatformLogo(actor: Actor): Promise<void> {
  await asPlatform(async (c) => {
    const cur = (await row<any>(c, `SELECT value FROM platform_settings WHERE key='branding' FOR UPDATE`))?.value || {};
    if (!cur.logo_media_id) return;
    await c.query(`UPDATE platform_settings SET value=$1, updated_by=$2, updated_at=now() WHERE key='branding'`,
      [JSON.stringify({ ...cur, logo_media_id: null }), actor.type === 'platform' ? actor.id ?? null : null]);
    await platformAuditIn(c, { actor, action: 'platform.logo_removed', before: { logo_media_id: cur.logo_media_id }, after: { logo_media_id: null } });
  });
  cached = null;
}

/** Inside the platform console (behind its guard): see, replace and remove the logo. */
export async function platformBrandRoutes(p: FastifyInstance) {
  p.addContentTypeParser(IMAGE_TYPES, { parseAs: 'buffer', bodyLimit: MAX_IMAGE_BYTES }, (_req, body, done) => done(null, body));
  p.get('/settings/branding', async () => brandView());
  p.post('/settings/branding/logo', { preHandler: platformRole('owner'), bodyLimit: MAX_IMAGE_BYTES }, async (req) => {
    const mime = String(req.headers['content-type'] || '').split(';')[0].trim();
    if (!Buffer.isBuffer(req.body)) throw errors.badMedia();
    let name: string | null = null;
    try { name = decodeURIComponent(String(req.headers['x-file-name'] || '')) || null; } catch { /* a bad name is no name */ }
    await setPlatformLogo(req.body as Buffer, mime, actorOf(req), name);
    return brandView();
  });
  p.delete('/settings/branding/logo', { preHandler: platformRole('owner') }, async (req) => {
    await clearPlatformLogo(actorOf(req));
    return brandView();
  });
}

/** The open door: every page (signed in or not, store or platform) may ask what the platform looks like. */
export async function publicBrandRoutes(app: FastifyInstance) {
  app.get('/api/v1/brand', async () => brandView());
  app.get('/brand/icon/:file', async (req, reply) => {
    const p = z.object({ file: z.enum(['sm.webp', 'md.webp']) }).safeParse(req.params);
    if (!p.success) return reply.code(404).send({ error: 'not_found' });
    const b = await platformBrand();
    const m = b.logo_media_id ? await pone<any>(`SELECT storage_key FROM media_assets WHERE id=$1`, [b.logo_media_id]) : null;
    const file = m ? variantPath(m.storage_key, p.data.file.replace('.webp', '')) : null;
    // short cache: the address stays the same when the logo changes, so browsers must ask again soon
    if (!file) return reply.header('Cache-Control', 'public, max-age=300').redirect(DEFAULT_ICON, 302);
    reply.header('Content-Type', 'image/webp').header('Cache-Control', 'public, max-age=300').header('X-Content-Type-Options', 'nosniff');
    return reply.send(fs.createReadStream(file));
  });
  /** The staff app and POS as an installed app: the platform's name and icon (a shop's own app has its own). */
  app.get('/app.webmanifest', async (_req, reply) => {
    const b = await brandView();
    reply.header('Content-Type', 'application/manifest+json').header('Cache-Control', 'public, max-age=300');
    return {
      name: b.name, short_name: 'Retail OS', lang: 'ar', dir: 'rtl', start_url: '/', scope: '/', display: 'standalone',
      theme_color: '#0E1013', background_color: '#0E1013',
      icons: b.logo_url
        ? [{ src: '/brand/icon/sm.webp', sizes: '128x128', type: 'image/webp', purpose: 'any' }, { src: '/brand/icon/md.webp', sizes: '512x512', type: 'image/webp', purpose: 'any' }]
        : [{ src: DEFAULT_ICON, sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
    };
  });
}
