-- UPLINKO Retail OS — M22 the events hall (قاعة المناسبات) and M23 rental (التأجير). docs/EVENTS_RENTAL.md.
--
-- One engine under both: a thing booked for a time, a deposit held against it, one invoice that settles it.
-- The database itself refuses a double booking — of a hall for overlapping hours, of a rental piece for
-- overlapping days (cleaning days included) — so no screen, race or retry can sell the same thing twice.

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- ================================================================ the events hall
CREATE TABLE event_spaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  name text NOT NULL,                                -- «القاعة الكبرى», «الجاردن», «الروف»
  capacity integer NOT NULL DEFAULT 200 CHECK (capacity > 0),
  min_guests integer NOT NULL DEFAULT 0 CHECK (min_guests >= 0),
  sessions jsonb NOT NULL DEFAULT '[{"key":"day","name":"فترة صباحي","from":"12:00","to":"17:00"},{"key":"night","name":"فترة مسائي","from":"19:00","to":"01:00"}]',
  price numeric(14,2) NOT NULL DEFAULT 0 CHECK (price >= 0),       -- the hall itself, per session
  color text,
  sort integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id)
);
SELECT enable_tenant_rls('event_spaces');

CREATE TABLE event_packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,                                -- «باقة الفضة»
  per_guest numeric(14,2) NOT NULL DEFAULT 0 CHECK (per_guest >= 0),
  fixed numeric(14,2) NOT NULL DEFAULT 0 CHECK (fixed >= 0),
  includes text[] NOT NULL DEFAULT '{}',             -- «بوفيه مفتوح», «كوشة», «دي جي», «تصوير»
  min_guests integer NOT NULL DEFAULT 0,
  sort integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  UNIQUE (tenant_id, id)
);
SELECT enable_tenant_rls('event_packages');

CREATE TABLE event_extras (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,                                -- «زفة», «تورتة», «ألعاب نارية»
  price numeric(14,2) NOT NULL CHECK (price >= 0),
  per_guest boolean NOT NULL DEFAULT false,
  sort integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  UNIQUE (tenant_id, id)
);
SELECT enable_tenant_rls('event_extras');

CREATE TABLE event_bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                -- EVT-00012
  branch_id uuid NOT NULL,
  space_id uuid NOT NULL,
  customer_id uuid,
  customer_label text NOT NULL,
  phone text,
  kind text NOT NULL DEFAULT 'wedding' CHECK (kind IN ('wedding', 'engagement', 'birthday', 'aqiqa', 'graduation', 'conference', 'other')),
  title text,                                        -- «فرح أحمد ونورهان»
  day date NOT NULL,                                 -- the calendar day it is shown on
  session_key text,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  guests integer NOT NULL DEFAULT 0 CHECK (guests >= 0),
  package_id uuid,
  lines jsonb NOT NULL DEFAULT '[]',                 -- [{name, qty, unit, amount}] — the price as agreed
  extras jsonb NOT NULL DEFAULT '[]',                -- [{id, qty}] — what was picked, so an edit starts from it
  subtotal numeric(14,2) NOT NULL DEFAULT 0,
  discount numeric(14,2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  total numeric(14,2) NOT NULL DEFAULT 0 CHECK (total >= 0),
  deposit_required numeric(14,2) NOT NULL DEFAULT 0 CHECK (deposit_required >= 0),
  paid numeric(14,2) NOT NULL DEFAULT 0 CHECK (paid >= 0),         -- held against the booking
  refunded numeric(14,2) NOT NULL DEFAULT 0 CHECK (refunded >= 0),
  status text NOT NULL DEFAULT 'hold' CHECK (status IN ('request', 'hold', 'confirmed', 'done', 'cancelled')),
  hold_until timestamptz,                            -- a hold that is not confirmed by then frees the date
  source text NOT NULL DEFAULT 'staff' CHECK (source IN ('staff', 'online')),
  coordinator_id uuid,
  notes text,
  sale_id uuid,                                      -- the invoice that closed it
  cancelled_reason text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  reminded_week_at timestamptz,
  reminded_day_at timestamptz,
  reminded_balance_at timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  CHECK (ends_at > starts_at),
  CHECK (paid >= refunded),
  FOREIGN KEY (tenant_id, space_id) REFERENCES event_spaces (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id),
  -- one hall, one live booking at a time
  EXCLUDE USING gist (tenant_id WITH =, space_id WITH =, tstzrange(starts_at, ends_at) WITH &&) WHERE (status IN ('hold', 'confirmed', 'done'))
);
CREATE INDEX event_bookings_day ON event_bookings (tenant_id, day);
SELECT enable_tenant_rls('event_bookings');

CREATE TABLE event_payments (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  booking_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('in', 'refund')),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  method text NOT NULL CHECK (method IN ('cash', 'card', 'wallet', 'transfer')),
  reference text,
  shift_id uuid,                                     -- the drawer that took or paid back the cash
  at timestamptz NOT NULL DEFAULT now(),
  by_label text,
  FOREIGN KEY (tenant_id, booking_id) REFERENCES event_bookings (tenant_id, id)
);
CREATE INDEX event_payments_booking ON event_payments (tenant_id, booking_id, at);
CREATE TRIGGER event_payments_append_only BEFORE UPDATE OR DELETE ON event_payments FOR EACH ROW EXECUTE FUNCTION audit_append_only();
SELECT enable_tenant_rls('event_payments');

