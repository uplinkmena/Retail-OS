-- UPLINKO Retail OS — M35 the tutoring centre (سنتر دروس). docs/TUTORING.md
--
-- Groups by subject, teacher and grade meet on fixed days; a student is enrolled in groups and carries a card with a code;
-- the card at the door marks the student present in today's group; the month's fee is collected into the drawer as an
-- invoice; parents hear of an absence and of a grade on WhatsApp; each teacher takes a share of their groups' fees.

CREATE TABLE tu_teachers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  phone text,
  subject text,
  share_pct numeric(5,2) NOT NULL DEFAULT 70 CHECK (share_pct BETWEEN 0 AND 100),   -- the teacher's part of the fees
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
SELECT enable_tenant_rls('tu_teachers');

CREATE TABLE tu_groups (                              -- «فيزياء تالتة ثانوي — مستر أحمد — سبت وتلات 4»
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  subject text NOT NULL,
  grade text NOT NULL,
  teacher_id uuid,
  room text,
  days smallint[] NOT NULL DEFAULT '{}',              -- 0 = Sunday … 6 = Saturday
  starts_at time NOT NULL DEFAULT '16:00',
  minutes integer NOT NULL DEFAULT 120 CHECK (minutes BETWEEN 15 AND 600),
  monthly_fee numeric(14,2) NOT NULL DEFAULT 0 CHECK (monthly_fee >= 0),
  capacity integer,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, teacher_id) REFERENCES tu_teachers (tenant_id, id)
);
SELECT enable_tenant_rls('tu_groups');

CREATE TABLE tu_students (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                 -- on the card: ST-00042
  name text NOT NULL,
  grade text,
  school text,
  phone text,
  parent_name text,
  parent_phone text,
  notes text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'left')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);
SELECT enable_tenant_rls('tu_students');

CREATE TABLE tu_enrollments (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  student_id uuid NOT NULL,
  group_id uuid NOT NULL,
  fee numeric(14,2) CHECK (fee >= 0),                 -- a fee of its own (a brother, a top student); NULL = the group's
  joined_on date NOT NULL DEFAULT current_date,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'left')),
  PRIMARY KEY (tenant_id, student_id, group_id),
  FOREIGN KEY (tenant_id, student_id) REFERENCES tu_students (tenant_id, id),
  FOREIGN KEY (tenant_id, group_id) REFERENCES tu_groups (tenant_id, id)
);
SELECT enable_tenant_rls('tu_enrollments');

CREATE TABLE tu_attendance (                          -- present in a group on a day; once
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  group_id uuid NOT NULL,
  student_id uuid NOT NULL,
  on_date date NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  how text NOT NULL DEFAULT 'card' CHECK (how IN ('card', 'hand')),
  by_label text,
  UNIQUE (tenant_id, group_id, student_id, on_date)
);
SELECT enable_tenant_rls('tu_attendance');
CREATE INDEX tu_attendance_day ON tu_attendance (tenant_id, on_date, group_id);

CREATE TABLE tu_fees (                                -- a month's fee, paid; the invoice is an ordinary sale
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  student_id uuid NOT NULL,
  group_id uuid NOT NULL,
  month text NOT NULL CHECK (month ~ '^\d{4}-\d{2}$'),
  amount numeric(14,2) NOT NULL CHECK (amount >= 0),
  method text NOT NULL,
  sale_id uuid,
  by_label text,
  paid_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, student_id, group_id, month)
);
SELECT enable_tenant_rls('tu_fees');

CREATE TABLE tu_grades (                              -- a test's mark: «امتحان الشهر 18 من 20»
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  group_id uuid NOT NULL,
  student_id uuid NOT NULL,
  title text NOT NULL,
  score numeric(6,2) NOT NULL CHECK (score >= 0),
  out_of numeric(6,2) NOT NULL CHECK (out_of > 0),
  on_date date NOT NULL DEFAULT current_date,
  by_label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (score <= out_of)
);
SELECT enable_tenant_rls('tu_grades');

CREATE TABLE tu_payouts (                             -- a teacher's share of a month, paid
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  teacher_id uuid NOT NULL,
  month text NOT NULL CHECK (month ~ '^\d{4}-\d{2}$'),
  fees numeric(14,2) NOT NULL,
  share_pct numeric(5,2) NOT NULL,
  amount numeric(14,2) NOT NULL CHECK (amount >= 0),
  method text NOT NULL,
  by_label text,
  paid_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, teacher_id, month),
  FOREIGN KEY (tenant_id, teacher_id) REFERENCES tu_teachers (tenant_id, id)
);
SELECT enable_tenant_rls('tu_payouts');
