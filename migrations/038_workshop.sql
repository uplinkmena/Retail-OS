-- UPLINKO Retail OS — M32 the workshop (الورشة): aluminium, metal, carpentry, a general workshop. docs/WORKSHOP.md.
--
-- A job is made to order: measured at the customer's, quoted by the square metre, the metre, the piece or the
-- hour, a deposit held against it, built through the trade's stages, installed or handed over, and settled by one
-- invoice. The deposit follows the hall's money rule: held, not a sale, spent once by the job's own invoice.
-- The same engine will carry the tailor, the print shop, the furniture shop and the timber company.

CREATE TABLE ws_item_types (                          -- what the workshop makes: «شباك سحاب» priced by the m²
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  trade text NOT NULL CHECK (trade IN ('aluminium', 'metal', 'carpentry', 'general')),
  name text NOT NULL,
  pricing text NOT NULL CHECK (pricing IN ('m2', 'metre', 'piece', 'hour')),
  price numeric(14,2) NOT NULL DEFAULT 0 CHECK (price >= 0),
  min_charge numeric(14,2) NOT NULL DEFAULT 0 CHECK (min_charge >= 0),   -- a tiny window still costs this much
  sketch text NOT NULL DEFAULT 'opening' CHECK (sketch IN ('opening', 'box', 'none')),
  options jsonb NOT NULL DEFAULT '[]',                 -- [{key, label, choices:[{label, pct, add}]}]: colour, glass, wood, finish
  warranty_months integer NOT NULL DEFAULT 0,
  sort integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  UNIQUE (tenant_id, id)
);
SELECT enable_tenant_rls('ws_item_types');
CREATE INDEX ws_item_types_trade ON ws_item_types (tenant_id, trade, sort);

CREATE TABLE ws_jobs (                                -- one piece of work for one customer: «شبابيك الدور التاني»
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                  -- J-00042
  branch_id uuid,
  customer_id uuid,
  customer_label text NOT NULL,
  phone text,
  address text,
  title text,
  trade text NOT NULL CHECK (trade IN ('aluminium', 'metal', 'carpentry', 'general')),
  status text NOT NULL DEFAULT 'enquiry' CHECK (status IN ('enquiry', 'visit', 'quoted', 'approved', 'in_progress', 'ready', 'done', 'cancelled')),
  stage text,                                          -- the production stage it is in, while in_progress
  source text NOT NULL DEFAULT 'counter' CHECK (source IN ('counter', 'online')),
  request_text text,                                   -- what the customer asked for, in their words
  visit_at timestamptz,                                -- the site visit
  due_on date,                                         -- promised for
  install_at timestamptz,                              -- the fitting appointment
  quote_version integer NOT NULL DEFAULT 1,
  total numeric(14,2) NOT NULL DEFAULT 0 CHECK (total >= 0),
  deposit_required numeric(14,2) NOT NULL DEFAULT 0 CHECK (deposit_required >= 0),
  paid numeric(14,2) NOT NULL DEFAULT 0 CHECK (paid >= 0),
  refunded numeric(14,2) NOT NULL DEFAULT 0 CHECK (refunded >= 0),
  lead_user_id uuid,                                   -- the craftsman answerable for it
  notes text,
  sale_id uuid,                                        -- the one invoice, once handed over
  handed_at timestamptz,
  cancelled_reason text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id)
);
SELECT enable_tenant_rls('ws_jobs');
CREATE INDEX ws_jobs_status ON ws_jobs (tenant_id, status, due_on);
CREATE INDEX ws_jobs_customer ON ws_jobs (tenant_id, customer_id);
CREATE TRIGGER ws_jobs_touch BEFORE UPDATE ON ws_jobs FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE ws_job_lines (                           -- a line of the quote: the thing, its measurements, its price
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  job_id uuid NOT NULL,
  item_type_id uuid,
  name text NOT NULL,
  width_cm numeric(8,1), height_cm numeric(8,1), depth_cm numeric(8,1),
  qty numeric(10,2) NOT NULL DEFAULT 1 CHECK (qty > 0),
  pricing text NOT NULL CHECK (pricing IN ('m2', 'metre', 'piece', 'hour')),
  measure numeric(12,3) NOT NULL DEFAULT 1,            -- m² or metres of ONE piece, from the measurements
  unit_price numeric(14,2) NOT NULL DEFAULT 0,
  options jsonb NOT NULL DEFAULT '{}',                 -- {color:'أبيض', glass:'مزدوج'}
  pct numeric(6,2) NOT NULL DEFAULT 0,                 -- what the chosen options add, in percent of the base
  extras numeric(14,2) NOT NULL DEFAULT 0,             -- and as a flat amount per piece
  total numeric(14,2) NOT NULL DEFAULT 0,
  divisions integer NOT NULL DEFAULT 1 CHECK (divisions BETWEEN 1 AND 6),   -- sashes / leaves drawn on the sketch
  fixed_part boolean NOT NULL DEFAULT false,           -- one part does not open
  notes text,
  sort integer NOT NULL DEFAULT 0,
  FOREIGN KEY (tenant_id, job_id) REFERENCES ws_jobs (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, item_type_id) REFERENCES ws_item_types (tenant_id, id) ON DELETE SET NULL
);
SELECT enable_tenant_rls('ws_job_lines');
CREATE INDEX ws_job_lines_job ON ws_job_lines (tenant_id, job_id, sort);

