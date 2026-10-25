-- UPLINKO Retail OS — M21: the nursery (حضانة), sold as its own product. docs/NURSERY.md has the why.
--
-- The child is its own record, not a customer: a customer is somebody with a phone who can sign into the
-- parents' app and pay. The people on a child's list (mother, father, grandmother, the driver) are
-- nursery_people — one person, one pickup pass, however many children they collect — linked to each child
-- with what they may do for that child. A child is released only to a person on that child's list.

-- photos of children are private: a kind of their own, never served by the public /media door
ALTER TABLE media_assets DROP CONSTRAINT IF EXISTS media_assets_kind_check;
ALTER TABLE media_assets ADD CONSTRAINT media_assets_kind_check
  CHECK (kind IN ('logo', 'favicon', 'product', 'category', 'avatar', 'document', 'payment_proof', 'order_photo', 'nursery'));

-- ---------------------------------------------------------------- rooms (الفصول)
CREATE TABLE nursery_rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  name text NOT NULL,                                -- «الرُّضّع», «Baby class», «KG1»
  age_from_months integer NOT NULL DEFAULT 0 CHECK (age_from_months >= 0),
  age_to_months integer NOT NULL DEFAULT 72 CHECK (age_to_months >= 0),
  capacity integer NOT NULL DEFAULT 20 CHECK (capacity > 0),
  ratio integer NOT NULL DEFAULT 8 CHECK (ratio > 0),       -- children per teacher before the room is short-staffed
  color text,
  sort integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id)
);
CREATE UNIQUE INDEX nursery_rooms_name_uq ON nursery_rooms (tenant_id, branch_id, lower(name)) WHERE status = 'active';
SELECT enable_tenant_rls('nursery_rooms');

CREATE TABLE nursery_room_staff (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  room_id uuid NOT NULL,
  user_id uuid NOT NULL,
  role text NOT NULL DEFAULT 'lead' CHECK (role IN ('lead', 'assistant')),
  PRIMARY KEY (tenant_id, room_id, user_id),
  FOREIGN KEY (tenant_id, room_id) REFERENCES nursery_rooms (tenant_id, id) ON DELETE CASCADE
);
SELECT enable_tenant_rls('nursery_room_staff');

-- ---------------------------------------------------------------- the child
CREATE TABLE nursery_children (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                -- K-482913: on the child card, typed or scanned at the gate
  name text NOT NULL,
  nickname text,                                     -- what the room calls them
  birthdate date,
  gender text CHECK (gender IN ('m', 'f')),
  photo_media_id uuid,
  branch_id uuid NOT NULL,
  room_id uuid,
  status text NOT NULL DEFAULT 'enrolled' CHECK (status IN ('waitlist', 'enrolled', 'withdrawn', 'graduated')),
  program text NOT NULL DEFAULT 'full' CHECK (program IN ('full', 'half', 'custom')),
  days integer[] NOT NULL DEFAULT '{0,1,2,3,4}',     -- the days of the week the child comes (Sunday = 0)
  starts_on date,
  left_on date,
  left_reason text,
  allergies jsonb NOT NULL DEFAULT '[]',             -- [{name, severity: 'mild' | 'severe', note}]
  medical_notes text,
  diet text,                                         -- «من غير لبن», «نباتي»
  blood_type text,
  doctor_name text,
  doctor_phone text,
  notes text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id),
  FOREIGN KEY (tenant_id, room_id) REFERENCES nursery_rooms (tenant_id, id)
);
CREATE INDEX nursery_children_room ON nursery_children (tenant_id, room_id) WHERE status = 'enrolled';
SELECT enable_tenant_rls('nursery_children');

