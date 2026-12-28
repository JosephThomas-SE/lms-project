# Architecture — Sunday School Library Management System (LMS)

> **Status:** Draft for Phase 2 Approval (pre-implementation)
> **Repository:** `JosephThomas-SE/lms-project`
> **Target:** Multi-tenant Diocese → Forane → Church Sunday School Library & Inter-Church Book Lending System

---

## 1. Executive Summary & Legacy Audit

The existing repository (34 files, default branch `master`, 9 commits `56ff294` → `acecd7c`, July 2024) is a single-parish Create React App 5 prototype that cannot safely serve multi-tenant parish libraries, physical loan tracking, or minor-student data privacy.

### What We Keep vs. Replace

| Disposition | Artifact / Area | Details |
| :--- | :--- | :--- |
| **Keep (raw input, untouched)** | `src/data/books.json` | 62 UTF-8 Malayalam records (`Bid` 1–62, 0 ZWJ/ZWNJ), 2 genres: `സുവിശേഷ ഗ്രന്ഥങ്ങൾ` (57) and `വി. കുർബാന ഒരു പഠനം` (5). Treated strictly as immutable seed/staging input. |
| **Keep (reference only)** | 6 scanned register PDFs | 12 scanned image pages (~317 physical ledger entries, max accession NO `345`). Pure raster scans — no embedded text or fonts. |
| **Replace** | Framework & Build | CRA 5 (`react-scripts` 5.0.1, React 18.3.1, duplicate icon libs FontAwesome + `react-icons`, unused `@testing-library/*` & `web-vitals`). |
| **Replace** | Data Layer | Split-brain across static `books.json`, Firebase RTDB root reads, and Firestore SDK calls passed `realtimeDb` (`AddBook.js`, `EditBook.js`, `DeleteBook.js`). |
| **Replace** | Auth & RBAC | `Register.js` defaults role to `'SuperAdmin'` and writes a bare string; `Login.js` alerts `userDoc.data` function ref and reads `Role` while `AuthContext.js` reads `roles/{uid}.role` and `App.js` checks `'admin'`; logout does not call `signOut`; auth state does not persist. |
| **Replace** | UI / CSS / Routing | `Sidebar.js` drops `genre` arg; `BookList.js` ignores props, leaks `onValue`, renders `<p>` in `<tbody>`, comments out admin guard; dead `Navbar.js` Add Book button; empty `AdminPage.js` stubs; leftover Employee Management code in `Header.js` / `AddBook.js`; global CSS leak in `Login.css`; 6 empty CSS files; broken spinner; low contrast; no dark mode; no mobile layout; `BookDetail.js` shows `$` instead of `₹`. |
| **Replace** | Docs / Config / Ops | Unmodified CRA `README.md`; zero tests, CI, linter config, Dockerfile, Firebase rules/config, or backup scripts. (No hardcoded secrets exist in repo or git history; `src/config/firebaseConfig.js` reads `REACT_APP_*`.) |

---

## 2. Stack Decision & Rationale

### Monorepo Layout (`npm` workspaces, TypeScript)

```text
lms-project/
├── apps/
│   ├── api/                 # Node.js 22 + Fastify + Drizzle ORM + PostgreSQL 16
│   └── web/                 # Vite + React 19 (or 18) + TypeScript + Tailwind CSS v4
├── packages/
│   └── shared/              # Frozen Zod schemas, DTOs, RBAC constants, state machine, error codes, i18n keys
├── scripts/                 # Migration staging, PDF verification import, backup/restore scripts
├── docs/                    # Architecture, Permissions, Workflows, Plan, Issues
├── docker-compose.yml       # Local & self-host PostgreSQL 16 (+ optional API/Web)
└── .github/workflows/       # CI: typecheck, lint, unit/integration/a11y/E2E, build
```

> **React version note:** Prefer React 19 for new Vite apps; fall back to React 18 only if a chosen dependency has an incompatibility. Confirmed in `v01`.

### Technology Choices

