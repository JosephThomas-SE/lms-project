import {
  catalogSearchQuerySchema,
  createCopySchema,
  createTitleSchema,
  ERROR_CODES,
  normalizeSearchText,
  sanitizeSpreadsheetCell,
  updateCopySchema,
  updateTitleSchema,
  uuidSchema,
} from '@sslms/shared';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { withDbContext } from '../db/pool.js';
import { writeAuditLog } from '../lib/audit.js';
import { generateOpaqueToken } from '../lib/crypto.js';
import { AppError } from '../lib/errors.js';
import { requireAuth, requireOverrideReasonIfSuperAdmin } from '../plugins/auth.js';

function getPrimaryChurchScope(auth: ReturnType<typeof requireAuth>): {
  churchId: string | null;
  foraneId: string | null;
  dioceseId: string | null;
} {
  const firstChurch = auth.activeAssignments.find((a) => a.churchId !== null);
  const firstForane = auth.activeAssignments.find((a) => a.foraneId !== null);
  const firstDiocese = auth.activeAssignments.find((a) => a.dioceseId !== null);
  return {
    churchId: firstChurch?.churchId ?? null,
    foraneId: firstForane?.foraneId ?? firstChurch?.foraneId ?? null,
    dioceseId: firstDiocese?.dioceseId ?? firstForane?.dioceseId ?? firstChurch?.dioceseId ?? null,
  };
}

