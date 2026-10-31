-- UPLINKO Retail OS — M33 the tailor (الترزي) and M34 the print shop (المطبعة): two products on the workshop's job engine.
-- docs/TAILOR.md, docs/PRESS.md.
--
-- The engine learns two more trades, a banner sketch, price breaks by quantity, a fitting date, per-item settings,
-- and the details of a line that only one trade cares about (the tailor's person, sizes and fabric). The tailor
-- keeps each customer's people and every time they were measured; the print shop keeps every proof and who decided it.

ALTER TABLE ws_item_types DROP CONSTRAINT IF EXISTS ws_item_types_trade_check;
ALTER TABLE ws_item_types ADD CONSTRAINT ws_item_types_trade_check CHECK (trade IN ('aluminium', 'metal', 'carpentry', 'general', 'tailor', 'print'));
ALTER TABLE ws_jobs DROP CONSTRAINT IF EXISTS ws_jobs_trade_check;
ALTER TABLE ws_jobs ADD CONSTRAINT ws_jobs_trade_check CHECK (trade IN ('aluminium', 'metal', 'carpentry', 'general', 'tailor', 'print'));
ALTER TABLE ws_item_types DROP CONSTRAINT IF EXISTS ws_item_types_sketch_check;
ALTER TABLE ws_item_types ADD CONSTRAINT ws_item_types_sketch_check CHECK (sketch IN ('opening', 'box', 'none', 'banner'));

ALTER TABLE ws_item_types ADD COLUMN tiers jsonb NOT NULL DEFAULT '[]';   -- [{from: 500, price: 0.7}]: the unit price from that quantity on
ALTER TABLE ws_item_types ADD COLUMN meta jsonb NOT NULL DEFAULT '{}';    -- tailor: {measures:['chest',…]}; print: {size:{w,h}}
ALTER TABLE ws_jobs ADD COLUMN fitting_at timestamptz;                    -- the tailor's fitting
ALTER TABLE ws_job_lines ADD COLUMN spec jsonb NOT NULL DEFAULT '{}';     -- {person, profile_id, measures{}, fabric{}, price_typed}

CREATE TABLE tl_profiles (                            -- one person a customer has things made for: «أحمد»، «ابنه يوسف»
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL,
  person text NOT NULL,
  gender text NOT NULL DEFAULT 'male' CHECK (gender IN ('male', 'female', 'child')),
  notes text,                                          -- «كتف يمين أعلى»، «بيحب الواسع»
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id)
);
SELECT enable_tenant_rls('tl_profiles');
CREATE INDEX tl_profiles_customer ON tl_profiles (tenant_id, customer_id, status);

CREATE TABLE tl_measures (                            -- every time the person was measured; the newest is the one in use. Never edited.
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL,
  sizes jsonb NOT NULL,                                -- {chest: 102, waist: 90, …} in centimetres
  job_id uuid,                                         -- the order it was taken for
  by_label text,
  at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, profile_id) REFERENCES tl_profiles (tenant_id, id)
);
CREATE INDEX tl_measures_profile ON tl_measures (tenant_id, profile_id, at DESC);
CREATE TRIGGER tl_measures_append_only BEFORE UPDATE OR DELETE ON tl_measures FOR EACH ROW EXECUTE FUNCTION audit_append_only();
SELECT enable_tenant_rls('tl_measures');

CREATE TABLE pr_proofs (                              -- a proof of the artwork: sent, then approved or sent back with what to change
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  job_id uuid NOT NULL,
  version integer NOT NULL,
  media_id uuid,                                       -- the picture (null when approval was recorded by hand, with no picture)
  note text,                                           -- what to look at, or what changed
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'approved', 'changes', 'replaced')),
  sent_at timestamptz,
  decided_at timestamptz,
  decided_by text,                                     -- «العميل» or the staff member who recorded it
  decision_note text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, job_id, version),
  FOREIGN KEY (tenant_id, job_id) REFERENCES ws_jobs (tenant_id, id) ON DELETE CASCADE
);
SELECT enable_tenant_rls('pr_proofs');
CREATE INDEX pr_proofs_job ON pr_proofs (tenant_id, job_id, version DESC);
CREATE INDEX pr_proofs_waiting ON pr_proofs (tenant_id, status) WHERE status IN ('sent', 'changes');