| Layer | Choice | Key Responsibilities |
| :--- | :--- | :--- |
| **Runtime & API** | Node.js 22 + **Fastify** + TypeScript | High-throughput REST API (`/api/v1/*`), schema-driven validation, structured `pino` logs with PII redaction. |
| **ORM & Database** | **Drizzle ORM** + **PostgreSQL 16** | `pg_trgm` GIN search, Row-Level Security (RLS), partial unique indexes, `SELECT ... FOR UPDATE` copy locking, append-only triggers. |
| **Validation & Contract** | **Zod** (`packages/shared`) | Single source of truth for request/response DTOs, error codes, RBAC constants, and inter-church workflow transitions. |
| **Auth & Sessions** | **Argon2id** (`@node-rs/argon2`) + opaque DB-backed hashed sessions | `HttpOnly; SameSite=Lax; Secure` (prod) session cookies, SHA-256 hashed session token storage, immediate revocation on logout/transfer. |
| **API Hardening** | `@fastify/rate-limit`, `@fastify/helmet`, `@fastify/cors` | Brute-force protection, strict CSP/security headers, explicit origin allowlist with credentials. |
| **Import / Export / QR** | `exceljs`, `csv-parse`, `qrcode` | CSV/XLSX bulk import staging & reports, printable QR label sheets with church accession codes. |
| **Frontend** | **Vite** + React + TypeScript + **Tailwind CSS v4** | Warm parish-library semantic design tokens, WCAG 2.2 AA, mobile-first responsive SPA. |
| **Routing & Data** | **React Router** + **TanStack Query** | Client routing, role-guarded views, request caching, optimistic/invalidated loan states. |
| **i18n & Typography** | `i18next` / `react-i18next` + bundled `Noto Sans Malayalam` | Full EN + ML UI with no broken font fallbacks offline or on low-end Android devices. |
| **QR Scanning** | `@zxing/browser` (+ native `BarcodeDetector` fast path) | Browser camera scanning for librarians with manual accession code fallback. |
| **Testing** | **Vitest** + **Supertest**, **Playwright** + `@axe-core/playwright` | Unit, integration, concurrency, tenant-isolation attacks against real Postgres 16; desktop & mobile E2E + accessibility audits. |
| **Operations** | GitHub Actions CI, Docker Compose, `pg_dump -Fc` / `pg_restore` | Reproducible local/self-host stack and checksum-verified backups with automated restore tests. |

### Why PostgreSQL + Fastify + Vite (Over Firebase & Next.js)

1. **ACID copy locking & invariants:** Lending and inter-church borrowing require atomic `SELECT ... FOR UPDATE` and partial unique indexes (`WHERE status IN ('active','overdue')`). Firestore/RTDB lacks SQL partial unique indexes, relational FKs, and append-only trigger enforcement.
2. **Defense-in-depth multi-tenancy:** PostgreSQL RLS enforces Diocese/Forane/Church boundaries independently of application bugs, unlike client-side Firestore/RTDB reads.
3. **Malayalam search at 100k copies (<1s):** `pg_trgm` GIN indexes over Unicode-normalized columns deliver predictable sub-second fuzzy/substring search in both Malayalam and English. Firestore requires external search engines (Algolia/Typesense) for substring/fuzzy Malayalam search.
4. **Zero vendor lock-in & parish affordability:** Self-hostable or deployable to any managed Postgres host with standard `pg_dump -Fc` backups.
5. **Clean API/Web separation over Next.js App Router:** Avoids coupling server rendering, React Server Component boundaries, and session cookies to backend business rules. A single typed Fastify API cleanly supports future mobile apps or diocesan integrations without re-architecting.

---

## 3. High-Level System Architecture

```mermaid
flowchart LR
  Student["Student (No Login, Optional Catalog)"] --> Web["apps/web (Vite + React + Tailwind v4)"]
  Staff["Librarian / Vicar / Approver / Super Admin"] --> Web
  Web -->|"HTTPS REST + HttpOnly Cookie (/api/v1)"| API["apps/api (Fastify + TypeScript)"]
  API --> Shared["packages/shared (Zod DTOs + State Machine + RBAC)"]
  Web --> Shared
  API -->|"Drizzle ORM + RLS Session Context"| PG[("PostgreSQL 16 (pg_trgm + RLS + Triggers)")]
  API --> Notif["NotificationProvider (In-App Active; Email/WhatsApp Future)"]
  API --> Logs["pino JSON Logs (PII Redacted)"]
  PG --> Backup["pg_dump -Fc + SHA-256 Checksum Backup"]
```

