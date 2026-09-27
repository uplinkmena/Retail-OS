-- UPLINK Retail OS — M12: the licence a copy runs under.
--
-- The licence itself is one signed string and lives in platform_settings beside the other platform-level
-- answers; there is no table of entitlements here, because the licence IS the entitlement and a second copy
-- of it in our own rows is a second opinion waiting to disagree with the signature.
--
-- What does get a table is the history: every time a licence was accepted, refused, renewed, or fell out of
-- date. A shop that suddenly cannot add a branch deserves a straight answer about when and why, and an
-- argument about a licence is not one to have from memory.

CREATE TABLE license_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  at timestamptz NOT NULL DEFAULT now(),
  event text NOT NULL,                 -- installed | activated | refreshed | rejected | expired | blocked | cleared
  license_id text,                     -- the licence this is about, when there was one to name
  status text,                         -- what the state became
  detail jsonb NOT NULL DEFAULT '{}',  -- never the key itself: a signed licence is a credential
  actor text
);
CREATE INDEX license_events_at ON license_events (at DESC);

-- A record you may add to and never edit. The whole point of a licence log is that it was not rewritten
-- after the argument started.
CREATE TRIGGER license_events_append_only BEFORE UPDATE OR DELETE ON license_events
  FOR EACH ROW EXECUTE FUNCTION audit_append_only();

-- This installation's own name for itself, minted once and never again. A licence may be tied to it, and a
-- fingerprint a machine invents for itself is honest about what it is: an installation, not a CPU serial
-- that a virtual machine would happily lie about anyway.
INSERT INTO platform_settings(key, value) VALUES ('install_id', jsonb_build_object('id', gen_random_uuid()::text))
  ON CONFLICT (key) DO NOTHING;
