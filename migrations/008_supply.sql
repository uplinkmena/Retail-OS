-- UPLINK Retail OS — M8 the other side of the counter: the people a shop buys from, the order it sends them,
-- the door they answer it through, the prices it gives its own wholesale customers, the reps who carry those
-- prices to the street, and the offers that come off a basket without a cashier deciding anything.
--
-- Two rules shape this file. What a shop owes a supplier is money, so it gets the same append-only ledger with
-- the balance on every row that the stock book and the credit book already use. And a purchase order is a
-- conversation with someone outside the system, so every turn in it — sent, answered, received — is written
-- down as its own row that nothing can edit afterwards.

/* ---------- who we buy from ---------- */
CREATE TABLE suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  phone text,                                          -- the number a purchase order is sent to
  email text,
  contact_name text,
  address text,
  note text,
  tags text[] NOT NULL DEFAULT '{}',
  terms text NOT NULL DEFAULT 'cash' CHECK (terms IN ('cash', 'credit')),
  credit_days integer NOT NULL DEFAULT 0 CHECK (credit_days >= 0 AND credit_days <= 365),
  credit_limit numeric(14,2) NOT NULL DEFAULT 0 CHECK (credit_limit >= 0),
  balance numeric(14,2) NOT NULL DEFAULT 0,            -- what the store owes the supplier (+) or overpaid (−)
  lead_time_days integer NOT NULL DEFAULT 0 CHECK (lead_time_days >= 0 AND lead_time_days <= 365),
  min_order numeric(14,2) NOT NULL DEFAULT 0 CHECK (min_order >= 0),
  orders_count integer NOT NULL DEFAULT 0,
  total_purchased numeric(14,2) NOT NULL DEFAULT 0,
  last_order_at timestamptz,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX suppliers_code_uq ON suppliers (tenant_id, code);
CREATE INDEX suppliers_name_trgm ON suppliers USING gin (lower(name) gin_trgm_ops);
CREATE INDEX suppliers_owed ON suppliers (tenant_id) WHERE balance <> 0;
CREATE TRIGGER suppliers_touch BEFORE UPDATE ON suppliers FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('suppliers');

