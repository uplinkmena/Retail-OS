import { createHash } from 'node:crypto';
import os from 'node:os';
import { config, VERSION } from '../config';
import { pone, pq } from './db';
import { ApiError } from './errors';
import { newChallenge } from './offline-activation';
import { saveLicense, LicenseState } from './license';

/**
 * The Windows program activating itself over the line, once, with the serial UPLINKO Control gave the shop.
 *
 * It is the «بدون إنترنت» exchange done by the program instead of by two people on the phone: this PC makes its challenge (this
 * machine, and a nonce it keeps), sends it with the serial to Control's public door, and gets back the same signed grant an
 * operator would have read out — bound to this machine, ending when the licence ends. The grant is then installed exactly like one
 * typed by hand, checked here with the public keys this build carries. From that moment the PC needs no line at all: cut the
 * internet and nothing changes.
 *
 * What stays on the PC: the grant (as any offline activation), and a hash of the serial so the owner can prove it later without the
 * line («نسيت كلمة السر؟»). The serial itself is never stored.
 */

/** Control's rule for a serial: 20 Crockford characters in four groups, forgiving O/0 and I/L/1. */
export function normalizeSerial(input: string): string | null {
  const s = String(input || '').toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (!/^[0-9A-HJKMNP-TV-Z]{20}$/.test(s)) return null;
  return `${s.slice(0, 5)}-${s.slice(5, 10)}-${s.slice(10, 15)}-${s.slice(15, 20)}`;
}
export const serialHash = (serial: string) => createHash('sha256').update(`uplinko-serial|${serial}`).digest('hex');

export type Activation = { key_sha: string; license_code: string | null; customer: string | null; installation: string | null; device: string | null; at: string; how: 'online' };
export async function activationRecord(): Promise<Activation | null> {
  return ((await pone<any>(`SELECT value FROM platform_settings WHERE key='activation'`))?.value as Activation) || null;
}

export type Moved = { installation: string | null; device: string | null; label: string | null } | null;
export async function activateOnline(serialInput: string): Promise<{ state: LicenseState; customer: string | null; license_code: string | null; moved: Moved }> {
  const base = config.controlUrl;
  if (!base) throw new ApiError(409, 'no_control', 'This copy does not activate online', 'النسخة دي مش متظبطة للتفعيل بالنت. استخدم «من غير نت».');
  const serial = normalizeSerial(serialInput);
  if (!serial) throw new ApiError(400, 'bad_key', 'That is not a serial', 'السيريال ده مكتوب غلط. هو 20 حرف ورقم في 4 مجموعات، زي XXXXX-XXXXX-XXXXX-XXXXX.');
  const ch = await newChallenge('activate');
  let r: Response;
  try {
    r = await fetch(`${base}/api/v1/desktop/activate`, {
      method: 'POST', signal: AbortSignal.timeout(25000),
      headers: { 'content-type': 'application/json', 'user-agent': `UPLINKO-RetailOS/${VERSION}` },
      body: JSON.stringify({ product: 'retail-os', license_key: serial, challenge: ch.code, label: pcName(), version: VERSION }),
    });
  } catch {
    throw new ApiError(502, 'control_unreachable', 'UPLINKO Control could not be reached', 'مقدرناش نوصل لمركز التحكم. اتأكد إن الجهاز على النت وجرّب تاني، أو فعّل «من غير نت».');
  }
  const j: any = await r.json().catch(() => null);
  if (!r.ok) {
    if (r.status === 429) throw new ApiError(429, 'rate_limited', 'Too many tries', 'محاولات كتير. استنى ساعة وجرّب تاني.');
    throw new ApiError(r.status >= 500 ? 502 : 400, j?.error || 'activation_refused', j?.message || `Control answered ${r.status}`, j?.message_ar || 'مركز التحكم رفض التفعيل.');
  }
  if (!j?.grant) throw new ApiError(502, 'control_error', 'Control sent no grant', 'مركز التحكم مابعتش كود التفعيل. جرّب تاني.');
  // the same checks as a grant typed by hand: signed by UPLINKO, for this machine, answering the question this PC just asked
  const state = await saveLicense(String(j.grant), { tenantId: null, actor: null });
  const rec: Activation = {
    key_sha: serialHash(serial), license_code: j.license?.code ?? null, customer: j.license?.customer ?? null,
    installation: j.installation ?? null, device: j.device ?? null, at: new Date().toISOString(), how: 'online',
  };
  await pq(`INSERT INTO platform_settings(key, value) VALUES ('activation', $1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()`, [JSON.stringify(rec)]);
  await recordCheck({ at: rec.at, ok: true, state: 'ok', message_ar: null, customer: rec.customer, license_code: rec.license_code, expires_at: j.license?.expires_at ?? null });
  return { state, customer: rec.customer, license_code: rec.license_code, moved: j.moved ?? null };
}

/** What this PC calls itself, as UPLINKO sees it on the licence's list of machines. */
const pcName = () => (os.hostname() || 'PC').slice(0, 60);

/* ------------------------------------------------------------------ checking in with Control, once a day */

/** The last word from Control about this PC's licence, kept for the «الترخيص» page and the banner. */
export type Check = { at: string; ok: boolean; state: string; message_ar: string | null; customer?: string | null; license_code?: string | null; expires_at?: string | null };
export async function checkRecord(): Promise<Check | null> {
  return ((await pone<any>(`SELECT value FROM platform_settings WHERE key='license_check'`))?.value as Check) || null;
}
async function recordCheck(c: Check) {
  await pq(`INSERT INTO platform_settings(key, value) VALUES ('license_check', $1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()`, [JSON.stringify(c)]);
}

