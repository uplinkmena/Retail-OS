-- UPLINKO Retail OS — M29 the auto parts shop (قطع غيار السيارات). docs/AUTOPARTS.md.
--
-- A part is found by the car it fits (make, model, year) or by a number — the maker's original number or any
-- brand's — and shown beside its alternatives: the same numbers, from other makers and origins, at their prices.
-- A customer's car is kept with its plate, and every invoice it was on. A part the shop does not have is asked
-- for, ordered, and the customer told on WhatsApp when it comes. Mechanics buy at their own price, on account.

CREATE TABLE ap_vehicles (                            -- «هيونداي فيرنا 2007–2020 1.6»
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  make text NOT NULL,
  model text NOT NULL,
  year_from integer NOT NULL CHECK (year_from BETWEEN 1950 AND 2100),
  year_to integer NOT NULL CHECK (year_to BETWEEN 1950 AND 2100),
  engine text,                                         -- «1.6»
  sort integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  UNIQUE (tenant_id, id),
  CHECK (year_to >= year_from)
);
SELECT enable_tenant_rls('ap_vehicles');
CREATE INDEX ap_vehicles_make ON ap_vehicles (tenant_id, make, model);

CREATE TABLE ap_parts (                               -- what a part is, besides its name and price
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  variant_id uuid NOT NULL,
  brand text,                                          -- «Bosch»، «Hi-Q»
  origin text NOT NULL DEFAULT 'other' CHECK (origin IN ('original', 'oem', 'taiwan', 'china', 'turkey', 'korea', 'japan', 'europe', 'other')),
  position text,                                       -- «قدام»، «ورا شمال»
  universal boolean NOT NULL DEFAULT false,            -- fits anything: oil, a bulb, a wiper of a size
  notes text,
  PRIMARY KEY (tenant_id, variant_id),
  FOREIGN KEY (tenant_id, variant_id) REFERENCES product_variants (tenant_id, id) ON DELETE CASCADE
);
SELECT enable_tenant_rls('ap_parts');

CREATE TABLE ap_part_numbers (                        -- the maker's number and every brand's: «04465-0D010»
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  variant_id uuid NOT NULL,
  number text NOT NULL,                                -- as written
  norm text NOT NULL,                                  -- letters and digits only, upper case: what a search matches
  kind text NOT NULL DEFAULT 'oem' CHECK (kind IN ('oem', 'brand')),
  UNIQUE (tenant_id, variant_id, norm),
  FOREIGN KEY (tenant_id, variant_id) REFERENCES product_variants (tenant_id, id) ON DELETE CASCADE
);
SELECT enable_tenant_rls('ap_part_numbers');
CREATE INDEX ap_part_numbers_norm ON ap_part_numbers (tenant_id, norm);

CREATE TABLE ap_fitments (                            -- this part fits that car
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  variant_id uuid NOT NULL,
  vehicle_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, variant_id, vehicle_id),
  FOREIGN KEY (tenant_id, variant_id) REFERENCES product_variants (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, vehicle_id) REFERENCES ap_vehicles (tenant_id, id) ON DELETE CASCADE
);
SELECT enable_tenant_rls('ap_fitments');
CREATE INDEX ap_fitments_vehicle ON ap_fitments (tenant_id, vehicle_id);

CREATE TABLE ap_cars (                                -- a customer's car, with its plate
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL,
  vehicle_id uuid,
  year integer CHECK (year BETWEEN 1950 AND 2100),
  plate_letters text,                                  -- «ر ق ب»
  plate_numbers text,                                  -- «٤٥٦٧»
  chassis text,                                        -- VIN
  color text,
  notes text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id),
  FOREIGN KEY (tenant_id, vehicle_id) REFERENCES ap_vehicles (tenant_id, id) ON DELETE SET NULL
);
SELECT enable_tenant_rls('ap_cars');
CREATE INDEX ap_cars_customer ON ap_cars (tenant_id, customer_id);

CREATE TABLE ap_sale_cars (                           -- the car an invoice was for: the car's history
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  sale_id uuid NOT NULL,
  car_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, sale_id),
  FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, car_id) REFERENCES ap_cars (tenant_id, id) ON DELETE CASCADE
);
SELECT enable_tenant_rls('ap_sale_cars');
CREATE INDEX ap_sale_cars_car ON ap_sale_cars (tenant_id, car_id);

CREATE TABLE ap_requests (                            -- a part asked for that the shelf does not have
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                  -- R-00042
  branch_id uuid,
  customer_id uuid,
  customer_label text NOT NULL,
  phone text,
  car_id uuid,
  vehicle_id uuid,
  vehicle_label text,                                  -- «هيونداي فيرنا 2015» — what was said, even with no car on file
  part_text text NOT NULL,                             -- «تيل فرامل قدام»
  number text,
  variant_id uuid,                                     -- once it is known which item answers it
  qty numeric(10,2) NOT NULL DEFAULT 1 CHECK (qty > 0),
  source text NOT NULL DEFAULT 'counter' CHECK (source IN ('counter', 'online')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'ordered', 'arrived', 'done', 'cancelled')),
  notes text,
  ordered_at timestamptz,
  arrived_at timestamptz,
  notified_at timestamptz,
  done_at timestamptz,
  sale_id uuid,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id)
);
SELECT enable_tenant_rls('ap_requests');
CREATE INDEX ap_requests_open ON ap_requests (tenant_id, status, created_at);
