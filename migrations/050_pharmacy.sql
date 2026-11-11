-- UPLINKO Retail OS — M36 the pharmacy (صيدلية). docs/PHARMACY.md
--
-- A medicine is an ordinary product (its price, its packs — a box of three strips —, its batches and their expiry dates live
-- where every product's do); ph_drugs adds what makes it a medicine: its active ingredient and strength, so the till finds it
-- by either name and offers what else on the shelf has the same ingredient when it runs out; its form and company; whether it
-- needs a prescription, and whether it is controlled. A prescription is kept with its photo; a chronic one comes back every
-- month with a reminder. A shortage is a customer who asked for something the pharmacy did not have, waiting to be told it came.
-- The controlled register is written once per controlled line sold and never edited.

CREATE TABLE ph_drugs (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id uuid NOT NULL,
  ingredient text,                                     -- «Paracetamol + Caffeine»
  ingredient_key text,                                 -- lower case, parts sorted: «caffeine + paracetamol»
  strength text,                                       -- «500 مجم»
  strength_key text,                                   -- digits only: «500», «5/5»
  form text,                                           -- أقراص، شراب، كريم، أمبول، نقط…
  company text,
  rx boolean NOT NULL DEFAULT false,                   -- sold on a prescription
  controlled boolean NOT NULL DEFAULT false,           -- written in the controlled register
  shelf text,                                          -- where it sits: «درج 4»
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, product_id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id) ON DELETE CASCADE
);
SELECT enable_tenant_rls('ph_drugs');
CREATE INDEX ph_drugs_ingredient ON ph_drugs (tenant_id, ingredient_key) WHERE ingredient_key IS NOT NULL;

CREATE TABLE ph_prescriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                  -- RX-00042
  branch_id uuid,
  customer_id uuid,
  patient_name text NOT NULL,
  phone text,
  doctor text,
  issued_on date,
  items jsonb NOT NULL DEFAULT '[]',                   -- [{variant_id, product_id, name, qty, dose}] what the doctor wrote
  media_id uuid,                                       -- the photo of the paper (private)
  chronic boolean NOT NULL DEFAULT false,              -- dispensed again every refill_days
  refill_days integer CHECK (refill_days BETWEEN 5 AND 180),
  next_refill_on date,
  last_dispensed_on date,
  last_reminded_on date,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dispensed', 'stopped')),
  notes text,
  created_by uuid,
  by_label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id)
);
SELECT enable_tenant_rls('ph_prescriptions');
CREATE INDEX ph_rx_refill ON ph_prescriptions (tenant_id, next_refill_on) WHERE chronic AND status <> 'stopped';

CREATE TABLE ph_dispenses (                            -- each time a prescription was filled, with its invoice
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  prescription_id uuid NOT NULL,
  sale_id uuid NOT NULL,
  dispensed_on date NOT NULL,
  total numeric(14,2) NOT NULL DEFAULT 0,
  by_label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, prescription_id) REFERENCES ph_prescriptions (tenant_id, id) ON DELETE CASCADE
);
SELECT enable_tenant_rls('ph_dispenses');
CREATE INDEX ph_dispenses_rx ON ph_dispenses (tenant_id, prescription_id, dispensed_on DESC);

CREATE TABLE ph_shortages (                            -- «النواقص»: asked for, not on the shelf
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,                                  -- what was asked for, as said
  product_id uuid,                                     -- when it is an item the pharmacy carries
  qty numeric(12,3) NOT NULL DEFAULT 1 CHECK (qty > 0),
  customer_id uuid,
  customer_name text,
  phone text,
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'ordered', 'notified', 'closed')),
  notes text,
  created_by uuid,
  by_label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  ordered_at timestamptz,
  notified_at timestamptz,
  closed_at timestamptz,
  UNIQUE (tenant_id, id)
);
SELECT enable_tenant_rls('ph_shortages');
CREATE INDEX ph_shortages_open ON ph_shortages (tenant_id, status, created_at) WHERE status IN ('waiting', 'ordered');

CREATE TABLE ph_controlled (                           -- «دفتر الأدوية المراقبة»: one line per controlled item sold
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  sale_id uuid NOT NULL,
  sale_code text,
  product_id uuid NOT NULL,
  product_name text NOT NULL,
  qty numeric(12,3) NOT NULL CHECK (qty > 0),
  patient_name text NOT NULL,
  national_id text,
  doctor text,
  rx_ref text,
  notes text,
  created_by uuid,
  by_label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, sale_id, product_id)
);
SELECT enable_tenant_rls('ph_controlled');
CREATE INDEX ph_controlled_day ON ph_controlled (tenant_id, created_at DESC);

-- the photo of a prescription: private, like a payment receipt
ALTER TABLE media_assets DROP CONSTRAINT IF EXISTS media_assets_kind_check;
ALTER TABLE media_assets ADD CONSTRAINT media_assets_kind_check
  CHECK (kind IN ('logo', 'favicon', 'product', 'category', 'avatar', 'document', 'payment_proof', 'order_photo', 'nursery', 'pet', 'job', 'hero', 'rx'));
