-- UPLINK Retail OS — M6 orders from home: one order engine for every channel, the customer's own addresses and
-- the store's delivery zones, an append-only timeline for every order, and the driver's cash custody.
--
-- An order is a promise, not money. It reserves stock when it is confirmed and releases it if it is cancelled;
-- the moment the goods actually change hands it becomes a sale through the same engine the till uses, so the
-- day's takings, the profit and the customer's history keep having exactly one source.

/* ---------- where the store delivers, and for how much ---------- */
CREATE TABLE delivery_zones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id uuid,                                      -- NULL = every branch delivers here
  name text NOT NULL,
  fee numeric(14,2) NOT NULL DEFAULT 0 CHECK (fee >= 0),
  min_order numeric(14,2) NOT NULL DEFAULT 0 CHECK (min_order >= 0),
  free_over numeric(14,2) CHECK (free_over >= 0),      -- basket above this rides free
  eta_minutes integer CHECK (eta_minutes > 0),
  sort integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX delivery_zones_name_uq ON delivery_zones (tenant_id, lower(name));
CREATE TRIGGER delivery_zones_touch BEFORE UPDATE ON delivery_zones FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('delivery_zones');

/* ---------- the customer's saved addresses ---------- */
CREATE TABLE customer_addresses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL,
  zone_id uuid,
  label text,                                          -- البيت، الشغل
  street text NOT NULL,
  building text,
  floor text,
  flat text,
  landmark text,                                       -- "جنب الصيدلية" — what the driver actually navigates by
  phone text,                                          -- a different number for this address
  location jsonb,                                      -- {lat, lng} when the customer shares it
  is_default boolean NOT NULL DEFAULT false,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, zone_id) REFERENCES delivery_zones (tenant_id, id)
);
CREATE INDEX customer_addresses_customer ON customer_addresses (tenant_id, customer_id) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX customer_addresses_one_default ON customer_addresses (tenant_id, customer_id) WHERE is_default AND deleted_at IS NULL;
CREATE TRIGGER customer_addresses_touch BEFORE UPDATE ON customer_addresses FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('customer_addresses');

/* ---------- the order itself ---------- */
CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                  -- ORD-000001
  branch_id uuid NOT NULL,
  warehouse_id uuid NOT NULL,                          -- what it is reserved from and sold out of
  customer_id uuid,
  customer_label text NOT NULL,                        -- what the kitchen ticket reads even if the customer is deleted
  phone text NOT NULL,
  channel text NOT NULL DEFAULT 'online' CHECK (channel IN ('online', 'phone', 'chat', 'pos')),
  type text NOT NULL CHECK (type IN ('delivery', 'pickup')),
  status text NOT NULL DEFAULT 'placed'
    CHECK (status IN ('placed', 'confirmed', 'preparing', 'ready', 'out_for_delivery', 'completed', 'cancelled')),
  payment_method text NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash', 'card', 'wallet', 'transfer', 'credit')),
  paid boolean NOT NULL DEFAULT false,                 -- money actually taken (always at handover in M6)
  zone_id uuid,
  address jsonb,                                       -- a snapshot: the driver must not be re-routed by a later edit
  pickup_code text,                                    -- four digits the customer reads out at the counter
  arrived_at timestamptz,                              -- the customer pressed «أنا وصلت»
  lines_count integer NOT NULL DEFAULT 0,
  qty_total numeric(16,4) NOT NULL DEFAULT 0,
  subtotal numeric(14,2) NOT NULL DEFAULT 0,
  discount_total numeric(14,2) NOT NULL DEFAULT 0,
  tax_total numeric(14,2) NOT NULL DEFAULT 0,
  delivery_fee numeric(14,2) NOT NULL DEFAULT 0 CHECK (delivery_fee >= 0),
  total numeric(14,2) NOT NULL DEFAULT 0,
  note text,                                           -- what the customer asked for
  staff_note text,                                     -- what the shop wrote to itself
  promised_at timestamptz,                             -- when the shop said it would be there
  confirmed_at timestamptz,
  ready_at timestamptz,
  driver_id uuid,
  assigned_at timestamptz,
  out_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  cancelled_by uuid,
  cancel_reason text,
  sale_id uuid,                                        -- the invoice this became when the goods changed hands
  reorder_of uuid,                                     -- "the same as last time"
  created_by uuid,                                     -- staff, when the order was taken over the phone
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id),
  FOREIGN KEY (tenant_id, warehouse_id) REFERENCES warehouses (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id),
  FOREIGN KEY (tenant_id, zone_id) REFERENCES delivery_zones (tenant_id, id),
  FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id),
  FOREIGN KEY (tenant_id, reorder_of) REFERENCES orders (tenant_id, id),
  -- a delivery has somewhere to go; a pickup has a code to read out
  CHECK (type <> 'delivery' OR address IS NOT NULL),
  CHECK (driver_id IS NULL OR type = 'delivery')
);
CREATE UNIQUE INDEX orders_code_uq ON orders (tenant_id, code);
CREATE INDEX orders_board ON orders (tenant_id, status, created_at DESC);
CREATE INDEX orders_customer ON orders (tenant_id, customer_id, created_at DESC) WHERE customer_id IS NOT NULL;
CREATE INDEX orders_driver ON orders (tenant_id, driver_id, status) WHERE driver_id IS NOT NULL;
CREATE INDEX orders_open ON orders (tenant_id, branch_id) WHERE status NOT IN ('completed', 'cancelled');
CREATE TRIGGER orders_touch BEFORE UPDATE ON orders FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('orders');

