import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { runMigrations } from './db/migrate.js';
import { createPool } from './db/pool.js';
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

describe('v04 same-Forane requests, state machine, seat escalation, append-only events, and audit logs', () => {
  let seatTitleId = '';
  let seatCopyId = '';
  let reqId = '';

  it('seeds a book in the Pala Forane seat church (CH-PALA-01)', async () => {
    const foraneCookies = await loginAs('forane.pala@sslms.local', config.SEED_DEMO_PASSWORD);
    const code = `SEAT-${Date.now()}`;
    const res = await request(app.server)
      .post('/api/v1/titles')
      .set('Cookie', foraneCookies)
      .send({
        title: 'Forane Seat Book',
        author: 'Fr. Jose',
        language: 'en',
        category: 'റഫറൻസ് ഗ്രന്ഥങ്ങൾ',
        ageGroup: 'All Ages',
        initialCopies: [{ accessionCode: code, condition: 'good' }],
      });
    expect(res.status).toBe(201);
    seatTitleId = res.body.data.id;
    seatCopyId = res.body.data.copies[0].id;
  });

  it('blocks librarian (lowest role) from creating inter-church requests', async () => {
    const libCookies = await loginAs('librarian.stmarys@sslms.local', config.SEED_DEMO_PASSWORD);
    const res = await request(app.server)
      .post('/api/v1/requests')
      .set('Cookie', libCookies)
      .send({ requestedTitleId: seatTitleId });
    expect(res.status).toBe(403);
  });

  it('runs full same_forane lifecycle with seat-church escalation to diocese_approver', async () => {
    const stMarysCookies = await loginAs('vicar.stmarys@sslms.local', config.SEED_DEMO_PASSWORD);
    const seatCookies = await loginAs('forane.pala@sslms.local', config.SEED_DEMO_PASSWORD);
    const dioCookies = await loginAs('diocese@sslms.local', config.SEED_DEMO_PASSWORD);

    // 1. Create same_forane request
    const createRes = await request(app.server)
      .post('/api/v1/requests')
      .set('Cookie', stMarysCookies)
      .send({ requestedTitleId: seatTitleId, reason: 'Needed for catechism class' });
    expect(createRes.status).toBe(201);
    expect(createRes.body.data.requestType).toBe('same_forane');
    expect(createRes.body.data.status).toBe('requested');
    reqId = createRes.body.data.id;

    // 2. Invalid jump (requested -> dispatched) must fail
    const badJump = await request(app.server)
      .post(`/api/v1/requests/${reqId}/transition`)
      .set('Cookie', seatCookies)
      .send({ toStatus: 'dispatched' });
    expect(badJump.status).toBe(409);
    expect(badJump.body.error.code).toBe('INVALID_STATE_TRANSITION');

    // 3. Owner confirms copy -> reserves copy & auto-escalates to pending_diocese_approval (seat church!)
    const confirm = await request(app.server)
      .post(`/api/v1/requests/${reqId}/transition`)
      .set('Cookie', seatCookies)
      .send({ toStatus: 'owner_confirmed', copyId: seatCopyId });
    expect(confirm.status).toBe(200);
    expect(confirm.body.data.status).toBe('pending_diocese_approval');

    // 4. Diocese approver approves
    const approve = await request(app.server)
      .post(`/api/v1/requests/${reqId}/transition`)
      .set('Cookie', dioCookies)
      .send({ toStatus: 'approved', reason: 'Approved for parish use' });
    expect(approve.status).toBe(200);

    // 5. Owner dispatches -> Requester receives -> Return dispatched -> Owner confirms return
    const dispatch = await request(app.server)
      .post(`/api/v1/requests/${reqId}/transition`)
      .set('Cookie', seatCookies)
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
      .set('Cookie', seatCookies)
      .send({ toStatus: 'returned' });
    expect(retConf.status).toBe(200);

    // Verify copy is back to available
    const cpRow = await migratorPool.query<{ status: string }>(
      `SELECT status FROM copies WHERE id = $1`,
      [seatCopyId],
    );
    expect(cpRow.rows[0]?.status).toBe('available');
  });

  it('requires a reason on rejection and enforces append-only request_events', async () => {
    const stMarysCookies = await loginAs('vicar.stmarys@sslms.local', config.SEED_DEMO_PASSWORD);
    const seatCookies = await loginAs('forane.pala@sslms.local', config.SEED_DEMO_PASSWORD);

    const createRes = await request(app.server)
      .post('/api/v1/requests')
      .set('Cookie', stMarysCookies)
      .send({ requestedTitleId: seatTitleId });
    expect(createRes.status).toBe(201);
    const rejReqId = createRes.body.data.id as string;

    // Missing reason -> 400
    const noReason = await request(app.server)
      .post(`/api/v1/requests/${rejReqId}/transition`)
      .set('Cookie', seatCookies)
      .send({ toStatus: 'rejected' });
    expect(noReason.status).toBe(400);

    // With reason -> 200
    const withReason = await request(app.server)
      .post(`/api/v1/requests/${rejReqId}/transition`)
      .set('Cookie', seatCookies)
      .send({ toStatus: 'rejected', reason: 'Copy needed for exam week' });
    expect(withReason.status).toBe(200);

    // Append-only trigger on request_events
    const evRow = await migratorPool.query<{ id: string }>(
      `SELECT id FROM request_events WHERE request_id = $1 LIMIT 1`,
      [reqId],
    );
    await expect(
      migratorPool.query(`UPDATE request_events SET reason = 'hacked' WHERE id = $1`, [
        evRow.rows[0]!.id,
      ]),
    ).rejects.toThrow(/append-only/);
    await expect(
      migratorPool.query(`DELETE FROM request_events WHERE id = $1`, [evRow.rows[0]!.id]),
    ).rejects.toThrow(/append-only/);
  });

  it('records both domain actions and global HTTP requests in audit_logs', async () => {
    // Trigger a failed login audit row
    await request(app.server)
      .post('/api/v1/auth/login')
      .send({ email: 'nonexistent@sslms.local', password: 'wrongpassword' });

    const actions = await migratorPool.query<{ action: string }>(
      `SELECT DISTINCT action FROM audit_logs`,
    );
    const actionSet = new Set(actions.rows.map((r) => r.action));
    expect(actionSet.has('auth.login_failed')).toBe(true);
    expect(actionSet.has('request.create')).toBe(true);
    expect(actionSet.has('http.post')).toBe(true);
    expect(actionSet.has('http.get')).toBe(true);
  });
});
