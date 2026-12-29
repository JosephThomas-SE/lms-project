import {
  ERROR_CODES,
  normalizeSearchText,
  uuidSchema,
} from '@sslms/shared';
import { parse as parseCsv } from 'csv-parse/sync';
import ExcelJS from 'exceljs';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { withDbContext } from '../db/pool.js';
import { writeAuditLog } from '../lib/audit.js';
import { generateOpaqueToken } from '../lib/crypto.js';
import { AppError } from '../lib/errors.js';
import { requireAuth, requireOverrideReasonIfSuperAdmin } from '../plugins/auth.js';

interface StagedImportRow {
  rowNumber: number;
  accessionCode: string;
  title: string;
  author: string;
  language: string;
  category: string;
  ageGroup: string;
  isbn: string | null;
  publisher: string | null;
  replacementPriceInr: number | null;
  sourceType: string | null;
  sourceRef: string | null;
  errors: string[];
  warnings: string[];
}

function cellStr(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'object' && 'text' in raw && typeof raw.text === 'string') {
    return raw.text.trim();
  }
  return String(raw).trim();
}

function parseRawRows(rawRecords: Record<string, unknown>[], existingCodes: Set<string>): StagedImportRow[] {
  const seenCodes = new Set<string>();
  return rawRecords.map((rec, idx) => {
    const rowNumber = idx + 2;
    const get = (...keys: string[]) => {
      for (const k of keys) {
        for (const rk of Object.keys(rec)) {
          if (rk.trim().toLowerCase() === k.toLowerCase()) {
            const v = cellStr(rec[rk]);
            if (v !== '') return v;
          }
        }
      }
      return '';
    };

    const title = get('title', 'proposed_title', 'bookname', 'book_name', 'raw_title');
    const author = get('author', 'proposed_author', 'raw_author');
    const accessionCode = get(
      'accession_code',
      'accessioncode',
      'library_number',
      'librarynumber',
      'legacy_library_number',
      'legacy_accession_no',
    );
    const language = get('language', 'lang') || 'ml';
    const category = get('category', 'genre', 'genre_category') || 'പലവക';
    const ageGroup = get('age_group', 'agegroup') || 'All Ages';
    const isbn = get('isbn') || null;
    const publisher = get('publisher') || null;
    const priceRaw = get('replacement_price_inr', 'price', 'price_inr');
    const sourceType = get('source_type') || 'bulk_import';
    const sourceRef = get('source_ref') || null;

    const errors: string[] = [];
    const warnings: string[] = [];

    if (!title) errors.push('Title is required.');
    if (!accessionCode) {
      errors.push('Accession code / library number is required.');
    } else if (existingCodes.has(accessionCode)) {
      errors.push(`Accession code "${accessionCode}" already exists in this church.`);
    } else if (seenCodes.has(accessionCode)) {
      errors.push(`Duplicate accession code "${accessionCode}" within uploaded file.`);
    } else {
      seenCodes.add(accessionCode);
    }

    let replacementPriceInr: number | null = null;
    if (priceRaw) {
      const num = Number(priceRaw.replace(/[₹,\s]/g, ''));
      if (Number.isNaN(num) || num < 0) {
        errors.push(`Invalid price "${priceRaw}".`);
      } else {
        replacementPriceInr = num;
      }
    }
    if (!author) warnings.push('Author is blank.');

    return {
      rowNumber,
      accessionCode,
      title,
      author,
      language,
      category,
      ageGroup,
      isbn,
      publisher,
      replacementPriceInr,
      sourceType,
      sourceRef,
      errors,
      warnings,
    };
  });
}

