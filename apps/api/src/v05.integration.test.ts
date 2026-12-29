import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { runMigrations } from './db/migrate.js';
import { createPool, withDbContext } from './db/pool.js';
import { seedDatabase } from './db/seed.js';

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

describe('v05 cross-Forane requests, self-approval block, diocese regulation, and super_admin-only audit logs', () => {
  let ekmTitleId = '';
  let ekmCopyId = '';

  it('seeds a book in Holy Family Church (Ernakulam Forane, CH-EKM-02)', async () => {
    const ekmCookies = await loginAs('vicar.holyfamily@sslms.local', config.SEED_DEMO_PASSWORD);
    const res = await request(app.server)
      .post('/api/v1/titles')
      .set('Cookie', ekmCookies)
      .send({
        title: 'Cross-Forane Study Book',
        author: 'Dr. Paul',
        language: 'en',
        category: 'റഫറൻസ് ഗ്രന്ഥങ്ങൾ',
        ageGroup: 'All Ages',
        initialCopies: [{ accessionCode: `CF-${Date.now()}`, condition: 'good' }],
      });
    expect(res.status).toBe(201);
    ekmTitleId = res.body.data.id;
    ekmCopyId = res.body.data.copies[0].id;
  });

  it('runs complete cross_forane lifecycle: req -> Forane raises -> Diocese approves -> owner confirms & dispatches -> return', async () => {
    const stMarysCookies = await loginAs('vicar.stmarys@sslms.local', config.SEED_DEMO_PASSWORD);
    const palaForaneCookies = await loginAs('forane.pala@sslms.local', config.SEED_DEMO_PASSWORD);
    const ekmForaneCookies = await loginAs('forane.ekm@sslms.local', config.SEED_DEMO_PASSWORD);
    const dioCookies = await loginAs('diocese@sslms.local', config.SEED_DEMO_PASSWORD);
    const ekmOwnerCookies = await loginAs('vicar.holyfamily@sslms.local', config.SEED_DEMO_PASSWORD);

    // 1. St. Mary's (Pala Forane) requests book from Holy Family (Ernakulam Forane)
    const createRes = await request(app.server)
      .post('/api/v1/requests')
      .set('Cookie', stMarysCookies)
      .send({ requestedTitleId: ekmTitleId, reason: 'Cross-forane seminar' });
    expect(createRes.status).toBe(201);
    expect(createRes.body.data.requestType).toBe('cross_forane');
    expect(createRes.body.data.status).toBe('pending_forane_endorsement');
    const reqId = createRes.body.data.id as string;

    // 2. Out-of-scope Ernakulam Forane vicar CANNOT raise Pala's request
    const wrongForane = await request(app.server)
      .post(`/api/v1/requests/${reqId}/transition`)
      .set('Cookie', ekmForaneCookies)
      .send({ toStatus: 'pending_diocese_approval' });
    expect(wrongForane.status).toBe(403);

    // 3. Pala Forane vicar raises request to Diocese
    const raise = await request(app.server)
      .post(`/api/v1/requests/${reqId}/transition`)
      .set('Cookie', palaForaneCookies)
      .send({ toStatus: 'pending_diocese_approval', reason: 'Endorsed by Pala Forane' });
    expect(raise.status).toBe(200);
    expect(raise.body.data.status).toBe('pending_diocese_approval');

    // 4. Diocese approver approves
    const approve = await request(app.server)
      .post(`/api/v1/requests/${reqId}/transition`)
      .set('Cookie', dioCookies)
      .send({ toStatus: 'approved', reason: 'Diocese approved' });
    expect(approve.status).toBe(200);

    // 5. Owner cannot dispatch BEFORE confirming physical copy
    const earlyDispatch = await request(app.server)
      .post(`/api/v1/requests/${reqId}/transition`)
      .set('Cookie', ekmOwnerCookies)
      .send({ toStatus: 'dispatched' });
    expect(earlyDispatch.status).toBe(409);

    // 6. Owner confirms copy -> dispatches -> requester receives -> return dispatched -> owner confirms return
    const confirm = await request(app.server)
      .post(`/api/v1/requests/${reqId}/transition`)
      .set('Cookie', ekmOwnerCookies)
      .send({ toStatus: 'owner_confirmed', copyId: ekmCopyId });
    expect(confirm.status).toBe(200);

    const dispatch = await request(app.server)
      .post(`/api/v1/requests/${reqId}/transition`)
      .set('Cookie', ekmOwnerCookies)
      .send({ toStatus: 'dispatched' });
    expect(dispatch.status).toBe(200);

    const receive = await request(app.server)
      .post(`/api/v1/requests/${reqId}/transition`)
      .set('Cookie', stMarysCookies)
      .send({ toStatus: 'received' });
    expect(receive.status).toBe(200);

    const retDisp = await request(app.server)
      .post(`/api/v1/requests/${reqId}/transition`)
      .set('Cookie', stMarysCookies)
      .send({ toStatus: 'return_dispatched' });
    expect(retDisp.status).toBe(200);

    const retConf = await request(app.server)
      .post(`/api/v1/requests/${reqId}/transition`)
      .set('Cookie', ekmOwnerCookies)
      .send({ toStatus: 'returned' });
    expect(retConf.status).toBe(200);

    const cp = await migratorPool.query<{ status: string }>(`SELECT status FROM copies WHERE id = $1`, [
      ekmCopyId,
    ]);
    expect(cp.rows[0]?.status).toBe('available');
  });

  it('refuses self-approval when a Forane vicar raises a request for their own seat church', async () => {
    const palaForaneCookies = await loginAs('forane.pala@sslms.local', config.SEED_DEMO_PASSWORD);
    const dioCookies = await loginAs('diocese@sslms.local', config.SEED_DEMO_PASSWORD);

    // Pala Forane vicar creates cross-forane request for their own seat church (CH-PALA-01)
    const createRes = await request(app.server)
      .post('/api/v1/requests')
      .set('Cookie', palaForaneCookies)
      .send({ requestedTitleId: ekmTitleId, reason: 'Seat church needs this book' });
    expect(createRes.status).toBe(201);
    const reqId = createRes.body.data.id as string;

    // Self-approval / self-endorsement MUST be refused
    const selfRaise = await request(app.server)
      .post(`/api/v1/requests/${reqId}/transition`)
      .set('Cookie', palaForaneCookies)
      .send({ toStatus: 'pending_diocese_approval' });
    expect(selfRaise.status).toBe(403);
    expect(selfRaise.body.error.code).toBe('FORBIDDEN_SELF_APPROVAL');

    // Diocese approver CAN escalate & decide
    const dioRaise = await request(app.server)
      .post(`/api/v1/requests/${reqId}/transition`)
      .set('Cookie', dioCookies)
      .send({ toStatus: 'pending_diocese_approval', reason: 'Seat church escalated' });
    expect(dioRaise.status).toBe(200);
  });

  it('allows diocese_approver to regulate (suspend & reactivate) churches in their diocese', async () => {
    const dioCookies = await loginAs('diocese@sslms.local', config.SEED_DEMO_PASSWORD);
    const listRes = await request(app.server).get('/api/v1/churches').set('Cookie', dioCookies);
    const target = listRes.body.data.find((c: { code: string }) => c.code === 'CH-EKM-02');
    expect(target).toBeDefined();

    const suspend = await request(app.server)
      .patch(`/api/v1/churches/${target.id}`)
      .set('Cookie', dioCookies)
      .send({ isActive: false, reason: 'Temporary audit pause' });
    expect(suspend.status).toBe(200);
    expect(suspend.body.data.isActive).toBe(false);

    const reactivate = await request(app.server)
      .patch(`/api/v1/churches/${target.id}`)
      .set('Cookie', dioCookies)
      .send({ isActive: true, reason: 'Resumed operations' });
    expect(reactivate.status).toBe(200);
    expect(reactivate.body.data.isActive).toBe(true);
  });

  it('enforces audit_logs accessible strictly to super_admin ONLY at BOTH API and Postgres RLS layers', async () => {
    const rolesToBlock = [
      'diocese@sslms.local',
      'forane.pala@sslms.local',
      'vicar.stmarys@sslms.local',
      'librarian.stmarys@sslms.local',
    ];
    for (const email of rolesToBlock) {
      const cookies = await loginAs(email, config.SEED_DEMO_PASSWORD);
      const res = await request(app.server).get('/api/v1/audit-logs').set('Cookie', cookies);
      expect(res.status, `Expected 403 for ${email}`).toBe(403);
    }

    // Super admin CAN read audit logs
    const adminCookies = await loginAs(config.SEED_ADMIN_EMAIL, config.SEED_ADMIN_PASSWORD);
    const adminRes = await request(app.server).get('/api/v1/audit-logs').set('Cookie', adminCookies);
    expect(adminRes.status).toBe(200);
    expect(adminRes.body.data.length).toBeGreaterThan(0);

    // Direct Postgres RLS check under lms_app with diocese_approver context -> 0 rows!
    const dioRow = await migratorPool.query<{ id: string }>(`SELECT id FROM dioceses LIMIT 1`);
    const rlsRows = await withDbContext(
      appPool,
      { isSuperAdmin: false, dioceseIds: [dioRow.rows[0]!.id] },
      async (client) => {
        const res = await client.query(`SELECT id FROM audit_logs LIMIT 10`);
        return res.rows;
      },
    );
    expect(rlsRows).toHaveLength(0);
  });
});
