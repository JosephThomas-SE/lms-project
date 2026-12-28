import {
  createChurchSchema,
  createDioceseSchema,
  createForaneSchema,
  ERROR_CODES,
  updateChurchSchema,
  updateDioceseSchema,
  updateForaneSchema,
  uuidSchema,
} from '@sslms/shared';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { withDbContext } from '../db/pool.js';
import { writeAuditLog } from '../lib/audit.js';
import { AppError } from '../lib/errors.js';
import { requireAuth, requireOverrideReasonIfSuperAdmin } from '../plugins/auth.js';

export function registerOrgRoutes(app: FastifyInstance, pool: Pool): void {
  // --- Dioceses ---
  app.get('/api/v1/dioceses', async (req, reply) => {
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
        const res = await client.query(
          `SELECT id, name, code, is_active AS "isActive", created_at AS "createdAt", updated_at AS "updatedAt"
           FROM dioceses
           ORDER BY name ASC`,
        );
        return res.rows;
      },
    );
    return reply.send({ data: rows });
  });

  app.post('/api/v1/dioceses', async (req, reply) => {
    const auth = requireAuth(req);
    if (!auth.effectiveScopes.isSuperAdmin) {
      throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Only super admin can create dioceses.');
    }
    const parsed = createDioceseSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Invalid diocese data.', parsed.error.flatten());
    }

    const row = await withDbContext(
      pool,
      { userId: auth.user.id, isSuperAdmin: true, requestId: req.id },
      async (client) => {
        const res = await client.query(
          `INSERT INTO dioceses (name, code) VALUES ($1, $2)
           RETURNING id, name, code, is_active AS "isActive", created_at AS "createdAt"`,
          [parsed.data.name, parsed.data.code.toUpperCase()],
        );
        const created = res.rows[0]!;
        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'diocese.create',
          resourceType: 'diocese',
          resourceId: created.id as string,
          dioceseId: created.id as string,
          requestId: req.id,
          diff: { name: created.name, code: created.code },
        });
        return created;
      },
    );
    return reply.status(201).send({ data: row });
  });

  app.patch('/api/v1/dioceses/:id', async (req, reply) => {
    const auth = requireAuth(req);
    if (!auth.effectiveScopes.isSuperAdmin) {
      throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Only super admin can update dioceses.');
    }
    const id = uuidSchema.parse((req.params as { id: string }).id);
    const parsed = updateDioceseSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Invalid update payload.', parsed.error.flatten());
    }

    const row = await withDbContext(
      pool,
      { userId: auth.user.id, isSuperAdmin: true, requestId: req.id },
      async (client) => {
        const res = await client.query(
          `UPDATE dioceses
           SET name = COALESCE($1, name),
               is_active = COALESCE($2, is_active),
               updated_at = now()
           WHERE id = $3
           RETURNING id, name, code, is_active AS "isActive", updated_at AS "updatedAt"`,
          [parsed.data.name ?? null, parsed.data.isActive ?? null, id],
        );
        if (!res.rows[0]) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Diocese not found.');
        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'diocese.update',
          resourceType: 'diocese',
          resourceId: id,
          dioceseId: id,
          reason: parsed.data.reason ?? null,
          requestId: req.id,
          diff: parsed.data as Record<string, unknown>,
        });
        return res.rows[0];
      },
    );
    return reply.send({ data: row });
  });

  // --- Foranes ---
  app.get('/api/v1/foranes', async (req, reply) => {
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
        const res = await client.query(
          `SELECT f.id, f.diocese_id AS "dioceseId", d.name AS "dioceseName",
                  f.name, f.code, f.seat_church_id AS "seatChurchId",
                  sc.name AS "seatChurchName",
                  f.is_active AS "isActive", f.created_at AS "createdAt"
           FROM foranes f
           JOIN dioceses d ON d.id = f.diocese_id
           LEFT JOIN churches sc ON sc.id = f.seat_church_id
           ORDER BY d.name ASC, f.name ASC`,
        );
        return res.rows;
      },
    );
    return reply.send({ data: rows });
  });

  app.post('/api/v1/foranes', async (req, reply) => {
    const auth = requireAuth(req);
    const parsed = createForaneSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Invalid forane data.', parsed.error.flatten());
    }
    const isDioceseApprover = auth.effectiveScopes.dioceseApproverIds.includes(parsed.data.dioceseId);
    const isOverride = requireOverrideReasonIfSuperAdmin(
      auth,
      isDioceseApprover,
      (req.body as { reason?: string })?.reason,
    );

    const created = await withDbContext(
      pool,
      {
        userId: auth.user.id,
        isSuperAdmin: auth.effectiveScopes.isSuperAdmin,
        dioceseIds: auth.effectiveScopes.dioceseIds,
        requestId: req.id,
      },
      async (client) => {
        const fRes = await client.query<{ id: string }>(
          `INSERT INTO foranes (diocese_id, name, code) VALUES ($1, $2, $3) RETURNING id`,
          [parsed.data.dioceseId, parsed.data.name, parsed.data.code.toUpperCase()],
        );
        const foraneId = fRes.rows[0]!.id;

        const cRes = await client.query<{ id: string }>(
          `INSERT INTO churches (diocese_id, forane_id, name, code, place)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id`,
          [
            parsed.data.dioceseId,
            foraneId,
            parsed.data.seatChurchName,
            parsed.data.seatChurchCode.toUpperCase(),
            parsed.data.seatChurchPlace ?? null,
          ],
        );
        const seatChurchId = cRes.rows[0]!.id;

        await client.query(`UPDATE foranes SET seat_church_id = $1 WHERE id = $2`, [
          seatChurchId,
          foraneId,
        ]);

        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'forane.create',
          resourceType: 'forane',
          resourceId: foraneId,
          dioceseId: parsed.data.dioceseId,
          foraneId,
          churchId: seatChurchId,
          isOverride,
          reason: (req.body as { reason?: string })?.reason ?? null,
          requestId: req.id,
          diff: { name: parsed.data.name, code: parsed.data.code, seatChurchId },
        });

        return {
          id: foraneId,
          dioceseId: parsed.data.dioceseId,
          name: parsed.data.name,
          code: parsed.data.code.toUpperCase(),
          seatChurchId,
        };
      },
    );
    return reply.status(201).send({ data: created });
  });

  app.patch('/api/v1/foranes/:id', async (req, reply) => {
    const auth = requireAuth(req);
    const id = uuidSchema.parse((req.params as { id: string }).id);
    const parsed = updateForaneSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Invalid update payload.', parsed.error.flatten());
    }

    const row = await withDbContext(
      pool,
      {
        userId: auth.user.id,
        isSuperAdmin: auth.effectiveScopes.isSuperAdmin,
        dioceseIds: auth.effectiveScopes.dioceseIds,
        requestId: req.id,
      },
      async (client) => {
        const existing = await client.query<{ diocese_id: string }>(
          `SELECT diocese_id FROM foranes WHERE id = $1`,
          [id],
        );
        if (!existing.rows[0]) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Forane not found.');
        const dioceseId = existing.rows[0].diocese_id;
        const isDioceseApprover = auth.effectiveScopes.dioceseApproverIds.includes(dioceseId);
        const isOverride = requireOverrideReasonIfSuperAdmin(
          auth,
          isDioceseApprover,
          parsed.data.reason,
        );

        const res = await client.query(
          `UPDATE foranes
           SET name = COALESCE($1, name),
               seat_church_id = COALESCE($2, seat_church_id),
               is_active = COALESCE($3, is_active),
               updated_at = now()
           WHERE id = $4
           RETURNING id, diocese_id AS "dioceseId", name, code, seat_church_id AS "seatChurchId", is_active AS "isActive"`,
          [
            parsed.data.name ?? null,
            parsed.data.seatChurchId ?? null,
            parsed.data.isActive ?? null,
            id,
          ],
        );

        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'forane.update',
          resourceType: 'forane',
          resourceId: id,
          dioceseId,
          foraneId: id,
          isOverride,
          reason: parsed.data.reason ?? null,
          requestId: req.id,
          diff: parsed.data as Record<string, unknown>,
        });
        return res.rows[0];
      },
    );
    return reply.send({ data: row });
  });

  // --- Churches ---
  app.get('/api/v1/churches', async (req, reply) => {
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
        const res = await client.query(
          `SELECT c.id, c.diocese_id AS "dioceseId", c.forane_id AS "foraneId",
                  f.name AS "foraneName",
                  c.name, c.code, c.place,
                  (f.seat_church_id = c.id) AS "isForaneSeat",
                  c.is_active AS "isActive", c.created_at AS "createdAt"
           FROM churches c
           JOIN foranes f ON f.id = c.forane_id
           ORDER BY f.name ASC, c.name ASC`,
        );
        return res.rows;
      },
    );
    return reply.send({ data: rows });
  });

  app.post('/api/v1/churches', async (req, reply) => {
    const auth = requireAuth(req);
    const parsed = createChurchSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Invalid church data.', parsed.error.flatten());
    }
    const isDioceseApprover = auth.effectiveScopes.dioceseApproverIds.includes(parsed.data.dioceseId);
    const isOverride = requireOverrideReasonIfSuperAdmin(
      auth,
      isDioceseApprover,
      (req.body as { reason?: string })?.reason,
    );

    const row = await withDbContext(
      pool,
      {
        userId: auth.user.id,
        isSuperAdmin: auth.effectiveScopes.isSuperAdmin,
        dioceseIds: auth.effectiveScopes.dioceseIds,
        requestId: req.id,
      },
      async (client) => {
        const fCheck = await client.query<{ diocese_id: string }>(
          `SELECT diocese_id FROM foranes WHERE id = $1`,
          [parsed.data.foraneId],
        );
        if (!fCheck.rows[0] || fCheck.rows[0].diocese_id !== parsed.data.dioceseId) {
          throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Forane does not belong to diocese.');
        }

        const res = await client.query(
          `INSERT INTO churches (diocese_id, forane_id, name, code, place)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id, diocese_id AS "dioceseId", forane_id AS "foraneId", name, code, place, is_active AS "isActive"`,
          [
            parsed.data.dioceseId,
            parsed.data.foraneId,
            parsed.data.name,
            parsed.data.code.toUpperCase(),
            parsed.data.place ?? null,
          ],
        );
        const created = res.rows[0]!;
        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'church.create',
          resourceType: 'church',
          resourceId: created.id as string,
          dioceseId: parsed.data.dioceseId,
          foraneId: parsed.data.foraneId,
          churchId: created.id as string,
          isOverride,
          reason: (req.body as { reason?: string })?.reason ?? null,
          requestId: req.id,
          diff: { name: created.name, code: created.code },
        });
        return created;
      },
    );
    return reply.status(201).send({ data: row });
  });

  app.patch('/api/v1/churches/:id', async (req, reply) => {
    const auth = requireAuth(req);
    const id = uuidSchema.parse((req.params as { id: string }).id);
    const parsed = updateChurchSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Invalid church update.', parsed.error.flatten());
    }

    const row = await withDbContext(
      pool,
      {
        userId: auth.user.id,
        isSuperAdmin: auth.effectiveScopes.isSuperAdmin,
        dioceseIds: auth.effectiveScopes.dioceseIds,
        requestId: req.id,
      },
      async (client) => {
        const existing = await client.query<{ diocese_id: string; forane_id: string }>(
          `SELECT diocese_id, forane_id FROM churches WHERE id = $1`,
          [id],
        );
        if (!existing.rows[0]) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Church not found.');
        const { diocese_id: dioceseId, forane_id: foraneId } = existing.rows[0];
        const isDioceseApprover = auth.effectiveScopes.dioceseApproverIds.includes(dioceseId);
        const isOverride = requireOverrideReasonIfSuperAdmin(
          auth,
          isDioceseApprover,
          parsed.data.reason,
        );

        const res = await client.query(
          `UPDATE churches
           SET name = COALESCE($1, name),
               place = CASE WHEN $2::boolean THEN $3 ELSE place END,
               is_active = COALESCE($4, is_active),
               updated_at = now()
           WHERE id = $5
           RETURNING id, diocese_id AS "dioceseId", forane_id AS "foraneId", name, code, place, is_active AS "isActive"`,
          [
            parsed.data.name ?? null,
            parsed.data.place !== undefined,
            parsed.data.place ?? null,
            parsed.data.isActive ?? null,
            id,
          ],
        );

        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'church.update',
          resourceType: 'church',
          resourceId: id,
          dioceseId,
          foraneId,
          churchId: id,
          isOverride,
          reason: parsed.data.reason ?? null,
          requestId: req.id,
          diff: parsed.data as Record<string, unknown>,
        });
        return res.rows[0];
      },
    );
    return reply.send({ data: row });
  });
}
