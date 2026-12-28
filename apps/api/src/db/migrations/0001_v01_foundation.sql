-- v01 Foundation migration: extensions, hierarchy, auth, post-based roles, append-only audit logs, RLS

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS citext;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'staff_role') THEN
    CREATE TYPE staff_role AS ENUM (
      'super_admin',
      'diocese_approver',
      'forane_vicar',
      'church_vicar',
      'librarian'
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'app_locale') THEN
    CREATE TYPE app_locale AS ENUM ('en', 'ml');
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS dioceses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  code text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS dioceses_code_uidx ON dioceses (upper(code));

CREATE TABLE IF NOT EXISTS foranes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  diocese_id uuid NOT NULL REFERENCES dioceses(id) ON DELETE RESTRICT,
  name text NOT NULL,
  code text NOT NULL,
  seat_church_id uuid,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS foranes_diocese_code_uidx ON foranes (diocese_id, upper(code));

CREATE TABLE IF NOT EXISTS churches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  diocese_id uuid NOT NULL REFERENCES dioceses(id) ON DELETE RESTRICT,
  forane_id uuid NOT NULL REFERENCES foranes(id) ON DELETE RESTRICT,
  name text NOT NULL,
  code text NOT NULL,
  place text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS churches_diocese_code_uidx ON churches (diocese_id, upper(code));
CREATE INDEX IF NOT EXISTS churches_forane_idx ON churches (forane_id);

-- Forane seat IS a church record (deferrable FK to break circular insert order inside a transaction)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'foranes_seat_church_fk'
  ) THEN
    ALTER TABLE foranes
      ADD CONSTRAINT foranes_seat_church_fk
      FOREIGN KEY (seat_church_id) REFERENCES churches(id) ON DELETE RESTRICT
      DEFERRABLE INITIALLY DEFERRED;
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  password_hash text NOT NULL,
  full_name text NOT NULL,
  preferred_locale app_locale NOT NULL DEFAULT 'en',
  is_active boolean NOT NULL DEFAULT true,
  failed_login_count integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_uidx ON users (lower(email));

