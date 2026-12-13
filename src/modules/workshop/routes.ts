import { FastifyInstance, FastifyRequest } from 'fastify';
import { PoolClient } from 'pg';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { errors } from '../../platform/errors';
import { actorOf, idParam, optText } from '../../platform/http';
import { branchAllowed, need, needModule, staff, tenant } from '../../platform/auth';
import { auditIn } from '../../platform/audit';
import { IMAGE_TYPES, MAX_IMAGE_BYTES, mediaUrl, storeImage } from '../../platform/media';
import { sendPhoto } from '../nursery/media';
import { MEASURES, listProfiles, sizesOut } from './tailor';
import { decide as decideProof, proofOut } from './press';
import { afterProof } from './core';
import { hit } from '../../platform/redis';
import { num } from '../inventory/service';
import { posCtx } from '../pos/routes';
import { shopperGuard } from '../orders/customer-auth';
import { notify } from '../messaging/service';
import { type WsCtx, type Trade, TRADES, WORKSHOP_TRADES, TRADE_AR, PRICINGS, DEFAULT_STAGES, tradeOfModules, wsSettings, saveSettings, priceLine, createJob, updateJob, approve, start, takePayment, moveStage, annotate, setInstall, setFitting, repeatJob, handover, cancelJob,
  addWorker, removeWorker, wagesOwed, payWages, jobView, listJobs, home, findOrMakeCustomer, tellCustomer, jobOut } from './core';

/** The workshop's doors: its setup and what it makes, the jobs board, one job and everything done to it, the wages — and the customer's app. */

const uuid = z.string().uuid();
const trade = z.enum(['aluminium', 'metal', 'carpentry', 'general', 'tailor', 'print', 'optics']);
const pricing = z.enum(['m2', 'metre', 'piece', 'hour']);
const method = z.enum(['cash', 'card', 'wallet', 'transfer']);
const stamp = z.string().datetime({ offset: true });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const cm = z.coerce.number().min(0).max(5000).nullish();
const lineIn = z.object({ item_type_id: uuid.nullish(), name: optText(120), width_cm: cm, height_cm: cm, depth_cm: cm, qty: z.coerce.number().positive().max(1000000).default(1), pricing: pricing.nullish(),
  unit_price: z.coerce.number().min(0).max(1e7).nullish(), options: z.record(z.string(), z.string().max(60)).default({}), divisions: z.coerce.number().int().min(1).max(6).default(1), fixed_part: z.boolean().default(false), notes: optText(300), spec: z.record(z.string(), z.any()).default({}) });
const jobIn = z.object({ customer_id: uuid.nullish(), customer_label: z.string().trim().min(2).max(80), phone: z.string().trim().max(30).nullish(), address: optText(300), title: optText(120), trade,
  request_text: optText(1000), visit_at: stamp.nullish(), due_on: day.nullish(), install_at: stamp.nullish(), fitting_at: stamp.nullish(), lines: z.array(lineIn).max(60).nullish(), notes: optText(1000), lead_user_id: uuid.nullish() });
const option = z.object({ key: z.string().trim().min(1).max(30), label: z.string().trim().min(1).max(40), choices: z.array(z.object({ label: z.string().trim().min(1).max(60), pct: z.coerce.number().min(-50).max(300).default(0), add: z.coerce.number().min(0).max(1e6).default(0) })).max(20) });
const itemIn = z.object({ trade, name: z.string().trim().min(2).max(80), pricing, price: z.coerce.number().min(0).max(1e7), min_charge: z.coerce.number().min(0).max(1e7).default(0), sketch: z.enum(['opening', 'box', 'none', 'banner']).default('opening'),
  tiers: z.array(z.object({ from: z.coerce.number().min(1).max(1e7), price: z.coerce.number().min(0).max(1e7) })).max(8).default([]),
  meta: z.object({ measures: z.array(z.string().max(30)).max(20).optional(), size: z.object({ w: z.coerce.number().min(0.5).max(5000), h: z.coerce.number().min(0.5).max(5000) }).optional(), min_total: z.coerce.number().min(0).max(1e7).optional() }).default({}),
  options: z.array(option).max(8).default([]), warranty_months: z.coerce.number().int().min(0).max(120).default(0), status: z.enum(['active', 'archived']).default('active') });

