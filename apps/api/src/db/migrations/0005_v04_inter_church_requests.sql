-- v04 Inter-Church Borrowing Requests & Immutable request_events timeline

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'request_type') THEN
    CREATE TYPE request_type AS ENUM ('same_forane', 'cross_forane');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'request_status') THEN
    CREATE TYPE request_status AS ENUM (
      'requested',
      'pending_forane_endorsement',
      'owner_confirmed',
      'pending_forane_approval',
      'pending_diocese_approval',
      'approved',
      'dispatched',
      'received',
      'return_dispatched',
      'returned',
      'rejected',
      'cancelled',
      'expired',
      'overdue',
      'lost',
      'damaged'
    );
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS inter_church_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_type request_type NOT NULL,
  requester_diocese_id uuid NOT NULL REFERENCES dioceses(id) ON DELETE RESTRICT,
  requester_forane_id uuid NOT NULL REFERENCES foranes(id) ON DELETE RESTRICT,
  requester_church_id uuid NOT NULL REFERENCES churches(id) ON DELETE RESTRICT,
  owner_diocese_id uuid NOT NULL REFERENCES dioceses(id) ON DELETE RESTRICT,
  owner_forane_id uuid NOT NULL REFERENCES foranes(id) ON DELETE RESTRICT,
  owner_church_id uuid NOT NULL REFERENCES churches(id) ON DELETE RESTRICT,
  requested_title_id uuid NOT NULL REFERENCES titles(id) ON DELETE RESTRICT,
  copy_id uuid REFERENCES copies(id) ON DELETE RESTRICT,
  status request_status NOT NULL,
  requested_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  reason text,
  rejection_reason text,
  due_at timestamptz,
  expires_at timestamptz NOT NULL,
  dispatched_at timestamptz,
  received_at timestamptz,
  return_dispatched_at timestamptz,
  returned_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_distinct_churches CHECK (requester_church_id <> owner_church_id)
);

-- Storage-layer lock: a physical copy can NEVER be reserved by two active inter-church requests.
CREATE UNIQUE INDEX IF NOT EXISTS icr_active_copy_uidx
  ON inter_church_requests (copy_id)
  WHERE copy_id IS NOT NULL AND status IN (
    'owner_confirmed',
    'pending_forane_approval',
    'pending_diocese_approval',
    'approved',
    'dispatched',
    'received',
    'return_dispatched',
    'overdue'
  );

CREATE INDEX IF NOT EXISTS icr_requester_status_idx ON inter_church_requests (requester_church_id, status);
CREATE INDEX IF NOT EXISTS icr_owner_status_idx ON inter_church_requests (owner_church_id, status);
CREATE INDEX IF NOT EXISTS icr_forane_status_idx ON inter_church_requests (owner_forane_id, status);
CREATE INDEX IF NOT EXISTS icr_expires_idx ON inter_church_requests (status, expires_at);

CREATE TABLE IF NOT EXISTS request_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES inter_church_requests(id) ON DELETE RESTRICT,
  from_status request_status,
  to_status request_status NOT NULL,
  actor_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  actor_role text,
  reason text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS request_events_req_idx ON request_events (request_id, created_at ASC);

-- Append-only enforcement for request_events
CREATE OR REPLACE FUNCTION prevent_request_event_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'request_events is append-only; % is not allowed', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_request_events_no_update ON request_events;
CREATE TRIGGER trg_request_events_no_update
  BEFORE UPDATE OR DELETE ON request_events
  FOR EACH ROW EXECUTE FUNCTION prevent_request_event_mutation();

-- RLS policies
ALTER TABLE inter_church_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE request_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS icr_select_policy ON inter_church_requests;
CREATE POLICY icr_select_policy ON inter_church_requests
  FOR SELECT USING (
    app_is_super_admin()
    OR app_in_csv_uuids('app.diocese_ids', requester_diocese_id)
    OR app_in_csv_uuids('app.diocese_ids', owner_diocese_id)
    OR app_in_csv_uuids('app.forane_ids', requester_forane_id)
    OR app_in_csv_uuids('app.forane_ids', owner_forane_id)
    OR app_in_csv_uuids('app.church_ids', requester_church_id)
    OR app_in_csv_uuids('app.church_ids', owner_church_id)
  );

DROP POLICY IF EXISTS icr_write_policy ON inter_church_requests;
CREATE POLICY icr_write_policy ON inter_church_requests
  FOR ALL USING (
    app_is_super_admin()
    OR app_in_csv_uuids('app.diocese_ids', requester_diocese_id)
    OR app_in_csv_uuids('app.diocese_ids', owner_diocese_id)
    OR app_in_csv_uuids('app.forane_ids', requester_forane_id)
    OR app_in_csv_uuids('app.forane_ids', owner_forane_id)
    OR app_in_csv_uuids('app.church_ids', requester_church_id)
    OR app_in_csv_uuids('app.church_ids', owner_church_id)
  ) WITH CHECK (
    app_is_super_admin()
    OR app_in_csv_uuids('app.diocese_ids', requester_diocese_id)
    OR app_in_csv_uuids('app.diocese_ids', owner_diocese_id)
    OR app_in_csv_uuids('app.forane_ids', requester_forane_id)
    OR app_in_csv_uuids('app.forane_ids', owner_forane_id)
    OR app_in_csv_uuids('app.church_ids', requester_church_id)
    OR app_in_csv_uuids('app.church_ids', owner_church_id)
  );

DROP POLICY IF EXISTS request_events_select_policy ON request_events;
CREATE POLICY request_events_select_policy ON request_events
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM inter_church_requests r
      WHERE r.id = request_events.request_id
    )
  );

DROP POLICY IF EXISTS request_events_insert_policy ON request_events;
CREATE POLICY request_events_insert_policy ON request_events
  FOR INSERT WITH CHECK (true);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lms_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON inter_church_requests TO lms_app;
    GRANT SELECT, INSERT ON request_events TO lms_app;
    REVOKE UPDATE, DELETE ON request_events FROM lms_app;
  END IF;
END
$$;
