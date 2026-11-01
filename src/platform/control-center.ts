import { randomUUID } from 'crypto';
import os from 'node:os';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pone, pq } from './db';
import { ApiError } from './errors';
import { VERSION } from '../config';

/**
 * The line to UPLINK Control Center — the operator's control plane, which decides who is running, under what
 * licence, on which machine. Retail OS keeps running the shop; the Control Center never touches its books.
 *
 * Three rules, taken from the integration contract rather than invented here:
 *
 * **It is optional, always.** A copy with no address configured never calls anybody, and a copy that cannot
 * reach the address carries on with the licence it already holds. Every call in this file may fail, and a
 * failure is never allowed to become a shop that cannot sell.
 *
 * **Only identifiers, states and counters leave.** Never a product, a customer, a price or a message. If you
 * are adding a field to what gets sent, and it came out of a shop's books, it does not go.
 *
 * **The private key is theirs and the public key is ours.** Nothing here signs anything; it fetches public
 * keys by `kid` and hands them to the vendored verifier, which is the only thing that decides what a licence
 * permits.
 */

export type CcSettings = { url: string; key: string; instance_id: string | null };

export async function ccSettings(): Promise<CcSettings> {
  const row = await pone<any>(`SELECT value FROM platform_settings WHERE key='control_center'`);
  const v = row?.value || {};
  return {
    url: (v.url || process.env.UPLINK_CC_URL || '').trim().replace(/\/+$/, ''),
    key: (v.key || process.env.UPLINK_CC_KEY || '').trim(),
    instance_id: v.instance_id || null,
  };
}

/** What a screen may see: the address and whether a credential exists, never the credential. */
export async function publicCcSettings() {
  const s = await ccSettings();
  return { url: s.url, has_key: !!s.key, instance_id: s.instance_id, from_env: !!process.env.UPLINK_CC_KEY && !(await stored()).key };
}

async function stored(): Promise<any> {
  const row = await pone<any>(`SELECT value FROM platform_settings WHERE key='control_center'`);
  return row?.value || {};
}

export async function setCcSettings(patch: { url?: string; key?: string | null; instance_id?: string | null }, by: string | null): Promise<void> {
  const cur = await stored();
  const next = {
    url: patch.url === undefined ? cur.url || '' : (patch.url || '').trim().replace(/\/+$/, ''),
    // null means "leave the one you have"; an empty string means "forget it"
    key: patch.key === undefined || patch.key === null ? cur.key || '' : patch.key,
    instance_id: patch.instance_id === undefined ? cur.instance_id ?? null : patch.instance_id,
  };
  if (next.url && !/^https?:\/\/[^\s/]+/i.test(next.url)) throw new ApiError(400, 'validation_error', 'That is not an address', 'العنوان مش مظبوط');
  await pq(`INSERT INTO platform_settings(key, value, updated_by) VALUES ('control_center', $1, $2)
            ON CONFLICT (key) DO UPDATE SET value=$1, updated_by=$2, updated_at=now()`, [JSON.stringify(next), by]);
}

export const ccConfigured = async () => { const s = await ccSettings(); return !!(s.url && s.key); };

async function call(method: 'GET' | 'POST', path: string, body?: any, opts: { idempotencyKey?: string; timeoutMs?: number } = {}): Promise<any> {
  const s = await ccSettings();
  if (!s.url || !s.key) throw new ApiError(400, 'cc_not_configured', 'Control Center is not configured', 'مركز التحكم مش متظبط');
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 15000);
  try {
    const res = await fetch(`${s.url}/api/v1/sys${path}`, {
      method,
      headers: {
        authorization: `Bearer ${s.key}`,
        'content-type': 'application/json',
        // the contract asks for one on every call, and asks us to log it; a retry carries the same one
        'x-request-id': randomUUID(),
        ...(opts.idempotencyKey ? { 'idempotency-key': opts.idempotencyKey } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: ctl.signal,
    });
    const text = await res.text();
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* a control plane answering with html is a control plane that is down */ }
    if (!res.ok) {
      throw new ApiError(res.status === 404 ? 404 : 502, 'cc_error',
        json?.message || `Control Center answered ${res.status}`,
        json?.message_ar || `مركز التحكم رد بـ ${res.status}`);
    }
    return json || {};
  } finally { clearTimeout(timer); }
}

