import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { row, rows, withTenant } from '../../platform/db';
import { need, needAny, needModule, staff, tenant } from '../../platform/auth';
import { actorOf, idParam, like, optText, page } from '../../platform/http';
import { auditIn, audit } from '../../platform/audit';
import { errors } from '../../platform/errors';
import { seal, randomToken } from '../../platform/crypto';
import { config } from '../../config';
import { BUILT_MILESTONE } from '../../catalog/modules';
import { EVENTS, eventDef } from './events';
import { preview, render, waPhone } from './render';
import { providerFor } from './provider';
import { accountIssues, PROVIDER_AR, allTemplates, buildMessage, ensureTemplates, loadConnection, messagingSettings, openConnection, queueMessage, SkipReason, storeInfo, storeVars, unknownVars } from './service';
import { manualVars, saleOf } from './manual';
import { retryMessage } from './outbox';
import { dayFigures, queueDailyReport, reportVars } from './report';
import { publicUrl } from '../../platform/public-url';
import { adminGuard } from '../auth/admin-lock';

/**
 * The store's own WhatsApp: linking the number, the wording of every message, the log of what went out,
 * and the notification centre.
 *
 * The key itself is write-only. It is sealed on the way in, never returned by any route, and the screen
 * identifies it by its last four characters — the same way a bank shows a card.
 */

const TIME = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM');

/** A skip is not a failure, but the person who pressed send has to know why nothing happened. */
const SKIP_AR: Record<SkipReason, string> = {
  module_off: 'خاصية الواتساب مش مفعّلة',
  not_connected: 'مفيش رقم واتساب متربوط — اربط الرقم الأول',
  template_off: 'القالب ده مقفول — شغّله من صفحة القوالب',
  no_template: 'القالب ده مش موجود',
  no_phone: 'مفيش رقم موبايل صالح',
  duplicate: 'الرسالة دي اتبعتت قبل كده',
  empty: 'نص الرسالة فاضي',
  blocked: 'حساب العميل موقوف',
};

function catalogue(templates: { event: string; enabled: boolean; body: string; updated_at: string }[], modules: Set<string>) {
  const byEvent = new Map(templates.map((t) => [t.event, t]));
  return EVENTS.map((e) => {
    const t = byEvent.get(e.key);
    return {
      key: e.key, ar: e.ar, en: e.en, desc: e.desc, desc_en: e.descEn, audience: e.audience, manual: !!e.manual, urgent: !!e.urgent,
      since: e.since, ready: e.since <= BUILT_MILESTONE,
      // an event whose own feature is switched off is shown, and says so, instead of quietly never firing
      module: e.module ?? null, module_on: !e.module || modules.has(e.module),
      vars: e.vars, default_body: e.body,
      enabled: t ? t.enabled : !e.off, body: t ? t.body : e.body, updated_at: t?.updated_at ?? null,
      customised: !!t && t.body.trim() !== e.body.trim(),
    };
  });
}

