-- UPLINK Retail OS — M1 foundation: stores (tenants), branches, warehouses, staff, roles, modules, media, audit.
-- Isolation: every tenant table has Row-Level Security (FORCE) keyed on the transaction settings
-- app.tenant_id / app.bypass_rls (see src/platform/db.ts). Cross-store references are also impossible at the
-- FK level: child tables reference (tenant_id, id) pairs, never a bare id.

CREATE OR REPLACE FUNCTION app_tenant() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;
CREATE OR REPLACE FUNCTION app_bypass() RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT coalesce(current_setting('app.bypass_rls', true), '') = 'on' $$;

/* Turns on store isolation for a table that has a tenant_id column. Used by every later migration too. */
CREATE OR REPLACE FUNCTION enable_tenant_rls(tbl regclass) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', tbl);
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', tbl);
  EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %s', tbl);
  EXECUTE format('CREATE POLICY tenant_isolation ON %s USING (app_bypass() OR tenant_id = app_tenant()) WITH CHECK (app_bypass() OR tenant_id = app_tenant())', tbl);
END $$;

CREATE OR REPLACE FUNCTION touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN NEW.updated_at = now(); RETURN NEW; END $$;

CREATE SEQUENCE IF NOT EXISTS seq_tenant;

/* ---------- stores ---------- */
CREATE TABLE tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  slug text NOT NULL,
  name text NOT NULL,
  legal_name text,
  business_template text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'archived')),
  status_reason text,
  country text NOT NULL DEFAULT 'EG',
  currency text NOT NULL DEFAULT 'EGP',
  timezone text NOT NULL DEFAULT 'Africa/Cairo',
  locale text NOT NULL DEFAULT 'ar',
  tax_number text,
  commercial_register text,
  phone text,
  email text,
  website text,
  city text,
  address text,
  branding jsonb NOT NULL DEFAULT '{}'::jsonb,   -- look, mode, colours, logo media, receipt header/footer
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,   -- tax, business behaviour flags, units
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX tenants_slug_uq ON tenants (lower(slug));
CREATE TRIGGER tenants_touch BEFORE UPDATE ON tenants FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_self ON tenants USING (app_bypass() OR id = app_tenant()) WITH CHECK (app_bypass() OR id = app_tenant());

CREATE TABLE tenant_modules (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  module text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, module)
);
SELECT enable_tenant_rls('tenant_modules');

/* ---------- branches & warehouses ---------- */
CREATE TABLE branches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  city text,
  address text,
  phone text,
  location jsonb,                                  -- {lat, lng} for pickup directions
  opening_hours jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_main boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX branches_code_uq ON branches (tenant_id, lower(code));
CREATE UNIQUE INDEX branches_one_main ON branches (tenant_id) WHERE is_main;
CREATE TRIGGER branches_touch BEFORE UPDATE ON branches FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('branches');

CREATE TABLE warehouses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id uuid,                                  -- NULL = central warehouse not tied to a branch
  code text NOT NULL,
  name text NOT NULL,
  kind text NOT NULL DEFAULT 'store' CHECK (kind IN ('store', 'central', 'transit', 'damaged')),
  is_default boolean NOT NULL DEFAULT false,       -- the stock location a branch sells from
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id)
);
CREATE UNIQUE INDEX warehouses_code_uq ON warehouses (tenant_id, lower(code));
CREATE UNIQUE INDEX warehouses_branch_default ON warehouses (tenant_id, branch_id) WHERE is_default;
CREATE TRIGGER warehouses_touch BEFORE UPDATE ON warehouses FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('warehouses');

/* ---------- staff, roles ---------- */
CREATE TABLE roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  description text,
  permissions text[] NOT NULL DEFAULT '{}',
  is_system boolean NOT NULL DEFAULT false,        -- the owner role: never edited or deleted
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX roles_code_uq ON roles (tenant_id, lower(code));
CREATE TRIGGER roles_touch BEFORE UPDATE ON roles FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('roles');

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  username text NOT NULL,
  name text NOT NULL,
  phone text,
  email text,
  password_hash text NOT NULL,                     -- scrypt; never returned by any API
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  is_owner boolean NOT NULL DEFAULT false,
  all_branches boolean NOT NULL DEFAULT false,
  must_change_password boolean NOT NULL DEFAULT false,
  session_version integer NOT NULL DEFAULT 1,      -- bump = every open session of this user ends
  failed_logins integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  last_login_at timestamptz,
  last_login_ip text,
  password_changed_at timestamptz,
  preferences jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX users_username_uq ON users (tenant_id, lower(username)) WHERE deleted_at IS NULL;
