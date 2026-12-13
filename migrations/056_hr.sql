-- 056 — Staff and attendance («الموظفين والحضور»), for every kind of shop.
-- An employee is not a login: anyone who works here gets a secret number (PIN) to clock in on the shop's screen, with a photo,
-- or from their own phone at the shop (its place or its network). Lateness is read against their shift; advances are paid
-- from the shop drawer and paid back in instalments; leave is asked for and decided. Month closing and payslips come in 057.

CREATE TABLE hr_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  grace_minutes int NOT NULL DEFAULT 10 CHECK (grace_minutes BETWEEN 0 AND 120),   -- late only after this many minutes
  photo_on_punch boolean NOT NULL DEFAULT true,                                    -- the screen and the phone take a photo with every punch
  phone_punch boolean NOT NULL DEFAULT false,                                      -- staff may clock in from their own phone
  phone_check text NOT NULL DEFAULT 'either' CHECK (phone_check IN ('place', 'network', 'either')),
  radius_m int NOT NULL DEFAULT 150 CHECK (radius_m BETWEEN 30 AND 2000),          -- how far from the branch counts as «at the shop»
  pin_salt text NOT NULL,                                                          -- PINs are kept as a salted hash only
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT enable_tenant_rls('hr_settings');

-- the shop's own internet: a phone that reaches the server from one of these addresses is in the shop
CREATE TABLE hr_networks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  ip text NOT NULL,
  label text,
  added_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, branch_id, ip),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id) ON DELETE CASCADE
);
SELECT enable_tenant_rls('hr_networks');

CREATE TABLE hr_employees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                    -- E-0001
  name text NOT NULL,
  phone text,
  national_id text,
  job text,
  branch_id uuid NOT NULL,
  user_id uuid,                                          -- optional: the same person's login, if they have one
  pay_type text NOT NULL DEFAULT 'monthly' CHECK (pay_type IN ('monthly', 'daily')),
  salary numeric(12,2) NOT NULL DEFAULT 0 CHECK (salary >= 0),
  shift_start time NOT NULL DEFAULT '09:00',
  shift_end time NOT NULL DEFAULT '17:00',               -- earlier than the start = the shift ends after midnight
  days_off smallint[] NOT NULL DEFAULT '{5}',            -- 0 Sunday … 6 Saturday (Friday by default)
  grace_minutes int CHECK (grace_minutes BETWEEN 0 AND 120),   -- null = the shop's
  annual_leave numeric(5,1) NOT NULL DEFAULT 21 CHECK (annual_leave BETWEEN 0 AND 60),
  pin_lookup text,                                       -- hash of the PIN with the shop's salt: finds the person, never shows the number
  pin_set_at timestamptz,
  phone_punch boolean NOT NULL DEFAULT true,             -- this person may use the phone link (when the shop allows phones)
  link_hash text,                                        -- their personal phone link (its hash only)
  link_at timestamptz,
  zk_user text,                                          -- their number on the fingerprint device
  photo_id uuid,                                         -- a face photo to compare with what the camera takes
  hired_on date,
  left_on date,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'left')),
  note text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX hr_employees_pin ON hr_employees (tenant_id, pin_lookup) WHERE pin_lookup IS NOT NULL AND status = 'active';
CREATE UNIQUE INDEX hr_employees_link ON hr_employees (link_hash) WHERE link_hash IS NOT NULL;
CREATE UNIQUE INDEX hr_employees_zk ON hr_employees (tenant_id, zk_user) WHERE zk_user IS NOT NULL;
CREATE INDEX hr_employees_branch ON hr_employees (tenant_id, branch_id, status);
SELECT enable_tenant_rls('hr_employees');