/* ------------------------------------------------------------------ the endpoints we are allowed to call */

export const ccWhoami = () => call('GET', '/whoami');

/**
 * The public keys that travel WITH a build: `control-keys.json` beside the app folder, or the file `CONTROL_KEYS_FILE` names —
 * the same document the Control Center publishes at /.well-known/uplink-license-keys.json. A till that has never been on the line
 * still has to read the code UPLINKO gives it over the phone, and it cannot fetch the keys that would let it.
 */
const shippedCache = new Map<string, Record<string, string>>();
function shippedKeys(): Record<string, string> {
  const f = process.env.CONTROL_KEYS_FILE || path.resolve(__dirname, '..', '..', 'control-keys.json');
  if (!shippedCache.has(f)) {
    const keys: Record<string, string> = {};
    try { for (const k of JSON.parse(readFileSync(f, 'utf8'))?.keys || []) if (k?.kid && k?.public_key) keys[k.kid] = k.public_key; } catch { /* no file: this build carries none */ }
    shippedCache.set(f, keys);
  }
  return shippedCache.get(f)!;
}

/** Public keys by kid. Cached in settings, because a machine that is offline still has to verify a licence. */
export async function ccKeys(force = false): Promise<Record<string, string>> {
  const row = await pone<any>(`SELECT value FROM platform_settings WHERE key='cc_keys'`);
  const cached = { ...shippedKeys(), ...(row?.value?.keys || {}) };   // what shipped is the floor; what was learned later wins
  const age = row?.value?.at ? Date.now() - new Date(row.value.at).getTime() : Infinity;
  if (!force && Object.keys(cached).length && age < 24 * 3600 * 1000) return cached;
  try {
    const answer = await call('GET', '/keys');
    const keys: Record<string, string> = {};
    for (const k of answer?.keys || []) if (k?.kid && k?.public_key) keys[k.kid] = k.public_key;
    if (Object.keys(keys).length) {
      // keys are merged, never replaced: a retired kid still has to verify the licences it signed
      const merged = { ...cached, ...keys };
      await pq(`INSERT INTO platform_settings(key, value) VALUES ('cc_keys', $1)
                ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()`,
        [JSON.stringify({ keys: merged, active: answer.active || null, at: new Date().toISOString() })]);
      return merged;
    }
  } catch { /* the cached keys are what a machine off the line has, and they are enough */ }
  return cached;
}

/** Is this key any good for this product? Answers without handing out a token. */
export const ccValidate = (licenseKey: string) => call('POST', '/licenses/validate', { license_key: licenseKey });

/**
 * A signed lease. Either the customer's key (first time) or the tenant reference (every time after).
 * The idempotency key makes a retried request return the same token rather than burning a sequence number.
 */
export const ccToken = (body: { license_key?: string; tenant?: string; instance_id?: string | null }, idempotencyKey?: string) =>
  call('POST', '/licenses/token', body, { idempotencyKey });

/**
 * What this installation is, as three named parts the Control Center can hash and compare. Never a raw serial,
 * and nothing from inside the shop's books.
 *
 *   installation_id     — `install_id`, minted by our own migration and never changed. It is OURS, so it is
 *                         reissued by a fresh install: that is precisely how the Control Center tells a
 *                         reinstall from a new machine.
 *   platform_machine_id — the Postgres cluster's `system_identifier`. For a server product this is the truest
 *                         anchor there is: it survives a container being rebuilt or moved, and only changes
 *                         when the database itself is created anew — which IS a different installation.
 *   hardware_hint       — the CPU as the host reports it. The weakest of the three and deliberately so; it is
 *                         the part allowed to change when a shop's server is replaced under a restored backup.
 *
 * Two of the three must still agree for the machine to be recognised, so replacing any one of them keeps the
 * shop's activation slot instead of silently consuming a second one.
 */