### Multi-Tenant Request Lifecycle

1. Client sends request with opaque session cookie (`lms_session`).
2. Fastify auth hook hashes the cookie value (SHA-256), loads active non-expired session from `sessions`, and fetches active `role_assignments` where:
   ```sql
   revoked_at IS NULL
   AND starts_at <= now()
   AND (ends_at IS NULL OR ends_at > now())
   ```
3. Inside a transaction, the API sets PostgreSQL session context (`SET LOCAL app.user_id`, `app.active_scopes`, `app.is_super_admin`, `app.request_id`).
4. Both **service-layer guards** (primary UX/authorization) and **PostgreSQL RLS policies** (defense-in-depth) enforce tenant scope.
5. Super-admin cross-tenant overrides additionally require a non-empty `reason` header/body field and write an immutable row to `audit_logs`.

---

## 4. Database Schema (PostgreSQL 16 + Drizzle ORM)

All primary keys are `uuid` (`gen_random_uuid()`) unless noted. Timestamps are `timestamptz` stored in UTC. Money fields are `numeric(10,2)` INR (reference value only — no billing/fines).

### Entity-Relationship Overview

```mermaid
erDiagram
  dioceses ||--o{ foranes : contains
  foranes ||--o{ churches : contains
  foranes }o--|| churches : "seat_church_id"
  churches ||--o{ titles : owns
  titles ||--o{ copies : has
  churches ||--o{ members : registers
  copies ||--o{ loans : "lent in"
  members ||--o{ loans : borrows
  churches ||--o{ inter_church_requests : "requests / owns"
  copies ||--o{ inter_church_requests : "reserved by"
  inter_church_requests ||--o{ request_events : logs
  users ||--o{ role_assignments : holds
  users ||--o{ sessions : owns
```

### Table Definitions & Constraints

