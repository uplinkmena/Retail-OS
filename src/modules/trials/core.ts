import { createHash, randomBytes } from 'node:crypto';
import { pone, pq } from '../../platform/db';
import { errors, ApiError } from '../../platform/errors';
import { seal, unseal } from '../../platform/crypto';
import { config } from '../../config';
import { publicUrl } from '../../platform/public-url';
import { activate, licenseState, forgetLicense } from '../../platform/license';
import { templateByCode } from '../../catalog/templates';
import { createStore } from '../platform/service';
import { providerFor } from '../messaging/provider';
import { waPhone } from '../messaging/render';

/**
 * Free trials opened from UPLINKO Control (contract §3–§4, docs/TRIALS.md). Control approves; this side opens the
 * business with its type, makes its owner from the phone, activates the trial licence on it the ordinary way, and
 * welcomes the owner on WhatsApp — from UPLINKO's own number, because a business born a minute ago has none.
 */

/** The types a trial may be asked for — every one of them built and live. Enterprise and custom are not self-serve. */
export const TRIAL_TYPES: { slug: string; template: string }[] = [
  ['supermarket', 'SUPERMARKET'], ['grocery', 'GROCERY'], ['roastery', 'ROASTERY'], ['fashion', 'FASHION'], ['electronics', 'ELECTRONICS'],
  ['mobile-repair', 'MOBILE_REPAIR'], ['computer-service', 'COMPUTER_SERVICE'], ['salon', 'SALON'], ['barber', 'BARBER'], ['restaurant', 'RESTAURANT'],
  ['sweets', 'SWEETS'], ['bakery', 'BAKERY'], ['sports-club', 'SPORTS_CLUB'], ['nursery', 'NURSERY'], ['events-hall', 'EVENTS_HALL'], ['rental', 'RENTAL'],
  ['laundry', 'LAUNDRY'], ['perfumes', 'PERFUMES'], ['vet-pets', 'VET_PETS'], ['bookshop', 'BOOKSHOP'], ['general-retail', 'GENERAL_RETAIL'],
  // 2026-11-08: the eight new trades
  ['butcher', 'BUTCHER'], ['building-materials', 'BUILDING_MATERIALS'], ['timber', 'TIMBER'], ['optics', 'OPTICS'], ['florist', 'FLORIST'], ['tutoring', 'TUTORING'], ['gaming', 'GAMING'], ['stays', 'STAYS'],
  // 2026-11-09: the pharmacy, and phones with top-up and wallets
  ['pharmacy', 'PHARMACY'], ['mobile-wallets', 'MOBILE_WALLETS'],
].map(([slug, template]) => ({ slug, template }));
export const trialTypes = () => TRIAL_TYPES.map((x) => ({ slug: x.slug, template: x.template, ar: templateByCode(x.template)?.ar ?? x.template, en: templateByCode(x.template)?.en ?? x.template }));
/** A slug, or the template code itself (SUPERMARKET). Anything else is not a trial type. */
export function templateForType(t: string): string | null {
  const v = String(t || '').trim();
  return TRIAL_TYPES.find((x) => x.slug === v.toLowerCase() || x.template === v.toUpperCase())?.template ?? null;
}

/* ---------------------------------------------------------------- UPLINKO's own WhatsApp, for trial messages */

export type TrialSettings = { wa_base_url: string; wa_api_key_enc: string | null; subscribe_phone: string; link_days: number; remind_days: number };
const DEFAULTS: TrialSettings = { wa_base_url: '', wa_api_key_enc: null, subscribe_phone: '', link_days: 7, remind_days: 3 };
export async function trialSettings(): Promise<TrialSettings> {
  const v = (await pone<any>(`SELECT value FROM platform_settings WHERE key='trials'`).catch(() => null))?.value || {};
  return { ...DEFAULTS, ...v };
}
/** What a screen may see: never the key, only that there is one. */
export const publicTrialSettings = (s: TrialSettings) => ({ wa_base_url: s.wa_base_url, has_wa_key: !!s.wa_api_key_enc, subscribe_phone: s.subscribe_phone, link_days: s.link_days, remind_days: s.remind_days });
export async function saveTrialSettings(b: { wa_base_url?: string; wa_api_key?: string | null; subscribe_phone?: string; link_days?: number; remind_days?: number }, by: string | null): Promise<TrialSettings> {
  const cur = await trialSettings();
  const next: TrialSettings = {
    ...cur,
    wa_base_url: b.wa_base_url ?? cur.wa_base_url,
    // absent keeps the key; an empty string forgets it on purpose
    wa_api_key_enc: b.wa_api_key === undefined || b.wa_api_key === null ? cur.wa_api_key_enc : b.wa_api_key ? seal(b.wa_api_key) : null,
    subscribe_phone: b.subscribe_phone ?? cur.subscribe_phone,
    link_days: b.link_days ?? cur.link_days,
    remind_days: b.remind_days ?? cur.remind_days,
  };
  await pq(`INSERT INTO platform_settings(key, value, updated_by) VALUES ('trials', $1, $2) ON CONFLICT (key) DO UPDATE SET value=$1, updated_by=$2, updated_at=now()`, [JSON.stringify(next), by]);
  return next;
}
/** One WhatsApp from UPLINKO's number. Never throws: a trial is not worth failing because a message could not go. */
export async function sendFromUplinko(to: string, text: string, idempotencyKey: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const s = await trialSettings();
    if (!s.wa_api_key_enc) return { ok: false, error: 'not_configured' };
    const phone = waPhone(to, 'EG');
    if (!phone) return { ok: false, error: 'bad_phone' };
    await providerFor({ baseUrl: s.wa_base_url || config.waBaseUrl, apiKey: unseal(s.wa_api_key_enc) }).send({ to: phone, text, idempotencyKey, reference: idempotencyKey });
    return { ok: true };
  } catch (e: any) { return { ok: false, error: String(e?.code || e?.message || 'send_failed').slice(0, 120) }; }
}
/** «اشترك» — a wa.me link to UPLINKO with the message already written. */
export async function subscribeLink(business: string): Promise<string | null> {
  const s = await trialSettings();
  const n = waPhone(s.subscribe_phone, 'EG');
  if (!n) return null;
  return `https://wa.me/${n.slice(1)}?text=${encodeURIComponent(`عايز أشترك في UPLINKO Retail OS لنشاط «${business}» بعد التجربة`)}`;
}

