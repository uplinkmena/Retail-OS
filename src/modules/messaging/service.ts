import { PoolClient } from 'pg';
import { row, rows } from '../../platform/db';
import { unseal } from '../../platform/crypto';
import { Connection } from './provider';
import { EVENTS, eventDef } from './events';
import { render, varsUsed, Vars, waPhone } from './render';

/**
 * Putting a message in the outbox, and the handful of store facts every message needs.
 *
 * Queueing happens inside the caller's transaction — the receipt row is written by the same COMMIT that
 * writes the sale — so a sale that rolls back can never text anybody, and a sale that succeeds always
 * leaves its message behind even if the provider is down for an hour.
 */

export type MessagingSettings = {
  owner_phones: string[];
  quiet: { enabled: boolean; from: string; to: string };
  daily_report: { enabled: boolean; time: string };
  alerts: { low_stock: boolean; expiry: boolean; shift_variance: boolean };
};
const DEFAULTS: MessagingSettings = {
  owner_phones: [],
  quiet: { enabled: false, from: '22:00', to: '09:00' },
  daily_report: { enabled: false, time: '21:00' },
  alerts: { low_stock: true, expiry: true, shift_variance: true },
};
export function messagingSettings(settings: any): MessagingSettings {
  const m = settings?.messaging || {};
  return {
    owner_phones: Array.isArray(m.owner_phones) ? m.owner_phones : DEFAULTS.owner_phones,
    quiet: { ...DEFAULTS.quiet, ...(m.quiet || {}) },
    daily_report: { ...DEFAULTS.daily_report, ...(m.daily_report || {}) },
    alerts: { ...DEFAULTS.alerts, ...(m.alerts || {}) },
  };
}

export type StoreInfo = { id: string; slug: string; name: string; phone: string | null; currency: string; timezone: string; country: string; settings: any; messaging: MessagingSettings; whatsapp: boolean };

export async function storeInfo(c: PoolClient, tenantId: string): Promise<StoreInfo | null> {
  const t = await row<any>(c, `SELECT id, slug, name, phone, currency, timezone, country, settings,
      EXISTS (SELECT 1 FROM tenant_modules WHERE tenant_id=$1 AND module='whatsapp' AND enabled) AS whatsapp
     FROM tenants WHERE id=$1`, [tenantId]);
  if (!t) return null;
  return { ...t, timezone: t.timezone || 'Africa/Cairo', country: t.country || 'EG', settings: t.settings || {}, messaging: messagingSettings(t.settings), whatsapp: !!t.whatsapp };
}

const CUR_AR: Record<string, string> = { EGP: 'ج.م', SAR: 'ر.س', AED: 'د.إ', KWD: 'د.ك', QAR: 'ر.ق', BHD: 'د.ب', OMR: 'ر.ع', JOD: 'د.أ', USD: '$', EUR: '€' };
export const currencyLabel = (code = 'EGP') => CUR_AR[code] || code;
/** Money inside a message reads like a price tag: two decimals and thousands separated. */
export const money = (n: number | string | null | undefined) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Empty instead of "0.00", so the template's own rule can drop the whole line. */
export const moneyOrBlank = (n: number | string | null | undefined) => (Math.abs(Number(n || 0)) < 0.005 ? '' : money(n));
export const qty = (n: number | string | null | undefined) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 3 });

export function whenText(at: Date | string, timezone: string, withTime = true): string {
  const d = at instanceof Date ? at : new Date(at);
  try {
    return new Intl.DateTimeFormat('ar-EG', { timeZone: timezone, dateStyle: 'medium', ...(withTime ? { timeStyle: 'short' } : {}) }).format(d);
  } catch {
    return d.toISOString().slice(0, withTime ? 16 : 10).replace('T', ' ');
  }
}

/** The variables every template may use, whatever the event. */
export function storeVars(store: StoreInfo, at: Date = new Date()): Vars {
  return { store: store.name, store_phone: store.phone || '', currency: currencyLabel(store.currency), date: whenText(at, store.timezone) };
}

/* ------------------------------------------------------------------ connection */

export type WaConnection = { tenant_id: string; provider: string; base_url: string; api_key_hint: string; sandbox: boolean; sender_phone: string | null; account_name: string | null; status: string; last_checked_at: string | null; last_error: string | null; account: any; webhook_secret: string };

