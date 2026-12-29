# Local Setup Guide

## Prerequisites

- **Node.js 22+** and **npm 10+**
- **Docker** (with Docker Compose) for PostgreSQL 16

## Fresh Clone Setup

```bash
# 1. Clone and enter the repository
git clone https://github.com/JosephThomas-SE/lms-project.git
cd lms-project

# 2. Create local environment file (never commit .env!)
cp .env.example .env

# 3. Start PostgreSQL 16
docker compose up -d postgres

# 4. Install dependencies and build shared contracts
npm install
npm run build -w @sslms/shared

# 5. Apply all database migrations and seed demo data
npm run db:migrate
npm run db:seed

# 6. Start API (http://localhost:3001) and Web (http://localhost:5173)
npm run dev:api
npm run dev:web
```

## Demo Accounts (Development Only)

Passwords come from `SEED_ADMIN_PASSWORD` and `SEED_DEMO_PASSWORD` in `.env`:

| Role | Email | Scope |
| :--- | :--- | :--- |
| Super Admin | `admin@sslms.local` | System-wide (only role that can view Audit Logs) |
| Diocese Approver | `diocese@sslms.local` | Demo Diocese |
| Forane Vicar (Pala) | `forane.pala@sslms.local` | Pala Forane + Seat Church |
| Forane Vicar (Ernakulam) | `forane.ekm@sslms.local` | Ernakulam Forane + Seat Church |
| Church Vicar (St. Mary's) | `vicar.stmarys@sslms.local` | St. Mary's Church |
| Librarian (St. Mary's) | `librarian.stmarys@sslms.local` | St. Mary's Church (lowest login role) |

## Useful Commands

```bash
npm run typecheck                  # Strict TypeScript check across all workspaces
npm run lint                       # ESLint 9 check
npm test                           # Unit + real-Postgres integration tests (v01–v06)
npm run build                      # Production build of shared, api, and web
npx tsx scripts/stage-legacy.ts    # Stage src/data/books.json -> staging/books_json_staging.csv
npx tsx scripts/bench-search.ts    # Run 100,000-copy Malayalam/English search benchmark
./scripts/backup-db.sh             # Create pg_dump -Fc + SHA-256 checksum backup
./scripts/restore-db.sh <file>     # Verify checksum and restore into clean DB
```
