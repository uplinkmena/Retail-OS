-- UPLINK Retail OS — M7 customers and loyalty: points that are earned and spent like money, tiers a shop
-- names itself, coupons with real limits, referrals that cannot be gamed, reviews somebody reads before they
-- are published, a place for customers to ask for things, and "tell me when it is back".
--
-- The one rule that shapes this file: anything that behaves like money gets an append-only ledger with the
-- balance written on every row — the same shape the stock ledger and the credit book already use — so a
-- balance is always something the shop can explain line by line rather than a number it has to trust.

/* ---------- what a customer has earned ---------- */
ALTER TABLE customers ADD COLUMN points integer NOT NULL DEFAULT 0 CHECK (points >= 0);
ALTER TABLE customers ADD COLUMN lifetime_points integer NOT NULL DEFAULT 0 CHECK (lifetime_points >= 0);
ALTER TABLE customers ADD COLUMN tier text;                       -- the tier key from settings.loyalty.tiers
ALTER TABLE customers ADD COLUMN referral_code text;
ALTER TABLE customers ADD COLUMN referred_by uuid;
ALTER TABLE customers ADD COLUMN referral_rewarded_at timestamptz;
ALTER TABLE customers ADD CONSTRAINT customers_referrer_fk FOREIGN KEY (tenant_id, referred_by) REFERENCES customers (tenant_id, id);
-- the code is said out loud and typed by hand, so it is unique per store and compared without case
CREATE UNIQUE INDEX customers_referral_code_uq ON customers (tenant_id, upper(referral_code)) WHERE referral_code IS NOT NULL;
CREATE INDEX customers_tier ON customers (tenant_id, tier) WHERE tier IS NOT NULL;

/* ---------- the points ledger: never edited, always explains the balance ---------- */
CREATE TABLE loyalty_ledger (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL CHECK (kind IN ('earn', 'redeem', 'reward', 'referral', 'expire', 'adjust', 'reverse')),
  points integer NOT NULL CHECK (points <> 0),      -- + earned, − spent
  balance_after integer NOT NULL CHECK (balance_after >= 0),
  sale_id uuid,
  order_id uuid,
  expires_on date,                                   -- points earned on this row die on this day
  note text,
  actor_id uuid,
  actor_label text,
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES orders (tenant_id, id)
);
CREATE INDEX loyalty_ledger_customer ON loyalty_ledger (tenant_id, customer_id, at DESC, id DESC);
CREATE INDEX loyalty_ledger_expiry ON loyalty_ledger (tenant_id, expires_on) WHERE kind IN ('earn', 'reward', 'referral') AND expires_on IS NOT NULL;
CREATE TRIGGER loyalty_ledger_no_update BEFORE UPDATE OR DELETE ON loyalty_ledger FOR EACH ROW EXECUTE FUNCTION audit_append_only();
SELECT enable_tenant_rls('loyalty_ledger');

/* ---------- coupons: an offer with an end and a limit, not a promise with neither ---------- */
CREATE TABLE coupons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text,
  kind text NOT NULL CHECK (kind IN ('percent', 'amount')),
  value numeric(14,2) NOT NULL CHECK (value > 0),
  max_discount numeric(14,2) CHECK (max_discount > 0),   -- a percentage that cannot run away
  min_order numeric(14,2) NOT NULL DEFAULT 0 CHECK (min_order >= 0),
  starts_at timestamptz,
  ends_at timestamptz,
  usage_limit integer CHECK (usage_limit > 0),           -- across everybody
  per_customer_limit integer NOT NULL DEFAULT 1 CHECK (per_customer_limit > 0),
  customer_id uuid,                                      -- issued to one person (a reward), else open to all
  branch_id uuid,                                        -- only at this branch
  channels text[] NOT NULL DEFAULT '{pos,online}',       -- where it may be used
  used_count integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'expired')),
  note text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id) ON DELETE CASCADE,
  CHECK (kind <> 'percent' OR value <= 100)
);
CREATE UNIQUE INDEX coupons_code_uq ON coupons (tenant_id, upper(code));
CREATE INDEX coupons_customer ON coupons (tenant_id, customer_id) WHERE customer_id IS NOT NULL;
CREATE TRIGGER coupons_touch BEFORE UPDATE ON coupons FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('coupons');