/* the supplier's own people — the rep who actually answers the phone */
CREATE TABLE supplier_reps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  supplier_id uuid NOT NULL,
  name text NOT NULL,
  phone text,
  title text,
  note text,
  is_primary boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, supplier_id) REFERENCES suppliers (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX supplier_reps_supplier ON supplier_reps (tenant_id, supplier_id);
CREATE UNIQUE INDEX supplier_reps_one_primary ON supplier_reps (tenant_id, supplier_id) WHERE is_primary;
SELECT enable_tenant_rls('supplier_reps');

/* what each supplier sells us, under their own code and at the price they last charged */
CREATE TABLE supplier_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  supplier_id uuid NOT NULL,
  variant_id uuid NOT NULL,
  product_id uuid NOT NULL,
  supplier_sku text,                                   -- their code for it, printed on their invoice
  cost numeric(14,4) CHECK (cost >= 0),                -- what they charge for one base unit
  pack_size numeric(14,4) NOT NULL DEFAULT 1 CHECK (pack_size > 0),
  lead_time_days integer CHECK (lead_time_days >= 0 AND lead_time_days <= 365),
  is_preferred boolean NOT NULL DEFAULT false,         -- the one "order what is missing" reaches for
  last_cost numeric(14,4),
  last_ordered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, supplier_id) REFERENCES suppliers (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, variant_id) REFERENCES product_variants (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX supplier_products_uq ON supplier_products (tenant_id, supplier_id, variant_id);
CREATE INDEX supplier_products_variant ON supplier_products (tenant_id, variant_id);
-- one preferred supplier per item, so the suggestion is never ambiguous
CREATE UNIQUE INDEX supplier_products_one_preferred ON supplier_products (tenant_id, variant_id) WHERE is_preferred;
CREATE TRIGGER supplier_products_touch BEFORE UPDATE ON supplier_products FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('supplier_products');

/* ---------- what we owe, line by line, for ever ---------- */
CREATE TABLE supplier_ledger (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  supplier_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL CHECK (kind IN ('bill', 'payment', 'return', 'opening', 'adjustment')),
  amount numeric(14,2) NOT NULL CHECK (amount <> 0),   -- + we owe more, − we paid or sent goods back
  balance_after numeric(14,2) NOT NULL,
  method text CHECK (method IN ('cash', 'card', 'wallet', 'transfer', 'cheque')),
  purchase_order_id uuid,
  reference text,                                      -- their invoice number
  note text,
  actor_id uuid,
  actor_label text,
  FOREIGN KEY (tenant_id, supplier_id) REFERENCES suppliers (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX supplier_ledger_supplier ON supplier_ledger (tenant_id, supplier_id, at DESC, id DESC);
CREATE TRIGGER supplier_ledger_no_update BEFORE UPDATE OR DELETE ON supplier_ledger FOR EACH ROW EXECUTE FUNCTION audit_append_only();
SELECT enable_tenant_rls('supplier_ledger');

/* ---------- the order itself ---------- */
CREATE TABLE purchase_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,
  supplier_id uuid NOT NULL,
  branch_id uuid,
  warehouse_id uuid NOT NULL,                          -- where the goods will land
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'sent', 'confirmed', 'declined', 'receiving', 'received', 'closed', 'cancelled')),
  expected_on date,
  note text,                                           -- what the store wrote to the supplier
  supplier_note text,                                  -- what the supplier wrote back
  lines_count integer NOT NULL DEFAULT 0,
  total numeric(14,2) NOT NULL DEFAULT 0 CHECK (total >= 0),          -- what was asked for
  confirmed_total numeric(14,2) NOT NULL DEFAULT 0 CHECK (confirmed_total >= 0),
  received_total numeric(14,2) NOT NULL DEFAULT 0 CHECK (received_total >= 0),
  -- the supplier's door: only the hash lives here, the link that was sent carries the key itself
  portal_token_hash text,
  portal_expires_at timestamptz,
  sent_at timestamptz,
  responded_at timestamptz,
  received_at timestamptz,
  closed_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, supplier_id) REFERENCES suppliers (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id),
  FOREIGN KEY (tenant_id, warehouse_id) REFERENCES warehouses (tenant_id, id)
);
CREATE UNIQUE INDEX purchase_orders_code_uq ON purchase_orders (tenant_id, code);
CREATE INDEX purchase_orders_supplier ON purchase_orders (tenant_id, supplier_id, created_at DESC);
CREATE INDEX purchase_orders_open ON purchase_orders (tenant_id, status) WHERE status IN ('draft', 'sent', 'confirmed', 'receiving');
-- the token is looked up on its own, before any store is known, so it is unique across the whole service
CREATE UNIQUE INDEX purchase_orders_portal_uq ON purchase_orders (portal_token_hash) WHERE portal_token_hash IS NOT NULL;
CREATE TRIGGER purchase_orders_touch BEFORE UPDATE ON purchase_orders FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('purchase_orders');

CREATE TABLE purchase_order_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  purchase_order_id uuid NOT NULL,
  variant_id uuid NOT NULL,
  product_id uuid NOT NULL,
  name text NOT NULL,                                  -- what it was called the day the order was sent
  supplier_sku text,
  qty numeric(14,4) NOT NULL CHECK (qty > 0),
  unit_cost numeric(14,4) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  qty_confirmed numeric(14,4) CHECK (qty_confirmed >= 0),   -- NULL until the supplier answers
  qty_received numeric(14,4) NOT NULL DEFAULT 0 CHECK (qty_received >= 0),
  supplier_note text,
  note text,
  sort integer NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, purchase_order_id) REFERENCES purchase_orders (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, variant_id) REFERENCES product_variants (tenant_id, id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id)
);
CREATE INDEX purchase_order_lines_doc ON purchase_order_lines (tenant_id, purchase_order_id, sort);
CREATE UNIQUE INDEX purchase_order_lines_uq ON purchase_order_lines (tenant_id, purchase_order_id, variant_id);
SELECT enable_tenant_rls('purchase_order_lines');

