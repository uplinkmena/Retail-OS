-- UPLINK Retail OS — M3 inventory: an append-only stock ledger, a balance per (warehouse, variant), adjustments
-- (with optional approval), transfers between locations, stock counts, batches with expiry dates (FEFO) and
-- per-piece serial/IMEI tracking. Stock always belongs to a product_variant inside a warehouse; every change to a
-- balance is written as a stock_moves row in the same transaction, so the ledger always explains the number.

/* ---------- balances ---------- */
CREATE TABLE stock_levels (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  warehouse_id uuid NOT NULL,
  variant_id uuid NOT NULL,
  product_id uuid NOT NULL,
  on_hand numeric(16,4) NOT NULL DEFAULT 0,
  reserved numeric(16,4) NOT NULL DEFAULT 0 CHECK (reserved >= 0),   -- held for a customer/order; not sellable
  incoming numeric(16,4) NOT NULL DEFAULT 0 CHECK (incoming >= 0),   -- sent by another warehouse, not received yet
  avg_cost numeric(14,4) CHECK (avg_cost >= 0),                      -- weighted average cost in this warehouse
  reorder_point numeric(16,4) CHECK (reorder_point >= 0),            -- below this = short
  reorder_qty numeric(16,4) CHECK (reorder_qty > 0),                 -- suggested order quantity
  last_in_at timestamptz,
  last_out_at timestamptz,
  last_counted_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, warehouse_id, variant_id),
  FOREIGN KEY (tenant_id, warehouse_id) REFERENCES warehouses (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, variant_id) REFERENCES product_variants (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX stock_levels_variant ON stock_levels (tenant_id, variant_id);
CREATE INDEX stock_levels_product ON stock_levels (tenant_id, product_id);
CREATE INDEX stock_levels_reorder ON stock_levels (tenant_id, warehouse_id) WHERE reorder_point IS NOT NULL;
CREATE TRIGGER stock_levels_touch BEFORE UPDATE ON stock_levels FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('stock_levels');

/* ---------- the ledger: one row per movement, never updated or deleted ---------- */
CREATE TABLE stock_moves (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  at timestamptz NOT NULL DEFAULT now(),
  warehouse_id uuid NOT NULL,
  variant_id uuid NOT NULL,
  product_id uuid NOT NULL,
  qty numeric(16,4) NOT NULL CHECK (qty <> 0),          -- signed: + into the warehouse, − out of it
  balance_after numeric(16,4) NOT NULL,                 -- on_hand right after this move (running balance)
  unit_cost numeric(14,4) CHECK (unit_cost >= 0),
  value numeric(16,4),                                  -- qty × unit_cost, signed like qty
  reason text NOT NULL CHECK (reason IN ('opening', 'receive', 'found', 'correction', 'damage', 'loss', 'expired', 'consume', 'transfer_out', 'transfer_in', 'count', 'purchase', 'sale', 'sale_return')),
  doc_type text CHECK (doc_type IN ('adjustment', 'transfer', 'count', 'purchase', 'sale')),
  doc_id uuid,
  doc_code text,                                        -- ADJ-000012, TRF-000003 … shown in the ledger
  batch_id uuid,
  serial_id uuid,
  note text,
  actor_id uuid,
  actor_label text
);
CREATE INDEX stock_moves_tenant_at ON stock_moves (tenant_id, at DESC, id DESC);
CREATE INDEX stock_moves_variant ON stock_moves (tenant_id, variant_id, at DESC);
CREATE INDEX stock_moves_warehouse ON stock_moves (tenant_id, warehouse_id, at DESC);
CREATE INDEX stock_moves_doc ON stock_moves (tenant_id, doc_type, doc_id);
CREATE TRIGGER stock_moves_no_update BEFORE UPDATE OR DELETE ON stock_moves FOR EACH ROW EXECUTE FUNCTION audit_append_only();
SELECT enable_tenant_rls('stock_moves');

/* ---------- batches: a lot of one variant in one warehouse, with its expiry date ---------- */
CREATE TABLE stock_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  variant_id uuid NOT NULL,
  product_id uuid NOT NULL,
  warehouse_id uuid NOT NULL,
  batch_no text,
  produced_on date,
  expires_on date,
  qty numeric(16,4) NOT NULL DEFAULT 0 CHECK (qty >= 0),
  unit_cost numeric(14,4) CHECK (unit_cost >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, warehouse_id) REFERENCES warehouses (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, variant_id) REFERENCES product_variants (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id) ON DELETE CASCADE,
  CHECK (batch_no IS NOT NULL OR expires_on IS NOT NULL)
);
-- one row per (variant, warehouse, batch number, expiry): receiving the same lot twice adds to it
CREATE UNIQUE INDEX stock_batches_uq ON stock_batches (tenant_id, warehouse_id, variant_id, coalesce(lower(batch_no), ''), coalesce(expires_on, '9999-12-31'::date));
CREATE INDEX stock_batches_expiry ON stock_batches (tenant_id, expires_on) WHERE qty > 0 AND expires_on IS NOT NULL;
CREATE INDEX stock_batches_variant ON stock_batches (tenant_id, variant_id) WHERE qty > 0;
CREATE TRIGGER stock_batches_touch BEFORE UPDATE ON stock_batches FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('stock_batches');