| Table | Key Columns | Constraints & Indexes | Notes / RLS Scope |
| :--- | :--- | :--- | :--- |
| `dioceses` | `id`, `name`, `code`, `created_at`, `updated_at` | `UNIQUE(code)` | System-wide read for authenticated staff; write `super_admin` only. |
| `foranes` | `id`, `diocese_id` FK, `name`, `code`, `seat_church_id` FK → `churches(id)` (deferrable nullable during bootstrap, `NOT NULL` after seed), `created_at` | `UNIQUE(diocese_id, code)` | **Forane seat IS a `churches` record**, not a separate table. Avoids duplicating seat inventory/users/loans. |
| `churches` | `id`, `diocese_id` FK, `forane_id` FK, `name`, `code`, `place`, `is_active`, `created_at`, `updated_at` | `UNIQUE(diocese_id, code)`, composite `(diocese_id, forane_id, id)` | RLS scopes writes to own church / authorized hierarchy. |
| `users` | `id`, `email` (citext/lower), `password_hash` (Argon2id), `full_name`, `preferred_locale` (`en`\|`ml`), `is_active`, `failed_login_count`, `locked_until`, `last_login_at`, `created_at`, `updated_at` | `UNIQUE(lower(email))` | No plaintext passwords; `password_hash` never returned in DTOs or logs. |
| `role_assignments` | `id`, `user_id` FK, `role` enum (`super_admin`, `diocese_approver`, `forane_vicar`, `church_vicar`, `librarian`), `diocese_id` FK?, `forane_id` FK?, `church_id` FK?, `starts_at`, `ends_at`?, `revoked_at`?, `assigned_by` FK, `revoke_reason`?, `created_at` | `CHECK` scope matrix matching role (e.g., `super_admin` has all scopes null; `diocese_approver` requires `diocese_id` only; `forane_vicar` requires `diocese_id` + `forane_id`; `church_vicar`/`librarian` require all 3). Index `(user_id, revoked_at, starts_at, ends_at)`. | Post-based, supports multi-role & vicar transfers cleanly with full history. |
| `sessions` | `id`, `user_id` FK, `token_hash` (SHA-256 hex), `expires_at`, `ip_hash`?, `user_agent`?, `revoked_at`?, `created_at` | `UNIQUE(token_hash)`, index `(user_id, expires_at)` | Opaque token; never stores raw token. Revoked immediately on logout, password reset, or forced sign-out. |
| `password_reset_tokens` | `id`, `user_id` FK, `token_hash`, `expires_at`, `used_at`?, `created_by` FK?, `created_at` | `UNIQUE(token_hash)` | Single-use, short TTL (e.g. 60 min); supports admin-issued recovery link when SMTP is not yet configured. |
| `titles` | `id`, `diocese_id` FK, `forane_id` FK, `church_id` FK, `title`, `title_normalized`, `author`, `author_normalized`, `language`, `category`, `age_group`, `isbn`?, `publisher`?, `cover_url`?, `archived_at`?, `created_at`, `updated_at` | GIN `pg_trgm` on `title_normalized`, `author_normalized`; B-tree `(diocese_id, forane_id, church_id, archived_at)`; B-tree `(language, category, age_group)` | Church-scoped bibliographic record. `title_normalized` & `author_normalized` store NFC + chillaksharam-canonicalized lowercase text. |
| `copies` | `id`, `title_id` FK, `diocese_id` FK, `forane_id` FK, `church_id` FK, `accession_code`, `qr_token`, `condition` (`good`\|`worn`\|`damaged`\|`lost`), `status` (`available`\|`lent_local`\|`reserved`\|`lent_inter_church`\|`lost`\|`damaged`\|`archived`), `replacement_price_inr` `numeric(10,2)`?, `legacy_meta` `jsonb`, `archived_at`?, `created_at`, `updated_at` | `UNIQUE(church_id, accession_code)`; `UNIQUE(qr_token)`; B-tree `(diocese_id, forane_id, church_id, status)` WHERE `archived_at IS NULL`; B-tree `(title_id, status)` | `replacement_price_inr` is **reference value only**. Soft-delete (`archived_at`) blocked if copy has active local loan or active inter-church reservation. `legacy_meta` preserves `source_type`, `source_ref`, `legacy_bid`, `legacy_library_number`, `legacy_accession_no`. |
| `members` | `id`, `diocese_id` FK, `forane_id` FK, `church_id` FK, `full_name`, `class_label`, `parental_consent_status` (`pending`\|`verified`\|`withdrawn`\|`not_required`), `consent_recorded_at`?, `consent_recorded_by` FK?, `consent_reference`?, `retention_until`?, `anonymized_at`?, `archived_at`?, `created_at`, `updated_at` | B-tree `(church_id, archived_at)`, `(church_id, full_name)` | **Minimal minor data ONLY.** Explicitly **NO** photos, addresses, phone numbers, emails, or DOBs. Strict church-local RLS — never exposed across churches. |
| `loans` | `id`, `diocese_id` FK, `forane_id` FK, `church_id` FK, `copy_id` FK, `member_id` FK, `issued_by` FK, `returned_to` FK?, `issued_at`, `due_at`, `returned_at`?, `status` (`active`\|`overdue`\|`returned`\|`lost`\|`damaged`), `notes`?, `created_at`, `updated_at` | **Partial unique index:** `UNIQUE (copy_id) WHERE status IN ('active', 'overdue')`. Index `(church_id, status, due_at)`, `(member_id, status)`. | Enforces one active loan per physical copy at DB level. Denormalized `diocese_id`/`forane_id`/`church_id` enables fast RLS and reporting. |
| `inter_church_requests` | `id`, `request_type` (`same_forane`\|`cross_forane`), `requester_diocese_id` FK, `requester_forane_id` FK, `requester_church_id` FK, `owner_diocese_id` FK, `owner_forane_id` FK, `owner_church_id` FK, `requested_title_id` FK, `copy_id` FK?, `status` (16-state enum, see `WORKFLOWS.md`), `requested_by` FK, `reason`?, `rejection_reason`?, `due_at`?, `expires_at`, `dispatched_at`?, `received_at`?, `return_dispatched_at`?, `returned_at`?, `created_at`, `updated_at` | **Partial unique index:** `UNIQUE (copy_id) WHERE copy_id IS NOT NULL AND status IN ('owner_confirmed','pending_forane_approval','pending_diocese_approval','approved','dispatched','received','return_dispatched','overdue')`. Indexes on `(requester_church_id, status)`, `(owner_church_id, status)`, `(status, expires_at)`. | Cross-church readers see **availability projection only** for non-owned churches; borrower/member identities are never stored here or returned. |
| `request_events` | `id`, `request_id` FK, `from_status`?, `to_status`, `actor_user_id` FK, `actor_role`, `reason`?, `metadata` `jsonb`, `created_at` | Index `(request_id, created_at)`. **Append-only DB trigger** blocking `UPDATE` and `DELETE`. | Immutable workflow history for every inter-church request. |
| `notifications` | `id`, `recipient_user_id` FK, `diocese_id` FK?, `church_id` FK?, `type`, `title_key`, `body_params` `jsonb`, `link_path`?, `read_at`?, `channel` (`in_app`\|`email`\|`whatsapp`), `delivery_status` (`pending`\|`sent`\|`failed`), `created_at` | Index `(recipient_user_id, read_at, created_at DESC)`. | In-app implemented in v1; external delivery abstracted behind `NotificationProvider` interface. |
| `audit_logs` | `id`, `actor_user_id` FK?, `actor_role`?, `action`, `resource_type`, `resource_id`?, `diocese_id` FK?, `forane_id` FK?, `church_id` FK?, `is_override` boolean, `reason`?, `request_id`?, `diff` `jsonb` (PII-scrubbed), `created_at` | Index `(created_at DESC)`, `(resource_type, resource_id)`, `(church_id, created_at DESC)`. **Append-only DB trigger** blocking `UPDATE` and `DELETE`. | Captures auth changes, role transfers, deletions/anonymizations, imports, overrides, and status transitions. |
| `retention_settings` | `id`, `scope_type` (`system`\|`diocese`), `diocese_id` FK?, `member_inactivity_days`, `returned_loan_retention_days`, `audit_log_retention_days`, `request_expiry_days`, `default_loan_days`, `inter_church_loan_days`, `updated_by` FK?, `updated_at` | `UNIQUE(scope_type, diocese_id)` | Configurable policy parameters without code deploys. |
| `import_jobs` | `id`, `church_id` FK, `uploaded_by` FK, `file_name`, `file_type` (`csv`\|`xlsx`), `status` (`previewed`\|`committed`\|`failed`\|`cancelled`), `total_rows`, `valid_rows`, `error_rows`, `staging_summary` `jsonb`, `created_at`, `committed_at`? | Index `(church_id, created_at DESC)` | Tracks staged bulk imports and idempotency checksums. |
| `system_settings` | `key` PK, `value` `jsonb`, `updated_by` FK?, `updated_at` | — | Feature flags, instance locale defaults, maintenance banners. |