export async function loadConnection(c: PoolClient, tenantId: string): Promise<WaConnection | null> {
  return row<WaConnection>(c, `SELECT tenant_id, provider, base_url, api_key_hint, sandbox, sender_phone, account_name, status, last_checked_at, last_error, account, webhook_secret
     FROM wa_connections WHERE tenant_id=$1`, [tenantId]);
}
/** The key itself, opened only at the moment of sending or verifying. */
export async function openConnection(c: PoolClient, tenantId: string): Promise<Connection | null> {
  const r = await row<any>(c, `SELECT base_url, api_key_enc, sandbox, status FROM wa_connections WHERE tenant_id=$1`, [tenantId]);
  if (!r || r.status === 'disabled') return null;
  return { baseUrl: r.base_url, apiKey: unseal(r.api_key_enc), sandbox: !!r.sandbox };
}

/**
 * A key that opens the door is not the same thing as an account that may send.
 *
 * UPLINK WA answers `/v1/account` with the services this client has switched on and the subscription or
 * wallet behind them. Reading that at link time is what turns "connected, then every message fails" into a
 * line on the screen naming exactly what to switch on over there.
 */
export type AccountIssue = { code: string; ar: string };
export function accountIssues(account: any): AccountIssue[] {
  if (!account || typeof account !== 'object') return [];
  const out: AccountIssue[] = [];
  const services: any[] = Array.isArray(account.services) ? account.services : [];
  if (!services.some((x) => x?.code === 'whatsapp_notify')) {
    out.push({ code: 'service_not_enabled', ar: 'خدمة إرسال الرسائل (whatsapp_notify) مش مفعّلة للحساب ده في UPLINKO WA. فعّلها من لوحة UPLINKO WA ← العميل ← الخدمات.' });
  }
  const mode = account.client?.billing_mode;
  if (mode === 'prepaid') {
    if (!account.wallet || Number(account.wallet.balance) <= 0) out.push({ code: 'insufficient_credits', ar: 'محفظة الحساب في UPLINKO WA فاضية — اشحنها عشان الرسايل تخرج.' });
  } else if (!account.subscription) {
    out.push({ code: 'subscription_expired', ar: 'مفيش اشتراك فعّال للحساب ده في UPLINKO WA — اعمله اشتراك من لوحة UPLINKO WA.' });
  } else if (Number(account.subscription.remaining) <= 0) {
    out.push({ code: 'quota_exceeded', ar: 'رصيد رسايل الشهر خلص على الاشتراك الحالي في UPLINKO WA.' });
  }
  return out;
}

/** The provider's own refusal, said in words a shop owner can act on. */
export const PROVIDER_AR: Record<string, string> = {
  service_not_enabled: 'خدمة إرسال الرسائل مش مفعّلة للحساب في UPLINKO WA.',
  subscription_expired: 'مفيش اشتراك فعّال للحساب في UPLINKO WA.',
  insufficient_credits: 'رصيد المحفظة في UPLINKO WA خلص.',
  quota_exceeded: 'رصيد رسايل الشهر خلص.',
  daily_cap_reached: 'الحد اليومي للحساب اتستهلك — هتكمل بكرة.',
  channel_unavailable: 'مفيش قناة واتساب متصلة دلوقتي في UPLINKO WA.',
  phone_not_on_whatsapp: 'الرقم ده مش مسجّل على واتساب.',
  invalid_phone: 'الرقم مش صالح.',
  phone_blocked: 'الرقم ده محظور.',
  client_suspended: 'الحساب موقوف في UPLINKO WA.',
  client_pending: 'الحساب لسه مستني التفعيل في UPLINKO WA.',
  unauthorized: 'المفتاح مرفوض — جدّده من UPLINKO WA والصقه تاني.',
  forbidden: 'الحساب مش مسموح له بالإجراء ده في UPLINKO WA.',
  rate_limited: 'طلبات كتير في وقت قصير — بيحاول تاني لوحده.',
  timeout: 'UPLINKO WA ماردّش في الوقت المحدد — بيحاول تاني لوحده.',
  network: 'مقدرناش نوصل لـUPLINKO WA — بيحاول تاني لوحده.',
  send_failed: 'واتساب رفض الرسالة.',
  not_connected: 'مفيش رقم واتساب متربوط للمتجر.',
};

/* ------------------------------------------------------------------ templates */

