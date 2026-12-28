-- v02 Catalog, Copies, Malayalam Trigram Search & Bulk Import Staging

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'copy_condition') THEN
    CREATE TYPE copy_condition AS ENUM ('good', 'worn', 'damaged', 'lost');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'copy_status') THEN
    CREATE TYPE copy_status AS ENUM (
      'available',
      'lent_local',
      'reserved',
      'lent_inter_church',
      'lost',
      'damaged',
      'archived'
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'import_job_status') THEN
    CREATE TYPE import_job_status AS ENUM ('previewed', 'committed', 'failed', 'cancelled');
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS titles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  diocese_id uuid NOT NULL REFERENCES dioceses(id) ON DELETE RESTRICT,
  forane_id uuid NOT NULL REFERENCES foranes(id) ON DELETE RESTRICT,
  church_id uuid NOT NULL REFERENCES churches(id) ON DELETE RESTRICT,
  title text NOT NULL,
  title_normalized text NOT NULL,
  author text NOT NULL DEFAULT '',
  author_normalized text NOT NULL DEFAULT '',
  language text NOT NULL DEFAULT 'ml',
  category text NOT NULL DEFAULT 'General',
  age_group text NOT NULL DEFAULT 'All Ages',
  isbn text,
  publisher text,
  cover_url text,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS titles_church_active_idx
  ON titles (church_id, archived_at, created_at DESC);
CREATE INDEX IF NOT EXISTS titles_hierarchy_idx
  ON titles (diocese_id, forane_id, church_id) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS titles_filters_idx
  ON titles (language, category, age_group) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS titles_title_norm_trgm_idx
  ON titles USING gin (title_normalized gin_trgm_ops);
CREATE INDEX IF NOT EXISTS titles_author_norm_trgm_idx
  ON titles USING gin (author_normalized gin_trgm_ops);

CREATE TABLE IF NOT EXISTS copies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title_id uuid NOT NULL REFERENCES titles(id) ON DELETE RESTRICT,
  diocese_id uuid NOT NULL REFERENCES dioceses(id) ON DELETE RESTRICT,
  forane_id uuid NOT NULL REFERENCES foranes(id) ON DELETE RESTRICT,
  church_id uuid NOT NULL REFERENCES churches(id) ON DELETE RESTRICT,
  accession_code text NOT NULL,
  qr_token text NOT NULL,
  condition copy_condition NOT NULL DEFAULT 'good',
  status copy_status NOT NULL DEFAULT 'available',
  replacement_price_inr numeric(10, 2),
  source_type text,
  source_ref text,
  legacy_meta jsonb,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS copies_church_accession_uidx
  ON copies (church_id, accession_code);
CREATE UNIQUE INDEX IF NOT EXISTS copies_qr_token_uidx
  ON copies (qr_token);
CREATE UNIQUE INDEX IF NOT EXISTS copies_source_ref_uidx
  ON copies (church_id, source_type, source_ref)
  WHERE source_type IS NOT NULL AND source_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS copies_hierarchy_status_idx
  ON copies (diocese_id, forane_id, church_id, status)
  WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS copies_title_status_idx
  ON copies (title_id, status)
  WHERE archived_at IS NULL;

CREATE TABLE IF NOT EXISTS import_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  church_id uuid NOT NULL REFERENCES churches(id) ON DELETE RESTRICT,
  uploaded_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  file_name text NOT NULL,
  file_type text NOT NULL CHECK (file_type IN ('csv', 'xlsx')),
  status import_job_status NOT NULL DEFAULT 'previewed',
  total_rows integer NOT NULL DEFAULT 0,
  valid_rows integer NOT NULL DEFAULT 0,
  error_rows integer NOT NULL DEFAULT 0,
  staging_rows jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  committed_at timestamptz
);
CREATE INDEX IF NOT EXISTS import_jobs_church_created_idx
  ON import_jobs (church_id, created_at DESC);

-- RLS policies for catalog tables
ALTER TABLE titles ENABLE ROW LEVEL SECURITY;
ALTER TABLE copies ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS titles_select_policy ON titles;
CREATE POLICY titles_select_policy ON titles
  FOR SELECT USING (
    app_is_super_admin()
    OR app_in_csv_uuids('app.diocese_ids', diocese_id)
    OR app_in_csv_uuids('app.forane_ids', forane_id)
    OR app_in_csv_uuids('app.church_ids', church_id)
  );