-- ---------------------------------------------------------------- the people on a child's list
CREATE TABLE nursery_people (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id uuid,                                  -- set when they have the app / pay; NULL for the driver or a grandmother
  name text NOT NULL,
  phone text,
  photo_media_id uuid,                               -- what the gate looks at before letting a child go
  id_hint text,                                      -- the last digits of a national ID, checked by eye
  pass_code text NOT NULL,                           -- P-482913: on the pickup pass
  pass_token_hash text NOT NULL,
  pass_token_sealed text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'blocked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, pass_code),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE SET NULL (customer_id)
);
CREATE UNIQUE INDEX nursery_people_customer_uq ON nursery_people (tenant_id, customer_id) WHERE customer_id IS NOT NULL;
CREATE UNIQUE INDEX nursery_people_pass_uq ON nursery_people (pass_token_hash);
SELECT enable_tenant_rls('nursery_people');

CREATE TABLE nursery_child_people (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  child_id uuid NOT NULL,
  person_id uuid NOT NULL,
  relation text NOT NULL DEFAULT 'other' CHECK (relation IN ('mother', 'father', 'grandparent', 'sibling', 'relative', 'driver', 'nanny', 'other')),
  is_payer boolean NOT NULL DEFAULT false,           -- the bills go to them
  can_pickup boolean NOT NULL DEFAULT true,
  receives_updates boolean NOT NULL DEFAULT true,    -- WhatsApp: in, out, the day report, incidents
  sort integer NOT NULL DEFAULT 0,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, child_id, person_id),
  FOREIGN KEY (tenant_id, child_id) REFERENCES nursery_children (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, person_id) REFERENCES nursery_people (tenant_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX nursery_child_payer_uq ON nursery_child_people (tenant_id, child_id) WHERE is_payer;
SELECT enable_tenant_rls('nursery_child_people');

-- ---------------------------------------------------------------- the day: attendance and the gate
CREATE TABLE nursery_attendance (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  child_id uuid NOT NULL,
  day date NOT NULL,
  room_id uuid,
  status text NOT NULL CHECK (status IN ('present', 'absent', 'excused')),
  in_at timestamptz,
  in_by_label text,
  dropped_by_person_id uuid,
  dropped_by_label text,
  out_at timestamptz,
  out_by_label text,
  picked_by_person_id uuid,
  picked_by_label text,
  excuse text,                                       -- «عنده برد», from the parent's app or the desk
  excused_by text CHECK (excused_by IN ('parent', 'staff')),
  late_minutes integer NOT NULL DEFAULT 0,
  alerted_at timestamptz,                            -- the absence message went
  PRIMARY KEY (tenant_id, child_id, day),
  FOREIGN KEY (tenant_id, child_id) REFERENCES nursery_children (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX nursery_attendance_day ON nursery_attendance (tenant_id, day);
SELECT enable_tenant_rls('nursery_attendance');

CREATE TABLE nursery_gate_log (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id uuid,
  child_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('in', 'out', 'refused', 'override', 'excused', 'undo')),
  person_id uuid,
  person_label text,
  reason text,
  at timestamptz NOT NULL DEFAULT now(),
  by_id uuid,
  by_label text,
  FOREIGN KEY (tenant_id, child_id) REFERENCES nursery_children (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX nursery_gate_log_day ON nursery_gate_log (tenant_id, at DESC);
CREATE TRIGGER nursery_gate_log_append_only BEFORE UPDATE OR DELETE ON nursery_gate_log FOR EACH ROW EXECUTE FUNCTION audit_append_only();
SELECT enable_tenant_rls('nursery_gate_log');

-- ---------------------------------------------------------------- the day book
CREATE TABLE nursery_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  child_id uuid NOT NULL,
  day date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('meal', 'nap', 'toilet', 'mood', 'activity', 'health', 'note', 'photo')),
  payload jsonb NOT NULL DEFAULT '{}',               -- meal {meal, amount}; nap {from, to}; toilet {what}; mood {mood}; activity {title}; health {temp}
  text text,
  media_ids uuid[] NOT NULL DEFAULT '{}',
  group_id uuid,                                     -- one entry written for several children at once
  for_parents boolean NOT NULL DEFAULT true,
  at timestamptz NOT NULL DEFAULT now(),
  by_id uuid,
  by_label text,
  deleted_at timestamptz,
  deleted_by text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, child_id) REFERENCES nursery_children (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX nursery_entries_day ON nursery_entries (tenant_id, child_id, day, at);
CREATE INDEX nursery_entries_media ON nursery_entries USING gin (media_ids);
SELECT enable_tenant_rls('nursery_entries');

CREATE TABLE nursery_day_reports (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  child_id uuid NOT NULL,
  day date NOT NULL,
  body text NOT NULL,
  sent_at timestamptz,
  sent_by_label text,
  PRIMARY KEY (tenant_id, child_id, day),
  FOREIGN KEY (tenant_id, child_id) REFERENCES nursery_children (tenant_id, id) ON DELETE CASCADE
);
SELECT enable_tenant_rls('nursery_day_reports');

-- ---------------------------------------------------------------- health
CREATE TABLE nursery_medications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  child_id uuid NOT NULL,
  name text NOT NULL,
  dose text NOT NULL,                                -- «5 مل», «نص قرص»
  times text[] NOT NULL DEFAULT '{}',                -- ['10:00', '13:00'] on the nursery's clock
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  instructions text,
  consent_person_id uuid,
  consent_label text NOT NULL,                       -- who asked for it, as it was written at the time
  consent_at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL DEFAULT 'staff' CHECK (source IN ('staff', 'parent_app')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'stopped')),
  created_by_label text,
  UNIQUE (tenant_id, id),
  CHECK (ends_on >= starts_on),
  FOREIGN KEY (tenant_id, child_id) REFERENCES nursery_children (tenant_id, id) ON DELETE CASCADE
);
SELECT enable_tenant_rls('nursery_medications');

CREATE TABLE nursery_med_doses (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  medication_id uuid NOT NULL,
  child_id uuid NOT NULL,
  slot text,                                         -- the scheduled time it answers ('10:00'), NULL for an extra dose
  given boolean NOT NULL DEFAULT true,               -- false = not given, with the reason
  note text,
  at timestamptz NOT NULL DEFAULT now(),
  by_id uuid,
  by_label text,
  FOREIGN KEY (tenant_id, medication_id) REFERENCES nursery_medications (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX nursery_med_doses_med ON nursery_med_doses (tenant_id, medication_id, at);
CREATE TRIGGER nursery_med_doses_append_only BEFORE UPDATE OR DELETE ON nursery_med_doses FOR EACH ROW EXECUTE FUNCTION audit_append_only();
SELECT enable_tenant_rls('nursery_med_doses');

CREATE TABLE nursery_incidents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,
  child_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL CHECK (kind IN ('fall', 'bite', 'injury', 'illness', 'allergy', 'behaviour', 'other')),
  severity text NOT NULL DEFAULT 'minor' CHECK (severity IN ('minor', 'moderate', 'serious')),
  description text NOT NULL,
  action_taken text NOT NULL,
  witness text,
  by_id uuid,
  by_label text,
  parent_told_at timestamptz,
  parent_ack_at timestamptz,
  parent_ack_label text,
  parent_comment text,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, child_id) REFERENCES nursery_children (tenant_id, id) ON DELETE CASCADE
);
SELECT enable_tenant_rls('nursery_incidents');

CREATE TABLE nursery_vaccines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  child_id uuid NOT NULL,
  name text NOT NULL,
  given_on date,
  next_due_on date,
  note text,
  reminded_at timestamptz,
  FOREIGN KEY (tenant_id, child_id) REFERENCES nursery_children (tenant_id, id) ON DELETE CASCADE
);
SELECT enable_tenant_rls('nursery_vaccines');

