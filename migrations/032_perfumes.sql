-- UPLINKO Retail OS — M26 the perfume shop (العطور والتركيب). docs/PERFUMES.md.
--
-- A mix is made at the counter: a scent's oil, alcohol and a little fixative in a bottle of a chosen size, at a
-- chosen strength. The price comes from the shop's grid (size × strength) and the scent's own surcharge; the
-- oil, alcohol, fixative and bottle leave the stock by the millilitre and the piece, and what they cost is what
-- the invoice line cost — so a mix's profit is known. Every mix a customer bought is kept: «زي آخر مرة».

CREATE TABLE perfume_scents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,                                -- «سوفاج»
  inspired_by text,                                  -- «Dior Sauvage» — what the customer asks for
  family text,                                       -- «خشبي», «فواح», «فريش», «شرقي», «زهري», «حلو»
  gender text NOT NULL DEFAULT 'unisex' CHECK (gender IN ('men', 'women', 'unisex')),
  oil_variant_id uuid,                               -- the oil in stock, by the millilitre
  premium_pct numeric(6,2) NOT NULL DEFAULT 0 CHECK (premium_pct >= 0),   -- a dearer oil costs more in every size
  popular boolean NOT NULL DEFAULT false,
  notes text,
  online boolean NOT NULL DEFAULT true,
  sort integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  UNIQUE (tenant_id, id)
);
SELECT enable_tenant_rls('perfume_scents');

CREATE TABLE perfume_levels (                        -- «عادي 20%», «مركّز 30%», «إكسترا 40%»
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  oil_pct numeric(5,2) NOT NULL CHECK (oil_pct > 0 AND oil_pct <= 100),
  sort integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  UNIQUE (tenant_id, id)
);
SELECT enable_tenant_rls('perfume_levels');

CREATE TABLE perfume_sizes (                         -- «إزازة 50 مل»
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  ml numeric(8,2) NOT NULL CHECK (ml > 0),
  name text NOT NULL,
  bottle_variant_id uuid,                            -- the empty bottle in stock, by the piece
  prices jsonb NOT NULL DEFAULT '{}',                -- {level_id: price}
  sort integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  UNIQUE (tenant_id, id)
);
SELECT enable_tenant_rls('perfume_sizes');

CREATE TABLE perfume_mixes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                -- P-00042
  branch_id uuid,
  customer_id uuid,
  customer_label text,
  phone text,
  status text NOT NULL DEFAULT 'made' CHECK (status IN ('request', 'made', 'cancelled')),
  source text NOT NULL DEFAULT 'counter' CHECK (source IN ('counter', 'online')),
  scent_id uuid NOT NULL,
  scent_name text NOT NULL,
  size_id uuid NOT NULL,
  size_ml numeric(8,2) NOT NULL,
  level_id uuid NOT NULL,
  level_name text NOT NULL,
  oil_ml numeric(8,2) NOT NULL DEFAULT 0,
  alcohol_ml numeric(8,2) NOT NULL DEFAULT 0,
  fixative_ml numeric(8,2) NOT NULL DEFAULT 0,
  refill boolean NOT NULL DEFAULT false,             -- the customer's own bottle: no bottle used, a discount
  price numeric(14,2) NOT NULL DEFAULT 0,
  cost numeric(14,4) NOT NULL DEFAULT 0,
  sale_id uuid,
  notes text,
  made_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, scent_id) REFERENCES perfume_scents (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id)
);
CREATE INDEX perfume_mixes_customer ON perfume_mixes (tenant_id, customer_id, created_at DESC);
CREATE INDEX perfume_mixes_status ON perfume_mixes (tenant_id, status);
SELECT enable_tenant_rls('perfume_mixes');