CREATE INDEX users_tenant_status ON users (tenant_id, status) WHERE deleted_at IS NULL;
CREATE TRIGGER users_touch BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('users');

CREATE TABLE user_roles (
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  role_id uuid NOT NULL,
  PRIMARY KEY (user_id, role_id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, role_id) REFERENCES roles (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX user_roles_role ON user_roles (tenant_id, role_id);
SELECT enable_tenant_rls('user_roles');

CREATE TABLE user_branches (
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  PRIMARY KEY (user_id, branch_id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id) ON DELETE CASCADE
);
SELECT enable_tenant_rls('user_branches');

/* ---------- media (logos now, product photos in M2) ----------
   Binary files are content-addressed on disk (one copy per unique image); each store gets its own record.
   tenant_id NULL = a platform-global asset (the shared UPLINK barcode catalogue): readable by every store,
   writable only by the platform. */
CREATE TABLE media_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid REFERENCES tenants(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('logo', 'favicon', 'product', 'category', 'avatar', 'document')),
  sha256 text NOT NULL,
  mime text NOT NULL,
  bytes integer NOT NULL,
  width integer,
  height integer,
  storage_key text NOT NULL,
  variants jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_public boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending', 'rejected', 'deleted')),
  original_name text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX media_dedupe ON media_assets (tenant_id, sha256, kind);
ALTER TABLE media_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE media_assets FORCE ROW LEVEL SECURITY;
CREATE POLICY media_read ON media_assets FOR SELECT USING (app_bypass() OR tenant_id = app_tenant() OR tenant_id IS NULL);
CREATE POLICY media_write ON media_assets FOR ALL USING (app_bypass() OR tenant_id = app_tenant()) WITH CHECK (app_bypass() OR tenant_id = app_tenant());

/* ---------- audit (append-only, hash-chained per store) ---------- */
CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  at timestamptz NOT NULL DEFAULT now(),
  actor_type text NOT NULL,                        -- user | platform | system | customer
  actor_id uuid,
  actor_label text NOT NULL,
  action text NOT NULL,
  target_type text,
  target_id text,
  target_label text,
  branch_id uuid,
  before jsonb,
  after jsonb,
  result text NOT NULL DEFAULT 'ok' CHECK (result IN ('ok', 'denied', 'failed')),
  reason text,
  ip text,
  user_agent text,
  request_id text,
  prev_hash text,
  hash text NOT NULL
);
CREATE INDEX audit_tenant_id ON audit_log (tenant_id, id DESC);
CREATE INDEX audit_tenant_action ON audit_log (tenant_id, action);
CREATE INDEX audit_tenant_actor ON audit_log (tenant_id, actor_id);
SELECT enable_tenant_rls('audit_log');

CREATE OR REPLACE FUNCTION audit_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit log is append-only';
END $$;
CREATE TRIGGER audit_log_no_update BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION audit_append_only();

/* ---------- platform (UPLINK staff who run the SaaS) ---------- */
CREATE TABLE platform_admins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  name text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL DEFAULT 'admin' CHECK (role IN ('owner', 'admin', 'support')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  session_version integer NOT NULL DEFAULT 1,
  failed_logins integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX platform_admins_email_uq ON platform_admins (lower(email));
CREATE TRIGGER platform_admins_touch BEFORE UPDATE ON platform_admins FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE platform_audit_log (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  actor_id uuid,
  actor_label text NOT NULL,
  action text NOT NULL,
  tenant_id uuid,
  target_type text,
  target_id text,
  target_label text,
  before jsonb,
  after jsonb,
  result text NOT NULL DEFAULT 'ok',
  reason text,
  ip text,
  user_agent text,
  request_id text,
  prev_hash text,
  hash text NOT NULL
);
CREATE INDEX platform_audit_id ON platform_audit_log (id DESC);
CREATE TRIGGER platform_audit_no_update BEFORE UPDATE OR DELETE ON platform_audit_log FOR EACH ROW EXECUTE FUNCTION audit_append_only();
