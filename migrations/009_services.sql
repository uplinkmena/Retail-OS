-- UPLINK Retail OS — M9 the businesses that sell time instead of goods: a chair, an hour, a technician's
-- bench. Appointments with free slots worked out from real working hours, the queue for people who just walk
-- in, packages paid for up front and drawn down session by session, repair tickets with the customer's own
-- approval on the quote, warranties that expire, used devices bought in — and, kept from M7 and M8, the
-- instalment book, the weekly basket, and a return that takes goods back off the shelf to a supplier.
--
-- Two rules shape this file. Anything already paid for and not yet delivered — sessions on a package, a
-- booking deposit, an instalment — is a promise the shop owes, so it gets an append-only ledger with the
-- balance on every row. And a time that is free is never stored: it is what is left of a working day after
-- the bookings, the breaks and the time off are taken out of it, worked out fresh every time it is asked for.

/* ---------- when people actually work ---------- */
CREATE TABLE work_hours (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  user_id uuid,                                        -- NULL = the branch's own day; a row = this person's
  weekday smallint NOT NULL CHECK (weekday BETWEEN 0 AND 6),   -- 0 = Sunday
  from_time time NOT NULL,
  to_time time NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE,
  CHECK (to_time > from_time)
);
CREATE INDEX work_hours_lookup ON work_hours (tenant_id, branch_id, weekday);
CREATE UNIQUE INDEX work_hours_branch_uq ON work_hours (tenant_id, branch_id, weekday, from_time) WHERE user_id IS NULL;
CREATE UNIQUE INDEX work_hours_user_uq ON work_hours (tenant_id, branch_id, user_id, weekday, from_time) WHERE user_id IS NOT NULL;
SELECT enable_tenant_rls('work_hours');

/* a day off, a holiday, an hour at the dentist — the exception that beats the timetable */
CREATE TABLE time_off (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id uuid,                                        -- NULL = the whole branch is shut
  branch_id uuid,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  reason text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id) ON DELETE CASCADE,
  CHECK (ends_at > starts_at)
);
CREATE INDEX time_off_window ON time_off (tenant_id, starts_at, ends_at);
SELECT enable_tenant_rls('time_off');

/* who can do what, and how long it takes them */
CREATE TABLE service_staff (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  product_id uuid NOT NULL,
  duration_minutes integer CHECK (duration_minutes > 0 AND duration_minutes <= 1440),  -- NULL = the service's own
  commission_pct numeric(5,2) CHECK (commission_pct >= 0 AND commission_pct <= 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX service_staff_uq ON service_staff (tenant_id, user_id, product_id);
CREATE INDEX service_staff_product ON service_staff (tenant_id, product_id);
SELECT enable_tenant_rls('service_staff');

/* ---------- the booking ---------- */
CREATE TABLE appointments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                  -- APT-000001
  branch_id uuid NOT NULL,
  customer_id uuid,
  customer_label text NOT NULL,                        -- what the day sheet reads even for a walk-in
  phone text,
  staff_id uuid,                                       -- the chair this hour belongs to
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  duration_minutes integer NOT NULL CHECK (duration_minutes > 0),
  status text NOT NULL DEFAULT 'booked'
    CHECK (status IN ('booked', 'confirmed', 'arrived', 'in_progress', 'done', 'no_show', 'cancelled')),
  source text NOT NULL DEFAULT 'staff' CHECK (source IN ('staff', 'online', 'queue', 'phone')),
  lines_count integer NOT NULL DEFAULT 0,
  total numeric(14,2) NOT NULL DEFAULT 0 CHECK (total >= 0),
  deposit_required numeric(14,2) NOT NULL DEFAULT 0 CHECK (deposit_required >= 0),
  deposit_paid numeric(14,2) NOT NULL DEFAULT 0 CHECK (deposit_paid >= 0),
  note text,
  staff_note text,
  reminded_at timestamptz,
  arrived_at timestamptz,
  started_at timestamptz,
  done_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text,
  sale_id uuid,                                        -- the invoice this became when it was done
  membership_id uuid,                                  -- paid for out of a package instead
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE SET NULL,
  FOREIGN KEY (tenant_id, staff_id) REFERENCES users (tenant_id, id) ON DELETE SET NULL,
  FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id),
  CHECK (ends_at > starts_at)
);
CREATE UNIQUE INDEX appointments_code_uq ON appointments (tenant_id, code);
CREATE INDEX appointments_day ON appointments (tenant_id, branch_id, starts_at);
CREATE INDEX appointments_staff ON appointments (tenant_id, staff_id, starts_at) WHERE staff_id IS NOT NULL;
CREATE INDEX appointments_customer ON appointments (tenant_id, customer_id, starts_at DESC) WHERE customer_id IS NOT NULL;
-- the ones that still hold a slot; everything else is history and blocks nobody
CREATE INDEX appointments_live ON appointments (tenant_id, starts_at) WHERE status IN ('booked', 'confirmed', 'arrived', 'in_progress');
CREATE TRIGGER appointments_touch BEFORE UPDATE ON appointments FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('appointments');

