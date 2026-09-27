-- UPLINK Retail OS — M13: money that arrives before the goods do.
--
-- A payment intent is a promise the shop is waiting on: "this order / this booking / this instalment will
-- be paid this way, this much". It is not money. Money is what the shop's own ledgers already record — the
-- invoice at handover, the deposit on the booking, the instalment line — and the intent is settled INTO
-- those, never beside them, so there is one place a pound is counted.
--
-- The first way to pay is the honest one for a shop with no gateway: the customer transfers (InstaPay, a
-- wallet, a bank) to the account the shop wrote down, types the transaction reference, attaches the
-- receipt, and a person at the shop confirms it against their own bank. A gateway is a second `provider`
-- on the same row later, not a second concept.

ALTER TABLE media_assets DROP CONSTRAINT IF EXISTS media_assets_kind_check;
ALTER TABLE media_assets ADD CONSTRAINT media_assets_kind_check
  CHECK (kind IN ('logo', 'favicon', 'product', 'category', 'avatar', 'document', 'payment_proof'));

-- an order may now be paid before it is handed over
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_payment_method_check;
ALTER TABLE orders ADD CONSTRAINT orders_payment_method_check
  CHECK (payment_method IN ('cash', 'card', 'wallet', 'transfer', 'credit', 'online'));
ALTER TABLE orders ADD COLUMN prepaid_amount numeric(14,2) NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN payment_intent_id uuid;

CREATE TABLE payment_intents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,
  -- what is being paid for
  kind text NOT NULL CHECK (kind IN ('order', 'appointment_deposit', 'installment')),
  ref_id uuid NOT NULL,
  ref_code text,
  customer_id uuid,
  branch_id uuid,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  currency text NOT NULL,
  -- how: 'manual' is a transfer a person confirms; a gateway is another provider on the same row later
  provider text NOT NULL DEFAULT 'manual' CHECK (provider IN ('manual')),
  method_key text NOT NULL,                       -- which of the shop's written-down accounts
  instructions jsonb NOT NULL DEFAULT '{}',       -- frozen copy of what the customer was shown
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'submitted', 'confirmed', 'rejected', 'expired', 'cancelled')),
  reference text,                                 -- the transaction number the customer typed
  proof_media_id uuid,                            -- the receipt they attached, never public
  note text,
  submitted_at timestamptz,
  decided_at timestamptz,
  decided_by uuid,
  decision_note text,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code),
  UNIQUE (tenant_id, id)
);
CREATE INDEX payment_intents_open ON payment_intents (tenant_id, status, created_at DESC);
CREATE INDEX payment_intents_ref ON payment_intents (tenant_id, kind, ref_id);
CREATE INDEX payment_intents_customer ON payment_intents (tenant_id, customer_id, created_at DESC);
CREATE TRIGGER payment_intents_touch BEFORE UPDATE ON payment_intents FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('payment_intents');

-- every step, by whom, and never rewritten: an argument about a payment is one to have from a record
CREATE TABLE payment_events (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  intent_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL,          -- created | submitted | confirmed | rejected | expired | cancelled | reopened
  actor_type text NOT NULL,    -- customer | user | system | api
  actor_label text,
  data jsonb NOT NULL DEFAULT '{}',
  FOREIGN KEY (tenant_id, intent_id) REFERENCES payment_intents (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX payment_events_intent ON payment_events (tenant_id, intent_id, at);
CREATE TRIGGER payment_events_append_only BEFORE UPDATE OR DELETE ON payment_events FOR EACH ROW EXECUTE FUNCTION audit_append_only();
SELECT enable_tenant_rls('payment_events');
