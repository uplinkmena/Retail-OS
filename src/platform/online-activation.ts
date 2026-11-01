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

export async function activateOnline(serialInput: string): Promise<{ state: LicenseState; customer: string | null; license_code: string | null }> {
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
      body: JSON.stringify({ product: 'retail-os', license_key: serial, challenge: ch.code, label: os.hostname().slice(0, 60) }),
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
  return { state, customer: rec.customer, license_code: rec.license_code };
}

/** Is this the serial this PC was activated with? Answered on the PC, with no line. */
export async function isActivationSerial(input: string): Promise<boolean> {
  const serial = normalizeSerial(input);
  if (!serial) return false;
  const rec = await activationRecord();
  return !!rec?.key_sha && rec.key_sha === serialHash(serial);
}
