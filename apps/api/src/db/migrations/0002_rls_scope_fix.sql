-- Tighten RLS: diocese_ids means diocese_approver scope; forane_ids means forane_vicar scope.
-- Lower roles may read ONLY their own parent diocese/forane record, never sibling foranes/churches.

DROP POLICY IF EXISTS dioceses_select_policy ON dioceses;
CREATE POLICY dioceses_select_policy ON dioceses
  FOR SELECT USING (
    app_is_super_admin()
    OR app_in_csv_uuids('app.diocese_ids', id)
    OR EXISTS (
      SELECT 1 FROM foranes f
      WHERE f.diocese_id = dioceses.id
        AND app_in_csv_uuids('app.forane_ids', f.id)
    )
    OR EXISTS (
      SELECT 1 FROM churches c
      WHERE c.diocese_id = dioceses.id
        AND app_in_csv_uuids('app.church_ids', c.id)
    )
  );

DROP POLICY IF EXISTS foranes_select_policy ON foranes;
CREATE POLICY foranes_select_policy ON foranes
  FOR SELECT USING (
    app_is_super_admin()
    OR app_in_csv_uuids('app.diocese_ids', diocese_id)
    OR app_in_csv_uuids('app.forane_ids', id)
    OR EXISTS (
      SELECT 1 FROM churches c
      WHERE c.forane_id = foranes.id
        AND app_in_csv_uuids('app.church_ids', c.id)
    )
  );
