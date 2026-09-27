import { createHash, createPublicKey, verify as verifySignature } from 'crypto';
import { pone, pq } from './db';
import { config, VERSION } from '../config';
import { ApiError } from './errors';

/**
 * The licence a copy of this system runs under.
 *
 * Three rules shaped this file, and each of them is a decision somebody can disagree with:
 *
 * **1. A licence is verified on the machine, not asked about over the network.** The shops this is sold to
 * run on a laptop behind a counter; some of them lose their line for a week. A product that phones home to
 * decide whether it may open is a product that closes when the internet does. So a licence is a signed
 * string the machine can check by itself, with a public key it already has — the licensor is never on the
 * critical path. Being online only ever *adds* something: a renewal, or the news that a licence was
 * withdrawn.
 *
 * **2. An expired licence never stops a sale.** It stops *growth* — a new branch, a new till, a new user,
 * a new store — and it says so loudly on every screen an owner opens. A till that refuses a customer
 * standing at the counter because an invoice is late punishes the wrong person, in front of the wrong
 * people, and is how a shop learns to distrust the system it paid for. Selling, refunding, closing a
 * drawer, taking a backup: always allowed. This is a business decision written into the code on purpose.
 *
 * **3. Nothing here is a secret the licensee must keep.** A signed licence is not a password: it says what
 * was bought, and it cannot be edited without breaking the signature. So it may be shown on the screen and
 * copied. The private key that signs them never comes near this code — it lives with UPLINK, and only the
 * public half ships.
 *
 * The format is a JWS compact token (`header.payload.signature`, base64url) because that is what every
 * licensor already knows how to emit, and EdDSA/Ed25519 or RS256 because those are what they sign with.
 */

/* ------------------------------------------------------------------ what a licence says */

export type LicenseLimits = { stores?: number; branches?: number; registers?: number; users?: number };

export type LicenseClaims = {
  iss?: string;
  sub?: string;            // the licence id
  aud?: string | string[]; // the product it was issued for
  iat?: number;
  nbf?: number;
  exp?: number;            // absent = perpetual
  customer?: { name?: string; code?: string; phone?: string } | string;
  plan?: string;
  limits?: LicenseLimits;
  features?: string[];     // module keys; absent = whatever the product offers
  grace_days?: number;
  install_id?: string;     // when a licence is tied to one installation
};

export type LicenseStatus = 'ok' | 'grace' | 'expired' | 'invalid' | 'none';

export type LicenseState = {
  status: LicenseStatus;
  /** Why it is not ok, in the two languages the screens speak. */
  reason?: string;
  reason_ar?: string;
  license_id?: string;
  customer?: string;
  plan?: string;
  issued_at?: string | null;
  expires_at?: string | null;
  days_left?: number | null;
  grace_days?: number;
  limits?: LicenseLimits;
  features?: string[] | null;
  /** True while growth is blocked: the licence ran out and its grace with it. */
  blocked: boolean;
  /** True when this build was never given a public key, so it is not enforcing anything. */
  unenforced: boolean;
};

const PRODUCT = 'retail-os';

/**
 * The keys that may sign a licence for this product. A shipping build has UPLINK's key compiled in here;
 * the environment variable exists so a licence can be tried against a test key without a rebuild, and so
 * the day a key is rotated there is a way to accept both for a while.
 *
 * With no key at all the product does not pretend to be licensed and does not pretend to be unlicensed: it
 * reports `unenforced` and gets on with the work. That is the state this own server runs in.
 */
const BUILT_IN_KEYS: string[] = [
  // '-----BEGIN PUBLIC KEY-----\n…\n-----END PUBLIC KEY-----',
];

function publicKeys(): string[] {
  const fromEnv = (process.env.LICENSE_PUBLIC_KEY || '').trim();
  const extra = fromEnv ? fromEnv.split('|||').map((k) => k.replace(/\\n/g, '\n').trim()).filter(Boolean) : [];
  return [...BUILT_IN_KEYS, ...extra];
}

/* ------------------------------------------------------------------ reading a signed licence */

const b64url = (s: string) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

/**
 * Checks the signature and the dates, and says which of the two failed. It never throws: a licence that
 * cannot be read is a state the screens have to show, not an exception that takes the server down.
 */
