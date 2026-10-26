-- UPLINKO Retail OS — M25 the bakery (المخبز). docs/BAKERY.md.
--
-- What a bakery has that a shop does not: cafés, restaurants and grocers that take the same bread every
-- morning. Each has standing quantities per weekday; each morning that becomes a delivery sheet; delivered, it
-- is an invoice on their account; what comes back unsold the next day is a return against it.

CREATE TABLE supply_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  customer_id uuid NOT NULL,                         -- the account the invoices go on (its credit limit applies)
  route text,                                        -- «خط مدينة نصر»: who the driver visits together
  sort integer NOT NULL DEFAULT 0,
  deliver_at text,                                   -- «07:00»
  discount_pct numeric(5,2) NOT NULL DEFAULT 0 CHECK (discount_pct >= 0 AND discount_pct <= 100),
  takes_returns boolean NOT NULL DEFAULT true,       -- the unsold bread comes back the next day
  notes text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, customer_id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id)
);
SELECT enable_tenant_rls('supply_accounts');

CREATE TABLE supply_lines (                          -- the standing order
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  account_id uuid NOT NULL,
  variant_id uuid NOT NULL,
  qty jsonb NOT NULL DEFAULT '{}',                   -- {"0": 50, "1": 40, …}: by weekday, 0 = Sunday (as PostgreSQL's dow)
  price numeric(14,2),                               -- a contract price; empty = the product's price less the account's discount
  sort integer NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, account_id, variant_id),
  FOREIGN KEY (tenant_id, account_id) REFERENCES supply_accounts (tenant_id, id) ON DELETE CASCADE
);
SELECT enable_tenant_rls('supply_lines');

CREATE TABLE supply_runs (                           -- one account, one morning
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  account_id uuid NOT NULL,
  day date NOT NULL,
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'delivered', 'skipped')),
  lines jsonb NOT NULL DEFAULT '[]',                 -- [{variant_id, name, qty, unit_price, amount}]
  total numeric(14,2) NOT NULL DEFAULT 0,
  sale_id uuid,                                      -- the invoice on their account
  delivered_at timestamptz,
  delivered_by text,
  returned jsonb NOT NULL DEFAULT '[]',              -- what came back unsold
  returned_total numeric(14,2) NOT NULL DEFAULT 0,
  return_sale_id uuid,
  skip_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, account_id, day),
  FOREIGN KEY (tenant_id, account_id) REFERENCES supply_accounts (tenant_id, id)
);
CREATE INDEX supply_runs_day ON supply_runs (tenant_id, day);
CREATE INDEX supply_runs_sale ON supply_runs (tenant_id, sale_id);
SELECT enable_tenant_rls('supply_runs');