CREATE TABLE appointment_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  appointment_id uuid NOT NULL,
  product_id uuid NOT NULL,
  variant_id uuid NOT NULL,
  name text NOT NULL,
  duration_minutes integer NOT NULL CHECK (duration_minutes > 0),
  price numeric(14,2) NOT NULL DEFAULT 0 CHECK (price >= 0),
  sort integer NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id),
  FOREIGN KEY (tenant_id, variant_id) REFERENCES product_variants (tenant_id, id)
);
CREATE INDEX appointment_lines_doc ON appointment_lines (tenant_id, appointment_id, sort);
SELECT enable_tenant_rls('appointment_lines');

CREATE TABLE appointment_events (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  appointment_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL,
  actor_type text NOT NULL DEFAULT 'user' CHECK (actor_type IN ('user', 'customer', 'system')),
  actor_id uuid,
  actor_label text,
  note text,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX appointment_events_doc ON appointment_events (tenant_id, appointment_id, at, id);
CREATE TRIGGER appointment_events_no_update BEFORE UPDATE OR DELETE ON appointment_events FOR EACH ROW EXECUTE FUNCTION audit_append_only();
SELECT enable_tenant_rls('appointment_events');

/* ---------- the people who just walked in ---------- */
CREATE TABLE queue_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  day date NOT NULL,
  number integer NOT NULL,                             -- the number on the ticket, restarting each day
  customer_id uuid,
  customer_label text NOT NULL,
  phone text,
  product_id uuid,                                     -- what they came for, when they said
  staff_id uuid,                                       -- who they asked for, when they asked
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'called', 'serving', 'done', 'left')),
  est_minutes integer CHECK (est_minutes > 0),
  called_at timestamptz,
  started_at timestamptz,
  done_at timestamptz,
  notified_at timestamptz,                             -- "you are next" went out
  appointment_id uuid,                                 -- when a ticket turned into a booking
  note text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE SET NULL,
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id),
  FOREIGN KEY (tenant_id, staff_id) REFERENCES users (tenant_id, id) ON DELETE SET NULL,
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments (tenant_id, id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX queue_tickets_number_uq ON queue_tickets (tenant_id, branch_id, day, number);
CREATE INDEX queue_tickets_open ON queue_tickets (tenant_id, branch_id, day, status, number);
CREATE TRIGGER queue_tickets_touch BEFORE UPDATE ON queue_tickets FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('queue_tickets');

/* ---------- packages: paid for now, taken later ---------- */
CREATE TABLE membership_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('sessions', 'credit')),
  sessions integer CHECK (sessions > 0),               -- how many visits the package holds
  credit numeric(14,2) CHECK (credit > 0),             -- or how much money it is worth on the shelf
  price numeric(14,2) NOT NULL CHECK (price >= 0),
  validity_days integer CHECK (validity_days > 0),     -- NULL = it never runs out
  product_ids uuid[] NOT NULL DEFAULT '{}',            -- what it may be spent on; empty = anything
  branch_ids uuid[] NOT NULL DEFAULT '{}',
  note text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (kind <> 'sessions' OR sessions IS NOT NULL),
  CHECK (kind <> 'credit' OR credit IS NOT NULL)
);
CREATE UNIQUE INDEX membership_plans_code_uq ON membership_plans (tenant_id, upper(code));
CREATE TRIGGER membership_plans_touch BEFORE UPDATE ON membership_plans FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('membership_plans');

