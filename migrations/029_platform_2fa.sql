-- Two-step sign-in for the platform console: a 6-digit code from an authenticator app (RFC 6238), and one-time
-- recovery codes. The secret is sealed (AES-GCM with the server key) and the recovery codes are stored as hashes.
ALTER TABLE platform_admins
  ADD COLUMN totp_secret text,               -- sealed; set only once two-step is switched on
  ADD COLUMN totp_pending text,              -- sealed; a secret being set up, not trusted yet
  ADD COLUMN totp_enabled_at timestamptz,
  ADD COLUMN totp_last_step bigint,          -- the last 30-second step accepted, so one code works once
  ADD COLUMN recovery_hashes text[] NOT NULL DEFAULT '{}';
