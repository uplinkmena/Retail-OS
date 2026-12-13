-- 058 — Fingerprint / face devices (ZKTeco and the many devices that speak its «ADMS» push, «Cloud server» in the device menu).
-- The device sends each reading to /iclock/cdata with its serial number; a serial registered by a shop is that shop's device.
-- A reading is matched to the employee whose «device number» it carries. A USB export (attlog) can be imported instead.

CREATE TABLE hr_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  name text NOT NULL,
  serial text NOT NULL,
  kinds text NOT NULL DEFAULT 'auto' CHECK (kinds IN ('auto', 'status')),   -- in/out by turn, or by the key pressed on the device
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'off')),
  last_seen_at timestamptz,
  last_ip text,
  last_punch_at timestamptz,
  readings int NOT NULL DEFAULT 0,
  unknown_users text[] NOT NULL DEFAULT '{}',          -- device numbers that came with no employee behind them
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id)
);
CREATE UNIQUE INDEX hr_devices_serial ON hr_devices (upper(serial));
SELECT enable_tenant_rls('hr_devices');
