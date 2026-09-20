-- UPLINK Retail OS — M5 messaging: the store's own WhatsApp number, a template per event, an outbox that
-- survives a restart, and the in-app notification centre. Nothing is sent from a request handler: a sale writes
-- its message inside the same transaction that writes the sale, so a rolled-back sale can never text a customer,
-- and the dispatcher picks the row up afterwards and reports back what the provider did with it.

/* ---------- the link to UPLINK WA: one connection per store, its own number ---------- */
CREATE TABLE wa_connections (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  provider text NOT NULL DEFAULT 'uplink_wa' CHECK (provider IN ('uplink_wa')),
  base_url text NOT NULL,
  api_key_enc text NOT NULL,                          -- AES-256-GCM; never read back out to a screen or an API
  api_key_hint text NOT NULL,                         -- sk_live_…4f2a, enough to recognise which key is in place
  sandbox boolean NOT NULL DEFAULT false,             -- a test key records messages in UPLINK WA without sending them
  sender_phone text,                                  -- the number the store linked, printed on receipts
  account_name text,
  webhook_secret text NOT NULL,                       -- signs the delivery receipts UPLINK WA posts back to us
  status text NOT NULL DEFAULT 'unverified' CHECK (status IN ('unverified', 'connected', 'error', 'disabled')),
  last_checked_at timestamptz,
  last_error text,
  account jsonb NOT NULL DEFAULT '{}',                -- the last /account answer: plan, remaining messages, services
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER wa_connections_touch BEFORE UPDATE ON wa_connections FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('wa_connections');

/* ---------- one editable template per event, seeded from the defaults in code ---------- */
CREATE TABLE message_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  event text NOT NULL,
  channel text NOT NULL DEFAULT 'whatsapp' CHECK (channel IN ('whatsapp')),
  enabled boolean NOT NULL DEFAULT true,
  body text NOT NULL,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, event, channel)
);
CREATE TRIGGER message_templates_touch BEFORE UPDATE ON message_templates FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('message_templates');

/* ---------- the outbox: every message that was ever meant to leave this store ---------- */
CREATE TABLE message_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  event text NOT NULL,
  channel text NOT NULL DEFAULT 'whatsapp' CHECK (channel IN ('whatsapp')),
  to_phone text NOT NULL,
  to_label text,
  customer_id uuid,
  body text NOT NULL,
  vars jsonb NOT NULL DEFAULT '{}',                   -- what the template was filled with, so a resend is identical
  doc_type text,
  doc_id uuid,
  doc_code text,
  branch_id uuid,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'delivered', 'read', 'failed', 'cancelled')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(), -- quiet hours and back-off both just move this forward
  provider_message_id text,
  error text,
  error_code text,
  dedupe_key text,                                    -- the same receipt is never sent twice, whatever retries
  sent_at timestamptz,
  delivered_at timestamptz,
  read_at timestamptz,
  failed_at timestamptz,
  created_by uuid,
  created_label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX message_outbox_dedupe_uq ON message_outbox (tenant_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
-- the dispatcher reads this one across every store, so it deliberately does not start with tenant_id
CREATE INDEX message_outbox_due ON message_outbox (next_attempt_at) WHERE status = 'queued';
CREATE INDEX message_outbox_stuck ON message_outbox (updated_at) WHERE status = 'sending';
CREATE INDEX message_outbox_provider ON message_outbox (provider_message_id) WHERE provider_message_id IS NOT NULL;
CREATE INDEX message_outbox_list ON message_outbox (tenant_id, created_at DESC, id DESC);
CREATE INDEX message_outbox_customer ON message_outbox (tenant_id, customer_id, created_at DESC) WHERE customer_id IS NOT NULL;
CREATE TRIGGER message_outbox_touch BEFORE UPDATE ON message_outbox FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('message_outbox');

/* ---------- the notification centre inside the app (what WhatsApp is not the right place for) ---------- */
CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind text NOT NULL,
  severity text NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'success', 'warn', 'danger')),
  title text NOT NULL,
  body text,
  link text,
  permission text,                                    -- only staff holding it see the row; NULL = everyone
  branch_id uuid,
  data jsonb NOT NULL DEFAULT '{}',
  dedupe_key text,                                    -- one "sugar is low" per day, not one per sold bag
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX notifications_dedupe_uq ON notifications (tenant_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX notifications_list ON notifications (tenant_id, created_at DESC, id DESC);
SELECT enable_tenant_rls('notifications');

CREATE TABLE notification_reads (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  notification_id uuid NOT NULL,
  user_id uuid NOT NULL,
  read_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (notification_id, user_id),
  FOREIGN KEY (notification_id) REFERENCES notifications (id) ON DELETE CASCADE
);
CREATE INDEX notification_reads_user ON notification_reads (tenant_id, user_id);
SELECT enable_tenant_rls('notification_reads');
