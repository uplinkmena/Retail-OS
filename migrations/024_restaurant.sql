-- UPLINK Retail OS — M18: the restaurant.
--
-- Four things a shop does not need and a kitchen cannot work without:
--   * modifiers — a dish is chosen, not just picked: a size, a sauce, «من غير بصل», each with its own price;
--   * recipes — a dish is not on a shelf, its ingredients are: selling a burger takes bread, meat and cheese
--     off the stock, and what they cost is the dish's cost;
--   * the floor — tables in areas, and a check per table that grows round by round and is paid at the end,
--     all at once or split between the people sitting there;
--   * the kitchen — every round sent from a table, every takeaway, every online order becomes a ticket on the
--     station that cooks it, and the kitchen bumps it from new to ready.
--
-- A check is not a sale until it is paid. Its items are its own rows (so a round can be sent, an item voided
-- and a bill split by item), and paying turns the chosen items into one ordinary sale through the till's own
-- engine — the same stock, cash, tax and loyalty rules as any other.

-- ---------------------------------------------------------------- modifiers
CREATE TABLE modifier_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,                       -- «الحجم», «الصوص», «إضافات»
  min_select integer NOT NULL DEFAULT 0 CHECK (min_select >= 0),
  max_select integer NOT NULL DEFAULT 1 CHECK (max_select >= 1),
  sort integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (max_select >= min_select)
);
SELECT enable_tenant_rls('modifier_groups');

CREATE TABLE modifier_options (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  group_id uuid NOT NULL,
  name text NOT NULL,                       -- «كبير», «زيادة جبنة», «من غير بصل»
  price_delta numeric(14,2) NOT NULL DEFAULT 0,
  is_default boolean NOT NULL DEFAULT false,
  sort integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, group_id) REFERENCES modifier_groups (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX modifier_options_group ON modifier_options (tenant_id, group_id, sort);
SELECT enable_tenant_rls('modifier_options');

CREATE TABLE product_modifier_groups (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id uuid NOT NULL,
  group_id uuid NOT NULL,
  sort integer NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, product_id, group_id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, group_id) REFERENCES modifier_groups (tenant_id, id) ON DELETE CASCADE
);
SELECT enable_tenant_rls('product_modifier_groups');

-- what was chosen travels with the line: [{id, group, name, price}] — a snapshot, like the name
ALTER TABLE sale_lines ADD COLUMN modifiers jsonb NOT NULL DEFAULT '[]';
ALTER TABLE order_lines ADD COLUMN modifiers jsonb NOT NULL DEFAULT '[]';

-- an ingredient is sold to the kitchen, not to the guest: NULL = nobody decided yet, and saving a recipe hides
-- a never-sold ingredient from the menu and the app; the owner can always show it again
ALTER TABLE products ADD COLUMN menu_hidden boolean;

-- ---------------------------------------------------------------- recipes
-- one line per ingredient, belonging either to a dish or to a modifier option («زيادة جبنة» takes cheese)
CREATE TABLE recipe_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id uuid,
  option_id uuid,
  ingredient_variant_id uuid NOT NULL,
  qty numeric(16,4) NOT NULL CHECK (qty > 0),     -- in the ingredient's own unit (kg, piece, liter…)
  sort integer NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, id),
  CHECK ((product_id IS NULL) <> (option_id IS NULL)),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, option_id) REFERENCES modifier_options (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, ingredient_variant_id) REFERENCES product_variants (tenant_id, id)
);
CREATE INDEX recipe_lines_product ON recipe_lines (tenant_id, product_id) WHERE product_id IS NOT NULL;
CREATE INDEX recipe_lines_option ON recipe_lines (tenant_id, option_id) WHERE option_id IS NOT NULL;
SELECT enable_tenant_rls('recipe_lines');

-- ---------------------------------------------------------------- the floor
CREATE TABLE dining_areas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  name text NOT NULL,                        -- «الصالة», «التراس», «الدور التاني»
  sort integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id)
);
SELECT enable_tenant_rls('dining_areas');

CREATE TABLE dining_tables (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  area_id uuid,
  name text NOT NULL,                        -- «ت 4», «VIP 1»
  seats integer NOT NULL DEFAULT 4 CHECK (seats > 0),
  sort integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id),
  FOREIGN KEY (tenant_id, area_id) REFERENCES dining_areas (tenant_id, id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX dining_tables_name_uq ON dining_tables (tenant_id, branch_id, lower(name)) WHERE status = 'active';
SELECT enable_tenant_rls('dining_tables');

CREATE TABLE table_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  table_id uuid,                             -- NULL for a takeaway check held open at the counter
  code text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paid', 'void')),
  guests integer NOT NULL DEFAULT 1 CHECK (guests > 0),
  waiter_id uuid,
  waiter_label text,
  customer_id uuid,
  note text,
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  void_reason text,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, table_id) REFERENCES dining_tables (tenant_id, id)
);
-- one open check per table: a second party at the same table is the same check, or a moved one
CREATE UNIQUE INDEX table_checks_one_open ON table_checks (tenant_id, table_id) WHERE status = 'open' AND table_id IS NOT NULL;
CREATE INDEX table_checks_list ON table_checks (tenant_id, branch_id, status, opened_at DESC);
SELECT enable_tenant_rls('table_checks');

CREATE TABLE check_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  check_id uuid NOT NULL,
  variant_id uuid NOT NULL,
  name text NOT NULL,
  qty numeric(16,4) NOT NULL CHECK (qty > 0),
  modifiers jsonb NOT NULL DEFAULT '[]',     -- option ids + snapshot, as the till will price them
  unit_price numeric(14,2) NOT NULL,          -- what the menu said when it was ordered, shown on the pre-bill
  note text,
  seat integer,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'sent', 'void', 'paid')),
  ticket_id uuid,
  sale_id uuid,
  added_by uuid,
  added_label text,
  void_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, check_id) REFERENCES table_checks (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, variant_id) REFERENCES product_variants (tenant_id, id)
);
CREATE INDEX check_items_check ON check_items (tenant_id, check_id, created_at);
SELECT enable_tenant_rls('check_items');

-- ---------------------------------------------------------------- the kitchen
CREATE TABLE kitchen_stations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  name text NOT NULL,                        -- «الشواية», «المشروبات», «الحلو»
  category_ids uuid[] NOT NULL DEFAULT '{}',  -- what it cooks; empty = everything nobody else cooks
  sort integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id)
);
SELECT enable_tenant_rls('kitchen_stations');

CREATE TABLE kitchen_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  station_id uuid,
  code text NOT NULL,
  source text NOT NULL CHECK (source IN ('table', 'takeaway', 'order')),
  source_id uuid,                              -- the check, the sale or the order
  label text NOT NULL,                         -- «ت 4 · الصالة», «تيك أواي INV-000123», «ORD-000045 توصيل»
  items jsonb NOT NULL,                        -- [{name, qty, modifiers:[names], note, seat}]
  note text,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'preparing', 'ready', 'served', 'void')),
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  ready_at timestamptz,
  served_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE INDEX kitchen_tickets_board ON kitchen_tickets (tenant_id, branch_id, status, created_at);
CREATE INDEX kitchen_tickets_source ON kitchen_tickets (tenant_id, source, source_id);
SELECT enable_tenant_rls('kitchen_tickets');
