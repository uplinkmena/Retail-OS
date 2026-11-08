-- UPLINKO Retail OS — M35 the optics shop (نظارات وبصريات), a product on the workshop's job engine. docs/OPTICS.md
--
-- A pair of glasses is a job: the frame from the shelf and lenses made by the lab, a deposit, stages (ordered from the lab,
-- the lenses came, fitted), and one invoice at handover. Each person a customer brings (himself, his children) has every
-- eye test kept: the newest is the one in use, the older ones show how the eyes changed. The people are the tailor's
-- table (tl_profiles: a customer's people); the tests are their own.

ALTER TABLE ws_item_types DROP CONSTRAINT IF EXISTS ws_item_types_trade_check;
ALTER TABLE ws_item_types ADD CONSTRAINT ws_item_types_trade_check CHECK (trade IN ('aluminium', 'metal', 'carpentry', 'general', 'tailor', 'print', 'optics'));
ALTER TABLE ws_jobs DROP CONSTRAINT IF EXISTS ws_jobs_trade_check;
ALTER TABLE ws_jobs ADD CONSTRAINT ws_jobs_trade_check CHECK (trade IN ('aluminium', 'metal', 'carpentry', 'general', 'tailor', 'print', 'optics'));

CREATE TABLE op_exams (                               -- one eye test: what each eye needs. Never edited; a new test is a new row.
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL,
  od_sph numeric(5,2), od_cyl numeric(5,2), od_axis smallint, od_add numeric(4,2),   -- the right eye (OD)
  os_sph numeric(5,2), os_cyl numeric(5,2), os_axis smallint, os_add numeric(4,2),   -- the left eye (OS)
  pd numeric(4,1),                                    -- the distance between the pupils, mm
  use text NOT NULL DEFAULT 'distance' CHECK (use IN ('distance', 'near', 'both')),
  source text NOT NULL DEFAULT 'shop' CHECK (source IN ('shop', 'doctor')),   -- tested here, or a doctor's prescription copied
  doctor text,
  notes text,
  job_id uuid,
  by_label text,
  at timestamptz NOT NULL DEFAULT now(),
  CHECK (od_axis IS NULL OR od_axis BETWEEN 0 AND 180),
  CHECK (os_axis IS NULL OR os_axis BETWEEN 0 AND 180),
  FOREIGN KEY (tenant_id, profile_id) REFERENCES tl_profiles (tenant_id, id)
);
CREATE INDEX op_exams_profile ON op_exams (tenant_id, profile_id, at DESC);
CREATE TRIGGER op_exams_append_only BEFORE UPDATE OR DELETE ON op_exams FOR EACH ROW EXECUTE FUNCTION audit_append_only();
SELECT enable_tenant_rls('op_exams');
