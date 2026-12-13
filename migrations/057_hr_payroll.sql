-- 057 — Month closing and payslips («تقفيل الشهر»). A draft is worked out from the month's attendance (days, absence, lateness,
-- overtime, unpaid leave), the month's bonuses and penalties, and the advances due; approving it takes the advance instalments;
-- each payslip can then be marked paid (from the drawer or outside) and sent to the employee's WhatsApp with every line.

ALTER TABLE hr_settings
  ADD COLUMN month_days int NOT NULL DEFAULT 30 CHECK (month_days BETWEEN 20 AND 31),       -- a day's pay = monthly salary / this
  ADD COLUMN late_rate numeric(4,2) NOT NULL DEFAULT 1 CHECK (late_rate BETWEEN 0 AND 5),    -- a late minute costs this many minutes' pay
  ADD COLUMN absence_rate numeric(4,2) NOT NULL DEFAULT 1 CHECK (absence_rate BETWEEN 0 AND 5), -- a day absent without leave costs this many days
  ADD COLUMN overtime_pay boolean NOT NULL DEFAULT false,
  ADD COLUMN overtime_rate numeric(4,2) NOT NULL DEFAULT 1.5 CHECK (overtime_rate BETWEEN 0 AND 5);

-- one-off money for a month: a bonus, a commission, a penalty
CREATE TABLE hr_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL,
  month date NOT NULL,                                   -- 1st of the month
  kind text NOT NULL CHECK (kind IN ('bonus', 'penalty')),
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  reason text NOT NULL,
  payslip_id uuid,                                       -- set once a closed month took it
  by_label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES hr_employees (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX hr_adjustments_month ON hr_adjustments (tenant_id, month, employee_id);
SELECT enable_tenant_rls('hr_adjustments');

CREATE TABLE hr_payruns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                    -- PAY-2026-03
  month date NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved')),
  total_net numeric(14,2) NOT NULL DEFAULT 0,
  people int NOT NULL DEFAULT 0,
  created_by uuid,
  by_label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  approved_by text,
  approved_at timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, month)
);
SELECT enable_tenant_rls('hr_payruns');

CREATE TABLE hr_payslips (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  payrun_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  pay_type text NOT NULL,
  salary numeric(12,2) NOT NULL,                         -- the monthly salary or the daily wage at closing
  day_rate numeric(12,4) NOT NULL,
  minute_rate numeric(12,6) NOT NULL,
  work_days int NOT NULL,                                -- working days expected
  present_days int NOT NULL,
  absent_days int NOT NULL,
  paid_leave_days numeric(5,1) NOT NULL,
  unpaid_leave_days numeric(5,1) NOT NULL,
  late_days int NOT NULL,
  late_min int NOT NULL,
  worked_min int NOT NULL,
  overtime_min int NOT NULL,
  base numeric(12,2) NOT NULL,
  overtime_pay numeric(12,2) NOT NULL,
  bonuses numeric(12,2) NOT NULL,
  late_deduct numeric(12,2) NOT NULL,
  absence_deduct numeric(12,2) NOT NULL,
  unpaid_deduct numeric(12,2) NOT NULL,
  penalties numeric(12,2) NOT NULL,
  advance_deduct numeric(12,2) NOT NULL,
  net numeric(12,2) NOT NULL,
  lines jsonb NOT NULL DEFAULT '[]',                     -- bonuses, penalties and advances by name, for the payslip
  paid_at timestamptz,
  paid_from text CHECK (paid_from IN ('drawer', 'outside')),
  paid_by text,
  sent_at timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, payrun_id, employee_id),
  FOREIGN KEY (tenant_id, payrun_id) REFERENCES hr_payruns (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, employee_id) REFERENCES hr_employees (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX hr_payslips_person ON hr_payslips (tenant_id, employee_id);
SELECT enable_tenant_rls('hr_payslips');
