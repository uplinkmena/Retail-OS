-- UPLINKO Retail OS — M35 the gaming lounge (بلايستيشن وجيمينج). docs/GAMING.md
--
-- Each console is charged by the hour at the rate of how many play on it (single, double, multi); the rate can change in
-- the middle and each stretch is charged at its own rate. Drinks and snacks go on the console's tab. Closing the session
-- makes one invoice: the time as one line, the orders as theirs (they leave the shelf then).

CREATE TABLE gm_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,                                  -- «PS5 — 1»
  kind text NOT NULL DEFAULT 'ps5',                    -- ps5, ps4, pc, vr, other
  rates jsonb NOT NULL DEFAULT '{"single": 40, "double": 50, "multi": 70}',   -- per hour
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'maintenance', 'archived')),
  sort integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
SELECT enable_tenant_rls('gm_devices');

CREATE TABLE gm_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                  -- GM-00042
  device_id uuid NOT NULL,
  customer_id uuid,
  label text,                                          -- who is playing: «كريم وصحابه»
  mode text NOT NULL DEFAULT 'single' CHECK (mode IN ('single', 'double', 'multi')),
  started_at timestamptz NOT NULL DEFAULT now(),
  ends_at timestamptz,                                 -- a fixed time bought up front (an hour): the board warns when it is up
  closed_at timestamptz,
  segments jsonb NOT NULL DEFAULT '[]',                -- [{mode, rate, from, to}]: each stretch at its own rate
  items jsonb NOT NULL DEFAULT '[]',                   -- [{variant_id, name, qty, unit_price, amount, at}]
  minutes integer,
  time_amount numeric(14,2),
  items_amount numeric(14,2),
  total numeric(14,2),
  sale_id uuid,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'closed', 'cancelled')),
  cancelled_reason text,
  created_by uuid,
  by_label text,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, device_id) REFERENCES gm_devices (tenant_id, id)
);
SELECT enable_tenant_rls('gm_sessions');
-- one running session per console
CREATE UNIQUE INDEX gm_sessions_one_running ON gm_sessions (tenant_id, device_id) WHERE status = 'running';
CREATE INDEX gm_sessions_day ON gm_sessions (tenant_id, started_at DESC);