CREATE TABLE memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                  -- MEM-000001
  plan_id uuid,
  customer_id uuid NOT NULL,
  name text NOT NULL,                                  -- the plan's name the day it was sold
  kind text NOT NULL CHECK (kind IN ('sessions', 'credit')),
  product_ids uuid[] NOT NULL DEFAULT '{}',
  branch_ids uuid[] NOT NULL DEFAULT '{}',
  sessions_total integer NOT NULL DEFAULT 0 CHECK (sessions_total >= 0),
  sessions_used integer NOT NULL DEFAULT 0 CHECK (sessions_used >= 0),
  credit_total numeric(14,2) NOT NULL DEFAULT 0 CHECK (credit_total >= 0),
  credit_used numeric(14,2) NOT NULL DEFAULT 0 CHECK (credit_used >= 0),
  price numeric(14,2) NOT NULL DEFAULT 0 CHECK (price >= 0),
  starts_on date NOT NULL DEFAULT current_date,
  expires_on date,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'expired', 'used_up', 'cancelled')),
  sale_id uuid,
  note text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, plan_id) REFERENCES membership_plans (tenant_id, id) ON DELETE SET NULL,
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id),
  CHECK (sessions_used <= sessions_total),
  CHECK (credit_used <= credit_total)
);
CREATE UNIQUE INDEX memberships_code_uq ON memberships (tenant_id, code);
CREATE INDEX memberships_customer ON memberships (tenant_id, customer_id, status);
CREATE INDEX memberships_live ON memberships (tenant_id, expires_on) WHERE status = 'active';
CREATE TRIGGER memberships_touch BEFORE UPDATE ON memberships FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('memberships');

/* what is left on a package is the sum of these rows, and nothing else */
CREATE TABLE membership_uses (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  membership_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL CHECK (kind IN ('open', 'use', 'refund', 'adjust', 'expire')),
  sessions integer NOT NULL DEFAULT 0,                 -- − taken, + given back
  amount numeric(14,2) NOT NULL DEFAULT 0,
  sessions_left integer NOT NULL CHECK (sessions_left >= 0),
  credit_left numeric(14,2) NOT NULL CHECK (credit_left >= 0),
  appointment_id uuid,
  sale_id uuid,
  note text,
  actor_id uuid,
  actor_label text,
  FOREIGN KEY (tenant_id, membership_id) REFERENCES memberships (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments (tenant_id, id) ON DELETE SET NULL,
  FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id),
  CHECK (sessions <> 0 OR amount <> 0)
);
CREATE INDEX membership_uses_doc ON membership_uses (tenant_id, membership_id, at DESC, id DESC);
CREATE TRIGGER membership_uses_no_update BEFORE UPDATE OR DELETE ON membership_uses FOR EACH ROW EXECUTE FUNCTION audit_append_only();
SELECT enable_tenant_rls('membership_uses');

/* ---------- the bench: a device, a fault, a quote somebody agreed to ---------- */
CREATE TABLE repair_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                  -- REP-000001
  branch_id uuid NOT NULL,
  customer_id uuid,
  customer_label text NOT NULL,
  phone text,
  device text NOT NULL,                                -- "iPhone 12 أسود"
  imei text,
  unlock_note text,                                    -- the pattern or the code, as the customer gave it
  accessories text,                                    -- what came with it: شاحن، جراب
  fault text NOT NULL,                                 -- what the customer says is wrong
  diagnosis text,                                      -- what the technician found
  quote_amount numeric(14,2) CHECK (quote_amount >= 0),
  quote_note text,
  approved_at timestamptz,
  approved_by text,                                    -- the customer's own answer, and who took it
  declined_at timestamptz,
  status text NOT NULL DEFAULT 'received'
    CHECK (status IN ('received', 'diagnosing', 'waiting_approval', 'approved', 'declined', 'repairing', 'ready', 'delivered', 'irreparable', 'cancelled')),
  technician_id uuid,
  parts_total numeric(14,2) NOT NULL DEFAULT 0 CHECK (parts_total >= 0),
  labour_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (labour_amount >= 0),
  warranty_days integer NOT NULL DEFAULT 0 CHECK (warranty_days >= 0),
  promised_at timestamptz,
  ready_at timestamptz,
  delivered_at timestamptz,
  sale_id uuid,
  note text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE SET NULL,
  FOREIGN KEY (tenant_id, technician_id) REFERENCES users (tenant_id, id) ON DELETE SET NULL,
  FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id)
);
CREATE UNIQUE INDEX repair_tickets_code_uq ON repair_tickets (tenant_id, code);
CREATE INDEX repair_tickets_open ON repair_tickets (tenant_id, status, created_at DESC);
CREATE INDEX repair_tickets_customer ON repair_tickets (tenant_id, customer_id, created_at DESC) WHERE customer_id IS NOT NULL;
CREATE INDEX repair_tickets_imei ON repair_tickets (tenant_id, upper(imei)) WHERE imei IS NOT NULL;
CREATE TRIGGER repair_tickets_touch BEFORE UPDATE ON repair_tickets FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('repair_tickets');

