-- UPLINKO Retail OS — M28 the bookshop and school supplies (المكتبة والأدوات المدرسية). docs/BOOKSHOP.md.
--
-- Three things a bookshop does that a shop does not: the school list (a school and a grade's supplies, sold or
-- prepared as one, its items held on the shelf once it is ready), the photocopy counter (priced by the face, the
-- colour, the sides, the binding — the paper out of the stock by the sheet), and the outside book that has not come
-- out yet (parents queue for it; when it arrives the copies go to them in order and are held for a few days).

-- goods held for a list that is ready or a book that came: still on the shelf, not sellable to anyone else
ALTER TABLE stock_reservations DROP CONSTRAINT IF EXISTS stock_reservations_ref_type_check;
ALTER TABLE stock_reservations ADD CONSTRAINT stock_reservations_ref_type_check CHECK (ref_type IN ('manual', 'order', 'repair', 'transfer', 'list_order', 'book_hold'));

CREATE TABLE book_lists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  school text NOT NULL,                                -- «مدرسة النصر الخاصة»
  grade text NOT NULL,                                 -- «تالتة ابتدائي»
  year text,                                           -- «2026/2027»
  notes text,                                          -- what the school asked for besides: «كله بجلاد أزرق»
  online boolean NOT NULL DEFAULT true,
  sort integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
SELECT enable_tenant_rls('book_lists');

CREATE TABLE book_list_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  list_id uuid NOT NULL,
  label text NOT NULL,                                 -- what the paper says: «كشكول 80 ورقة مسطر»
  variant_id uuid,                                     -- the item on the shelf that answers it; null = the seller picks
  qty numeric(10,2) NOT NULL DEFAULT 1 CHECK (qty > 0),
  optional boolean NOT NULL DEFAULT false,
  note text,
  sort integer NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, list_id) REFERENCES book_lists (tenant_id, id) ON DELETE CASCADE
);
SELECT enable_tenant_rls('book_list_items');
CREATE INDEX book_list_items_list ON book_list_items (tenant_id, list_id, sort);

CREATE TABLE book_list_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                  -- Q-00042
  branch_id uuid,
  warehouse_id uuid,                                   -- where its items are held once ready
  list_id uuid NOT NULL,
  customer_id uuid,
  customer_label text NOT NULL,
  phone text,
  source text NOT NULL DEFAULT 'counter' CHECK (source IN ('counter', 'online')),
  status text NOT NULL DEFAULT 'request' CHECK (status IN ('request', 'ready', 'done', 'cancelled')),
  lines jsonb NOT NULL DEFAULT '[]',                   -- [{item_id, variant_id, name, qty, unit_price}]
  total numeric(14,2) NOT NULL DEFAULT 0,
  notes text,
  ready_at timestamptz,
  ready_sent_at timestamptz,
  done_at timestamptz,
  sale_id uuid,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, list_id) REFERENCES book_lists (tenant_id, id),
  FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id)
);
SELECT enable_tenant_rls('book_list_orders');
CREATE INDEX book_list_orders_open ON book_list_orders (tenant_id, status, created_at);

CREATE TABLE book_titles (                            -- a book's own facts: outside books by grade, subject and term
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  variant_id uuid NOT NULL,
  grade text,                                          -- «تالتة إعدادي»
  subject text,                                        -- «رياضيات»
  term text CHECK (term IN ('1', '2', 'year')),
  publisher text,                                      -- «الأضواء»
  author text,
  expected_on date,                                    -- when it is said to come out
  holdable boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, variant_id)
);
SELECT enable_tenant_rls('book_titles');

CREATE TABLE book_holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                  -- H-00042
  title_id uuid NOT NULL,
  variant_id uuid NOT NULL,
  customer_id uuid,
  customer_label text NOT NULL,
  phone text,
  qty integer NOT NULL DEFAULT 1 CHECK (qty > 0 AND qty <= 50),
  source text NOT NULL DEFAULT 'counter' CHECK (source IN ('counter', 'online')),
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'held', 'done', 'cancelled', 'expired')),
  reservation_id uuid,                                 -- the copies on the shelf with this name on them
  held_until timestamptz,
  notified_at timestamptz,
  sale_id uuid,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, title_id) REFERENCES book_titles (tenant_id, id),
  FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id)
);
SELECT enable_tenant_rls('book_holds');
CREATE INDEX book_holds_queue ON book_holds (tenant_id, variant_id, status, created_at);

CREATE TABLE print_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,                                  -- T-00042
  branch_id uuid,
  customer_id uuid,
  customer_label text,
  phone text,
  spec jsonb NOT NULL,                                 -- {pages, copies, color, sides, size, binding, lamination, title}
  sheets integer NOT NULL DEFAULT 0,                   -- paper used, all copies
  total numeric(12,2) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'ready', 'done', 'cancelled')),
  due_at timestamptz,
  notes text,
  ready_sent_at timestamptz,
  sale_id uuid,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id)
);
SELECT enable_tenant_rls('print_jobs');
CREATE INDEX print_jobs_open ON print_jobs (tenant_id, status, due_at);