> **Circular FK bootstrap:** `foranes.seat_church_id` references `churches.id`, while `churches.forane_id` references `foranes.id`. Declare `foranes.seat_church_id` as `DEFERRABLE INITIALLY DEFERRED` (or nullable during initial seed, then `ALTER TABLE ... SET NOT NULL` / enforce via transaction).

### Row-Level Security (RLS) Design

- Every tenant-bearing table enables RLS (`ALTER TABLE ... ENABLE ROW LEVEL SECURITY`) and `FORCE ROW LEVEL SECURITY` for the non-owner API DB role (`lms_app`).
- Migrations run under a separate privileged role (`lms_migrator`), never `lms_app`.
- **Cross-church availability isolation:** Other churches never query `copies`/`loans`/`members` directly; a narrow SQL view or `SECURITY DEFINER` function (`fn_cross_church_availability(...)`) returns **only** `{ church_id, church_name, forane_id, forane_name, title_id, title, author, language, category, age_group, available_count, total_count }` — zero `member_id`, borrower name, loan history, or internal notes.

---

## 5. Search & Performance Plan (<1s at 100,000 Copies)

### Malayalam Unicode Normalization Pipeline

A single shared pure function (`normalizeSearchText(input: string)`) in `packages/shared` runs on **both write** (populating `title_normalized` / `author_normalized`) and **query**:

