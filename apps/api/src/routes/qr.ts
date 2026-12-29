import { ERROR_CODES } from '@sslms/shared';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import QRCode from 'qrcode';
import { withDbContext } from '../db/pool.js';
import { writeAuditLog } from '../lib/audit.js';
import { AppError } from '../lib/errors.js';
import { requireAuth } from '../plugins/auth.js';

function escapeHtml(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function registerQrRoutes(app: FastifyInstance, pool: Pool): void {
  const lookupSql = `
    SELECT cp.id, cp.title_id AS "titleId", t.title AS "bookTitle", t.author AS "bookAuthor",
           cp.accession_code AS "accessionCode", cp.qr_token AS "qrToken",
           cp.condition, cp.status, cp.church_id AS "churchId",
           al.id AS "activeLoanId", al.member_id AS "borrowerId",
           al.member_name AS "borrowerName", al.class_label AS "borrowerClass",
           al.due_at AS "dueAt"
    FROM copies cp
    JOIN titles t ON t.id = cp.title_id
    LEFT JOIN LATERAL (
      SELECT l.id, l.member_id, m.full_name AS member_name, m.class_label, l.due_at
      FROM loans l
      JOIN members m ON m.id = l.member_id
      WHERE l.copy_id = cp.id AND l.status IN ('active', 'overdue')
      LIMIT 1
    ) al ON true
    WHERE cp.archived_at IS NULL
  `;

  // Fast QR token lookup for ≤3-tap mobile lend/return
  app.get('/api/v1/copies/by-qr/:qrToken', async (req, reply) => {
    const auth = requireAuth(req);
    const qrToken = (req.params as { qrToken: string }).qrToken.trim();
    if (!qrToken) throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'QR token required.');

    const row = await withDbContext(
      pool,
      {
        userId: auth.user.id,
        isSuperAdmin: auth.effectiveScopes.isSuperAdmin,
        churchIds: auth.effectiveScopes.churchIds,
        requestId: req.id,
      },
      async (client) => {
        const res = await client.query(`${lookupSql} AND cp.qr_token = $1 LIMIT 1`, [qrToken]);
        const found = res.rows[0] ?? null;
        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'qr.lookup',
          resourceType: 'copy',
          resourceId: found ? (found.id as string) : null,
          requestId: req.id,
          diff: { mode: 'qr', found: !!found },
        });
        return found;
      },
    );
    if (!row) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Copy not found in your church.');
    return reply.send({ data: row });
  });

  // Manual accession-code fallback lookup
  app.get('/api/v1/copies/by-accession/:code', async (req, reply) => {
    const auth = requireAuth(req);
    const code = decodeURIComponent((req.params as { code: string }).code).trim();
    if (!code) throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Accession code required.');

    const row = await withDbContext(
      pool,
      {
        userId: auth.user.id,
        isSuperAdmin: auth.effectiveScopes.isSuperAdmin,
        churchIds: auth.effectiveScopes.churchIds,
        requestId: req.id,
      },
      async (client) => {
        const res = await client.query(
          `${lookupSql} AND upper(cp.accession_code) = upper($1) LIMIT 1`,
          [code],
        );
        const found = res.rows[0] ?? null;
        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'qr.lookup',
          resourceType: 'copy',
          resourceId: found ? (found.id as string) : null,
          requestId: req.id,
          diff: { mode: 'accession', code, found: !!found },
        });
        return found;
      },
    );
    if (!row) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Copy not found in your church.');
    return reply.send({ data: row });
  });

  // Printable HTML sheet of QR labels for own-church copies
  app.get('/api/v1/copies/qr-sheet', async (req, reply) => {
    const auth = requireAuth(req);
    const rows = await withDbContext(
      pool,
      {
        userId: auth.user.id,
        isSuperAdmin: auth.effectiveScopes.isSuperAdmin,
        churchIds: auth.effectiveScopes.churchIds,
        requestId: req.id,
      },
      async (client) => {
        const res = await client.query<{
          accession_code: string;
          qr_token: string;
          title: string;
          church_name: string;
        }>(
          `SELECT cp.accession_code, cp.qr_token, t.title, c.name AS church_name
           FROM copies cp
           JOIN titles t ON t.id = cp.title_id
           JOIN churches c ON c.id = cp.church_id
           WHERE cp.archived_at IS NULL AND cp.status <> 'archived'
           ORDER BY cp.accession_code ASC
           LIMIT 100`,
        );
        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'qr.sheet_export',
          resourceType: 'copy',
          requestId: req.id,
          diff: { labelCount: res.rows.length },
        });
        return res.rows;
      },
    );

    const cards = await Promise.all(
      rows.map(async (r) => {
        const svg = await QRCode.toString(r.qr_token, { type: 'svg', margin: 1, width: 120 });
        return `<div class="label">${svg}<div class="code">${escapeHtml(r.accession_code)}</div><div class="title">${escapeHtml(r.title)}</div><div class="church">${escapeHtml(r.church_name)}</div></div>`;
      }),
    );

    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>SSLMS QR Labels</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 16px; background: #fff; color: #1f2421; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 12px; }
    .label { border: 1px dashed #bbb; border-radius: 8px; padding: 10px; text-align: center; page-break-inside: avoid; }
    .label svg { width: 110px; height: 110px; }
    .code { font-family: monospace; font-weight: 700; font-size: 13px; margin-top: 4px; }
    .title { font-size: 11px; margin-top: 2px; }
    .church { font-size: 10px; color: #666; }
    @media print { button { display: none; } }
  </style>
</head>
<body>
  <button onclick="window.print()" style="margin-bottom:12px;padding:8px 16px;">Print Labels</button>
  <div class="grid">${cards.join('')}</div>
</body>
</html>`;

    return reply.type('text/html; charset=utf-8').send(html);
  });
}
