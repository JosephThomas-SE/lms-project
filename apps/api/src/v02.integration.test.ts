import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { runMigrations } from './db/migrate.js';
import { createPool } from './db/pool.js';
import { seedDatabase } from './db/seed.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');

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

describe('v02 catalog, Malayalam search, cross-church projection, and import/export', () => {
  let createdTitleId = '';
  let createdCopyId = '';

  it('creates a Malayalam title with initial physical copy and searches with chillaksharam variants', async () => {
    const cookies = await loginAs('vicar.stmarys@sslms.local', config.SEED_DEMO_PASSWORD);
    const uniqueCode = `V02-TEST-${Date.now()}`;

    const createRes = await request(app.server)
      .post('/api/v1/titles')
      .set('Cookie', cookies)
      .send({
        title: 'ബൈബിൾ പഠനം ടെസ്റ്റ്', // atomic ൾ
        author: 'ഡോ. തോമസ്',
        language: 'ml',
        category: 'സുവിശേഷ ഗ്രന്ഥങ്ങൾ',
        ageGroup: 'High School',
        initialCopies: [{ accessionCode: uniqueCode, condition: 'good', replacementPriceInr: 120 }],
      });
    expect(createRes.status).toBe(201);
    createdTitleId = createRes.body.data.id;
    createdCopyId = createRes.body.data.copies[0].id;

    // Search using legacy ZWJ form ള്‍ (ള് + ZWJ) — must match atomic ൾ
    const legacyLl = '\u0D33\u0D4D\u200D';
    const searchRes = await request(app.server)
      .get('/api/v1/catalog/search')
      .query({ q: `ബൈബി${legacyLl} പഠനം ടെസ്റ്റ്`, scope: 'own' })
      .set('Cookie', cookies);
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.data.some((t: { titleId: string }) => t.titleId === createdTitleId)).toBe(true);
  });

  it('other church sees availability projection ONLY in diocese search and cannot read private copy detail', async () => {
    const southCookies = await loginAs('vicar.holyfamily@sslms.local', config.SEED_DEMO_PASSWORD);

    // Own scope must NOT include St. Mary's title
    const ownRes = await request(app.server)
      .get('/api/v1/catalog/search')
      .query({ q: 'ബൈബിൾ പഠനം ടെസ്റ്റ്', scope: 'own' })
      .set('Cookie', southCookies);
    expect(ownRes.status).toBe(200);
    expect(ownRes.body.data.some((t: { titleId: string }) => t.titleId === createdTitleId)).toBe(false);

    // Direct private title fetch must fail (404 via RLS)
    const directRes = await request(app.server)
      .get(`/api/v1/titles/${createdTitleId}`)
      .set('Cookie', southCookies);
    expect(directRes.status).toBe(404);

    // Diocese search projection DOES show availability counts, with ZERO qrToken/member/loan fields
    const dioceseRes = await request(app.server)
      .get('/api/v1/catalog/search')
      .query({ q: 'ബൈബിൾ പഠനം ടെസ്റ്റ്', scope: 'diocese' })
      .set('Cookie', southCookies);
    expect(dioceseRes.status).toBe(200);
    const hit = dioceseRes.body.data.find((t: { titleId: string }) => t.titleId === createdTitleId);
    expect(hit).toBeDefined();
    expect(hit.availableCopies).toBe(1);
    expect(hit.isOwnScope).toBe(false);
    expect(hit.qrToken).toBeUndefined();
    expect(hit.memberId).toBeUndefined();
  });

  it('blocks archiving a copy while lent_local, then allows soft-delete once available', async () => {
    const cookies = await loginAs('vicar.stmarys@sslms.local', config.SEED_DEMO_PASSWORD);

    const markLent = await request(app.server)
      .patch(`/api/v1/copies/${createdCopyId}`)
      .set('Cookie', cookies)
      .send({ status: 'lent_local' });
    expect(markLent.status).toBe(200);

    const blocked = await request(app.server)
      .delete(`/api/v1/copies/${createdCopyId}`)
      .set('Cookie', cookies);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('CONFLICT_COPY_IN_USE');

    await request(app.server)
      .patch(`/api/v1/copies/${createdCopyId}`)
      .set('Cookie', cookies)
      .send({ status: 'available' });

    const archived = await request(app.server)
      .delete(`/api/v1/copies/${createdCopyId}`)
      .set('Cookie', cookies);
    expect(archived.status).toBe(200);
  });

  it('stages a CSV with row-level errors, commits only valid rows, and neutralizes formulas on export', async () => {
    const cookies = await loginAs('vicar.stmarys@sslms.local', config.SEED_DEMO_PASSWORD);
    const suffix = Date.now();
    const csvContent = [
      'accession_code,title,author,language,category,age_group,replacement_price_inr',
      `IMP-OK-${suffix},=SUM(1+1) Safe Test,Author A,en,General,All Ages,50`,
      `IMP-BAD-${suffix},,Missing Title Author,en,General,All Ages,10`,
      `IMP-PRICE-${suffix},Bad Price Book,Author B,en,General,All Ages,notanumber`,
    ].join('\n');

    const tmpFile = path.join(repoRoot, 'staging', `test-${suffix}.csv`);
    await fs.mkdir(path.dirname(tmpFile), { recursive: true });
    await fs.writeFile(tmpFile, csvContent, 'utf8');

    try {
      const uploadRes = await request(app.server)
        .post('/api/v1/imports')
        .set('Cookie', cookies)
        .attach('file', tmpFile);
      expect(uploadRes.status).toBe(201);
      expect(uploadRes.body.data.totalRows).toBe(3);
      expect(uploadRes.body.data.validRows).toBe(1);
      expect(uploadRes.body.data.errorRows).toBe(2);

      const jobId = uploadRes.body.data.id as string;
      const commitRes = await request(app.server)
        .post(`/api/v1/imports/${jobId}/commit`)
        .set('Cookie', cookies);
      expect(commitRes.status).toBe(200);
      expect(commitRes.body.data.copiesCreated).toBe(1);
      expect(commitRes.body.data.skippedErrorRows).toBe(2);

      // Re-commit must fail with 409 (idempotency guard)
      const secondCommit = await request(app.server)
        .post(`/api/v1/imports/${jobId}/commit`)
        .set('Cookie', cookies);
      expect(secondCommit.status).toBe(409);

      // Export must prefix leading '=' with single quote to prevent formula injection
      const exportRes = await request(app.server)
        .get('/api/v1/catalog/export')
        .set('Cookie', cookies);
      expect(exportRes.status).toBe(200);
      expect(exportRes.text).toContain(`"'=SUM(1+1) Safe Test"`);
    } finally {
      await fs.rm(tmpFile, { force: true });
    }
  });
});