/** Gives a store the full set of templates the first time it opens the screen, or after a new event ships. */
export async function ensureTemplates(c: PoolClient, tenantId: string): Promise<number> {
  let added = 0;
  for (const e of EVENTS) {
    const r = await c.query(`INSERT INTO message_templates(tenant_id, event, body, enabled) VALUES ($1,$2,$3,$4) ON CONFLICT (tenant_id, event, channel) DO NOTHING`,
      [tenantId, e.key, e.body, !e.off]);
    added += r.rowCount || 0;
  }
  return added;
}

export type TemplateRow = { id: string; event: string; enabled: boolean; body: string; updated_at: string; updated_by: string | null };
export async function templateFor(c: PoolClient, tenantId: string, event: string): Promise<TemplateRow | null> {
  return row<TemplateRow>(c, `SELECT id, event, enabled, body, updated_at, updated_by FROM message_templates WHERE tenant_id=$1 AND event=$2 AND channel='whatsapp'`, [tenantId, event]);
}
export async function allTemplates(c: PoolClient, tenantId: string): Promise<TemplateRow[]> {
  return rows<TemplateRow>(c, `SELECT id, event, enabled, body, updated_at, updated_by FROM message_templates WHERE tenant_id=$1 AND channel='whatsapp'`, [tenantId]);
}

/* ------------------------------------------------------------------ quiet hours */

/**
 * When the store asked not to disturb anyone, a non-urgent message waits for morning instead of being dropped.
 * Postgres does the timezone arithmetic, because "10 م بتوقيت المحل" is a different instant every six months.
 */
export async function quietUntil(c: PoolClient, timezone: string, quiet: MessagingSettings['quiet']): Promise<Date | null> {
  if (!quiet.enabled || !quiet.from || !quiet.to || quiet.from === quiet.to) return null;
  const r = await row<any>(c, `
    WITH l AS (SELECT (now() AT TIME ZONE $1) AS local, $2::time AS qfrom, $3::time AS qto)
    SELECT CASE
      WHEN NOT (CASE WHEN qfrom < qto THEN local::time >= qfrom AND local::time < qto ELSE local::time >= qfrom OR local::time < qto END) THEN NULL
      WHEN local::time < qto THEN (date_trunc('day', local) + qto) AT TIME ZONE $1
      ELSE (date_trunc('day', local) + interval '1 day' + qto) AT TIME ZONE $1
    END AS until FROM l`, [timezone, quiet.from, quiet.to]);
  return r?.until ? new Date(r.until) : null;
}

/* ------------------------------------------------------------------ queueing */

export type QueueInput = {
  event: string;
  /** Explicit recipient (owner alerts, a number typed by hand). Customer events may pass customerId instead. */
  phone?: string | null;
  label?: string | null;
  customerId?: string | null;
  vars?: Vars;
  docType?: string | null;
  docId?: string | null;
  docCode?: string | null;
  branchId?: string | null;
  dedupeKey?: string | null;
  createdBy?: string | null;
  createdLabel?: string | null;
  /** Text typed or edited by a person; skips the template but still goes through the outbox. */
  body?: string | null;
  /** A person pressed send: ignore the template's own on/off switch. */
  force?: boolean;
};
/** Why a message was not queued; the screens that send by hand say it out loud instead of failing quietly. */
export type SkipReason = 'module_off' | 'not_connected' | 'template_off' | 'no_template' | 'no_phone' | 'duplicate' | 'empty' | 'blocked';
export type QueueResult = { ok: true; id: string; to: string; body: string } | { ok: false; skip: SkipReason };
export type BuiltMessage = { ok: true; to: string; label: string | null; body: string; store: StoreInfo } | { ok: false; skip: SkipReason };
const skip = (s: SkipReason): any => ({ ok: false, skip: s });

/**
 * Everything queueing does except writing the row: the same checks, the same text, the same number.
 * A screen that sends by hand shows this first, so nobody presses send on a message they have not read.
 */