CREATE TABLE repair_parts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  repair_id uuid NOT NULL,
  variant_id uuid NOT NULL,
  product_id uuid NOT NULL,
  name text NOT NULL,
  qty numeric(14,4) NOT NULL CHECK (qty > 0),
  unit_price numeric(14,2) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  unit_cost numeric(14,4),
  taken_at timestamptz,                                -- when it actually left the shelf
  serials text[] NOT NULL DEFAULT '{}',
  note text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, repair_id) REFERENCES repair_tickets (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, variant_id) REFERENCES product_variants (tenant_id, id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id)
);
CREATE INDEX repair_parts_doc ON repair_parts (tenant_id, repair_id);
SELECT enable_tenant_rls('repair_parts');

CREATE TABLE repair_events (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  repair_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL,
  note text,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_id uuid,
  actor_label text,
  FOREIGN KEY (tenant_id, repair_id) REFERENCES repair_tickets (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX repair_events_doc ON repair_events (tenant_id, repair_id, at, id);
CREATE TRIGGER repair_events_no_update BEFORE UPDATE OR DELETE ON repair_events FOR EACH ROW EXECUTE FUNCTION audit_append_only();
SELECT enable_tenant_rls('repair_events');

/* ---------- a promise with an end date ---------- */
CREATE TABLE warranties (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                  -- WRN-000001
  source text NOT NULL CHECK (source IN ('sale', 'repair', 'manual')),
  customer_id uuid,
  customer_label text,
  phone text,
  product_id uuid,
  variant_id uuid,
  item_label text NOT NULL,
  serial text,
  sale_id uuid,
  repair_id uuid,
  months integer CHECK (months > 0),
  starts_on date NOT NULL DEFAULT current_date,
  ends_on date NOT NULL,
  terms text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expired', 'void', 'claimed')),
  notified_at timestamptz,
  note text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE SET NULL,
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id) ON DELETE SET NULL,
  FOREIGN KEY (tenant_id, variant_id) REFERENCES product_variants (tenant_id, id) ON DELETE SET NULL,
  FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id),
  FOREIGN KEY (tenant_id, repair_id) REFERENCES repair_tickets (tenant_id, id) ON DELETE SET NULL,
  CHECK (ends_on >= starts_on)
);
CREATE UNIQUE INDEX warranties_code_uq ON warranties (tenant_id, code);
CREATE INDEX warranties_ending ON warranties (tenant_id, ends_on) WHERE status = 'active';
CREATE INDEX warranties_serial ON warranties (tenant_id, upper(serial)) WHERE serial IS NOT NULL;
CREATE INDEX warranties_customer ON warranties (tenant_id, customer_id) WHERE customer_id IS NOT NULL;
CREATE TRIGGER warranties_touch BEFORE UPDATE ON warranties FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('warranties');