1. Apply Unicode **NFC** normalization.
2. Strip zero-width characters (`ZWJ` U+200D, `ZWNJ` U+200C) and fold legacy chillaksharam sequences to modern atomic Unicode codepoints so both encodings match identically:
   - `ൻ` (U+0D7B) ↔ `ന്`+ZWJ (`ന്‍`)
   - `ർ` (U+0D7C) ↔ `ര്`+ZWJ (`ര്‍`)
   - `ൽ` (U+0D7D) ↔ `ല്`+ZWJ (`ല്‍`)
   - `ൾ` (U+0D7E) ↔ `ള്`+ZWJ (`ള്‍`)
   - `ൺ` (U+0D7A) ↔ `ണ്`+ZWJ (`ണ്‍`)
3. Collapse whitespace, strip leading/trailing punctuation variants, and lowercase ASCII/Latin characters (for English titles like `Bits Of Success` and publisher names).
4. Keep original un-normalized text verbatim in `title` and `author` for accurate display and provenance.

### Indexing & Query Strategy

- **GIN `pg_trgm` indexes** on `titles.title_normalized` and `titles.author_normalized` for fast Malayalam and English substring/fuzzy search (`ILIKE '%...%'` and `similarity()`).
- **Composite B-tree indexes** matching default filter order: `(diocese_id, forane_id, church_id, status)` on `copies` (partial `WHERE archived_at IS NULL`) and `(language, category, age_group)` on `titles`.
- **Cursor-based pagination** (`(created_at, id)` or `(similarity_score, id)`), capped at `limit <= 50` per page. No unbounded `OFFSET` scans or client-side loading of entire catalogs.
- **Scoped search waterfall:** Default scope = **Own Church** → expandable to **Forane** → **Diocese** (availability projection only for external churches).
- **Verification target:** Seed benchmark of **100,000 copies** across multiple churches/foranes in CI/test suite, asserting p95 search latency **< 1,000 ms** via `EXPLAIN ANALYZE` and HTTP integration tests.

---

## 6. Data Migration Strategy (Zero Data Loss)

### Source Data Inventory

1. **`src/data/books.json`** (verified, preserved untouched):
   - **62 records** (`Bid` 1–62), UTF-8 Malayalam, 0 ZWJ/ZWNJ.
   - Genres: `സുവിശേഷ ഗ്രന്ഥങ്ങൾ` (57), `വി. കുർബാന ഒരു പഠനം` (5).
   - `libraryNumber`: 15 populated (`SSLMS-06-07-24-1000`..`1014`), 47 missing.
   - `Price`: 13 `null`, 5 float (`6.5`), 44 integer; range `6.5`–`1450` INR.
   - `Author`: 5 empty strings.
   - **8 exact `(BookName, Author)` duplicate groups totaling 21 records** (`Bid`s `[6,7]`, `[9,10]`, `[25,33]`, `[36,41,42,43,44]` — 5 copies of `ബൈബിൾ പഠനം പ്രശ്നാവലിയിലൂടെ`, `[38,39]`, `[49,50,51]`, `[53,55,56]`, `[60,62]`).
   - Known dirty/variant values: `Author: "പാലാരിവട്ടം"` (`Bid` 11), `Author: "ബൈബിൾ കഥ"` (`Bid` 47), spelling mismatch `കല്ലറങ്ങാട്ട്` (`Bid` 12, 17) vs `കല്ലറങ്ങാട്` (`Bid` 34), typo `'ഫാ. ഡെസ്. എം. മൂഴൂർ'` (`Bid` 3) vs `'ഫാ. സെഡ്. എം. മൂഴൂർ'` in the PDF register.