export function registerCatalogRoutes(app: FastifyInstance, pool: Pool): void {
  // Search across Own Church -> Forane -> Diocese (availability projection only for other churches)
  app.get('/api/v1/catalog/search', async (req, reply) => {
    const auth = requireAuth(req);
    const parsed = catalogSearchQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Invalid search parameters.', parsed.error.flatten());
    }

    const { q, scope, language, category, ageGroup, availableOnly, limit } = parsed.data;
    const qNorm = normalizeSearchText(q ?? '');
    const primary = getPrimaryChurchScope(auth);

    const rows = await withDbContext(
      pool,
      {
        userId: auth.user.id,
        isSuperAdmin: auth.effectiveScopes.isSuperAdmin,
        dioceseIds: auth.effectiveScopes.dioceseApproverIds,
        foraneIds: auth.effectiveScopes.foraneVicarIds,
        churchIds: auth.effectiveScopes.churchIds,
        requestId: req.id,
      },
      async (client) => {
        if (scope === 'own') {
          const res = await client.query(
            `SELECT t.id AS "titleId", t.title, t.author, t.language, t.category,
                    t.age_group AS "ageGroup", t.isbn, t.publisher,
                    t.diocese_id AS "dioceseId", t.forane_id AS "foraneId", f.name AS "foraneName",
                    t.church_id AS "churchId", c.name AS "churchName",
                    COUNT(cp.id)::int AS "totalCopies",
                    COUNT(cp.id) FILTER (WHERE cp.status = 'available')::int AS "availableCopies",
                    true AS "isOwnScope"
             FROM titles t
             JOIN foranes f ON f.id = t.forane_id
             JOIN churches c ON c.id = t.church_id
             LEFT JOIN copies cp ON cp.title_id = t.id AND cp.archived_at IS NULL AND cp.status <> 'archived'
             WHERE t.archived_at IS NULL
               AND ($1 = '' OR t.title_normalized LIKE '%' || $1 || '%' OR t.author_normalized LIKE '%' || $1 || '%')
               AND ($2 = '' OR t.language = $2)
               AND ($3 = '' OR t.category = $3)
               AND ($4 = '' OR t.age_group = $4)
             GROUP BY t.id, f.name, c.name
             HAVING (NOT $5::boolean) OR COUNT(cp.id) FILTER (WHERE cp.status = 'available') > 0
             ORDER BY "availableCopies" DESC, t.title ASC
             LIMIT $6`,
            [qNorm, language ?? '', category ?? '', ageGroup ?? '', availableOnly, limit],
          );
          return res.rows;
        }

        // Cross-church search uses SECURITY DEFINER projection (never exposes borrower/member/QR info)
        const targetDioceseId = primary.dioceseId;
        if (!targetDioceseId) {
          if (auth.effectiveScopes.isSuperAdmin) {
            const dRes = await client.query<{ id: string }>(`SELECT id FROM dioceses LIMIT 1`);
            if (!dRes.rows[0]) return [];
            const res = await client.query(
              `SELECT title_id AS "titleId", title, author, language, category,
                      age_group AS "ageGroup", isbn, publisher,
                      diocese_id AS "dioceseId", forane_id AS "foraneId", forane_name AS "foraneName",
                      church_id AS "churchId", church_name AS "churchName",
                      total_copies::int AS "totalCopies", available_copies::int AS "availableCopies",
                      false AS "isOwnScope"
               FROM fn_cross_church_availability($1, $2, $3, $4, $5, $6, $7, $8)`,
              [
                dRes.rows[0].id,
                null,
                qNorm,
                language ?? '',
                category ?? '',
                ageGroup ?? '',
                availableOnly,
                limit,
              ],
            );
            return res.rows;
          }
          return [];
        }

        const foraneFilter = scope === 'forane' ? primary.foraneId : null;
        const res = await client.query(
          `SELECT title_id AS "titleId", title, author, language, category,
                  age_group AS "ageGroup", isbn, publisher,
                  diocese_id AS "dioceseId", forane_id AS "foraneId", forane_name AS "foraneName",
                  church_id AS "churchId", church_name AS "churchName",
                  total_copies::int AS "totalCopies", available_copies::int AS "availableCopies",
                  (church_id = ANY($9::uuid[])) AS "isOwnScope"
           FROM fn_cross_church_availability($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            targetDioceseId,
            foraneFilter,
            qNorm,
            language ?? '',
            category ?? '',
            ageGroup ?? '',
            availableOnly,
            limit,
            auth.effectiveScopes.churchIds,
          ],
        );
        return res.rows;
      },
    );

    return reply.send({ data: rows });
  });

  // Get single title with its physical copies (own scope only)
  app.get('/api/v1/titles/:id', async (req, reply) => {
    const auth = requireAuth(req);
    const id = uuidSchema.parse((req.params as { id: string }).id);

    const data = await withDbContext(
      pool,
      {
        userId: auth.user.id,
        isSuperAdmin: auth.effectiveScopes.isSuperAdmin,
        dioceseIds: auth.effectiveScopes.dioceseApproverIds,
        foraneIds: auth.effectiveScopes.foraneVicarIds,
        churchIds: auth.effectiveScopes.churchIds,
        requestId: req.id,
      },
      async (client) => {
        const titleRes = await client.query(
          `SELECT t.id, t.title, t.author, t.language, t.category, t.age_group AS "ageGroup",
                  t.isbn, t.publisher, t.cover_url AS "coverUrl",
                  t.diocese_id AS "dioceseId", t.forane_id AS "foraneId",
                  t.church_id AS "churchId", c.name AS "churchName",
                  t.archived_at AS "archivedAt", t.created_at AS "createdAt"
           FROM titles t
           JOIN churches c ON c.id = t.church_id
           WHERE t.id = $1`,
          [id],
        );
        const title = titleRes.rows[0];
        if (!title) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Title not found in your scope.');

        const copiesRes = await client.query(
          `SELECT id, accession_code AS "accessionCode", qr_token AS "qrToken",
                  condition, status,
                  replacement_price_inr::float AS "replacementPriceInr",
                  source_type AS "sourceType", source_ref AS "sourceRef",
                  legacy_meta AS "legacyMeta", archived_at AS "archivedAt",
                  created_at AS "createdAt"
           FROM copies
           WHERE title_id = $1 AND archived_at IS NULL
           ORDER BY accession_code ASC`,
          [id],
        );
        return { ...title, copies: copiesRes.rows };
      },
    );
    return reply.send({ data });
  });

  // Create title (+ optional initial copies)
  app.post('/api/v1/titles', async (req, reply) => {
    const auth = requireAuth(req);
    const parsed = createTitleSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Invalid title data.', parsed.error.flatten());
    }

    const targetChurchId = parsed.data.churchId ?? getPrimaryChurchScope(auth).churchId;
    if (!targetChurchId) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'churchId is required.');
    }

    const hasNormalAccess = auth.effectiveScopes.churchIds.includes(targetChurchId);
    const isOverride = requireOverrideReasonIfSuperAdmin(
      auth,
      hasNormalAccess,
      (req.body as { reason?: string })?.reason,
    );

    const created = await withDbContext(
      pool,
      {
        userId: auth.user.id,
        isSuperAdmin: auth.effectiveScopes.isSuperAdmin,
        churchIds: auth.effectiveScopes.churchIds,
        requestId: req.id,
      },
      async (client) => {
        const cRes = await client.query<{ diocese_id: string; forane_id: string }>(
          `SELECT diocese_id, forane_id FROM churches WHERE id = $1`,
          [targetChurchId],
        );
        const church = cRes.rows[0];
        if (!church) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Church not found.');

        const tRes = await client.query(
          `INSERT INTO titles
             (diocese_id, forane_id, church_id, title, title_normalized, author, author_normalized, language, category, age_group, isbn, publisher, cover_url)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
           RETURNING id, title, author, language, category, age_group AS "ageGroup", isbn, publisher, church_id AS "churchId"`,
          [
            church.diocese_id,
            church.forane_id,
            targetChurchId,
            parsed.data.title,
            normalizeSearchText(parsed.data.title),
            parsed.data.author,
            normalizeSearchText(parsed.data.author),
            parsed.data.language,
            parsed.data.category,
            parsed.data.ageGroup,
            parsed.data.isbn ?? null,
            parsed.data.publisher ?? null,
            parsed.data.coverUrl ?? null,
          ],
        );
        const titleRow = tRes.rows[0]!;

        const createdCopies = [];
        for (const cp of parsed.data.initialCopies ?? []) {
          const cpRes = await client.query(
            `INSERT INTO copies
               (title_id, diocese_id, forane_id, church_id, accession_code, qr_token, condition, replacement_price_inr)
             VALUES ($1, $2, $3, $4, $5, $6, $7::copy_condition, $8)
             RETURNING id, accession_code AS "accessionCode", qr_token AS "qrToken", condition, status, replacement_price_inr::float AS "replacementPriceInr"`,
            [
              titleRow.id,
              church.diocese_id,
              church.forane_id,
              targetChurchId,
              cp.accessionCode,
              generateOpaqueToken(12),
              cp.condition,
              cp.replacementPriceInr ?? null,
            ],
          );
          createdCopies.push(cpRes.rows[0]);
        }

        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'title.create',
          resourceType: 'title',
          resourceId: titleRow.id as string,
          dioceseId: church.diocese_id,
          foraneId: church.forane_id,
          churchId: targetChurchId,
          isOverride,
          reason: (req.body as { reason?: string })?.reason ?? null,
          requestId: req.id,
          diff: { title: titleRow.title, copiesAdded: createdCopies.length },
        });

        return { ...titleRow, copies: createdCopies };
      },
    );
    return reply.status(201).send({ data: created });
  });

  // Update title
  app.patch('/api/v1/titles/:id', async (req, reply) => {
    const auth = requireAuth(req);
    const id = uuidSchema.parse((req.params as { id: string }).id);
    const parsed = updateTitleSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Invalid title update.', parsed.error.flatten());
    }

    const row = await withDbContext(
      pool,
      {
        userId: auth.user.id,
        isSuperAdmin: auth.effectiveScopes.isSuperAdmin,
        churchIds: auth.effectiveScopes.churchIds,
        requestId: req.id,
      },
      async (client) => {
        const existing = await client.query<{
          diocese_id: string;
          forane_id: string;
          church_id: string;
        }>(`SELECT diocese_id, forane_id, church_id FROM titles WHERE id = $1`, [id]);
        if (!existing.rows[0]) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Title not found.');
        const { diocese_id, forane_id, church_id } = existing.rows[0];
        const isOverride = requireOverrideReasonIfSuperAdmin(
          auth,
          auth.effectiveScopes.churchIds.includes(church_id),
          (req.body as { reason?: string })?.reason,
        );

        const res = await client.query(
          `UPDATE titles
           SET title = COALESCE($1, title),
               title_normalized = COALESCE($2, title_normalized),
               author = COALESCE($3, author),
               author_normalized = COALESCE($4, author_normalized),
               language = COALESCE($5, language),
               category = COALESCE($6, category),
               age_group = COALESCE($7, age_group),
               isbn = CASE WHEN $8::boolean THEN $9 ELSE isbn END,
               publisher = CASE WHEN $10::boolean THEN $11 ELSE publisher END,
               cover_url = CASE WHEN $12::boolean THEN $13 ELSE cover_url END,
               updated_at = now()
           WHERE id = $14
           RETURNING id, title, author, language, category, age_group AS "ageGroup", isbn, publisher`,
          [
            parsed.data.title ?? null,
            parsed.data.title !== undefined ? normalizeSearchText(parsed.data.title) : null,
            parsed.data.author ?? null,
            parsed.data.author !== undefined ? normalizeSearchText(parsed.data.author) : null,
            parsed.data.language ?? null,
            parsed.data.category ?? null,
            parsed.data.ageGroup ?? null,
            parsed.data.isbn !== undefined,
            parsed.data.isbn ?? null,
            parsed.data.publisher !== undefined,
            parsed.data.publisher ?? null,
            parsed.data.coverUrl !== undefined,
            parsed.data.coverUrl ?? null,
            id,
          ],
        );
        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'title.update',
          resourceType: 'title',
          resourceId: id,
          dioceseId: diocese_id,
          foraneId: forane_id,
          churchId: church_id,
          isOverride,
          requestId: req.id,
          diff: parsed.data as Record<string, unknown>,
        });
        return res.rows[0];
      },
    );
    return reply.send({ data: row });
  });

  // Archive (soft delete) title
  app.delete('/api/v1/titles/:id', async (req, reply) => {
    const auth = requireAuth(req);
    const id = uuidSchema.parse((req.params as { id: string }).id);

    await withDbContext(
      pool,
      {
        userId: auth.user.id,
        isSuperAdmin: auth.effectiveScopes.isSuperAdmin,
        churchIds: auth.effectiveScopes.churchIds,
        requestId: req.id,
      },
      async (client) => {
        const existing = await client.query<{
          diocese_id: string;
          forane_id: string;
          church_id: string;
        }>(`SELECT diocese_id, forane_id, church_id FROM titles WHERE id = $1`, [id]);
        if (!existing.rows[0]) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Title not found.');
        const { diocese_id, forane_id, church_id } = existing.rows[0];
        const isOverride = requireOverrideReasonIfSuperAdmin(
          auth,
          auth.effectiveScopes.churchIds.includes(church_id),
          (req.query as { reason?: string })?.reason,
        );

        const inUse = await client.query(
          `SELECT 1 FROM copies
           WHERE title_id = $1 AND archived_at IS NULL
             AND status IN ('lent_local', 'reserved', 'lent_inter_church')
           LIMIT 1`,
          [id],
        );
        if (inUse.rowCount && inUse.rowCount > 0) {
          throw new AppError(
            409,
            ERROR_CODES.CONFLICT_COPY_IN_USE,
            'Cannot archive a title while any copy is on loan or reserved.',
          );
        }

        await client.query(`UPDATE titles SET archived_at = now(), updated_at = now() WHERE id = $1`, [
          id,
        ]);
        await client.query(
          `UPDATE copies SET archived_at = now(), status = 'archived', updated_at = now() WHERE title_id = $1 AND archived_at IS NULL`,
          [id],
        );
        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'title.archive',
          resourceType: 'title',
          resourceId: id,
          dioceseId: diocese_id,
          foraneId: forane_id,
          churchId: church_id,
          isOverride,
          requestId: req.id,
        });
      },
    );
    return reply.send({ status: 'archived' });
  });

  // Add physical copy to existing title
  app.post('/api/v1/copies', async (req, reply) => {
    const auth = requireAuth(req);
    const parsed = createCopySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Invalid copy data.', parsed.error.flatten());
    }

    const row = await withDbContext(
      pool,
      {
        userId: auth.user.id,
        isSuperAdmin: auth.effectiveScopes.isSuperAdmin,
        churchIds: auth.effectiveScopes.churchIds,
        requestId: req.id,
      },
      async (client) => {
        const tRes = await client.query<{
          diocese_id: string;
          forane_id: string;
          church_id: string;
        }>(`SELECT diocese_id, forane_id, church_id FROM titles WHERE id = $1 AND archived_at IS NULL`, [
          parsed.data.titleId,
        ]);
        if (!tRes.rows[0]) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Title not found.');
        const { diocese_id, forane_id, church_id } = tRes.rows[0];
        const isOverride = requireOverrideReasonIfSuperAdmin(
          auth,
          auth.effectiveScopes.churchIds.includes(church_id),
          (req.body as { reason?: string })?.reason,
        );

        const cpRes = await client.query(
          `INSERT INTO copies
             (title_id, diocese_id, forane_id, church_id, accession_code, qr_token, condition, replacement_price_inr)
           VALUES ($1, $2, $3, $4, $5, $6, $7::copy_condition, $8)
           RETURNING id, title_id AS "titleId", accession_code AS "accessionCode", qr_token AS "qrToken",
                     condition, status, replacement_price_inr::float AS "replacementPriceInr"`,
          [
            parsed.data.titleId,
            diocese_id,
            forane_id,
            church_id,
            parsed.data.accessionCode,
            generateOpaqueToken(12),
            parsed.data.condition,
            parsed.data.replacementPriceInr ?? null,
          ],
        );
        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'copy.create',
          resourceType: 'copy',
          resourceId: cpRes.rows[0]!.id as string,
          dioceseId: diocese_id,
          foraneId: forane_id,
          churchId: church_id,
          isOverride,
          requestId: req.id,
          diff: { accessionCode: parsed.data.accessionCode },
        });
        return cpRes.rows[0];
      },
    );
    return reply.status(201).send({ data: row });
  });

  // Update physical copy
  app.patch('/api/v1/copies/:id', async (req, reply) => {
    const auth = requireAuth(req);
    const id = uuidSchema.parse((req.params as { id: string }).id);
    const parsed = updateCopySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Invalid copy update.', parsed.error.flatten());
    }

    const row = await withDbContext(
      pool,
      {
        userId: auth.user.id,
        isSuperAdmin: auth.effectiveScopes.isSuperAdmin,
        churchIds: auth.effectiveScopes.churchIds,
        requestId: req.id,
      },
      async (client) => {
        const existing = await client.query<{
          diocese_id: string;
          forane_id: string;
          church_id: string;
        }>(`SELECT diocese_id, forane_id, church_id FROM copies WHERE id = $1`, [id]);
        if (!existing.rows[0]) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Copy not found.');
        const { diocese_id, forane_id, church_id } = existing.rows[0];
        const isOverride = requireOverrideReasonIfSuperAdmin(
          auth,
          auth.effectiveScopes.churchIds.includes(church_id),
          (req.body as { reason?: string })?.reason,
        );

        const res = await client.query(
          `UPDATE copies
           SET accession_code = COALESCE($1, accession_code),
               condition = COALESCE($2::copy_condition, condition),
               status = COALESCE($3::copy_status, status),
               replacement_price_inr = CASE WHEN $4::boolean THEN $5 ELSE replacement_price_inr END,
               updated_at = now()
           WHERE id = $6
           RETURNING id, accession_code AS "accessionCode", condition, status, replacement_price_inr::float AS "replacementPriceInr"`,
          [
            parsed.data.accessionCode ?? null,
            parsed.data.condition ?? null,
            parsed.data.status ?? null,
            parsed.data.replacementPriceInr !== undefined,
            parsed.data.replacementPriceInr ?? null,
            id,
          ],
        );
        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'copy.update',
          resourceType: 'copy',
          resourceId: id,
          dioceseId: diocese_id,
          foraneId: forane_id,
          churchId: church_id,
          isOverride,
          requestId: req.id,
          diff: parsed.data as Record<string, unknown>,
        });
        return res.rows[0];
      },
    );
    return reply.send({ data: row });
  });

  // Archive (soft delete) copy — strictly blocked if on loan or reserved
  app.delete('/api/v1/copies/:id', async (req, reply) => {
    const auth = requireAuth(req);
    const id = uuidSchema.parse((req.params as { id: string }).id);

    await withDbContext(
      pool,
      {
        userId: auth.user.id,
        isSuperAdmin: auth.effectiveScopes.isSuperAdmin,
        churchIds: auth.effectiveScopes.churchIds,
        requestId: req.id,
      },
      async (client) => {
        const res = await client.query<{
          diocese_id: string;
          forane_id: string;
          church_id: string;
          status: string;
        }>(`SELECT diocese_id, forane_id, church_id, status FROM copies WHERE id = $1 FOR UPDATE`, [
          id,
        ]);
        const copy = res.rows[0];
        if (!copy) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Copy not found.');
        const isOverride = requireOverrideReasonIfSuperAdmin(
          auth,
          auth.effectiveScopes.churchIds.includes(copy.church_id),
          (req.query as { reason?: string })?.reason,
        );

        if (['lent_local', 'reserved', 'lent_inter_church'].includes(copy.status)) {
          throw new AppError(
            409,
            ERROR_CODES.CONFLICT_COPY_IN_USE,
            'Cannot archive a copy that is currently on loan or reserved.',
          );
        }

        await client.query(
          `UPDATE copies SET archived_at = now(), status = 'archived', updated_at = now() WHERE id = $1`,
          [id],
        );
        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'copy.archive',
          resourceType: 'copy',
          resourceId: id,
          dioceseId: copy.diocese_id,
          foraneId: copy.forane_id,
          churchId: copy.church_id,
          isOverride,
          requestId: req.id,
        });
      },
    );
    return reply.send({ status: 'archived' });
  });

  // Formula-injection-safe CSV export of own-scope catalog
  app.get('/api/v1/catalog/export', async (req, reply) => {
    const auth = requireAuth(req);
    const rows = await withDbContext(
      pool,
      {
        userId: auth.user.id,
        isSuperAdmin: auth.effectiveScopes.isSuperAdmin,
        dioceseIds: auth.effectiveScopes.dioceseApproverIds,
        foraneIds: auth.effectiveScopes.foraneVicarIds,
        churchIds: auth.effectiveScopes.churchIds,
        requestId: req.id,
      },
      async (client) => {
        const res = await client.query<{
          accession_code: string;
          title: string;
          author: string;
          language: string;
          category: string;
          age_group: string;
          condition: string;
          status: string;
          replacement_price_inr: string | null;
          church_name: string;
        }>(
          `SELECT cp.accession_code, t.title, t.author, t.language, t.category, t.age_group,
                  cp.condition, cp.status, cp.replacement_price_inr, c.name AS church_name
           FROM copies cp
           JOIN titles t ON t.id = cp.title_id
           JOIN churches c ON c.id = cp.church_id
           WHERE cp.archived_at IS NULL AND t.archived_at IS NULL
           ORDER BY c.name ASC, cp.accession_code ASC`,
        );
        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'catalog.export',
          resourceType: 'catalog',
          requestId: req.id,
          diff: { rowCount: res.rows.length },
        });
        return res.rows;
      },
    );

    const header = [
      'accession_code',
      'title',
      'author',
      'language',
      'category',
      'age_group',
      'condition',
      'status',
      'replacement_price_inr',
      'church_name',
    ];
    const escapeCsv = (v: unknown) => {
      const s = sanitizeSpreadsheetCell(v);
      return `"${s.replaceAll('"', '""')}"`;
    };
    const csv = [
      header.join(','),
      ...rows.map((r) =>
        [
          r.accession_code,
          r.title,
          r.author,
          r.language,
          r.category,
          r.age_group,
          r.condition,
          r.status,
          r.replacement_price_inr ?? '',
          r.church_name,
        ]
          .map(escapeCsv)
          .join(','),
      ),
    ].join('\n');

    return reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', 'attachment; filename="sslms-catalog.csv"')
      .send(`\uFEFF${csv}`);
  });
}