/* ---------- buying a used device in ---------- */
CREATE TABLE trade_ins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                  -- TIN-000001
  branch_id uuid NOT NULL,
  customer_id uuid,
  customer_label text NOT NULL,
  phone text,
  device text NOT NULL,
  imei text,
  grade text NOT NULL DEFAULT 'good' CHECK (grade IN ('new', 'excellent', 'good', 'fair', 'poor', 'parts')),
  checks jsonb NOT NULL DEFAULT '{}'::jsonb,           -- the inspection: screen, battery, camera, …
  offered numeric(14,2) NOT NULL DEFAULT 0 CHECK (offered >= 0),
  status text NOT NULL DEFAULT 'quoted' CHECK (status IN ('quoted', 'accepted', 'rejected', 'received', 'cancelled')),
  payout text CHECK (payout IN ('cash', 'credit')),    -- cash out of the drawer, or credit on their account
  variant_id uuid,                                     -- the used-stock item it was booked in as
  warehouse_id uuid,
  received_at timestamptz,
  note text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE SET NULL,
  FOREIGN KEY (tenant_id, variant_id) REFERENCES product_variants (tenant_id, id),
  FOREIGN KEY (tenant_id, warehouse_id) REFERENCES warehouses (tenant_id, id)
);
CREATE UNIQUE INDEX trade_ins_code_uq ON trade_ins (tenant_id, code);
CREATE INDEX trade_ins_open ON trade_ins (tenant_id, status, created_at DESC);
CREATE UNIQUE INDEX trade_ins_imei_uq ON trade_ins (tenant_id, upper(imei)) WHERE imei IS NOT NULL AND status IN ('quoted', 'accepted', 'received');
CREATE TRIGGER trade_ins_touch BEFORE UPDATE ON trade_ins FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('trade_ins');

/* ---------- paying over months (kept from M7) ---------- */
CREATE TABLE installment_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                  -- INS-000001
  customer_id uuid NOT NULL,
  sale_id uuid,
  total numeric(14,2) NOT NULL CHECK (total > 0),      -- what is being paid off, after the down payment
  down_payment numeric(14,2) NOT NULL DEFAULT 0 CHECK (down_payment >= 0),
  months integer NOT NULL CHECK (months BETWEEN 1 AND 60),
  fee_pct numeric(5,2) NOT NULL DEFAULT 0 CHECK (fee_pct >= 0 AND fee_pct <= 100),
  monthly numeric(14,2) NOT NULL CHECK (monthly > 0),
  first_due_on date NOT NULL,
  guarantor jsonb,                                     -- name, phone, id number — what the shop wrote down
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'settled', 'defaulted', 'cancelled')),
  note text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id)
);
CREATE UNIQUE INDEX installment_plans_code_uq ON installment_plans (tenant_id, code);
CREATE INDEX installment_plans_customer ON installment_plans (tenant_id, customer_id, status);
CREATE TRIGGER installment_plans_touch BEFORE UPDATE ON installment_plans FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('installment_plans');

CREATE TABLE installment_dues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  plan_id uuid NOT NULL,
  no integer NOT NULL CHECK (no > 0),
  due_on date NOT NULL,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  paid_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  paid_at timestamptz,
  status text NOT NULL DEFAULT 'due' CHECK (status IN ('due', 'partial', 'paid', 'waived')),
  reminded_at timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, plan_id) REFERENCES installment_plans (tenant_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX installment_dues_uq ON installment_dues (tenant_id, plan_id, no);
CREATE INDEX installment_dues_calendar ON installment_dues (tenant_id, due_on) WHERE status IN ('due', 'partial');
SELECT enable_tenant_rls('installment_dues');

/* ---------- the same basket every week (kept from M6) ---------- */
CREATE TABLE recurring_baskets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  name text,
  type text NOT NULL DEFAULT 'delivery' CHECK (type IN ('delivery', 'pickup')),
  address_id uuid,
  lines jsonb NOT NULL,                                -- [{variant_id, qty}] — priced fresh every time
  weekday smallint NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  at_time time NOT NULL DEFAULT '10:00',
  next_ask_at timestamptz NOT NULL,
  last_asked_at timestamptz,
  last_order_id uuid,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, address_id) REFERENCES customer_addresses (tenant_id, id) ON DELETE SET NULL,
  FOREIGN KEY (tenant_id, last_order_id) REFERENCES orders (tenant_id, id) ON DELETE SET NULL
);
CREATE INDEX recurring_baskets_due ON recurring_baskets (tenant_id, next_ask_at) WHERE status = 'active';
CREATE INDEX recurring_baskets_customer ON recurring_baskets (tenant_id, customer_id);
CREATE TRIGGER recurring_baskets_touch BEFORE UPDATE ON recurring_baskets FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('recurring_baskets');

