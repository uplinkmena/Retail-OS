-- UPLINK Retail OS — M19: the sweets shop (حلواني وهريسة).
--
-- Three things a sweets shop does that a grocery does not:
--   * it sells one thing three ways — a piece, a kilo, a tray — each at its own price. A pack becomes part of
--     the till's own pricing (a line names the pack; the server prices it), not a price the cashier overrides;
--   * it takes special orders days ahead: a cake for Thursday at five, «كل سنة وانت طيب يا مريم» on top,
--     a deposit today and the rest on the day. An order carries a due time, the details, and a deposit that
--     went into the drawer the day it was taken and is spent by the final invoice;
--   * it makes what it sells: a morning's production turns sugar, semolina and butter into ten trays of
--     harissa. Production takes the ingredients off by the recipe and puts the trays on the shelf at what
--     they really cost, with an expiry date from the product's shelf life — so tonight's waste has a price.

-- a pack is sold at its own price and named on the line
ALTER TABLE sale_lines ADD COLUMN pack_id uuid;
ALTER TABLE order_lines ADD COLUMN pack_id uuid;

-- ---------------------------------------------------------------- special orders
ALTER TABLE orders ADD COLUMN kind text NOT NULL DEFAULT 'standard' CHECK (kind IN ('standard', 'custom'));
ALTER TABLE orders ADD COLUMN due_at timestamptz;                     -- when the customer collects or receives it
ALTER TABLE orders ADD COLUMN details jsonb NOT NULL DEFAULT '{}';    -- {writing, servings, flavor, colors, notes, photos: [media ids]}
ALTER TABLE orders ADD COLUMN deposit_paid numeric(14,2) NOT NULL DEFAULT 0 CHECK (deposit_paid >= 0);
ALTER TABLE orders ADD COLUMN reminded_at timestamptz;
CREATE INDEX orders_due ON orders (tenant_id, due_at) WHERE kind = 'custom';

-- the picture a customer shows of the cake they want
ALTER TABLE media_assets DROP CONSTRAINT IF EXISTS media_assets_kind_check;
ALTER TABLE media_assets ADD CONSTRAINT media_assets_kind_check
  CHECK (kind IN ('logo', 'favicon', 'product', 'category', 'avatar', 'document', 'payment_proof', 'order_photo'));

-- ---------------------------------------------------------------- production
ALTER TABLE products ADD COLUMN shelf_life_days integer CHECK (shelf_life_days IS NULL OR shelf_life_days BETWEEN 0 AND 3650);

ALTER TABLE stock_moves DROP CONSTRAINT stock_moves_reason_check;
ALTER TABLE stock_moves ADD CONSTRAINT stock_moves_reason_check CHECK (reason IN ('opening', 'receive', 'found', 'correction', 'damage', 'loss', 'expired', 'consume', 'transfer_out', 'transfer_in', 'count', 'purchase', 'purchase_return', 'sale', 'sale_return', 'repair', 'production'));
ALTER TABLE stock_moves DROP CONSTRAINT stock_moves_doc_type_check;
ALTER TABLE stock_moves ADD CONSTRAINT stock_moves_doc_type_check CHECK (doc_type IN ('adjustment', 'transfer', 'count', 'purchase', 'purchase_return', 'sale', 'repair', 'trade_in', 'production'));

CREATE TABLE production_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,
  branch_id uuid NOT NULL,
  warehouse_id uuid NOT NULL,
  variant_id uuid NOT NULL,
  product_id uuid NOT NULL,
  name text NOT NULL,
  qty numeric(16,4) NOT NULL CHECK (qty > 0),
  unit_cost numeric(14,4) NOT NULL DEFAULT 0,
  total_cost numeric(16,4) NOT NULL DEFAULT 0,
  batch_id uuid,
  expires_on date,
  note text,
  status text NOT NULL DEFAULT 'posted' CHECK (status IN ('posted', 'void')),
  produced_at timestamptz NOT NULL DEFAULT now(),
  produced_by uuid,
  produced_label text,
  void_reason text,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, variant_id) REFERENCES product_variants (tenant_id, id)
);
CREATE INDEX production_runs_day ON production_runs (tenant_id, branch_id, produced_at DESC);
SELECT enable_tenant_rls('production_runs');