CREATE TABLE coupon_redemptions (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  coupon_id uuid NOT NULL,
  customer_id uuid,
  sale_id uuid,
  order_id uuid,
  amount numeric(14,2) NOT NULL CHECK (amount >= 0),
  at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, coupon_id) REFERENCES coupons (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE SET NULL,
  FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES orders (tenant_id, id)
);
CREATE INDEX coupon_redemptions_coupon ON coupon_redemptions (tenant_id, coupon_id, at DESC);
CREATE INDEX coupon_redemptions_customer ON coupon_redemptions (tenant_id, customer_id) WHERE customer_id IS NOT NULL;
SELECT enable_tenant_rls('coupon_redemptions');

/* ---------- what the money the customer saved was made of ---------- */
ALTER TABLE sales ADD COLUMN points_spent integer NOT NULL DEFAULT 0 CHECK (points_spent >= 0);
ALTER TABLE sales ADD COLUMN points_earned integer NOT NULL DEFAULT 0 CHECK (points_earned >= 0);
ALTER TABLE sales ADD COLUMN coupon_id uuid;
ALTER TABLE sales ADD COLUMN allowance_total numeric(14,2) NOT NULL DEFAULT 0 CHECK (allowance_total >= 0);
ALTER TABLE sales ADD CONSTRAINT sales_coupon_fk FOREIGN KEY (tenant_id, coupon_id) REFERENCES coupons (tenant_id, id);

/* ---------- what customers say ---------- */
CREATE TABLE reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL,
  subject text NOT NULL DEFAULT 'store' CHECK (subject IN ('store', 'order', 'product', 'delivery')),
  order_id uuid,
  product_id uuid,
  rating integer NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'published', 'rejected')),
  reply text,
  replied_by uuid,
  replied_at timestamptz,
  moderated_by uuid,
  moderated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, order_id) REFERENCES orders (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id) ON DELETE CASCADE
);
-- one voice per order, and one per product: a review is an opinion, not a campaign
CREATE UNIQUE INDEX reviews_one_per_order ON reviews (tenant_id, customer_id, order_id) WHERE order_id IS NOT NULL;
CREATE UNIQUE INDEX reviews_one_per_product ON reviews (tenant_id, customer_id, product_id) WHERE product_id IS NOT NULL AND order_id IS NULL;
CREATE UNIQUE INDEX reviews_one_per_store ON reviews (tenant_id, customer_id) WHERE subject='store' AND order_id IS NULL AND product_id IS NULL;
CREATE INDEX reviews_queue ON reviews (tenant_id, status, created_at DESC);
CREATE INDEX reviews_product ON reviews (tenant_id, product_id, status) WHERE product_id IS NOT NULL;
CREATE TRIGGER reviews_touch BEFORE UPDATE ON reviews FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('reviews');

/* ---------- what customers ask for ---------- */
CREATE TABLE customer_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,
  customer_id uuid NOT NULL,
  kind text NOT NULL DEFAULT 'suggestion' CHECK (kind IN ('suggestion', 'complaint', 'product', 'other')),
  subject text NOT NULL,
  body text,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'in_progress', 'answered', 'closed')),
  reply text,
  replied_by uuid,
  replied_at timestamptz,
  branch_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id)
);
CREATE UNIQUE INDEX customer_requests_code_uq ON customer_requests (tenant_id, code);
CREATE INDEX customer_requests_queue ON customer_requests (tenant_id, status, created_at DESC);
CREATE INDEX customer_requests_customer ON customer_requests (tenant_id, customer_id, created_at DESC);
CREATE TRIGGER customer_requests_touch BEFORE UPDATE ON customer_requests FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('customer_requests');

/* ---------- tell me when it is back ---------- */
CREATE TABLE stock_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL,
  variant_id uuid NOT NULL,
  product_id uuid NOT NULL,
  branch_id uuid,
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'notified', 'cancelled')),
  notified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, variant_id) REFERENCES product_variants (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id) ON DELETE CASCADE
);
-- one person waiting once for one thing
CREATE UNIQUE INDEX stock_alerts_waiting_uq ON stock_alerts (tenant_id, customer_id, variant_id) WHERE status = 'waiting';
CREATE INDEX stock_alerts_variant ON stock_alerts (tenant_id, variant_id) WHERE status = 'waiting';
SELECT enable_tenant_rls('stock_alerts');