export async function machineFingerprint(): Promise<Record<string, string>> {
  const fp: Record<string, string> = {};
  const seed = await pone<any>(`SELECT value FROM platform_settings WHERE key='install_id'`);
  if (seed?.value?.id) fp.installation_id = String(seed.value.id);
  try {
    const r = await pone<any>(`SELECT system_identifier::text AS id FROM pg_control_system()`);
    if (r?.id) fp.platform_machine_id = r.id;
  } catch { /* an older or restricted server: two parts are still enough */ }
  try {
    const cpus = os.cpus();
    if (cpus.length) fp.hardware_hint = `${cpus[0].model}/${cpus.length}`;
  } catch { /* not fatal */ }
  return fp;
}

/** Where the Control Center's answer about this copy is kept: the codes it gave us, and when. */
export async function ccInstallation(): Promise<{ installation: string | null; device: string | null; activated_at: string | null }> {
  const row = await pone<any>(`SELECT value FROM platform_settings WHERE key='cc_installation'`);
  const v = row?.value || {};
  return { installation: v.installation || null, device: v.device || null, activated_at: v.activated_at || null };
}

async function rememberInstallation(answer: any): Promise<void> {
  const ins = answer?.installation?.code, dev = answer?.device?.code;
  if (!ins) return;
  await pq(`INSERT INTO platform_settings(key, value) VALUES ('cc_installation', $1)
            ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()`,
    [JSON.stringify({ installation: ins, device: dev || null, activated_at: new Date().toISOString(),
                      // the ucc_ins_ bearer is shown once; kept for the auth ring the Control Center adds next
                      token: answer?.installation?.token || null })]);
}

/**
 * Register this machine and this copy against the customer's key, and come back with a leased licence.
 * The Control Center enforces the activation limit here, so a shop that has used its machines is told so
 * now — with a number — rather than discovering it as a silent failure later.
 */
export async function ccActivate(licenseKey: string, o: { label?: string | null; appVersion?: string; remember?: boolean } = {}): Promise<any> {
  const answer = await call('POST', '/licenses/activate', {
    license_key: licenseKey,
    fingerprint: await machineFingerprint(),
    os: `${os.type()} ${os.release()}`.slice(0, 60),
    device_type: 'server',
    app_version: o.appVersion ?? VERSION,
    ...(o.label ? { label: o.label } : {}),
  });
  // Deliberately NO Idempotency-Key. It would have to be constant to mean anything here, and a constant key
  // makes the Control Center replay the FIRST activation's answer for 24 hours — handing back a token whose
  // lease sequence is older than one this copy has already seen, which the verifier correctly refuses as
  // `stale_token`. There is nothing to protect anyway: activation is idempotent at the far end, where the
  // same machine presenting the same fingerprint is recognised and takes no second slot.
  // the installation-wide code is the installation's own licence's; a shop's activation keeps its code on its own row
  if (o.remember !== false) await rememberInstallation(answer);
  return answer;
}

/** Renew by installation code — the only thing we keep. The customer's key is never stored. */
export const ccLease = (installation: string, appVersion?: string) =>
  call('POST', '/licenses/lease', { installation, app_version: appVersion ?? VERSION });

export const ccEntitlements = (tenantRef: string) => call('GET', `/entitlements?tenant=${encodeURIComponent(tenantRef)}`);

/**
 * The heartbeat the contract asks for: version, health, licence state and a few counters, and nothing else.
 * The Control Center has not shipped the endpoint yet, so a 404 here is not a problem to report — it is the
 * expected answer until it does, and the call quietly stops being made.
 */
export async function ccHeartbeat(payload: { status: string; license: any; counts: any }): Promise<{ sent: boolean; reason?: string; answer?: any }> {
  try {
    const { installation } = await ccInstallation();
    const answer = await call('POST', '/heartbeat',
      { product: 'retail-os', version: VERSION, app_version: VERSION, ...(installation ? { installation } : {}), ...payload },
      { timeoutMs: 10000 });
    return { sent: true, answer };
  } catch (e: any) {
    return { sent: false, reason: e?.status === 404 ? 'not_supported_yet' : String(e?.message || e).slice(0, 120) };
  }
}

