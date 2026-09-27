import { PoolClient } from 'pg';
import { randomToken, sha256 } from '../../platform/crypto';
import { isScope } from '../../catalog/api-scopes';
import { errors } from '../../platform/errors';
import { row, rows } from '../../platform/db';

/**
 * Minting, listing and revoking keys.
 *
 * One rule runs through all of it: **the key exists outside the caller's hands exactly once.** It is made,
 * shown, and afterwards only its hash and a hint are kept, so a database dump opens no door and no screen
 * can ever show it again. The hint is the house pattern (`rosk_live_…a91f`) — enough to tell two keys apart
 * on a screen, not enough to be one.
 */

const PREFIX = 'rosk_live_';

export type NewKey = { id: string; key: string; hint: string };

export function mint(): { key: string; hash: string; hint: string } {
  const key = PREFIX + randomToken(24);
  return { key, hash: sha256(key), hint: `${PREFIX}…${key.slice(-4)}` };
}

export const keyView = (r: any) => ({
  id: r.id, name: r.name, hint: r.key_hint, scopes: r.scopes || [], branch_id: r.branch_id,
  branch_name: r.branch_name ?? null, acts_as_user_id: r.acts_as_user_id, acts_as_name: r.acts_as_name ?? null,
  expires_at: r.expires_at, status: r.status, last_used_at: r.last_used_at, created_at: r.created_at,
  revoked_at: r.revoked_at, revoke_reason: r.revoke_reason,
});

export const listKeys = (c: PoolClient, tenantId: string) => rows<any>(c, `
  SELECT k.*, b.name AS branch_name, u.name AS acts_as_name
    FROM api_keys k
    LEFT JOIN branches b ON b.id = k.branch_id AND b.tenant_id = k.tenant_id
    LEFT JOIN users u ON u.id = k.acts_as_user_id AND u.tenant_id = k.tenant_id
   WHERE k.tenant_id = $1 ORDER BY k.created_at DESC`, [tenantId]);

export function assertScopes(scopes: string[]): string[] {
  const clean = [...new Set(scopes.map((s) => s.trim()).filter(Boolean))];
  const bad = clean.filter((s) => !isScope(s));
  if (bad.length) throw errors.validation(`Unknown scope: ${bad.join(', ')}`, 'فيه صلاحية مش معروفة في القايمة');
  if (!clean.length) throw errors.validation('A key with no scopes can do nothing', 'المفتاح لازم يكون ليه صلاحية واحدة على الأقل');
  return clean;
}

export async function assertActsAs(c: PoolClient, tenantId: string, userId: string): Promise<void> {
  const u = await row<any>(c, `SELECT status FROM users WHERE id=$1 AND tenant_id=$2 AND deleted_at IS NULL`, [userId, tenantId]);
  if (!u || u.status !== 'active') throw errors.validation('That staff member is not active', 'الموظف ده مش نشط');
}
