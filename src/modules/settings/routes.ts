import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { row, withTenant } from '../../platform/db';
import { auditIn, snapshot } from '../../platform/audit';
import { actorOf, hexColor, optText, phone } from '../../platform/http';
import { need, tenant, staff } from '../../platform/auth';
import { errors } from '../../platform/errors';
import { IMAGE_TYPES, MAX_IMAGE_BYTES, mediaUrl, storeImage, heroUrls } from '../../platform/media';
import { DECOR_KEYS, DECORS, LOOK_KEYS, LOOKS } from '../../catalog/themes';
import { templateByCode } from '../../catalog/templates';
import { MENU_LOCKED } from '../../catalog/menu';
import { payQr } from '../../catalog/pay-qr';
import { receiptIn, receiptSettings, qrRows } from '../pos/receipt';
import { publicUrl } from '../../platform/public-url';
import { config } from '../../config';
import { lanAddresses, lanOn, setLan } from '../../platform/network';
import { pulseNow, pulseState, setPulse } from '../../platform/sales-pulse';

const PROFILE_COLS = 'name, legal_name, tax_number, commercial_register, phone, email, website, city, address, currency, timezone, locale, country';

async function load(tenantId: string) {
  return withTenant(tenantId, (c) => row<any>(c, `SELECT id, code, slug, business_template, ${PROFILE_COLS}, branding, settings, created_at FROM tenants WHERE id=$1`, [tenantId]));
}
function view(t: any) {
  const tpl = templateByCode(t.business_template);
  return { ...t, template_name: tpl?.ar ?? t.business_template, branding: { ...t.branding, logo_url: mediaUrl(t.branding?.logo_media_id, 'md'), hero_urls: heroUrls(t.branding) }, looks: LOOKS, decors: DECORS, receipt: receiptSettings(t.settings, t.branding) };
}

/** Updates a JSON column key-by-key inside one store transaction, auditing the before/after. */
async function patchStore(req: FastifyRequest, action: string, apply: (cur: any) => { sql: string; params: any[] }, pick: (t: any) => any) {
  const t = tenant(req);
  return withTenant(t.id, async (c) => {
    const cur = await row<any>(c, `SELECT ${PROFILE_COLS}, branding, settings FROM tenants WHERE id=$1 FOR UPDATE`, [t.id]);
    const { sql, params } = apply(cur);
    const next = await row<any>(c, `UPDATE tenants SET ${sql} WHERE id=$1 RETURNING ${PROFILE_COLS}, branding, settings`, [t.id, ...params]);
    await auditIn(c, { tenantId: t.id, actor: actorOf(req), action, target: { type: 'store', id: t.id, label: t.name }, before: pick(cur), after: pick(next) });
    return next;
  });
}

