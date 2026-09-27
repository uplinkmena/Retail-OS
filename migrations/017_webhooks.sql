-- UPLINK Retail OS — M12: telling somebody else's program what just happened.
--
-- Three tables, all per shop, all under RLS. The events are append-only: the record of what this shop told
-- the outside world is not editable after an argument starts. The deliveries are not, because their status
-- moves. Nothing here touches message_outbox: that row is a WhatsApp message with a three-hour horizon, and
-- a shop's receipts must never wait behind a stranger's server.
--
-- The event carries its own per-shop sequence number rather than the table's serial: a serial shared by
-- every shop on the machine would let one receiver measure the others' volume, and every other externally
-- visible counter in this system is per shop for the same reason.

CREATE TABLE webhook_endpoints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  url text NOT NULL,
  description text,
  topics text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'dead', 'deleted')),
  -- sealed, because we have to both hand it over once and sign with it later
  secret_enc text NOT NULL,
  secret_hint text NOT NULL,
  consecutive_failures integer NOT NULL DEFAULT 0,
  last_delivery_at timestamptz,
  last_status integer,
  last_error text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX webhook_endpoints_url_uq ON webhook_endpoints (tenant_id, url) WHERE status <> 'deleted';
CREATE INDEX webhook_endpoints_live ON webhook_endpoints (tenant_id) WHERE status = 'active';
CREATE TRIGGER webhook_endpoints_touch BEFORE UPDATE ON webhook_endpoints FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('webhook_endpoints');

CREATE TABLE webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  -- per shop, monotonic, minted from the shop's own counter: what a receiver sorts by and remembers
  seq bigint NOT NULL,
  topic text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  subject_type text NOT NULL,
  subject_id uuid,
  subject_label text,
  -- a plain column, not a foreign key: this table is append-only and a cascade is an UPDATE it would refuse
  branch_id uuid,
  payload jsonb NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, seq)
);
CREATE INDEX webhook_events_list ON webhook_events (tenant_id, seq DESC);
CREATE TRIGGER webhook_events_append_only BEFORE UPDATE OR DELETE ON webhook_events FOR EACH ROW EXECUTE FUNCTION audit_append_only();
SELECT enable_tenant_rls('webhook_events');

CREATE TABLE webhook_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  endpoint_id uuid NOT NULL,
  event_id uuid NOT NULL,
  topic text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'cancelled')),
  attempts integer NOT NULL DEFAULT 0,
  manual_retries integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  response_status integer,
  response_ms integer,
  error text,
  sent_at timestamptz,
  failed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, endpoint_id, event_id),
  FOREIGN KEY (tenant_id, endpoint_id) REFERENCES webhook_endpoints (tenant_id, id) ON DELETE CASCADE
);
-- the dispatcher claims across every store, so this one deliberately does not start with tenant_id
CREATE INDEX webhook_deliveries_due ON webhook_deliveries (next_attempt_at) WHERE status = 'queued';
CREATE INDEX webhook_deliveries_stuck ON webhook_deliveries (updated_at) WHERE status = 'sending';
CREATE INDEX webhook_deliveries_list ON webhook_deliveries (tenant_id, created_at DESC);
CREATE TRIGGER webhook_deliveries_touch BEFORE UPDATE ON webhook_deliveries FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('webhook_deliveries');
