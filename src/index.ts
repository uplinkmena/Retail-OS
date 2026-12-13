import './envfile';
import Fastify, { type FastifyBaseLogger } from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import path from 'node:path';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { ZodError } from 'zod';
import { config, VERSION } from './config';
import { databaseAway, migrate, pool } from './platform/db';
import { redis } from './platform/redis';
import { fillWords } from './catalog/words';
import { ApiError } from './platform/errors';
import { staffGuard, tid } from './platform/auth';
import { authPublicRoutes, meRoutes, publicRoutes } from './modules/auth/routes';
import { settingsRoutes } from './modules/settings/routes';
import { featureRoutes } from './modules/features/routes';
import { branchRoutes } from './modules/branches/routes';
import { userRoutes } from './modules/users/routes';
import { roleRoutes } from './modules/roles/routes';
import { auditRoutes } from './modules/audit/routes';
import { overviewRoutes } from './modules/overview/routes';
import { catalogSetupRoutes } from './modules/catalog/setup-routes';
import { productRoutes } from './modules/catalog/product-routes';
import { inventoryRoutes } from './modules/inventory/routes';
import { inventoryDocRoutes } from './modules/inventory/doc-routes';
import { posRoutes } from './modules/pos/routes';
import { salesAdminRoutes } from './modules/pos/admin-routes';
import { customerRoutes } from './modules/customers/routes';
import { messagingRoutes } from './modules/messaging/routes';
import { orderRoutes } from './modules/orders/routes';
import { driverRoutes } from './modules/orders/driver-routes';
import { shopRoutes } from './modules/orders/shop-routes';
import { loyaltyRoutes } from './modules/loyalty/routes';
import { supplyRoutes } from './modules/supply/routes';
import { purchasePortalRoutes } from './modules/supply/portal-routes';
import { pricingRoutes } from './modules/pricing/routes';
import { repRoutes } from './modules/reps/routes';
import { serviceRoutes } from './modules/services/routes';
import { careRoutes } from './modules/services/care-routes';
import { membershipRoutes } from './modules/services/membership-routes';
import { financeRoutes } from './modules/finance/routes';
import { appointmentReminderTick, installmentTick, membershipTick, recurringBasketTick, warrantyTick } from './modules/services/ticks';
import { backInStockTick } from './modules/loyalty/hooks';
import { waWebhookRoutes } from './modules/messaging/webhook-routes';
import { pollReceiptsTick, startDispatcher, stopDispatcher } from './modules/messaging/outbox';
import { dailyReportTick, stockSweepTick } from './modules/messaging/report';
import { seedExistingStores } from './modules/catalog/service';
import { templateByCode } from './catalog/templates';
import { mediaServeRoutes } from './modules/media/routes';
import { platformRoutes } from './modules/platform/routes';
import { setupRoutes } from './modules/platform/setup-routes';
import { supportReportRoutes } from './modules/platform/support-report';
import { registerWebApp, readBuild } from './platform/web-app';
import { downloadRoutes } from './platform/downloads';
import { licenseRoutes } from './modules/platform/license-routes';
import { licenseCheckTick } from './platform/online-activation';
import { salesPulseTick } from './platform/sales-pulse';
import { windowsCare } from './platform/windows-care';
import { startup, setStage, isReady, waitForDatabase, watchDatabase } from './platform/startup';
import { adminGuard, adminLockRoutes } from './modules/auth/admin-lock';
import { updatesRoutes } from './modules/platform/updates-routes';
import { backupOwnerRoutes } from './modules/platform/backup-owner-routes';
import { resetDataRoutes } from './modules/platform/reset-data';
import { resetByCodeRoutes } from './modules/auth/reset-by-code';
import { noteActivity, updateTick } from './platform/updates';
import { bootstrapPlatform, ensureFirstTill, syncOwnerRoles } from './modules/platform/service';
import { loadPublicUrl } from './platform/public-url';
import { backupHealth, backupTick } from './platform/backup';
import { assertWritable, licenseHealth, licenseState, licenseTick } from './platform/license';
import { supportTick } from './platform/support';
import { heartbeatTick } from './platform/control-center';
import { intelRoutes } from './modules/intel/routes';
import { smartAlertTick } from './modules/intel/alerts';
import { automationTick } from './modules/intel/automation';
import { autoPurchaseTick } from './modules/intel/purchasing';
import { publicApiRoutes } from './modules/publicapi/routes';
import { apiKeyRoutes, apiSweepTick } from './modules/publicapi/admin-routes';
import { webhookRoutes } from './modules/webhooks/routes';
import { webhookTick } from './modules/webhooks/service';
import { paymentRoutes } from './modules/payments/routes';
import { einvoiceRoutes } from './modules/einvoice/routes';
import { etaTick } from './modules/einvoice/service';
import { kioskAdminRoutes, kioskRoutes } from './modules/kiosk/routes';
import { publicBrandRoutes } from './modules/platform/brand';
import { mallPlatformRoutes, mallPublicRoutes, mallStoreRoutes } from './modules/mall/routes';
import { chatAdminRoutes } from './modules/chat/routes';
import { restaurantRoutes } from './modules/restaurant/routes';
import { sweetsRoutes } from './modules/sweets/routes';
import { customReminderTick } from './modules/sweets/service';
import { memberCardRoutes, sportsRoutes } from './modules/sports/routes';
import { sportsTick } from './modules/sports/ticks';
import { nurseryRoutes } from './modules/nursery/routes';
import { nurseryPassRoutes } from './modules/nursery/parent-routes';
import { nurseryTick } from './modules/nursery/ticks';
import { eventsRoutes } from './modules/events/routes';
import { eventsTick } from './modules/events/ticks';
import { rentalRoutes } from './modules/rental/routes';
import { rentalTick } from './modules/rental/ticks';
import { laundryRoutes } from './modules/laundry/routes';
import { laundryTick } from './modules/laundry/ticks';
import { bakeryRoutes } from './modules/bakery/routes';
import { perfumeRoutes } from './modules/perfume/routes';
import { vetRoutes } from './modules/vet/routes';
import { bookshopRoutes } from './modules/bookshop/routes';
import { autopartsRoutes } from './modules/autoparts/routes';
import { butcheryRoutes } from './modules/butchery/routes';
import { contractorsRoutes, timberRoutes } from './modules/contractors/routes';
import { floristRoutes } from './modules/florist/routes';
import { pharmacyRoutes } from './modules/pharmacy/routes';
import { walletHookRoutes, walletRoutes } from './modules/wallets/routes';
import { usedRoutes } from './modules/used/routes';
import { hrRoutes } from './modules/hr/routes';
import { payrollRoutes } from './modules/hr/payroll-routes';
import { admsRoutes, deviceRoutes } from './modules/hr/devices';
import { staffAppRoutes } from './modules/hr/staff-app';
import { listenHost } from './platform/network';
import { boardPublicRoutes, signageRoutes } from './modules/signage/routes';
import { scaleRoutes } from './modules/pos/scale-routes';
import { tutoringRoutes } from './modules/tutoring/routes';
import { gamingRoutes } from './modules/gaming/routes';
import { staysRoutes } from './modules/stays/routes';
import { workshopRoutes } from './modules/workshop/routes';
import { tailorRoutes, pressRoutes, opticsRoutes } from './modules/workshop/vertical-routes';
import { bookshopTick } from './modules/bookshop/ticks';
import { trialControlRoutes, welcomeRoutes } from './modules/trials/routes';
import { trialsTick } from './modules/trials/ticks';
import { trialLock } from './modules/trials/core';
import { vetTick } from './modules/vet/ticks';
import { chatTick } from './modules/chat/service';
import { assistantRoutes } from './modules/assistant/routes';

