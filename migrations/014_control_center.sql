-- UPLINK Retail OS — M12: licences that come from UPLINK Control Center, and one place to keep them.
--
-- 013 kept the single signed licence in platform_settings, which was right while a licence belonged to the
-- whole installation. The Control Center issues one per **customer** (`ten`/`ext`), so a hosted deployment
-- with twenty shops has twenty of them, each with its own dates, ceilings and lease. A settings key cannot
-- hold twenty of anything, so they get a table.
--
-- The row is a cache of what the signed token already says — the token is still the only thing that decides
-- anything, and it is re-verified on every read. The columns exist so a screen can list licences, and so the
-- two numbers that must survive a restart (the highest lease sequence, and the latest server time we have
-- seen) have somewhere honest to live: those two are what catch a replayed old token and a clock turned back.

CREATE TABLE licenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- NULL means the installation itself: the copy, rather than any one shop inside it
  tenant_id uuid REFERENCES tenants(id) ON DELETE CASCADE,
  source text NOT NULL DEFAULT 'key' CHECK (source IN ('key', 'control-center')),
  format text NOT NULL CHECK (format IN ('ulc1', 'jws')),
  token text NOT NULL,
  code text,
  state text,
  mode text,
  reason text,
  customer text,
  plan text,
  issued_at timestamptz,
  starts_at timestamptz,
  expires_at timestamptz,
  renew_by timestamptz,
  -- the two anti-replay counters; they only ever go up
  lease_seq bigint NOT NULL DEFAULT 0,
  lease_srv bigint NOT NULL DEFAULT 0,
  features jsonb NOT NULL DEFAULT '{}',
  limits jsonb NOT NULL DEFAULT '{}',
  checked_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
-- one licence per shop, and one for the installation
CREATE UNIQUE INDEX licenses_per_tenant ON licenses (tenant_id) WHERE tenant_id IS NOT NULL;
CREATE UNIQUE INDEX licenses_installation ON licenses ((tenant_id IS NULL)) WHERE tenant_id IS NULL;

-- the licence 013 stored, moved as it is; it was always the installation's
INSERT INTO licenses (tenant_id, source, format, token)
SELECT NULL, 'key', 'jws', value->>'key' FROM platform_settings
WHERE key = 'license' AND coalesce(value->>'key', '') <> ''
ON CONFLICT DO NOTHING;
DELETE FROM platform_settings WHERE key = 'license';
