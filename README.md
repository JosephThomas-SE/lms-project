# Sunday School Library Management System (SSLMS)

Production-oriented multi-tenant Library Management System for Sunday School libraries across **Dioceses → Foranes → Churches**.

> **Documentation:** See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`docs/PERMISSIONS.md`](docs/PERMISSIONS.md), [`docs/WORKFLOWS.md`](docs/WORKFLOWS.md), and [`docs/PLAN.md`](docs/PLAN.md).

## Stack

- **`packages/shared`** — TypeScript contracts, Zod DTOs, RBAC scope evaluator, 16-state inter-church borrowing state machine, and Malayalam Unicode normalizer (`NFC` + chillaksharam folding).
- **`apps/api`** — Node.js 22, Fastify 5, Drizzle ORM, PostgreSQL 16 (Row-Level Security, `pg_trgm`, append-only `audit_logs`), Argon2id passwords, opaque DB-backed hashed session cookies.
- **`apps/web`** — Vite, React 19, TypeScript, Tailwind CSS v4, TanStack Query, React Router, `i18next` (English & Malayalam with bundled `Noto Sans Malayalam`).

## Quick Start (Local)

```bash
# 1. Configure environment (dev placeholders only)
cp .env.example .env

# 2. Start PostgreSQL 16
docker compose up -d postgres

# 3. Install dependencies and build shared contracts
npm install
npm run build -w @sslms/shared

# 4. Run migrations and seed demo data
npm run db:migrate
npm run db:seed

# 5. Start API (http://localhost:3001) and Web (http://localhost:5173)
npm run dev:api
npm run dev:web
```

## Verification

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

## Demo Seed Accounts (Development Only)

All demo accounts use `SEED_DEMO_PASSWORD` from `.env` (except super admin, which uses `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`).

| Role | Email | Scope |
| :--- | :--- | :--- |
| Super Admin | `admin@sslms.local` | Whole system |
| Diocese Approver | `diocese@sslms.local` | Demo Diocese |
| Forane Vicar (Pala) | `forane.pala@sslms.local` | Pala Forane + Seat Church |
| Church Vicar (St. Mary's) | `vicar.stmarys@sslms.local` | St. Mary's Church |
| Librarian (St. Mary's) | `librarian.stmarys@sslms.local` | St. Mary's Church |
