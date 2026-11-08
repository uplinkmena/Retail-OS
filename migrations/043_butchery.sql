-- UPLINKO Retail OS — M35 the butcher (جزارة وفراخ وسمك). docs/BUTCHER.md
--
-- A butcher buys a whole carcass (or a batch of birds, or a box of fish), cuts it, and sells the cuts by the kilo. Each cut
-- carries part of what the carcass cost, so the shop knows what a kilo of كندوز really cost and what it earns. Prices change
-- every morning; every change is kept. What does not sell tonight is written off.

CREATE TABLE bt_plans (                                -- how one kind of carcass is cut: «عجل بلدي»، «خروف»، «فراخ بيضا»
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  kind text NOT NULL DEFAULT 'beef' CHECK (kind IN ('beef', 'lamb', 'poultry', 'fish', 'other')),
  lines jsonb NOT NULL DEFAULT '[]',                   -- [{variant_id, pct}]: the cuts it gives and their usual share of the weight
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
SELECT enable_tenant_rls('bt_plans');

CREATE TABLE bt_breakdowns (                           -- one carcass, or one batch, cut into what is sold. Never edited; voided whole.
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                  -- TSH-00042
  branch_id uuid,
  warehouse_id uuid NOT NULL,
  plan_id uuid,
  source text NOT NULL,                                -- «عجل بلدي — المعلم حسن»
  supplier_id uuid,
  input_variant_id uuid,                               -- the carcass, when it was bought into stock first (then its stock is used)
  heads integer NOT NULL DEFAULT 1 CHECK (heads > 0),
  weight numeric(12,3) NOT NULL CHECK (weight > 0),    -- what came in, kg
  cost numeric(14,2) NOT NULL CHECK (cost >= 0),       -- what it cost in all
  outputs jsonb NOT NULL,                              -- [{variant_id, name, weight, price, value, cost, cost_kg}]
  cut_weight numeric(12,3) NOT NULL,                   -- the cuts together
  waste_weight numeric(12,3) NOT NULL,                 -- what came in and is not a cut (blood, trimmings, shrink)
  yield_pct numeric(6,2) NOT NULL,
  value numeric(14,2) NOT NULL,                        -- the cuts at today's prices
  notes text,
  created_by uuid,
  by_label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'posted' CHECK (status IN ('posted', 'void')),
  void_reason text,
  voided_at timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);
SELECT enable_tenant_rls('bt_breakdowns');
CREATE INDEX bt_breakdowns_day ON bt_breakdowns (tenant_id, created_at DESC);

CREATE TABLE bt_prices (                               -- every change to a price of the day: «الكندوز من 420 لـ 440». Never edited.
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  variant_id uuid NOT NULL,
  old_price numeric(14,2),
  new_price numeric(14,2) NOT NULL,
  by_label text,
  at timestamptz NOT NULL DEFAULT now()
);
SELECT enable_tenant_rls('bt_prices');
CREATE INDEX bt_prices_at ON bt_prices (tenant_id, at DESC);
CREATE INDEX bt_prices_variant ON bt_prices (tenant_id, variant_id, at DESC);
CREATE TRIGGER bt_prices_append_only BEFORE UPDATE OR DELETE ON bt_prices FOR EACH ROW EXECUTE FUNCTION audit_append_only();
