import { hash } from '@node-rs/argon2';
import {
  createRoleAssignmentSchema,
  createUserSchema,
  ERROR_CODES,
  isRoleScopeValid,
  revokeRoleAssignmentSchema,
  updateUserSchema,
  uuidSchema,
} from '@sslms/shared';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { withDbContext } from '../db/pool.js';
import { writeAuditLog } from '../lib/audit.js';
import { generateOpaqueToken, sha256Hex } from '../lib/crypto.js';
import { AppError } from '../lib/errors.js';
import { requireAuth, requireOverrideReasonIfSuperAdmin } from '../plugins/auth.js';

export function registerUserAndRoleRoutes(app: FastifyInstance, pool: Pool): void {
  // List users visible in actor's scope
  app.get('/api/v1/users', async (req, reply) => {
    const auth = requireAuth(req);
    const { isSuperAdmin, dioceseApproverIds, foraneVicarIds, churchVicarIds } = auth.effectiveScopes;

    if (
      !isSuperAdmin &&
      dioceseApproverIds.length === 0 &&
      foraneVicarIds.length === 0 &&
      churchVicarIds.length === 0
    ) {
      throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Only vicars or administrators can list users.');
    }

    const rows = await withDbContext(
      pool,
      {
        userId: auth.user.id,
        isSuperAdmin,
        dioceseIds: auth.effectiveScopes.dioceseApproverIds,
        foraneIds: auth.effectiveScopes.foraneVicarIds,
        churchIds: auth.effectiveScopes.churchIds,
        requestId: req.id,
      },
      async (client) => {
        if (isSuperAdmin) {
          const res = await client.query(
            `SELECT u.id, u.email, u.full_name AS "fullName",
                    u.preferred_locale AS "preferredLocale", u.is_active AS "isActive",
                    u.last_login_at AS "lastLoginAt", u.created_at AS "createdAt"
             FROM users u
             ORDER BY u.full_name ASC`,
          );
          return res.rows;
        }
        const res = await client.query(
          `SELECT DISTINCT u.id, u.email, u.full_name AS "fullName",
                  u.preferred_locale AS "preferredLocale", u.is_active AS "isActive",
                  u.last_login_at AS "lastLoginAt", u.created_at AS "createdAt"
           FROM users u
           JOIN role_assignments ra ON ra.user_id = u.id
           WHERE (ra.diocese_id = ANY($1::uuid[]))
              OR (ra.forane_id = ANY($2::uuid[]))
              OR (ra.church_id = ANY($3::uuid[]))
           ORDER BY u.full_name ASC`,
          [dioceseApproverIds, foraneVicarIds, churchVicarIds],
        );
        return res.rows;
      },
    );
    return reply.send({ data: rows });
  });

  // Create user (never returns passwordHash)
  app.post('/api/v1/users', async (req, reply) => {
    const auth = requireAuth(req);
    const { isSuperAdmin, dioceseApproverIds, foraneVicarIds, churchVicarIds } = auth.effectiveScopes;
    if (
      !isSuperAdmin &&
      dioceseApproverIds.length === 0 &&
      foraneVicarIds.length === 0 &&
      churchVicarIds.length === 0
    ) {
      throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Insufficient permissions to create users.');
    }

    const parsed = createUserSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Invalid user payload.', parsed.error.flatten());
    }

    const passwordHash = await hash(parsed.data.password);
    const row = await withDbContext(
      pool,
      { userId: auth.user.id, isSuperAdmin, requestId: req.id },
      async (client) => {
        const res = await client.query(
          `INSERT INTO users (email, full_name, password_hash, preferred_locale)
           VALUES ($1, $2, $3, $4)
           RETURNING id, email, full_name AS "fullName", preferred_locale AS "preferredLocale", is_active AS "isActive", created_at AS "createdAt"`,
          [
            parsed.data.email.toLowerCase(),
            parsed.data.fullName,
            passwordHash,
            parsed.data.preferredLocale,
          ],
        );
        const created = res.rows[0]!;
        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'user.create',
          resourceType: 'user',
          resourceId: created.id as string,
          requestId: req.id,
          diff: { email: created.email, fullName: created.fullName },
        });
        return created;
      },
    );
    return reply.status(201).send({ data: row });
  });

  app.patch('/api/v1/users/:id', async (req, reply) => {
    const auth = requireAuth(req);
    const id = uuidSchema.parse((req.params as { id: string }).id);
    const parsed = updateUserSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Invalid user update.', parsed.error.flatten());
    }
    const isSelf = auth.user.id === id;
    if (!isSelf && !auth.effectiveScopes.isSuperAdmin && parsed.data.isActive !== undefined) {
      throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Only super admin can toggle user active status.');
    }
    if (!isSelf && !auth.effectiveScopes.isSuperAdmin) {
      throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Cannot modify another user.');
    }

    const row = await withDbContext(
      pool,
      { userId: auth.user.id, isSuperAdmin: auth.effectiveScopes.isSuperAdmin, requestId: req.id },
      async (client) => {
        const res = await client.query(
          `UPDATE users
           SET full_name = COALESCE($1, full_name),
               preferred_locale = COALESCE($2, preferred_locale),
               is_active = COALESCE($3, is_active),
               updated_at = now()
           WHERE id = $4
           RETURNING id, email, full_name AS "fullName", preferred_locale AS "preferredLocale", is_active AS "isActive"`,
          [
            parsed.data.fullName ?? null,
            parsed.data.preferredLocale ?? null,
            parsed.data.isActive ?? null,
            id,
          ],
        );
        if (!res.rows[0]) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'User not found.');
        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'user.update',
          resourceType: 'user',
          resourceId: id,
          isOverride: !isSelf && auth.effectiveScopes.isSuperAdmin,
          reason: parsed.data.reason ?? null,
          requestId: req.id,
          diff: parsed.data as Record<string, unknown>,
        });
        return res.rows[0];
      },
    );
    return reply.send({ data: row });
  });

  // Admin-issued single-use reset link (works even without SMTP)
  app.post('/api/v1/users/:id/reset-link', async (req, reply) => {
    const auth = requireAuth(req);
    const id = uuidSchema.parse((req.params as { id: string }).id);
    if (!auth.effectiveScopes.isSuperAdmin && auth.effectiveScopes.dioceseApproverIds.length === 0) {
      throw new AppError(
        403,
        ERROR_CODES.FORBIDDEN,
        'Only super admin or diocese approver can issue password reset links.',
      );
    }

    const rawToken = generateOpaqueToken(32);
    const tokenHash = sha256Hex(rawToken);
    const expiresAt = new Date(Date.now() + 60 * 60_000); // 60 minutes

    await withDbContext(
      pool,
      { userId: auth.user.id, isSuperAdmin: auth.effectiveScopes.isSuperAdmin, requestId: req.id },
      async (client) => {
        const userCheck = await client.query(`SELECT id FROM users WHERE id = $1`, [id]);
        if (!userCheck.rows[0]) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'User not found.');

        await client.query(
          `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at, created_by)
           VALUES ($1, $2, $3, $4)`,
          [id, tokenHash, expiresAt, auth.user.id],
        );
        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'auth.reset_link_issued',
          resourceType: 'user',
          resourceId: id,
          requestId: req.id,
        });
      },
    );

    return reply.status(201).send({
      data: {
        token: rawToken,
        expiresAt: expiresAt.toISOString(),
      },
    });
  });

  // --- Role Assignments ---
  app.get('/api/v1/role-assignments', async (req, reply) => {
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
          `SELECT ra.id, ra.user_id AS "userId", u.full_name AS "userName", u.email AS "userEmail",
                  ra.role,
                  ra.diocese_id AS "dioceseId", d.name AS "dioceseName",
                  ra.forane_id AS "foraneId", f.name AS "foraneName",
                  ra.church_id AS "churchId", c.name AS "churchName",
                  ra.starts_at AS "startsAt", ra.ends_at AS "endsAt",
                  ra.revoked_at AS "revokedAt", ra.revoke_reason AS "revokeReason",
                  ra.created_at AS "createdAt"
           FROM role_assignments ra
           JOIN users u ON u.id = ra.user_id
           LEFT JOIN dioceses d ON d.id = ra.diocese_id
           LEFT JOIN foranes f ON f.id = ra.forane_id
           LEFT JOIN churches c ON c.id = ra.church_id
           ORDER BY ra.created_at DESC`,
        );
        return res.rows;
      },
    );
    return reply.send({ data: rows });
  });

  app.post('/api/v1/role-assignments', async (req, reply) => {
    const auth = requireAuth(req);
    const parsed = createRoleAssignmentSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Invalid role assignment.', parsed.error.flatten());
    }

    const { userId, role, dioceseId, foraneId, churchId, startsAt, endsAt, reason } = parsed.data;
    if (!isRoleScopeValid(role, { dioceseId, foraneId, churchId })) {
      throw new AppError(
        400,
        ERROR_CODES.VALIDATION_ERROR,
        `Scope columns do not match required scope for role "${role}".`,
      );
    }

    const { isSuperAdmin, dioceseApproverIds, foraneVicarIds, churchVicarIds } = auth.effectiveScopes;
    const hasNormalAccess =
      (role === 'forane_vicar' && !!dioceseId && dioceseApproverIds.includes(dioceseId)) ||
      (role === 'church_vicar' && !!dioceseId && dioceseApproverIds.includes(dioceseId)) ||
      (role === 'librarian' &&
        ((!!dioceseId && dioceseApproverIds.includes(dioceseId)) ||
          (!!foraneId && foraneVicarIds.includes(foraneId)) ||
          (!!churchId && churchVicarIds.includes(churchId))));

    const isOverride = requireOverrideReasonIfSuperAdmin(auth, hasNormalAccess, reason);

    const row = await withDbContext(
      pool,
      {
        userId: auth.user.id,
        isSuperAdmin,
        dioceseIds: auth.effectiveScopes.dioceseApproverIds,
        foraneIds: auth.effectiveScopes.foraneVicarIds,
        churchIds: auth.effectiveScopes.churchIds,
        requestId: req.id,
      },
      async (client) => {
        const res = await client.query(
          `INSERT INTO role_assignments
             (user_id, role, diocese_id, forane_id, church_id, starts_at, ends_at, assigned_by)
           VALUES ($1, $2::staff_role, $3, $4, $5, COALESCE($6::timestamptz, now()), $7::timestamptz, $8)
           RETURNING id, user_id AS "userId", role, diocese_id AS "dioceseId",
                     forane_id AS "foraneId", church_id AS "churchId",
                     starts_at AS "startsAt", ends_at AS "endsAt"`,
          [userId, role, dioceseId, foraneId, churchId, startsAt ?? null, endsAt ?? null, auth.user.id],
        );
        const created = res.rows[0]!;
        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'role_assignment.create',
          resourceType: 'role_assignment',
          resourceId: created.id as string,
          dioceseId,
          foraneId,
          churchId,
          isOverride,
          reason: reason ?? null,
          requestId: req.id,
          diff: { userId, role, startsAt: created.startsAt, endsAt: created.endsAt },
        });
        return created;
      },
    );
    return reply.status(201).send({ data: row });
  });

  app.post('/api/v1/role-assignments/:id/revoke', async (req, reply) => {
    const auth = requireAuth(req);
    const id = uuidSchema.parse((req.params as { id: string }).id);
    const parsed = revokeRoleAssignmentSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Revocation reason is required.', parsed.error.flatten());
    }

    const row = await withDbContext(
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
        const existingRes = await client.query<{
          id: string;
          user_id: string;
          role: string;
          diocese_id: string | null;
          forane_id: string | null;
          church_id: string | null;
        }>(
          `SELECT id, user_id, role, diocese_id, forane_id, church_id FROM role_assignments WHERE id = $1`,
          [id],
        );
        const existing = existingRes.rows[0];
        if (!existing) {
          throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Role assignment not found.');
        }

        const { dioceseApproverIds, foraneVicarIds, churchVicarIds } = auth.effectiveScopes;
        const hasNormalAccess =
          (existing.role === 'forane_vicar' &&
            !!existing.diocese_id &&
            dioceseApproverIds.includes(existing.diocese_id)) ||
          (existing.role === 'church_vicar' &&
            !!existing.diocese_id &&
            dioceseApproverIds.includes(existing.diocese_id)) ||
          (existing.role === 'librarian' &&
            ((!!existing.diocese_id && dioceseApproverIds.includes(existing.diocese_id)) ||
              (!!existing.forane_id && foraneVicarIds.includes(existing.forane_id)) ||
              (!!existing.church_id && churchVicarIds.includes(existing.church_id))));

        const isOverride = requireOverrideReasonIfSuperAdmin(auth, hasNormalAccess, parsed.data.reason);

        const res = await client.query(
          `UPDATE role_assignments
           SET revoked_at = COALESCE(revoked_at, now()),
               ends_at = COALESCE($1::timestamptz, ends_at, now()),
               revoke_reason = $2
           WHERE id = $3
           RETURNING id, user_id AS "userId", role, revoked_at AS "revokedAt", ends_at AS "endsAt", revoke_reason AS "revokeReason"`,
          [parsed.data.endsAt ?? null, parsed.data.reason, id],
        );
        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'role_assignment.revoke',
          resourceType: 'role_assignment',
          resourceId: id,
          dioceseId: existing.diocese_id,
          foraneId: existing.forane_id,
          churchId: existing.church_id,
          isOverride,
          reason: parsed.data.reason,
          requestId: req.id,
          diff: { role: existing.role, targetUserId: existing.user_id },
        });
        return res.rows[0];
      },
    );
    return reply.send({ data: row });
  });
}