export function readLicense(token: string): { ok: true; claims: LicenseClaims } | { ok: false; reason: string; reason_ar: string } {
  const parts = (token || '').trim().split('.');
  if (parts.length !== 3) return { ok: false, reason: 'That is not a licence key', reason_ar: 'ده مش مفتاح ترخيص' };
  let header: any; let claims: LicenseClaims;
  try {
    header = JSON.parse(b64url(parts[0]).toString('utf8'));
    claims = JSON.parse(b64url(parts[1]).toString('utf8'));
  } catch { return { ok: false, reason: 'The licence key is damaged', reason_ar: 'مفتاح الترخيص تالف' }; }

  const alg = String(header?.alg || '');
  if (alg !== 'EdDSA' && alg !== 'RS256') return { ok: false, reason: `Unsupported signature ${alg}`, reason_ar: 'نوع التوقيع ده مش مدعوم' };

  const signed = Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8');
  const sig = b64url(parts[2]);
  const keys = publicKeys();
  if (!keys.length) return { ok: false, reason: 'This build has no licence key to check against', reason_ar: 'النسخة دي مافيهاش مفتاح تحقق' };

  const good = keys.some((pem) => {
    try {
      const key = createPublicKey(pem);
      return alg === 'EdDSA'
        ? verifySignature(null, signed, key, sig)
        : verifySignature('sha256', signed, key, sig);
    } catch { return false; }
  });
  if (!good) return { ok: false, reason: 'The signature does not match', reason_ar: 'التوقيع مش مظبوط — المفتاح ده مش من UPLINK أو اتعدّل' };

  const aud = Array.isArray(claims.aud) ? claims.aud : claims.aud ? [claims.aud] : [];
  if (aud.length && !aud.includes(PRODUCT)) return { ok: false, reason: `This licence is for ${aud.join(', ')}`, reason_ar: 'الترخيص ده مش لنظام Retail OS' };

  const now = Math.floor(Date.now() / 1000);
  if (claims.nbf && now < claims.nbf) return { ok: false, reason: 'This licence has not started yet', reason_ar: 'الترخيص ده لسه مابدأش' };

  return { ok: true, claims };
}

/* ------------------------------------------------------------------ the state the rest of the system asks about */

const TTL = 60_000;
let cached: { at: number; state: LicenseState } | null = null;

const customerName = (c: LicenseClaims['customer']) => (typeof c === 'string' ? c : c?.name || '');

function stateFrom(claims: LicenseClaims): LicenseState {
  const grace = Math.max(0, Number(claims.grace_days ?? 14));
  const exp = claims.exp ? claims.exp * 1000 : null;
  const daysLeft = exp === null ? null : Math.floor((exp - Date.now()) / 86400000);
  const overBy = exp === null ? -1 : Math.floor((Date.now() - exp) / 86400000);
  const status: LicenseStatus = exp === null || overBy < 0 ? 'ok' : overBy < grace ? 'grace' : 'expired';
  return {
    status,
    license_id: claims.sub,
    customer: customerName(claims.customer),
    plan: claims.plan,
    issued_at: claims.iat ? new Date(claims.iat * 1000).toISOString() : null,
    expires_at: exp === null ? null : new Date(exp).toISOString(),
    days_left: daysLeft,
    grace_days: grace,
    limits: claims.limits || {},
    features: claims.features || null,
    blocked: status === 'expired',
    unenforced: false,
    ...(status === 'grace'
      ? { reason: `The licence expired ${overBy} day(s) ago; ${grace - overBy} of grace left`, reason_ar: `الترخيص خلص من ${overBy} يوم — فاضل ${grace - overBy} يوم سماح` }
      : status === 'expired'
        ? { reason: 'The licence and its grace period have both ended', reason_ar: 'الترخيص ومدة السماح خلصوا' }
        : {}),
  };
}

const NONE: LicenseState = {
  status: 'none', blocked: false, unenforced: true,
  reason: 'No licence is installed', reason_ar: 'مفيش ترخيص متركّب',
};

/** The current state, cached for a minute because permission checks ask for it on the way in. */
export async function licenseState(): Promise<LicenseState> {
  if (cached && Date.now() - cached.at < TTL) return cached.state;
  // A build that was given a key and no licence is not an accident: it is a copy that has not been paid
  // for yet. It still opens, still lets somebody in to paste a licence, and still sells — it simply does
  // not grow. A build with no key at all is our own, and enforces nothing.
  const keyed = !!publicKeys().length;
  let state: LicenseState = { ...NONE, unenforced: !keyed, blocked: keyed };
  try {
    const row = await pone<any>(`SELECT value FROM platform_settings WHERE key='license'`);
    const token = row?.value?.key;
    if (typeof token === 'string' && token.trim()) {
      const read = readLicense(token);
      state = read.ok
        ? stateFrom(read.claims)
        : { status: 'invalid', blocked: !!publicKeys().length, unenforced: !publicKeys().length, reason: read.reason, reason_ar: read.reason_ar };
    }
  } catch { /* before the first migration: an unlicensed answer is the safe one, and it does not block */ }
  cached = { at: Date.now(), state };
  return state;
}

export function licenseStateNow(): LicenseState | null { return cached?.state || null; }
export function forgetLicense(): void { cached = null; }