/* ---------- serials / IMEI: one row per physical piece, followed from receipt to sale ---------- */
CREATE TABLE stock_serials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  variant_id uuid NOT NULL,
  product_id uuid NOT NULL,
  serial text NOT NULL,
  kind text NOT NULL DEFAULT 'serial' CHECK (kind IN ('serial', 'imei')),
  warehouse_id uuid,                                    -- NULL once the piece has left the store (sold/scrapped)
  batch_id uuid,
  status text NOT NULL DEFAULT 'in_stock' CHECK (status IN ('in_stock', 'reserved', 'in_transit', 'sold', 'returned', 'scrapped')),
  unit_cost numeric(14,4) CHECK (unit_cost >= 0),
  note text,
  received_at timestamptz NOT NULL DEFAULT now(),
  sold_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, warehouse_id) REFERENCES warehouses (tenant_id, id),
  FOREIGN KEY (tenant_id, variant_id) REFERENCES product_variants (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, batch_id) REFERENCES stock_batches (tenant_id, id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX stock_serials_uq ON stock_serials (tenant_id, upper(serial));
CREATE INDEX stock_serials_variant ON stock_serials (tenant_id, variant_id, status);
CREATE INDEX stock_serials_warehouse ON stock_serials (tenant_id, warehouse_id, status);
CREATE TRIGGER stock_serials_touch BEFORE UPDATE ON stock_serials FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('stock_serials');

/* ---------- adjustments: receiving, damage, loss, expiry write-off and corrections ---------- */
CREATE TABLE stock_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,
  warehouse_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('opening', 'receive', 'found', 'damage', 'loss', 'expired', 'consume', 'correction')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending', 'posted', 'rejected', 'cancelled')),
  reason text,
  lines_count integer NOT NULL DEFAULT 0,
  total_qty numeric(16,4) NOT NULL DEFAULT 0,
  total_value numeric(16,4) NOT NULL DEFAULT 0,          -- absolute cost value, used for the approval threshold
  approval_required boolean NOT NULL DEFAULT false,
  approved_by uuid,
  approved_at timestamptz,
  decision_note text,
  created_by uuid,
  posted_by uuid,
  posted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, warehouse_id) REFERENCES warehouses (tenant_id, id)
);
CREATE UNIQUE INDEX stock_adjustments_code_uq ON stock_adjustments (tenant_id, code);
CREATE INDEX stock_adjustments_list ON stock_adjustments (tenant_id, status, created_at DESC);
CREATE TRIGGER stock_adjustments_touch BEFORE UPDATE ON stock_adjustments FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('stock_adjustments');

CREATE TABLE stock_adjustment_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  adjustment_id uuid NOT NULL,
  variant_id uuid NOT NULL,
  product_id uuid NOT NULL,
  qty numeric(16,4) NOT NULL CHECK (qty <> 0),           -- signed, must match the direction of the adjustment kind
                                                         -- (several lines may share a variant: two lots, two expiry dates)
  unit_cost numeric(14,4) CHECK (unit_cost >= 0),
  batch_no text,
  produced_on date,
  expires_on date,
  serials text[] NOT NULL DEFAULT '{}',
  note text,
  sort integer NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, adjustment_id) REFERENCES stock_adjustments (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, variant_id) REFERENCES product_variants (tenant_id, id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id)
);
CREATE INDEX stock_adjustment_lines_doc ON stock_adjustment_lines (tenant_id, adjustment_id, sort);
SELECT enable_tenant_rls('stock_adjustment_lines');

/* ---------- transfers: stock leaves one warehouse, travels, then arrives (or part of it does) ---------- */
CREATE TABLE stock_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,
  from_warehouse_id uuid NOT NULL,
  to_warehouse_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'received', 'cancelled')),
  note text,
  lines_count integer NOT NULL DEFAULT 0,
  total_sent numeric(16,4) NOT NULL DEFAULT 0,
  total_received numeric(16,4) NOT NULL DEFAULT 0,
  created_by uuid,
  sent_by uuid,
  sent_at timestamptz,
  received_by uuid,
  received_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (from_warehouse_id <> to_warehouse_id),
  FOREIGN KEY (tenant_id, from_warehouse_id) REFERENCES warehouses (tenant_id, id),
  FOREIGN KEY (tenant_id, to_warehouse_id) REFERENCES warehouses (tenant_id, id)
);
CREATE UNIQUE INDEX stock_transfers_code_uq ON stock_transfers (tenant_id, code);
CREATE INDEX stock_transfers_list ON stock_transfers (tenant_id, status, created_at DESC);
CREATE TRIGGER stock_transfers_touch BEFORE UPDATE ON stock_transfers FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('stock_transfers');