/* ---------- sending goods back to a supplier (kept from M8) ---------- */
CREATE TABLE supplier_returns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                  -- SRT-000001
  supplier_id uuid NOT NULL,
  warehouse_id uuid NOT NULL,
  purchase_order_id uuid,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'cancelled')),
  total numeric(14,2) NOT NULL DEFAULT 0 CHECK (total >= 0),
  lines_count integer NOT NULL DEFAULT 0,
  sent_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, supplier_id) REFERENCES suppliers (tenant_id, id),
  FOREIGN KEY (tenant_id, warehouse_id) REFERENCES warehouses (tenant_id, id),
  FOREIGN KEY (tenant_id, purchase_order_id) REFERENCES purchase_orders (tenant_id, id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX supplier_returns_code_uq ON supplier_returns (tenant_id, code);
CREATE INDEX supplier_returns_supplier ON supplier_returns (tenant_id, supplier_id, created_at DESC);
CREATE TRIGGER supplier_returns_touch BEFORE UPDATE ON supplier_returns FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('supplier_returns');

CREATE TABLE supplier_return_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  return_id uuid NOT NULL,
  variant_id uuid NOT NULL,
  product_id uuid NOT NULL,
  name text NOT NULL,
  qty numeric(14,4) NOT NULL CHECK (qty > 0),
  unit_cost numeric(14,4) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  serials text[] NOT NULL DEFAULT '{}',
  note text,
  sort integer NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, return_id) REFERENCES supplier_returns (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, variant_id) REFERENCES product_variants (tenant_id, id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id)
);
CREATE INDEX supplier_return_lines_doc ON supplier_return_lines (tenant_id, return_id, sort);
SELECT enable_tenant_rls('supplier_return_lines');

/* ---------- what the rest of the system needs to know about all this ---------- */
ALTER TABLE sales ADD COLUMN appointment_id uuid;
ALTER TABLE sales ADD COLUMN repair_id uuid;
ALTER TABLE sales ADD COLUMN deposit_total numeric(14,2) NOT NULL DEFAULT 0 CHECK (deposit_total >= 0);
-- a package was paid for the day it was sold, so what it covers today is revenue already taken, not new money:
-- it comes off this invoice as its own kind of discount and is never counted against a cashier's limit
ALTER TABLE sales ADD COLUMN membership_id uuid;
ALTER TABLE sales ADD COLUMN membership_discount numeric(14,2) NOT NULL DEFAULT 0 CHECK (membership_discount >= 0);
ALTER TABLE sales ADD CONSTRAINT sales_membership_fk FOREIGN KEY (tenant_id, membership_id) REFERENCES memberships (tenant_id, id) ON DELETE SET NULL;
ALTER TABLE sales ADD CONSTRAINT sales_appointment_fk FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments (tenant_id, id) ON DELETE SET NULL;
ALTER TABLE sales ADD CONSTRAINT sales_repair_fk FOREIGN KEY (tenant_id, repair_id) REFERENCES repair_tickets (tenant_id, id) ON DELETE SET NULL;

-- money already in the drawer pays for the rest of the job: a deposit is not a discount and not new cash
ALTER TABLE sale_payments DROP CONSTRAINT sale_payments_method_check;
ALTER TABLE sale_payments ADD CONSTRAINT sale_payments_method_check CHECK (method IN ('cash', 'card', 'wallet', 'transfer', 'credit', 'deposit'));

-- goods going back to a supplier are their own kind of movement, not a mystery write-off
ALTER TABLE stock_moves DROP CONSTRAINT stock_moves_reason_check;
ALTER TABLE stock_moves ADD CONSTRAINT stock_moves_reason_check CHECK (reason IN ('opening', 'receive', 'found', 'correction', 'damage', 'loss', 'expired', 'consume', 'transfer_out', 'transfer_in', 'count', 'purchase', 'purchase_return', 'sale', 'sale_return', 'repair'));
ALTER TABLE stock_moves DROP CONSTRAINT stock_moves_doc_type_check;
ALTER TABLE stock_moves ADD CONSTRAINT stock_moves_doc_type_check CHECK (doc_type IN ('adjustment', 'transfer', 'count', 'purchase', 'purchase_return', 'sale', 'repair', 'trade_in'));