/* ---------------------------------------------------------------- the one-time welcome link */

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
export async function makeWelcomeLink(tenantId: string, userId: string, days: number): Promise<string> {
  const token = randomBytes(24).toString('base64url');
  await pq(`INSERT INTO staff_login_links (tenant_id, user_id, token_hash, purpose, expires_at) VALUES ($1,$2,$3,'welcome', now() + ($4::int * interval '1 day'))`, [tenantId, userId, sha(token), days]);
  return `${await publicUrl()}/welcome?t=${token}`;
}
/** What the welcome page shows before the password is set — the business and the person, never the token's owner id. */
export async function readWelcome(token: string): Promise<{ link: any; tenant: any; user: any }> {
  // expiry is judged by the database's clock, the same clock that stamped it: a link a repeat provision just ended
  // (expires_at = now()) must read as ended at once, whatever the few milliseconds between this PC's clock and the server's
  const link = await pone<any>(`SELECT *, (expires_at <= now()) AS expired FROM staff_login_links WHERE token_hash=$1`, [sha(token)]);
  if (!link) throw errors.notFound('Link');
  if (link.used_at) throw new ApiError(410, 'link_used', 'This link was used already', 'اللينك ده اتستخدم قبل كده — ادخل بكلمة السر اللي اخترتها');
  if (link.expired) throw new ApiError(410, 'link_expired', 'This link has expired', 'اللينك ده خلص — كلّم UPLINKO يبعتولك واحد جديد');
  const tenant = await pone<any>(`SELECT id, slug, name, status, business_template FROM tenants WHERE id=$1`, [link.tenant_id]);
  const user = await pone<any>(`SELECT id, username, name, status, session_version FROM users WHERE id=$1 AND tenant_id=$2`, [link.user_id, link.tenant_id]);
  if (!tenant || !user || user.status !== 'active') throw errors.notFound('Link');
  return { link, tenant, user };
}

/* ---------------------------------------------------------------- opening a trial */

export type ProvisionIn = { request_id: string; tenant_ref?: string | null; license_key: string; owner_name: string; owner_phone: string; business_name: string; business_type: string; city?: string | null; locale?: string | null };
const localUsername = (e164: string) => (e164.startsWith('+20') ? `0${e164.slice(3)}` : e164.replace(/\D/g, ''));
async function freeSlug(base: string): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const s = `${base}-${randomBytes(3).toString('hex').slice(0, 4)}`;
    if (!(await pone(`SELECT 1 FROM tenants WHERE lower(slug)=lower($1)`, [s]))) return s;
  }
  throw errors.conflict('No free link', 'مش لاقيين رابط فاضي');
}

/**
 * Asked by Control, answered once: a second call with the same request id returns what the first made, and a call
 * after a failure picks up where it stopped (the business made but the licence not yet active, say) — never a
 * second business.
 */
