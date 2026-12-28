# Permissions & Access Control Matrix

> **Status:** Draft for Phase 2 Approval (pre-implementation)
> **Enforcement Layers:** (1) Fastify server-side policy guard (primary) → (2) PostgreSQL Row-Level Security (defense-in-depth). **Never** rely on UI hiding alone.

---

## 1. Roles & Scopes

| Role Key | Scope Level | Login Required | Typical Holder | Scope Columns in `role_assignments` |
| :--- | :--- | :---: | :--- | :--- |
| `super_admin` | System / All Dioceses | Yes | Technical platform steward | `diocese_id = NULL`, `forane_id = NULL`, `church_id = NULL` |
| `diocese_approver` | Single Diocese | Yes | Diocesan Education / Catechetical Director | `diocese_id NOT NULL`, `forane_id = NULL`, `church_id = NULL` |
| `forane_vicar` | Single Forane (incl. seat church) | Yes | Forane Vicar | `diocese_id NOT NULL`, `forane_id NOT NULL`, `church_id = NULL` |
| `church_vicar` | Single Church | Yes | Parish Vicar | `diocese_id NOT NULL`, `forane_id NOT NULL`, `church_id NOT NULL` |
| `librarian` | Single Church | Yes | Sunday School Librarian / Teacher-in-charge | `diocese_id NOT NULL`, `forane_id NOT NULL`, `church_id NOT NULL` |
| `student` | Own Church (public/no-login view) | **No** | Sunday School student | None (unauthenticated read-only catalog if enabled) |

> **Multi-role support:** A single `users` record may hold multiple concurrent `role_assignments` (e.g., a priest who is both `forane_vicar` of Forane A and `church_vicar` of its seat church). Permissions evaluate as the union of currently **active** assignments, subject to the anti-self-approval invariants in Section 3.

---

## 2. Core Authorization Invariants

1. **Dynamic post-date evaluation:** Every request computes active assignments at runtime:
   ```sql
   revoked_at IS NULL
   AND starts_at <= now()
   AND (ends_at IS NULL OR ends_at > now())
   ```
   A transferred vicar loses access to the old parish/forane immediately on `ends_at` / `revoked_at` — no stale JWT role claims (sessions are DB-backed).
2. **Nobody can approve their own request:** If `actor.user_id === request.requested_by`, every approval/endorsement action is rejected with `403 FORBIDDEN_SELF_APPROVAL`, **even if** the actor holds a higher role or multi-role assignment.
3. **Forane seat escalation rule:** When the requesting church is the Forane's `seat_church_id` (where the `forane_vicar` typically serves), Forane-level endorsement/approval **must escalate to `diocese_approver`**.
4. **Super admin override accountability:** `super_admin` is **not** a silent bypass. Any cross-tenant write or workflow override performed by `super_admin` requires a non-empty `reason` field (min 10 chars) and writes an immutable entry in `audit_logs` with `is_override = true`.
5. **Cross-church privacy projection:** Queries across churches outside the actor's church scope return **availability projection ONLY** (`title`, `author`, `language`, `category`, `age_group`, `church_name`, `forane_name`, `available_count`, `total_count`). **Never** expose `members`, borrower names, class labels, individual loan histories, or internal notes across churches.
6. **Soft-delete / archive protection:** Copies cannot be archived while referenced by an active/overdue local `loan` or active `inter_church_requests` reservation.
7. **Default deny:** Any route or resource lacking an explicit allow rule returns `403`. Unauthenticated requests to protected routes return `401`.

---

## 3. Full Permissions Matrix

Legend:
- **ALL** = System-wide (overrides require `reason` + audit log)
- **DIO** = Within assigned `diocese_id`
- **FOR** = Within assigned `forane_id`
- **OWN** = Within assigned `church_id`
- **PROJ** = Availability projection only (no member/loan/note PII)
- **READ** = Read-only
- **NO** = Denied (`403` / `401`)
- **\*Note** = Conditional rule detailed below table