-- ---------------------------------------------------------------- fees and bills
CREATE TABLE nursery_fees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,                                -- «مصروفات شهرية — يوم كامل», «اشتراك الباص»
  kind text NOT NULL CHECK (kind IN ('tuition', 'registration', 'bus', 'activity', 'meals', 'item', 'other')),
  period text NOT NULL DEFAULT 'monthly' CHECK (period IN ('monthly', 'once')),
  program text CHECK (program IN ('full', 'half', 'custom')),     -- a tuition fee belongs to a program
  amount numeric(14,2) NOT NULL CHECK (amount >= 0),
  sibling_discount boolean NOT NULL DEFAULT true,    -- the sibling discount applies to this fee
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  sort integer NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, id)
);
SELECT enable_tenant_rls('nursery_fees');

CREATE TABLE nursery_child_fees (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  child_id uuid NOT NULL,
  fee_id uuid NOT NULL,
  amount numeric(14,2) CHECK (amount IS NULL OR amount >= 0),     -- NULL = the fee's own amount
  discount_pct numeric(5,2) NOT NULL DEFAULT 0 CHECK (discount_pct BETWEEN 0 AND 100),
  billed_once boolean NOT NULL DEFAULT false,        -- a one-off fee goes on one bill only
  PRIMARY KEY (tenant_id, child_id, fee_id),
  FOREIGN KEY (tenant_id, child_id) REFERENCES nursery_children (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, fee_id) REFERENCES nursery_fees (tenant_id, id)
);
SELECT enable_tenant_rls('nursery_child_fees');

