-- UPLINKO Retail OS — used goods with books of their own (المستعمل). docs/USED_GOODS.md
--
-- A second business inside the same shop: used phones (and tablets, laptops…) bought from people and sold on. Everything it does
-- is written here and only here: its devices are not shop stock, its invoices are not till sales, its cash box is not the drawer,
-- and its people (sellers and buyers) are its own list, never the shop's customers: a seller of a used phone is not added to the
-- shop's customers, its marketing or its credit book. The one door between the two businesses is an explicit transfer of cash
-- between this box and a shop drawer, which a person asks for by name and which is written on both sides.
--
-- Nothing is ever deleted or overwritten: a device's costs and status changes are rows of their own, a cancelled invoice keeps its
-- rows and gets reversal rows beside it, and the box's balance is the sum of its movements.

CREATE TABLE ug_accounts (                             -- the used-goods business's own people, and what they and it owe each other
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  phone text,                                          -- one phone, one person, in this list
  national_id text,                                    -- for a seller, where the shop keeps it
  balance numeric(14,2) NOT NULL DEFAULT 0,            -- + they owe us (a buyer who has not paid it all), − we owe them (a seller)
  note text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
SELECT enable_tenant_rls('ug_accounts');
CREATE UNIQUE INDEX ug_accounts_phone_uq ON ug_accounts (tenant_id, phone) WHERE phone IS NOT NULL;
CREATE INDEX ug_accounts_name ON ug_accounts USING gin (lower(name) gin_trgm_ops);

CREATE TABLE ug_purchases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                  -- UGP-000001
  branch_id uuid NOT NULL,
  account_id uuid NOT NULL,
  seller_name text NOT NULL,
  seller_phone text,
  total numeric(14,2) NOT NULL CHECK (total > 0),
  paid numeric(14,2) NOT NULL DEFAULT 0 CHECK (paid >= 0),
  method text NOT NULL DEFAULT 'cash' CHECK (method IN ('cash', 'transfer', 'card', 'wallet')),
  status text NOT NULL DEFAULT 'done' CHECK (status IN ('done', 'cancelled')),
  note text,
  cancel_reason text,
  cancelled_at timestamptz,
  cancelled_by text,
  created_by uuid,
  by_label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (paid <= total),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, account_id) REFERENCES ug_accounts (tenant_id, id)
);
SELECT enable_tenant_rls('ug_purchases');
CREATE INDEX ug_purchases_day ON ug_purchases (tenant_id, created_at DESC);

CREATE TABLE ug_devices (                              -- one row per physical device, from the day it was bought to the day it left
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                  -- UG-000001: the internal barcode on its label
  branch_id uuid NOT NULL,                             -- where it is
  category text NOT NULL DEFAULT 'phone' CHECK (category IN ('phone', 'tablet', 'laptop', 'watch', 'console', 'other')),
  brand text NOT NULL,
  model text NOT NULL,
  details text,                                        -- storage, colour, RAM…
  imei1 text,
  imei2 text,
  serial text,
  grade text NOT NULL DEFAULT 'good' CHECK (grade IN ('excellent', 'very_good', 'good', 'fair', 'damaged', 'parts')),
  status text NOT NULL DEFAULT 'purchased' CHECK (status IN ('purchased', 'inspection', 'maintenance', 'ready', 'reserved', 'sold', 'returned', 'written_off')),
  accessories text,
  note text,
  evaluated numeric(14,2) CHECK (evaluated >= 0),      -- the first estimate before the price was agreed
  cost numeric(14,2) NOT NULL CHECK (cost > 0),        -- what was paid for it: never changed afterwards
  extra_cost numeric(14,2) NOT NULL DEFAULT 0 CHECK (extra_cost >= 0),  -- the sum of its costs in ug_events, kept beside it
  asking numeric(14,2) CHECK (asking >= 0),            -- the price it is offered at
  purchase_id uuid NOT NULL,
  sale_id uuid,
  sold_price numeric(14,2),
  inspection jsonb NOT NULL DEFAULT '{}'::jsonb,       -- the last inspection: {checks: {screen: true…}, battery: 87, result, notes}
  inspected_by text,
  inspected_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, purchase_id) REFERENCES ug_purchases (tenant_id, id)
);
SELECT enable_tenant_rls('ug_devices');
CREATE TRIGGER ug_devices_touch BEFORE UPDATE ON ug_devices FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE INDEX ug_devices_status ON ug_devices (tenant_id, status, created_at DESC);
-- one device in the shop under each number at a time; one that was sold, given back or written off may come back later
CREATE UNIQUE INDEX ug_devices_imei1_uq ON ug_devices (tenant_id, upper(imei1)) WHERE imei1 IS NOT NULL AND status NOT IN ('sold', 'returned', 'written_off');
CREATE UNIQUE INDEX ug_devices_imei2_uq ON ug_devices (tenant_id, upper(imei2)) WHERE imei2 IS NOT NULL AND status NOT IN ('sold', 'returned', 'written_off');
CREATE UNIQUE INDEX ug_devices_serial_uq ON ug_devices (tenant_id, upper(serial)) WHERE serial IS NOT NULL AND status NOT IN ('sold', 'returned', 'written_off');
CREATE INDEX ug_devices_imei1 ON ug_devices (tenant_id, upper(imei1));
CREATE INDEX ug_devices_imei2 ON ug_devices (tenant_id, upper(imei2));
CREATE INDEX ug_devices_serial ON ug_devices (tenant_id, upper(serial));