CREATE TABLE ws_job_payments (                        -- the deposit and every payment after it; refunds too. Never edited.
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  job_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('in', 'refund')),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  method text NOT NULL CHECK (method IN ('cash', 'card', 'wallet', 'transfer')),
  reference text,
  shift_id uuid,                                       -- the drawer that took or paid back the cash
  at timestamptz NOT NULL DEFAULT now(),
  by_label text,
  FOREIGN KEY (tenant_id, job_id) REFERENCES ws_jobs (tenant_id, id)
);
CREATE INDEX ws_job_payments_job ON ws_job_payments (tenant_id, job_id, at);
CREATE TRIGGER ws_job_payments_append_only BEFORE UPDATE OR DELETE ON ws_job_payments FOR EACH ROW EXECUTE FUNCTION audit_append_only();
SELECT enable_tenant_rls('ws_job_payments');

CREATE TABLE ws_job_stages (                          -- the job's story: every move, note and photo, in order
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  job_id uuid NOT NULL,
  stage text NOT NULL,                                 -- a production stage, or a status word (approved, ready, done…)
  note text,
  photo_media_id uuid,
  by_label text,
  at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, job_id) REFERENCES ws_jobs (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX ws_job_stages_job ON ws_job_stages (tenant_id, job_id, at);
SELECT enable_tenant_rls('ws_job_stages');

CREATE TABLE ws_job_workers (                         -- who worked on it and what they are owed for it
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  job_id uuid NOT NULL,
  user_id uuid,                                        -- a staff member, when they are one
  name text NOT NULL,
  role text,                                           -- «قص»، «تركيب»
  wage numeric(14,2) NOT NULL DEFAULT 0 CHECK (wage >= 0),
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, job_id) REFERENCES ws_jobs (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX ws_job_workers_job ON ws_job_workers (tenant_id, job_id);
CREATE INDEX ws_job_workers_unpaid ON ws_job_workers (tenant_id, user_id) WHERE paid_at IS NULL;
SELECT enable_tenant_rls('ws_job_workers');

CREATE TABLE ws_job_materials (                       -- what it eats from the stock: profiles, glass, timber
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  job_id uuid NOT NULL,
  variant_id uuid NOT NULL,
  qty numeric(12,3) NOT NULL CHECK (qty > 0),
  consumed_at timestamptz,
  FOREIGN KEY (tenant_id, job_id) REFERENCES ws_jobs (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, variant_id) REFERENCES product_variants (tenant_id, id)
);
CREATE INDEX ws_job_materials_job ON ws_job_materials (tenant_id, job_id);
SELECT enable_tenant_rls('ws_job_materials');

-- photos of a job (a stage, the handover) are their own kind of media
ALTER TABLE media_assets DROP CONSTRAINT IF EXISTS media_assets_kind_check;
ALTER TABLE media_assets ADD CONSTRAINT media_assets_kind_check
  CHECK (kind IN ('logo', 'favicon', 'product', 'category', 'avatar', 'document', 'payment_proof', 'order_photo', 'nursery', 'pet', 'job'));