| Resource / Action | `super_admin` | `diocese_approver` | `forane_vicar` | `church_vicar` | `librarian` | `student` (no login) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Dioceses** — Create / Update / Deactivate | ALL | NO | NO | NO | NO | NO |
| **Dioceses** — Read | ALL | DIO | FOR (parent) | OWN (parent) | OWN (parent) | NO |
| **Foranes** — Create / Update / Set `seat_church_id` | ALL | DIO | NO | NO | NO | NO |
| **Foranes** — Read | ALL | DIO | FOR | OWN (parent) | OWN (parent) | NO |
| **Churches** — Create / Update / Deactivate | ALL | DIO | FOR (read only) | NO | NO | NO |
| **Churches** — Read | ALL | DIO | FOR | OWN (+ PROJ refs) | OWN (+ PROJ refs) | NO\*¹ |
| **Users** — Create / Invite / Deactivate | ALL | DIO (lower roles) | FOR (church roles) | OWN (librarians) | NO | NO |
| **Role Assignments** — Assign / Transfer / Revoke | ALL | DIO (≤ `forane_vicar`) | FOR (`church_vicar`, `librarian`)\*² | OWN (`librarian`) | NO | NO |
| **Role Assignments** — Read history | ALL | DIO | FOR | OWN | Self only | NO |
| **Titles** — Create / Update / Archive | ALL\*³ | NO | NO | OWN | OWN | NO |
| **Titles** — Read (own catalog) | ALL | DIO (metadata) | FOR (metadata) | OWN | OWN | OWN\*¹ (public subset) |
| **Copies** — Create / Update / Print QR / Archive\*⁴ | ALL\*³ | NO | NO | OWN | OWN | NO |
| **Copies** — Read detail & accession code | ALL | DIO (PROJ/counts) | FOR (PROJ/counts) | OWN | OWN | OWN\*¹ (status only) |
| **Search — Own church** | ALL | DIO | FOR | OWN | OWN | OWN\*¹ |
| **Search — Cross-church availability** | ALL (PROJ) | DIO (PROJ) | DIO (PROJ) | DIO (PROJ) | DIO (PROJ) | NO |
| **Members** — Create / Update / Archive | ALL\*³ | NO | NO | OWN | OWN | NO |
| **Members** — Read (minimal minor PII) | NO\*⁵ | NO | NO | OWN | OWN | NO |
| **Members** — Record parental consent | NO\*⁵ | NO | NO | OWN | OWN | NO |
| **Members** — Request / Execute erasure (anonymize) | ALL\*³ | DIO (approve/exec) | NO | OWN (initiate) | OWN (flag request) | NO |
| **Local Loans** — Issue / Return / Mark overdue·lost·damaged | ALL\*³ | NO | NO | OWN | OWN | NO |
| **Local Loans** — Read borrower history | NO\*⁵ | NO | NO | OWN | OWN | NO |
| **Same-Forane Requests** — Create / Cancel (requester) | ALL\*³ | NO | NO\*⁶ | OWN | OWN | NO |
| **Same-Forane Requests** — Confirm / Reject / Select copy (owner) | ALL\*³ | NO | NO | OWN\*⁷ | OWN\*⁷ | NO |
| **Same-Forane Requests** — Endorse / Approve / Reject | ALL\*³ | DIO (seat escalation) | FOR\*⁷\*⁸ | NO | NO | NO |
| **Same-Forane Requests** — Dispatch / Receive / Return-dispatch / Confirm return | ALL\*³ | NO | NO | OWN (party) | OWN (party) | NO |
| **Cross-Forane Requests** — Create / Cancel (requester) | ALL\*³ | NO | NO\*⁶ | OWN | OWN | NO |
| **Cross-Forane Requests** — Raise to Diocese (requester Forane) | ALL\*³ | DIO (seat escalation) | FOR (req)\*⁷\*⁸ | NO | NO | NO |
| **Cross-Forane Requests** — Approve / Reject (Diocese) | ALL\*³ | DIO\*⁷ | NO | NO | NO | NO |
| **Cross-Forane Requests** — Confirm copy / Reject unavailable / Dispatch (owner) | ALL\*³ | NO | NO | OWN (owner)\*⁷ | OWN (owner)\*⁷ | NO |
| **Cross-Forane Requests** — Receive / Return-dispatch / Confirm return | ALL\*³ | NO | NO | OWN (party) | OWN (party) | NO |
| **Requests** — Read details (excl. member PII) | ALL | DIO (involving DIO) | FOR (involving FOR) | OWN (party) | OWN (party) | NO |
| **Reports** — Church inventory / loans / overdue | ALL | DIO (aggregate) | FOR (aggregate) | OWN | OWN | NO |
| **Reports** — Inter-church / Diocesan aggregates | ALL | DIO | FOR | OWN (own traffic) | OWN (own traffic) | NO |
| **Notifications** — Read / Mark read | Self | Self | Self | Self | Self | NO |
| **Audit Logs** — Read (append-only, no edit/delete) | ALL | DIO | FOR (no minor PII) | OWN (no minor PII) | NO | NO |
| **Retention & Lending Settings** — Read / Update | ALL | DIO (read/update own DIO) | FOR (read) | OWN (read) | OWN (read) | NO |
| **Bulk CSV/XLSX Import** — Stage / Preview / Commit | ALL\*³ | NO | NO | OWN | OWN | NO |
| **Bulk Export** — Catalog / Aggregate Reports | ALL | DIO (aggregate) | FOR (aggregate) | OWN | OWN | NO |
| **Bulk Export** — Members list | NO\*⁵ | NO | NO | OWN (consent-verified only, audited) | NO (vicar approval) | NO |

