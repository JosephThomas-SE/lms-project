# Workflows, State Machine & API Contract Freeze

> **Status:** Draft for Phase 2 Approval (pre-implementation)
> **Source of Truth:** Shared transition rules and Zod DTOs live in `packages/shared`.

---

## 1. Inter-Church Borrowing State Machine

### Allowed States (16)

`requested`, `pending_forane_endorsement`, `owner_confirmed`, `pending_forane_approval`, `pending_diocese_approval`, `approved`, `dispatched`, `received`, `return_dispatched`, `returned`, `rejected`, `cancelled`, `expired`, `overdue`, `lost`, `damaged`

### State Diagram

```mermaid
stateDiagram-v2
  [*] --> requested : "Requester creates (same_forane)"
  [*] --> pending_forane_endorsement : "Requester creates (cross_forane)"

  pending_forane_endorsement --> pending_diocese_approval : "Req. Forane Vicar raises (or Diocese on seat esc.)"
  pending_forane_endorsement --> rejected : "Endorser rejects (reason req.)"
  pending_forane_endorsement --> cancelled : "Requester cancels"
  pending_forane_endorsement --> expired : "Scheduler TTL expired"

  requested --> owner_confirmed : "same_forane: Owner confirms & reserves copy"
  requested --> rejected : "Owner rejects (reason req.)"
  requested --> cancelled : "Requester cancels"
  requested --> expired : "Scheduler TTL expired"

  owner_confirmed --> pending_forane_approval : "same_forane: auto-route to Forane Vicar"
  owner_confirmed --> dispatched : "cross_forane (after Diocese approval): Owner dispatches"
  owner_confirmed --> cancelled : "Requester/Owner cancels (releases copy)"

  pending_forane_approval --> approved : "same_forane: Forane Vicar / Diocese (seat esc.) approves"
  pending_forane_approval --> rejected : "Approver rejects (reason req., releases copy)"
  pending_forane_approval --> cancelled : "Requester cancels (releases copy)"
  pending_forane_approval --> expired : "Scheduler TTL expired (releases copy)"

  pending_diocese_approval --> approved : "cross_forane: Diocese Approver approves"
  pending_diocese_approval --> rejected : "Diocese rejects (reason req.)"
  pending_diocese_approval --> cancelled : "Requester cancels"
  pending_diocese_approval --> expired : "Scheduler TTL expired"

  approved --> dispatched : "same_forane: Owner dispatches reserved copy"
  approved --> owner_confirmed : "cross_forane: Owner confirms & reserves copy"
  approved --> rejected : "cross_forane: Owner rejects unavailable (reason req.)"
  approved --> cancelled : "Requester/Owner cancels (releases copy)"
  approved --> expired : "Not confirmed/dispatched before TTL (releases copy)"

  dispatched --> received : "Requester church confirms receipt"
  dispatched --> lost : "Reported lost in transit (reason req.)"

  received --> return_dispatched : "Requester church dispatches return"
  received --> overdue : "Scheduler: now() > due_at"
  received --> lost : "Reported lost (reason req.)"
  received --> damaged : "Reported damaged (reason req.)"

  overdue --> return_dispatched : "Requester church dispatches return"
  overdue --> lost : "Reported lost (reason req.)"
  overdue --> damaged : "Reported damaged (reason req.)"

  return_dispatched --> returned : "Owner confirms return (good)"
  return_dispatched --> damaged : "Owner confirms return (damaged)"
  return_dispatched --> lost : "Lost in return transit"

  returned --> [*]
  rejected --> [*]
  cancelled --> [*]
  expired --> [*]
  lost --> [*]
  damaged --> [*]
```

### Transition Table (Guards & Side Effects)

Every transition runs inside a single DB transaction, appends a row to `request_events`, updates `inter_church_requests.status`, and emits notifications.