2. **6 Scanned Handwritten Malayalam Library Register PDFs** (~317 physical entries, max accession NO `345`, 12 image pages, **no embedded text**):

| PDF File | Register Category | Register Pages | Approx. Rows | Known Anomalies |
| :--- | :--- | :--- | :--- | :--- |
| `സുവിശേഷ_ഗ്രന്ഥങ്ങൾ.pdf` | Gospel Books | pp. 3–4 | ~47 | Sl.No 1–46 + extra inserted row; margin NOs `253`, `320–324`; many blank `NO`s |
| `ആധ്യാത്മിക_ഗ്രന്ഥങ്ങൾ.pdf` | Spiritual Books | p. 9 | ~29 | NO `19–43`, 4 blank at end; Sl.No `28` duplicated; `ഈശോയെ സ്വീകരിക്കാൻ` NO `41–43` |
| `ജനറൽ.pdf` | General / `പലവക` | pp. 15–18 | ~124 | NO `44–115`, `144–147`, `253–279`, `298–316`, inserted `337` & `30`; English titles (`Bits Of Success` ×2 NO `256–257`) & publishers (`St. Joseph press`, `POC Publications`, `Catechetical Centre`); Sl.No 14 / NO 57 scribbled/illegible |
| `കഥകൾ,_നാടകങ്ങൾ.pdf` | Stories, Plays, Humour (`കഥകൾ, നാടകങ്ങൾ, ഫലിതങ്ങൾ`) | pp. 21–22 | 58 | Sl.No `73–130`, NO `116–143`, `246–262`, `308–319`, scratched `229`? at Sl.No 101; non-contiguous duplicates (`ചെരുന്നമ്മന്റെ പാവ`, `അലിവിന്റെ കഥകൾ`) |
| `മനഃശാസ്ത്ര_ഗ്രന്ഥങ്ങൾ.pdf` | Psychology Books | p. 29 | 8 | NO `188–194`, `245`; duplicate `മനസ്സ് ഒരു ശില്പശാല` NO `190–191` |
| `റഫറൻസ്_ഗ്രന്ഥങ്ങൾ.pdf` | Reference Books | pp. 31–32 | 51 | NO `195–228`, `242–244`, `251–253`, blank, `334–345`; Sl.No `43` & `45` duplicated |

   - **Register page gaps:** pp. 1–2, 5–8, 10–14, 19–20, 23–28, 30 are **not provided**.
   - **Overlap:** `books.json` partially digitized Gospel + Qurbana/liturgy entries from the parish register.

### Staging & Idempotent Import Pipeline

> **Hard rule:** Never run blind OCR auto-import on handwritten Malayalam scans. Every PDF row requires human review before entering production.

```mermaid
flowchart LR
  JSON["src/data/books.json (Immutable)"] --> Script["scripts/stage-legacy.ts (Idempotent)"]
  PDFCSV["Human-Transcribed PDF Register CSV"] --> Script
  Script --> Staging["staging_catalog_review.csv"]
  Staging --> Review["Human Review & Sign-Off (Duplicates, Typos, Blank NOs, Illegible Rows)"]
  Review --> Import["scripts/import-catalog.ts (Idempotent by source_type + source_ref)"]
  Import --> DB[("PostgreSQL: titles + copies (legacy_meta preserved)")]
```

**Staging CSV Columns:**
`source_type` (`books_json` \| `pdf_register`), `source_ref` (e.g. `books.json:Bid=3` or `ജനറൽ.pdf:p15:sl14`), `legacy_bid`, `legacy_library_number`, `legacy_accession_no`, `raw_title`, `proposed_title`, `raw_author`, `proposed_author`, `genre_category`, `language`, `replacement_price_inr`, `duplicate_group_flag`, `needs_review_flag`, `review_notes`, `target_church_code`.

