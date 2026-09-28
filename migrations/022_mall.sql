-- UPLINK Retail OS — M16: one basket from several shops, one courier to the door.
--
-- A mall is run by its own management: a manager and couriers who are nobody's staff inside any shop. So a
-- mall lives at platform level (no RLS, like backups and licences) and reaches into a shop only through the
-- shop's own order engine, one shop at a time, inside that shop's own RLS transaction. Nothing here lets a
-- mall read a shop's books; it sees the orders placed through it and the money it owes.
--
-- The money has one path, and it is written down twice, both append-only:
--   * in each shop, the order is completed at delivery with a `mall` payment — a receivable from the mall,
--     not cash in a drawer, so the shop's till still counts true;
--   * in the mall's own ledger: what the courier collected at the door, what the mall owes each shop, what it
--     paid each shop, and what the courier handed in to the office.
-- A store's balance with the mall is the sum of its lines, so an argument about money is settled by a query.

ALTER TABLE sale_payments DROP CONSTRAINT IF EXISTS sale_payments_method_check;
ALTER TABLE sale_payments ADD CONSTRAINT sale_payments_method_check CHECK (method IN ('cash', 'card', 'wallet', 'transfer', 'credit', 'deposit', 'mall'));
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_channel_check;
ALTER TABLE orders ADD CONSTRAINT orders_channel_check CHECK (channel IN ('online', 'phone', 'chat', 'pos', 'rep', 'kiosk', 'mall'));
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_payment_method_check;
ALTER TABLE orders ADD CONSTRAINT orders_payment_method_check CHECK (payment_method IN ('cash', 'card', 'wallet', 'transfer', 'credit', 'online', 'mall'));

CREATE TABLE malls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  slug text NOT NULL,
  name text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  currency text NOT NULL DEFAULT 'EGP',
  timezone text NOT NULL DEFAULT 'Africa/Cairo',
  country text NOT NULL DEFAULT 'EG',
  phone text,
  address text,
  delivery_fee numeric(14,2) NOT NULL DEFAULT 0,
  free_over numeric(14,2),
  min_order numeric(14,2) NOT NULL DEFAULT 0,
  eta_minutes integer NOT NULL DEFAULT 60,
  accepting boolean NOT NULL DEFAULT true,
  order_seq integer NOT NULL DEFAULT 0,   -- MALL-000001 …, taken under the row's lock so two checkouts never share one
  branding jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX malls_slug_uq ON malls (lower(slug));
CREATE TRIGGER malls_touch BEFORE UPDATE ON malls FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- the mall's own people: a manager who runs it, couriers who carry. Nobody's staff inside a shop.
CREATE TABLE mall_staff (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mall_id uuid NOT NULL REFERENCES malls(id) ON DELETE CASCADE,
  username text NOT NULL,
  name text NOT NULL,
  phone text,
  role text NOT NULL CHECK (role IN ('manager', 'courier')),
  password_hash text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  session_version integer NOT NULL DEFAULT 1,
  failed_logins integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  must_change_password boolean NOT NULL DEFAULT true,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX mall_staff_username_uq ON mall_staff (mall_id, lower(username));

-- a shop joins a mall only when its own owner accepts: a mall sells the shop's goods under the mall's name
CREATE TABLE mall_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mall_id uuid NOT NULL REFERENCES malls(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id uuid,                        -- the branch that prepares mall orders; chosen by the shop on accepting
  status text NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'active', 'declined', 'left', 'removed')),
  invited_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  decided_by uuid,
  UNIQUE (mall_id, tenant_id)
);

CREATE TABLE mall_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mall_id uuid NOT NULL REFERENCES malls(id) ON DELETE CASCADE,
  code text NOT NULL,
  customer_name text NOT NULL,
  phone text NOT NULL,
  address jsonb NOT NULL,
  note text,
  status text NOT NULL DEFAULT 'placed' CHECK (status IN ('placed', 'preparing', 'ready', 'out_for_delivery', 'delivered', 'cancelled')),
  subtotal numeric(14,2) NOT NULL DEFAULT 0,
  delivery_fee numeric(14,2) NOT NULL DEFAULT 0,
  total numeric(14,2) NOT NULL DEFAULT 0,
  courier_id uuid REFERENCES mall_staff(id),
  track_hash text NOT NULL,               -- the customer's tracking link, stored only as a hash
  cancel_reason text,
  placed_at timestamptz NOT NULL DEFAULT now(),
  out_at timestamptz,
  delivered_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (mall_id, code)
);
CREATE INDEX mall_orders_list ON mall_orders (mall_id, placed_at DESC);
CREATE UNIQUE INDEX mall_orders_track_uq ON mall_orders (track_hash);
CREATE TRIGGER mall_orders_touch BEFORE UPDATE ON mall_orders FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- one line per shop in a mall order: the shop's own order, and its status mirrored for the mall's screen
CREATE TABLE mall_order_parts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mall_order_id uuid NOT NULL REFERENCES mall_orders(id) ON DELETE CASCADE,
  mall_id uuid NOT NULL REFERENCES malls(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_id uuid NOT NULL,
  order_code text NOT NULL,
  store_name text NOT NULL,
  total numeric(14,2) NOT NULL,
  status text NOT NULL DEFAULT 'placed',
  pickup_code text,
  picked_up_at timestamptz,
  UNIQUE (tenant_id, order_id)
);
CREATE INDEX mall_order_parts_order ON mall_order_parts (mall_order_id);

-- the money, append-only. collected: courier took it at the door; owed: the mall owes a shop for a delivered
-- part; paid: the mall paid a shop; handed_in: a courier gave cash to the office; fee: the mall's own share.
CREATE TABLE mall_ledger (
  id bigserial PRIMARY KEY,
  mall_id uuid NOT NULL REFERENCES malls(id) ON DELETE CASCADE,
  at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL CHECK (kind IN ('collected', 'owed', 'paid', 'handed_in', 'fee')),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  tenant_id uuid REFERENCES tenants(id),
  courier_id uuid REFERENCES mall_staff(id),
  mall_order_id uuid REFERENCES mall_orders(id),
  note text,
  by_label text NOT NULL
);
CREATE INDEX mall_ledger_mall ON mall_ledger (mall_id, at DESC);
CREATE INDEX mall_ledger_tenant ON mall_ledger (tenant_id, at DESC);
CREATE TRIGGER mall_ledger_append_only BEFORE UPDATE OR DELETE ON mall_ledger FOR EACH ROW EXECUTE FUNCTION audit_append_only();
