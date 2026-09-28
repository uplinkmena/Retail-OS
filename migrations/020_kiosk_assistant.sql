-- UPLINK Retail OS — M15: a screen the customer serves themselves at, and a colleague you ask in Arabic.
--
-- A kiosk is a device, not a person: it has no staff login and no permissions, only a token minted by the
-- shop and shown once. It may read prices and it may place a pickup order for a customer standing in front
-- of it — and nothing else, because a screen in a public aisle is the most exposed thing the shop owns.
--
-- The assistant answers from the shop's own numbers through the same functions the analytics screen uses,
-- and every question, every tool it called and every answer it gave is written down and never edited: a
-- number somebody acted on has to be traceable to the query that produced it.

ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_channel_check;
ALTER TABLE orders ADD CONSTRAINT orders_channel_check CHECK (channel IN ('online', 'phone', 'chat', 'pos', 'rep', 'kiosk'));

CREATE TABLE kiosk_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  name text NOT NULL,
  mode text NOT NULL DEFAULT 'price_check' CHECK (mode IN ('price_check', 'order')),
  -- only the hash: the token is shown once, typed into the device, and never recoverable from here
  token_hash text NOT NULL,
  token_hint text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  last_seen_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id)
);
CREATE UNIQUE INDEX kiosk_devices_token_uq ON kiosk_devices (token_hash);   -- global: looked up before a tenant is known
SELECT enable_tenant_rls('kiosk_devices');

CREATE TABLE assistant_turns (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id uuid,
  at timestamptz NOT NULL DEFAULT now(),
  question text NOT NULL,
  answer text,
  tools jsonb NOT NULL DEFAULT '[]',          -- [{name, args, rows}] — what was asked of the database, never a secret
  model text,
  input_tokens integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  ms integer,
  error text
);
CREATE INDEX assistant_turns_list ON assistant_turns (tenant_id, at DESC);
CREATE INDEX assistant_turns_day ON assistant_turns (tenant_id, user_id, at);
CREATE TRIGGER assistant_turns_append_only BEFORE UPDATE OR DELETE ON assistant_turns FOR EACH ROW EXECUTE FUNCTION audit_append_only();
SELECT enable_tenant_rls('assistant_turns');
