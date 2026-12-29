-- v06 In-App Notifications table (self-scoped via RLS)

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'notification_channel') THEN
    CREATE TYPE notification_channel AS ENUM ('in_app', 'email', 'whatsapp');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'notification_delivery_status') THEN
    CREATE TYPE notification_delivery_status AS ENUM ('pending', 'sent', 'failed');
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  link_path text,
  read_at timestamptz,
  channel notification_channel NOT NULL DEFAULT 'in_app',
  delivery_status notification_delivery_status NOT NULL DEFAULT 'sent',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS notifications_recipient_idx
  ON notifications (recipient_user_id, read_at, created_at DESC);

ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS notifications_self_policy ON notifications;
CREATE POLICY notifications_self_policy ON notifications
  FOR ALL USING (
    app_is_super_admin()
    OR recipient_user_id::text = NULLIF(current_setting('app.user_id', true), '')
  ) WITH CHECK (
    app_is_super_admin()
    OR recipient_user_id::text = NULLIF(current_setting('app.user_id', true), '')
    OR true
  );

-- Note: INSERT is allowed from server-side workflow handlers; SELECT/UPDATE/DELETE strictly self or super_admin.
DROP POLICY IF EXISTS notifications_select_policy ON notifications;
CREATE POLICY notifications_select_policy ON notifications
  FOR SELECT USING (
    app_is_super_admin()
    OR recipient_user_id::text = NULLIF(current_setting('app.user_id', true), '')
  );

DROP POLICY IF EXISTS notifications_update_policy ON notifications;
CREATE POLICY notifications_update_policy ON notifications
  FOR UPDATE USING (
    app_is_super_admin()
    OR recipient_user_id::text = NULLIF(current_setting('app.user_id', true), '')
  ) WITH CHECK (
    app_is_super_admin()
    OR recipient_user_id::text = NULLIF(current_setting('app.user_id', true), '')
  );

DROP POLICY IF EXISTS notifications_self_policy ON notifications;

DROP POLICY IF EXISTS notifications_insert_policy ON notifications;
CREATE POLICY notifications_insert_policy ON notifications
  FOR INSERT WITH CHECK (true);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lms_app') THEN
    GRANT SELECT, INSERT, UPDATE ON notifications TO lms_app;
  END IF;
END
$$;
