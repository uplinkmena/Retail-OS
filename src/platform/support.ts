import { createHash, randomInt, timingSafeEqual } from 'crypto';
import { pone, pq } from './db';
import { ApiError } from './errors';
import { platformAudit } from './audit';

/**
 * A door the owner opens, that closes by itself.
 *
 * Helping a shop means somebody from UPLINK looking at its console, and the two dishonest ways to arrange
 * that are a permanent account nobody remembers creating and a back door nobody mentions at all. So:
 *
 * - the **owner** opens it, for a number of hours they choose, and nobody else can;
 * - it is one code, shown once, that works once;
 * - what it grants is the `support` role — enough to look, never enough to change what only an owner may;
 * - it closes on its own when the hours run out, and can be closed by hand before that;
 * - closing it disables the account and bumps its session version, so a cookie already issued dies too;
 * - and every one of those moments is in the platform audit log.
 *
 * Getting to the machine at all is the customer's own tunnel, not something this ships. A product that can
 * dial out to us on demand was never really off, and "off" is the property worth keeping.
 */

/** No 0/O/1/I: this gets read down a phone by somebody with a shop to run. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const SUPPORT_EMAIL = 'support@uplink.local';

const hash = (code: string) => createHash('sha256').update(code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')).digest('hex');

function mintCode(): string {
  const out: string[] = [];
  for (let g = 0; g < 4; g++) {
    let s = '';
    for (let i = 0; i < 4; i++) s += ALPHABET[randomInt(ALPHABET.length)];
    out.push(s);
  }
  return out.join('-');
}

export type SupportSession = {
  id: string; note: string | null; hours: number;
  created_at: string; expires_at: string; used_at: string | null; used_ip: string | null; ended_at: string | null;
};

/** Opens the door. The code is returned exactly once, here, and is not recoverable afterwards. */
export async function openSupport(o: { hours: number; note?: string | null; by: string | null; actor: any }): Promise<{ session: SupportSession; code: string }> {
  const hours = Math.max(1, Math.min(72, Math.round(o.hours)));
  const code = mintCode();
  const row = await pone<any>(
    `INSERT INTO support_sessions (code_hash, note, hours, created_by, expires_at)
     VALUES ($1,$2,$3,$4, now() + make_interval(hours => $3)) RETURNING *`,
    [hash(code), o.note?.trim() || null, hours, o.by]);
  await platformAudit({ actor: o.actor, action: 'support.opened', after: { id: row!.id, hours, expires_at: row!.expires_at, note: row!.note } });
  return { session: shape(row), code };
}

const shape = (r: any): SupportSession => ({
  id: r.id, note: r.note, hours: r.hours,
  created_at: r.created_at, expires_at: r.expires_at,
  used_at: r.used_at, used_ip: r.used_ip, ended_at: r.ended_at,
});

export async function listSupport(): Promise<{ sessions: SupportSession[]; active: SupportSession | null }> {
  const rows = await pq<any>(`SELECT * FROM support_sessions ORDER BY created_at DESC LIMIT 30`);
  const active = rows.find((r) => !r.ended_at && new Date(r.expires_at) > new Date());
  return { sessions: rows.map(shape), active: active ? shape(active) : null };
}

/**
 * Trades the code for the account to sign in as. The comparison is on the hash and in constant time, the
 * caller rate-limits by IP, and a code that was already used is simply not found any more.
 */
export async function redeemSupport(code: string, ip: string | null): Promise<{ id: string; sv: number; expires_at: string }> {
  const want = hash(code || '');
  const open = await pq<any>(`SELECT * FROM support_sessions WHERE ended_at IS NULL AND used_at IS NULL AND expires_at > now()`);
  const found = open.find((r) => {
    const a = Buffer.from(r.code_hash, 'hex'); const b = Buffer.from(want, 'hex');
    return a.length === b.length && timingSafeEqual(a, b);
  });
  if (!found) throw new ApiError(401, 'bad_support_code', 'That support code is not open', 'كود الدعم ده مش مفتوح');

  const admin = await ensureSupportAdmin();
  await pq(`UPDATE support_sessions SET used_at=now(), used_ip=$2 WHERE id=$1`, [found.id, ip]);
  await platformAudit({ actor: { type: 'platform', id: admin.id, label: 'uplink:support' }, action: 'support.entered', after: { id: found.id, ip, expires_at: found.expires_at } });
  return { id: admin.id, sv: admin.session_version, expires_at: found.expires_at };
}

/** One account, reused and re-enabled, so the audit log has a single name for "UPLINK support was here". */
async function ensureSupportAdmin(): Promise<{ id: string; session_version: number }> {
  const existing = await pone<any>(`SELECT id, session_version FROM platform_admins WHERE lower(email)=$1`, [SUPPORT_EMAIL]);
  if (existing) {
    // a new visit gets a new session version: whatever cookie the last visit left behind is already dead
    const r = await pone<any>(`UPDATE platform_admins SET status='active', session_version=session_version+1, last_login_at=now()
                               WHERE id=$1 RETURNING id, session_version`, [existing.id]);
    return r!;
  }
  // the password is not a way in: there is no way to set or use it, and the row is disabled between visits
  const r = await pone<any>(
    `INSERT INTO platform_admins (email, name, password_hash, role, status)
     VALUES ($1, 'UPLINKO Support', 'x-no-password-login', 'support', 'active') RETURNING id, session_version`, [SUPPORT_EMAIL]);
  return r!;
}

export async function endSupport(id: string, by: string | null, actor: any): Promise<void> {
  const row = await pone<any>(`UPDATE support_sessions SET ended_at=now(), ended_by=$2 WHERE id=$1 AND ended_at IS NULL RETURNING id`, [id, by]);
  if (!row) throw new ApiError(404, 'not_found', 'No open support session with that id', 'مفيش جلسة دعم مفتوحة بالرقم ده');
  await closeIfNothingOpen();
  await platformAudit({ actor, action: 'support.ended', after: { id } });
}

/** Disables the support account the moment no session is open — by hand, or because the hours ran out. */
export async function closeIfNothingOpen(): Promise<boolean> {
  const open = await pone<any>(`SELECT id FROM support_sessions WHERE ended_at IS NULL AND expires_at > now() LIMIT 1`);
  if (open) return false;
  const r = await pone<any>(`UPDATE platform_admins SET status='disabled', session_version=session_version+1
                             WHERE lower(email)=$1 AND status='active' RETURNING id`, [SUPPORT_EMAIL]);
  return !!r;
}

/** On the clock, because an expiry that only happens when somebody looks is not an expiry. */
export async function supportTick(): Promise<void> {
  try {
    const closed = await closeIfNothingOpen();
    if (closed) await platformAudit({ actor: { type: 'system', id: null, label: 'clock' }, action: 'support.expired' });
  } catch { /* the clock tries again tomorrow */ }
}