export async function settingsRoutes(app: FastifyInstance) {
  // raw image bodies for logo upload (validated and re-encoded in storeImage)
  app.addContentTypeParser(IMAGE_TYPES, { parseAs: 'buffer', bodyLimit: MAX_IMAGE_BYTES }, (_req, body, done) => done(null, body));

  app.get('/settings', { preHandler: need('settings.view') }, async (req) => view(await load(tenant(req).id)));

  app.put('/settings/profile', { preHandler: need('settings.manage') }, async (req) => {
    const b = z.object({ name: z.string().trim().min(2).max(120), legal_name: optText(160), tax_number: optText(40), commercial_register: optText(40), phone, email: z.string().trim().email().max(160).nullish().or(z.literal('')).transform((v) => v || null), website: optText(200), city: optText(80), address: optText(300) }).parse(req.body);
    await patchStore(req, 'store.profile_updated', () => ({ sql: 'name=$2, legal_name=$3, tax_number=$4, commercial_register=$5, phone=$6, email=$7, website=$8, city=$9, address=$10', params: [b.name, b.legal_name, b.tax_number, b.commercial_register, b.phone, b.email, b.website, b.city, b.address] }), (x) => snapshot(x, ['branding', 'settings']));
    return view(await load(tenant(req).id));
  });

  app.put('/settings/localization', { preHandler: need('settings.manage') }, async (req) => {
    const b = z.object({ currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/), timezone: z.string().trim().min(3).max(60), locale: z.enum(['ar', 'en']), country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/) }).parse(req.body);
    try { new Intl.DateTimeFormat('en', { timeZone: b.timezone }); } catch { throw errors.validation('Unknown timezone', 'المنطقة الزمنية غير معروفة'); }
    await patchStore(req, 'store.localization_updated', () => ({ sql: 'currency=$2, timezone=$3, locale=$4, country=$5', params: [b.currency, b.timezone, b.locale, b.country] }), (x) => ({ currency: x.currency, timezone: x.timezone, locale: x.locale, country: x.country }));
    return view(await load(tenant(req).id));
  });

  app.put('/settings/branding', { preHandler: need('settings.manage') }, async (req) => {
    const b = z.object({ look: z.enum(LOOK_KEYS as [string, ...string[]]), mode: z.enum(['light', 'dark', 'auto']), brand: hexColor, side: z.enum(['dark', 'light']).optional(), decor: z.enum(DECOR_KEYS as [string, ...string[]]).nullable().optional(), receipt_header: optText(300), receipt_footer: optText(300),
      // the first screen's picture: the drawing of the goods, a professional photograph of the trade, or the owner's own (web/src/ui/decor/hero.ts)
      hero: z.enum(['art', 'photo', 'own']).optional(), hero_pick: z.number().int().min(0).max(19).optional() }).parse(req.body);
    await patchStore(req, 'store.branding_updated', (cur) => ({ sql: 'branding=$2', params: [JSON.stringify({ ...cur.branding, ...b })] }), (x) => x.branding);
    return view(await load(tenant(req).id));
  });

  /** The receipt's QR for the designer's preview: the store's app link, or the store's own link. */
  app.get('/settings/receipt/qr', { preHandler: need('settings.view') }, async (req) => {
    const q = z.object({ kind: z.enum(['shop', 'custom']), url: z.string().trim().url().max(300).optional() }).parse(req.query || {});
    const text = q.kind === 'shop' ? `${await publicUrl()}/s/${(await load(tenant(req).id)).slug}` : q.url;
    if (!text) throw errors.validation('url required', 'اكتب الرابط');
    return { text, rows: qrRows(text) };
  });

  app.put('/settings/receipt', { preHandler: need('settings.manage') }, async (req) => {
    const b = receiptIn.parse(req.body);
    await patchStore(req, 'store.receipt_updated', (cur) => ({ sql: 'settings=$2', params: [JSON.stringify({ ...cur.settings, receipt: b })] }), (x) => x.settings?.receipt ?? null);
    return view(await load(tenant(req).id));
  });

  app.put('/settings/tax', { preHandler: need('settings.manage') }, async (req) => {
    const b = z.object({ enabled: z.boolean(), rate: z.number().min(0).max(100), inclusive: z.boolean() }).parse(req.body);
    await patchStore(req, 'store.tax_updated', (cur) => ({ sql: 'settings=$2', params: [JSON.stringify({ ...cur.settings, tax: b })] }), (x) => x.settings?.tax ?? null);
    return view(await load(tenant(req).id));
  });

  /**
   * Settings › «القايمة الجانبية»: the pages the owner hides from everyone's side menu (a roastery that never uses «الطلبات»).
   * Only the menu: a hidden page still opens by its address and from the search (Ctrl K). The first screen and Settings never hide.
   */
  app.put('/settings/menu', { preHandler: need('settings.manage') }, async (req) => {
    const b = z.object({ hidden: z.array(z.string().trim().regex(/^\/[a-z0-9/_-]{0,80}$/)).max(200) }).parse(req.body);
    const hidden = [...new Set(b.hidden)].filter((p) => !MENU_LOCKED.includes(p)).sort();
    await patchStore(req, 'store.menu_updated', (cur) => ({ sql: 'settings=$2', params: [JSON.stringify({ ...cur.settings, menu_hidden: hidden })] }), (x) => x.settings?.menu_hidden ?? []);
    return { hidden };
  });

  /**
   * «الشبكة» on the Windows program: open it to the shop's network (a second till, a tablet, the TV, the wallets phone) or close it.
   * The server restarts itself a moment after answering, to listen where it should; the window reconnects by itself.
   */
  app.put('/settings/network', { preHandler: need('settings.manage') }, async (req) => {
    if (config.edition !== 'desktop') throw errors.state('Desktop only', 'ده لبرنامج الويندوز بس');
    if (!staff(req).isOwner) throw errors.denied('Owner only', 'صاحب المحل بس اللي يفتح البرنامج على الشبكة');
    const b = z.object({ lan: z.boolean() }).parse(req.body);
    const was = lanOn();
    const r = await setLan(b.lan);
    await withTenant(tenant(req).id, (c) => auditIn(c, { tenantId: tenant(req).id, actor: actorOf(req), action: b.lan ? 'store.network_opened' : 'store.network_closed', before: { lan: was }, after: { lan: b.lan, firewall: r.firewall } }));
    if (was !== b.lan) setTimeout(() => process.exit(3), 1200).unref();
    return { lan: b.lan, firewall: r.firewall, restarting: was !== b.lan, addresses: lanAddresses(), port: config.port };
  });

  /** «المبيعات على موبايلك» (the Windows program): today's summary to the owner's UPLINKO account every ten minutes, when switched on. */
  app.get('/settings/sales-pulse', { preHandler: need('settings.manage') }, async () => ({ edition: config.edition, ...(await pulseState()) }));
  app.put('/settings/sales-pulse', { preHandler: need('settings.manage') }, async (req) => {
    if (config.edition !== 'desktop') throw errors.state('Desktop only', 'ده لبرنامج الويندوز بس');
    if (!staff(req).isOwner) throw errors.denied('Owner only', 'صاحب المحل بس اللي يشغّلها');
    const b = z.object({ on: z.boolean() }).parse(req.body);
    await setPulse(b.on);
    await withTenant(tenant(req).id, (c) => auditIn(c, { tenantId: tenant(req).id, actor: actorOf(req), action: b.on ? 'store.sales_pulse_on' : 'store.sales_pulse_off' }));
    const sent = b.on ? await pulseNow() : null;
    if (sent) { const s = await pulseState(); await (await import('../../platform/db')).pq(`UPDATE platform_settings SET value=$1 WHERE key='sales_pulse'`, [JSON.stringify({ ...s, at: new Date().toISOString(), ok: sent.ok, reason: sent.reason ?? null })]); }
    return { ...(await pulseState()), sent };
  });

  /** «كود الدفع»: the InstaPay address or link the till shows as a QR code, and the wallet numbers written beside it. */
  app.put('/settings/pay-qr', { preHandler: need('settings.manage') }, async (req) => {
    const b = z.object({
      instapay: z.object({ address: z.string().trim().max(120).nullish(), link: z.string().trim().max(300).regex(/^(https:\/\/\S+)?$/i).nullish() }).nullish(),
      wallets: z.array(z.object({ label: z.string().trim().min(2).max(40), number: z.string().trim().min(5).max(30) })).max(4).default([]),
    }).parse(req.body);
    await patchStore(req, 'store.pay_qr_updated', (cur) => ({ sql: 'settings=$2', params: [JSON.stringify({ ...cur.settings, pay_qr: b })] }), (x) => x.settings?.pay_qr ?? null);
    return { pay_qr: payQr({ pay_qr: b }) };
  });

  /** «قفل الإدارة» on or off. Turning it off is a change in this section, so it too needs the owner's password while it is on. */
  app.put('/settings/security', { preHandler: need('settings.manage') }, async (req) => {
    const b = z.object({ admin_lock: z.boolean() }).parse(req.body);
    await patchStore(req, 'store.security_updated', (cur) => ({ sql: 'settings=$2', params: [JSON.stringify({ ...cur.settings, security: { ...(cur.settings?.security || {}), ...b } })] }), (x) => x.settings?.security ?? null);
    return view(await load(tenant(req).id));
  });

  app.post('/settings/branding/logo', { preHandler: need('settings.manage'), bodyLimit: MAX_IMAGE_BYTES }, async (req) => {
    const mime = String(req.headers['content-type'] || '').split(';')[0].trim();
    if (!Buffer.isBuffer(req.body)) throw errors.badMedia();
    const img = await storeImage(req.body as Buffer, mime, 'logo');
    const t = tenant(req), s = staff(req);
    const mediaId = await withTenant(t.id, async (c) => {
      const m = await row<any>(c, `INSERT INTO media_assets(tenant_id, kind, sha256, mime, bytes, width, height, storage_key, variants, is_public, created_by, original_name)
        VALUES ($1,'logo',$2,$3,$4,$5,$6,$7,$8,true,$9,$10) RETURNING id`, [t.id, img.sha256, img.mime, img.bytes, img.width, img.height, img.storageKey, JSON.stringify(img.variants), s.id, String(req.headers['x-file-name'] || '').slice(0, 200) || null]);
      const cur = await row<any>(c, `SELECT branding FROM tenants WHERE id=$1 FOR UPDATE`, [t.id]);
      await c.query(`UPDATE tenants SET branding=$2 WHERE id=$1`, [t.id, JSON.stringify({ ...cur.branding, logo_media_id: m.id })]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'store.logo_updated', target: { type: 'media', id: m.id }, before: { logo_media_id: cur.branding?.logo_media_id ?? null }, after: { logo_media_id: m.id, bytes: img.bytes, width: img.width, height: img.height } });
      return m.id;
    });
    return { ok: true, logo_media_id: mediaId, logo_url: mediaUrl(mediaId, 'md') };
  });

  /**
   * «صور من عندك»: one of the owner's own pictures for the first screen and the login (up to six, in order). Uploading one also
   * shows it, so the owner sees the result at once; Settings can pick another, or go back to the drawing or a professional photo.
   */
  app.post('/settings/branding/hero-photos', { preHandler: need('settings.manage'), bodyLimit: MAX_IMAGE_BYTES }, async (req) => {
    const mime = String(req.headers['content-type'] || '').split(';')[0].trim();
    if (!Buffer.isBuffer(req.body)) throw errors.badMedia();
    const t = tenant(req), s = staff(req);
    const now = (await load(t.id)).branding?.hero_media;
    const have = Array.isArray(now) ? now.length : 0;
    if (have >= 6) throw errors.validation('Six pictures at most', 'تقدر ترفع 6 صور بالكتير. امسح واحدة الأول.');
    const img = await storeImage(req.body as Buffer, mime, 'hero');
    const list = await withTenant(t.id, async (c) => {
      const m = await row<any>(c, `INSERT INTO media_assets(tenant_id, kind, sha256, mime, bytes, width, height, storage_key, variants, is_public, created_by, original_name)
        VALUES ($1,'hero',$2,$3,$4,$5,$6,$7,$8,true,$9,$10) RETURNING id`, [t.id, img.sha256, img.mime, img.bytes, img.width, img.height, img.storageKey, JSON.stringify(img.variants), s.id, String(req.headers['x-file-name'] || '').slice(0, 200) || null]);
      const cur = await row<any>(c, `SELECT branding FROM tenants WHERE id=$1 FOR UPDATE`, [t.id]);
      const ids: string[] = [...(Array.isArray(cur.branding?.hero_media) ? cur.branding.hero_media : []), m.id].slice(0, 6);
      await c.query(`UPDATE tenants SET branding=$2 WHERE id=$1`, [t.id, JSON.stringify({ ...cur.branding, hero_media: ids, hero: 'own', hero_pick: ids.length - 1 })]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'store.hero_photo_added', target: { type: 'media', id: m.id }, after: { hero_media: ids, width: img.width, height: img.height } });
      return ids;
    });
    return view(await load(t.id));
  });

  app.delete('/settings/branding/hero-photos/:id', { preHandler: need('settings.manage') }, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    await patchStore(req, 'store.hero_photo_removed', (cur) => {
      const ids: string[] = (Array.isArray(cur.branding?.hero_media) ? cur.branding.hero_media : []).filter((x: string) => x !== id);
      const own = cur.branding?.hero === 'own';
      // the picture shown is gone: the next one shows, or the drawing when none is left
      const b = { ...cur.branding, hero_media: ids, hero: own && !ids.length ? 'art' : cur.branding?.hero, hero_pick: own ? Math.min(Number(cur.branding?.hero_pick) || 0, Math.max(0, ids.length - 1)) : cur.branding?.hero_pick };
      return { sql: 'branding=$2', params: [JSON.stringify(b)] };
    }, (x) => ({ hero_media: x.branding?.hero_media ?? [] }));
    return view(await load(tenant(req).id));
  });

  app.delete('/settings/branding/logo', { preHandler: need('settings.manage') }, async (req) => {
    await patchStore(req, 'store.logo_removed', (cur) => ({ sql: 'branding=$2', params: [JSON.stringify({ ...cur.branding, logo_media_id: null })] }), (x) => ({ logo_media_id: x.branding?.logo_media_id ?? null }));
    return { ok: true };
  });
}