| From | To | Actor / Trigger | Guards | Side Effects |
| :--- | :--- | :--- | :--- | :--- |
| `(new)` | `requested` | Requester `church_vicar` / `librarian` | `request_type = 'same_forane'`; target title exists in owner church; `owner_church_id != requester_church_id`; valid active posting | Creates request with `expires_at`; notifies owner church. |
| `(new)` | `pending_forane_endorsement` | Requester `church_vicar` / `librarian` | `request_type = 'cross_forane'`; target title in different forane; active posting | Creates request with `expires_at`; notifies requester `forane_vicar` (or `diocese_approver` if requester is `seat_church_id`). |
| `pending_forane_endorsement` | `pending_diocese_approval` | Requester `forane_vicar` (or `diocese_approver` on seat esc.) | `request_type = 'cross_forane'`; `actor != requested_by`; active scope covers requester forane | Raises request directly to Diocese; notifies `diocese_approver`s. |
| `requested` | `owner_confirmed` | Owner `church_vicar` / `librarian` | `request_type = 'same_forane'`; copy belongs to `owner_church_id` + `requested_title_id`; `copy.status = 'available'`; `SELECT ... FOR UPDATE` succeeds; no active local loan or reservation | Assigns `copy_id`; sets `copy.status = 'reserved'`; immediately auto-routes to `pending_forane_approval` (or `pending_diocese_approval` if `seat_church_id` escalated). |
| `owner_confirmed` | `pending_forane_approval` | System (same tx or immediate step) | `request_type = 'same_forane'`; `copy_id IS NOT NULL` | Routes to `forane_vicar` (or `diocese_approver` if requester or owner is `seat_church_id`). |
| `pending_forane_approval` | `approved` | `forane_vicar` (or `diocese_approver` on seat esc.) | `request_type = 'same_forane'`; `actor != requested_by`; copy still `reserved` | Sets approval timestamp; notifies owner & requester churches. |
| `pending_diocese_approval` | `approved` | `diocese_approver` | `request_type = 'cross_forane'`; `actor != requested_by` | Sets approval timestamp; notifies owner church to confirm availability & dispatch. |
| `approved` | `owner_confirmed` | Owner `church_vicar` / `librarian` | `request_type = 'cross_forane'`; copy belongs to `owner_church_id` + `requested_title_id`; `copy.status = 'available'`; `SELECT ... FOR UPDATE` succeeds | Assigns `copy_id`; sets `copy.status = 'reserved'`; ready for dispatch (or combined confirm+dispatch action). |
| `approved` \| `owner_confirmed` | `dispatched` | Owner `church_vicar` / `librarian` | Copy is `reserved` for this request (`approved` for `same_forane`, `owner_confirmed` for `cross_forane`) | Sets `dispatched_at`; sets `copy.status = 'lent_inter_church'`; notifies requester church. |
| `dispatched` | `received` | Requester `church_vicar` / `librarian` | Acting for `requester_church_id` | Sets `received_at` and `due_at = now() + inter_church_loan_days`; notifies owner church. |
| `received` \| `overdue` | `return_dispatched` | Requester `church_vicar` / `librarian` | Acting for `requester_church_id` | Sets `return_dispatched_at`; notifies owner church. |
| `return_dispatched` | `returned` | Owner `church_vicar` / `librarian` | Acting for `owner_church_id`; physical condition `good` or `worn` | Sets `returned_at`; sets `copy.status = 'available'`; notifies requester church. |
| `received` | `overdue` | Scheduled job | `now() > due_at` | Marks overdue; sends reminders to both churches. |
| `pending_forane_endorsement` \| `requested` \| `pending_forane_approval` \| `pending_diocese_approval` \| `approved` (cross-Forane owner unavailable) | `rejected` | Authorized approver / owner | Non-empty `rejection_reason` required; `actor != requested_by` | Releases `copy.status = 'available'` if reserved; notifies requester. |
| Pre-dispatch states | `cancelled` | Requester (or Owner on `approved`/`owner_confirmed`) | Before `dispatched` | Releases `copy.status = 'available'` if reserved; notifies counterpart. |
| Pending / `approved` | `expired` | Scheduled job | `now() > expires_at` | Releases `copy.status = 'available'` if reserved; notifies requester & owner. |
| `dispatched` \| `received` \| `overdue` \| `return_dispatched` | `lost` | Owner or Requester (`church_vicar` / `librarian`) | Non-empty `reason` required | Sets `copy.status = 'lost'` and `copy.condition = 'lost'`; notifies both churches & `forane_vicar`. |
| `received` \| `overdue` \| `return_dispatched` | `damaged` | Owner (on receipt) or Requester | Non-empty `reason` required | Sets `copy.status = 'damaged'` and `copy.condition = 'damaged'`; notifies both churches. |