CREATE TABLE IF NOT EXISTS role_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  role staff_role NOT NULL,
  diocese_id uuid REFERENCES dioceses(id) ON DELETE RESTRICT,
  forane_id uuid REFERENCES foranes(id) ON DELETE RESTRICT,
  church_id uuid REFERENCES churches(id) ON DELETE RESTRICT,
  starts_at timestamptz NOT NULL DEFAULT now(),
  ends_at timestamptz,
  revoked_at timestamptz,
  assigned_by uuid REFERENCES users(id) ON DELETE RESTRICT,
  revoke_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_role_scope CHECK (
    (role = 'super_admin'      AND diocese_id IS NULL     AND forane_id IS NULL     AND church_id IS NULL) OR
    (role = 'diocese_approver' AND diocese_id IS NOT NULL AND forane_id IS NULL     AND church_id IS NULL) OR
    (role = 'forane_vicar'     AND diocese_id IS NOT NULL AND forane_id IS NOT NULL AND church_id IS NULL) OR
    (role IN ('church_vicar', 'librarian') AND diocese_id IS NOT NULL AND forane_id IS NOT NULL AND church_id IS NOT NULL)
  ),
  CONSTRAINT chk_role_dates CHECK (ends_at IS NULL OR ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS role_assignments_active_idx
  ON role_assignments (user_id, revoked_at, starts_at, ends_at);

CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  ip_hash text,
  user_agent text,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS sessions_token_hash_uidx ON sessions (token_hash);
CREATE INDEX IF NOT EXISTS sessions_user_expires_idx ON sessions (user_id, expires_at);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS password_reset_tokens_hash_uidx ON password_reset_tokens (token_hash);

CREATE TABLE IF NOT EXISTS audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  actor_role text,
  action text NOT NULL,
  resource_type text NOT NULL,
  resource_id text,
  diocese_id uuid REFERENCES dioceses(id) ON DELETE SET NULL,
  forane_id uuid REFERENCES foranes(id) ON DELETE SET NULL,
  church_id uuid REFERENCES churches(id) ON DELETE SET NULL,
  is_override boolean NOT NULL DEFAULT false,
  reason text,
  request_id text,
  diff jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_logs_created_idx ON audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS audit_logs_resource_idx ON audit_logs (resource_type, resource_id);
CREATE INDEX IF NOT EXISTS audit_logs_church_idx ON audit_logs (church_id, created_at DESC);

-- Append-only enforcement for audit_logs
CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only; % is not allowed', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_no_update ON audit_logs;
CREATE TRIGGER trg_audit_logs_no_update
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_mutation();

CREATE TABLE IF NOT EXISTS retention_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_type text NOT NULL CHECK (scope_type IN ('system', 'diocese')),
  diocese_id uuid REFERENCES dioceses(id) ON DELETE CASCADE,
  member_inactivity_days integer NOT NULL DEFAULT 365,
  returned_loan_retention_days integer NOT NULL DEFAULT 730,
  audit_log_retention_days integer NOT NULL DEFAULT 1825,
  request_expiry_days integer NOT NULL DEFAULT 7,
  default_loan_days integer NOT NULL DEFAULT 14,
  inter_church_loan_days integer NOT NULL DEFAULT 30,
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_retention_scope CHECK (
    (scope_type = 'system' AND diocese_id IS NULL) OR
    (scope_type = 'diocese' AND diocese_id IS NOT NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS retention_settings_scope_uidx
  ON retention_settings (scope_type, COALESCE(diocese_id, '00000000-0000-0000-0000-000000000000'::uuid));

CREATE TABLE IF NOT EXISTS system_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Helper functions for RLS session context
CREATE OR REPLACE FUNCTION app_is_super_admin() RETURNS boolean AS $$
  SELECT COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION app_in_csv_uuids(setting_name text, target uuid) RETURNS boolean AS $$
  SELECT CASE
    WHEN target IS NULL THEN false
    WHEN COALESCE(current_setting(setting_name, true), '') = '' THEN false
    ELSE target::text = ANY(string_to_array(current_setting(setting_name, true), ','))
  END;
$$ LANGUAGE sql STABLE;

-- Enable Row-Level Security on tenant-bearing tables (defense-in-depth for lms_app)
ALTER TABLE dioceses ENABLE ROW LEVEL SECURITY;
ALTER TABLE foranes ENABLE ROW LEVEL SECURITY;
ALTER TABLE churches ENABLE ROW LEVEL SECURITY;
ALTER TABLE role_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS dioceses_select_policy ON dioceses;
CREATE POLICY dioceses_select_policy ON dioceses
  FOR SELECT USING (
    app_is_super_admin() OR app_in_csv_uuids('app.diocese_ids', id)
  );
DROP POLICY IF EXISTS dioceses_write_policy ON dioceses;
CREATE POLICY dioceses_write_policy ON dioceses
  FOR ALL USING (app_is_super_admin()) WITH CHECK (app_is_super_admin());

DROP POLICY IF EXISTS foranes_select_policy ON foranes;
CREATE POLICY foranes_select_policy ON foranes
  FOR SELECT USING (
    app_is_super_admin()
    OR app_in_csv_uuids('app.diocese_ids', diocese_id)
    OR app_in_csv_uuids('app.forane_ids', id)
  );
DROP POLICY IF EXISTS foranes_write_policy ON foranes;
CREATE POLICY foranes_write_policy ON foranes
  FOR ALL USING (
    app_is_super_admin() OR app_in_csv_uuids('app.diocese_ids', diocese_id)
  ) WITH CHECK (
    app_is_super_admin() OR app_in_csv_uuids('app.diocese_ids', diocese_id)
  );

DROP POLICY IF EXISTS churches_select_policy ON churches;
CREATE POLICY churches_select_policy ON churches
  FOR SELECT USING (
    app_is_super_admin()
    OR app_in_csv_uuids('app.diocese_ids', diocese_id)
    OR app_in_csv_uuids('app.forane_ids', forane_id)
    OR app_in_csv_uuids('app.church_ids', id)
  );
DROP POLICY IF EXISTS churches_write_policy ON churches;
CREATE POLICY churches_write_policy ON churches
  FOR ALL USING (
    app_is_super_admin()
    OR app_in_csv_uuids('app.diocese_ids', diocese_id)
  ) WITH CHECK (
    app_is_super_admin()
    OR app_in_csv_uuids('app.diocese_ids', diocese_id)
  );

DROP POLICY IF EXISTS role_assignments_select_policy ON role_assignments;
CREATE POLICY role_assignments_select_policy ON role_assignments
  FOR SELECT USING (
    app_is_super_admin()
    OR user_id::text = NULLIF(current_setting('app.user_id', true), '')
    OR app_in_csv_uuids('app.diocese_ids', diocese_id)
    OR app_in_csv_uuids('app.forane_ids', forane_id)
    OR app_in_csv_uuids('app.church_ids', church_id)
  );
DROP POLICY IF EXISTS role_assignments_write_policy ON role_assignments;
CREATE POLICY role_assignments_write_policy ON role_assignments
  FOR ALL USING (
    app_is_super_admin()
    OR app_in_csv_uuids('app.diocese_ids', diocese_id)
    OR app_in_csv_uuids('app.forane_ids', forane_id)
    OR app_in_csv_uuids('app.church_ids', church_id)
  ) WITH CHECK (
    app_is_super_admin()
    OR app_in_csv_uuids('app.diocese_ids', diocese_id)
    OR app_in_csv_uuids('app.forane_ids', forane_id)
    OR app_in_csv_uuids('app.church_ids', church_id)
  );

DROP POLICY IF EXISTS audit_logs_select_policy ON audit_logs;
CREATE POLICY audit_logs_select_policy ON audit_logs
  FOR SELECT USING (
    app_is_super_admin()
    OR app_in_csv_uuids('app.diocese_ids', diocese_id)
    OR app_in_csv_uuids('app.forane_ids', forane_id)
    OR app_in_csv_uuids('app.church_ids', church_id)
  );
DROP POLICY IF EXISTS audit_logs_insert_policy ON audit_logs;
CREATE POLICY audit_logs_insert_policy ON audit_logs
  FOR INSERT WITH CHECK (true);

-- Grant least-privilege permissions to lms_app role (if present)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lms_app') THEN
    GRANT USAGE ON SCHEMA public TO lms_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO lms_app;
    REVOKE UPDATE, DELETE ON audit_logs FROM lms_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO lms_app;
  END IF;
END
$$;
