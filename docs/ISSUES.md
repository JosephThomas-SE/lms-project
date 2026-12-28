# Issues Log — Sunday School LMS

All defects, failing builds/tests, bugs, and review findings are recorded here and resolved on the single `fix` branch (one issue per commit).

---

## ISS-001: Punctuation regex range stripped Latin characters in `normalizeSearchText`
- **Severity:** High
- **Found in:** `v01` (unit test)
- **Status:** Resolved
- **Component:** `packages/shared`
- **Reproduction:** `normalizeSearchText('  Bits Of Success!  ')` returned `'b o s'`.
- **Expected vs Actual:** Expected `'bits of success'`, got `'b o s'`.
- **Root Cause:** Unescaped `-` inside `[.,;:!?'"()[\]{}/\\-–—]` created a character range spanning ASCII letters.
- **Fix Ref:** `v01` commit `49e60be` + `packages/shared/src/shared.test.ts`.

## ISS-002: `resolveSession` queried `role_assignments` before setting RLS `app.user_id`
- **Severity:** Critical
- **Found in:** `v01` (real-Postgres integration test)
- **Status:** Resolved
- **Component:** `apps/api`
- **Reproduction:** Every authenticated user received empty `activeAssignments` under `lms_app`.
- **Expected vs Actual:** Expected user's own active postings; RLS filtered out all rows.
- **Root Cause:** `role_assignments_select_policy` requires `app.user_id` or scope vars, which were not set during session lookup.
- **Fix Ref:** `v01` commit `49e60be` + `apps/api/src/v01.integration.test.ts`.

## ISS-003: Passing parent `dioceseIds` to RLS exposed sibling churches to lower roles
- **Severity:** Critical
- **Found in:** `v01` (real-Postgres integration test)
- **Status:** Resolved
- **Component:** `apps/api` / `db`
- **Reproduction:** `forane_vicar`, `church_vicar`, and `librarian` could read all 4 churches in the diocese.
- **Expected vs Actual:** Each role should see only its own scope.
- **Root Cause:** `effectiveScopes.dioceseIds` contained parent diocese IDs for lower roles and was passed to `app.diocese_ids`.
- **Fix Ref:** `v01` commit `49e60be` (`0002_rls_scope_fix.sql` + `dioceseApproverIds`/`foraneVicarIds`) + `apps/api/src/v01.integration.test.ts`.