> **Owner == Approver / Seat Church Edge Case:** Whenever `requester_church_id` equals its Forane's `seat_church_id` (and by default also if `owner_church_id` is the seat church in `same_forane` — see `PLAN.md` Open Question #7), the Forane-level step automatically escalates to `diocese_approver`. No user may ever approve a request where `requested_by = actor.user_id`. Note: if a `forane_vicar` requests directly for the Forane seat church on a `cross_forane` request, they raise it straight to `pending_diocese_approval` (Diocese approver decides).

---

## 2. Local Lend / Return Flow (≤ 3 Taps After QR Scan)

Designed for busy Sunday School librarians on low-end Android phones:

1. **Tap 1 (Scan):** Librarian opens Scan → scans book QR label (`qr_token`) or types `accession_code`.
   - **If copy is `available`:** Bottom sheet immediately displays copy title, status, and recent/search **Member selector** (auto-focus).
     - **Tap 2 (Select member):** Tap student row (shows `class_label` & parental consent badge).
     - **Tap 3 (Confirm Lend):** Tap **"Issue Book"** → `POST /api/v1/loans` (`due_at` pre-filled from `default_loan_days`). Done!
   - **If copy is `lent_local` / `overdue`:** Bottom sheet immediately shows current borrower (church-local only), due date, and condition pills (`Good` / `Worn` / `Damaged` / `Lost`).
     - **Tap 2 (Optional condition change):** Default is `Good`.
     - **Tap 3 (Confirm Return):** Tap **"Mark Returned"** → `POST /api/v1/loans/:id/return`. Done!
   - **If copy is `reserved` / `lent_inter_church`:** Shows clear banner blocking local lend (`409 CONFLICT_COPY_UNAVAILABLE`) with link to the active inter-church request.

---

## 3. Concurrency & Copy-Locking Sequence

Prevents double-lending across simultaneous librarians or inter-church confirmations using `SELECT ... FOR UPDATE` **plus** PostgreSQL partial unique indexes.

```mermaid
sequenceDiagram
  autonumber
  participant A as "Librarian A (Local Loan)"
  participant B as "Librarian B (Inter-Church Confirm)"
  participant API as "Fastify API"
  participant PG as "PostgreSQL 16"

  par Concurrent Requests
    A->>API: "POST /api/v1/loans (copy_id = X)"
    B->>API: "POST /api/v1/requests/:id/confirm (copy_id = X)"
  end
  API->>PG: "TX A: BEGIN; SELECT * FROM copies WHERE id = X FOR UPDATE"
  API->>PG: "TX B: BEGIN; SELECT * FROM copies WHERE id = X FOR UPDATE (waits)"
  PG-->>API: "TX A acquires lock; status = available"
  API->>PG: "TX A: INSERT INTO loans ...; UPDATE copies SET status = 'lent_local'; COMMIT"
  PG-->>API: "TX B acquires lock; status = 'lent_local'"
  API->>PG: "TX B: ROLLBACK"
  API-->>A: "201 Created (Loan Issued)"
  API-->>B: "409 Conflict (CONFLICT_COPY_UNAVAILABLE)"
```

Even if two different code paths bypassed locking, the partial unique indexes (`loans_active_copy_uidx` and `icr_active_copy_uidx`) guarantee at the storage layer that one physical copy cannot hold two concurrent active loans or reservations.

---

## 4. Bulk CSV / XLSX Import & Export Workflow

