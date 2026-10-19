-- Trendora Cloud — backups that leave the building.
--
-- A backup nobody can find, nobody has tested and nobody is told about when it fails is not a backup. So
-- every run is a row: when it started, how big it was, what its checksum is, which destinations took it and
-- which refused, and — once somebody tries it — whether restoring it actually worked.
--
-- This is platform data, not store data: one file holds the whole database, so it belongs beside
-- platform_audit_log rather than behind row-level security.

CREATE TABLE backups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL,                                  -- trendora-cloud-20260926-031500
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  trigger text NOT NULL DEFAULT 'schedule' CHECK (trigger IN ('schedule', 'manual', 'deploy')),
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'ok', 'failed')),
  size_bytes bigint NOT NULL DEFAULT 0,
  sha256 text,
  encrypted boolean NOT NULL DEFAULT false,
  tables integer NOT NULL DEFAULT 0,                   -- how many tables carried data, read back from the dump
  media_files integer NOT NULL DEFAULT 0,
  version text,
  error text,
  /** One entry per destination: { kind, ok, at, path|url, error } — the whole point of the row. */
  destinations jsonb NOT NULL DEFAULT '[]'::jsonb,
  /** Set by a test restore: { at, ok, tables, rows, error } — a backup nobody tried is a guess. */
  verified jsonb,
  created_by uuid
);
CREATE UNIQUE INDEX backups_code ON backups (code);
CREATE INDEX backups_recent ON backups (started_at DESC);