/** What /health says. Short, and enough for something outside to notice a licence about to lapse. */
export async function licenseHealth() {
  const s = await licenseState();
  return { status: s.status, expires_at: s.expires_at ?? null, days_left: s.days_left ?? null, blocked: s.blocked };
}

/* ------------------------------------------------------------------ installing one */

export async function installLicense(token: string, actor: string | null): Promise<LicenseState> {
  const read = readLicense(token);
  if (!read.ok) {
    await logLicense('rejected', { detail: { reason: read.reason }, actor });
    throw new ApiError(400, 'bad_license', read.reason, read.reason_ar);
  }
  const install = await installId();
  if (read.claims.install_id && read.claims.install_id !== install) {
    await logLicense('rejected', { license_id: read.claims.sub, detail: { reason: 'install mismatch' }, actor });
    throw new ApiError(400, 'bad_license', 'This licence belongs to another installation', 'الترخيص ده متسجّل لتركيب تاني — كل نسخة ليها ترخيصها');
  }
  await pq(`INSERT INTO platform_settings(key, value, updated_by) VALUES ('license', $1, $2)
            ON CONFLICT (key) DO UPDATE SET value=$1, updated_by=$2, updated_at=now()`,
    [JSON.stringify({ key: token.trim() }), actor]);
  cached = null;
  const state = await licenseState();
  await logLicense('installed', { license_id: state.license_id, status: state.status, actor });
  return state;
}

export async function clearLicense(actor: string | null): Promise<void> {
  await pq(`DELETE FROM platform_settings WHERE key='license'`);
  cached = null;
  await logLicense('cleared', { actor });
}

/** The signed key itself, for a screen that shows what was installed. It is not a secret. */
export async function licenseToken(): Promise<string> {
  const row = await pone<any>(`SELECT value FROM platform_settings WHERE key='license'`);
  return row?.value?.key || '';
}

async function logLicense(event: string, o: { license_id?: string | null; status?: string; detail?: any; actor?: string | null } = {}) {
  try {
    await pq(`INSERT INTO license_events(event, license_id, status, detail, actor) VALUES ($1,$2,$3,$4,$5)`,
      [event, o.license_id ?? null, o.status ?? null, JSON.stringify(o.detail || {}), o.actor ?? null]);
  } catch { /* the log must never be the reason a licence check fails */ }
}

/** This installation's own name for itself, minted by the migration and never changed after. */
export async function installId(): Promise<string> {
  const row = await pone<any>(`SELECT value FROM platform_settings WHERE key='install_id'`);
  return row?.value?.id || '';
}

/* ------------------------------------------------------------------ the licensor, when it can be reached */

/**
 * Activation and renewal. Both are optional and neither is on the critical path: the licensor is asked,
 * and if it does not answer, nothing changes and nothing stops. A licence that comes back is checked with
 * the same signature rules as one typed by hand — an answer over the network is not more trusted for
 * having arrived over the network.
 */
export async function licensorUrl(): Promise<string> {
  const row = await pone<any>(`SELECT value FROM platform_settings WHERE key='licensor'`);
  const u = (row?.value?.url || process.env.LICENSOR_URL || '').trim().replace(/\/+$/, '');
  return /^https?:\/\//i.test(u) ? u : '';
}

export async function setLicensorUrl(url: string, actor: string | null): Promise<string> {
  const clean = (url || '').trim().replace(/\/+$/, '');
  if (clean && !/^https?:\/\/[^\s/]+/i.test(clean)) throw new ApiError(400, 'validation_error', 'That is not an address', 'العنوان مش مظبوط');
  await pq(`INSERT INTO platform_settings(key, value, updated_by) VALUES ('licensor', $1, $2)
            ON CONFLICT (key) DO UPDATE SET value=$1, updated_by=$2, updated_at=now()`,
    [JSON.stringify({ url: clean }), actor]);
  return clean;
}

async function counts(): Promise<Required<LicenseLimits>> {
  const r = await pone<any>(`SELECT
      (SELECT count(*) FROM tenants WHERE status <> 'deleted')::int AS stores,
      (SELECT count(*) FROM branches)::int AS branches,
      (SELECT count(*) FROM registers)::int AS registers,
      (SELECT count(*) FROM users WHERE status='active')::int AS users`);
  return { stores: r?.stores || 0, branches: r?.branches || 0, registers: r?.registers || 0, users: r?.users || 0 };
}

async function ask(path: string, body: any, timeoutMs = 15000): Promise<any> {
  const base = await licensorUrl();
  if (!base) throw new ApiError(400, 'no_licensor', 'No licensor address is set', 'مفيش عنوان لسيرفر التراخيص');
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
    const text = await res.text();
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* a licensor that answers with html is a licensor that is down */ }
    if (!res.ok) {
      throw new ApiError(502, 'licensor_error', json?.message || `The licensor answered ${res.status}`,
        json?.message_ar || `سيرفر التراخيص رد بـ ${res.status}`);
    }
    return json || {};
  } finally { clearTimeout(t); }
}

