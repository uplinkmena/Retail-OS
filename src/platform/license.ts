import { createHash, createPublicKey, verify as verifySignature } from 'crypto';
import { readFileSync } from 'fs';
import path from 'path';
import { pone, pq } from './db';
import { VERSION } from '../config';
import { ApiError } from './errors';
import { decodeLicenseToken, verifyLicenseToken, type LicensePayload, type VerifierState } from './uplink-license-verifier';
import { ccConfigured, ccEntitlements, ccKeys, ccSettings, ccToken, ccActivate, ccLease, ccInstallation } from './control-center';
import { looksLikeGrant, readGrant, type Grant } from './offline-activation';

/**
 * The licence a copy of this system runs under.
 *
 * Four rules shaped this file, and each is a decision somebody could reasonably have made differently:
 *
 * **1. A licence is verified on the machine, not asked about over the network.** The shops this is sold to
 * run on a laptop behind a counter and some of them lose their line for a week. A product that phones home
 * to decide whether it may open is a product that closes when the internet does. So a licence is a signed
 * string the machine checks by itself with a public key it already holds; the Control Center is never on
 * the critical path. Being online only ever *adds* something: a fresh lease, or the news that a licence was
 * withdrawn.
 *
 * **2. Running out never stops a sale.** Expiry, a lease that could not be renewed, a licence nobody ever
 * installed — all of those stop the system *growing* (a new store, branch, till or user) and nothing else.
 * A till that refuses a customer standing at the counter because an invoice is late punishes the wrong
 * person, in front of the wrong people. The only things that can stop a shop writing at all are the two
 * behaviours an operator has to choose deliberately when **revoking** a licence (`read_only`, `suspend`),
 * and choosing one of those is a decision about a customer who is no longer a customer.
 *
 * **3. There is one licence concept, with two sources.** A token cut by hand (our own `jws` format, for a
 * copy that will never see a server) and a token issued by UPLINK Control Center (`ULC1`, one per shop,
 * with a lease) are the same thing to everything downstream. They differ only in who signed them and how
 * often they need refreshing.
 *
 * **4. Nothing here is a secret the licensee must keep.** A signed licence says what was bought and cannot
 * be edited without breaking the signature, so it may be shown on screen and copied. The private key that
 * signs one never comes near this code.
 */

/* ------------------------------------------------------------------ the shape of an answer */

export type LicenseLimits = { stores?: number; branches?: number; registers?: number; users?: number; [k: string]: number | null | undefined };

/** What the rest of the system is allowed to do right now. */
export type Mode =
  | 'unenforced'      // this build was never given a key: it checks nothing and says so
  | 'full'
  | 'grace'           // past the end date, inside the grace the licence itself names
  | 'offline_grace'   // the lease could not be renewed yet, but the licence allows being away this long
  | 'restricted'      // sells, does not grow — expiry, a missing licence, a key we cannot verify
  | 'read_only'       // an operator revoked it and chose this: writing stops, reading and exporting do not
  | 'suspended'       // an operator revoked it and chose this: only the licence screen answers
  | 'blocked';        // a licence that has not started, or one for somebody else entirely

export type LicenseState = {
  mode: Mode;
  /** The short word a screen shows. */
  status: 'ok' | 'grace' | 'expired' | 'invalid' | 'none';
  reason?: string;
  reason_ar?: string;
  source?: 'key' | 'control-center';
  format?: 'jws' | 'ulc1' | 'uca1';
  license_id?: string;
  customer?: string;
  plan?: string;
  issued_at?: string | null;
  expires_at?: string | null;
  renew_by?: string | null;
  days_left?: number | null;
  grace_days?: number;
  limits: LicenseLimits;
  features: Record<string, boolean | number | null> | null;
  /** True when the list is closed: anything it does not name is off. A hand-cut key names what was bought;
   *  the Control Center names what it manages, and stays quiet about the rest. */
  features_closed: boolean;
  /** True while growth is blocked. */
  blocked: boolean;
  /** True while ordinary writing is blocked — only ever from a deliberate revocation. */
  read_only: boolean;
  unenforced: boolean;
};

const PRODUCT = 'retail-os';

/**
 * The keys that may sign a hand-cut licence for this product. A shipping build has UPLINK's key compiled in
 * here; `LICENSE_PUBLIC_KEY` exists so a licence can be tried against a test key without a rebuild, and so
 * two keys can be accepted for the week one is being rotated (separate them with `|||`).
 *
 * Control Center licences are checked against a different set — the public keys it publishes by `kid` —
 * which is why a copy wired to the Control Center needs no key compiled in at all.
 */
