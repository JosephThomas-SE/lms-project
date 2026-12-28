# Delivery Plan, Git Workflow, Design System & Open Questions

> **Status:** Draft for Phase 2 Approval (pre-implementation)
> **Default Branch Discrepancy:** Current repo uses `master` (`origin/master`); target workflow specifies `main`, `v01`–`v07`, `fix`. See Open Question #1 before renaming or branching.

---

## 1. Versioned Delivery Plan (`v01` – `v07`)

No code is written until Phase 2 docs are reviewed and approved. Version branches stack sequentially (`v01` from `main`, `v02` from finished `v01`, and so on). Each version branch is pushed when its exit test passes; `main` receives merges **only** after explicit user approval.

| Branch | Scope | Owned Sub-Agent Paths | Exit Test |
| :--- | :--- | :--- | :--- |
| **`v01`** | **Foundation, schema, login, roles, hierarchy, seed data, CI:** npm workspaces (`apps/api`, `apps/web`, `packages/shared`), TS/ESLint/Prettier, Docker Compose (Postgres 16), Drizzle migrations + RLS + append-only `audit_logs`, `packages/shared` frozen schemas/RBAC/state machine, `dioceses`/`foranes` (`seat_church_id`)/`churches`/`users`/`role_assignments`/`sessions`/`password_reset_tokens`, Argon2id auth, login/logout/recovery UI, design system tokens & `Noto Sans Malayalam` shell, seed data, GitHub Actions CI. | **Backend:** `apps/api/**`, `packages/shared/**`, `docker-compose.yml`<br>**Frontend:** `apps/web/**`<br>**Ops/CI:** `.github/workflows/**`<br>**Tester:** `tests/integration/rbac*` | **Each role sees only its scope** (CI green; `health/live` & `health/ready` 200; tenant-isolation & dynamic post-transfer tests pass). |
| **`v02`** | **Catalogue, copies, import, search:** `titles`, `copies`, `normalizeSearchText` (NFC + chillaksharam), `pg_trgm` GIN search (own church → Forane → diocese availability projection only), staged CSV/XLSX import (`exceljs`, `csv-parse`) with preview/row-level errors & formula-safe export, legacy staging script (`books.json` → CSV) + human-reviewed PDF import script, church catalog UI. | **Backend:** `apps/api/src/modules/{catalog,imports}/**`, `scripts/stage-legacy.ts`, `scripts/import-catalog.ts`<br>**Frontend:** `apps/web/src/features/{catalog,imports}/**`<br>**Tester:** catalog/search/import tests | **A church can load and find its books** (62 `books.json` records staged cleanly, duplicate groups flagged, cross-church projection shows availability only). |
| **`v03`** | **Members, lending, returns, QR:** `members` (minimal minor fields + DPDP parental consent ledger + anonymization), `loans` (partial unique index + `SELECT ... FOR UPDATE`), QR label generation/printing, camera scanner (`@zxing/browser` + `BarcodeDetector` fallback) + manual accession fallback, copy archive guard, overdue tracking. | **Backend:** `apps/api/src/modules/{members,loans}/**`<br>**Frontend:** `apps/web/src/features/{members,loans,scanner}/**`<br>**Tester:** concurrency + mobile E2E loan tests | **Full loan cycle works on a phone** (≤ 3 taps after scan; parallel double-lend yields 1× `201`, 1× `409`; copy archive blocked while lent). |
| **`v04`** | **Same-Forane requests:** `inter_church_requests`, append-only `request_events`, full same-Forane state machine (`requested` → `owner_confirmed` → `pending_forane_approval` → `approved` → `dispatched` → `received` → `return_dispatched` → `returned` + `rejected`/`cancelled`/`expired`/`overdue`/`lost`/`damaged`), mandatory rejection reason, concurrency lock vs local loan, approval UI on one screen. | **Backend:** `apps/api/src/modules/requests/**`<br>**Frontend:** `apps/web/src/features/requests/**`<br>**Tester:** state-machine & rejection tests | **Every state and rejection path tested** (invalid transitions refused; rejection requires reason; concurrent confirm vs local lend returns `409`; `request_events` immutable). |
| **`v05`** | **Cross-Forane requests, diocese and super admin controls:** cross-Forane state machine (`pending_forane_endorsement` → `pending_diocese_approval` → `approved` → `owner_confirmed` → `dispatched` → receipt/return), Forane seat-church escalation to `diocese_approver`, no-self-approval guard, diocese regulation controls (activate/suspend churches & Foranes, assign/transfer roles), super-admin audited override with mandatory `reason`, audit log viewer. | **Backend:** `apps/api/src/modules/{requests,org,roles,audit}/**`<br>**Frontend:** `apps/web/src/features/{requests,admin,roles}/**`<br>**Tester:** escalation & authz attack tests | **Self-approval and out-of-scope access are refused** (E2E tests cover both approval chains; `403 FORBIDDEN_SELF_APPROVAL`; super-admin overrides require `reason` + audit row). |
| **`v06`** | **Dashboards, reports, notifications, Malayalam:** per-role dashboards (pending approvals, overdue books, requests in transit, recent activity), reports (most-read books, loans by class, overdue list, inter-church lending) + formula-safe export, in-app notifications + `NotificationProvider` interface (Email/WhatsApp stubs), complete English & Malayalam UI translations and Unicode verification. | **Backend:** `apps/api/src/modules/{reports,notifications,settings}/**`<br>**Frontend:** `apps/web/src/features/{dashboard,reports,notifications,settings}/**`, `apps/web/src/locales/**`<br>**Tester:** i18n + report scoping tests | **All screens work in both languages** (no raw keys, clipped Malayalam vowel signs, or cross-church PII leakage in reports/notifications). |
| **`v07`** | **Security, accessibility, performance, backups, docs:** Security Reviewer audit (OWASP/ASVS, headers/CSP, rate limits, secret scan), `@axe-core/playwright` mobile (360×800) & desktop (1440×900) audits, **100k-copy search benchmark (<1s p95)**, `pg_dump -Fc` + SHA-256 automated backup & clean `pg_restore` drill, retention settings polish, setup guide, deployment guide, and plain-language user guide for vicars. | **Security / Code Reviewer:** read-only audit<br>**Tester:** full E2E + axe + 100k perf + restore drill<br>**Backend/Frontend:** polish & docs | **Release checklist passes** (zero Critical/High security or axe findings; restore drill verified; all Definition of Done items signed off). |

