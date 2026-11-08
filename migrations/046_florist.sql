-- UPLINKO Retail OS — M35 the florist (ورد وهدايا). docs/FLORIST.md
--
-- A flower order is paid when it is taken and delivered on a day, in a time slot, to someone else, with a card. Its invoice
-- is an ordinary sale (a bouquet's recipe takes its roses and wrapping off the shelf, like a dish's); the order carries the
-- delivery: who receives it, where, when, the card, and where it stands. A customer's occasions (an anniversary, a
-- birthday) come back every year, a few days early, so the shop can remind them.

CREATE TABLE fl_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                  -- FL-00042
  branch_id uuid,
  customer_id uuid,
  customer_label text NOT NULL,                        -- who sends
  phone text,
  recipient_name text NOT NULL,
  recipient_phone text,
  address text,
  map_url text,
  pickup boolean NOT NULL DEFAULT false,               -- picked up at the shop instead of delivered
  deliver_on date NOT NULL,
  slot text,                                           -- «12 – 3»
  card_message text,
  card_from text,                                      -- how the card is signed; empty with anonymous
  anonymous boolean NOT NULL DEFAULT false,
  items jsonb NOT NULL DEFAULT '[]',                   -- [{variant_id, name, qty, amount}]
  delivery_fee numeric(14,2) NOT NULL DEFAULT 0 CHECK (delivery_fee >= 0),
  total numeric(14,2) NOT NULL DEFAULT 0,
  sale_id uuid,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'preparing', 'ready', 'out', 'delivered', 'cancelled')),
  driver text,
  delivered_at timestamptz,
  received_by text,
  notes text,
  created_by uuid,
  by_label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);
SELECT enable_tenant_rls('fl_orders');
CREATE INDEX fl_orders_day ON fl_orders (tenant_id, deliver_on, status);

CREATE TABLE fl_occasions (                            -- «عيد جواز مدام منى — 14 فبراير»
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL,
  title text NOT NULL,
  month smallint NOT NULL CHECK (month BETWEEN 1 AND 12),
  day smallint NOT NULL CHECK (day BETWEEN 1 AND 31),
  notes text,
  last_reminded_year integer,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id)
);
SELECT enable_tenant_rls('fl_occasions');
CREATE INDEX fl_occasions_date ON fl_occasions (tenant_id, month, day) WHERE status = 'active';
