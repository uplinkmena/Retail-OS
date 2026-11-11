-- UPLINKO Retail OS — M36 wallets and top-up (المحافظ والشحن). docs/WALLETS.md
--
-- A shop that moves money for people: its Vodafone Cash, e& Cash, Orange Cash and WE Pay lines, its InstaPay account, its Fawry
-- (or Aman, Masary) machine. Each is a wallet with a balance. Each operation — sending money for a customer who paid cash, giving
-- cash to a customer who sent money to the shop, a top-up, a bill — moves the wallet's balance one way and the drawer's cash the
-- other, and earns the shop its fee (and sometimes the provider's commission). The drawer's part is counted in the shift, so the
-- drawer still balances at the end of the day.
--
-- The shop's own phone, the one holding the wallet lines, forwards every message the wallets send it to the inbox below; each
-- one is read (src/modules/wallets/parse.ts) and, when it is clear, becomes an operation by itself.

CREATE TABLE wl_wallets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('vodafone_cash', 'etisalat_cash', 'orange_cash', 'we_pay', 'instapay', 'fawry', 'aman', 'masary', 'bank', 'other')),
  name text NOT NULL,                                  -- «فودافون كاش ١»
  number text,                                         -- the line or the InstaPay address
  balance numeric(14,2) NOT NULL DEFAULT 0,            -- what the shop's records say is in it now
  reported_balance numeric(14,2),                      -- what the provider's last message said
  reported_at timestamptz,
  daily_limit numeric(14,2) CHECK (daily_limit > 0),
  monthly_limit numeric(14,2) CHECK (monthly_limit > 0),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  sort integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
SELECT enable_tenant_rls('wl_wallets');

CREATE TABLE wl_fees (                                 -- what the shop charges, per wallet and operation
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  wallet_id uuid NOT NULL,
  op text NOT NULL CHECK (op IN ('send', 'cash_out', 'topup', 'bill')),
  pct numeric(6,3) NOT NULL DEFAULT 0 CHECK (pct >= 0 AND pct <= 50),
  fixed numeric(10,2) NOT NULL DEFAULT 0 CHECK (fixed >= 0),
  min_fee numeric(10,2) NOT NULL DEFAULT 0 CHECK (min_fee >= 0),
  max_fee numeric(10,2) CHECK (max_fee >= 0),
  provider_pct numeric(6,3) NOT NULL DEFAULT 0 CHECK (provider_pct >= 0 AND provider_pct <= 50),  -- what the provider pays the shop
  UNIQUE (tenant_id, wallet_id, op),
  FOREIGN KEY (tenant_id, wallet_id) REFERENCES wl_wallets (tenant_id, id) ON DELETE CASCADE
);
SELECT enable_tenant_rls('wl_fees');

CREATE TABLE wl_devices (                              -- a phone that forwards the wallets' messages
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  token_hint text NOT NULL,
  wallet_ids uuid[] NOT NULL DEFAULT '{}',             -- the lines in it
  register_id uuid,                                    -- whose drawer its operations count in
  auto boolean NOT NULL DEFAULT true,                  -- a clear message becomes an operation by itself
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  last_seen_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
SELECT enable_tenant_rls('wl_devices');

CREATE TABLE wl_inbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  device_id uuid,
  wallet_id uuid,
  sender text,
  text text NOT NULL,
  sim text,
  received_at timestamptz NOT NULL DEFAULT now(),
  hash text NOT NULL,                                  -- the same message forwarded twice is kept once
  parsed jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'recorded', 'ignored')),
  op_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, hash)
);
SELECT enable_tenant_rls('wl_inbox');
CREATE INDEX wl_inbox_new ON wl_inbox (tenant_id, status, created_at DESC);

CREATE TABLE wl_ops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                  -- WL-00042
  wallet_id uuid NOT NULL,
  op text NOT NULL CHECK (op IN ('send', 'cash_out', 'topup', 'bill', 'receive', 'fund', 'withdraw', 'adjust')),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  fee numeric(12,2) NOT NULL DEFAULT 0 CHECK (fee >= 0),       -- what the customer paid the shop for it
  provider_fee numeric(12,2) NOT NULL DEFAULT 0 CHECK (provider_fee >= 0),  -- what the provider took from the wallet
  commission numeric(12,2) NOT NULL DEFAULT 0 CHECK (commission >= 0),      -- what the provider pays the shop
  balance_effect numeric(14,2) NOT NULL,               -- + into the wallet, − out of it
  cash_effect numeric(14,2) NOT NULL DEFAULT 0,        -- + into the drawer, − out of it
  counterparty text,
  counterparty_name text,
  customer_id uuid,
  reference text,
  note text,
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'message', 'sheet')),
  inbox_id uuid,
  branch_id uuid,
  register_id uuid,
  shift_id uuid,
  status text NOT NULL DEFAULT 'done' CHECK (status IN ('done', 'void')),
  void_reason text,
  voided_at timestamptz,
  created_by uuid,
  by_label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, wallet_id) REFERENCES wl_wallets (tenant_id, id)
);
SELECT enable_tenant_rls('wl_ops');
CREATE INDEX wl_ops_day ON wl_ops (tenant_id, created_at DESC);
CREATE INDEX wl_ops_shift ON wl_ops (tenant_id, shift_id) WHERE status = 'done';
CREATE UNIQUE INDEX wl_ops_ref ON wl_ops (tenant_id, wallet_id, reference) WHERE reference IS NOT NULL AND status = 'done';

CREATE TABLE wl_closings (                             -- the end of a day: each wallet counted against the records
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  day date NOT NULL,
  lines jsonb NOT NULL DEFAULT '[]',                   -- [{wallet_id, name, expected, counted, diff}]
  totals jsonb NOT NULL DEFAULT '{}',
  note text,
  created_by uuid,
  by_label text,
  created_at timestamptz NOT NULL DEFAULT now()
);
SELECT enable_tenant_rls('wl_closings');
CREATE INDEX wl_closings_day ON wl_closings (tenant_id, day DESC);