CREATE TABLE nursery_charges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  child_id uuid NOT NULL,
  kind text NOT NULL DEFAULT 'other' CHECK (kind IN ('late', 'item', 'other')),
  name text NOT NULL,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  day date NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'billed', 'waived')),
  bill_id uuid,
  by_label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, child_id) REFERENCES nursery_children (tenant_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX nursery_charges_late_uq ON nursery_charges (tenant_id, child_id, day) WHERE kind = 'late';
SELECT enable_tenant_rls('nursery_charges');

CREATE TABLE nursery_bills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                -- NB-000123
  child_id uuid NOT NULL,
  payer_customer_id uuid,
  period text NOT NULL CHECK (period ~ '^\d{4}-\d{2}$'),
  lines jsonb NOT NULL DEFAULT '[]',                 -- [{name, kind, amount, discount}]
  subtotal numeric(14,2) NOT NULL DEFAULT 0,
  discount numeric(14,2) NOT NULL DEFAULT 0,
  total numeric(14,2) NOT NULL DEFAULT 0 CHECK (total >= 0),
  paid numeric(14,2) NOT NULL DEFAULT 0 CHECK (paid >= 0),
  due_on date NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'partial', 'paid', 'void')),
  issued_at timestamptz NOT NULL DEFAULT now(),
  issued_by_label text,
  sent_at timestamptz,
  reminded_at timestamptz,
  void_reason text,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  CHECK (paid <= total),
  FOREIGN KEY (tenant_id, child_id) REFERENCES nursery_children (tenant_id, id)
);
CREATE UNIQUE INDEX nursery_bills_period_uq ON nursery_bills (tenant_id, child_id, period) WHERE status <> 'void';
CREATE INDEX nursery_bills_open ON nursery_bills (tenant_id, status, due_on);
SELECT enable_tenant_rls('nursery_bills');

CREATE TABLE nursery_bill_payments (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  bill_id uuid NOT NULL,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  sale_id uuid NOT NULL,                             -- the invoice that took the money at a till
  at timestamptz NOT NULL DEFAULT now(),
  by_label text,
  FOREIGN KEY (tenant_id, bill_id) REFERENCES nursery_bills (tenant_id, id)
);
CREATE TRIGGER nursery_bill_payments_append_only BEFORE UPDATE OR DELETE ON nursery_bill_payments FOR EACH ROW EXECUTE FUNCTION audit_append_only();
SELECT enable_tenant_rls('nursery_bill_payments');