/** First contact: hand over the key the customer was given, get back the licence bound to this install. */
export async function activate(key: string, actor: string | null): Promise<LicenseState> {
  const answer = await ask('/v1/activate', {
    product: PRODUCT, version: VERSION, key: (key || '').trim(),
    install_id: await installId(), counts: await counts(),
  });
  const token = answer?.license || answer?.token || '';
  if (!token) throw new ApiError(502, 'licensor_error', 'The licensor did not send a licence', 'سيرفر التراخيص مابعتش ترخيص');
  const state = await installLicense(token, actor);
  await logLicense('activated', { license_id: state.license_id, status: state.status, actor });
  return state;
}

/**
 * Renewal, and the one thing being online is genuinely needed for: hearing that a licence was withdrawn.
 * Called by hand from the screen and once a day by the clock; a licensor that cannot be reached changes
 * nothing at all.
 */
export async function refreshLicense(actor: string | null): Promise<LicenseState> {
  const current = await licenseState();
  const answer = await ask('/v1/heartbeat', {
    product: PRODUCT, version: VERSION,
    install_id: await installId(), license_id: current.license_id || null,
    counts: await counts(),
  });
  if (answer?.revoked) {
    await clearLicense(actor);
    await logLicense('rejected', { license_id: current.license_id, detail: { reason: 'revoked by the licensor' }, actor });
    throw new ApiError(403, 'license_revoked', 'This licence was withdrawn', 'الترخيص ده اتسحب من UPLINK');
  }
  const token = answer?.license || answer?.token || '';
  if (token && token !== (await licenseToken())) {
    const state = await installLicense(token, actor);
    await logLicense('refreshed', { license_id: state.license_id, status: state.status, actor });
    return state;
  }
  return current;
}

/** Once a day, and only when somebody put an address in. Failure is silence, by design. */
export async function licenseTick(): Promise<void> {
  if (!(await licensorUrl())) return;
  const last = await pone<any>(`SELECT at FROM license_events WHERE event IN ('refreshed','checked') ORDER BY at DESC LIMIT 1`);
  if (last?.at && Date.now() - new Date(last.at).getTime() < 20 * 3600 * 1000) return;
  try {
    await refreshLicense(null);
    await logLicense('checked', {});
  } catch { await logLicense('checked', { detail: { unreachable: true } }); }
}

/* ------------------------------------------------------------------ what it actually stops */

export type Growth = 'store' | 'branch' | 'register' | 'user';

const LIMIT_OF: Record<Growth, keyof LicenseLimits> = { store: 'stores', branch: 'branches', register: 'registers', user: 'users' };
const AR: Record<Growth, string> = { store: 'متجر', branch: 'فرع', register: 'نقطة بيع', user: 'مستخدم' };

/**
 * The only door the licence closes. It is deliberately narrow: adding capacity is stopped, using what is
 * already there never is. Whoever changes this later should have to argue with this comment first.
 */
export async function assertGrowthAllowed(what: Growth): Promise<void> {
  const s = await licenseState();
  if (s.unenforced) return;
  if (s.blocked) {
    if (s.status === 'none') {
      throw new ApiError(403, 'license_missing', `No licence is installed, so no new ${what} can be added. Selling is unaffected.`,
        `مفيش ترخيص متركّب، فمش هينفع تضيف ${AR[what]} جديد. ركّب المفتاح من «الترخيص». البيع شغّال عادي.`);
    }
    throw new ApiError(403, s.status === 'invalid' ? 'license_invalid' : 'license_expired',
      `The licence is not valid, so no new ${what} can be added. Selling is unaffected.`,
      `الترخيص مش شغّال، فمش هينفع تضيف ${AR[what]} جديد. البيع شغّال عادي.`);
  }
  const limit = Number(s.limits?.[LIMIT_OF[what]] || 0);
  if (!limit) return; // nothing written down means no ceiling
  const have = (await counts())[LIMIT_OF[what]];
  if (have >= limit) {
    throw new ApiError(403, 'license_limit', `The licence covers ${limit} ${LIMIT_OF[what]}`,
      `الترخيص بتاعك بيغطي ${limit} ${AR[what]} — كلّم UPLINK تكبّره`);
  }
}

/** A feature list on a licence, when there is one, narrows what a store may switch on. */
export async function licenseAllowsModule(key: string): Promise<boolean> {
  const s = await licenseState();
  if (s.unenforced || !s.features) return true;
  return s.features.includes(key);
}

/** A stable, meaningless name for this installation — useful in a support conversation. */
export const fingerprint = (id: string) => createHash('sha256').update(id).digest('hex').slice(0, 16);
