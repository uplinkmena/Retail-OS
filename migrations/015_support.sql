-- UPLINK Retail OS — M12: letting UPLINK in, on purpose, for a while.
--
-- A shop that needs help is a shop that has to let somebody in, and the two dishonest ways to arrange that
-- are a permanent account nobody remembers and a back door nobody mentions. This is the third way: the
-- owner opens a door, it closes by itself, and every minute it was open is written down.
--
-- What it is NOT: a way in. Reaching a machine on a shop's own network is the customer's own tunnel
-- (deploy/onprem/README.md says how), and that is deliberate — the product should not ship something that
-- dials out to us on its own, because a thing that can be switched on remotely was never really off.

CREATE TABLE support_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- only the hash: the code is shown once, to one person, and is never recoverable from here
  code_hash text NOT NULL,
  note text,
  hours integer NOT NULL CHECK (hours BETWEEN 1 AND 72),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  used_ip text,
  ended_at timestamptz,
  ended_by uuid
);
CREATE INDEX support_sessions_open ON support_sessions (expires_at DESC) WHERE ended_at IS NULL;