/* every turn of the conversation, including the ones that came from outside the building */
CREATE TABLE purchase_order_events (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  purchase_order_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL,
  source text NOT NULL DEFAULT 'staff' CHECK (source IN ('staff', 'supplier', 'system')),
  note text,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_id uuid,
  actor_label text,
  ip text,
  FOREIGN KEY (tenant_id, purchase_order_id) REFERENCES purchase_orders (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX purchase_order_events_doc ON purchase_order_events (tenant_id, purchase_order_id, at, id);
CREATE TRIGGER purchase_order_events_no_update BEFORE UPDATE OR DELETE ON purchase_order_events FOR EACH ROW EXECUTE FUNCTION audit_append_only();
SELECT enable_tenant_rls('purchase_order_events');

ALTER TABLE supplier_ledger ADD CONSTRAINT supplier_ledger_po_fk FOREIGN KEY (tenant_id, purchase_order_id) REFERENCES purchase_orders (tenant_id, id);

/* ---------- selling wholesale: a named list of prices, and who is on it ---------- */
CREATE TABLE price_lists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  kind text NOT NULL DEFAULT 'wholesale' CHECK (kind IN ('wholesale', 'special')),
  -- a blanket cut off the retail price for anything the list does not name a price for (NULL = retail price)
  discount_pct numeric(5,2) CHECK (discount_pct >= 0 AND discount_pct <= 100),
  min_order numeric(14,2) NOT NULL DEFAULT 0 CHECK (min_order >= 0),
  note text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX price_lists_code_uq ON price_lists (tenant_id, upper(code));
CREATE TRIGGER price_lists_touch BEFORE UPDATE ON price_lists FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('price_lists');

CREATE TABLE price_list_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  price_list_id uuid NOT NULL,
  variant_id uuid NOT NULL,
  product_id uuid NOT NULL,
  min_qty numeric(14,4) NOT NULL DEFAULT 1 CHECK (min_qty > 0),   -- this price from this quantity up
  price numeric(14,2) NOT NULL CHECK (price >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, price_list_id) REFERENCES price_lists (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, variant_id) REFERENCES product_variants (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX price_list_items_uq ON price_list_items (tenant_id, price_list_id, variant_id, min_qty);
CREATE INDEX price_list_items_list ON price_list_items (tenant_id, price_list_id);
CREATE TRIGGER price_list_items_touch BEFORE UPDATE ON price_list_items FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('price_list_items');

ALTER TABLE customers ADD COLUMN kind text NOT NULL DEFAULT 'retail' CHECK (kind IN ('retail', 'wholesale'));
ALTER TABLE customers ADD COLUMN price_list_id uuid;
ALTER TABLE customers ADD COLUMN rep_id uuid;                      -- the field rep this shop belongs to
ALTER TABLE customers ADD CONSTRAINT customers_price_list_fk FOREIGN KEY (tenant_id, price_list_id) REFERENCES price_lists (tenant_id, id) ON DELETE SET NULL;
ALTER TABLE customers ADD CONSTRAINT customers_rep_fk FOREIGN KEY (tenant_id, rep_id) REFERENCES users (tenant_id, id) ON DELETE SET NULL;
CREATE INDEX customers_rep ON customers (tenant_id, rep_id) WHERE rep_id IS NOT NULL;

/* ---------- the rep's day on the street ---------- */
CREATE TABLE rep_visits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  rep_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  branch_id uuid,
  at timestamptz NOT NULL DEFAULT now(),
  outcome text NOT NULL DEFAULT 'visit' CHECK (outcome IN ('visit', 'order', 'collection', 'no_order')),
  order_id uuid,
  amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (amount >= 0),     -- ordered, or collected
  note text,
  location jsonb,                                                   -- {lat,lng} when the rep chose to share it
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, rep_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES orders (tenant_id, id)
);
CREATE INDEX rep_visits_rep ON rep_visits (tenant_id, rep_id, at DESC);
CREATE INDEX rep_visits_customer ON rep_visits (tenant_id, customer_id, at DESC);
SELECT enable_tenant_rls('rep_visits');

/* ---------- offers that come off a basket on their own ---------- */
CREATE TABLE promotions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('percent', 'amount', 'buy_x_get_y', 'bundle')),
  scope text NOT NULL DEFAULT 'all' CHECK (scope IN ('all', 'category', 'brand', 'product', 'variant')),
  scope_ids uuid[] NOT NULL DEFAULT '{}',
  value numeric(14,2) CHECK (value >= 0),              -- percent off, or an amount off the basket
  buy_qty integer CHECK (buy_qty > 0),
  get_qty integer CHECK (get_qty > 0),
  get_discount_pct numeric(5,2) CHECK (get_discount_pct > 0 AND get_discount_pct <= 100),
  bundle_qty integer CHECK (bundle_qty > 1),
  bundle_price numeric(14,2) CHECK (bundle_price >= 0),
  min_qty numeric(14,4) CHECK (min_qty > 0),
  min_amount numeric(14,2) CHECK (min_amount >= 0),
  starts_at timestamptz,
  ends_at timestamptz,
  days smallint[] NOT NULL DEFAULT '{}',               -- 0=Sunday … 6=Saturday; empty = every day
  time_from time,
  time_to time,
  branch_ids uuid[] NOT NULL DEFAULT '{}',             -- empty = every branch
  channels text[] NOT NULL DEFAULT '{pos,online}',
  tiers text[] NOT NULL DEFAULT '{}',                  -- loyalty tier keys; empty = everybody
  priority integer NOT NULL DEFAULT 100,               -- lower runs first
  exclusive boolean NOT NULL DEFAULT false,            -- what this takes, nothing else may take again
  usage_limit integer CHECK (usage_limit > 0),
  used_count integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
  note text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  -- every kind carries exactly what it needs to be computable; a half-filled offer never reaches a basket
  CHECK (kind <> 'percent' OR (value IS NOT NULL AND value > 0 AND value <= 100)),
  CHECK (kind <> 'amount' OR (value IS NOT NULL AND value > 0)),
  CHECK (kind <> 'buy_x_get_y' OR (buy_qty IS NOT NULL AND get_qty IS NOT NULL)),
  CHECK (kind <> 'bundle' OR (bundle_qty IS NOT NULL AND bundle_price IS NOT NULL)),
  CHECK (scope = 'all' OR cardinality(scope_ids) > 0)
);
CREATE UNIQUE INDEX promotions_code_uq ON promotions (tenant_id, upper(code));
CREATE INDEX promotions_live ON promotions (tenant_id, priority, id) WHERE status = 'active';
CREATE TRIGGER promotions_touch BEFORE UPDATE ON promotions FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('promotions');

