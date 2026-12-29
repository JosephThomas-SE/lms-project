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

describe('v06 dashboards, scoped reports, and self-scoped in-app notifications', () => {
  it('reports summary returns scoped aggregates and never leaks local minor PII to diocese_approver', async () => {
    const dioCookies = await loginAs('diocese@sslms.local', config.SEED_DEMO_PASSWORD);
    const res = await request(app.server).get('/api/v1/reports/summary').set('Cookie', dioCookies);
    expect(res.status).toBe(200);
    expect(res.body.data.overdueList).toEqual([]);
    expect(res.body.data.loansByClass).toEqual([]);
    expect(res.body.data.mostReadBooks).toEqual([]);
    expect(Array.isArray(res.body.data.interChurchTraffic)).toBe(true);

    const exportRes = await request(app.server).get('/api/v1/reports/export').set('Cookie', dioCookies);
    expect(exportRes.status).toBe(200);
    expect(exportRes.text).toContain('request_type,status,count');
  });

  it('delivers self-scoped in-app notifications on request transition and allows mark-read', async () => {
    const stMarysCookies = await loginAs('vicar.stmarys@sslms.local', config.SEED_DEMO_PASSWORD);
    const seatCookies = await loginAs('forane.pala@sslms.local', config.SEED_DEMO_PASSWORD);
    const otherCookies = await loginAs('vicar.holyfamily@sslms.local', config.SEED_DEMO_PASSWORD);

    // Seed title in seat church
    const tRes = await request(app.server)
      .post('/api/v1/titles')
      .set('Cookie', seatCookies)
      .send({
        title: 'Notification Test Book',
        author: 'Fr. Test',
        language: 'ml',
        category: 'പലവക',
        ageGroup: 'All Ages',
        initialCopies: [{ accessionCode: `NOTIF-${Date.now()}`, condition: 'good' }],
      });
    expect(tRes.status).toBe(201);
    const titleId = tRes.body.data.id as string;

    // Request & reject -> generates in-app notification for St. Mary's vicar
    const reqRes = await request(app.server)
      .post('/api/v1/requests')
      .set('Cookie', stMarysCookies)
      .send({ requestedTitleId: titleId });
    expect(reqRes.status).toBe(201);
    const reqId = reqRes.body.data.id as string;

    const rejRes = await request(app.server)
      .post(`/api/v1/requests/${reqId}/transition`)
      .set('Cookie', seatCookies)
      .send({ toStatus: 'rejected', reason: 'Temporarily reserved for festival' });
    expect(rejRes.status).toBe(200);

    // St. Mary's vicar sees the notification
    const listRes = await request(app.server).get('/api/v1/notifications').set('Cookie', stMarysCookies);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.length).toBeGreaterThan(0);
    const notifId = listRes.body.data[0].id as string;

    // Other church vicar CANNOT mark someone else's notification read
    const otherMark = await request(app.server)
      .post(`/api/v1/notifications/${notifId}/read`)
      .set('Cookie', otherCookies);
    expect(otherMark.status).toBe(404);

    // Recipient marks it read
    const markRes = await request(app.server)
      .post(`/api/v1/notifications/${notifId}/read`)
      .set('Cookie', stMarysCookies);
    expect(markRes.status).toBe(200);
    expect(markRes.body.data.readAt).toBeTruthy();
  });
});