-- every punch as it happened; a wrong one is voided with a reason, never deleted
CREATE TABLE hr_punches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  work_day date NOT NULL,                                -- the day it counts for (a night shift's morning belongs to the evening before)
  at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL CHECK (kind IN ('in', 'out')),
  source text NOT NULL CHECK (source IN ('screen', 'phone', 'device', 'manual')),
  photo_id uuid,
  lat numeric(9,6),
  lng numeric(9,6),
  accuracy_m int,
  distance_m int,
  network text CHECK (network IN ('lan', 'shop', 'other')),
  flag text,                                             -- why it wants a look (far from the shop, no photo, typed by a manager …)
  device_label text,
  by_user uuid,
  by_label text,
  note text,
  voided_at timestamptz,
  voided_by text,
  void_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES hr_employees (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id)
);
CREATE INDEX hr_punches_day ON hr_punches (tenant_id, work_day, employee_id, at);
CREATE INDEX hr_punches_person ON hr_punches (tenant_id, employee_id, at DESC);
-- the same fingerprint read twice from the device is one punch
CREATE UNIQUE INDEX hr_punches_device_once ON hr_punches (tenant_id, employee_id, at) WHERE source = 'device';
SELECT enable_tenant_rls('hr_punches');

CREATE TABLE hr_holidays (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  day date NOT NULL,
  name text NOT NULL,
  PRIMARY KEY (tenant_id, day)
);
SELECT enable_tenant_rls('hr_holidays');

CREATE TABLE hr_leaves (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                    -- LV-000001
  employee_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('annual', 'casual', 'sick', 'unpaid', 'other')),
  from_day date NOT NULL,
  to_day date NOT NULL CHECK (to_day >= from_day),
  days numeric(5,1) NOT NULL CHECK (days > 0),           -- working days in the range (days off and holidays not counted)
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  reason text,
  asked_via text NOT NULL DEFAULT 'staff' CHECK (asked_via IN ('staff', 'phone')),
  asked_label text,
  decided_by uuid,
  decided_label text,
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES hr_employees (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX hr_leaves_person ON hr_leaves (tenant_id, employee_id, from_day);
CREATE INDEX hr_leaves_pending ON hr_leaves (tenant_id, created_at) WHERE status = 'pending';
SELECT enable_tenant_rls('hr_leaves');

-- an advance on salary («سلفة»): paid out (usually from the drawer), then taken back from salaries or paid back in cash
CREATE TABLE hr_advances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                    -- ADV-000001
  employee_id uuid NOT NULL,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  installments int NOT NULL DEFAULT 1 CHECK (installments BETWEEN 1 AND 24),
  per_month numeric(12,2) NOT NULL CHECK (per_month > 0),
  start_month date NOT NULL,                             -- the first month a salary pays some of it back (1st of the month)
  paid_from text NOT NULL CHECK (paid_from IN ('drawer', 'outside')),
  shift_id uuid,
  remaining numeric(12,2) NOT NULL CHECK (remaining >= 0),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'cancelled')),
  note text,
  created_by uuid,
  by_label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  cancel_reason text,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES hr_employees (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX hr_advances_person ON hr_advances (tenant_id, employee_id, status);
SELECT enable_tenant_rls('hr_advances');

CREATE TABLE hr_advance_moves (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  advance_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('paid_out', 'repaid', 'deducted', 'cancelled')),
  amount numeric(12,2) NOT NULL CHECK (amount >= 0),
  shift_id uuid,
  payslip_id uuid,
  note text,
  by_label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, advance_id) REFERENCES hr_advances (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX hr_advance_moves_adv ON hr_advance_moves (tenant_id, advance_id, created_at);
SELECT enable_tenant_rls('hr_advance_moves');

-- the working day a moment counts for, by the person's shift: a shift that ends after midnight keeps its morning hours (up to the
-- end + 4 h) on the evening before; a day shift keeps the small hours (before its start − 1 h, at most 4 am) on the day before
CREATE FUNCTION hr_work_day(at timestamptz, tz text, s time, e time) RETURNS date LANGUAGE sql STABLE AS $$
  SELECT ((at AT TIME ZONE tz) - make_interval(hours => CASE WHEN e <= s THEN least(12, ceil(extract(epoch FROM e) / 3600)::int + 4)
                                                           ELSE greatest(0, least(4, extract(hour FROM s)::int - 1)) END))::date
$$;
-- minutes from the start (00:00) of working day d to a moment: past 1440 for a night shift's morning
CREATE FUNCTION hr_day_min(at timestamptz, tz text, d date) RETURNS int LANGUAGE sql STABLE AS $$
  SELECT ((((at AT TIME ZONE tz)::date - d) * 1440) + extract(hour FROM at AT TIME ZONE tz)::int * 60 + extract(minute FROM at AT TIME ZONE tz)::int)
$$;