-- ---------------------------------------------------------------- the bus
CREATE TABLE nursery_bus_routes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  name text NOT NULL,                                -- «خط المعادي»
  vehicle text,                                      -- plate / description
  driver_name text,
  driver_phone text,
  supervisor_id uuid,                                -- the staff member who runs the trip on her phone
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id)
);
SELECT enable_tenant_rls('nursery_bus_routes');

CREATE TABLE nursery_bus_stops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  route_id uuid NOT NULL,
  name text NOT NULL,                                -- «ميدان الحرية — قدام البنك»
  sort integer NOT NULL DEFAULT 0,
  am_time text,                                      -- '07:10'
  pm_time text,                                      -- '15:20'
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, route_id) REFERENCES nursery_bus_routes (tenant_id, id) ON DELETE CASCADE
);
SELECT enable_tenant_rls('nursery_bus_stops');

CREATE TABLE nursery_bus_riders (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  child_id uuid NOT NULL,
  route_id uuid NOT NULL,
  stop_id uuid NOT NULL,
  am boolean NOT NULL DEFAULT true,
  pm boolean NOT NULL DEFAULT true,
  PRIMARY KEY (tenant_id, child_id),
  FOREIGN KEY (tenant_id, child_id) REFERENCES nursery_children (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, route_id) REFERENCES nursery_bus_routes (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, stop_id) REFERENCES nursery_bus_stops (tenant_id, id) ON DELETE CASCADE
);
SELECT enable_tenant_rls('nursery_bus_riders');

CREATE TABLE nursery_bus_trips (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  route_id uuid NOT NULL,
  day date NOT NULL,
  run text NOT NULL CHECK (run IN ('am', 'pm')),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  by_label text,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, route_id, day, run),
  FOREIGN KEY (tenant_id, route_id) REFERENCES nursery_bus_routes (tenant_id, id) ON DELETE CASCADE
);
SELECT enable_tenant_rls('nursery_bus_trips');

CREATE TABLE nursery_bus_events (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  trip_id uuid NOT NULL,
  stop_id uuid,
  child_id uuid,
  kind text NOT NULL CHECK (kind IN ('near', 'boarded', 'dropped', 'no_show')),
  at timestamptz NOT NULL DEFAULT now(),
  by_label text,
  FOREIGN KEY (tenant_id, trip_id) REFERENCES nursery_bus_trips (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX nursery_bus_events_trip ON nursery_bus_events (tenant_id, trip_id, at);
CREATE TRIGGER nursery_bus_events_append_only BEFORE UPDATE OR DELETE ON nursery_bus_events FOR EACH ROW EXECUTE FUNCTION audit_append_only();
SELECT enable_tenant_rls('nursery_bus_events');

-- ---------------------------------------------------------------- staff on the floor
CREATE TABLE nursery_staff_days (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  day date NOT NULL,
  room_id uuid,
  in_at timestamptz NOT NULL DEFAULT now(),
  out_at timestamptz,
  PRIMARY KEY (tenant_id, user_id, day)
);
SELECT enable_tenant_rls('nursery_staff_days');

-- ---------------------------------------------------------------- enquiries (before there is a child)
CREATE TABLE nursery_enquiries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,
  child_name text NOT NULL,
  birthdate date,
  parent_name text NOT NULL,
  phone text NOT NULL,
  program text CHECK (program IN ('full', 'half', 'custom')),
  wanted_start date,
  source text NOT NULL DEFAULT 'phone' CHECK (source IN ('web', 'phone', 'walk_in', 'referral')),
  note text,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'visit', 'waitlist', 'enrolled', 'lost')),
  follow_up_on date,
  child_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);
CREATE INDEX nursery_enquiries_open ON nursery_enquiries (tenant_id, status, created_at DESC);
SELECT enable_tenant_rls('nursery_enquiries');