### Footnotes

- **\*¹ Student / public no-login catalog:** Optional per-instance/church setting (`public_catalog_enabled`). Shows title, author, language, category, age group, and coarse availability (`Available` / `Checked out`) for the selected church only. **Never** exposes accession QR tokens, borrower info, member lists, or cross-church request buttons.
- **\*² Forane vicar assignment limit:** Whether `forane_vicar` can directly assign `church_vicar` or only `librarian` (with `diocese_approver` assigning vicars) is configurable — see `PLAN.md` Open Questions.
- **\*³ Super-admin override:** Every mutation performed outside normal tenant role requires a non-empty `reason` and logs `is_override = true` in `audit_logs`.
- **\*⁴ Copy archive guard:** Denied (`409 CONFLICT_COPY_IN_USE`) if an active/overdue loan or active inter-church reservation exists.
- **\*⁵ Minor PII isolation:** To protect minor privacy (DPDP principle of data minimization), `super_admin` has **no** default browsing access to minor member PII (`members` rows or loan borrower names). Break-glass erasure/support access requires explicit confirmation — see `PLAN.md` Open Question #14.
- **\*⁶ Forane vicar requesting directly:** A `forane_vicar` who also holds `church_vicar` for a church may create requests **in that church's capacity**, triggering the seat/self-approval escalation rules automatically.
- **\*⁷ No self-approval:** Actor cannot endorse or approve any request where `requested_by = actor.user_id`.
- **\*⁸ Seat church escalation:** If `requester_church_id = requester_forane.seat_church_id` (or `owner_church_id = owner_forane.seat_church_id` in `same_forane`), the Forane-level approval/endorsement step escalates to `diocese_approver`.

---

## 4. Role Assignment & Scope Constraint Examples (SQL)

```sql
ALTER TABLE role_assignments
  ADD CONSTRAINT chk_role_scope CHECK (
    (role = 'super_admin'      AND diocese_id IS NULL     AND forane_id IS NULL     AND church_id IS NULL) OR
    (role = 'diocese_approver' AND diocese_id IS NOT NULL AND forane_id IS NULL     AND church_id IS NULL) OR
    (role = 'forane_vicar'     AND diocese_id IS NOT NULL AND forane_id IS NOT NULL AND church_id IS NULL) OR
    (role IN ('church_vicar', 'librarian') AND diocese_id IS NOT NULL AND forane_id IS NOT NULL AND church_id IS NOT NULL)
  );
```

This guarantees at the database level that a `librarian` can never be mistakenly granted diocese-wide scope and a `forane_vicar` cannot be persisted without a valid `forane_id`.