export function registerImportRoutes(app: FastifyInstance, pool: Pool): void {
  // Upload CSV/XLSX -> stage preview with row-level errors (writes nothing to titles/copies yet)
  app.post('/api/v1/imports', async (req, reply) => {
    const auth = requireAuth(req);
    const file = await req.file();
    if (!file) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Please upload a CSV or XLSX file.');
    }

    const lowerName = file.filename.toLowerCase();
    const fileType = lowerName.endsWith('.xlsx')
      ? 'xlsx'
      : lowerName.endsWith('.csv')
        ? 'csv'
        : null;
    if (!fileType) {
      throw new AppError(
        400,
        ERROR_CODES.VALIDATION_ERROR,
        'Only .csv and .xlsx files are supported.',
      );
    }

    const churchIdParam = (req.query as { churchId?: string }).churchId;
    const churchId =
      churchIdParam ?? auth.activeAssignments.find((a) => a.churchId !== null)?.churchId ?? null;
    if (!churchId) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'churchId is required.');
    }

    requireOverrideReasonIfSuperAdmin(
      auth,
      auth.effectiveScopes.churchIds.includes(churchId),
      (req.query as { reason?: string }).reason,
    );

    const buffer = await file.toBuffer();
    let rawRecords: Record<string, unknown>[] = [];

    if (fileType === 'csv') {
      const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
      rawRecords = parseCsv(text, {
        columns: true,
        skip_empty_lines: true,
        trim: true,
      }) as Record<string, unknown>[];
    } else {
      const wb = new ExcelJS.Workbook();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await wb.xlsx.load(buffer as any);
      const sheet = wb.worksheets[0];
      if (!sheet) {
        throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Excel workbook has no sheets.');
      }
      const headers: string[] = [];
      sheet.getRow(1).eachCell((cell, colNum) => {
        headers[colNum] = cellStr(cell.value);
      });
      sheet.eachRow((row, rowNum) => {
        if (rowNum === 1) return;
        const obj: Record<string, unknown> = {};
        let hasValue = false;
        headers.forEach((h, colNum) => {
          if (!h) return;
          const v = row.getCell(colNum).value;
          obj[h] = v;
          if (cellStr(v) !== '') hasValue = true;
        });
        if (hasValue) rawRecords.push(obj);
      });
    }

    const job = await withDbContext(
      pool,
      {
        userId: auth.user.id,
        isSuperAdmin: auth.effectiveScopes.isSuperAdmin,
        churchIds: auth.effectiveScopes.churchIds,
        requestId: req.id,
      },
      async (client) => {
        const existingRes = await client.query<{ accession_code: string }>(
          `SELECT accession_code FROM copies WHERE church_id = $1`,
          [churchId],
        );
        const existingCodes = new Set(existingRes.rows.map((r) => r.accession_code));
        const stagedRows = parseRawRows(rawRecords, existingCodes);
        const validRows = stagedRows.filter((r) => r.errors.length === 0).length;
        const errorRows = stagedRows.length - validRows;

        const res = await client.query(
          `INSERT INTO import_jobs
             (church_id, uploaded_by, file_name, file_type, status, total_rows, valid_rows, error_rows, staging_rows)
           VALUES ($1, $2, $3, $4, 'previewed', $5, $6, $7, $8::jsonb)
           RETURNING id, church_id AS "churchId", file_name AS "fileName", file_type AS "fileType",
                     status, total_rows AS "totalRows", valid_rows AS "validRows",
                     error_rows AS "errorRows", staging_rows AS "stagingRows", created_at AS "createdAt"`,
          [
            churchId,
            auth.user.id,
            file.filename,
            fileType,
            stagedRows.length,
            validRows,
            errorRows,
            JSON.stringify(stagedRows),
          ],
        );
        const jobRow = res.rows[0]!;
        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'import.stage',
          resourceType: 'import_job',
          resourceId: jobRow.id as string,
          churchId,
          requestId: req.id,
          diff: {
            fileName: file.filename,
            fileType,
            totalRows: stagedRows.length,
            validRows,
            errorRows,
          },
        });
        return jobRow;
      },
    );

    return reply.status(201).send({ data: job });
  });

  // Get staged import preview
  app.get('/api/v1/imports/:id', async (req, reply) => {
    const auth = requireAuth(req);
    const id = uuidSchema.parse((req.params as { id: string }).id);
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
          `SELECT id, church_id AS "churchId", file_name AS "fileName", file_type AS "fileType",
                  status, total_rows AS "totalRows", valid_rows AS "validRows",
                  error_rows AS "errorRows", staging_rows AS "stagingRows",
                  created_at AS "createdAt", committed_at AS "committedAt"
           FROM import_jobs WHERE id = $1`,
          [id],
        );
        if (!res.rows[0]) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Import job not found.');
        return res.rows[0];
      },
    );
    return reply.send({ data: row });
  });

  // Commit valid rows from staged import inside one transaction
  app.post('/api/v1/imports/:id/commit', async (req, reply) => {
    const auth = requireAuth(req);
    const id = uuidSchema.parse((req.params as { id: string }).id);

    const summary = await withDbContext(
      pool,
      {
        userId: auth.user.id,
        isSuperAdmin: auth.effectiveScopes.isSuperAdmin,
        churchIds: auth.effectiveScopes.churchIds,
        requestId: req.id,
      },
      async (client) => {
        const jobRes = await client.query<{
          id: string;
          church_id: string;
          status: string;
          staging_rows: StagedImportRow[];
        }>(`SELECT id, church_id, status, staging_rows FROM import_jobs WHERE id = $1 FOR UPDATE`, [
          id,
        ]);
        const job = jobRes.rows[0];
        if (!job) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Import job not found.');
        if (job.status !== 'previewed') {
          throw new AppError(409, ERROR_CODES.CONFLICT, `Import job is already ${job.status}.`);
        }

        const cRes = await client.query<{ diocese_id: string; forane_id: string }>(
          `SELECT diocese_id, forane_id FROM churches WHERE id = $1`,
          [job.church_id],
        );
        const church = cRes.rows[0]!;
        const validRows = job.staging_rows.filter((r) => r.errors.length === 0);

        let titlesCreated = 0;
        let copiesCreated = 0;
        const titleCache = new Map<string, string>();

        for (const r of validRows) {
          const titleNorm = normalizeSearchText(r.title);
          const authorNorm = normalizeSearchText(r.author);
          const key = `${titleNorm}::${authorNorm}`;

          let titleId = titleCache.get(key);
          if (!titleId) {
            const existingTitle = await client.query<{ id: string }>(
              `SELECT id FROM titles
               WHERE church_id = $1 AND title_normalized = $2 AND author_normalized = $3 AND archived_at IS NULL
               LIMIT 1`,
              [job.church_id, titleNorm, authorNorm],
            );
            if (existingTitle.rows[0]) {
              titleId = existingTitle.rows[0].id;
            } else {
              const insTitle = await client.query<{ id: string }>(
                `INSERT INTO titles
                   (diocese_id, forane_id, church_id, title, title_normalized, author, author_normalized, language, category, age_group, isbn, publisher)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
                 RETURNING id`,
                [
                  church.diocese_id,
                  church.forane_id,
                  job.church_id,
                  r.title,
                  titleNorm,
                  r.author,
                  authorNorm,
                  r.language,
                  r.category,
                  r.ageGroup,
                  r.isbn,
                  r.publisher,
                ],
              );
              titleId = insTitle.rows[0]!.id;
              titlesCreated += 1;
            }
            titleCache.set(key, titleId);
          }

          await client.query(
            `INSERT INTO copies
               (title_id, diocese_id, forane_id, church_id, accession_code, qr_token, replacement_price_inr, source_type, source_ref)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [
              titleId,
              church.diocese_id,
              church.forane_id,
              job.church_id,
              r.accessionCode,
              generateOpaqueToken(12),
              r.replacementPriceInr,
              r.sourceType,
              r.sourceRef,
            ],
          );
          copiesCreated += 1;
        }

        await client.query(
          `UPDATE import_jobs SET status = 'committed', committed_at = now() WHERE id = $1`,
          [id],
        );
        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'import.commit',
          resourceType: 'import_job',
          resourceId: id,
          dioceseId: church.diocese_id,
          foraneId: church.forane_id,
          churchId: job.church_id,
          requestId: req.id,
          diff: { titlesCreated, copiesCreated, skippedErrors: job.staging_rows.length - validRows.length },
        });

        return {
          status: 'committed',
          titlesCreated,
          copiesCreated,
          skippedErrorRows: job.staging_rows.length - validRows.length,
        };
      },
    );

    return reply.send({ data: summary });
  });
}