---

## 2. Branching & `fix` Workflow

### Branch Convention
- `main` — official releases only. **Never commit to it directly**, and merge into it only after explicit user approval.
- Version branches — `v01` starts from `main`, `v02` starts from the finished `v01`, and so on through `v07`. Push each version branch once its exit test passes.
- `fix` — **the single branch for all issues** (failing build, failing test, bug, or review finding).

### `fix` Protocol
1. Stop new feature work, including parallel agents.
2. Commit the current work on the active version branch.
3. Bring `fix` up to date with that version branch.
4. Fix the root cause on `fix`, add a regression test, commit (one issue per commit), and push `fix`.
5. Merge `fix` back into the version branch, rerun the tests, then resume work.
6. Record the issue, cause, and fix in `docs/ISSUES.md`.
7. Never force-push or rewrite shared history. Never commit secrets.

### `docs/ISSUES.md` Template

```markdown
## ISS-001: <Short concise title>
- **Severity:** Critical | High | Medium | Low
- **Found in:** v0X / Audit / QA
- **Status:** Open | In Progress | Resolved | Won't Fix
- **Component:** apps/api | apps/web | packages/shared | db | ops
- **Reproduction:** <steps or failing test command>
- **Expected vs Actual:** <concise comparison>
- **Root Cause:** <filled on resolution>
- **Fix Ref:** <branch/commit> + <regression test path>
```