1. **Upload:** `POST /api/v1/imports` (multipart CSV or XLSX, max file size enforced). Validates MIME/extension and rejects macros.
2. **Parse & Stage:** Uses `csv-parse` or `exceljs` to normalize UTF-8 Malayalam (`NFC` + chillaksharam canonicalization), detect duplicate `(title_normalized, author_normalized)` groups, check `accession_code` collisions, and parse `replacement_price_inr`. Stores preview summary in `import_jobs` (`status = 'previewed'`).
3. **Human Preview UI:** Displays row-by-row table highlighting: valid new titles, additional copies of existing titles, duplicate groups, missing authors/prices, and hard validation errors. **Nothing writes to `titles`/`copies` yet.**
4. **Confirm Commit:** `POST /api/v1/imports/:id/commit` executes in a single DB transaction (idempotent by `import_job_id` + row hash), marks job `committed`, and appends an `audit_logs` record.
5. **Export:** CSV/XLSX exports prepend `'` to any cell starting with `=`, `+`, `-`, `@`, `\t`, or `\r` to prevent spreadsheet formula injection.

---

## 5. Vicar Transfer, Account Recovery & Backup Workflows

### Vicar Transfer (Zero History Loss)
1. `diocese_approver` (or `super_admin` with reason) opens **Role Assignments** → selects outgoing vicar's active posting → sets `ends_at` (or revokes now with `revoke_reason`).
2. Creates new `role_assignments` row for incoming vicar with `starts_at` and target scope.
3. Optional: revokes outgoing vicar's active `sessions` (or next request immediately recomputes reduced scope dynamically).
4. All past `loans`, `request_events`, and `audit_logs` retain original `actor_user_id` and historical context permanently.

### Account Recovery
1. User clicks **Forgot Password** → `POST /api/v1/auth/forgot-password` (always returns `200 OK` to prevent email enumeration, rate-limited).
2. If SMTP/email provider is configured, emails single-use link; otherwise, church vicar / diocese approver / super admin can generate a **single-use, 60-minute reset link** via `POST /api/v1/users/:id/reset-link` (logged in `audit_logs`, hash stored in `password_reset_tokens`).
3. `POST /api/v1/auth/reset-password` verifies token hash + expiry, sets new Argon2id hash, marks token used, and revokes **all** existing sessions for that user.

### Automated Backup & Restore Drill
1. Scheduled script (`scripts/backup-db.sh`) runs `pg_dump -Fc --no-owner --no-privileges "$DATABASE_URL" > lms-YYYYMMDD-HHMMSS.dump`.
2. Computes `sha256sum` sidecar file and stores offsite with retention rotation.
3. Restore script (`scripts/restore-db.sh`) verifies SHA-256 checksum, creates clean target DB, runs `pg_restore --exit-on-error --no-owner`, runs migration/row-count sanity checks.
4. Restore drill is verified against a fresh Postgres 16 container in CI/release checks (`v07`).

---

## 6. API Contract Freeze (`/api/v1`)

All endpoints return JSON, use standard HTTP codes, and emit consistent error envelopes:
```json
{ "error": { "code": "CONFLICT_COPY_UNAVAILABLE", "message": "...", "requestId": "..." } }
```