// on the Windows program the page may ask the updater, on this PC only, how far an update has got (src/updater/apply.ts), and talk to
// the program's own window (desktop/shell: the printers of this PC), whose door WebView2 serves at ipc.localhost
const UPDATER_PORT = config.edition === 'desktop' ? ' http://127.0.0.1:7421 http://ipc.localhost' : '';
// the web app's files, and the name of its own script in them: /health says it, so a page (and the program's window) can tell a copy
// kept from an older version (src/platform/web-app.ts)
const WEB_DIST = path.join(process.cwd(), 'web', 'dist');
const BUILD = readBuild(WEB_DIST);

async function main() {
  const app = Fastify({ logger: { level: config.logLevel }, trustProxy: true, bodyLimit: 512 * 1024, genReqId: (req) => (req.headers['x-request-id'] as string) || randomUUID() });
  await app.register(cookie);
  await app.register(jwt, { secret: config.jwtSecret });

  app.addHook('onSend', async (req, reply, payload) => {
    reply.header('X-Request-Id', req.id);
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'same-origin');
    reply.header('Permissions-Policy', 'geolocation=(self), camera=(self), microphone=()');
    if (config.secureCookies) reply.header('Strict-Transport-Security', 'max-age=31536000');
    if (!req.url.startsWith('/api/') && !req.url.startsWith('/media/')) reply.header('Content-Security-Policy', `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self'${UPDATER_PORT}; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`);
    if (req.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
    return payload;
  });

  app.setErrorHandler((err: any, req, reply) => {
    const rid = req.id;
    if (err instanceof ApiError) {
      // a refusal speaks the business's words: «كلّم الحضانة», not «كلّم المحل»
      const tpl = (req as any).tenant?.template ?? (req as any).shop?.business_template ?? null;
      return reply.code(err.status).send({ error: err.code, message: fillWords(err.message, tpl, 'en'), message_ar: fillWords(err.messageAr, tpl, 'ar'), details: err.details, request_id: rid });
    }
    if (err instanceof ZodError) return reply.code(400).send({ error: 'validation_error', message: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '), message_ar: 'بيانات الطلب غير صحيحة', details: err.issues, request_id: rid });
    if (err.validation) return reply.code(400).send({ error: 'validation_error', message: err.message, request_id: rid });
    if (err.code === 'FST_ERR_CTP_BODY_TOO_LARGE') return reply.code(413).send({ error: 'too_large', message: 'Request body is too large', message_ar: 'الملف أو الطلب أكبر من المسموح', request_id: rid });
    if (err.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE') return reply.code(415).send({ error: 'unsupported_media', message: 'Unsupported content type', message_ar: 'نوع الملف غير مدعوم', request_id: rid });
    if (err.code === '23505') return reply.code(409).send({ error: 'conflict', message: 'Duplicate value', message_ar: 'القيمة مكررة', request_id: rid });
    // the database is away for a moment (stopped, restarting): said so, and the till keeps the sale on the PC until it is back
    if (databaseAway(err)) {
      req.log.warn({ code: err.code, msg: String(err.message || '').slice(0, 160) }, 'a request met the database away');
      return reply.code(503).header('Retry-After', '5').send({ error: 'db_unavailable', message: 'The database is restarting', message_ar: 'قاعدة البيانات بترجع، ثواني وجرّب تاني.', request_id: rid });
    }
    const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    if (status >= 500) req.log.error(err);
    return reply.code(status).send({ error: status === 500 ? 'internal_error' : 'error', message: status === 500 ? 'Internal server error' : err.message, message_ar: status === 500 ? 'خطأ داخلي في الخادم' : undefined, request_id: rid });
  });

  // the night-time update waits for a shop where nobody has changed anything for a while
  app.addHook('onRequest', async (req) => { if (req.method !== 'GET' && req.method !== 'HEAD' && req.url.startsWith('/api/')) noteActivity(); });
  // the server answers before its database is ready (src/platform/startup.ts): until then the API says so, instead of failing half-way
  app.addHook('onRequest', async (req, reply) => {
    if (isReady() || !(req.url.startsWith('/api/') || req.url.startsWith('/media/'))) return;
    reply.code(503).header('Retry-After', '3').send({ error: 'starting', message: 'The system is starting', message_ar: 'النظام لسه بيفتح. ثواني وجرّب تاني.' });
    return reply;
  });

  app.get('/health', async (req, reply) => {
    let db = false, cache = false, media = false;
    // a database that cannot be reached must not hold the answer: the window asks every two seconds and shows what it hears
    try { await Promise.race([pool.query('SELECT 1'), new Promise((_r, no) => setTimeout(() => no(new Error('timeout')), 2000))]); db = true; } catch {}
    try { cache = (await redis.ping()) === 'PONG'; } catch {}
    try { fs.accessSync(config.mediaDir, fs.constants.W_OK); media = true; } catch {}
    const ready = isReady();
    const ok = ready && db && cache && media;
    // a backup that quietly stopped happening is the kind of thing only a monitor ever notices
    const backup = db && ready ? await backupHealth().catch(() => null) : null;
    // a licence about to lapse is worth a warning a week early, not a surprise on the morning it does
    const license = db && ready ? await licenseHealth().catch(() => null) : null;
    reply.code(ok ? 200 : 503);
    // the program's own waiting screen (served from inside the window) reads how far the server has got, and why it is stuck
    const desk = config.edition === 'desktop';
    const origin = String(req.headers.origin || '');
    if (desk && /^(https?:\/\/tauri\.localhost|tauri:\/\/localhost)$/.test(origin)) reply.header('Access-Control-Allow-Origin', origin).header('Vary', 'Origin');
    return {
      ok, stage: startup.stage, stage_seconds: Math.round((Date.now() - startup.since) / 1000),
      ...(desk ? { detail: startup.detail || null, db_service: startup.dbService || null } : {}),
      db, redis: cache, media, version: VERSION, build: BUILD, uptime: Math.round(process.uptime()), backup, license,
    };
  });

  // fingerprint devices push their readings here (ZKTeco «ADMS»): known by their serial number, outside any sign-in
  await app.register(admsRoutes);
  await app.register(mediaServeRoutes, { jwtVerify: (t: string) => app.jwt.verify<any>(t) } as any);
  // the platform's own name and logo: /api/v1/brand, the favicon and the staff app's manifest
  await app.register(publicBrandRoutes);

  // ---- API v1
  await app.register(async (v1) => {
    await v1.register(authPublicRoutes, { prefix: '/auth' });
    await v1.register(publicRoutes, { prefix: '/public' });
    await v1.register(welcomeRoutes, { prefix: '/auth' });
    // «نسيت كلمة السر؟» on the Windows program: the owner's password reset with the PC's own activation code
    await v1.register(resetByCodeRoutes, { prefix: '/auth' });
    // Control's signed calls for free trials: outside the platform guard, internal only (contract §3)
    await v1.register(trialControlRoutes, { prefix: '/platform/trials' });
    await v1.register(setupRoutes, { prefix: '/setup' });
    await v1.register(platformRoutes, { prefix: '/platform' });
    await v1.register(mallPlatformRoutes, { prefix: '/platform/malls' });
    await v1.register(waWebhookRoutes, { prefix: '/wa' });
    await v1.register(shopRoutes, { prefix: '/shop' });
    await v1.register(purchasePortalRoutes, { prefix: '/po' });
    // a TV on the shop's wall: a key in the link, today's prices behind it
    await v1.register(boardPublicRoutes, { prefix: '/board' });
    // the member's card on their phone: one member, read-only, by its link
    await v1.register(memberCardRoutes, { prefix: '/card' });
    await v1.register(nurseryPassRoutes, { prefix: '/pass' });
    // an employee's own page on their phone: one person, by their personal link, clocking in only at the shop
    await v1.register(staffAppRoutes, { prefix: '/staff-app' });
    await v1.register(async (store) => {
      store.addHook('preHandler', staffGuard(app));
      // A revoked licence set to read-only or suspended has to mean *every* write, not the ones somebody
      // remembered to annotate — so it is one hook here rather than a check sprinkled through the modules.
      // Expiry does not come through here at all: that only ever blocks growth, at the four places it can.
      store.addHook('preHandler', async (req) => {
        // a free trial that ran out is closed completely — reading too — save who you are and «check again»
        const path = req.url.split('?')[0];
        if (!/\/api\/v1\/me(\/(preferences|trial\/recheck))?$/.test(path) && !/\/api\/v1\/auth\/password$/.test(path) && (await trialLock(tid(req))).locked) {
          throw new ApiError(403, 'trial_ended', 'The free trial has ended', 'التجربة المجانية خلصت — اشترك عشان النظام يرجع يشتغل');
        }
        if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return;
        // «الترخيص» must still ask UPLINKO on a PC that was stopped: that is how one brought back starts working again — and the
        // owner's lock on Settings opens and closes too (it writes nothing of the shop's), or the owner could never reach that page
        if (/^\/api\/v1\/license(\/|$)/.test(path) || /^\/api\/v1\/auth\/admin-(un)?lock$/.test(path)) return;
        await assertWritable(tid(req));
      });
      await store.register(meRoutes);
      // the Windows program's licence, for the shop: what it is, the banner, «اتأكد دلوقتي», moving it to a new PC (license-routes.ts)
      await store.register(licenseRoutes);
      await store.register(supportReportRoutes);
      await store.register(overviewRoutes);
      // «قفل الإدارة»: changing how the shop is set up needs the owner's password as well as a session (admin-lock.ts)
      await store.register(adminLockRoutes);
      await store.register(async (admin) => {
        admin.addHook('preHandler', adminGuard(app));
        await admin.register(settingsRoutes);
        await admin.register(featureRoutes);
        await admin.register(branchRoutes);
        await admin.register(userRoutes);
        await admin.register(roleRoutes);
        // the Windows program's own updates: owner only, behind the same password
        await admin.register(updatesRoutes);
        // and where its backups go on this PC
        await admin.register(backupOwnerRoutes);
        // «صفّر بيانات المحل»: the Windows program, owner only, after a backup
        await admin.register(resetDataRoutes);
      });
      await store.register(async (admin) => {
        admin.addHook('preHandler', adminGuard(app, { reads: true }));
        await admin.register(auditRoutes);
      });
      await store.register(catalogSetupRoutes);
      await store.register(productRoutes);
      await store.register(inventoryRoutes);
      await store.register(inventoryDocRoutes);
      await store.register(posRoutes);
      await store.register(salesAdminRoutes);
      await store.register(customerRoutes);
      await store.register(messagingRoutes);
      await store.register(orderRoutes);
      await store.register(driverRoutes);
      await store.register(loyaltyRoutes);
      await store.register(pricingRoutes);
      await store.register(supplyRoutes);
      await store.register(repRoutes);
      await store.register(serviceRoutes);
      await store.register(careRoutes);
      await store.register(membershipRoutes);
      await store.register(financeRoutes);
      await store.register(intelRoutes);
      await store.register(apiKeyRoutes);
      await store.register(webhookRoutes);
      await store.register(paymentRoutes);
      await store.register(einvoiceRoutes);
      await store.register(kioskAdminRoutes);
      await store.register(assistantRoutes);
      await store.register(mallStoreRoutes);
      await store.register(chatAdminRoutes);
      await store.register(restaurantRoutes);
      await store.register(sweetsRoutes);
      await store.register(sportsRoutes);
      await store.register(nurseryRoutes);
      await store.register(eventsRoutes);
      await store.register(rentalRoutes);
      await store.register(laundryRoutes);
      await store.register(bakeryRoutes);
      await store.register(perfumeRoutes);
      await store.register(vetRoutes);
      await store.register(bookshopRoutes);
      await store.register(autopartsRoutes);
      await store.register(butcheryRoutes);
      await store.register(contractorsRoutes);
      await store.register(timberRoutes);
      await store.register(floristRoutes);
      await store.register(pharmacyRoutes);
      await store.register(walletRoutes);
      await store.register(usedRoutes);
      await store.register(hrRoutes);
      await store.register(payrollRoutes);
      await store.register(deviceRoutes);
      await store.register(signageRoutes);
      await store.register(scaleRoutes);
      await store.register(tutoringRoutes);
      await store.register(gamingRoutes);
      await store.register(staysRoutes);
      await store.register(workshopRoutes);
      await store.register(tailorRoutes);
      await store.register(pressRoutes);
      await store.register(opticsRoutes);
    });
  }, { prefix: '/api/v1' });
  // the kiosk door: a device token, one branch, prices and a pickup order, nothing else
  await app.register(kioskRoutes, { prefix: '/api/kiosk/v1' });
  // the mall door: its shoppers, and its own manager and couriers with a cookie of their own
  await app.register(mallPublicRoutes, { prefix: '/api/mall/v1' });
  // the machine door: its own version in the path, its own guard, and no cookie is read on it at all
  await app.register(publicApiRoutes, { prefix: '/api/public/v1' });
  // the shop's own phone forwarding the wallets' messages: a device token in the path, nothing else
  await app.register(walletHookRoutes, { prefix: '/api/wallet-hook/v1' });
  app.all('/api/*', async (_req, reply) => reply.code(404).send({ error: 'not_found', message: 'Unknown API route' }));

  // the Windows program for customers: one page and the installer beside it (the program on a shop's PC has no need of it)
  if (config.edition === 'server') await app.register(downloadRoutes, { dir: config.downloadsDir, webDist: WEB_DIST });

  // ---- web app (back office + platform console)
  if (fs.existsSync(WEB_DIST)) {
    await registerWebApp(app, WEB_DIST);
  } else {
    app.get('/', async () => ({ name: 'UPLINKO Retail OS', version: VERSION }));
  }

  if (redis.status === 'wait') await redis.connect().catch((e) => app.log.error(e, 'redis connect failed'));
  fs.mkdirSync(config.mediaDir, { recursive: true });

  // answer first: the window, a monitor and the API's door hear how far the server has got while it waits for its database
  // the Windows program answers this PC only, unless the owner opened it to the shop's network (Settings › الشبكة)
  await app.listen({ port: config.port, host: listenHost() });
  // the Windows program: Windows' own settings that keep the database standing (once per PC, in the background)
  void windowsCare(app.log).catch(() => undefined);
  const stop = async () => { app.log.info('shutting down'); stopDispatcher(); await app.close(); await pool.end(); redis.disconnect(); process.exit(0); };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
  await prepare(app.log);
}

/**
 * Everything that needs the database, done once it answers. A step that fails (the database went away half-way, a migration that
 * could not run) is tried again a minute later, and /health says why meanwhile; the server itself keeps answering.
 */
async function prepare(log: FastifyBaseLogger): Promise<void> {
  for (;;) {
    try {
      await waitForDatabase(log);
      setStage('preparing');
      const ran = await migrate();
      if (ran.length) log.info({ ran }, 'migrations applied');
      // the Windows program: the data folder says which version last ran on it, so an older installer is never run over newer data
      if (config.edition === 'desktop') { try { fs.writeFileSync(path.join(path.dirname(config.backupDir), 'version.txt'), VERSION); } catch { /* the installer just cannot warn */ } }
      await syncOwnerRoles();
      const seeded = await seedExistingStores(templateByCode);
      if (seeded) log.info({ seeded }, 'catalogue basics seeded for existing stores');
      // the Windows program: a shop opened by an older version, with no till at all, gets the one every new shop now starts with
      if (config.edition === 'desktop') { const tills = await ensureFirstTill(); if (tills) log.info({ tills }, 'a first till was added to shops that had none'); }
      const address = await loadPublicUrl();
      await licenseState();
      if (address !== config.publicUrl.replace(/\/+$/, '')) log.info({ address }, 'outward links use the address configured in the platform console');
      const boot = await bootstrapPlatform();
      if (boot.created) log.warn('created the first platform owner from BOOTSTRAP_PLATFORM_* (email: %s). Change its password now.', config.bootstrapPlatformEmail);

      // the only sender in the system, plus the jobs that run on a clock (receipts, the daily report, stock sweeps)
      startDispatcher(log, [pollReceiptsTick, dailyReportTick, stockSweepTick, backInStockTick,
        appointmentReminderTick, warrantyTick, membershipTick, installmentTick, recurringBasketTick, backupTick,
        smartAlertTick, automationTick, autoPurchaseTick, licenseTick, licenseCheckTick, salesPulseTick, supportTick, heartbeatTick, apiSweepTick, webhookTick, etaTick, chatTick, customReminderTick, sportsTick, nurseryTick, eventsTick, rentalTick, laundryTick, vetTick, bookshopTick, trialsTick, updateTick].map((f) => async () => { await f(); }));
      setStage('ready');
      log.info({ seconds: Math.round(process.uptime()) }, 'ready');
      // the Windows program: from now on the database is watched, and started again by the server if it stops (the till keeps
      // selling on the PC meanwhile, and sends those sales once it is back)
      if (config.edition === 'desktop') watchDatabase(log);
      return;
    } catch (e: any) {
      log.error(e, 'getting ready failed; trying again in a minute');
      setStage('failed', String(e?.message || e).slice(0, 300));
      await new Promise((r) => setTimeout(r, 60_000));
    }
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
