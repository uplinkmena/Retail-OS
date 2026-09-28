-- UPLINK Retail OS — M20: the sports complex (صالة ألعاب رياضية): gym, football, martial arts, all of it.
--
-- One place for everything sporting a club sells:
--   * subscriptions — a month of the gym with unlimited entry, twelve sessions of MMA, a kids' academy month.
--     They are memberships (M9) with a third kind, `period`: any number of visits between two dates, a cap
--     per day, the sports it covers, and a freeze that pushes the end date by the days it was frozen;
--   * the door — every member has a card (a short code and a link on their phone that shows it as a
--     barcode); the front desk scans it or types the phone number, and the system says why yes or why no;
--   * sports and levels — «الجيم», «كرة القدم», «MMA», each with the belts or levels a coach promotes to;
--   * classes and academies — a class on a weekly timetable with a capacity; an academy is a class with a
--     fixed roster of players and a coach; both take attendance, both are bookable;
--   * pitches and courts — booked by the hour at a day or a night price, with an optional deposit that
--     goes in the drawer, bookable by the customer from the shop's app;
--   * trainers — what each earns per session held, per attendee and per personal-training session.

-- ---------------------------------------------------------------- sports and their levels
CREATE TABLE sports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,                               -- «الجيم», «كرة القدم», «MMA», «كاراتيه»
  color text,
  levels jsonb NOT NULL DEFAULT '[]',               -- ordered: [{name:'أبيض'}, {name:'أصفر'}, …] — belts, grades, U-levels
  sort integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX sports_name_uq ON sports (tenant_id, lower(name)) WHERE status = 'active';
SELECT enable_tenant_rls('sports');

-- ---------------------------------------------------------------- subscriptions: memberships with a period kind
-- a time subscription opens with neither sessions nor credit: its 'open' line records the sale, nothing to count
ALTER TABLE membership_uses DROP CONSTRAINT IF EXISTS membership_uses_check;
ALTER TABLE membership_uses ADD CONSTRAINT membership_uses_check CHECK (sessions <> 0 OR amount <> 0 OR kind = 'open');
ALTER TABLE membership_plans DROP CONSTRAINT IF EXISTS membership_plans_kind_check;
ALTER TABLE membership_plans ADD CONSTRAINT membership_plans_kind_check CHECK (kind IN ('sessions', 'credit', 'period'));
ALTER TABLE membership_plans ADD COLUMN sport_ids uuid[] NOT NULL DEFAULT '{}';     -- empty = every sport
ALTER TABLE membership_plans ADD COLUMN visits_per_day integer CHECK (visits_per_day IS NULL OR visits_per_day > 0);
ALTER TABLE membership_plans ADD COLUMN max_freeze_days integer NOT NULL DEFAULT 0 CHECK (max_freeze_days >= 0);
ALTER TABLE membership_plans ADD COLUMN variant_id uuid;          -- the service item the invoice carries
ALTER TABLE membership_plans ADD COLUMN trainer_id uuid;          -- a personal-training package belongs to a coach
ALTER TABLE membership_plans ADD COLUMN online boolean NOT NULL DEFAULT false;

ALTER TABLE memberships DROP CONSTRAINT IF EXISTS memberships_kind_check;
ALTER TABLE memberships ADD CONSTRAINT memberships_kind_check CHECK (kind IN ('sessions', 'credit', 'period'));
ALTER TABLE memberships DROP CONSTRAINT IF EXISTS memberships_status_check;
ALTER TABLE memberships ADD CONSTRAINT memberships_status_check CHECK (status IN ('active', 'paused', 'frozen', 'expired', 'used_up', 'cancelled'));
ALTER TABLE memberships ADD COLUMN sport_ids uuid[] NOT NULL DEFAULT '{}';
ALTER TABLE memberships ADD COLUMN visits_per_day integer;
ALTER TABLE memberships ADD COLUMN max_freeze_days integer NOT NULL DEFAULT 0;
ALTER TABLE memberships ADD COLUMN freeze_days_used integer NOT NULL DEFAULT 0 CHECK (freeze_days_used >= 0);
ALTER TABLE memberships ADD COLUMN frozen_from date;
ALTER TABLE memberships ADD COLUMN trainer_id uuid;
ALTER TABLE memberships ADD COLUMN reminded_at timestamptz;

