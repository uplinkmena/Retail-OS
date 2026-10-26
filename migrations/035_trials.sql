-- UPLINKO Retail OS — free 14-day trials opened from UPLINKO Control (docs/TRIALS.md, contract §3–§4).
--
-- Control approves a request from uplinko-tech.com and calls here, signed. This side opens the business with its
-- type, makes its owner from the phone, activates the trial licence on it the ordinary way, and sends a welcome
-- WhatsApp with a one-time link that sets the password and signs in. Before the end the owner is reminded; at the
-- end that business alone closes completely until UPLINKO extends or converts the licence.

-- A shop's own licence remembers the installation Control gave it when it was activated, and renews by that —
-- so activating a shop (a trial, say) never replaces the code the installation's own licence renews by.
ALTER TABLE licenses ADD COLUMN IF NOT EXISTS installation text;

-- one row per Control request: asked twice, answered the same, never a second business
CREATE TABLE trial_provisions (
  request_id text PRIMARY KEY,                         -- TRQ-000001
  tenant_ref text,                                     -- Control's TEN-…
  tenant_id uuid REFERENCES tenants(id) ON DELETE SET NULL,
  owner_user_id uuid,
  business_type text NOT NULL,
  owner_phone text NOT NULL,
  status text NOT NULL DEFAULT 'started' CHECK (status IN ('started', 'ok', 'failed')),
  result jsonb,                                        -- {business_id, slug, login_url, app_url}
  error text,
  welcome_sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- a link that signs one person in once, to set their password: the welcome of a trial owner
CREATE TABLE staff_login_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE,                     -- sha256 of the token; the token itself is only ever in the message
  purpose text NOT NULL DEFAULT 'welcome' CHECK (purpose IN ('welcome')),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX staff_login_links_user ON staff_login_links (tenant_id, user_id);

-- what a trial owner was told, once per licence: the reminder before the end, and the end itself
CREATE TABLE trial_notices (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  license_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('reminder', 'ended')),
  sent_at timestamptz NOT NULL DEFAULT now(),
  ok boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id, license_id, kind)
);