const BUILT_IN_KEYS: string[] = [
  // '-----BEGIN PUBLIC KEY-----\n…\n-----END PUBLIC KEY-----',
];

/**
 * The keys a BUILD carries beside its program: `license-keys.pem` (one or more public-key blocks), found next to the app folder
 * or named by `LICENSE_KEYS_FILE`. This is how the Windows installer ships UPLINKO's keys — or a test key for a trial — without
 * anyone editing source; an update replaces the file with the program, so a rotated key arrives with the next version.
 */
const fileKeyCache = new Map<string, string[]>();
function keysFromFile(): string[] {
  const f = process.env.LICENSE_KEYS_FILE || path.resolve(__dirname, '..', '..', 'license-keys.pem');
  if (!fileKeyCache.has(f)) {
    let keys: string[] = [];
    try { keys = readFileSync(f, 'utf8').match(/-----BEGIN PUBLIC KEY-----[\s\S]*?-----END PUBLIC KEY-----/g) || []; } catch { /* no file: this build carries none */ }
    fileKeyCache.set(f, keys);
  }
  return fileKeyCache.get(f)!;
}

function publicKeys(): string[] {
  const fromEnv = (process.env.LICENSE_PUBLIC_KEY || '').trim();
  const extra = fromEnv ? fromEnv.split('|||').map((k) => k.replace(/\\n/g, '\n').trim()).filter(Boolean) : [];
  return [...BUILT_IN_KEYS, ...keysFromFile(), ...extra];
}

/** Is this build checking anything at all? A copy wired to the Control Center is, even with no key of its own. */
async function enforcing(): Promise<boolean> {
  if (publicKeys().length) return true;
  const keys = await ccKeys().catch(() => ({}));
  return Object.keys(keys).length > 0;
}

/* ------------------------------------------------------------------ reading a hand-cut licence (jws) */

export type LicenseClaims = {
  iss?: string; sub?: string; aud?: string | string[];
  iat?: number; nbf?: number; exp?: number;
  customer?: { name?: string; code?: string; phone?: string } | string;
  plan?: string; limits?: LicenseLimits; features?: string[];
  grace_days?: number; install_id?: string;
};

const b64url = (s: string) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

/** Checks the signature and the dates of a hand-cut key, and says which failed. It never throws. */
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
      return alg === 'EdDSA' ? verifySignature(null, signed, key, sig) : verifySignature('sha256', signed, key, sig);
    } catch { return false; }
  });
  if (!good) return { ok: false, reason: 'The signature does not match', reason_ar: 'التوقيع مش مظبوط — المفتاح ده مش من UPLINKO أو اتعدّل' };

  const aud = Array.isArray(claims.aud) ? claims.aud : claims.aud ? [claims.aud] : [];
  if (aud.length && !aud.includes(PRODUCT)) return { ok: false, reason: `This licence is for ${aud.join(', ')}`, reason_ar: 'الترخيص ده مش لنظام Retail OS' };

  const now = Math.floor(Date.now() / 1000);
  if (claims.nbf && now < claims.nbf) return { ok: false, reason: 'This licence has not started yet', reason_ar: 'الترخيص ده لسه مابدأش' };

  return { ok: true, claims };
}

const customerName = (c: LicenseClaims['customer']) => (typeof c === 'string' ? c : c?.name || '');

function stateFromClaims(claims: LicenseClaims): LicenseState {
  const grace = Math.max(0, Number(claims.grace_days ?? 14));
  const exp = claims.exp ? claims.exp * 1000 : null;
  const daysLeft = exp === null ? null : Math.floor((exp - Date.now()) / 86400000);
  const overBy = exp === null ? -1 : Math.floor((Date.now() - exp) / 86400000);
  const mode: Mode = exp === null || overBy < 0 ? 'full' : overBy < grace ? 'grace' : 'restricted';
  const features = claims.features ? Object.fromEntries(claims.features.map((f) => [f, true])) : null;
  return {
    mode,
    status: mode === 'full' ? 'ok' : mode === 'grace' ? 'grace' : 'expired',
    source: 'key', format: 'jws',
    license_id: claims.sub,
    customer: customerName(claims.customer),
    plan: claims.plan,
    issued_at: claims.iat ? new Date(claims.iat * 1000).toISOString() : null,
    expires_at: exp === null ? null : new Date(exp).toISOString(),
    renew_by: null,
    days_left: daysLeft,
    grace_days: grace,
    limits: claims.limits || {},
    features,
    features_closed: !!features,
    blocked: mode === 'restricted',
    read_only: false,
    unenforced: false,
    ...(mode === 'grace'
      ? { reason: `The licence expired ${overBy} day(s) ago; ${grace - overBy} of grace left`, reason_ar: `الترخيص خلص من ${overBy} يوم — فاضل ${grace - overBy} يوم سماح` }
      : mode === 'restricted'
        ? { reason: 'The licence and its grace period have both ended', reason_ar: 'الترخيص ومدة السماح خلصوا' }
        : {}),
  };
}

