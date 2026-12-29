-- v03 Members (minimal minor data + DPDP consent ledger) & Local Loans (atomic copy lock)

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'parental_consent_status') THEN
    CREATE TYPE parental_consent_status AS ENUM ('pending', 'verified', 'withdrawn', 'not_required');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'loan_status') THEN
    CREATE TYPE loan_status AS ENUM ('active', 'overdue', 'returned', 'lost', 'damaged');
  END IF;
END
$$;

-- Minimal minor data ONLY: no photos, addresses, phone numbers, emails, or birth dates.
CREATE TABLE IF NOT EXISTS members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  diocese_id uuid NOT NULL REFERENCES dioceses(id) ON DELETE RESTRICT,
  forane_id uuid NOT NULL REFERENCES foranes(id) ON DELETE RESTRICT,
  church_id uuid NOT NULL REFERENCES churches(id) ON DELETE RESTRICT,
  full_name text NOT NULL,
  class_label text NOT NULL,
  parental_consent_status parental_consent_status NOT NULL DEFAULT 'pending',
  consent_recorded_at timestamptz,
  consent_recorded_by uuid REFERENCES users(id) ON DELETE SET NULL,
  consent_reference text,
  retention_until timestamptz,
  anonymized_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS members_church_active_idx
  ON members (church_id, archived_at, full_name);

CREATE TABLE IF NOT EXISTS loans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  diocese_id uuid NOT NULL REFERENCES dioceses(id) ON DELETE RESTRICT,
  forane_id uuid NOT NULL REFERENCES foranes(id) ON DELETE RESTRICT,
  church_id uuid NOT NULL REFERENCES churches(id) ON DELETE RESTRICT,
  copy_id uuid NOT NULL REFERENCES copies(id) ON DELETE RESTRICT,
  member_id uuid NOT NULL REFERENCES members(id) ON DELETE RESTRICT,
  issued_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  returned_to uuid REFERENCES users(id) ON DELETE SET NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  due_at timestamptz NOT NULL,
  returned_at timestamptz,
  status loan_status NOT NULL DEFAULT 'active',
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Storage-layer guarantee: one physical copy can NEVER have two concurrent active/overdue loans.
CREATE UNIQUE INDEX IF NOT EXISTS loans_active_copy_uidx
  ON loans (copy_id)
  WHERE status IN ('active', 'overdue');

CREATE INDEX IF NOT EXISTS loans_church_status_due_idx
  ON loans (church_id, status, due_at);
CREATE INDEX IF NOT EXISTS loans_member_status_idx
  ON loans (member_id, status);

-- Strict church-local RLS for minor data & loans.
-- Notice: forane_vicar and diocese_approver have ZERO SELECT access to members or loans!
ALTER TABLE members ENABLE ROW LEVEL SECURITY;
ALTER TABLE loans ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS members_church_policy ON members;
CREATE POLICY members_church_policy ON members
  FOR ALL USING (
    app_in_csv_uuids('app.church_ids', church_id)
    OR app_is_super_admin()
  ) WITH CHECK (
    app_in_csv_uuids('app.church_ids', church_id)
    OR app_is_super_admin()
  );

DROP POLICY IF EXISTS loans_church_policy ON loans;
CREATE POLICY loans_church_policy ON loans
  FOR ALL USING (
    app_in_csv_uuids('app.church_ids', church_id)
    OR app_is_super_admin()
  ) WITH CHECK (
    app_in_csv_uuids('app.church_ids', church_id)
    OR app_is_super_admin()
  );

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lms_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON members, loans TO lms_app;
  END IF;
END
$$;