/**
 * Check in with UPLINKO Control: the program does it once a day when it has a line (licenseCheckTick), and the owner with
 * «اتأكد دلوقتي». It sends the grant this PC holds (proof of which machine and licence) and a fresh challenge, so whatever comes
 * back answers this question only, and is installed with the usual checks (signed by UPLINKO, this machine, this question):
 *   · nothing new — the licence is as this PC already knows it;
 *   · a renewed grant — the licence was renewed (or changed) at UPLINKO: this PC now runs to the new date;
 *   · a stop — the licence moved to another PC, was freed, or was revoked: this PC keeps its data and goes read-only.
 * `release` lets go of this PC's place itself (moving to a new PC by hand), and comes back as a stop.
 * A PC with no line simply does not check in: its licence holds as before, to its own date.
 */
export async function checkinOnline(want: 'renew' | 'release' = 'renew'): Promise<Check & { changed: boolean }> {
  const base = config.controlUrl;
  if (!base) throw new ApiError(409, 'no_control', 'This copy does not check in online', 'النسخة دي مش متظبطة تتأكد بالنت.');
  const row = await pone<any>(`SELECT format, token FROM licenses WHERE tenant_id IS NULL`);
  if (!row?.token || row.format !== 'uca1') throw new ApiError(409, 'not_activated', 'This PC is not activated with UPLINKO', 'البرنامج مش متفعّل بسيريال من UPLINKO على الجهاز ده.');
  // the till's own offline question (a code read out to UPLINKO on the phone) must survive this one
  const kept = await pone<any>(`SELECT value FROM platform_settings WHERE key='offline_challenge'`);
  const ch = await newChallenge(want);
  let r: Response;
  try {
    r = await fetch(`${base}/api/v1/desktop/checkin`, {
      method: 'POST', signal: AbortSignal.timeout(20000),
      headers: { 'content-type': 'application/json', 'user-agent': `UPLINKO-RetailOS/${VERSION}` },
      body: JSON.stringify({ product: 'retail-os', grant: row.token, challenge: ch.code, label: pcName(), version: VERSION }),
    });
  } catch {
    await restoreChallenge(kept);
    throw new ApiError(502, 'control_unreachable', 'UPLINKO Control could not be reached', 'مقدرناش نوصل لـ UPLINKO. اتأكد إن الجهاز على النت وجرّب تاني. البرنامج شغال عادي لحد ما يوصل.');
  }
  const j: any = await r.json().catch(() => null);
  try {
    if (!r.ok) {
      if (r.status === 429) throw new ApiError(429, 'rate_limited', 'Too many tries', 'محاولات كتير. استنى شوية وجرّب تاني.');
      throw new ApiError(r.status >= 500 ? 502 : 400, j?.error || 'checkin_refused', j?.message || `Control answered ${r.status}`, j?.message_ar || 'UPLINKO رفض الطلب.');
    }
    // the answer is installed like any grant: refused unless signed by UPLINKO, for this machine, answering this very question
    if (j?.grant) await saveLicense(String(j.grant), { tenantId: null, actor: null });
  } finally { await restoreChallenge(kept); }
  const now = new Date().toISOString();
  const c: Check = { at: now, ok: j?.state === 'ok' || j?.state === 'expired', state: String(j?.state || 'ok'), message_ar: j?.message_ar ?? null,
    customer: j?.customer ?? null, license_code: j?.license?.code ?? null, expires_at: j?.license?.expires_at ?? null };
  await recordCheck(c);
  return { ...c, changed: !!j?.grant };
}
async function restoreChallenge(kept: any) {
  if (kept?.value) await pq(`UPDATE platform_settings SET value=$1 WHERE key='offline_challenge'`, [JSON.stringify(kept.value)]).catch(() => undefined);
}

/** Once a day, quietly, when the program has a line and is activated with UPLINKO: renewals arrive, moves and stops are heard. */
export async function licenseCheckTick(): Promise<void> {
  if (config.edition !== 'desktop' || !config.controlUrl) return;
  const row = await pone<any>(`SELECT format FROM licenses WHERE tenant_id IS NULL`).catch(() => null);
  if (row?.format !== 'uca1') return;
  const last = await checkRecord().catch(() => null);
  // a failed try is tried again within the hour; a good one waits a day
  const wait = last?.ok === false && last.state === 'unreachable' ? 3600_000 : 20 * 3600_000;
  if (last && Date.now() - new Date(last.at).getTime() < wait) return;
  try { await checkinOnline('renew'); }
  catch (e: any) {
    if (e?.code === 'control_unreachable' || e?.code === 'rate_limited') {
      await recordCheck({ ...(last || {}), at: new Date().toISOString(), ok: false, state: 'unreachable', message_ar: null } as Check).catch(() => undefined);
    } else {
      await recordCheck({ at: new Date().toISOString(), ok: false, state: 'refused', message_ar: e?.messageAr || e?.message_ar || null }).catch(() => undefined);
    }
  }
}

/** Is this the serial this PC was activated with? Answered on the PC, with no line. */
export async function isActivationSerial(input: string): Promise<boolean> {
  const serial = normalizeSerial(input);
  if (!serial) return false;
  const rec = await activationRecord();
  return !!rec?.key_sha && rec.key_sha === serialHash(serial);
}