---

## 3. Sub-Agent Coordination Map

| Role | Responsibilities | Write Scope |
| :--- | :--- | :--- |
| **Explorer** | Read-only repo audits, dependency checks, PDF/data inspection | None (read-only) |
| **Architect** | Phase 2 docs, schema, RLS, state machine, API contract freeze | `docs/*.md` |
| **Backend Engineer** | Fastify API, Drizzle schema/migrations, RLS, jobs, scripts, unit/integration tests | `apps/api/**`, `packages/shared/**`, `scripts/**` |
| **Frontend Engineer** | Vite/React UI, Tailwind v4 tokens, i18n, QR scanner, TanStack Query | `apps/web/**` |
| **Tester / QA** | Integration, concurrency, tenant-isolation, 100k perf, Playwright + axe-core E2E | `tests/**`, `*.spec.ts`, `*.test.ts` |
| **Security Reviewer** | RBAC/RLS bypass review, DPDP checks, headers, injection, secrets, dependency audit | None (read-only findings) |
| **Code Reviewer** | Correctness, maintainability, contract adherence, diff minimalism | None (read-only findings) |

### Parallelization & Workspace Constraint
- **Rule:** Parallelize only when file paths are strictly disjoint (e.g., `apps/api/**` vs `apps/web/**` after `packages/shared` DTOs freeze).
- **Environment honesty:** In this remote VM environment, sub-agents share the **`inherit` workspace** (branched/shared git worktrees are not enabled). Therefore, concurrent writers must never touch the same files or run conflicting `npm install` / git operations simultaneously; serialize schema/contract edits (`packages/shared`, migrations) before spawning parallel Backend/Frontend work.

---

## 4. Design System Foundation Plan

Tone: **Warm, calm parish Sunday School library** — approachable for volunteers and students, crisp for Malayalam script, zero harsh SaaS glare.

### Semantic Color Tokens (WCAG 2.2 AA ≥ 4.5:1 body text, ≥ 3:1 large text/UI)

| Token | Light Mode | Dark Mode | Usage |
| :--- | :--- | :--- | :--- |
| `--bg-canvas` | `#FAF7F2` (warm parchment) | `#141311` (warm charcoal) | App background |
| `--bg-surface` | `#FFFFFF` | `#1E1C19` | Cards, sheets, tables |
| `--bg-subtle` | `#F1EBE1` | `#282521` | Table headers, filters, chips |
| `--text-primary` | `#1F2421` (deep ink, >14:1 on canvas) | `#F4EFE6` | Headings, primary body |
| `--text-secondary` | `#525A54` (>6.4:1 on canvas) | `#C2BBAE` | Metadata, helper text |
| `--accent-primary` | `#1F5A45` (deep forest green, >7.5:1 white text) | `#4FA886` | Primary buttons, active nav |
| `--accent-secondary` | `#7A283A` (liturgical burgundy) | `#D47287` | Overdue/attention accents, active highlights |
| `--border-default` | `#DDD5C7` | `#3A352E` | Inputs, card borders, dividers |
| `--status-available` | `#1E6B45` on `#E6F4EC` | `#7BD9A8` on `#143022` | Available copy pill |
| `--status-reserved` | `#8A5A00` on `#FEF3DC` | `#F2C464` on `#33250B` | Reserved / pending approval |
| `--status-overdue` | `#9E1C2E` on `#FDE8EB` | `#FF8C9B` on `#3A151B` | Overdue / lost / rejected |

*(Exact contrast ratios verified programmatically via axe-core and token test in `v01`/`v07`.)*