export async function provision(b: ProvisionIn): Promise<{ status: number; body: any }> {
  const template = templateForType(b.business_type);
  if (!template) throw errors.validation('Unknown business type', 'نوع النشاط ده مش في قايمة التجربة');
  const phone = waPhone(b.owner_phone, 'EG');
  if (!phone) throw errors.validation('Bad owner phone', 'رقم الموبايل مش صحيح');
  await pq(`INSERT INTO trial_provisions (request_id, tenant_ref, business_type, owner_phone) VALUES ($1,$2,$3,$4) ON CONFLICT (request_id) DO NOTHING`, [b.request_id, b.tenant_ref ?? null, template, phone]);
  // one request at a time: a retry arriving while the first is still working waits for it
  return withRequestLock(b.request_id, async () => {
    let p = await pone<any>(`SELECT * FROM trial_provisions WHERE request_id=$1`, [b.request_id]);
    if (p.status === 'ok' && p.welcome_sent_at) return { status: 200, body: { ...p.result, again: true } };
    const repeat = p.status === 'ok';
    try {
      if (!p.tenant_id) {
        const slug = await freeSlug(TRIAL_TYPES.find((x) => x.template === template)!.slug);
        const made = await createStore({ template, name: b.business_name, slug, phone, locale: b.locale === 'en' ? 'en' : 'ar',
          owner: { name: b.owner_name, username: localUsername(phone), phone },
          branch: { name: 'الفرع الرئيسي', city: b.city ?? null } } as any, { type: 'system', id: null, label: `trial ${b.request_id}` });
        await pq(`UPDATE trial_provisions SET tenant_id=$2, owner_user_id=$3, updated_at=now() WHERE request_id=$1`, [b.request_id, made.tenant.id, made.owner.id]);
        p = await pone<any>(`SELECT * FROM trial_provisions WHERE request_id=$1`, [b.request_id]);
      }
      const tenant = await pone<any>(`SELECT id, slug, name FROM tenants WHERE id=$1`, [p.tenant_id]);
      if (!(await pone(`SELECT 1 FROM licenses WHERE tenant_id=$1`, [tenant.id]))) {
        await activate(b.license_key, { tenantId: tenant.id, actor: null, label: `${tenant.name} (${tenant.slug}) — ${b.request_id}` });
      }
      forgetLicense(tenant.id);
      const st = await licenseState(tenant.id);
      const base = await publicUrl();
      const result = { business_id: tenant.id, slug: tenant.slug, login_url: `${base}/login?store=${encodeURIComponent(tenant.slug)}`, app_url: `${base}/s/${encodeURIComponent(tenant.slug)}`,
        license: { mode: st.mode, plan: st.plan ?? null, expires_at: st.expires_at ?? null } };
      // the welcome: a link that sets the password and signs in, once — sent from UPLINKO's own number
      let welcome = !!p.welcome_sent_at; let welcomeUrl: string | null = null;
      if (!welcome) {
        const s = await trialSettings();
        // one live link at a time: a new one retires any the owner never opened
        await pq(`UPDATE staff_login_links SET expires_at=now() WHERE tenant_id=$1 AND user_id=$2 AND used_at IS NULL AND expires_at > now()`, [tenant.id, p.owner_user_id]);
        const link = await makeWelcomeLink(tenant.id, p.owner_user_id, s.link_days);
        const until = st.expires_at ? new Date(st.expires_at).toLocaleDateString('ar-EG', { timeZone: 'Africa/Cairo', day: 'numeric', month: 'long' }) : null;
        const text = [`أهلًا ${b.owner_name} 👋`, `نشاطك «${tenant.name}» جاهز على UPLINKO Retail OS ✅`, '',
          `ادخل من اللينك ده واختار كلمة السر (بيشتغل مرة واحدة خلال ${s.link_days} أيام):`, link, '',
          `بعد كده تدخل من: ${result.login_url}`, `كود المحل: ${tenant.slug}`, `اسم المستخدم: ${localUsername(phone)}`,
          until ? `التجربة مجانية لحد ${until}.` : 'التجربة مجانية.'].join('\n');
        const r = await sendFromUplinko(phone, text, `trial-welcome:${b.request_id}`);
        welcome = r.ok;
        // not sent from UPLINKO's number: Control shows it to Ibrahim to send himself. Returned, never stored.
        if (!r.ok) welcomeUrl = link;
        if (r.ok) await pq(`UPDATE trial_provisions SET welcome_sent_at=now() WHERE request_id=$1`, [b.request_id]);
      }
      const body = { ...result, welcome_sent: welcome };
      await pq(`UPDATE trial_provisions SET status='ok', result=$2, error=NULL, updated_at=now() WHERE request_id=$1`, [b.request_id, JSON.stringify(body)]);
      return { status: repeat ? 200 : 201, body: { ...body, ...(repeat ? { again: true } : {}), ...(welcomeUrl ? { welcome_url: welcomeUrl } : {}) } };
    } catch (e: any) {
      await pq(`UPDATE trial_provisions SET status='failed', error=$2, updated_at=now() WHERE request_id=$1`, [b.request_id, String(e?.message || e).slice(0, 400)]);
      throw e;
    }
  });
}

const locks = new Map<string, Promise<any>>();
/** One provision per request id at a time, in this process (there is one). */
async function withRequestLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  while (locks.has(key)) { try { await locks.get(key); } catch { /* the first one's failure is its own */ } }
  const p = fn(); locks.set(key, p);
  try { return await p; } finally { locks.delete(key); }
}

/** A trial that ran out is closed completely — this business only — until the licence is extended or converted. */
export async function trialLock(tenantId: string): Promise<{ trial: boolean; locked: boolean; days_left: number | null; expires_at: string | null; mode: string }> {
  const s = await licenseState(tenantId);
  const trial = s.plan === 'trial';
  return { trial, locked: trial && s.mode === 'suspended', days_left: s.days_left ?? null, expires_at: s.expires_at ?? null, mode: s.mode };
}
