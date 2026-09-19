-- UPLINK Retail OS — M2 catalogue: units, categories, brands, tax rates, products & services, variants (the sellable
-- item), packaging units, barcodes, product photos, price history, and the platform-wide UPLINK barcode catalogue.
-- Every sellable thing is a variant: a simple product has exactly one (is_default), so stock (M3) and sales (M4)
-- always point at product_variants.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

/* per-store counters (SKU now, invoice numbers later); incremented atomically with UPDATE … RETURNING */
CREATE TABLE tenant_counters (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  key text NOT NULL,
  value bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, key)
);
SELECT enable_tenant_rls('tenant_counters');

CREATE TABLE units (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  name_en text,
  symbol text,
  kind text NOT NULL DEFAULT 'count' CHECK (kind IN ('count', 'weight', 'volume', 'length', 'time', 'service')),
  allows_decimal boolean NOT NULL DEFAULT false,   -- kg, liter, meter: 0.450 is a valid quantity
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  sort integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX units_code_uq ON units (tenant_id, lower(code));
SELECT enable_tenant_rls('units');

CREATE TABLE categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  parent_id uuid,
  name text NOT NULL,
  name_en text,
  sort integer NOT NULL DEFAULT 0,
  image_media_id uuid REFERENCES media_assets(id),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, parent_id) REFERENCES categories (tenant_id, id)
);
CREATE UNIQUE INDEX categories_name_uq ON categories (tenant_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));
CREATE TRIGGER categories_touch BEFORE UPDATE ON categories FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('categories');

CREATE TABLE brands (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  name_en text,
  logo_media_id uuid REFERENCES media_assets(id),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX brands_name_uq ON brands (tenant_id, lower(name));
SELECT enable_tenant_rls('brands');

CREATE TABLE tax_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  rate numeric(5,2) NOT NULL CHECK (rate >= 0 AND rate <= 100),
  is_default boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX tax_rates_one_default ON tax_rates (tenant_id) WHERE is_default;
SELECT enable_tenant_rls('tax_rates');

/* ---------- products & services ---------- */
CREATE TABLE products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'product' CHECK (kind IN ('product', 'service')),
  name text NOT NULL,
  name_en text,
  description text,
  sku text,
  category_id uuid,
  brand_id uuid,
  base_unit_id uuid NOT NULL,
  tax_rate_id uuid,
  track_inventory boolean NOT NULL DEFAULT true,
  sold_by_weight boolean NOT NULL DEFAULT false,
  scale_plu text,                                   -- code the shop scale prints inside weighed-item barcodes
  track_expiry boolean NOT NULL DEFAULT false,
  serial_kind text NOT NULL DEFAULT 'none' CHECK (serial_kind IN ('none', 'serial', 'imei')),
  warranty_months integer CHECK (warranty_months >= 0 AND warranty_months <= 240),
  duration_minutes integer CHECK (duration_minutes > 0 AND duration_minutes <= 1440),
  variant_options jsonb NOT NULL DEFAULT '[]'::jsonb,  -- [{name:'المقاس', values:['S','M']}]
  attributes jsonb NOT NULL DEFAULT '{}'::jsonb,       -- store-defined custom fields
  image_media_id uuid REFERENCES media_assets(id),     -- primary photo, shown everywhere in the store
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'draft', 'archived')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, category_id) REFERENCES categories (tenant_id, id),
  FOREIGN KEY (tenant_id, brand_id) REFERENCES brands (tenant_id, id),
  FOREIGN KEY (tenant_id, base_unit_id) REFERENCES units (tenant_id, id),
  FOREIGN KEY (tenant_id, tax_rate_id) REFERENCES tax_rates (tenant_id, id)
);
CREATE UNIQUE INDEX products_sku_uq ON products (tenant_id, lower(sku)) WHERE sku IS NOT NULL AND status <> 'archived';
CREATE UNIQUE INDEX products_plu_uq ON products (tenant_id, scale_plu) WHERE scale_plu IS NOT NULL AND status <> 'archived';
CREATE INDEX products_tenant_status ON products (tenant_id, status, kind);
CREATE INDEX products_tenant_category ON products (tenant_id, category_id);
CREATE INDEX products_name_trgm ON products USING gin (lower(name) gin_trgm_ops);
CREATE TRIGGER products_touch BEFORE UPDATE ON products FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('products');

