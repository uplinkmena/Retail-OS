-- UPLINK Retail OS — M4 point of sale: customers, registers, shifts and their cash movements, sales with their
-- lines and payments, returns, and the customer credit ledger. A completed sale is the only document that moves
-- money; it moves stock through the same engine M3 built, so the ledger keeps explaining every balance.

/* ---------- customers (the minimum the till needs; the full CRM comes with M7) ---------- */
CREATE TABLE customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  phone text,
  email text,
  address text,
  note text,
  tags text[] NOT NULL DEFAULT '{}',
  credit_limit numeric(14,2) NOT NULL DEFAULT 0 CHECK (credit_limit >= 0),
  balance numeric(14,2) NOT NULL DEFAULT 0,          -- what the customer owes the store (the credit book)
  orders_count integer NOT NULL DEFAULT 0,
  total_spent numeric(14,2) NOT NULL DEFAULT 0,
  last_order_at timestamptz,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'blocked')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX customers_code_uq ON customers (tenant_id, code);
-- one phone, one customer: the till searches by phone and must never find two
CREATE UNIQUE INDEX customers_phone_uq ON customers (tenant_id, phone) WHERE phone IS NOT NULL;
CREATE INDEX customers_name_trgm ON customers USING gin (lower(name) gin_trgm_ops);
CREATE INDEX customers_debtors ON customers (tenant_id) WHERE balance > 0;
CREATE TRIGGER customers_touch BEFORE UPDATE ON customers FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('customers');

/* ---------- registers: one physical till, so two cashiers never share a drawer ---------- */
CREATE TABLE registers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  warehouse_id uuid,                                  -- stock sold here leaves this warehouse (NULL = the branch default)
  code text NOT NULL,
  name text NOT NULL,
  layout text NOT NULL DEFAULT 'auto' CHECK (layout IN ('auto', 'scan', 'grid', 'touch')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, warehouse_id) REFERENCES warehouses (tenant_id, id)
);
CREATE UNIQUE INDEX registers_code_uq ON registers (tenant_id, lower(code));
CREATE INDEX registers_branch ON registers (tenant_id, branch_id);
CREATE TRIGGER registers_touch BEFORE UPDATE ON registers FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('registers');

/* ---------- shifts: money in the drawer between opening and counting it ---------- */
CREATE TABLE shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,
  register_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  user_id uuid NOT NULL,
  opened_at timestamptz NOT NULL DEFAULT now(),
  opening_float numeric(14,2) NOT NULL DEFAULT 0 CHECK (opening_float >= 0),
  closed_at timestamptz,
  closed_by uuid,
  counted_cash numeric(14,2) CHECK (counted_cash >= 0),  -- what the cashier actually counted
  expected_cash numeric(14,2),                           -- float + cash taken − cash refunded + in − out
  variance numeric(14,2),                                -- counted − expected; the number the owner looks at
  sales_count integer NOT NULL DEFAULT 0,
  sales_total numeric(14,2) NOT NULL DEFAULT 0,
  note text,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, register_id) REFERENCES registers (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id)
);
CREATE UNIQUE INDEX shifts_code_uq ON shifts (tenant_id, code);
-- one open shift per register: the drawer cannot belong to two people at once
CREATE UNIQUE INDEX shifts_one_open ON shifts (tenant_id, register_id) WHERE status = 'open';
CREATE INDEX shifts_list ON shifts (tenant_id, opened_at DESC);
CREATE INDEX shifts_user ON shifts (tenant_id, user_id, opened_at DESC);
SELECT enable_tenant_rls('shifts');

