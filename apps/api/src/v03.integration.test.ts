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

describe('v03 members, DPDP consent, QR, concurrency double-lend, and full loan cycle', () => {
  let memberA = '';
  let memberB = '';
  let copyId = '';
  let qrToken = '';
  let accessionCode = '';
  let loanId = '';

  it('creates minimal minor members and verifies parental consent', async () => {
    const cookies = await loginAs('librarian.stmarys@sslms.local', config.SEED_DEMO_PASSWORD);
    const resA = await request(app.server)
      .post('/api/v1/members')
      .set('Cookie', cookies)
      .send({ fullName: 'Anna Thomas', classLabel: 'Class 5', parentalConsentStatus: 'pending' });
    expect(resA.status).toBe(201);
    memberA = resA.body.data.id;

    const resB = await request(app.server)
      .post('/api/v1/members')
      .set('Cookie', cookies)
      .send({ fullName: 'John Paul', classLabel: 'Class 7', parentalConsentStatus: 'verified', consentReference: 'FORM-22' });
    expect(resB.status).toBe(201);
    memberB = resB.body.data.id;

    const verify = await request(app.server)
      .post(`/api/v1/members/${memberA}/consent`)
      .set('Cookie', cookies)
      .send({ status: 'verified', consentReference: 'FORM-21' });
    expect(verify.status).toBe(200);
    expect(verify.body.data.parentalConsentStatus).toBe('verified');
  });

  it('blocks other churches and diocese_approver from reading minor member PII or loans', async () => {
    const southCookies = await loginAs('vicar.holyfamily@sslms.local', config.SEED_DEMO_PASSWORD);
    const southMembers = await request(app.server).get('/api/v1/members').set('Cookie', southCookies);
    expect(southMembers.status).toBe(200);
    expect(southMembers.body.data.some((m: { id: string }) => m.id === memberA)).toBe(false);

    const dioceseCookies = await loginAs('diocese@sslms.local', config.SEED_DEMO_PASSWORD);
    const dioMembers = await request(app.server).get('/api/v1/members').set('Cookie', dioceseCookies);
    expect(dioMembers.status).toBe(403);
    const dioLoans = await request(app.server).get('/api/v1/loans').set('Cookie', dioceseCookies);
    expect(dioLoans.status).toBe(403);
  });

  it('supports QR token lookup, manual accession lookup, and printable QR sheet', async () => {
    const cookies = await loginAs('librarian.stmarys@sslms.local', config.SEED_DEMO_PASSWORD);
    accessionCode = `QR-TEST-${Date.now()}`;

    const tRes = await request(app.server)
      .post('/api/v1/titles')
      .set('Cookie', cookies)
      .send({
        title: 'Gospel Stories for Youth',
        author: 'Fr. Mathew',
        language: 'en',
        category: 'കഥകൾ, നാടകങ്ങൾ, ഫലിതങ്ങൾ',
        ageGroup: 'High School',
        initialCopies: [{ accessionCode, condition: 'good' }],
      });
    expect(tRes.status).toBe(201);
    copyId = tRes.body.data.copies[0].id;
    qrToken = tRes.body.data.copies[0].qrToken;

    const byQr = await request(app.server).get(`/api/v1/copies/by-qr/${qrToken}`).set('Cookie', cookies);
    expect(byQr.status).toBe(200);
    expect(byQr.body.data.id).toBe(copyId);

    const byAcc = await request(app.server)
      .get(`/api/v1/copies/by-accession/${accessionCode}`)
      .set('Cookie', cookies);
    expect(byAcc.status).toBe(200);
    expect(byAcc.body.data.qrToken).toBe(qrToken);

    const sheet = await request(app.server).get('/api/v1/copies/qr-sheet').set('Cookie', cookies);
    expect(sheet.status).toBe(200);
    expect(sheet.text).toContain('<svg');
    expect(sheet.text).toContain(accessionCode);
  });

  it('prevents concurrent double-lending of the same physical copy (1x 201, 1x 409)', async () => {
    const cookiesA = await loginAs('librarian.stmarys@sslms.local', config.SEED_DEMO_PASSWORD);
    const cookiesB = await loginAs('vicar.stmarys@sslms.local', config.SEED_DEMO_PASSWORD);

    const [r1, r2] = await Promise.all([
      request(app.server).post('/api/v1/loans').set('Cookie', cookiesA).send({ copyId, memberId: memberA }),
      request(app.server).post('/api/v1/loans').set('Cookie', cookiesB).send({ copyId, memberId: memberB }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);

    const winner = r1.status === 201 ? r1 : r2;
    const loser = r1.status === 409 ? r1 : r2;
    loanId = winner.body.data.id;
    expect(loser.body.error.code).toBe('CONFLICT_COPY_UNAVAILABLE');
  });

  it('blocks archiving while lent, completes return, and anonymizes member while keeping loan history', async () => {
    const cookies = await loginAs('librarian.stmarys@sslms.local', config.SEED_DEMO_PASSWORD);

    const archiveBlocked = await request(app.server)
      .delete(`/api/v1/copies/${copyId}`)
      .set('Cookie', cookies);
    expect(archiveBlocked.status).toBe(409);

    const ret = await request(app.server)
      .post(`/api/v1/loans/${loanId}/return`)
      .set('Cookie', cookies)
      .send({ condition: 'good' });
    expect(ret.status).toBe(200);
    expect(ret.body.data.copyStatus).toBe('available');

    // Identify which member borrowed the copy so we anonymize that exact member
    const loanRow = await migratorPool.query<{ member_id: string }>(
      `SELECT member_id FROM loans WHERE id = $1`,
      [loanId],
    );
    const borrowerId = loanRow.rows[0]!.member_id;

    // Librarian (lowest role) MUST be blocked from anonymizing member records
    const anonForbidden = await request(app.server)
      .post(`/api/v1/members/${borrowerId}/anonymize`)
      .set('Cookie', cookies);
    expect(anonForbidden.status).toBe(403);

    // Church vicar CAN anonymize member records
    const vicarCookies = await loginAs('vicar.stmarys@sslms.local', config.SEED_DEMO_PASSWORD);
    const anon = await request(app.server)
      .post(`/api/v1/members/${borrowerId}/anonymize`)
      .set('Cookie', vicarCookies);
    expect(anon.status).toBe(200);
    expect(anon.body.data.fullName).toBe('Anonymized Member');

    const checkMember = await migratorPool.query<{ full_name: string; consent_reference: string | null }>(
      `SELECT full_name, consent_reference FROM members WHERE id = $1`,
      [borrowerId],
    );
    expect(checkMember.rows[0]?.full_name).toBe('Anonymized Member');
    expect(checkMember.rows[0]?.consent_reference).toBeNull();

    // Aggregate loan record still exists
    const loanCount = await migratorPool.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM loans WHERE id = $1`,
      [loanId],
    );
    expect(loanCount.rows[0]?.cnt).toBe('1');
  });
});
