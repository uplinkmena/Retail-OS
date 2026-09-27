-- UPLINK Retail OS — M12: a door for somebody else's program.
--
-- A key is a principal with no roles and no person behind it. It gets a row in the shop's own tables and
-- RLS like everything else, with one exception written down here: **the hash index is global**, because the
-- lookup happens before any tenant is known — the same reason `purchase_orders.portal_token_hash` is unique
-- across the whole system rather than per shop.
--
-- What is deliberately NOT here: a log row per request. That grows faster than sales and needs a retention
-- number nobody has typed. Writes are already in the shop's hash-chained `audit_log` under the key's name,
-- and `last_used_at` answers the only question anybody actually asks of a key.

CREATE TABLE api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  -- only the hash is kept; the key itself is shown once, to one person, and never again
  key_hash text NOT NULL,
  key_hint text NOT NULL,
  scopes text[] NOT NULL DEFAULT '{}',
  -- whose name the work is written under, and whose leaving switches the key off. Attribution, never
  -- authority: what the key may do is its scopes and nothing else.
  acts_as_user_id uuid NOT NULL,
  branch_id uuid,
  expires_at timestamptz,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  -- written at most once every few minutes on purpose: a write per request would make every read a write
  last_used_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoked_by uuid,
  revoke_reason text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, acts_as_user_id) REFERENCES users (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id)
);
CREATE UNIQUE INDEX api_keys_hash_uq ON api_keys (key_hash);   -- global on purpose: see the header
CREATE INDEX api_keys_tenant ON api_keys (tenant_id, created_at DESC);
SELECT enable_tenant_rls('api_keys');

-- A receipt for a write that already happened, so a retry gets the first answer instead of doing it twice.
-- Not append-only, and the reason is in the sweep: a receipt has a stated shelf life and something has to be
-- able to delete it. Nothing ever UPDATEs a row — the unique index is what makes a race safe, exactly as
-- `offline_actions` does with (tenant_id, client_id).
CREATE TABLE api_idempotency (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  api_key_id uuid NOT NULL,
  key text NOT NULL,
  method text NOT NULL,
  path text NOT NULL,
  request_sha text NOT NULL,
  status integer NOT NULL,
  response jsonb NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, api_key_id, key),
  FOREIGN KEY (tenant_id, api_key_id) REFERENCES api_keys (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX api_idempotency_at ON api_idempotency (at);
SELECT enable_tenant_rls('api_idempotency');