const wctx = (req: FastifyRequest): WsCtx => {
  const t = tenant(req); const s = staff(req);
  return { tenantId: t.id, actor: actorOf(req), userId: s?.id ?? null, userLabel: s?.name ?? 'النظام', timezone: t.timezone, country: (t as any).country || 'EG', settings: wsSettings(t.settings) };
};
/** The ctx for a screen that lists or creates jobs: a tailor's or a print shop's trade is set up on first use, with its items. */
async function vctx(c: PoolClient, req: FastifyRequest): Promise<WsCtx> {
  const t = tenant(req); const ctx = wctx(req); const own = tradeOfModules((m) => t.modules.has(m));
  if (own && (!ctx.settings.trades.includes(own) || !ctx.settings.seeded.includes(own))) ctx.settings = await saveSettings(c, t.id, t.settings, { trades: [own] });
  return ctx;
}
async function branchFor(c: PoolClient, req: FastifyRequest): Promise<string | null> {
  const b = staff(req).branchIds[0] ?? (await row<any>(c, `SELECT id FROM branches WHERE tenant_id=$1 ORDER BY is_main DESC LIMIT 1`, [tenant(req).id]))?.id ?? null;
  if (b && !branchAllowed(req, b)) throw errors.denied('That branch is not yours', 'الفرع ده مش من فروعك');
  return b;
}
const itemOut = (x: any) => ({ ...x, price: num(x.price), min_charge: num(x.min_charge) });
const items = (c: PoolClient, tenantId: string, all = false) => rows<any>(c, `SELECT * FROM ws_item_types WHERE tenant_id=$1 ${all ? '' : "AND status='active'"} ORDER BY trade, sort, name`, [tenantId]).then((r) => r.map(itemOut));

