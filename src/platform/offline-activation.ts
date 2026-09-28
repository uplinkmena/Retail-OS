import { createHash, createPublicKey, verify as edVerify, randomBytes } from 'node:crypto';
import { pone, pq } from './db';
import { ApiError } from './errors';
import { machineFingerprint, ccKeys } from './control-center';

/**
 * Activating this till when it has no line, and never will.
 *
 * The shop reads a short code off this screen to UPLINK — over the phone, over WhatsApp, on a scrap of paper
 * — and types back the longer code UPLINK reads out. That longer code is a real Ed25519 signature over this
 * machine's fingerprint, made with the same key that signs every online licence, and the public half is
 * already here. So this file asks nobody anything.
 *
 * The format is deliberately vendored rather than imported: this is the product, and a till must be able to
 * verify what it was given even if it never meets the Control Center's code, its API, or its network.
 */

const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const VAL: Record<string, number> = {};
for (let i = 0; i < 32; i++) VAL[B32[i]] = i;
VAL.O = 0; VAL.I = 1; VAL.L = 1; VAL.U = VAL.V;   // the look-alikes a person says out loud

function encode32(buf: Buffer): string {
  let bits = 0, acc = 0, out = '';
  for (const b of buf) { acc = (acc << 8) | b; bits += 8; while (bits >= 5) { out += B32[(acc >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits) out += B32[(acc << (5 - bits)) & 31];
  return out;
}
function decode32(s: string): Buffer {
  const clean = (s || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  let bits = 0, acc = 0; const out: number[] = [];
  for (const ch of clean) {
    const v = VAL[ch];
    if (v === undefined) throw new Error(`bad character ${ch}`);
    acc = (acc << 5) | v; bits += 5;
    if (bits >= 8) { out.push((acc >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
const group = (s: string) => (s.match(/.{1,5}/g) || []).join('-');

function crc16(buf: Buffer): number {
  let c = 0xffff;
  for (const b of buf) { c ^= b << 8; for (let i = 0; i < 8; i++) c = (c & 0x8000) ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff; }
  return c;
}
const withCrc = (b: Buffer) => { const c = Buffer.alloc(2); c.writeUInt16BE(crc16(b)); return Buffer.concat([b, c]); };

/* ------------------------------------------------------------------ this machine, in eight bytes */

/**
 * The same parts the online activation sends, reduced to something a person can read out. Sorted, because a
 * digest that depends on key order is a digest that changes when somebody adds a field.
 */
export async function machineDigest(): Promise<Buffer> {
  const fp = await machineFingerprint();
  const flat = Object.keys(fp).sort().map((k) => `${k}=${fp[k]}`).join('|');
  return createHash('sha256').update(flat).digest().subarray(0, 8);
}

export const WANT = { activate: 1, renew: 2, release: 3 } as const;
export type Want = keyof typeof WANT;

/**
 * Ask once. The nonce is kept so the answer can be checked against the question — otherwise an old grant,
 * kept on a phone, activates this till again after somebody deliberately released it.
 */
export async function newChallenge(want: Want = 'activate'): Promise<{ code: string; want: Want; machine: string }> {
  const fp = await machineDigest();
  const nonce = randomBytes(6);
  await pq(`INSERT INTO platform_settings(key, value) VALUES ('offline_challenge', $1)
            ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()`,
    [JSON.stringify({ nonce: nonce.toString('hex'), want, at: new Date().toISOString() })]);
  return { code: group(encode32(withCrc(Buffer.concat([Buffer.from([1, WANT[want]]), fp, nonce])))),
    want, machine: fp.toString('hex').toUpperCase().match(/.{1,4}/g)!.join(' ') };
}

/* ------------------------------------------------------------------ reading the answer */

const LIMIT_ORDER = ['users', 'devices', 'branches', 'api_requests_month', 'storage_mb'] as const;
const INF = 0xffffffff;
const EPOCH = Date.UTC(2026, 0, 1);
export const FLAG_STOP = 1;

export type Grant = {
  lic: string; fp: string; nonce: string;
  until: Date | null; grace: number; stop: boolean;
  limits: Record<string, number | null>;
  kid: string;
};

export function looksLikeGrant(code: string): boolean {
  const t = (code || '').trim();
  if (t.includes('.') || t.length < 140) return false;
  try {
    const full = decode32(t);
    if (full.length < 87) return false;
    const body = full.subarray(0, full.length - 2);
    return full.readUInt16BE(full.length - 2) === crc16(body) && body[0] === 1;
  } catch { return false; }
}

/**
 * Verify a grant against the public keys this build holds, and against what this machine actually asked.
 *
 * Every refusal names one cause. "Invalid licence" told to a shop owner standing at a counter means the
 * software is broken; "one character is wrong" means read it to me again.
 */
export async function readGrant(code: string, opts: { requireNonce?: boolean } = {}): Promise<Grant> {
  let full: Buffer;
  try { full = decode32(code); }
  catch { throw new ApiError(400, 'bad_code', 'The code has a character that is not part of it', 'الكود فيه حرف مش منه — راجعه'); }
  if (full.length < 87) throw new ApiError(400, 'bad_code', 'The code is too short', 'الكود ناقص — كمّله');

  const body = full.subarray(0, full.length - 2);
  if (full.readUInt16BE(full.length - 2) !== crc16(body))
    throw new ApiError(400, 'bad_code', 'Checksum failed', 'في حرف غلط في الكود — راجعه حرف حرف');

  const signed = body.subarray(0, body.length - 64);
  const signature = body.subarray(body.length - 64);
  if (signed[0] !== 1) throw new ApiError(400, 'bad_code', `Unsupported grant version ${signed[0]}`, 'الكود ده من إصدار أحدث من النسخة دي — حدّث النظام');

  const kidByte = signed[1], flags = signed[2];
  const lic = signed.subarray(3, 7).toString('hex');
  const fp = signed.subarray(7, 15).toString('hex');
  const nonce = signed.subarray(15, 21).toString('hex');
  let i = 21;
  const varint = () => {
    let shift = 0, v = 0;
    for (;;) { if (i >= signed.length) throw new ApiError(400, 'bad_code', 'Truncated', 'الكود ناقص'); const b = signed[i++]; v += (b & 0x7f) * Math.pow(2, shift); if (!(b & 0x80)) break; shift += 7; }
    return v >>> 0;
  };
  const until = varint(), grace = varint();
  const limits: Record<string, number | null> = {};
  for (const k of LIMIT_ORDER) { const v = varint(); limits[k] = v === INF ? null : v; }

  // the signature covers the bytes, never the dashes — so pasting it without them changes nothing
  const input = Buffer.concat([Buffer.from('UCA1'), signed]);
  const keys = await ccKeys().catch(() => ({} as Record<string, string>));
  if (!Object.keys(keys).length)
    throw new ApiError(400, 'no_keys', 'This copy holds no UPLINK public key to check the code against',
      'النسخة دي مالهاش مفتاح تحقق — لازم تتوصل بمركز التحكم مرة واحدة على الأقل، أو المفتاح يتحط وقت التركيب');

  let kid: string | null = null;
  for (const [k, pem] of Object.entries(keys)) {
    // one byte of the kid travels in the code, so only the keys that could have signed it are tried
    if (createHash('sha256').update(k).digest()[0] !== kidByte) continue;
    try { if (edVerify(null, input, createPublicKey(pem), signature)) { kid = k; break; } } catch { /* next key */ }
  }
  if (!kid) throw new ApiError(400, 'bad_signature', 'The signature does not match', 'الكود مش موقّع من UPLINK — تأكد إنك كتبته صح');

  const mine = (await machineDigest()).toString('hex');
  if (fp !== mine)
    throw new ApiError(400, 'wrong_machine', 'This code was issued for another machine',
      'الكود ده اتعمل لجهاز تاني — اطلب كود لجهازك ده');

  if (opts.requireNonce !== false) {
    const row = await pone<any>(`SELECT value FROM platform_settings WHERE key='offline_challenge'`);
    if (row?.value?.nonce && row.value.nonce !== nonce)
      throw new ApiError(400, 'stale_code', 'This code answers an older request',
        'الكود ده رد على طلب قديم — اعرض كود الجهاز تاني واطلب رد جديد');
  }

  return { lic, fp, nonce, until: until ? new Date(EPOCH + until * 86400000) : null,
    grace, stop: !!(flags & FLAG_STOP), limits, kid };
}