CREATE TABLE stock_transfer_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  transfer_id uuid NOT NULL,
  variant_id uuid NOT NULL,
  product_id uuid NOT NULL,
  qty numeric(16,4) NOT NULL CHECK (qty > 0),            -- requested
  qty_sent numeric(16,4),
  qty_received numeric(16,4) CHECK (qty_received >= 0),
  unit_cost numeric(14,4) CHECK (unit_cost >= 0),        -- cost travels with the goods
  batch_id uuid,
  serials text[] NOT NULL DEFAULT '{}',
  note text,
  sort integer NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, transfer_id) REFERENCES stock_transfers (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, variant_id) REFERENCES product_variants (tenant_id, id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id),
  FOREIGN KEY (tenant_id, batch_id) REFERENCES stock_batches (tenant_id, id) ON DELETE SET NULL
);
CREATE INDEX stock_transfer_lines_doc ON stock_transfer_lines (tenant_id, transfer_id, sort);
SELECT enable_tenant_rls('stock_transfer_lines');

/* ---------- stock counts (الجرد): count the shelf, then post the difference ---------- */
CREATE TABLE stock_counts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,
  warehouse_id uuid NOT NULL,
  name text,
  scope text NOT NULL DEFAULT 'full' CHECK (scope IN ('full', 'category', 'brand', 'selection')),
  scope_id uuid,                                         -- category or brand when the scope is narrowed
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'posted', 'cancelled')),
  lines_count integer NOT NULL DEFAULT 0,
  counted_lines integer NOT NULL DEFAULT 0,
  diff_qty numeric(16,4) NOT NULL DEFAULT 0,
  diff_value numeric(16,4) NOT NULL DEFAULT 0,
  note text,
  created_by uuid,
  posted_by uuid,
  posted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, warehouse_id) REFERENCES warehouses (tenant_id, id)
);
CREATE UNIQUE INDEX stock_counts_code_uq ON stock_counts (tenant_id, code);
CREATE INDEX stock_counts_list ON stock_counts (tenant_id, status, created_at DESC);
-- one open count per warehouse: two people counting the same shelf would fight over the same numbers
CREATE UNIQUE INDEX stock_counts_one_open ON stock_counts (tenant_id, warehouse_id) WHERE status = 'open';
CREATE TRIGGER stock_counts_touch BEFORE UPDATE ON stock_counts FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('stock_counts');

CREATE TABLE stock_count_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  count_id uuid NOT NULL,
  variant_id uuid NOT NULL,
  product_id uuid NOT NULL,
  expected numeric(16,4) NOT NULL DEFAULT 0,             -- on_hand when the count sheet was created
  counted numeric(16,4) CHECK (counted >= 0),            -- NULL until someone counts it
  unit_cost numeric(14,4) CHECK (unit_cost >= 0),
  note text,
  counted_by uuid,
  counted_at timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (count_id, variant_id),
  FOREIGN KEY (tenant_id, count_id) REFERENCES stock_counts (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, variant_id) REFERENCES product_variants (tenant_id, id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id)
);
CREATE INDEX stock_count_lines_doc ON stock_count_lines (tenant_id, count_id);
SELECT enable_tenant_rls('stock_count_lines');

/* ---------- reservations: goods held for a customer, still on the shelf but not sellable ---------- */
CREATE TABLE stock_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  warehouse_id uuid NOT NULL,
  variant_id uuid NOT NULL,
  product_id uuid NOT NULL,
  qty numeric(16,4) NOT NULL CHECK (qty > 0),
  ref_type text NOT NULL DEFAULT 'manual' CHECK (ref_type IN ('manual', 'order', 'repair', 'transfer')),
  ref_id uuid,
  customer_label text,
  note text,
  expires_at timestamptz,
  status text NOT NULL DEFAULT 'held' CHECK (status IN ('held', 'released', 'fulfilled')),
  created_by uuid,
  released_by uuid,
  released_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, warehouse_id) REFERENCES warehouses (tenant_id, id),
  FOREIGN KEY (tenant_id, variant_id) REFERENCES product_variants (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX stock_reservations_open ON stock_reservations (tenant_id, warehouse_id, variant_id) WHERE status = 'held';
CREATE INDEX stock_reservations_list ON stock_reservations (tenant_id, status, created_at DESC);
SELECT enable_tenant_rls('stock_reservations');