export async function workshopRoutes(app: FastifyInstance) {
  app.addHook('preHandler', needModule('workshop'));
  app.addContentTypeParser(IMAGE_TYPES, { parseAs: 'buffer', bodyLimit: MAX_IMAGE_BYTES }, (_req, body, done) => done(null, body));

  /* ---------------- setup: the trades, their stages, the deposit, and what the workshop makes */
  app.get('/jobs/setup', { preHandler: need('job.view') }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const ctx = await vctx(c, req); const own = tradeOfModules((m) => t.modules.has(m));
      return {
      settings: ctx.settings, trades: (own ? [own] : WORKSHOP_TRADES).map((k) => ({ key: k, ar: TRADE_AR[k] })), default_stages: DEFAULT_STAGES, pricings: PRICINGS, measures: MEASURES,
      items: await items(c, t.id, true),
      staff: await rows<any>(c, `SELECT id, name FROM users WHERE tenant_id=$1 AND deleted_at IS NULL AND status='active' ORDER BY name`, [t.id]),
    }; });
  });
  app.put('/jobs/settings', { preHandler: need('job.manage') }, async (req) => {
    const t = tenant(req);
    const stageList = z.array(z.string().trim().min(1).max(40)).min(1).max(8).optional();
    const b = z.object({ trades: z.array(trade).max(7), deposit_pct: z.coerce.number().min(0).max(100), stages: z.object({ aluminium: stageList, metal: stageList, carpentry: stageList, general: stageList, tailor: stageList, print: stageList, optics: stageList }).optional(), warranty_text: optText(300) }).parse(req.body);
    const stages: Record<Trade, string[]> = { ...DEFAULT_STAGES };
    for (const k of TRADES) if (b.stages?.[k]) stages[k] = b.stages[k]!;
    return withTenant(t.id, async (c) => {
      const settings = await saveSettings(c, t.id, t.settings, { trades: b.trades, deposit_pct: b.deposit_pct, stages, warranty_text: b.warranty_text ?? null });
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'workshop.settings', after: { trades: b.trades, deposit_pct: b.deposit_pct } });
      return { settings, items: await items(c, t.id, true) };
    });
  });
  app.post('/jobs/items', { preHandler: need('job.manage') }, async (req, reply) => {
    const t = tenant(req); const b = itemIn.parse(req.body); reply.code(201);
    return withTenant(t.id, async (c) => itemOut(await row<any>(c, `INSERT INTO ws_item_types (tenant_id, trade, name, pricing, price, min_charge, sketch, options, warranty_months, status, tiers, meta, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,999) RETURNING *`,
      [t.id, b.trade, b.name, b.pricing, b.price, b.min_charge, b.sketch, JSON.stringify(b.options), b.warranty_months, b.status, JSON.stringify(b.tiers), JSON.stringify(b.meta)])));
  });
  app.put('/jobs/items/:id', { preHandler: need('job.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = itemIn.parse(req.body);
    const r = await withTenant(t.id, (c) => row<any>(c, `UPDATE ws_item_types SET trade=$3, name=$4, pricing=$5, price=$6, min_charge=$7, sketch=$8, options=$9, warranty_months=$10, status=$11, tiers=$12, meta=$13 WHERE tenant_id=$1 AND id=$2 RETURNING *`,
      [t.id, id, b.trade, b.name, b.pricing, b.price, b.min_charge, b.sketch, JSON.stringify(b.options), b.warranty_months, b.status, JSON.stringify(b.tiers), JSON.stringify(b.meta)]));
    if (!r) throw errors.notFound('Item type');
    return itemOut(r);
  });
  /** The quote while it is being typed: each line priced the way the server will price it. */
  app.post('/jobs/quote-preview', { preHandler: need('job.view') }, async (req) => {
    const t = tenant(req); const b = z.object({ lines: z.array(lineIn).max(60) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const ids = [...new Set(b.lines.map((l) => l.item_type_id).filter(Boolean))] as string[];
      const types = ids.length ? await rows<any>(c, `SELECT * FROM ws_item_types WHERE tenant_id=$1 AND id = ANY($2::uuid[])`, [t.id, ids]) : [];
      const by = new Map(types.map((x) => [x.id, itemOut(x)]));
      const lines = b.lines.map((l) => ({ ...l, ...priceLine(l.item_type_id ? by.get(l.item_type_id) || null : null, l) }));
      const total = Math.round(lines.reduce((n, l) => n + l.total, 0) * 100) / 100;
      return { lines, total, deposit: Math.round(total * wsSettings(t.settings).deposit_pct) / 100 };
    });
  });

  /* ---------------- the board and the day */
  app.get('/jobs', { preHandler: need('job.view') }, async (req) => {
    const t = tenant(req); const q = z.object({ tab: z.enum(['open', 'done', 'cancelled']).default('open'), q: z.string().trim().max(60).default(''), trade: trade.nullish() }).parse(req.query || {});
    return withTenant(t.id, async (c) => ({ items: await listJobs(c, t.id, { tab: q.tab, q: q.q, trade: q.trade ?? null }) }));
  });
  app.get('/jobs/home', { preHandler: need('job.view') }, async (req) => withTenant(tenant(req).id, async (c) => home(c, await vctx(c, req))));
  app.get('/jobs/wages', { preHandler: need('job.money') }, async (req) => withTenant(tenant(req).id, async (c) => ({ owed: await wagesOwed(c, tenant(req).id),
    unpaid: (await rows<any>(c, `SELECT w.id, w.job_id, w.user_id, w.name, w.role, w.wage, w.created_at, j.code, j.title, j.customer_label FROM ws_job_workers w JOIN ws_jobs j ON j.id=w.job_id AND j.tenant_id=w.tenant_id WHERE w.tenant_id=$1 AND w.paid_at IS NULL ORDER BY w.name, w.created_at`, [tenant(req).id])).map((w) => ({ ...w, wage: num(w.wage) })) })));
  app.post('/jobs/wages/pay', { preHandler: [need('job.money'), need('cash.move')] }, async (req) => {
    const t = tenant(req); const b = z.object({ worker_ids: z.array(uuid).min(1).max(200), shift_id: uuid.nullish() }).parse(req.body);
    return withTenant(t.id, (c) => payWages(c, wctx(req), b));
  });

  /* ---------------- a job */
  app.post('/jobs', { preHandler: need('job.manage') }, async (req, reply) => {
    const t = tenant(req); const b = jobIn.parse(req.body); reply.code(201);
    return withTenant(t.id, async (c) => {
      const ctx = await vctx(c, req);
      const customerId = b.customer_id ?? (b.phone ? await findOrMakeCustomer(c, ctx, b.customer_label, b.phone) : null);
      return createJob(c, ctx, { ...b, customer_id: customerId, source: 'counter', branch_id: await branchFor(c, req) });
    });
  });
  app.get('/jobs/:id', { preHandler: need('job.view') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const ctx = wctx(req);
    return withTenant(t.id, async (c) => { const v = await jobView(c, t.id, id); return { ...v, stages_of_trade: ctx.settings.stages[v.job.trade as Trade] || [], warranty_text: ctx.settings.warranty_text }; });
  });
  app.put('/jobs/:id', { preHandler: need('job.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = jobIn.partial().parse(req.body);
    return withTenant(t.id, async (c) => {
      const ctx = wctx(req);
      const customerId = b.customer_id ?? (b.phone && b.customer_label ? await findOrMakeCustomer(c, ctx, b.customer_label, b.phone) : null);
      return updateJob(c, ctx, id, { ...b, customer_id: customerId ?? undefined });
    });
  });
  app.post('/jobs/:id/approve', { preHandler: need('job.manage') }, async (req) => withTenant(tenant(req).id, (c) => approve(c, wctx(req), idParam.parse(req.params).id)));
  app.post('/jobs/:id/start', { preHandler: need('job.manage') }, async (req) => withTenant(tenant(req).id, (c) => start(c, wctx(req), idParam.parse(req.params).id)));
  app.post('/jobs/:id/pay', { preHandler: need('job.money') }, async (req) => {
    const { id } = idParam.parse(req.params); const b = z.object({ amount: z.coerce.number().positive().max(1e8), method, reference: optText(60), shift_id: uuid.nullish() }).parse(req.body);
    return withTenant(tenant(req).id, (c) => takePayment(c, wctx(req), id, b));
  });
  app.post('/jobs/:id/stage', { preHandler: need('job.work') }, async (req) => {
    const { id } = idParam.parse(req.params); const b = z.object({ to: z.string().trim().min(1).max(40), note: optText(300), photo_media_id: uuid.nullish() }).parse(req.body);
    return withTenant(tenant(req).id, (c) => moveStage(c, wctx(req), id, b));
  });
  app.post('/jobs/:id/note', { preHandler: need('job.work') }, async (req) => {
    const { id } = idParam.parse(req.params); const b = z.object({ note: optText(300), photo_media_id: uuid.nullish() }).parse(req.body);
    if (!b.note && !b.photo_media_id) throw errors.validation('Nothing to add', 'اكتب ملاحظة أو ضيف صورة');
    return withTenant(tenant(req).id, async (c) => { await annotate(c, wctx(req), id, b.note ?? null, b.photo_media_id ?? null); return jobView(c, tenant(req).id, id); });
  });
  app.post('/jobs/:id/install', { preHandler: need('job.manage') }, async (req) => {
    const { id } = idParam.parse(req.params); const b = z.object({ install_at: stamp.nullable() }).parse(req.body);
    return withTenant(tenant(req).id, (c) => setInstall(c, wctx(req), id, b.install_at));
  });
  app.post('/jobs/:id/fitting', { preHandler: need('job.manage') }, async (req) => {
    const { id } = idParam.parse(req.params); const b = z.object({ fitting_at: stamp.nullable() }).parse(req.body);
    return withTenant(tenant(req).id, (c) => setFitting(c, wctx(req), id, b.fitting_at));
  });
  /** «اعمل زيها» — a new quote with the same lines. */
  app.post('/jobs/:id/repeat', { preHandler: need('job.manage') }, async (req, reply) => {
    const { id } = idParam.parse(req.params); reply.code(201);
    return withTenant(tenant(req).id, async (c) => repeatJob(c, await vctx(c, req), id));
  });
  app.post('/jobs/:id/handover', { preHandler: [need('job.money'), need('pos.sell')] }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ register_id: uuid, payments: z.array(z.object({ method: z.enum(['cash', 'card', 'wallet', 'transfer', 'credit']), amount: z.coerce.number().positive().max(1e8), reference: optText(60) })).max(4).default([]), photo_media_id: uuid.nullish() }).parse(req.body);
    return withTenant(t.id, async (c) => handover(c, wctx(req), await posCtx(app, c, req, b.register_id), id, b.payments as any, b.photo_media_id ?? null));
  });
  app.post('/jobs/:id/cancel', { preHandler: need('job.money') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params);
    const b = z.object({ reason: z.string().trim().min(2).max(200), refund: z.coerce.number().min(0).max(1e8).default(0), method: method.default('cash'), shift_id: uuid.nullish(), register_id: uuid.nullish() }).parse(req.body);
    return withTenant(t.id, async (c) => cancelJob(c, wctx(req), b.register_id ? await posCtx(app, c, req, b.register_id) : null, id, b));
  });
  app.post('/jobs/:id/workers', { preHandler: need('job.work') }, async (req, reply) => {
    const { id } = idParam.parse(req.params); const b = z.object({ user_id: uuid.nullish(), name: z.string().trim().min(2).max(80), role: optText(40), wage: z.coerce.number().min(0).max(1e7) }).parse(req.body); reply.code(201);
    return withTenant(tenant(req).id, async (c) => { const w = await addWorker(c, wctx(req), id, b); return { ...w, wage: num(w.wage) }; });
  });
  app.delete('/jobs/:id/workers/:wid', { preHandler: need('job.work') }, async (req) => {
    const p = z.object({ id: uuid, wid: uuid }).parse(req.params);
    await withTenant(tenant(req).id, (c) => removeWorker(c, wctx(req), p.id, p.wid));
    return { ok: true };
  });
  /** A photo of the job — a stage, the handover. Private; shown through /media with the staff cookie. */
  app.post('/jobs/:id/photos', { preHandler: need('job.work'), bodyLimit: MAX_IMAGE_BYTES }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const s = staff(req);
    const mime = String(req.headers['content-type'] || '').split(';')[0].trim();
    if (!Buffer.isBuffer(req.body)) throw errors.badMedia();
    const img = await storeImage(req.body as Buffer, mime, 'order_photo');
    return withTenant(t.id, async (c) => {
      if (!(await row(c, `SELECT 1 FROM ws_jobs WHERE tenant_id=$1 AND id=$2`, [t.id, id]))) throw errors.notFound('Job');
      const m = await row<any>(c, `INSERT INTO media_assets(tenant_id, kind, sha256, mime, bytes, width, height, storage_key, variants, is_public, created_by) VALUES ($1,'job',$2,$3,$4,$5,$6,$7,$8,false,$9) RETURNING id`,
        [t.id, img.sha256, img.mime, img.bytes, img.width, img.height, img.storageKey, JSON.stringify(img.variants), s.id]);
      return { media_id: m!.id, url: mediaUrl(m!.id, 'md') };
    });
  });
  app.get('/jobs/media/:id/:file', { preHandler: need('job.view') }, async (req, reply) => {
    const t = tenant(req); const p = z.object({ id: uuid, file: z.enum(['sm.webp', 'md.webp']) }).parse(req.params);
    const m = await withTenant(t.id, (c) => row<any>(c, `SELECT storage_key FROM media_assets WHERE tenant_id=$1 AND id=$2 AND kind='job' AND status='active'`, [t.id, p.id]));
    if (!m) throw errors.notFound('Photo');
    return sendPhoto(reply, m.storage_key, p.file.replace('.webp', ''));
  });
  /** «ابعت عرض السعر» / «فكّره بالباقي» — by hand, from the job page. */
  app.post('/jobs/:id/tell', { preHandler: need('job.manage') }, async (req) => {
    const t = tenant(req); const { id } = idParam.parse(req.params); const b = z.object({ event: z.enum(['job_quote', 'job_balance']) }).parse(req.body);
    return withTenant(t.id, async (c) => { const v = await jobView(c, t.id, id); return { sent: await tellCustomer(c, wctx(req), v.job, b.event) }; });
  });
}