### Typography & Spacing
- **Fonts:** Bundled **`Noto Sans Malayalam`** (400/500/600/700) paired with a clean warm humanist Latin sans (e.g., **Inter** or **Source Sans 3**) and **Fraunces** / **Merriweather** optional for display headings — zero external CDN dependency required at runtime.
- **Malayalam line-height:** `1.6` body (`1.4` headings) so ascenders/descenders and vowel signs (`ി`, `ീ`, `ു`, `ൂ`, `ൃ`) never clip.
- **Touch targets:** Minimum **44×44 px** on all interactive controls (mobile-first).
- **Spacing scale:** 4px base (`4, 8, 12, 16, 24, 32, 48px`), rounded cards (`12px`), subtle elevation.

### Required UI States & Accessibility (WCAG 2.2 AA)
- Every data view implements **4 explicit states**: Loading (skeletons, no layout shift), Empty (clear Malayalam/English CTA), Error (actionable retry + `requestId`), Success (inline confirmation / toast).
- Full keyboard navigation, visible focus rings, skip-to-content link, proper `aria-label`s, semantic `<table>` markup, `lang="ml"` / `lang="en"` attribute updates on locale switch, and `prefers-reduced-motion` support.
- Currency formatted consistently in **`₹` (INR)** via `Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })`.

---

## 5. Definition of Done (DoD)

A version or release is **Done** only when:
- [ ] A fresh clone runs with the documented commands.
- [ ] All code conforms to `ARCHITECTURE.md`, `PERMISSIONS.md`, and `WORKFLOWS.md` (docs updated if approved changes occurred).
- [ ] All tests, lint, TypeScript strict checks, and production builds pass in GitHub Actions CI.
- [ ] Every role and both approval chains (same-Forane and cross-Forane) have end-to-end tests.
- [ ] Unit, integration, concurrency (double-lend/confirm), and **tenant-isolation attack tests** prove one church cannot read or change another's private data.
- [ ] Malayalam search verified across chillaksharam variants and **< 1s p95 at 100,000 copies**.
- [ ] Mobile (360×800) & desktop (1440×900) Playwright E2E flows pass, including QR ≤3-tap flow (with manual fallback).
- [ ] Zero serious/critical `@axe-core/playwright` violations; EN + ML UI verified with no broken glyphs or raw keys.
- [ ] No placeholder screens, dead buttons, or unfinished TODOs.
- [ ] Zero critical/high findings from Security Reviewer and Code Reviewer; zero secrets committed.
- [ ] `pg_dump -Fc` backup + SHA-256 verification + clean `pg_restore` drill passes (`v07`).
- [ ] Setup guide, deployment guide, and a plain-language user guide for vicars are complete.
- [ ] `docs/ISSUES.md` has zero unresolved Critical/High issues.

---

## 6. Assumptions

1. Single diocese pilot initially, architected cleanly for multiple dioceses from day one.
2. Currency for `replacement_price_inr` is strictly **INR (`₹`)** as a **reference value only** — no fines, deposits, payments, or invoices in scope.
3. No external SMS/WhatsApp/Email gateway is required for launch; in-app notifications cover v1 behind a `NotificationProvider` interface.
4. `src/data/books.json` stays untouched in git as historical raw input; staged data is imported only via idempotent scripts.
5. Students do **not** have login accounts; optional read-only public catalog displays zero member/loan/QR-token data.
6. Self-hostable Linux/Docker or managed PostgreSQL 16 is available for deployment.

---

## 7. Open Questions Requiring User Sign-Off

