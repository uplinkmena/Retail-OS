/**
 * UPLINK signed licence verifier — vendored, unchanged, from UPLINK Control Center `src/sdk/license-verifier.ts`.
 *
 * It is copied rather than imported because that is the whole point of it: a product must be able to check a
 * licence with nothing but this file and node's own crypto, on a machine that may not have seen the Control
 * Center for a week. Do not "improve" it here — if the protocol changes, the Control Center's copy is the
 * original and this one is replaced wholesale, so the two can never drift into disagreeing about what a
 * licence means.
 *
 * Token: ULC1.<base64url(JSON payload)>.<base64url(Ed25519 signature over "ULC1.<payload>")>
 * Keys:  public keys only, by kid, fetched once from GET /api/v1/sys/keys (or /.well-known/uplink-license-keys.json) and cached.
 *
 * The product persists `state` between runs (a small JSON file or a DB row). It carries the highest lease sequence
 * and the latest trusted server time seen, which is how a rolled-back clock or a replayed old token is detected.
 */
import { createPublicKey, verify as edVerify } from 'node:crypto';

export type LicensePayload = {
  v: 1; kid: string; iss: 'uplink-control-center';
  lic: string; ten: string; ext: string | null; sys: string;
  typ: 'trial' | 'monthly' | 'quarterly' | 'semi_annual' | 'annual' | 'lifetime' | 'custom';
  st: 'pending' | 'active' | 'grace' | 'expired' | 'suspended' | 'revoked' | 'cancelled';
  iat: number; nbf: number; exp: number | null;
  grace: number; off: number; rb: 'read_only' | 'restricted' | 'grace' | 'suspend';
  lease: { ttl: number; seq: number; srv: number };
  lim: Record<string, number | null>;
  ent: Record<string, boolean | number | null>;
  ins: string | null;
};
export type VerifierState = { lastSeq: number; lastServerTime: number };
export type Mode = 'full' | 'grace' | 'offline_grace' | 'read_only' | 'restricted' | 'suspended' | 'blocked';
export type VerifyResult = {
  valid: boolean;          // signature, issuer, system and instance all check out
  mode: Mode;              // what the product should allow right now
  reason: string;          // machine-readable, e.g. ok, lease_offline, expired, clock_rollback
  renewBy: number | null;  // unix seconds: renew the lease before this to stay in `full`
  payload: LicensePayload | null;
  state: VerifierState;    // persist this
};

const CLOCK_TOLERANCE = 300; // seconds a device clock may lag behind the last server time before we call it a rollback
const b64u = (s: string) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
const behaviorMode = (rb: LicensePayload['rb']): Mode => (rb === 'suspend' ? 'suspended' : rb === 'grace' ? 'grace' : rb);

export function decodeLicenseToken(token: string): LicensePayload | null {
  const parts = token.trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'ULC1') return null;
  try { return JSON.parse(b64u(parts[1]).toString('utf8')); } catch { return null; }
}

export function verifyLicenseToken(token: string, opts: {
  publicKeys: Record<string, string>;   // kid → SPKI PEM
  system: string;                       // this product's slug; a token for another system is rejected
  instanceId?: string | null;           // when the token was issued for an instance, it must match
  state?: VerifierState;
  now?: number;                         // unix seconds; defaults to the device clock
}): VerifyResult {
  const now = Math.floor(opts.now ?? Date.now() / 1000);
  const state: VerifierState = { lastSeq: opts.state?.lastSeq ?? 0, lastServerTime: opts.state?.lastServerTime ?? 0 };
  const fail = (reason: string, payload: LicensePayload | null = null): VerifyResult => ({ valid: false, mode: 'blocked', reason, renewBy: null, payload, state });

  const parts = token.trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'ULC1') return fail('malformed');
  const payload = decodeLicenseToken(token);
  if (!payload || payload.v !== 1) return fail('malformed');
  const pem = opts.publicKeys[payload.kid];
  if (!pem) return fail('unknown_key', payload);
  let ok = false;
  try { ok = edVerify(null, Buffer.from(`ULC1.${parts[1]}`), createPublicKey(pem), b64u(parts[2])); } catch { ok = false; }
  if (!ok) return fail('bad_signature', payload);
  if (payload.iss !== 'uplink-control-center') return fail('wrong_issuer', payload);
  if (payload.sys !== opts.system) return fail('wrong_system', payload);
  if (payload.ins && opts.instanceId !== undefined && payload.ins !== opts.instanceId) return fail('wrong_instance', payload);

  // anti-replay and anti-rollback: never accept an older lease, never trust a clock earlier than a server time we saw
  if (payload.lease.seq < state.lastSeq) return fail('stale_token', payload);
  const trusted = Math.max(state.lastServerTime, payload.lease.srv);
  if (now + CLOCK_TOLERANCE < trusted) return fail('clock_rollback', payload);
  const t = Math.max(now, trusted); // the clock can only move forward
  state.lastSeq = payload.lease.seq;
  state.lastServerTime = trusted;

  const leaseEnd = payload.lease.srv + payload.lease.ttl;
  const result = (valid: boolean, mode: Mode, reason: string): VerifyResult => ({ valid, mode, reason, renewBy: leaseEnd, payload, state });

  if (payload.st === 'revoked' || payload.st === 'cancelled' || payload.st === 'suspended' || payload.st === 'expired') return result(true, behaviorMode(payload.rb), payload.st);
  if (payload.st === 'pending' || t < payload.nbf) return result(true, 'blocked', 'not_started');
  if (payload.exp !== null) {
    if (t > payload.exp + payload.grace * 86400) return result(true, behaviorMode(payload.rb), 'expired');
  }
  if (t > leaseEnd) {
    if (t > leaseEnd + payload.off * 86400) return result(true, 'restricted', 'lease_expired');
    return result(true, 'offline_grace', 'lease_offline');
  }
  if (payload.exp !== null && t > payload.exp) return result(true, 'grace', 'in_grace');
  return result(true, 'full', 'ok');
}
