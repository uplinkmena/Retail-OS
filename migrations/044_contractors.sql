-- UPLINKO Retail OS — M35 building materials and timber: contractors and their sites, quotes, trips to the site, and the
-- timber yard's cutting lists. docs/CONTRACTORS.md
--
-- A contractor (or a carpenter) buys on account for several sites; every invoice can name the site, so the statement says
-- what went where. A quote is priced, printed, sent, and turned into the invoice at the price it promised. A trip takes
-- the goods to the site in a truck, with its driver, and comes back with who received them. The timber yard cuts sheets
-- to size: a cutting list says how many sheets and how many cuts, and draws the layout for the saw.

CREATE TABLE ct_sites (                                -- «عمارة المعادي — شارع 9»: where a contractor's goods go
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL,
  name text NOT NULL,
  address text,
  map_url text,
  contact_name text,                                   -- the foreman on the site
  contact_phone text,
  notes text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id)
);
SELECT enable_tenant_rls('ct_sites');
CREATE INDEX ct_sites_customer ON ct_sites (tenant_id, customer_id, status);

CREATE TABLE ct_quotes (                               -- عرض سعر: priced now, honoured until valid_until
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                  -- Q-00042
  branch_id uuid,
  customer_id uuid,
  customer_label text NOT NULL,
  phone text,
  site_id uuid,
  lines jsonb NOT NULL DEFAULT '[]',                   -- [{variant_id, name, pack_id, pack_name, factor, qty, unit_label, unit_price, amount, spec}]
  subtotal numeric(14,2) NOT NULL DEFAULT 0,
  discount numeric(14,2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  delivery_fee numeric(14,2) NOT NULL DEFAULT 0 CHECK (delivery_fee >= 0),
  total numeric(14,2) NOT NULL DEFAULT 0 CHECK (total >= 0),
  valid_until date,
  notes text,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'converted', 'cancelled')),
  sale_id uuid,
  sent_at timestamptz,
  converted_at timestamptz,
  created_by uuid,
  by_label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);
SELECT enable_tenant_rls('ct_quotes');
CREATE INDEX ct_quotes_status ON ct_quotes (tenant_id, status, created_at DESC);

CREATE TABLE ct_sale_sites (                           -- which site an invoice went to
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  sale_id uuid NOT NULL,
  site_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, sale_id),
  FOREIGN KEY (tenant_id, site_id) REFERENCES ct_sites (tenant_id, id)
);
SELECT enable_tenant_rls('ct_sale_sites');
CREATE INDEX ct_sale_sites_site ON ct_sale_sites (tenant_id, site_id);

CREATE TABLE ct_trips (                                -- نقلة: the goods on a truck to a site
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                  -- TR-00042
  branch_id uuid,
  customer_id uuid,
  customer_label text NOT NULL,
  site_id uuid,
  address text,
  sale_id uuid,
  quote_id uuid,
  items jsonb NOT NULL DEFAULT '[]',                   -- [{name, qty, unit}]
  vehicle text,                                        -- «نقل نص — 1234 أ ب ج»
  driver text,
  driver_phone text,
  fee numeric(14,2) NOT NULL DEFAULT 0 CHECK (fee >= 0),
  scheduled_at timestamptz,
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'on_way', 'delivered', 'cancelled')),
  left_at timestamptz,
  delivered_at timestamptz,
  received_by text,
  notes text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);
SELECT enable_tenant_rls('ct_trips');
CREATE INDEX ct_trips_day ON ct_trips (tenant_id, status, scheduled_at);

CREATE TABLE tm_cut_lists (                            -- قايمة تقطيع: pieces cut from sheets, laid out for the saw
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                  -- CUT-00042
  customer_id uuid,
  customer_label text NOT NULL,
  phone text,
  sheet_variant_id uuid,                               -- the sheet it is cut from (MDF 18 مم)
  sheet_name text NOT NULL,
  sheet_w numeric(8,1) NOT NULL CHECK (sheet_w > 0),   -- cm
  sheet_h numeric(8,1) NOT NULL CHECK (sheet_h > 0),
  kerf numeric(4,2) NOT NULL DEFAULT 0.4,              -- the saw's cut, cm
  pieces jsonb NOT NULL,                               -- [{label, w, h, qty}]
  layout jsonb NOT NULL,                               -- [{sheet, placed:[{label, x, y, w, h, rot}]}]
  sheets integer NOT NULL,
  cuts integer NOT NULL,
  used_pct numeric(5,1) NOT NULL,
  cut_price numeric(14,2) NOT NULL DEFAULT 0,
  quote_id uuid,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'cut', 'cancelled')),
  notes text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);
SELECT enable_tenant_rls('tm_cut_lists');