-- ---------------------------------------------------------------- the member: card and athlete profile
CREATE TABLE member_cards (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL,
  code text NOT NULL,                               -- what the scanner reads and the desk can type: M-482913
  token_hash text NOT NULL,                         -- the phone link is looked up by its hash
  token_sealed text NOT NULL,                       -- and kept sealed, so a reminder can send the same link again
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, customer_id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX member_cards_token_uq ON member_cards (token_hash);
SELECT enable_tenant_rls('member_cards');

CREATE TABLE athlete_profiles (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL,
  birthdate date,
  gender text CHECK (gender IN ('m', 'f')),
  guardian_name text,                               -- for a child: who to call
  guardian_phone text,
  medical_notes text,                               -- asthma, an old knee: what a coach must know
  photo_media_id uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, customer_id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE
);
SELECT enable_tenant_rls('athlete_profiles');

-- a level is earned on a date, by a coach: the history is the record, the latest row is the belt
CREATE TABLE athlete_levels (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL,
  sport_id uuid NOT NULL,
  level text NOT NULL,
  promoted_on date NOT NULL DEFAULT current_date,
  note text,
  by_id uuid,
  by_label text,
  at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, sport_id) REFERENCES sports (tenant_id, id)
);
CREATE INDEX athlete_levels_member ON athlete_levels (tenant_id, customer_id, sport_id, at DESC);
CREATE TRIGGER athlete_levels_append_only BEFORE UPDATE OR DELETE ON athlete_levels FOR EACH ROW EXECUTE FUNCTION audit_append_only();
SELECT enable_tenant_rls('athlete_levels');

-- ---------------------------------------------------------------- facilities and their bookings
CREATE TABLE facilities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  sport_id uuid,
  name text NOT NULL,                               -- «ملعب خماسي 1», «ملعب بادل», «صالة الأيروبكس»
  slot_minutes integer NOT NULL DEFAULT 60 CHECK (slot_minutes BETWEEN 15 AND 240),
  opens_at time NOT NULL DEFAULT '08:00',
  closes_at time NOT NULL DEFAULT '24:00',          -- 24:00 = midnight; a closing time before opening runs past midnight
  price_day numeric(14,2) NOT NULL DEFAULT 0 CHECK (price_day >= 0),
  price_night numeric(14,2) NOT NULL DEFAULT 0 CHECK (price_night >= 0),
  night_from time NOT NULL DEFAULT '18:00',
  deposit numeric(14,2) NOT NULL DEFAULT 0 CHECK (deposit >= 0),   -- what the app asks the customer to leave, if anything
  online boolean NOT NULL DEFAULT true,
  sort integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id),
  FOREIGN KEY (tenant_id, sport_id) REFERENCES sports (tenant_id, id)
);
SELECT enable_tenant_rls('facilities');

CREATE TABLE facility_bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,
  facility_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  customer_id uuid,
  customer_label text NOT NULL,
  phone text,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  price numeric(14,2) NOT NULL DEFAULT 0 CHECK (price >= 0),
  deposit_paid numeric(14,2) NOT NULL DEFAULT 0 CHECK (deposit_paid >= 0),
  status text NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'arrived', 'done', 'no_show', 'cancelled')),
  source text NOT NULL DEFAULT 'staff' CHECK (source IN ('staff', 'online')),
  sale_id uuid,
  note text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_reason text,
  reminded_at timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  CHECK (ends_at > starts_at),
  FOREIGN KEY (tenant_id, facility_id) REFERENCES facilities (tenant_id, id)
);
CREATE INDEX facility_bookings_day ON facility_bookings (tenant_id, facility_id, starts_at);
SELECT enable_tenant_rls('facility_bookings');