/* ------------------------------------------------------------------ reading a Control Center licence (ULC1) */

const MODE_AR: Record<string, string> = {
  full: 'الترخيص شغّال',
  grace: 'الترخيص خلص وإحنا في مدة السماح',
  offline_grace: 'الترخيص محتاج يتجدّد من مركز التحكم — شغّال لحد ما يوصل',
  restricted: 'الترخيص مش شغّال — البيع ماشي والإضافة واقفة',
  read_only: 'الترخيص اتسحب — النظام للقراءة بس',
  suspended: 'الترخيص اتوقف',
  blocked: 'الترخيص مش صالح للنسخة دي',
};

function stateFromUlc1(payload: LicensePayload, mode: Mode, reason: string, renewBy: number | null): LicenseState {
  const limits: LicenseLimits = {};
  for (const [k, v] of Object.entries(payload.lim || {})) if (typeof v === 'number') limits[k] = v;
  // the Control Center speaks of users/devices/branches; a till is a device to it and a register to us
  if (typeof limits.devices === 'number' && limits.registers === undefined) limits.registers = limits.devices;
  const exp = payload.exp ? payload.exp * 1000 : null;
  return {
    mode,
    status: mode === 'full' ? 'ok' : mode === 'grace' || mode === 'offline_grace' ? 'grace' : mode === 'blocked' ? 'invalid' : 'expired',
    reason, reason_ar: MODE_AR[mode] || reason,
    source: 'control-center', format: 'ulc1',
    license_id: payload.lic,
    customer: payload.ten,
    plan: payload.typ,
    issued_at: payload.iat ? new Date(payload.iat * 1000).toISOString() : null,
    expires_at: exp === null ? null : new Date(exp).toISOString(),
    renew_by: renewBy ? new Date(renewBy * 1000).toISOString() : null,
    days_left: exp === null ? null : Math.floor((exp - Date.now()) / 86400000),
    grace_days: payload.grace,
    limits,
    features: payload.ent || null,
    features_closed: false,
    blocked: blocksGrowth(mode),
    read_only: blocksWrites(mode),
    unenforced: false,
  };
}

/**
 * A hand-carried grant, as a state.
 *
 * It says less than an online token — no tenant, no plan name, no features — because every byte of it was
 * read out by a person. What it does carry is the two things enforcement needs: when it ends, and what was
 * bought. Everything it is silent about stays open rather than being read as zero.
 */
function stateFromUca1(g: Grant): LicenseState {
  const now = Date.now();
  const end = g.until ? g.until.getTime() : null;
  const graceEnd = end === null ? null : end + g.grace * 86400000;
  const mode: Mode = g.stop ? 'suspended'
    : end === null || now <= end ? 'full'
    : graceEnd !== null && now <= graceEnd ? 'grace'
    : 'restricted';
  const limits: LicenseLimits = {};
  for (const [k, v] of Object.entries(g.limits)) if (typeof v === 'number') limits[k] = v;
  if (typeof limits.devices === 'number' && limits.registers === undefined) limits.registers = limits.devices;
  return {
    mode,
    status: mode === 'full' ? 'ok' : mode === 'grace' ? 'grace' : mode === 'suspended' ? 'invalid' : 'expired',
    reason: g.stop ? 'Stopped by a code issued by UPLINKO' : 'Activated offline',
    reason_ar: g.stop ? 'النظام اتوقف بكود من UPLINKO' : (MODE_AR[mode] || 'مفعّل بدون إنترنت'),
    source: 'control-center', format: 'uca1',
    license_id: g.lic,
    issued_at: null,
    expires_at: end === null ? null : new Date(end).toISOString(),
    renew_by: null,
    days_left: end === null ? null : Math.floor((end - now) / 86400000),
    grace_days: g.grace,
    limits,
    // a grant names no features, and silence is not denial: what it does not mention stays as it was
    features: null,
    features_closed: false,
    blocked: blocksGrowth(mode),
    read_only: blocksWrites(mode),
    unenforced: false,
  };
}