CREATE TABLE product_variants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  product_id uuid NOT NULL,
  name text,                                        -- "أحمر / L"; NULL for the default variant of a simple product
  options jsonb NOT NULL DEFAULT '{}'::jsonb,        -- {"اللون":"أحمر","المقاس":"L"}
  sku text,
  price numeric(14,2) NOT NULL DEFAULT 0 CHECK (price >= 0),
  cost numeric(14,4) CHECK (cost >= 0),
  wholesale_price numeric(14,2) CHECK (wholesale_price >= 0),
  image_media_id uuid REFERENCES media_assets(id),
  is_default boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  sort integer NOT NULL DEFAULT 0,
  price_changed_at timestamptz,
  label_printed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX product_variants_product ON product_variants (tenant_id, product_id);
CREATE UNIQUE INDEX product_variants_sku_uq ON product_variants (tenant_id, lower(sku)) WHERE sku IS NOT NULL AND status = 'active';
CREATE UNIQUE INDEX product_variants_one_default ON product_variants (tenant_id, product_id) WHERE is_default;
CREATE TRIGGER product_variants_touch BEFORE UPDATE ON product_variants FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('product_variants');

/* packaging / alternative units: 1 carton = 24 pieces, 1 gram = 0.001 kg */
CREATE TABLE product_units (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  product_id uuid NOT NULL,
  unit_id uuid NOT NULL,
  factor numeric(14,6) NOT NULL CHECK (factor > 0),    -- how many base units one of these holds
  price numeric(14,2) CHECK (price >= 0),              -- selling price for the pack (NULL = factor × base price)
  for_sale boolean NOT NULL DEFAULT true,
  for_purchase boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, id),
  UNIQUE (product_id, unit_id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, unit_id) REFERENCES units (tenant_id, id)
);
SELECT enable_tenant_rls('product_units');

CREATE TABLE barcodes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  variant_id uuid NOT NULL,
  product_unit_id uuid,                                -- set when the code is printed on a pack (carton barcode)
  code text NOT NULL,
  kind text NOT NULL DEFAULT 'gtin' CHECK (kind IN ('gtin', 'internal', 'other')),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, variant_id) REFERENCES product_variants (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, product_unit_id) REFERENCES product_units (tenant_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX barcodes_code_uq ON barcodes (tenant_id, code);
CREATE INDEX barcodes_variant ON barcodes (tenant_id, variant_id);
SELECT enable_tenant_rls('barcodes');

/* product photos: one upload serves POS, customer app, search and reports of the same store */
CREATE TABLE product_media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  product_id uuid NOT NULL,
  variant_id uuid,
  media_id uuid NOT NULL REFERENCES media_assets(id),
  source text NOT NULL DEFAULT 'upload' CHECK (source IN ('upload', 'global')),
  sort integer NOT NULL DEFAULT 0,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (product_id, media_id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, variant_id) REFERENCES product_variants (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX product_media_product ON product_media (tenant_id, product_id, sort);
SELECT enable_tenant_rls('product_media');

CREATE TABLE price_changes (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL,
  variant_id uuid NOT NULL,
  field text NOT NULL CHECK (field IN ('price', 'cost', 'wholesale_price')),
  old_value numeric(14,4),
  new_value numeric(14,4),
  changed_by uuid,
  at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, variant_id) REFERENCES product_variants (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX price_changes_variant ON price_changes (tenant_id, variant_id, at DESC);
SELECT enable_tenant_rls('price_changes');

/* ---------- UPLINK global barcode catalogue (platform-level; shares NAME + PHOTO only, never price or stock) ---------- */
CREATE TABLE global_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  barcode text NOT NULL UNIQUE,
  name text NOT NULL,
  name_en text,
  brand_name text,
  image_media_id uuid REFERENCES media_assets(id),    -- a tenant_id NULL (global) media row
  status text NOT NULL DEFAULT 'approved' CHECK (status IN ('approved', 'hidden')),
  stores_using integer NOT NULL DEFAULT 0,
  approved_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER global_products_touch BEFORE UPDATE ON global_products FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

/* every photo/name a store offers to the catalogue waits here for UPLINK review (the contributing store stays private) */
CREATE TABLE global_contributions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  barcode text NOT NULL,
  name text NOT NULL,
  brand_name text,
  media_id uuid REFERENCES media_assets(id),          -- global (tenant_id NULL) copy, status pending until approved
  tenant_id uuid REFERENCES tenants(id) ON DELETE SET NULL,
  product_id uuid,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'superseded')),
  reason text,
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX global_contributions_status ON global_contributions (status, created_at DESC);
CREATE UNIQUE INDEX global_contributions_open ON global_contributions (barcode, tenant_id) WHERE status = 'pending';

CREATE TABLE platform_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO platform_settings(key, value) VALUES ('global_catalog', '{"auto_approve": false}') ON CONFLICT DO NOTHING;