| Group | Method & Path | Auth / Role | Request / Response Summary | Key Error Codes |
| :--- | :--- | :--- | :--- | :--- |
| **Health** | `GET /health/live`, `GET /health/ready` | Public | `{ status, db, migration }` | `503` |
| **Auth** | `POST /auth/login` | Public | `{ email, password }` → sets cookie + `{ user, assignments }` | `401`, `423` (locked), `429` |
| | `POST /auth/logout` | Auth | Revokes session, clears cookie | `401` |
| | `GET /auth/me` | Auth | `{ user, activeAssignments, effectiveScopes }` | `401` |
| | `POST /auth/forgot-password` | Public | `{ email }` → always `200` | `429` |
| | `POST /auth/reset-password` | Public | `{ token, newPassword }` → revokes all sessions | `400`, `429` |
| **Org** | `GET/POST/PATCH /dioceses`, `/dioceses/:id` | Role matrix | Diocese CRUD | `403`, `409` |
| | `GET/POST/PATCH /foranes`, `/foranes/:id` | Role matrix | Forane CRUD (incl. `seat_church_id`) | `400`, `403`, `409` |
| | `GET/POST/PATCH /churches`, `/churches/:id` | Role matrix | Church CRUD | `403`, `409` |
| **Users & Roles** | `GET/POST/PATCH /users`, `/users/:id` | Role matrix | User lifecycle (no password hash returned) | `403`, `409` |
| | `POST /users/:id/reset-link` | Admin/Vicar | Issues single-use recovery link (audited) | `403` |
| | `GET/POST /role-assignments` | Role matrix | List history / create assignment | `400`, `403`, `409` |
| | `POST /role-assignments/:id/revoke` | Role matrix | `{ reason, endsAt? }` → immediate scope effect | `403`, `404` |
| **Catalog** | `GET /catalog/search` | Auth (or public\*) | `?q=&scope=own\|forane\|diocese&language=&category=&ageGroup=&cursor=&limit=` | `400`, `403` |
| | `GET/POST/PATCH/DELETE /titles`, `/titles/:id` | OWN / matrix | Title CRUD (DELETE = archive) | `403`, `409` |
| | `GET/POST/PATCH/DELETE /copies`, `/copies/:id` | OWN / matrix | Copy CRUD (DELETE = archive blocked if in use) | `403`, `409 CONFLICT_COPY_IN_USE` |
| | `GET /copies/by-qr/:qrToken` | OWN | Fast lookup for ≤3-tap scan workflow | `403`, `404` |
| | `GET /copies/qr-sheet` | OWN | Printable QR PDF/HTML sheet for selected copies | `403` |
| **Members** | `GET/POST/PATCH /members`, `/members/:id` | OWN | Minimal minor fields + consent status | `403`, `409` |
| | `POST /members/:id/consent` | OWN | Records verifiable consent metadata | `403` |
| | `POST /members/:id/anonymize` | OWN / DIO / SA\* | Anonymizes PII; preserves aggregate loan stats | `403`, `409` |
| **Local Loans** | `GET /loans` | OWN | Filter by `status=active\|overdue\|returned`, `memberId`, `cursor` | `403` |
| | `POST /loans` | OWN | `{ copyId, memberId, dueAt? }` → locks copy | `403`, `409 CONFLICT_COPY_UNAVAILABLE` |
| | `POST /loans/:id/return` | OWN | `{ condition, notes? }` → frees or flags copy | `403`, `409` |
| | `POST /loans/:id/status` | OWN | Mark `lost` / `damaged` with reason | `400`, `403` |
| **Inter-Church** | `GET /requests` | Role matrix | Scoped list (requester / owner / approver inbox) | `403` |
| | `GET /requests/:id` | Role matrix | Request detail + append-only `events` timeline | `403`, `404` |
| | `POST /requests` | OWN | Creates `same_forane` or `cross_forane` request | `400`, `403` |
| | `POST /requests/:id/transition` | Role matrix | `{ action, copyId?, reason? }` validated by shared state machine | `400`, `403 FORBIDDEN_SELF_APPROVAL`, `409` |
| **Imports** | `POST /imports` | OWN | Multipart CSV/XLSX → staged preview | `400`, `413` |
| | `GET /imports/:id` | OWN | Preview rows + errors + duplicate groups | `403`, `404` |
| | `POST /imports/:id/commit` | OWN | Atomic commit + audit log | `403`, `409` |
| **Reports** | `GET /reports/summary` | Role matrix | Scoped counts, active/overdue, top titles, inter-church stats | `403` |
| | `GET /reports/export` | Role matrix | CSV/XLSX export (formula-injection safe) | `403` |
| **Ops & Meta** | `GET /notifications`, `POST /notifications/:id/read` | Auth | Self-scoped in-app notifications | `401`, `404` |
| | `GET /audit-logs` | Matrix | Scoped immutable audit log query | `403` |
| | `GET/PATCH /settings/retention` | DIO / SA | Retention & lending SLA settings | `403` |

\*Public catalog search (`scope=own` only, coarse status) is gated by `public_catalog_enabled`.
