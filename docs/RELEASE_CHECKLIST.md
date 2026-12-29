# Release Checklist (`v07`)

> Status of every Definition of Done item from `docs/PLAN.md` and prompt Section 12.

| Item | Status | Evidence |
| :--- | :---: | :--- |
| Fresh clone runs with documented commands | **PASS** | `docs/SETUP.md`, `README.md`, verified `npm install` → `db:migrate` → `db:seed` → `build` |
| Typecheck, lint, tests, and production builds pass | **PASS** | `npm run typecheck`, `npm run lint`, `npm test` (8 shared + 32 API real-Postgres), `npm run build` |
| Every role & both approval chains tested end-to-end (API level) | **PASS** | `v01`–`v06` integration suites against real PostgreSQL 16 (`lms_app` RLS) |
| One church cannot read or change another's private data | **PASS** | Verified in `v01` (org), `v02` (catalog projection), `v03` (members/loans), `v06` (reports/notifications) |
| Audit logs recorded across all API calls & domain actions | **PASS** | Global `onResponse` hook (`audit-hook.ts`) + explicit `writeAuditLog` in all routes |
| Audit logs accessible ONLY to `super_admin` | **PASS** | `0006_v05_audit_super_admin_only.sql` RLS + API `403` + UI guard verified in `v05.integration.test.ts` |
| Search responds in < 1 second with 100,000 copies | **PASS** | `scripts/bench-search.ts` (100,022 copies): **p50 = 49.7 ms, p95 = 82.7 ms** |
| Automated backup with tested restore | **PASS** | `scripts/backup-db.sh` + `scripts/restore-db.sh` verified live (`sha256sum OK`, clean restore row counts matched) |
| Setup guide, deployment guide, vicar user guide | **PASS** | `docs/SETUP.md`, `docs/DEPLOYMENT.md`, `docs/USER_GUIDE.md` |
| Full Malayalam + English UI with bundled `Noto Sans Malayalam` | **PASS** | Bundled `@fontsource/noto-sans-malayalam` + `i18n.ts` EN/ML across all pages |
| Known optional follow-ups (before/after merge) | **INFO** | Browser Playwright + `@axe-core/playwright` visual E2E suite; human review/transcription of the 6 handwritten register PDFs; legal counsel confirmation on DPDP May 2027 consent rules |