CREATE TABLE promotion_redemptions (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  promotion_id uuid NOT NULL,
  customer_id uuid,
  sale_id uuid,
  order_id uuid,
  amount numeric(14,2) NOT NULL CHECK (amount >= 0),
  at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, promotion_id) REFERENCES promotions (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE SET NULL,
  FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES orders (tenant_id, id)
);
CREATE INDEX promotion_redemptions_promo ON promotion_redemptions (tenant_id, promotion_id, at DESC);
SELECT enable_tenant_rls('promotion_redemptions');

/* what an automatic offer took off this invoice, kept next to the coupon and the points it sits beside */
ALTER TABLE sales ADD COLUMN promotions_total numeric(14,2) NOT NULL DEFAULT 0 CHECK (promotions_total >= 0);
ALTER TABLE sales ADD COLUMN price_list_id uuid;
ALTER TABLE sales ADD CONSTRAINT sales_price_list_fk FOREIGN KEY (tenant_id, price_list_id) REFERENCES price_lists (tenant_id, id);
ALTER TABLE orders ADD COLUMN rep_id uuid;
ALTER TABLE orders ADD CONSTRAINT orders_rep_fk FOREIGN KEY (tenant_id, rep_id) REFERENCES users (tenant_id, id) ON DELETE SET NULL;
CREATE INDEX orders_rep ON orders (tenant_id, rep_id, created_at DESC) WHERE rep_id IS NOT NULL;
-- an order written on the street is its own channel, so the day's takings can tell the two apart
ALTER TABLE orders DROP CONSTRAINT orders_channel_check;
ALTER TABLE orders ADD CONSTRAINT orders_channel_check CHECK (channel IN ('online', 'phone', 'chat', 'pos', 'rep'));
