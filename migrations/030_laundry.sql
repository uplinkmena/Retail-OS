-- UPLINKO Retail OS — M24 the laundry and dry cleaner (المغسلة). docs/LAUNDRY.md.
--
-- A ticket is what the customer leaves: pieces, each with its own tag, service, colour and the defects seen at
-- the counter (so nobody argues later about a stain that was already there). Each piece moves through the
-- work — washing, ironing, ready — on its own; the ticket is ready when every piece is. Money taken at the
-- counter is held against the ticket, and one invoice settles it when the customer collects.

CREATE TABLE laundry_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,                                -- «قميص», «بدلة», «سجادة»
  category text,                                     -- «ملابس», «مفروشات», «سجاد»
  unit text NOT NULL DEFAULT 'piece' CHECK (unit IN ('piece', 'sqm', 'kg')),
  prices jsonb NOT NULL DEFAULT '{}',                -- {"wash_iron": 35, "iron": 15, "dry": 60, "wash": 25}; missing = not offered
  sort integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  UNIQUE (tenant_id, id)
);
SELECT enable_tenant_rls('laundry_items');

CREATE TABLE laundry_plans (                         -- «اشتراك 30 قطعة في الشهر»
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  pieces integer NOT NULL CHECK (pieces > 0),
  price numeric(14,2) NOT NULL CHECK (price >= 0),
  days integer NOT NULL DEFAULT 30 CHECK (days > 0),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  UNIQUE (tenant_id, id)
);
SELECT enable_tenant_rls('laundry_plans');

CREATE TABLE laundry_subs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL,
  plan_id uuid NOT NULL,
  name text NOT NULL,
  pieces_total integer NOT NULL CHECK (pieces_total > 0),
  pieces_left integer NOT NULL CHECK (pieces_left >= 0),
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  price numeric(14,2) NOT NULL DEFAULT 0,
  sale_id uuid,                                      -- the invoice it was sold on
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id),
  FOREIGN KEY (tenant_id, plan_id) REFERENCES laundry_plans (tenant_id, id)
);
CREATE INDEX laundry_subs_customer ON laundry_subs (tenant_id, customer_id, ends_on);
SELECT enable_tenant_rls('laundry_subs');

CREATE TABLE laundry_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                -- L-00012 (and each piece L00012-3)
  branch_id uuid NOT NULL,
  customer_id uuid,
  customer_label text NOT NULL,
  phone text,
  status text NOT NULL DEFAULT 'received' CHECK (status IN ('request', 'received', 'ready', 'delivered', 'cancelled')),
  source text NOT NULL DEFAULT 'counter' CHECK (source IN ('counter', 'online')),
  express boolean NOT NULL DEFAULT false,
  due_at timestamptz,                                -- what the customer was promised
  pieces integer NOT NULL DEFAULT 0,
  subtotal numeric(14,2) NOT NULL DEFAULT 0,
  express_fee numeric(14,2) NOT NULL DEFAULT 0,
  covered numeric(14,2) NOT NULL DEFAULT 0,          -- paid for by a subscription
  covered_pieces integer NOT NULL DEFAULT 0,
  sub_id uuid,
  discount numeric(14,2) NOT NULL DEFAULT 0,
  total numeric(14,2) NOT NULL DEFAULT 0,            -- what the customer pays
  paid numeric(14,2) NOT NULL DEFAULT 0,             -- held against the ticket until it is collected
  refunded numeric(14,2) NOT NULL DEFAULT 0,
  sale_id uuid,
  pickup text NOT NULL DEFAULT 'counter' CHECK (pickup IN ('counter', 'home')),     -- how the pieces came
  delivery text NOT NULL DEFAULT 'counter' CHECK (delivery IN ('counter', 'home')), -- how they go back
  address text,
  pickup_at timestamptz,                             -- a home pickup asked for
  rack text,                                         -- «رف 12»: where the ready bag hangs
  notes text,
  ready_at timestamptz,
  delivered_at timestamptz,
  delivered_by text,
  cancelled_reason text,
  told_ready_at timestamptz,
  reminded_at timestamptz,
  late_flagged_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id),
  FOREIGN KEY (tenant_id, sub_id) REFERENCES laundry_subs (tenant_id, id)
);
CREATE INDEX laundry_orders_status ON laundry_orders (tenant_id, status, due_at);
CREATE INDEX laundry_orders_phone ON laundry_orders (tenant_id, phone);
SELECT enable_tenant_rls('laundry_orders');

CREATE TABLE laundry_pieces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_id uuid NOT NULL,
  tag text NOT NULL,                                 -- L00012-3: on the tag pinned to the piece
  item_id uuid,
  item_name text NOT NULL,
  service text NOT NULL CHECK (service IN ('wash_iron', 'iron', 'dry', 'wash')),
  qty numeric(10,2) NOT NULL DEFAULT 1 CHECK (qty > 0),   -- 1 for a piece; metres or kilos otherwise
  unit text NOT NULL DEFAULT 'piece',
  unit_price numeric(14,2) NOT NULL DEFAULT 0,
  amount numeric(14,2) NOT NULL DEFAULT 0,
  color text,
  brand text,
  defects text[] NOT NULL DEFAULT '{}',              -- «بقعة», «زرار ناقص»: seen at the counter, before any work
  note text,
  stage text NOT NULL DEFAULT 'received' CHECK (stage IN ('received', 'washing', 'ironing', 'ready', 'delivered', 'cancelled')),
  stage_at timestamptz NOT NULL DEFAULT now(),
  stage_by text,
  sort integer NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, tag),
  FOREIGN KEY (tenant_id, order_id) REFERENCES laundry_orders (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX laundry_pieces_order ON laundry_pieces (tenant_id, order_id);
CREATE INDEX laundry_pieces_stage ON laundry_pieces (tenant_id, stage);
SELECT enable_tenant_rls('laundry_pieces');

CREATE TABLE laundry_payments (                      -- append-only
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('in', 'refund')),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  method text NOT NULL CHECK (method IN ('cash', 'card', 'wallet', 'transfer')),
  reference text,
  shift_id uuid,
  at timestamptz NOT NULL DEFAULT now(),
  by_label text,
  FOREIGN KEY (tenant_id, order_id) REFERENCES laundry_orders (tenant_id, id)
);
CREATE INDEX laundry_payments_order ON laundry_payments (tenant_id, order_id);
SELECT enable_tenant_rls('laundry_payments');
CREATE TRIGGER laundry_payments_append_only BEFORE UPDATE OR DELETE ON laundry_payments FOR EACH ROW EXECUTE FUNCTION audit_append_only();