export const blocksGrowth = (m: Mode) => !['unenforced', 'full', 'grace', 'offline_grace'].includes(m);
export const blocksWrites = (m: Mode) => ['read_only', 'suspended', 'blocked'].includes(m);

/* ------------------------------------------------------------------ the row, and the state it produces */

type Row = { id: string; tenant_id: string | null; source: 'key' | 'control-center'; format: 'jws' | 'ulc1' | 'uca1'; token: string; lease_seq: string | number; lease_srv: string | number };

const NONE = (unenforced: boolean): LicenseState => ({
  mode: unenforced ? 'unenforced' : 'restricted',
  status: 'none',
  reason: 'No licence is installed', reason_ar: 'مفيش ترخيص متركّب',
  limits: {}, features: null, features_closed: false,
  blocked: !unenforced, read_only: false, unenforced,
});

const TTL = 60_000;
const cache = new Map<string, { at: number; state: LicenseState }>();
const keyOf = (tenantId: string | null | undefined) => tenantId || '-';

export function forgetLicense(tenantId?: string | null): void {
  // the installation's own licence (null) is the one every shop without a licence of its own runs under, so a change to it is
  // a change to all of them: a stop from UPLINKO must close the till at once, not a minute later
  if (tenantId === undefined || tenantId === null) cache.clear(); else cache.delete(keyOf(tenantId));
}

async function rowFor(tenantId: string | null): Promise<Row | null> {
  return tenantId
    ? await pone<any>(`SELECT * FROM licenses WHERE tenant_id=$1`, [tenantId])
    : await pone<any>(`SELECT * FROM licenses WHERE tenant_id IS NULL`);
}

/** Verifies a row's token and writes back what it learned — including the two counters that must only rise. */
async function verifyRow(row: Row): Promise<LicenseState> {
  if (row.format === 'jws') {
    const read = readLicense(row.token);
    if (!read.ok) return { ...NONE(false), mode: 'restricted', status: 'invalid', reason: read.reason, reason_ar: read.reason_ar };
    return stateFromClaims(read.claims);
  }
  if (row.format === 'uca1') {
    // re-verified on every read, not just when it was typed in: copying this database onto another machine
    // must not carry the licence with it, and the fingerprint check is what stops that
    try { return stateFromUca1(await readGrant(row.token, { requireNonce: false })); }
    catch (e: any) {
      return { ...NONE(false), mode: 'blocked', status: 'invalid',
        reason: e?.message || 'offline grant rejected', reason_ar: e?.messageAr || e?.message_ar || MODE_AR.blocked };
    }
  }
  const keys = await ccKeys();
  const cc = await ccSettings();
  const state: VerifierState = { lastSeq: Number(row.lease_seq) || 0, lastServerTime: Number(row.lease_srv) || 0 };
  const r = verifyLicenseToken(row.token, { publicKeys: keys, system: PRODUCT, instanceId: cc.instance_id ?? undefined, state });
  if (!r.payload) return { ...NONE(false), mode: 'blocked', status: 'invalid', reason: r.reason, reason_ar: MODE_AR.blocked };
  if (r.state.lastSeq !== state.lastSeq || r.state.lastServerTime !== state.lastServerTime) {
    await pq(`UPDATE licenses SET lease_seq=$2, lease_srv=$3, checked_at=now() WHERE id=$1`, [row.id, r.state.lastSeq, r.state.lastServerTime]);
  }
  if (!r.valid) {
    const s = stateFromUlc1(r.payload, 'blocked', r.reason, null);
    return { ...s, status: 'invalid', reason_ar: r.reason === 'clock_rollback' ? 'ساعة الجهاز اترجّعت لورا — صلّح الوقت وجرّب تاني' : r.reason === 'stale_token' ? 'الترخيص ده أقدم من اللي النظام شافه قبل كده' : MODE_AR.blocked };
  }
  // The rule for installed copies (Ibrahim, 2026-10-10): with UPLINK's own servers switched off — for however
  // long — a shop keeps working in full until its licence's own end date. A lease that could not be renewed
  // is therefore never a reason to restrict; only the dates written in the licence are (and those the
  // verifier has already applied: expiry, grace, revocation). Copying to another machine is stopped by the
  // instance binding, not by the lease.
  let mode: Mode = r.mode === 'restricted' && r.reason === 'lease_expired' ? 'offline_grace' : (r.mode as Mode);
  // A free trial that ran out closes completely — this business only — whatever behaviour the licence names
  // (Ibrahim, 2026-10-26: «يتقفل خالص»). Its data stays; the next lease after UPLINKO extends or converts the
  // licence opens it again. A lease that merely could not be renewed is not an end and does not close it.
  if (r.payload.typ === 'trial' && ['expired', 'revoked', 'cancelled', 'suspended', 'in_grace'].includes(r.reason)) mode = 'suspended';
  return stateFromUlc1(r.payload, mode, r.reason, r.renewBy);
}