export async function buildMessage(c: PoolClient, tenantId: string, input: QueueInput, store?: StoreInfo | null): Promise<BuiltMessage> {
  const s = store ?? (await storeInfo(c, tenantId));
  if (!s || !s.whatsapp) return skip('module_off');

  const conn = await row<any>(c, `SELECT status FROM wa_connections WHERE tenant_id=$1`, [tenantId]);
  if (!conn || conn.status === 'disabled') return skip('not_connected');

  const def = eventDef(input.event);
  let body = input.body ?? null;
  if (!body) {
    let tpl = await templateFor(c, tenantId, input.event);
    // a store that linked its number before this event existed has no row for it yet: seed what is missing, once
    if (!tpl && def) { await ensureTemplates(c, tenantId); tpl = await templateFor(c, tenantId, input.event); }
    if (!tpl) return skip('no_template');
    if (!tpl.enabled && !input.force) return skip('template_off');
    body = render(tpl.body, { ...storeVars(s), ...(input.vars || {}) });
  }
  if (!body.trim()) return skip('empty');

  let phone = input.phone ?? null;
  let label = input.label ?? null;
  if (!phone && input.customerId) {
    const cust = await row<any>(c, `SELECT name, phone, status FROM customers WHERE tenant_id=$1 AND id=$2`, [tenantId, input.customerId]);
    if (!cust || cust.status !== 'active') return skip('blocked');
    phone = cust.phone; label = label || cust.name;
  }
  const to = waPhone(phone, s.country);
  if (!to) return skip('no_phone');
  return { ok: true, to, label, body, store: s };
}

export async function queueMessage(c: PoolClient, tenantId: string, input: QueueInput, store?: StoreInfo | null): Promise<QueueResult> {
  const built = await buildMessage(c, tenantId, input, store);
  if (!built.ok) return built;
  const { to, label, body, store: s } = built;
  const def = eventDef(input.event);
  const r = await row<any>(c, `
    INSERT INTO message_outbox(tenant_id, event, to_phone, to_label, customer_id, body, vars, doc_type, doc_id, doc_code, branch_id, dedupe_key, created_by, created_label, next_attempt_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14, coalesce($15, now()))
    ON CONFLICT (tenant_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
    RETURNING id`,
    [tenantId, input.event, to, label, input.customerId ?? null, body, JSON.stringify(input.vars || {}), input.docType ?? null, input.docId ?? null, input.docCode ?? null,
     input.branchId ?? null, input.dedupeKey ?? null, input.createdBy ?? null, input.createdLabel ?? null,
     def?.urgent ? null : await quietUntil(c, s.timezone, s.messaging.quiet)]);
  if (!r) return skip('duplicate');
  return { ok: true, id: r.id, to, body };
}

/** The same message to each of the store's owner numbers; returns how many were queued. */
export async function queueToOwners(c: PoolClient, tenantId: string, input: Omit<QueueInput, 'phone' | 'customerId'>, store?: StoreInfo | null): Promise<number> {
  const s = store ?? (await storeInfo(c, tenantId));
  if (!s) return 0;
  let n = 0;
  for (const p of s.messaging.owner_phones) {
    const key = input.dedupeKey ? `${input.dedupeKey}:${p}` : null;
    if ((await queueMessage(c, tenantId, { ...input, phone: p, label: s.name, dedupeKey: key }, s)).ok) n++;
  }
  return n;
}

/* ------------------------------------------------------------------ in-app notifications */

export type NotifyInput = { kind: string; severity?: 'info' | 'success' | 'warn' | 'danger'; title: string; body?: string | null; link?: string | null; permission?: string | null; branchId?: string | null; data?: any; dedupeKey?: string | null };

/** One line in the store's notification centre. Deduplicated so an alert never becomes noise. */
export async function notify(c: PoolClient, tenantId: string, n: NotifyInput): Promise<string | null> {
  const r = await row<any>(c, `
    INSERT INTO notifications(tenant_id, kind, severity, title, body, link, permission, branch_id, data, dedupe_key)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
    ON CONFLICT (tenant_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING RETURNING id`,
    [tenantId, n.kind, n.severity || 'info', n.title, n.body ?? null, n.link ?? null, n.permission ?? null, n.branchId ?? null, JSON.stringify(n.data || {}), n.dedupeKey ?? null]);
  return r?.id ?? null;
}

/** Variables a template asks for that the event never supplies — shown while editing, not at send time. */
export function unknownVars(event: string, body: string): string[] {
  const def = eventDef(event);
  const known = new Set([...(def?.vars || []).map((v) => v.key), 'store', 'store_phone', 'currency', 'date']);
  return varsUsed(body).filter((v) => !known.has(v));
}