CREATE TABLE ug_events (                               -- a device's history: every status change, cost, inspection and price
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  device_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('bought', 'status', 'cost', 'inspection', 'price', 'sold', 'returned', 'note')),
  from_status text,
  to_status text,
  amount numeric(14,2),
  cost_kind text CHECK (cost_kind IN ('repair', 'parts', 'accessories', 'cleaning', 'transport', 'other')),
  cash_id uuid,                                        -- the box movement that paid it, when it was paid from the box
  doc_code text,
  note text,
  created_by uuid,
  by_label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, device_id) REFERENCES ug_devices (tenant_id, id)
);
SELECT enable_tenant_rls('ug_events');
CREATE INDEX ug_events_device ON ug_events (tenant_id, device_id, created_at);

CREATE TABLE ug_sales (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                  -- UGS-000001, its own numbers, never the till's
  branch_id uuid NOT NULL,
  account_id uuid,                                     -- a walk-in buyer who paid it all needs none
  customer_name text,
  customer_phone text,
  subtotal numeric(14,2) NOT NULL CHECK (subtotal > 0),
  discount numeric(14,2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  extra numeric(14,2) NOT NULL DEFAULT 0 CHECK (extra >= 0),
  total numeric(14,2) NOT NULL CHECK (total > 0),
  paid numeric(14,2) NOT NULL DEFAULT 0 CHECK (paid >= 0),
  method text NOT NULL DEFAULT 'cash' CHECK (method IN ('cash', 'transfer', 'card', 'wallet')),
  status text NOT NULL DEFAULT 'done' CHECK (status IN ('done', 'cancelled')),
  note text,
  cancel_reason text,
  cancelled_at timestamptz,
  cancelled_by text,
  printed integer NOT NULL DEFAULT 0,                  -- how many times it was printed
  created_by uuid,
  by_label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (paid <= total),
  CHECK (discount <= subtotal),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, account_id) REFERENCES ug_accounts (tenant_id, id)
);
SELECT enable_tenant_rls('ug_sales');
CREATE INDEX ug_sales_day ON ug_sales (tenant_id, created_at DESC);

CREATE TABLE ug_sale_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  sale_id uuid NOT NULL,
  device_id uuid NOT NULL,
  price numeric(14,2) NOT NULL CHECK (price > 0),      -- the price on the line
  net numeric(14,2) NOT NULL CHECK (net >= 0),         -- after its share of the invoice's discount and extra
  cost numeric(14,2) NOT NULL,                         -- the device's whole cost when it was sold (price paid + its costs)
  sort integer NOT NULL DEFAULT 0,
  FOREIGN KEY (tenant_id, sale_id) REFERENCES ug_sales (tenant_id, id),
  FOREIGN KEY (tenant_id, device_id) REFERENCES ug_devices (tenant_id, id)
);
SELECT enable_tenant_rls('ug_sale_lines');
CREATE INDEX ug_sale_lines_sale ON ug_sale_lines (tenant_id, sale_id);
CREATE INDEX ug_sale_lines_device ON ug_sale_lines (tenant_id, device_id);

CREATE TABLE ug_ledger (                               -- each change to an account's balance, with the balance after it
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  account_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('purchase', 'sale', 'collect', 'pay', 'reversal', 'opening')),
  amount numeric(14,2) NOT NULL,                       -- + they owe us more, − less (or we owe them more)
  balance_after numeric(14,2) NOT NULL,
  doc_type text,
  doc_id uuid,
  doc_code text,
  note text,
  created_by uuid,
  by_label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, account_id) REFERENCES ug_accounts (tenant_id, id)
);
SELECT enable_tenant_rls('ug_ledger');
CREATE INDEX ug_ledger_account ON ug_ledger (tenant_id, account_id, created_at);

CREATE TABLE ug_cash (                                 -- the used-goods cash box: its balance is the sum of these
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                  -- UGC-000001
  branch_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('opening', 'purchase', 'sale', 'collect', 'pay', 'cost', 'expense', 'income', 'from_shop', 'to_shop', 'adjust', 'reversal')),
  amount numeric(14,2) NOT NULL CHECK (amount <> 0),   -- + into the box, − out of it
  method text NOT NULL DEFAULT 'cash' CHECK (method IN ('cash', 'transfer', 'card', 'wallet')),
  doc_type text,                                       -- purchase, sale, device, account, closing
  doc_id uuid,
  doc_code text,
  device_id uuid,
  account_id uuid,
  shift_id uuid,                                       -- the shop drawer on the other side of a transfer
  reason text,
  created_by uuid,
  by_label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);
SELECT enable_tenant_rls('ug_cash');
CREATE INDEX ug_cash_day ON ug_cash (tenant_id, branch_id, created_at DESC);

CREATE TABLE ug_closings (                             -- the box counted at the end of a day
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  expected numeric(14,2) NOT NULL,
  counted numeric(14,2) NOT NULL CHECK (counted >= 0),
  diff numeric(14,2) NOT NULL,
  totals jsonb NOT NULL DEFAULT '{}'::jsonb,           -- the day: in, out, by kind
  note text,
  created_by uuid,
  by_label text,
  created_at timestamptz NOT NULL DEFAULT now()
);
SELECT enable_tenant_rls('ug_closings');
CREATE INDEX ug_closings_day ON ug_closings (tenant_id, branch_id, created_at DESC);