/** The state for one shop, or for the installation itself when no tenant is named. Cached for a minute. */
export async function licenseState(tenantId: string | null = null): Promise<LicenseState> {
  const k = keyOf(tenantId);
  const hit = cache.get(k);
  if (hit && Date.now() - hit.at < TTL) return hit.state;
  let state: LicenseState;
  try {
    const row = await rowFor(tenantId);
    if (row) state = await verifyRow(row);
    else if (tenantId) {
      // a shop with no licence of its own runs under the installation's, which is the single-shop case
      const base = await rowFor(null);
      state = base ? await verifyRow(base) : NONE(!(await enforcing()));
    } else state = NONE(!(await enforcing()));
  } catch { state = NONE(true); /* before the first migration, or a database momentarily away */ }
  cache.set(k, { at: Date.now(), state });
  return state;
}

export function licenseStateNow(): LicenseState | null { return cache.get('-')?.state || null; }

/** What /health says. Short, and enough for something outside to notice a licence about to lapse. */
export async function licenseHealth() {
  const s = await licenseState(null);
  return { status: s.status, mode: s.mode, expires_at: s.expires_at ?? null, days_left: s.days_left ?? null, blocked: s.blocked, read_only: s.read_only };
}

/* ------------------------------------------------------------------ installing one */

function shapeOf(token: string): { format: 'jws' | 'ulc1' | 'uca1'; code: string | null } {
  const t = (token || '').trim();
  // a hand-carried grant has no dots and passes its own checksum, so it identifies itself
  if (looksLikeGrant(t)) return { format: 'uca1', code: null };
  if (t.startsWith('ULC1.')) {
    const p = decodeLicenseToken(t);
    return { format: 'ulc1', code: p?.lic || null };
  }
  const parts = t.split('.');
  try { return { format: 'jws', code: JSON.parse(b64url(parts[1]).toString('utf8'))?.sub || null }; } catch { return { format: 'jws', code: null }; }
}