CREATE TABLE cash_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  shift_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('in', 'out', 'expense', 'drop')),  -- drop = money taken to the safe
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  reason text NOT NULL,
  actor_id uuid,
  actor_label text,
  at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, shift_id) REFERENCES shifts (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX cash_movements_shift ON cash_movements (tenant_id, shift_id, at);
SELECT enable_tenant_rls('cash_movements');

/* ---------- sales ---------- */
CREATE TABLE sales (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,
  kind text NOT NULL DEFAULT 'sale' CHECK (kind IN ('sale', 'return')),
  original_sale_id uuid,                               -- a return always points at what was sold
  branch_id uuid NOT NULL,
  warehouse_id uuid NOT NULL,
  register_id uuid,
  shift_id uuid,
  customer_id uuid,
  customer_label text,                                 -- what the receipt shows even if the customer is deleted later
  status text NOT NULL DEFAULT 'parked' CHECK (status IN ('parked', 'completed', 'voided')),
  park_label text,                                     -- "الست أم محمد" — how the cashier finds a parked basket again
  lines_count integer NOT NULL DEFAULT 0,
  qty_total numeric(16,4) NOT NULL DEFAULT 0,
  subtotal numeric(14,2) NOT NULL DEFAULT 0,           -- lines before any invoice-level discount, excluding tax
  discount_total numeric(14,2) NOT NULL DEFAULT 0,
  discount_reason text,
  tax_total numeric(14,2) NOT NULL DEFAULT 0,
  total numeric(14,2) NOT NULL DEFAULT 0,
  paid_total numeric(14,2) NOT NULL DEFAULT 0,
  change_given numeric(14,2) NOT NULL DEFAULT 0,
  credit_total numeric(14,2) NOT NULL DEFAULT 0,       -- left on the customer's account
  cost_total numeric(14,4) NOT NULL DEFAULT 0,         -- cost of what left the shelf, for profit
  returned_total numeric(14,2) NOT NULL DEFAULT 0,     -- how much of this sale came back
  note text,
  authorized_by uuid,                                  -- the manager who allowed a discount or price over the limit
  sold_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  voided_by uuid,
  voided_at timestamptz,
  void_reason text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id),
  FOREIGN KEY (tenant_id, warehouse_id) REFERENCES warehouses (tenant_id, id),
  FOREIGN KEY (tenant_id, register_id) REFERENCES registers (tenant_id, id),
  FOREIGN KEY (tenant_id, shift_id) REFERENCES shifts (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id),
  FOREIGN KEY (tenant_id, original_sale_id) REFERENCES sales (tenant_id, id)
);
CREATE UNIQUE INDEX sales_code_uq ON sales (tenant_id, code);
CREATE INDEX sales_list ON sales (tenant_id, completed_at DESC NULLS FIRST, created_at DESC);
CREATE INDEX sales_shift ON sales (tenant_id, shift_id) WHERE status = 'completed';
CREATE INDEX sales_customer ON sales (tenant_id, customer_id, completed_at DESC);
CREATE INDEX sales_parked ON sales (tenant_id, register_id) WHERE status = 'parked';
CREATE INDEX sales_original ON sales (tenant_id, original_sale_id) WHERE original_sale_id IS NOT NULL;
CREATE TRIGGER sales_touch BEFORE UPDATE ON sales FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('sales');

CREATE TABLE sale_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  sale_id uuid NOT NULL,
  variant_id uuid NOT NULL,
  product_id uuid NOT NULL,
  name text NOT NULL,                                  -- snapshot: the receipt must still read the same in a year
  unit_label text,
  qty numeric(16,4) NOT NULL CHECK (qty > 0),
  unit_price numeric(14,2) NOT NULL CHECK (unit_price >= 0),
  list_price numeric(14,2) NOT NULL DEFAULT 0,         -- the catalogue price before any override
  discount_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  tax_rate numeric(5,2) NOT NULL DEFAULT 0,
  tax_amount numeric(14,2) NOT NULL DEFAULT 0,
  total numeric(14,2) NOT NULL,                        -- what the customer pays for this line, tax included
  unit_cost numeric(14,4),
  batch_id uuid,
  serials text[] NOT NULL DEFAULT '{}',
  returned_qty numeric(16,4) NOT NULL DEFAULT 0 CHECK (returned_qty >= 0),
  note text,
  sort integer NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, variant_id) REFERENCES product_variants (tenant_id, id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id)
);
CREATE INDEX sale_lines_sale ON sale_lines (tenant_id, sale_id, sort);
CREATE INDEX sale_lines_variant ON sale_lines (tenant_id, variant_id);
SELECT enable_tenant_rls('sale_lines');

CREATE TABLE sale_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  sale_id uuid NOT NULL,
  shift_id uuid,
  method text NOT NULL CHECK (method IN ('cash', 'card', 'wallet', 'transfer', 'credit')),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  reference text,                                      -- last 4 digits, wallet transaction id, cheque number
  actor_id uuid,
  at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, shift_id) REFERENCES shifts (tenant_id, id)
);
CREATE INDEX sale_payments_sale ON sale_payments (tenant_id, sale_id);
CREATE INDEX sale_payments_shift ON sale_payments (tenant_id, shift_id, method);
SELECT enable_tenant_rls('sale_payments');

/* ---------- the credit book: append-only, like every other ledger here ---------- */
CREATE TABLE customer_ledger (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL CHECK (kind IN ('sale', 'payment', 'refund', 'adjustment', 'opening')),
  amount numeric(14,2) NOT NULL CHECK (amount <> 0),   -- + owes more, − paid off
  balance_after numeric(14,2) NOT NULL,
  method text CHECK (method IN ('cash', 'card', 'wallet', 'transfer')),
  sale_id uuid,
  note text,
  actor_id uuid,
  actor_label text,
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id)
);
CREATE INDEX customer_ledger_customer ON customer_ledger (tenant_id, customer_id, at DESC, id DESC);
CREATE TRIGGER customer_ledger_no_update BEFORE UPDATE OR DELETE ON customer_ledger FOR EACH ROW EXECUTE FUNCTION audit_append_only();
SELECT enable_tenant_rls('customer_ledger');