export async function messagingRoutes(app: FastifyInstance) {
  // linking the number, its settings and the texts are part of the administration section: with «قفل الإدارة» on they need the owner's password
  const locked = adminGuard(app);

  /* ---------------- connection ---------------- */

  app.get('/whatsapp', { preHandler: [need('whatsapp.manage'), needModule('whatsapp')] }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      await ensureTemplates(c, t.id);
      const conn = await loadConnection(c, t.id);
      const counts = await row<any>(c, `
        SELECT count(*) FILTER (WHERE status IN ('queued','sending')) AS pending,
               count(*) FILTER (WHERE status IN ('sent','delivered','read') AND created_at >= now() - interval '30 days') AS sent_30d,
               count(*) FILTER (WHERE status='failed' AND created_at >= now() - interval '30 days') AS failed_30d
          FROM message_outbox WHERE tenant_id=$1`, [t.id]);
      return {
        connection: conn ? { ...conn, webhook_secret: undefined, issues: accountIssues(conn.account), webhook_url: `${await publicUrl()}/api/v1/wa/webhook/${t.id}` } : null,
        settings: messagingSettings(t.settings),
        events: catalogue(await allTemplates(c, t.id), t.modules),
        counts: { pending: Number(counts!.pending), sent_30d: Number(counts!.sent_30d), failed_30d: Number(counts!.failed_30d) },
        // the address used when the box is left empty: the docker name on the server, the public one on a shop's own PC
        default_base_url: config.waBaseUrl,
        // a shop's own PC cannot be reached from the internet, so nothing can come IN: no failure reports, no chat orders
        inbound: config.edition !== 'desktop',
      };
    });
  });

  app.put('/whatsapp/connection', { preHandler: [need('whatsapp.manage'), needModule('whatsapp'), locked] }, async (req) => {
    const b = z.object({
      api_key: z.string().trim().min(12).max(200),
      base_url: z.string().trim().url().max(200).optional(),
      sender_phone: optText(30),
    }).parse(req.body);
    const t = tenant(req);
    const baseUrl = (b.base_url || config.waBaseUrl).replace(/\/+$/, '');
    const check = await providerFor({ baseUrl, apiKey: b.api_key }).verify();
    if (!check.ok) throw errors.validation(check.error || 'The key was refused', `UPLINKO WA رفض المفتاح: ${check.error || 'غير معروف'}`);

    const hint = `${b.api_key.slice(0, 8)}…${b.api_key.slice(-4)}`;
    const saved = await withTenant(t.id, async (c) => {
      const before = await loadConnection(c, t.id);
      const r = await row<any>(c, `
        INSERT INTO wa_connections(tenant_id, base_url, api_key_enc, api_key_hint, sandbox, sender_phone, account_name, webhook_secret, status, last_checked_at, last_error, account, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'connected',now(),NULL,$9,$10)
        ON CONFLICT (tenant_id) DO UPDATE SET base_url=EXCLUDED.base_url, api_key_enc=EXCLUDED.api_key_enc, api_key_hint=EXCLUDED.api_key_hint,
          sandbox=EXCLUDED.sandbox, sender_phone=EXCLUDED.sender_phone, account_name=EXCLUDED.account_name,
          status='connected', last_checked_at=now(), last_error=NULL, account=EXCLUDED.account
        RETURNING tenant_id`,
        [t.id, baseUrl, seal(b.api_key), hint, !!check.sandbox, b.sender_phone, check.accountName, before?.webhook_secret || randomToken(24), JSON.stringify(check.account || {}), staff(req).id]);
      await ensureTemplates(c, t.id);
      await auditIn(c, {
        tenantId: t.id, actor: actorOf(req), action: 'whatsapp.connected', target: { type: 'store', id: t.id, label: t.name },
        before: before ? { key: before.api_key_hint, account: before.account_name } : null,
        after: { key: hint, account: check.accountName, sandbox: !!check.sandbox, base_url: baseUrl },
      });
      return r;
    });
    if (!saved) throw errors.conflict('Could not save the connection');
    return withTenant(t.id, async (c) => {
      const fresh = await loadConnection(c, t.id);
      return { connection: { ...fresh, webhook_secret: undefined, issues: accountIssues(fresh?.account) }, sandbox: !!check.sandbox };
    });
  });

  app.post('/whatsapp/verify', { preHandler: [need('whatsapp.manage'), needModule('whatsapp')] }, async (req) => {
    const t = tenant(req);
    const conn = await withTenant(t.id, (c) => openConnection(c, t.id));
    if (!conn) throw errors.state('WhatsApp is not connected', 'مفيش رقم متربوط');
    const check = await providerFor(conn).verify();
    return withTenant(t.id, async (c) => {
      await c.query(`UPDATE wa_connections SET status=$2, last_checked_at=now(), last_error=$3, account=coalesce($4, account), account_name=coalesce($5, account_name), sandbox=coalesce($6, sandbox) WHERE tenant_id=$1`,
        [t.id, check.ok ? 'connected' : 'error', check.ok ? null : check.error || 'unknown', check.account ? JSON.stringify(check.account) : null, check.accountName ?? null, check.ok ? !!check.sandbox : null]);
      const fresh = await loadConnection(c, t.id);
      return { ok: check.ok, error: check.error ?? null, issues: accountIssues(fresh?.account), connection: { ...fresh, webhook_secret: undefined, issues: accountIssues(fresh?.account) } };
    });
  });

  app.delete('/whatsapp/connection', { preHandler: [need('whatsapp.manage'), needModule('whatsapp'), locked] }, async (req) => {
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const before = await loadConnection(c, t.id);
      if (!before) throw errors.notFound('Connection');
      await c.query(`DELETE FROM wa_connections WHERE tenant_id=$1`, [t.id]);
      // messages already waiting have nowhere to go; say so on the row instead of retrying forever
      await c.query(`UPDATE message_outbox SET status='cancelled', error='WhatsApp was disconnected', error_code='not_connected' WHERE tenant_id=$1 AND status IN ('queued','sending')`, [t.id]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'whatsapp.disconnected', target: { type: 'store', id: t.id, label: t.name }, before: { key: before.api_key_hint, account: before.account_name } });
      return { ok: true };
    });
  });

  app.put('/whatsapp/settings', { preHandler: [need('whatsapp.manage'), needModule('whatsapp'), locked] }, async (req) => {
    const b = z.object({
      owner_phones: z.array(z.string().trim().max(30)).max(10).default([]),
      quiet: z.object({ enabled: z.boolean(), from: TIME, to: TIME }),
      daily_report: z.object({ enabled: z.boolean(), time: TIME }),
      alerts: z.object({ low_stock: z.boolean(), expiry: z.boolean(), shift_variance: z.boolean() }),
    }).parse(req.body);
    if (b.quiet.enabled && b.quiet.from === b.quiet.to) throw errors.validation('Quiet hours cannot start and end at the same minute', 'وقت الهدوء مينفعش يبدأ وينتهي في نفس الدقيقة');
    const t = tenant(req);
    const phones: string[] = [];
    for (const p of b.owner_phones) {
      const n = waPhone(p, t.country);
      if (!n) throw errors.validation(`"${p}" is not a phone number`, `«${p}» مش رقم موبايل صالح`);
      if (!phones.includes(n)) phones.push(n);
    }
    const next = { ...b, owner_phones: phones };
    await withTenant(t.id, async (c) => {
      const cur = await row<any>(c, `SELECT settings FROM tenants WHERE id=$1 FOR UPDATE`, [t.id]);
      await c.query(`UPDATE tenants SET settings=$2 WHERE id=$1`, [t.id, JSON.stringify({ ...(cur!.settings || {}), messaging: next })]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'whatsapp.settings_updated', target: { type: 'store', id: t.id, label: t.name }, before: messagingSettings(cur!.settings), after: next });
    });
    return { settings: next };
  });

  /* ---------------- templates ---------------- */

  app.put('/whatsapp/templates/:event', { preHandler: [need('template.manage'), needModule('whatsapp'), locked] }, async (req) => {
    const { event } = z.object({ event: z.string().max(40) }).parse(req.params);
    const b = z.object({ body: z.string().trim().min(1).max(3000), enabled: z.boolean() }).parse(req.body);
    const def = eventDef(event);
    if (!def) throw errors.notFound('Event');
    const unknown = unknownVars(event, b.body);
    if (unknown.length) throw errors.validation(`Unknown variables: ${unknown.join(', ')}`, `متغيرات مش موجودة في الحدث ده: ${unknown.map((u) => `{{${u}}}`).join('، ')}`);
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      await ensureTemplates(c, t.id);
      const before = await row<any>(c, `SELECT enabled, body FROM message_templates WHERE tenant_id=$1 AND event=$2 AND channel='whatsapp'`, [t.id, event]);
      const r = await row<any>(c, `UPDATE message_templates SET body=$3, enabled=$4, updated_by=$5 WHERE tenant_id=$1 AND event=$2 AND channel='whatsapp' RETURNING id, event, enabled, body, updated_at`,
        [t.id, event, b.body, b.enabled, staff(req).id]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'template.updated', target: { type: 'template', id: r!.id, label: def.ar }, before, after: { enabled: b.enabled, body: b.body } });
      return r;
    });
  });

  app.post('/whatsapp/templates/:event/reset', { preHandler: [need('template.manage'), needModule('whatsapp'), locked] }, async (req) => {
    const { event } = z.object({ event: z.string().max(40) }).parse(req.params);
    const def = eventDef(event);
    if (!def) throw errors.notFound('Event');
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const before = await row<any>(c, `SELECT enabled, body FROM message_templates WHERE tenant_id=$1 AND event=$2 AND channel='whatsapp'`, [t.id, event]);
      const r = await row<any>(c, `UPDATE message_templates SET body=$3, updated_by=$4 WHERE tenant_id=$1 AND event=$2 AND channel='whatsapp' RETURNING id, event, enabled, body, updated_at`, [t.id, event, def.body, staff(req).id]);
      if (!r) throw errors.notFound('Template');
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'template.reset', target: { type: 'template', id: r.id, label: def.ar }, before, after: { body: def.body } });
      return r;
    });
  });

  app.post('/whatsapp/preview', { preHandler: [needAny('template.manage', 'whatsapp.manage'), needModule('whatsapp')] }, async (req) => {
    const b = z.object({ event: z.string().max(40), body: z.string().max(3000).optional() }).parse(req.body);
    const def = eventDef(b.event);
    if (!def) throw errors.notFound('Event');
    const t = tenant(req);
    const store = await withTenant(t.id, (c) => storeInfo(c, t.id));
    const samples: Record<string, string> = {};
    for (const v of def.vars) samples[v.key] = v.sample;
    // the store's own name, currency and phone beat the sample values: a preview should read like a real message
    const text = store ? render(b.body ?? def.body, { ...samples, ...storeVars(store) }) : preview(def, b.body);
    return { text, unknown: unknownVars(b.event, b.body ?? def.body) };
  });

  /* ---------------- sending by hand ---------------- */

  app.post('/whatsapp/test', { preHandler: [need('whatsapp.manage'), needModule('whatsapp')] }, async (req) => {
    const b = z.object({ phone: z.string().trim().min(5).max(30) }).parse(req.body);
    const t = tenant(req), s = staff(req);
    // ask UPLINK WA first: queueing a message the account is not allowed to send only produces a failure later
    const conn = await withTenant(t.id, (c) => openConnection(c, t.id));
    if (!conn) throw errors.state('WhatsApp is not connected', SKIP_AR.not_connected);
    const check = await providerFor(conn).verify();
    if (!check.ok) throw errors.state(check.error || 'refused', PROVIDER_AR[check.code || ''] || `UPLINKO WA رفض الاتصال: ${check.error || ''}`);
    await withTenant(t.id, (c) => c.query(`UPDATE wa_connections SET account=$2, last_checked_at=now(), status='connected', last_error=NULL WHERE tenant_id=$1`, [t.id, JSON.stringify(check.account || {})]));
    const issues = accountIssues(check.account);
    if (issues.length) throw errors.state(`account not ready: ${issues.map((i) => i.code).join(', ')}`, issues.map((i) => i.ar).join(' '));
    const r = await withTenant(t.id, (c) => queueMessage(c, t.id, {
      event: 'test', phone: b.phone, label: s.name, vars: { user: s.name }, force: true, createdBy: s.id, createdLabel: s.name,
    }));
    if (!r.ok) throw errors.state(`Nothing was queued: ${r.skip}`, SKIP_AR[r.skip]);
    await audit({ tenantId: t.id, actor: actorOf(req), action: 'whatsapp.test_sent', target: { type: 'message', id: r.id, label: r.to } });
    return { id: r.id, to: r.to, body: r.body };
  });

  app.post('/whatsapp/send', { preHandler: [need('campaign.send'), needModule('whatsapp')] }, async (req) => {
    const b = z.object({
      event: z.string().max(40),
      customer_id: z.string().uuid().nullish(),
      phone: z.string().trim().max(30).nullish(),
      sale_id: z.string().uuid().nullish(),
      note: optText(300),
      body: z.string().trim().max(3000).nullish(),
      preview: z.boolean().optional(),
    }).parse(req.body);
    const def = eventDef(b.event);
    if (!def) throw errors.notFound('Event');
    if (!def.manual) throw errors.state('This message is only sent by the system', 'الرسالة دي بتتبعت تلقائي بس');
    const t = tenant(req), s = staff(req);

    return withTenant(t.id, async (c) => {
      const store = await storeInfo(c, t.id);
      if (!store) throw errors.notFound('Store');
      const sale = b.sale_id ? await saleOf(c, t.id, b.sale_id) : null;
      const customerId = b.customer_id ?? sale?.customer_id ?? null;
      if (!customerId && !b.phone) throw errors.validation('Pick a customer or type a number', 'اختار عميل أو اكتب رقم');
      const input = {
        event: b.event, customerId, phone: b.phone ?? null, body: b.body ?? null,
        vars: await manualVars(c, t.id, b.event, { customer_id: customerId, sale_id: b.sale_id ?? null, note: b.note, user: s.name }, store),
        docType: sale ? 'sale' : null, docId: sale?.id ?? null, docCode: sale?.code ?? null,
        force: true, createdBy: s.id, createdLabel: s.name,
      };
      if (b.preview) {
        const built = await buildMessage(c, t.id, input, store);
        if (!built.ok) throw errors.state(`Nothing to send: ${built.skip}`, SKIP_AR[built.skip]);
        return { preview: true, to: built.to, body: built.body };
      }
      const r = await queueMessage(c, t.id, input, store);
      if (!r.ok) throw errors.state(`Nothing was queued: ${r.skip}`, SKIP_AR[r.skip]);
      await auditIn(c, { tenantId: t.id, actor: actorOf(req), action: 'message.sent_by_hand', target: { type: 'message', id: r.id, label: `${def.ar} → ${r.to}` }, after: { event: b.event, to: r.to, sale: sale?.code ?? null } });
      return { id: r.id, to: r.to, body: r.body };
    });
  });

  /* ---------------- the log ---------------- */

  app.get('/whatsapp/messages', { preHandler: [needAny('whatsapp.manage', 'campaign.send'), needModule('whatsapp')] }, async (req) => {
    const qs = z.object({ status: z.enum(['queued', 'sending', 'sent', 'delivered', 'read', 'failed', 'cancelled']).optional(), event: z.string().max(40).optional(), q: z.string().max(60).optional(), customer_id: z.string().uuid().optional() }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    const t = tenant(req);
    const where: string[] = ['m.tenant_id=$1'];
    const p: any[] = [t.id];
    if (qs.status) { p.push(qs.status); where.push(`m.status=$${p.length}`); }
    if (qs.event) { p.push(qs.event); where.push(`m.event=$${p.length}`); }
    if (qs.customer_id) { p.push(qs.customer_id); where.push(`m.customer_id=$${p.length}`); }
    if (qs.q) { p.push(like(qs.q)); where.push(`(m.to_phone ILIKE $${p.length} OR m.to_label ILIKE $${p.length} OR m.doc_code ILIKE $${p.length})`); }
    return withTenant(t.id, async (c) => {
      const total = await row<any>(c, `SELECT count(*)::int AS n FROM message_outbox m WHERE ${where.join(' AND ')}`, p);
      const items = await rows<any>(c, `
        SELECT m.id, m.event, m.to_phone, m.to_label, m.customer_id, m.body, m.status, m.attempts, m.error, m.error_code,
               m.doc_type, m.doc_id, m.doc_code, m.created_at, m.next_attempt_at, m.sent_at, m.delivered_at, m.read_at, m.created_label
          FROM message_outbox m WHERE ${where.join(' AND ')}
         ORDER BY m.created_at DESC, m.id DESC LIMIT $${p.length + 1} OFFSET $${p.length + 2}`, [...p, limit, offset]);
      // the provider's own words stay on the row; the line the shop can act on is added next to them
      return { items: items.map((m) => ({ ...m, event_ar: eventDef(m.event)?.ar || m.event, event_en: eventDef(m.event)?.en || m.event, error_ar: m.error_code ? PROVIDER_AR[m.error_code] ?? null : null })), total: total!.n, limit, offset };
    });
  });

  app.post('/whatsapp/messages/:id/retry', { preHandler: [need('whatsapp.manage'), needModule('whatsapp')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const t = tenant(req);
    if (!(await retryMessage(t.id, id))) throw errors.state('Only a failed or cancelled message can be sent again', 'الرسالة دي مش فاشلة عشان تتبعت تاني');
    await audit({ tenantId: t.id, actor: actorOf(req), action: 'message.retried', target: { type: 'message', id } });
    return { ok: true };
  });

  app.post('/whatsapp/messages/:id/cancel', { preHandler: [need('whatsapp.manage'), needModule('whatsapp')] }, async (req) => {
    const { id } = idParam.parse(req.params);
    const t = tenant(req);
    const done = await withTenant(t.id, async (c) => (await c.query(`UPDATE message_outbox SET status='cancelled' WHERE tenant_id=$1 AND id=$2 AND status='queued' RETURNING id`, [t.id, id])).rows.length);
    if (!done) throw errors.state('Only a waiting message can be cancelled', 'الرسالة دي مش مستنية عشان تتلغي');
    await audit({ tenantId: t.id, actor: actorOf(req), action: 'message.cancelled', target: { type: 'message', id } });
    return { ok: true };
  });

  /* ---------------- the owner's daily report ---------------- */

  app.get('/whatsapp/report', { preHandler: [needAny('whatsapp.manage', 'report.view'), needModule('owner_daily_report')] }, async (req) => {
    const qs = z.object({ day: z.coerce.number().int().min(0).max(30).default(0) }).parse(req.query || {});
    const t = tenant(req);
    return withTenant(t.id, async (c) => {
      const store = await storeInfo(c, t.id);
      if (!store) throw errors.notFound('Store');
      const figures = await dayFigures(c, t.id, store.timezone, qs.day);
      const tpl = await row<any>(c, `SELECT body FROM message_templates WHERE tenant_id=$1 AND event='owner_daily_report' AND channel='whatsapp'`, [t.id]);
      const def = eventDef('owner_daily_report')!;
      return { figures, text: render(tpl?.body || def.body, { ...storeVars(store), ...reportVars(figures, store) }), to: store.messaging.owner_phones };
    });
  });

  app.post('/whatsapp/report/send', { preHandler: [need('whatsapp.manage'), needModule('owner_daily_report')] }, async (req) => {
    const b = z.object({ day: z.coerce.number().int().min(0).max(30).default(0) }).parse(req.body || {});
    const t = tenant(req);
    const out = await withTenant(t.id, async (c) => {
      const store = await storeInfo(c, t.id);
      if (!store) throw errors.notFound('Store');
      if (!store.messaging.owner_phones.length) throw errors.state('No owner number is set', 'ضيف رقم المالك الأول من الإعدادات');
      return queueDailyReport(c, store, b.day);
    });
    if (!out.queued) throw errors.state('The report for this day already went out', 'تقرير اليوم ده اتبعت قبل كده');
    await audit({ tenantId: t.id, actor: actorOf(req), action: 'report.sent', target: { type: 'report', label: out.figures.date }, after: { queued: out.queued } });
    return { queued: out.queued, date: out.figures.date };
  });

  /* ---------------- the notification centre ---------------- */

  app.get('/notifications', async (req) => {
    const qs = z.object({ unread: z.coerce.boolean().optional() }).parse(req.query || {});
    const { limit, offset } = page(req.query);
    const t = tenant(req), s = staff(req);
    const perms = [...s.permissions];
    return withTenant(t.id, async (c) => {
      const mine = `n.tenant_id=$1 AND (n.permission IS NULL OR n.permission = ANY($2::text[]))`;
      const unread = qs.unread ? ` AND r.user_id IS NULL` : '';
      const items = await rows<any>(c, `
        SELECT n.id, n.kind, n.severity, n.title, n.body, n.link, n.data, n.created_at, (r.user_id IS NOT NULL) AS read
          FROM notifications n LEFT JOIN notification_reads r ON r.notification_id=n.id AND r.user_id=$3
         WHERE ${mine}${unread}
         ORDER BY n.created_at DESC, n.id DESC LIMIT $4 OFFSET $5`, [t.id, perms, s.id, limit, offset]);
      const count = await row<any>(c, `
        SELECT count(*)::int AS unread FROM notifications n LEFT JOIN notification_reads r ON r.notification_id=n.id AND r.user_id=$3
         WHERE ${mine} AND r.user_id IS NULL`, [t.id, perms, s.id]);
      return { items, unread: count!.unread, limit, offset };
    });
  });

  app.post('/notifications/read', async (req) => {
    const b = z.object({ ids: z.array(z.string().uuid()).max(200).optional(), all: z.boolean().optional() }).parse(req.body || {});
    const t = tenant(req), s = staff(req);
    const perms = [...s.permissions];
    return withTenant(t.id, async (c) => {
      const r = await c.query(`
        INSERT INTO notification_reads(tenant_id, notification_id, user_id)
        SELECT n.tenant_id, n.id, $3 FROM notifications n
         WHERE n.tenant_id=$1 AND (n.permission IS NULL OR n.permission = ANY($2::text[]))
           AND ($4::uuid[] IS NULL OR n.id = ANY($4::uuid[]))
        ON CONFLICT DO NOTHING`, [t.id, perms, s.id, b.all ? null : (b.ids || [])]);
      return { read: r.rowCount || 0 };
    });
  });
}