/** Writes a token down and returns what it means. Refuses one that this installation cannot verify. */
export async function saveLicense(token: string, o: { tenantId?: string | null; source?: 'key' | 'control-center'; actor?: string | null } = {}): Promise<LicenseState> {
  const t = (token || '').trim();
  const tenantId = o.tenantId ?? null;
  const { format, code } = shapeOf(t);

  if (format === 'uca1') {
    // readGrant throws an ApiError naming exactly one cause, which is what the person at the counter needs
    const g = await readGrant(t);
    if (g.unsolicited) {
      /**
       * A grant nobody here asked for may ONLY extend one we already hold.
       *
       * It carries no nonce, so nothing else stops an old copy of it being typed in again later. This rule
       * does: it cannot activate a machine that has no licence, cannot resurrect one that was deliberately
       * released, and cannot shorten or shrink anything. Under it, a replay is a no-op rather than a way in.
       */
      const prev = await rowFor(tenantId);
      if (!prev || prev.format !== 'uca1')
        throw new ApiError(400, 'bad_license', 'An unsolicited grant can only renew an existing offline licence',
          'الكود ده تجديد لترخيص موجود — الجهاز ده لسه مفعّلش، اطلب كود تفعيل');
      const current = await readGrant(prev.token, { requireNonce: false }).catch(() => null);
      if (!current)
        throw new ApiError(400, 'bad_license', 'The licence already here cannot be read',
          'الترخيص الموجود مش مقروء — اطلب كود تفعيل جديد');
      const now = new Date().getTime();
      const a = g.until ? g.until.getTime() : Infinity, b = current.until ? current.until.getTime() : Infinity;
      if (!(a > b))
        throw new ApiError(400, 'bad_license', 'This grant does not reach further than the one already here',
          'الكود ده مش بيمدّ أبعد من الترخيص الموجود — مالوش لازمة');
      if (g.stop) void now;   // a stop still arrives as a normal grant, never as an unsolicited one
    }
    await logLicense('installed', { license_id: g.lic, detail: { offline: true, stop: g.stop, unsolicited: g.unsolicited }, actor: o.actor });
  } else if (format === 'jws') {
    const read = readLicense(t);
    if (!read.ok) {
      await logLicense('rejected', { detail: { reason: read.reason }, actor: o.actor });
      throw new ApiError(400, 'bad_license', read.reason, read.reason_ar);
    }
    const install = await installId();
    if (read.claims.install_id && read.claims.install_id !== install) {
      await logLicense('rejected', { license_id: read.claims.sub, detail: { reason: 'install mismatch' }, actor: o.actor });
      throw new ApiError(400, 'bad_license', 'This licence belongs to another installation', 'الترخيص ده متسجّل لتركيب تاني — كل نسخة ليها ترخيصها');
    }
  } else {
    const keys = await ccKeys();
    const cc = await ccSettings();
    // verified against the counters already on the row, so a replayed older lease is refused at the door
    // rather than written down and noticed on the next read
    const prev = await rowFor(tenantId);
    const known: VerifierState = { lastSeq: Number(prev?.lease_seq) || 0, lastServerTime: Number(prev?.lease_srv) || 0 };
    const r = verifyLicenseToken(t, { publicKeys: keys, system: PRODUCT, instanceId: cc.instance_id ?? undefined, state: known });
    if (!r.payload) { await logLicense('rejected', { detail: { reason: r.reason }, actor: o.actor }); throw new ApiError(400, 'bad_license', `The licence could not be read (${r.reason})`, 'الترخيص مش مقروء'); }
    const REFUSE: Record<string, string> = {
      bad_signature: 'التوقيع مش مظبوط', unknown_key: 'مفيش مفتاح عام للتحقق — اربط مركز التحكم الأول',
      wrong_system: 'الترخيص ده مش لنظام Retail OS', wrong_instance: 'الترخيص ده لتركيب تاني',
      wrong_issuer: 'الترخيص ده مش صادر من مركز تحكم UPLINKO', stale_token: 'الترخيص ده أقدم من اللي النظام شافه قبل كده',
      clock_rollback: 'ساعة الجهاز اترجّعت لورا — صلّح الوقت وجرّب تاني',
    };
    if (!r.valid && REFUSE[r.reason]) {
      await logLicense('rejected', { license_id: r.payload.lic, detail: { reason: r.reason }, actor: o.actor });
      throw new ApiError(400, 'bad_license', `The licence was refused (${r.reason})`, REFUSE[r.reason]);
    }
  }

  // update-then-insert rather than ON CONFLICT: the row carries the two anti-replay counters, and replacing
  // it wholesale would hand a replayed token a clean slate to be accepted against
  const args = [tenantId, o.source || 'key', format, t, code, o.actor ?? null];
  const updated = await pq<any>(`UPDATE licenses SET source=$2, format=$3, token=$4, code=$5, updated_by=$6, updated_at=now()
                                 WHERE tenant_id IS NOT DISTINCT FROM $1 RETURNING id`, args);
  if (!updated.length) {
    await pq(`INSERT INTO licenses (tenant_id, source, format, token, code, updated_by) VALUES ($1,$2,$3,$4,$5,$6)`, args);
  }
  forgetLicense(tenantId);
  const state = await licenseState(tenantId);
  await writeBack(tenantId, state);
  await logLicense('installed', { license_id: state.license_id, status: state.status, detail: { tenant_id: tenantId, source: o.source || 'key' }, actor: o.actor });
  return state;
}

/** Keeps the row's human-readable columns in step with the token, so a list screen needs no crypto. */
async function writeBack(tenantId: string | null, s: LicenseState): Promise<void> {
  await pq(`UPDATE licenses SET state=$2, mode=$3, reason=$4, customer=$5, plan=$6, issued_at=$7, expires_at=$8,
              renew_by=$9, features=$10, limits=$11, checked_at=now(), updated_at=now()
            WHERE tenant_id IS NOT DISTINCT FROM $1`,
    [tenantId, s.status, s.mode, s.reason ?? null, s.customer ?? null, s.plan ?? null,
      s.issued_at ?? null, s.expires_at ?? null, s.renew_by ?? null,
      JSON.stringify(s.features || {}), JSON.stringify(s.limits || {})]).catch(() => { /* a cache column is not worth failing a check for */ });
}

/** The old name, kept because the platform routes and the tests speak it. */
export const installLicense = (token: string, actor: string | null) => saveLicense(token, { actor });

