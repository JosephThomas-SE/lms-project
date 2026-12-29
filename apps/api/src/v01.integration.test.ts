import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createPool } from './db/pool.js';
import { runMigrations } from './db/migrate.js';
import { seedDatabase } from './db/seed.js';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';

const config = loadConfig({
  ...process.env,
  NODE_ENV: 'test',
  LOG_LEVEL: 'error',
  COOKIE_SECURE: 'false',
});

let app: FastifyInstance;
let appPool: Pool;
let migratorPool: Pool;

async function loginAs(email: string, password: string): Promise<string[]> {
  const res = await request(app.server).post('/api/v1/auth/login').send({ email, password });
  expect(res.status).toBe(200);
  const cookies = res.headers['set-cookie'];
  return Array.isArray(cookies) ? cookies : cookies ? [cookies] : [];
}

beforeAll(async () => {
  await runMigrations(config.MIGRATOR_DATABASE_URL);
  await seedDatabase(config.MIGRATOR_DATABASE_URL);
  appPool = createPool(config.DATABASE_URL);
  migratorPool = createPool(config.MIGRATOR_DATABASE_URL);
  app = await buildApp(config, appPool);
  await app.ready();
});

afterAll(async () => {
  await app.close();
  await appPool.end();
  await migratorPool.end();
});

describe('v01 foundation & RBAC scope exit tests', () => {
  it('returns 200 on health live and ready', async () => {
    const live = await request(app.server).get('/api/v1/health/live');
    expect(live.status).toBe(200);
    expect(live.body.status).toBe('ok');

    const ready = await request(app.server).get('/api/v1/health/ready');
    expect(ready.status).toBe(200);
    expect(ready.body.db).toBe('connected');
  });

  it('rejects unauthenticated access to protected endpoints', async () => {
    const res = await request(app.server).get('/api/v1/churches');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('super_admin sees all hierarchy records and audit logs', async () => {
    const cookies = await loginAs(config.SEED_ADMIN_EMAIL, config.SEED_ADMIN_PASSWORD);

    const churches = await request(app.server).get('/api/v1/churches').set('Cookie', cookies);
    expect(churches.status).toBe(200);
    expect(churches.body.data.length).toBeGreaterThanOrEqual(4);

    const audit = await request(app.server).get('/api/v1/audit-logs').set('Cookie', cookies);
    expect(audit.status).toBe(200);
    expect(audit.body.data.length).toBeGreaterThan(0);
  });

  it('diocese_approver sees all churches in their diocese and is blocked from audit logs', async () => {
    const cookies = await loginAs('diocese@sslms.local', config.SEED_DEMO_PASSWORD);
    const churches = await request(app.server).get('/api/v1/churches').set('Cookie', cookies);
    expect(churches.status).toBe(200);
    expect(churches.body.data).toHaveLength(4);

    const audit = await request(app.server).get('/api/v1/audit-logs').set('Cookie', cookies);
    expect(audit.status).toBe(403);
  });

  it('forane_vicar (Pala) sees only Pala Forane churches and cannot view audit logs', async () => {
    const cookies = await loginAs('forane.pala@sslms.local', config.SEED_DEMO_PASSWORD);
    const churches = await request(app.server).get('/api/v1/churches').set('Cookie', cookies);
    expect(churches.status).toBe(200);
    const codes = churches.body.data.map((c: { code: string }) => c.code).sort();
    expect(codes).toEqual(['CH-PALA-01', 'CH-PALA-02']);

    const audit = await request(app.server).get('/api/v1/audit-logs').set('Cookie', cookies);
    expect(audit.status).toBe(403);
  });

  it('church_vicar sees only their current church (expired posting excluded)', async () => {
    const cookies = await loginAs('vicar.stmarys@sslms.local', config.SEED_DEMO_PASSWORD);
    const churches = await request(app.server).get('/api/v1/churches').set('Cookie', cookies);
    expect(churches.status).toBe(200);
    const codes = churches.body.data.map((c: { code: string }) => c.code);
    expect(codes).toEqual(['CH-PALA-02']);

    const audit = await request(app.server).get('/api/v1/audit-logs').set('Cookie', cookies);
    expect(audit.status).toBe(403);
  });

  it('librarian sees only own church and cannot list users or view audit logs', async () => {
    const cookies = await loginAs('librarian.stmarys@sslms.local', config.SEED_DEMO_PASSWORD);
    const churches = await request(app.server).get('/api/v1/churches').set('Cookie', cookies);
    expect(churches.status).toBe(200);
    expect(churches.body.data.map((c: { code: string }) => c.code)).toEqual(['CH-PALA-02']);

    const users = await request(app.server).get('/api/v1/users').set('Cookie', cookies);
    expect(users.status).toBe(403);

    const audit = await request(app.server).get('/api/v1/audit-logs').set('Cookie', cookies);
    expect(audit.status).toBe(403);
  });

  it('super_admin override requires a reason when acting outside normal diocese scope', async () => {
    const cookies = await loginAs(config.SEED_ADMIN_EMAIL, config.SEED_ADMIN_PASSWORD);
    const diocesesRes = await request(app.server).get('/api/v1/dioceses').set('Cookie', cookies);
    const dioceseId = diocesesRes.body.data[0].id as string;

    const noReason = await request(app.server)
      .post('/api/v1/foranes')
      .set('Cookie', cookies)
      .send({
        dioceseId,
        name: 'Should Fail Without Reason',
        code: 'FOR-FAIL',
        seatChurchName: 'Seat Fail',
        seatChurchCode: 'CH-FAIL',
      });
    expect(noReason.status).toBe(400);
    expect(noReason.body.error.code).toBe('OVERRIDE_REASON_REQUIRED');
  });

  it('enforces append-only audit_logs at the PostgreSQL trigger level', async () => {
    const row = await migratorPool.query<{ id: string }>(`SELECT id FROM audit_logs LIMIT 1`);
    expect(row.rows[0]).toBeDefined();
    await expect(
      migratorPool.query(`UPDATE audit_logs SET action = 'tampered' WHERE id = $1`, [
        row.rows[0]!.id,
      ]),
    ).rejects.toThrow(/append-only/);
    await expect(
      migratorPool.query(`DELETE FROM audit_logs WHERE id = $1`, [row.rows[0]!.id]),
    ).rejects.toThrow(/append-only/);
  });

  it('enforces role scope CHECK constraint at the PostgreSQL level', async () => {
    const userRes = await migratorPool.query<{ id: string }>(
      `SELECT id FROM users WHERE email = 'librarian.stmarys@sslms.local' LIMIT 1`,
    );
    await expect(
      migratorPool.query(
        `INSERT INTO role_assignments (user_id, role, diocese_id, forane_id, church_id)
         VALUES ($1, 'librarian', NULL, NULL, NULL)`,
        [userRes.rows[0]!.id],
      ),
    ).rejects.toThrow(/chk_role_scope/);
  });

  it('revokes session immediately on logout', async () => {
    const cookies = await loginAs('librarian.stmarys@sslms.local', config.SEED_DEMO_PASSWORD);
    const meBefore = await request(app.server).get('/api/v1/auth/me').set('Cookie', cookies);
    expect(meBefore.status).toBe(200);

    const logout = await request(app.server).post('/api/v1/auth/logout').set('Cookie', cookies);
    expect(logout.status).toBe(200);

    const meAfter = await request(app.server).get('/api/v1/auth/me').set('Cookie', cookies);
    expect(meAfter.status).toBe(401);
  });
});