/* ================================================================ the customer's side */

const shop = (req: FastifyRequest): any => (req as any).shop;
const shopper = (req: FastifyRequest): any => (req as any).shopper;

export async function workshopShopRoutes(app: FastifyInstance) {
  const needWs = (req: FastifyRequest) => { if (!shop(req).modules.has('workshop')) throw errors.notFound('Workshop'); };
  const sctx = (t: any): WsCtx => ({ tenantId: t.id, actor: { type: 'customer', id: null, label: 'app' } as any, userId: null, userLabel: 'التطبيق', timezone: t.timezone, country: t.country || 'EG', settings: wsSettings(t.settings) });
  /** What the workshop makes, with its starting prices — so «اطلب معاينة» can say what for. */
  app.get('/:slug/jobs/types', async (req) => {
    needWs(req); const t = shop(req); const s = wsSettings(t.settings); const own = tradeOfModules((m) => t.modules.has(m));
    const trades = own ? [own] : s.trades.length ? s.trades : ['general'];
    return withTenant(t.id, async (c) => ({ trades: trades.map((k) => ({ key: k, ar: TRADE_AR[k as Trade] })), deposit_pct: s.deposit_pct,
      items: (await items(c, t.id)).filter((i) => trades.includes(i.trade)).map((i) => ({ id: i.id, trade: i.trade, name: i.name, pricing: i.pricing, price: i.price })) }));
  });
  app.post('/:slug/jobs/request', { preHandler: shopperGuard(app) }, async (req, reply) => {
    needWs(req); const t = shop(req); const s = shopper(req);
    if (!(await hit(`rl:jobreq:${s.id}`, 6, 3600))) throw errors.rateLimited();
    const b = z.object({ trade: trade.nullish(), text: z.string().trim().min(2).max(500), address: optText(300), item_type_id: uuid.nullish() }).parse(req.body);
    reply.code(201);
    return withTenant(t.id, async (c) => {
      const ctx = sctx(t);
      const it = b.item_type_id ? await row<any>(c, `SELECT trade, name FROM ws_item_types WHERE tenant_id=$1 AND id=$2`, [t.id, b.item_type_id]) : null;
      const tr = (tradeOfModules((m) => t.modules.has(m)) || b.trade || it?.trade || ctx.settings.trades[0] || 'general') as Trade;
      const v = await createJob(c, ctx, { customer_id: s.id, customer_label: s.name, phone: s.phone, address: b.address, title: it?.name ?? null, trade: tr, request_text: b.text, source: 'online' });
      await notify(c, t.id, { kind: 'job_request', severity: 'info', title: `طلب معاينة: ${it?.name || TRADE_AR[tr]}`, body: `${s.name} — ${b.text.slice(0, 120)}`, link: `${tradeOfModules((m) => t.modules.has(m)) === 'tailor' ? '/tailor' : tradeOfModules((m) => t.modules.has(m)) === 'print' ? '/press' : '/jobs'}/${v.job.id}`, permission: 'job.view', dedupeKey: `jobreq:${v.job.id}` });
      return { ok: true, code: v.job.code };
    });
  });
  /** The customer's own jobs: where each stands, what was paid, what is left. */
  app.get('/:slug/jobs/mine', { preHandler: shopperGuard(app) }, async (req) => {
    needWs(req); const t = shop(req); const s = shopper(req); const st = wsSettings(t.settings);
    return withTenant(t.id, async (c) => ({
      proofs: (await rows<any>(c, `SELECT p.id, p.job_id, p.version, p.note, p.sent_at, (p.media_id IS NOT NULL) AS has_image, j.code, j.title FROM pr_proofs p JOIN ws_jobs j ON j.id=p.job_id AND j.tenant_id=p.tenant_id
          WHERE p.tenant_id=$1 AND j.customer_id=$2 AND p.status='sent' AND j.status NOT IN ('done','cancelled') ORDER BY p.sent_at DESC`, [t.id, s.id])),
      items: (await rows<any>(c, `SELECT j.*, (SELECT string_agg(l.name || CASE WHEN l.qty <> 1 THEN ' ×' || l.qty::int ELSE '' END, '، ' ORDER BY l.sort) FROM ws_job_lines l WHERE l.tenant_id=j.tenant_id AND l.job_id=j.id) AS summary,
          (SELECT q.status FROM pr_proofs q WHERE q.tenant_id=j.tenant_id AND q.job_id=j.id AND q.status <> 'replaced' ORDER BY q.version DESC LIMIT 1) AS proof_status
        FROM ws_jobs j WHERE j.tenant_id=$1 AND j.customer_id=$2 ORDER BY j.created_at DESC LIMIT 30`, [t.id, s.id]))
      .map((j) => { const o = jobOut(j); const stages = st.stages[j.trade as Trade] || []; return { id: o.id, code: o.code, title: o.title, trade: o.trade, status: o.status, stage: o.stage, stage_no: o.stage ? stages.indexOf(o.stage) + 1 : null, stages: stages.length,
        summary: j.summary, total: o.total, paid: o.paid - o.refunded, left: o.left, deposit_required: o.deposit_required, due_on: o.due_on, install_at: o.install_at, fitting_at: o.fitting_at, visit_at: o.visit_at, proof_status: j.proof_status, quote_version: o.quote_version, created_at: o.created_at }; }) }));
  });

  /* ---------------- the print shop's proofs: the picture, and the customer's decision */
  app.get('/:slug/jobs/proof/:id/:file', { preHandler: shopperGuard(app) }, async (req, reply) => {
    needWs(req); const t = shop(req); const s = shopper(req); const p = z.object({ id: uuid, file: z.enum(['sm.webp', 'md.webp']) }).parse(req.params);
    const m = await withTenant(t.id, (c) => row<any>(c, `SELECT m.storage_key FROM pr_proofs p JOIN ws_jobs j ON j.id=p.job_id AND j.tenant_id=p.tenant_id JOIN media_assets m ON m.id=p.media_id AND m.tenant_id=p.tenant_id
      WHERE p.tenant_id=$1 AND p.id=$2 AND j.customer_id=$3 AND p.status <> 'draft' AND m.kind='job' AND m.status='active'`, [t.id, p.id, s.id]));
    if (!m) throw errors.notFound('Proof');
    return sendPhoto(reply, m.storage_key, p.file.replace('.webp', ''));
  });
  app.post('/:slug/jobs/proofs/:id/decide', { preHandler: shopperGuard(app) }, async (req) => {
    needWs(req); const t = shop(req); const s = shopper(req); const { id } = idParam.parse(req.params);
    if (!(await hit(`rl:proof:${s.id}`, 30, 3600))) throw errors.rateLimited();
    const b = z.object({ decision: z.enum(['approved', 'changes']), note: optText(400) }).parse(req.body);
    return withTenant(t.id, async (c) => {
      const r = await decideProof(c, null, t.id, id, { decision: b.decision, note: b.note, by: 'customer', customer_id: s.id });
      await afterProof(c, sctx(t), r.job.id, b.decision, b.note ?? null, 'العميل', r.proof.version);
      const what = r.job.title || r.job.code;
      await notify(c, t.id, { kind: 'proof_decision', severity: b.decision === 'approved' ? 'success' : 'warn', title: b.decision === 'approved' ? `العميل وافق على بروفة ${what}` : `العميل عايز تعديل في ${what}`,
        body: `${r.job.customer_label}${b.note ? ` — ${b.note.slice(0, 140)}` : ''}`, link: `/press/${r.job.id}`, permission: 'job.work', dedupeKey: `proof:${r.proof.id}:${b.decision}` });
      return { ok: true, status: r.proof.status };
    });
  });

  /* ---------------- the tailor's measurements, as the customer sees them */
  app.get('/:slug/tailor/measures', { preHandler: shopperGuard(app) }, async (req) => {
    needWs(req); const t = shop(req); const s = shopper(req);
    if (!t.modules.has('tailoring')) throw errors.notFound('Measures');
    return withTenant(t.id, async (c) => ({ measures: MEASURES, people: (await listProfiles(c, t.id, s.id)).map((p) => ({ id: p.id, person: p.person, gender: p.gender, sizes: sizesOut(p.latest?.sizes), at: p.latest?.at ?? null })) }));
  });
}