export async function clearLicense(actor: string | null, tenantId: string | null = null): Promise<void> {
  await pq(tenantId ? `DELETE FROM licenses WHERE tenant_id=$1` : `DELETE FROM licenses WHERE tenant_id IS NULL`, tenantId ? [tenantId] : []);
  forgetLicense(tenantId);
  await logLicense('cleared', { detail: { tenant_id: tenantId }, actor });
}

/** The signed key itself, for a screen that shows what was installed. It is not a secret. */
export async function licenseToken(tenantId: string | null = null): Promise<string> {
  const row = await rowFor(tenantId);
  return row?.token || '';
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

/* ------------------------------------------------------------------ the Control Center, when it answers */

/** First contact for one shop: hand over the customer's key, come back with a leased licence. */
export async function activate(key: string, o: { tenantId?: string | null; actor?: string | null; label?: string | null } = {}): Promise<LicenseState> {
  const tenantId = o.tenantId ?? null;
  // /licenses/activate registers this machine and this copy, and enforces the activation limit while it is at
  // it — so "you have used both your machines" arrives here, with a number, instead of as a puzzle later.
  // a shop's activation must not replace the installation-wide code its own licence renews by (2026-10-26)
  const answer = await ccActivate(key.trim(), { label: o.label ?? null, remember: tenantId === null });
  const token = answer?.token;
  if (!token) throw new ApiError(502, 'cc_error', 'The Control Center did not send a licence', 'مركز التحكم مابعتش ترخيص');
  const state = await saveLicense(token, { tenantId, source: 'control-center', actor: o.actor ?? null });
  if (tenantId && answer?.installation?.code) {
    await pq(`UPDATE licenses SET installation=$2 WHERE tenant_id=$1`, [tenantId, String(answer.installation.code)]).catch(() => undefined);
  }
  await logLicense('activated', {
    license_id: state.license_id, status: state.status,
    // never the key and never the installation bearer: a licence log is not a place to keep credentials
    detail: { tenant_id: tenantId, installation: answer?.installation?.code ?? null, device: answer?.device?.code ?? null,
              outcome: answer?.installation?.outcome ?? null, capacity: answer?.capacity ?? null },
    actor: o.actor,
  });
  return state;
}

/** Renewal: the one thing being online is genuinely needed for, and the one that hears about a withdrawal. */
export async function renewLease(tenantId: string | null, actor: string | null): Promise<LicenseState> {
  const row = await rowFor(tenantId);
  if (!row || row.format !== 'ulc1') throw new ApiError(400, 'no_lease', 'This licence has no lease to renew', 'الترخيص ده مالوش تجديد — ده مفتاح مكتوب بالإيد');

  // The installation code is the only thing we keep — the customer's key is never stored — so it is what we
  // renew by. A copy activated before this existed has no code yet and keeps using the tenant reference until
  // its next activation; neither path is allowed to be the reason a shop stops selling.
  // a shop activated on its own renews by its own installation; everything else as before, by the installation's
  const own = (row as any).installation as string | null | undefined;
  const installation = own || (await ccInstallation()).installation;
  let answer: any;
  if (installation) {
    answer = await ccLease(installation);
  } else {
    const cc = await ccSettings();
    const ref = tenantId || (await pone<any>(`SELECT id FROM tenants ORDER BY created_at LIMIT 1`))?.id;
    if (!ref) throw new ApiError(400, 'no_lease', 'There is no shop to renew a licence for', 'مفيش محل نجدّد له الترخيص');
    answer = await ccToken({ tenant: String(ref), instance_id: cc.instance_id }, `lease:${tenantId || 'install'}:${row.lease_seq}`);
  }

  const token = answer?.token;
  if (!token) throw new ApiError(502, 'cc_error', 'The Control Center did not send a licence', 'مركز التحكم مابعتش ترخيص');
  const state = await saveLicense(token, { tenantId, source: 'control-center', actor });
  await logLicense('refreshed', {
    license_id: state.license_id, status: state.status,
    detail: { tenant_id: tenantId, installation: answer?.installation?.code ?? installation ?? null, by: installation ? 'installation' : 'tenant' },
    actor,
  });
  return state;
}

/** The old name, kept for the platform route and the tests. */
export const refreshLicense = (actor: string | null) => renewLease(null, actor);

/** Entitlements, cached beside the licence. Used only to show; the token is what decides. */
export async function syncEntitlements(tenantId: string): Promise<any> {
  const answer = await ccEntitlements(tenantId);
  await pq(`UPDATE licenses SET features=$2, limits=$3, checked_at=now() WHERE tenant_id=$1`,
    [tenantId, JSON.stringify(answer?.features || {}), JSON.stringify(answer?.limits || {})]).catch(() => { /* a cache */ });
  forgetLicense(tenantId);
  return answer;
}

/**
 * Once a day, and only when an address was put in. It renews every lease that is due, and a Control Center
 * that does not answer changes nothing at all — that is what `offline_grace` is for.
 */
export async function licenseTick(): Promise<void> {
  if (!(await ccConfigured())) return;
  const due = await pq<any>(`SELECT tenant_id FROM licenses WHERE format='ulc1' AND (renew_by IS NULL OR renew_by <= now() + interval '6 hours')`);
  for (const row of due) {
    try { await renewLease(row.tenant_id, null); }
    catch { await logLicense('checked', { detail: { tenant_id: row.tenant_id, unreachable: true } }); }
  }
}

/* ------------------------------------------------------------------ what it actually stops */

export type Growth = 'store' | 'branch' | 'register' | 'user';

const LIMIT_OF: Record<Growth, string> = { store: 'stores', branch: 'branches', register: 'registers', user: 'users' };
const AR: Record<Growth, string> = { store: 'متجر', branch: 'فرع', register: 'نقطة بيع', user: 'مستخدم' };

async function used(what: Growth, tenantId: string | null): Promise<number> {
  if (what === 'store') return (await pone<any>(`SELECT count(*)::int AS n FROM tenants WHERE status <> 'deleted'`))!.n;
  // a ceiling on branches belongs to one shop, not to every shop on the machine added together
  const where = tenantId ? `WHERE tenant_id=$1` : '';
  const args = tenantId ? [tenantId] : [];
  if (what === 'branch') return (await pone<any>(`SELECT count(*)::int AS n FROM branches ${where}`, args))!.n;
  if (what === 'register') return (await pone<any>(`SELECT count(*)::int AS n FROM registers ${where}`, args))!.n;
  return (await pone<any>(`SELECT count(*)::int AS n FROM users ${where}${where ? ' AND' : ' WHERE'} status='active'`, args))!.n;
}

/**
 * The only door a licence closes. Deliberately narrow: adding capacity stops, using what is already there
 * does not. Whoever widens this later should have to argue with this comment first.
 */
export async function assertGrowthAllowed(what: Growth, tenantId: string | null = null): Promise<void> {
  const s = await licenseState(what === 'store' ? null : tenantId);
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
  const have = await used(what, tenantId);
  if (have >= limit) {
    throw new ApiError(403, 'license_limit', `The licence covers ${limit} ${LIMIT_OF[what]}`,
      `الترخيص بتاعك بيغطي ${limit} ${AR[what]} — كلّم UPLINKO تكبّره`);
  }
}

/** A feature list on a licence, when there is one, narrows what a store may switch on. */
export async function licenseAllowsModule(key: string, tenantId: string | null = null): Promise<boolean> {
  const s = await licenseState(tenantId);
  if (s.unenforced || !s.features) return true;
  const v = (s.features as any)[key];
  if (v === undefined) return !s.features_closed;
  return !!v;
}

/**
 * The door that only a deliberate revocation closes. Wired once, as a hook on the whole store API, because
 * "read only" has to mean every write and not the ones somebody remembered to annotate.
 */
export async function assertWritable(tenantId: string | null): Promise<void> {
  const s = await licenseState(tenantId);
  if (!s.read_only) return;
  throw new ApiError(403, s.mode === 'suspended' ? 'license_suspended' : 'license_read_only',
    s.mode === 'suspended' ? 'This system is suspended' : 'This system is read-only until the licence is settled',
    s.mode === 'suspended' ? 'النظام موقوف — كلّم UPLINKO' : 'النظام للقراءة بس لحد ما الترخيص يتظبط — كلّم UPLINKO');
}

/** A stable, meaningless name for this installation — useful in a support conversation. */
export const fingerprint = (id: string) => createHash('sha256').update(id).digest('hex').slice(0, 16);

/** Counters the Control Center is allowed to know: how big, never what. */
export async function installationCounts(): Promise<Record<string, number>> {
  const r = await pone<any>(`SELECT
      (SELECT count(*) FROM tenants WHERE status <> 'deleted')::int AS stores,
      (SELECT count(*) FROM branches)::int AS branches,
      (SELECT count(*) FROM registers)::int AS registers,
      (SELECT count(*) FROM users WHERE status='active')::int AS users`);
  return { stores: r?.stores || 0, branches: r?.branches || 0, registers: r?.registers || 0, users: r?.users || 0, version_major: Number(VERSION.split('.')[0]) };
}
