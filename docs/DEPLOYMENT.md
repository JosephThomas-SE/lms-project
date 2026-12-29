# Free-Tier Deployment Guide (Option 1: Supabase/Neon + Render + Netlify)

This guide puts the Sunday School LMS online with **\$0/month** free tiers.

## 1. Database — Supabase (recommended: Mumbai `ap-south-1`) or Neon

1. Create a free PostgreSQL 16 project on [Supabase](https://supabase.com/) (choose **Mumbai `ap-south-1`** so children's data stays in India) or [Neon](https://neon.tech/).
2. Run [`scripts/postgres-init/01-init.sql`](../scripts/postgres-init/01-init.sql) once using the SQL editor. **Change the `lms_app` password** from the dev placeholder to a strong random password.
3. Save two connection strings:
   - `MIGRATOR_DATABASE_URL`: admin/owner role (used only for migrations & backups).
   - `DATABASE_URL`: least-privilege `lms_app` role (used by the live API so Row-Level Security applies).
4. From your laptop, run migrations once against your cloud DB:
   ```bash
   MIGRATOR_DATABASE_URL="postgres://..." npm run db:migrate
   # Optional staging demo data (do NOT seed demo passwords in production!):
   MIGRATOR_DATABASE_URL="postgres://..." SEED_ADMIN_EMAIL="you@domain" SEED_ADMIN_PASSWORD="StrongPassword!" npm run db:seed
   ```

## 2. Backend API — Render Free Web Service

1. Create a free account on [Render](https://render.com/) and connect `JosephThomas-SE/lms-project`.
2. Render automatically reads [`render.yaml`](../render.yaml).
3. In the Render dashboard **Environment** tab, set:
   - `DATABASE_URL` (your `lms_app` connection string)
   - `MIGRATOR_DATABASE_URL` (your migrator connection string)
   - `CORS_ORIGIN` (your Netlify site URL, e.g. `https://your-site.netlify.app`)
   - `COOKIE_SECURE=true`
4. Deploy and copy your live API URL (e.g. `https://sslms-api.onrender.com`).
5. Verify `https://sslms-api.onrender.com/api/v1/health/ready` returns `{"status":"ok","db":"connected"}`.

> **Note:** Render's free web service sleeps after ~15 minutes of inactivity. The first visit after idle takes ~30–50 seconds to wake up.

## 3. Frontend — Netlify Free Static Site

1. Edit [`netlify.toml`](../netlify.toml) and replace `https://YOUR-RENDER-API.onrender.com` with your real Render API URL.
2. Push to GitHub, connect the repo on [Netlify](https://www.netlify.com/), and deploy.
3. Proxying `/api/*` through Netlify keeps login cookies **first-party (`SameSite=Lax; Secure; HttpOnly`)**, preventing Safari/iOS third-party cookie blocking.

## 4. Backups

Schedule `./scripts/backup-db.sh` (e.g. weekly GitHub Action or local cron) and store the `.dump` and `.sha256` files safely offsite. Test restores quarterly with `./scripts/restore-db.sh`.