- **Deduplication rule:** Exact duplicate `(title_normalized, author_normalized)` rows become **1 `title` row + N physical `copy` rows** (e.g., `ബൈബിൾ പഠനം പ്രശ്നാവലിയിലൂടെ` = 1 title, 5 copies), preserving each record's `legacy_bid` / `legacy_library_number` / `legacy_accession_no` inside `copies.legacy_meta`.
- **No silent edits:** Typos (`ഡെസ്.` vs `സെഡ്.`), author/publisher mix-ups (`പാലാരിവട്ടം`), and spelling variants (`കല്ലറങ്ങാട്ട്` vs `കല്ലറങ്ങാട്`) are flagged with `needs_review_flag=true` — original strings stay in `raw_*` and `legacy_meta`.
- **Idempotency:** Import script keys on `(church_id, source_type, source_ref)` so re-running produces zero duplicate rows.

---

## 7. Security, Privacy & DPDP Compliance

### DPDP Act 2023 & Rules 2025 Alignment

- **Children's data minimization:** `members` stores only `full_name`, `class_label`, `church_id`, and consent/retention metadata. **Explicitly excluded:** photos, addresses, phone numbers, emails, dates of birth, Aadhaar/ID numbers.
- **Verifiable parental consent (preparing for May 2027 enforcement):** Dedicated consent ledger fields (`parental_consent_status`, `consent_recorded_at`, `consent_recorded_by`, `consent_reference`). Issuing a loan to a minor with `pending` or `withdrawn` consent is gated by configurable policy (default: blocked/warned per diocese sign-off — see `PLAN.md` Open Questions).
- **No tracking, ads, or behavioral profiling:** Zero third-party analytics, ad SDKs, or behavioral telemetry anywhere in `apps/web`.
- **Data erasure / anonymization:** Erasure requests replace `members.full_name` with `'Anonymized Member'` (or hashed tombstone), set `anonymized_at`, clear `consent_reference`, and keep anonymized aggregate loan counts intact for library audit statistics.
- **Retention settings:** Driven by `retention_settings` table (inactivity period, returned loan retention, audit retention) with dry-run preview before scheduled purge/anonymization jobs.

### Application Security Controls

- **Passwords:** Argon2id (`@node-rs/argon2`) with secure memory/iteration defaults; never logged or returned.
- **Sessions:** Cryptographically random 256-bit opaque token stored as SHA-256 hash in `sessions`; cookie flags `HttpOnly; SameSite=Lax; Path=/; Secure` (in production HTTPS).
- **CSRF defense:** `SameSite=Lax` cookie + strict `Origin`/`Referer` verification on state-changing routes + JSON `Content-Type` requirement.
- **Rate limiting:** Strict per-IP + per-account limits on `/auth/login`, `/auth/password-reset`, and bulk import endpoints (`@fastify/rate-limit`). Account lockout backoff after repeated failures.
- **Headers & CORS:** `@fastify/helmet` with strict CSP (no unsafe-inline scripts in production); explicit CORS origin allowlist.
- **Input validation & SQL safety:** Zod validation on all inputs (strict unknown-key stripping), parameterized Drizzle queries only, CSV/XLSX formula-injection sanitization on exports (prefix leading `=`, `+`, `-`, `@` with `'`).
- **Logging & PII redaction:** `pino` redact paths for `authorization`, `cookie`, `password`, `token`, `consent_reference`, `full_name` in request logs.
- **Secrets management:** All secrets via environment variables; `.env.example` committed with placeholders only; no secrets in git history or client bundles.
- **Backups:** Automated `pg_dump -Fc` with SHA-256 checksum sidecar and documented, tested `pg_restore` drill (see `WORKFLOWS.md`).

---

## 8. Observability & Deployment Architecture

- **Health checks:** `GET /api/v1/health/live` (process up) and `GET /api/v1/health/ready` (DB connectivity + migration version check).
- **Correlation IDs:** `X-Request-Id` generated per request, propagated into `pino` logs and `audit_logs.request_id`.
- **Deployment shape:** Single containerized API + static built SPA (served via Nginx/Caddy/CDN/Cloud Run) + PostgreSQL 16 (self-hosted via Docker Compose or managed Postgres). Exact hosting target pending user decision (`PLAN.md` Open Questions).
