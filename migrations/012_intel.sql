-- UPLINK Retail OS — M11 the shop noticing things on its own.
--
-- Everything here reads what the previous ten milestones already write down; almost nothing new is stored.
-- The two exceptions are the rules a shop writes for itself ("if a customer has not come in sixty days,
-- send them something") and the record of every time one of those rules actually did something — because a
-- rule that fires twice on the same person is worse than a rule that never fires at all.

/* ---------- if this, then that ---------- */
CREATE TABLE automation_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  -- what wakes it up. Each one knows how to find its own subjects and what a subject is.
  trigger text NOT NULL CHECK (trigger IN (
    'customer_quiet',        -- somebody who used to come and stopped
    'after_sale',            -- N days after somebody bought something
    'big_basket',            -- an invoice over an amount
    'membership_ending',     -- a package about to run out or expire
    'stock_cover',           -- an item that will run out within N days at the rate it is selling
    'order_late',            -- an order that has sat in one state too long
    'po_silent'              -- a purchase order a supplier never answered
  )),
  params jsonb NOT NULL DEFAULT '{}'::jsonb,           -- days, amounts, which branch, which tier
  action text NOT NULL CHECK (action IN ('whatsapp', 'coupon', 'points', 'notify', 'tag')),
  action_params jsonb NOT NULL DEFAULT '{}'::jsonb,    -- the template, the discount, how many points, the words
  branch_ids uuid[] NOT NULL DEFAULT '{}',
  /** How long before the same subject may be acted on again. Zero means once, ever. */
  cooldown_days integer NOT NULL DEFAULT 0 CHECK (cooldown_days >= 0),
  /** A ceiling on how many subjects one run may touch, so a badly written rule cannot text a whole town. */
  max_per_run integer NOT NULL DEFAULT 25 CHECK (max_per_run BETWEEN 1 AND 500),
  status text NOT NULL DEFAULT 'paused' CHECK (status IN ('active', 'paused')),
  last_run_at timestamptz,
  run_count integer NOT NULL DEFAULT 0,
  fired_count integer NOT NULL DEFAULT 0,
  note text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);
CREATE INDEX automation_rules_live ON automation_rules (tenant_id, status);
SELECT enable_tenant_rls('automation_rules');

/* ---------- and what it actually did ---------- */
CREATE TABLE automation_runs (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  rule_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  /** Who or what it happened to: a customer, an item, an order, a purchase order. */
  subject_type text NOT NULL,
  subject_id uuid,
  subject_label text,
  outcome text NOT NULL CHECK (outcome IN ('done', 'skipped', 'failed')),
  detail text,
  FOREIGN KEY (tenant_id, rule_id) REFERENCES automation_rules (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX automation_runs_rule ON automation_runs (tenant_id, rule_id, at DESC);
-- the index the cooldown is read from: "has this rule already touched this subject, and when"
CREATE INDEX automation_runs_subject ON automation_runs (tenant_id, rule_id, subject_id, at DESC);
CREATE TRIGGER automation_runs_no_update BEFORE UPDATE OR DELETE ON automation_runs FOR EACH ROW EXECUTE FUNCTION audit_append_only();
SELECT enable_tenant_rls('automation_runs');

/* ---------- an order remembers why it was sent where it was sent ---------- */
ALTER TABLE orders ADD COLUMN routed_reason text;