| # | Topic | Question / Decision Needed | Default Proposed (if approved) |
| :-: | :--- | :--- | :--- |
| **1** | **Default Git Branch** | Repo currently uses `master` (`origin/master`), whereas workflow calls for `main`. Should we rename/create `main` as default, or keep `master` alongside `v01`–`v07` and `fix`? | Create `main` from current `master` (keep `master` archived until you switch default in GitHub settings). |
| **2** | **Target Parish for Legacy Data** | Which Diocese, Forane, and Church should own the 62 `books.json` records and the ~317 scanned register PDF entries? | Seed a single configurable pilot parish (e.g. from your diocese/parish name). |
| **3** | **Missing Register Pages** | Register PDFs have gaps (pp. 1–2, 5–8, 10–14, 19–20, 23–28, 30). Will additional scans be provided later? | Proceed with provided 6 PDFs + `books.json`; design import to accept future batches idempotently. |
| **4** | **Malayalam PDF Transcription** | Since the 6 PDFs are pure handwritten images (no embedded text), will a human review/transcribe the staged CSV before full import, or should `v02` seed only `books.json` + a sample verified subset? | Seed `books.json` (flagged review CSV) in `v02`; provide blank template CSV for human-verified PDF transcription before final load. |
| **5** | **`books.json` Dirty Entries & Prices** | Confirm fixing/normalizing author typos (`ഫാ. ഡെസ്. എം. മൂഴൂർ` → `ഫാ. സെഡ്. എം. മൂഴൂർ`), publisher-as-author (`പാലാരിവട്ടം`), spelling mismatch (`കല്ലറങ്ങാട്ട്` vs `കല്ലറങ്ങാട്`), and confirming `6.5`–`1450` prices are INR (`₹`). | Preserve raw strings in `legacy_meta`; apply corrections only in reviewed staging CSV; format prices as `₹`. |
| **6** | **Forane Vicar Assignment Scope** | Can a `forane_vicar` assign `church_vicar`s, or only `librarian`s (with `diocese_approver` appointing vicars)? | `diocese_approver` assigns `forane_vicar` & `church_vicar`; `forane_vicar` / `church_vicar` assign `librarian`s. |
| **7** | **Owner == Approver / Seat Escalation** | Confirm our rule: when the Forane seat church requests (or owns in `same_forane`) a book, Forane approval escalates to `diocese_approver` (and nobody approves their own request). | Enforce strict escalation to `diocese_approver` + `actor != requested_by`. |
| **8** | **DPDP Act (May 2027) Consent** | What constitutes verifiable parental consent for your parish (signed paper form ref logged by vicar/librarian, digital checkbox, or legal exemption check)? Should missing consent hard-block lending? *(Please also confirm legal counsel review of DPDP Rules 2025 exemptions for religious/educational institutions.)* | Log signed physical consent form reference (`consent_reference`); warn on pending, configurable hard-block flag ahead of May 2027. |
| **9** | **Lending SLAs & Expiry Defaults** | Confirm default loan durations and request TTLs. | Local loan: **14 days**; Inter-church loan: **30 days**; Pending approval/dispatch TTL: **7 days**. |
| **10** | **Retention Period Defaults** | How long should inactive minor `members` records and returned `loans` be retained before anonymization? | Inactive members: **365 days** after archival/leaving; Returned loans: **730 days** (then anonymized stats only). |
| **11** | **Hosting Target & Backups** | Where will production run (VPS/Docker Compose, Cloud Run + Cloud SQL, Fly/Render/Railway + managed Postgres)? Where should encrypted backups be stored? | Keep container/Docker Compose portable; finalize cloud host before `v07`. |
| **12** | **Future Notification Provider** | Any preference for future Email (Resend/SES/SMTP) or WhatsApp Business provider? | Abstract behind `NotificationProvider`; ship in-app notifications only for v1. |
| **13** | **Categories & Age Group Taxonomy** | Confirm the official Malayalam/English book categories (currently 6 register sections + `വി. കുർബാന ഒരു പഠനം`) and Sunday School age/class groups. | Seed the 7 observed categories + standard Sunday School tiers (Lower Primary, Upper Primary, High School, Higher Secondary, Youth/Teachers, All Ages). |
| **14** | **Super Admin Access to Minor Data** | Prompt says Super Admin can "see everything" (audited with reason), while DPDP minimizes minor data exposure. Should `super_admin` be blocked from browsing `members` / borrower names by default, or allowed only via audited break-glass override with a mandatory `reason`? | Block default browsing; allow audited break-glass access/erasure only with mandatory `reason`. |
