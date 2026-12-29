-- v05: Restrict audit_logs SELECT strictly to super_admin ONLY (no diocese_approver, forane_vicar, church_vicar, or librarian)

DROP POLICY IF EXISTS audit_logs_select_policy ON audit_logs;
CREATE POLICY audit_logs_select_policy ON audit_logs
  FOR SELECT USING (app_is_super_admin());