CREATE TABLE event_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  booking_id uuid NOT NULL,
  title text NOT NULL,
  due_on date,
  done_at timestamptz,
  done_by text,
  sort integer NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, booking_id) REFERENCES event_bookings (tenant_id, id) ON DELETE CASCADE
);
SELECT enable_tenant_rls('event_tasks');

-- ================================================================ rental
CREATE TABLE rental_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,                                -- «فستان سواريه — موديل لونا»
  category text,                                     -- «فساتين سواريه», «بدل», «كاميرات»
  description text,
  photo_media_id uuid,                               -- public, like a product photo
  pricing text NOT NULL DEFAULT 'per_rental' CHECK (pricing IN ('per_rental', 'per_day')),
  price numeric(14,2) NOT NULL CHECK (price >= 0),
  security numeric(14,2) NOT NULL DEFAULT 0 CHECK (security >= 0),        -- التأمين, back on a clean return
  late_fee numeric(14,2) NOT NULL DEFAULT 0 CHECK (late_fee >= 0),        -- per day late
  rental_days integer NOT NULL DEFAULT 2 CHECK (rental_days > 0),          -- the usual length of a per-rental hire
  buffer_days integer NOT NULL DEFAULT 1 CHECK (buffer_days >= 0),         -- cleaning/checking after it comes back
  online boolean NOT NULL DEFAULT true,
  sort integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  UNIQUE (tenant_id, id)
);
SELECT enable_tenant_rls('rental_items');

CREATE TABLE rental_units (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  item_id uuid NOT NULL,
  code text NOT NULL,                                -- R-000123: on the tag, scanned at handover and return
  size text,
  color text,
  notes text,
  condition text,                                    -- the last known state, as written at the last return
  status text NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'maintenance', 'retired')),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, item_id) REFERENCES rental_items (tenant_id, id)
);
SELECT enable_tenant_rls('rental_units');

CREATE TABLE rental_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                -- RNT-00042
  branch_id uuid NOT NULL,
  customer_id uuid,
  customer_label text NOT NULL,
  phone text,
  starts_on date NOT NULL,                           -- picked up
  ends_on date NOT NULL,                             -- due back
  fitting_on date,                                   -- البروفة
  lines jsonb NOT NULL DEFAULT '[]',                 -- [{unit_id, item_id, name, code, size, price, days, amount, security, late_fee}]
  subtotal numeric(14,2) NOT NULL DEFAULT 0,
  discount numeric(14,2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  total numeric(14,2) NOT NULL DEFAULT 0 CHECK (total >= 0),
  paid numeric(14,2) NOT NULL DEFAULT 0 CHECK (paid >= 0),         -- the booking deposit (عربون) held
  security_required numeric(14,2) NOT NULL DEFAULT 0,
  security_held numeric(14,2) NOT NULL DEFAULT 0 CHECK (security_held >= 0),
  security_kept numeric(14,2) NOT NULL DEFAULT 0 CHECK (security_kept >= 0),     -- spent on late days / damage
  security_returned numeric(14,2) NOT NULL DEFAULT 0 CHECK (security_returned >= 0),
  late_days integer NOT NULL DEFAULT 0,
  damage numeric(14,2) NOT NULL DEFAULT 0,
  damage_note text,
  status text NOT NULL DEFAULT 'reserved' CHECK (status IN ('request', 'reserved', 'out', 'returned', 'cancelled')),
  source text NOT NULL DEFAULT 'staff' CHECK (source IN ('staff', 'online')),
  sale_id uuid,                                      -- the fee, invoiced at handover
  charges_sale_id uuid,                              -- late days and damage, invoiced at return
  handed_at timestamptz, handed_by text,
  returned_at timestamptz, returned_by text,
  notes text,
  cancelled_reason text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  reminded_pickup_at timestamptz,
  reminded_return_at timestamptz,
  reminded_late_at timestamptz,
  reminded_fitting_at timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  CHECK (ends_on >= starts_on),
  CHECK (security_kept + security_returned <= security_held),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id)
);
CREATE INDEX rental_orders_days ON rental_orders (tenant_id, starts_on, ends_on);
SELECT enable_tenant_rls('rental_orders');

-- the days each piece is taken, cleaning included; released when the rental is cancelled
CREATE TABLE rental_order_units (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_id uuid NOT NULL,
  unit_id uuid NOT NULL,
  item_id uuid NOT NULL,
  starts_on date NOT NULL,
  blocked_until date NOT NULL,                       -- due back + cleaning days; moved to the real return day + cleaning
  active boolean NOT NULL DEFAULT true,
  PRIMARY KEY (tenant_id, order_id, unit_id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES rental_orders (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, unit_id) REFERENCES rental_units (tenant_id, id),
  CHECK (blocked_until >= starts_on),
  EXCLUDE USING gist (tenant_id WITH =, unit_id WITH =, daterange(starts_on, blocked_until, '[]') WITH &&) WHERE (active)
);
SELECT enable_tenant_rls('rental_order_units');

CREATE TABLE rental_payments (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('deposit', 'security', 'security_back', 'refund')),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  method text NOT NULL CHECK (method IN ('cash', 'card', 'wallet', 'transfer')),
  reference text,
  shift_id uuid,
  at timestamptz NOT NULL DEFAULT now(),
  by_label text,
  FOREIGN KEY (tenant_id, order_id) REFERENCES rental_orders (tenant_id, id)
);
CREATE INDEX rental_payments_order ON rental_payments (tenant_id, order_id, at);
CREATE TRIGGER rental_payments_append_only BEFORE UPDATE OR DELETE ON rental_payments FOR EACH ROW EXECUTE FUNCTION audit_append_only();
SELECT enable_tenant_rls('rental_payments');
