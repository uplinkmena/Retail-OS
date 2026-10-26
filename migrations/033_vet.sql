-- UPLINKO Retail OS — M27 the vet clinic and pet shop (العيادة البيطرية والبيت شوب). docs/VET.md.
--
-- A pet belongs to its owner (a customer). It comes in, takes a place in the day's queue, is seen by the doctor:
-- weight, temperature, the exam, a diagnosis, a prescription, what was done and what was used — and leaves with
-- one invoice, the medicines and vaccines out of the stock. Every vaccine has a next date, and the owner is
-- reminded before it on WhatsApp. A pet can also stay (boarding) for nights at a rate.

-- a pet's photo is the owner's: staff see it, and the owner in their app — never the public /media door
ALTER TABLE media_assets DROP CONSTRAINT IF EXISTS media_assets_kind_check;
ALTER TABLE media_assets ADD CONSTRAINT media_assets_kind_check
  CHECK (kind IN ('logo', 'favicon', 'product', 'category', 'avatar', 'document', 'payment_proof', 'order_photo', 'nursery', 'pet'));

CREATE TABLE vet_pets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                  -- PET-00042
  customer_id uuid NOT NULL,                           -- the owner
  name text NOT NULL,                                  -- «لوسي»
  species text NOT NULL DEFAULT 'cat' CHECK (species IN ('cat', 'dog', 'bird', 'rabbit', 'turtle', 'hamster', 'horse', 'other')),
  breed text,                                          -- «شيرازي», «جيرمن»
  sex text NOT NULL DEFAULT 'unknown' CHECK (sex IN ('male', 'female', 'unknown')),
  birth_date date,                                     -- often a guess: «عنده سنة تقريبًا»
  color text,
  neutered boolean NOT NULL DEFAULT false,
  microchip text,
  alerts text,                                         -- what the doctor must see first: «بيعض»، «حساسية من البنسلين»
  notes text,
  photo_media_id uuid,
  weight_kg numeric(7,3),                              -- the last weight taken
  last_visit_at timestamptz,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deceased', 'archived')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id)
);
SELECT enable_tenant_rls('vet_pets');
CREATE INDEX vet_pets_owner ON vet_pets (tenant_id, customer_id);

CREATE TABLE vet_visits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                  -- V-00042
  branch_id uuid NOT NULL,
  pet_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  appointment_id uuid,                                 -- the booking this arrival was
  kind text NOT NULL DEFAULT 'consult' CHECK (kind IN ('consult', 'vaccine', 'grooming', 'followup', 'surgery', 'emergency')),
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'in_room', 'done', 'cancelled')),
  queue_no integer NOT NULL,                           -- the day's number at the branch
  day date NOT NULL,                                   -- the shop's local day it came in
  arrived_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  vet_id uuid,
  vet_label text,
  complaint text,                                      -- what the owner says
  weight_kg numeric(7,3),
  temp_c numeric(4,1),
  heart_rate integer,
  findings text,                                       -- what the doctor found
  diagnosis text,
  notes text,                                          -- staff only
  rx jsonb NOT NULL DEFAULT '[]',                      -- the prescription: [{name, dose, times, days, notes}]
  items jsonb NOT NULL DEFAULT '[]',                   -- what is billed: [{variant_id, name, qty, unit_price, kind}]
  total numeric(14,2) NOT NULL DEFAULT 0,
  next_visit_on date,
  next_visit_note text,
  followup_sent_at timestamptz,
  ready_sent_at timestamptz,
  sale_id uuid,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, pet_id) REFERENCES vet_pets (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id),
  FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id)
);
SELECT enable_tenant_rls('vet_visits');
CREATE INDEX vet_visits_day ON vet_visits (tenant_id, branch_id, day);
CREATE INDEX vet_visits_pet ON vet_visits (tenant_id, pet_id, arrived_at DESC);
-- one open visit per pet: a second arrival is the same visit, not a new one
CREATE UNIQUE INDEX vet_visits_one_open ON vet_visits (tenant_id, pet_id) WHERE status IN ('waiting', 'in_room');

CREATE TABLE vet_vaccine_types (                      -- «الثلاثي»، «السعار»، «طارد ديدان»
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  kind text NOT NULL DEFAULT 'vaccine' CHECK (kind IN ('vaccine', 'deworm', 'parasite')),
  species text[] NOT NULL DEFAULT '{}',                -- empty = any
  every_days integer NOT NULL DEFAULT 365 CHECK (every_days > 0 AND every_days <= 3650),
  variant_id uuid,                                     -- the vial in stock, billed when given
  sort integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  UNIQUE (tenant_id, id)
);
SELECT enable_tenant_rls('vet_vaccine_types');

CREATE TABLE vet_vaccinations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  pet_id uuid NOT NULL,
  type_id uuid,
  name text NOT NULL,
  kind text NOT NULL DEFAULT 'vaccine' CHECK (kind IN ('vaccine', 'deworm', 'parasite')),
  given_on date NOT NULL,
  next_due_on date,
  visit_id uuid,
  elsewhere boolean NOT NULL DEFAULT false,            -- given at another clinic, written down here
  batch_no text,
  given_by text,
  notes text,
  reminded_at timestamptz,
  status text NOT NULL DEFAULT 'given' CHECK (status IN ('given', 'void')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, pet_id) REFERENCES vet_pets (tenant_id, id)
);
SELECT enable_tenant_rls('vet_vaccinations');
CREATE INDEX vet_vaccinations_pet ON vet_vaccinations (tenant_id, pet_id, given_on DESC);
CREATE INDEX vet_vaccinations_due ON vet_vaccinations (tenant_id, next_due_on) WHERE status = 'given';

CREATE TABLE vet_stays (                              -- boarding: «استضافة»
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                  -- S-00042
  branch_id uuid NOT NULL,
  pet_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  from_on date NOT NULL,
  to_on date NOT NULL,
  rate numeric(12,2) NOT NULL DEFAULT 0 CHECK (rate >= 0),   -- per night
  cage text,
  food text,
  meds text,
  notes text,
  status text NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'in', 'out', 'cancelled')),
  checked_in_at timestamptz,
  checked_out_at timestamptz,
  nights integer,
  total numeric(14,2),
  sale_id uuid,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, pet_id) REFERENCES vet_pets (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id),
  FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id),
  CHECK (to_on >= from_on)
);
SELECT enable_tenant_rls('vet_stays');
CREATE INDEX vet_stays_dates ON vet_stays (tenant_id, from_on, to_on);