CREATE TABLE order_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_id uuid NOT NULL,
  variant_id uuid NOT NULL,
  product_id uuid NOT NULL,
  name text NOT NULL,                                  -- snapshot, like a sale line
  unit_label text,
  qty numeric(16,4) NOT NULL CHECK (qty > 0),
  unit_price numeric(14,2) NOT NULL,
  list_price numeric(14,2),
  discount_amount numeric(14,2) NOT NULL DEFAULT 0,
  tax_rate numeric(6,3) NOT NULL DEFAULT 0,
  tax_amount numeric(14,2) NOT NULL DEFAULT 0,
  total numeric(14,2) NOT NULL DEFAULT 0,
  note text,
  sort integer NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES orders (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, variant_id) REFERENCES product_variants (tenant_id, id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id)
);
CREATE INDEX order_lines_order ON order_lines (tenant_id, order_id, sort);
SELECT enable_tenant_rls('order_lines');

/* ---------- the timeline: who moved this order, when, and why (never edited) ---------- */
CREATE TABLE order_events (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL,
  actor_type text NOT NULL CHECK (actor_type IN ('customer', 'user', 'system')),
  actor_id uuid,
  actor_label text,
  note text,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  FOREIGN KEY (tenant_id, order_id) REFERENCES orders (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX order_events_order ON order_events (tenant_id, order_id, at, id);
CREATE TRIGGER order_events_no_update BEFORE UPDATE OR DELETE ON order_events FOR EACH ROW EXECUTE FUNCTION audit_append_only();
SELECT enable_tenant_rls('order_events');

/* ---------- what the driver is holding for the shop ---------- */
CREATE TABLE driver_cash (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  driver_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL CHECK (kind IN ('collected', 'handed_over', 'adjustment')),
  amount numeric(14,2) NOT NULL CHECK (amount <> 0),   -- + took money in, − gave it back to the shop
  balance_after numeric(14,2) NOT NULL,
  order_id uuid,
  shift_id uuid,                                       -- the drawer the money landed in when he handed it over
  note text,
  actor_id uuid,
  actor_label text,
  FOREIGN KEY (tenant_id, driver_id) REFERENCES users (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES orders (tenant_id, id),
  FOREIGN KEY (tenant_id, shift_id) REFERENCES shifts (tenant_id, id)
);
CREATE INDEX driver_cash_driver ON driver_cash (tenant_id, driver_id, at DESC, id DESC);
CREATE TRIGGER driver_cash_no_update BEFORE UPDATE OR DELETE ON driver_cash FOR EACH ROW EXECUTE FUNCTION audit_append_only();
SELECT enable_tenant_rls('driver_cash');

/* ---------- the invoice knows which order it came from ---------- */
ALTER TABLE sales ADD COLUMN order_id uuid;
ALTER TABLE sales ADD CONSTRAINT sales_order_fk FOREIGN KEY (tenant_id, order_id) REFERENCES orders (tenant_id, id);
CREATE INDEX sales_order ON sales (tenant_id, order_id) WHERE order_id IS NOT NULL;

/* ---------- a customer signs in on their own phone, so their sessions can be cut off on their own ---------- */
ALTER TABLE customers ADD COLUMN session_version integer NOT NULL DEFAULT 1;
ALTER TABLE customers ADD COLUMN last_login_at timestamptz;