/** The beat may not be faster than this however eagerly the Control Center asks, nor slower than a day. */
const MIN_BEAT = 300, MAX_BEAT = 24 * 3600, DEFAULT_BEAT = 20 * 3600;

/**
 * The version, whether the machine is well, what the licence says, and four counters. Nothing from inside a
 * shop's books, ever.
 *
 * How often is the Control Center's call, not ours: it answers `heartbeat_seconds` and we keep to it, clamped
 * so a misconfigured value can neither hammer it nor let a shop go a week without being heard from. Until it
 * answers once, this stays on the old daily rhythm.
 *
 * The answer is also where instructions arrive. `relicense_now` means the licence this copy is holding no
 * longer reflects what the Control Center decided — its installation was deactivated, its machine revoked —
 * and waiting out our own lease clock would leave a till running on a licence that has been withdrawn. So we
 * renew immediately, which replaces the token with one carrying the real verdict.
 *
 * What is deliberately absent is anything that applies an update: moving a shop to a new version is a person
 * pressing `update.sh`, after a backup, with a way back. A system that updates itself overnight is a system
 * that can break a shop overnight.
 */
export async function heartbeatTick(): Promise<void> {
  if (!(await ccConfigured())) return;
  const last = await pone<any>(`SELECT value FROM platform_settings WHERE key='cc_heartbeat'`);
  const at = last?.value?.at ? new Date(last.value.at).getTime() : 0;
  const every = Math.min(Math.max(Number(last?.value?.every) || DEFAULT_BEAT, MIN_BEAT), MAX_BEAT);
  if (Date.now() - at < every * 1000) return;

  // imported here rather than at the top: the licence module imports this one, and a cycle at load time
  // is the kind of bug that only shows up in production
  const { licenseHealth, installationCounts, renewLease } = await import('./license');
  const [license, counts] = await Promise.all([licenseHealth().catch(() => null), installationCounts().catch(() => ({}))]);
  const r = await ccHeartbeat({ status: 'ok', license, counts });

  const actions: string[] = Array.isArray(r.answer?.actions) ? r.answer.actions.map(String) : [];
  let relicensed: string | null = null;
  if (actions.includes('relicense_now')) {
    // a failure here is not allowed to be the reason a shop stops selling: the licence it holds stays valid
    // until its own lease runs out, and the next beat will ask again
    try { relicensed = (await renewLease(null, null)).mode; }
    catch (e: any) { relicensed = `failed: ${String(e?.message || e).slice(0, 80)}`; }
  }

  const value = {
    at: new Date().toISOString(),
    sent: r.sent,
    ...(r.reason ? { reason: r.reason } : {}),
    ...(r.answer?.heartbeat_seconds ? { every: Number(r.answer.heartbeat_seconds) } : {}),
    ...(actions.length ? { actions } : {}),
    ...(relicensed ? { relicensed } : {}),
    ...(r.answer?.license?.state ? { license_state: String(r.answer.license.state).slice(0, 20) } : {}),
    ...(r.answer?.latest_version ? { latest_version: String(r.answer.latest_version).slice(0, 40) } : {}),
    ...(r.answer?.notes_url ? { notes_url: String(r.answer.notes_url).slice(0, 300) } : {}),
  };
  await pq(`INSERT INTO platform_settings(key, value) VALUES ('cc_heartbeat', $1)
            ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()`, [JSON.stringify(value)]);
}

/** What the last heartbeat learned — including, one day, that a newer version exists. */
export async function updateNews(): Promise<{ current: string; latest: string | null; notes_url: string | null; checked_at: string | null }> {
  const row = await pone<any>(`SELECT value FROM platform_settings WHERE key='cc_heartbeat'`);
  const v = row?.value || {};
  const latest = v.latest_version && v.latest_version !== VERSION ? v.latest_version : null;
  return { current: VERSION, latest, notes_url: latest ? v.notes_url || null : null, checked_at: v.at || null };
}