DROP POLICY IF EXISTS titles_write_policy ON titles;
CREATE POLICY titles_write_policy ON titles
  FOR ALL USING (
    app_is_super_admin()
    OR app_in_csv_uuids('app.church_ids', church_id)
  ) WITH CHECK (
    app_is_super_admin()
    OR app_in_csv_uuids('app.church_ids', church_id)
  );

DROP POLICY IF EXISTS copies_select_policy ON copies;
CREATE POLICY copies_select_policy ON copies
  FOR SELECT USING (
    app_is_super_admin()
    OR app_in_csv_uuids('app.diocese_ids', diocese_id)
    OR app_in_csv_uuids('app.forane_ids', forane_id)
    OR app_in_csv_uuids('app.church_ids', church_id)
  );

DROP POLICY IF EXISTS copies_write_policy ON copies;
CREATE POLICY copies_write_policy ON copies
  FOR ALL USING (
    app_is_super_admin()
    OR app_in_csv_uuids('app.church_ids', church_id)
  ) WITH CHECK (
    app_is_super_admin()
    OR app_in_csv_uuids('app.church_ids', church_id)
  );

DROP POLICY IF EXISTS import_jobs_policy ON import_jobs;
CREATE POLICY import_jobs_policy ON import_jobs
  FOR ALL USING (
    app_is_super_admin()
    OR app_in_csv_uuids('app.church_ids', church_id)
  ) WITH CHECK (
    app_is_super_admin()
    OR app_in_csv_uuids('app.church_ids', church_id)
  );

-- Safe cross-church availability projection (SECURITY DEFINER).
-- Returns ONLY bibliographic metadata and coarse availability counts — NEVER borrower, member,
-- loan history, QR token, or internal notes from other churches.
CREATE OR REPLACE FUNCTION fn_cross_church_availability(
  p_diocese_id uuid,
  p_forane_id uuid DEFAULT NULL,
  p_q_norm text DEFAULT NULL,
  p_language text DEFAULT NULL,
  p_category text DEFAULT NULL,
  p_age_group text DEFAULT NULL,
  p_available_only boolean DEFAULT false,
  p_limit integer DEFAULT 30
)
RETURNS TABLE (
  title_id uuid,
  title text,
  author text,
  language text,
  category text,
  age_group text,
  isbn text,
  publisher text,
  diocese_id uuid,
  forane_id uuid,
  forane_name text,
  church_id uuid,
  church_name text,
  total_copies bigint,
  available_copies bigint
)
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    t.id AS title_id,
    t.title,
    t.author,
    t.language,
    t.category,
    t.age_group,
    t.isbn,
    t.publisher,
    t.diocese_id,
    t.forane_id,
    f.name AS forane_name,
    t.church_id,
    c.name AS church_name,
    COUNT(cp.id) AS total_copies,
    COUNT(cp.id) FILTER (WHERE cp.status = 'available') AS available_copies
  FROM titles t
  JOIN foranes f ON f.id = t.forane_id
  JOIN churches c ON c.id = t.church_id
  LEFT JOIN copies cp ON cp.title_id = t.id AND cp.archived_at IS NULL AND cp.status <> 'archived'
  WHERE t.archived_at IS NULL
    AND t.diocese_id = p_diocese_id
    AND (p_forane_id IS NULL OR t.forane_id = p_forane_id)
    AND (
      p_q_norm IS NULL OR p_q_norm = ''
      OR t.title_normalized LIKE '%' || p_q_norm || '%'
      OR t.author_normalized LIKE '%' || p_q_norm || '%'
    )
    AND (p_language IS NULL OR p_language = '' OR t.language = p_language)
    AND (p_category IS NULL OR p_category = '' OR t.category = p_category)
    AND (p_age_group IS NULL OR p_age_group = '' OR t.age_group = p_age_group)
  GROUP BY t.id, f.name, c.name
  HAVING (NOT p_available_only) OR COUNT(cp.id) FILTER (WHERE cp.status = 'available') > 0
  ORDER BY available_copies DESC, t.title ASC
  LIMIT LEAST(GREATEST(p_limit, 1), 50);
$$ LANGUAGE sql STABLE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lms_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON titles, copies, import_jobs TO lms_app;
    GRANT EXECUTE ON FUNCTION fn_cross_church_availability(uuid, uuid, text, text, text, text, boolean, integer) TO lms_app;
  END IF;
END
$$;
