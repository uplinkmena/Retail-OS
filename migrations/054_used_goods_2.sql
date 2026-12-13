-- UPLINKO Retail OS — used goods, phase 2 (docs/USED_GOODS.md): the warranty on a device sold, returns (a buyer brings a device
-- back, a device goes back to its seller), expenses by kind, and the stocktake of the used devices with its scans and approval.
-- Nothing here touches the shop's tables, and nothing is deleted: a return is a row beside the sale or the purchase it undoes.

ALTER TABLE ug_sales ADD COLUMN warranty_days integer NOT NULL DEFAULT 0 CHECK (warranty_days BETWEEN 0 AND 730);
ALTER TABLE ug_sale_lines
  ADD COLUMN warranty_until date,                      -- the last day of the warranty, on the store's own calendar
  ADD COLUMN returned_at timestamptz,                  -- the buyer brought this device back
  ADD COLUMN return_id uuid;

CREATE TABLE ug_returns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                  -- UGR-000001
  branch_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('from_buyer', 'to_seller')),
  device_id uuid NOT NULL,
  sale_id uuid,                                        -- from_buyer: the sale it came back from
  purchase_id uuid,                                    -- to_seller: the purchase it goes back against
  account_id uuid,
  amount numeric(14,2) NOT NULL CHECK (amount >= 0),   -- the money back: to the buyer, or from the seller
  settle text NOT NULL CHECK (settle IN ('cash', 'account')),  -- through the box, or on the person's used-goods account
  method text NOT NULL DEFAULT 'cash' CHECK (method IN ('cash', 'transfer', 'card', 'wallet')),
  in_warranty boolean,
  reason text NOT NULL,
  created_by uuid,
  by_label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, device_id) REFERENCES ug_devices (tenant_id, id)
);
SELECT enable_tenant_rls('ug_returns');
CREATE INDEX ug_returns_day ON ug_returns (tenant_id, created_at DESC);

-- an expense says what it was for
ALTER TABLE ug_cash ADD COLUMN category text;
ALTER TABLE ug_cash DROP CONSTRAINT ug_cash_kind_check;
ALTER TABLE ug_cash ADD CONSTRAINT ug_cash_kind_check CHECK (kind IN ('opening', 'purchase', 'sale', 'collect', 'pay', 'cost', 'expense',
  'income', 'from_shop', 'to_shop', 'adjust', 'reversal', 'refund', 'seller_refund'));
ALTER TABLE ug_ledger DROP CONSTRAINT ug_ledger_kind_check;
ALTER TABLE ug_ledger ADD CONSTRAINT ug_ledger_kind_check CHECK (kind IN ('purchase', 'sale', 'collect', 'pay', 'reversal', 'opening', 'return'));
ALTER TABLE ug_events DROP CONSTRAINT ug_events_kind_check;
ALTER TABLE ug_events ADD CONSTRAINT ug_events_kind_check CHECK (kind IN ('bought', 'status', 'cost', 'inspection', 'price', 'sold', 'returned', 'note', 'counted'));

-- the stocktake: the devices the books expect on the shelf when it starts, what was scanned, and what the approval changed
CREATE TABLE ug_counts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                  -- UGT-000001
  branch_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'submitted', 'approved', 'cancelled')),
  note text,
  result jsonb NOT NULL DEFAULT '{}'::jsonb,           -- what the approval did: written off, moved, and their value
  created_by uuid,
  by_label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz,
  submitted_by text,
  approved_at timestamptz,
  approved_by text,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);
SELECT enable_tenant_rls('ug_counts');

CREATE TABLE ug_count_lines (                          -- one row per device the books expected on this branch's shelf
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  count_id uuid NOT NULL,
  device_id uuid NOT NULL,
  found_at timestamptz,
  found_by text,
  UNIQUE (tenant_id, count_id, device_id),
  FOREIGN KEY (tenant_id, count_id) REFERENCES ug_counts (tenant_id, id),
  FOREIGN KEY (tenant_id, device_id) REFERENCES ug_devices (tenant_id, id)
);
SELECT enable_tenant_rls('ug_count_lines');

CREATE TABLE ug_count_scans (                          -- every scan, in order, with what it turned out to be
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  count_id uuid NOT NULL,
  raw text NOT NULL,
  device_id uuid,
  kind text NOT NULL CHECK (kind IN ('found', 'duplicate', 'wrong_branch', 'not_in_shop', 'unknown')),
  created_by uuid,
  by_label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, count_id) REFERENCES ug_counts (tenant_id, id)
);
SELECT enable_tenant_rls('ug_count_scans');
CREATE INDEX ug_count_scans_count ON ug_count_scans (tenant_id, count_id, created_at);