-- ---------------------------------------------------------------- classes, academies and attendance
CREATE TABLE sport_classes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  sport_id uuid NOT NULL,
  kind text NOT NULL DEFAULT 'class' CHECK (kind IN ('class', 'academy')),   -- academy: a fixed roster
  name text NOT NULL,                               -- «MMA مبتدئين», «أكاديمية كرة قدم تحت 12»
  trainer_id uuid,
  facility_id uuid,
  capacity integer NOT NULL DEFAULT 20 CHECK (capacity > 0),
  duration_minutes integer NOT NULL DEFAULT 60 CHECK (duration_minutes > 0),
  schedule jsonb NOT NULL DEFAULT '[]',             -- [{dow: 0-6 (Sunday = 0), time: '18:00'}]
  age_note text,                                    -- «من 8 لـ 12 سنة»
  online boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, sport_id) REFERENCES sports (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id)
);
SELECT enable_tenant_rls('sport_classes');

CREATE TABLE academy_roster (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  class_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  joined_on date NOT NULL DEFAULT current_date,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'left')),
  PRIMARY KEY (tenant_id, class_id, customer_id),
  FOREIGN KEY (tenant_id, class_id) REFERENCES sport_classes (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE
);
SELECT enable_tenant_rls('academy_roster');

-- one row per class held on a day, made when first needed; a cancelled session keeps its row
CREATE TABLE class_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  class_id uuid NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  trainer_id uuid,
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'cancelled')),
  note text,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, class_id, starts_at),
  FOREIGN KEY (tenant_id, class_id) REFERENCES sport_classes (tenant_id, id) ON DELETE CASCADE
);
SELECT enable_tenant_rls('class_sessions');

CREATE TABLE class_bookings (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  session_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  membership_id uuid,
  status text NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'attended', 'no_show', 'cancelled')),
  source text NOT NULL DEFAULT 'staff' CHECK (source IN ('staff', 'online', 'roster', 'door')),
  created_at timestamptz NOT NULL DEFAULT now(),
  marked_at timestamptz,
  session_taken boolean NOT NULL DEFAULT false,   -- this attendance took a session off a card (a card gives one a day)
  PRIMARY KEY (tenant_id, session_id, customer_id),
  FOREIGN KEY (tenant_id, session_id) REFERENCES class_sessions (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE
);
SELECT enable_tenant_rls('class_bookings');

-- ---------------------------------------------------------------- the door
CREATE TABLE check_ins (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  membership_id uuid,
  sport_id uuid,
  result text NOT NULL CHECK (result IN ('allowed', 'denied')),
  reason text,                                      -- why no: expired, frozen, used up, a visit already today, money owed
  source text NOT NULL DEFAULT 'desk' CHECK (source IN ('desk', 'card', 'class')),
  at timestamptz NOT NULL DEFAULT now(),
  by_id uuid,
  by_label text,
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX check_ins_day ON check_ins (tenant_id, branch_id, at DESC);
CREATE INDEX check_ins_member ON check_ins (tenant_id, customer_id, at DESC);
CREATE TRIGGER check_ins_append_only BEFORE UPDATE OR DELETE ON check_ins FOR EACH ROW EXECUTE FUNCTION audit_append_only();
SELECT enable_tenant_rls('check_ins');

-- ---------------------------------------------------------------- trainers
CREATE TABLE trainer_rates (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  per_session numeric(14,2) NOT NULL DEFAULT 0 CHECK (per_session >= 0),     -- per class held
  per_attendee numeric(14,2) NOT NULL DEFAULT 0 CHECK (per_attendee >= 0),   -- per member who came
  per_pt numeric(14,2) NOT NULL DEFAULT 0 CHECK (per_pt >= 0),               -- per personal-training session taken
  bio text,
  PRIMARY KEY (tenant_id, user_id)
);
SELECT enable_tenant_rls('trainer_rates');
