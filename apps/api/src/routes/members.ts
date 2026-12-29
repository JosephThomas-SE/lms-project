import {
  createMemberSchema,
  ERROR_CODES,
  recordConsentSchema,
  updateMemberSchema,
  uuidSchema,
} from '@sslms/shared';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { withDbContext } from '../db/pool.js';
import { writeAuditLog } from '../lib/audit.js';
import { AppError } from '../lib/errors.js';
import { requireAuth, requireOverrideReasonIfSuperAdmin } from '../plugins/auth.js';

export function registerMemberRoutes(app: FastifyInstance, pool: Pool): void {
  // List own-church members (strict minor PII isolation: only church staff)
  app.get('/api/v1/members', async (req, reply) => {
    const auth = requireAuth(req);
    const { churchIds, isSuperAdmin } = auth.effectiveScopes;
    const reason = (req.query as { reason?: string }).reason;

    if (churchIds.length === 0) {
      // Footnote *5: even super_admin must supply break-glass reason to browse minor PII
      requireOverrideReasonIfSuperAdmin(auth, false, reason);
    }

    const q = ((req.query as { q?: string }).q ?? '').trim().toLowerCase();

    const rows = await withDbContext(
      pool,
      {
        userId: auth.user.id,
        isSuperAdmin,
        churchIds,
        requestId: req.id,
      },
      async (client) => {
        const res = await client.query(
          `SELECT m.id, m.church_id AS "churchId", m.full_name AS "fullName",
                  m.class_label AS "classLabel",
                  m.parental_consent_status AS "parentalConsentStatus",
                  m.consent_recorded_at AS "consentRecordedAt",
                  m.consent_reference AS "consentReference",
                  m.anonymized_at AS "anonymizedAt",
                  m.archived_at AS "archivedAt",
                  m.created_at AS "createdAt",
                  COUNT(l.id) FILTER (WHERE l.status IN ('active', 'overdue'))::int AS "activeLoanCount"
           FROM members m
           LEFT JOIN loans l ON l.member_id = m.id
           WHERE m.archived_at IS NULL
             AND ($1 = '' OR lower(m.full_name) LIKE '%' || $1 || '%' OR lower(m.class_label) LIKE '%' || $1 || '%')
           GROUP BY m.id
           ORDER BY m.full_name ASC
           LIMIT 200`,
          [q],
        );
        return res.rows;
      },
    );

    return reply.send({ data: rows });
  });

  // Create minimal minor member record
  app.post('/api/v1/members', async (req, reply) => {
    const auth = requireAuth(req);
    const parsed = createMemberSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Invalid member data.', parsed.error.flatten());
    }

    const targetChurchId =
      parsed.data.churchId ?? auth.activeAssignments.find((a) => a.churchId !== null)?.churchId ?? null;
    if (!targetChurchId) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'churchId is required.');
    }

    const isOverride = requireOverrideReasonIfSuperAdmin(
      auth,
      auth.effectiveScopes.churchIds.includes(targetChurchId),
      (req.body as { reason?: string })?.reason,
    );

    const row = await withDbContext(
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
        if (!cRes.rows[0]) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Church not found.');
        const { diocese_id, forane_id } = cRes.rows[0];

        const consentNow = parsed.data.parentalConsentStatus !== 'pending';
        const res = await client.query(
          `INSERT INTO members
             (diocese_id, forane_id, church_id, full_name, class_label, parental_consent_status, consent_recorded_at, consent_recorded_by, consent_reference)
           VALUES ($1, $2, $3, $4, $5, $6::parental_consent_status, CASE WHEN $7::boolean THEN now() ELSE NULL END, CASE WHEN $7::boolean THEN $8::uuid ELSE NULL END, $9)
           RETURNING id, church_id AS "churchId", full_name AS "fullName", class_label AS "classLabel",
                     parental_consent_status AS "parentalConsentStatus",
                     consent_recorded_at AS "consentRecordedAt",
                     consent_reference AS "consentReference",
                     created_at AS "createdAt"`,
          [
            diocese_id,
            forane_id,
            targetChurchId,
            parsed.data.fullName,
            parsed.data.classLabel,
            parsed.data.parentalConsentStatus,
            consentNow,
            auth.user.id,
            parsed.data.consentReference ?? null,
          ],
        );
        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'member.create',
          resourceType: 'member',
          resourceId: res.rows[0]!.id as string,
          dioceseId: diocese_id,
          foraneId: forane_id,
          churchId: targetChurchId,
          isOverride,
          requestId: req.id,
          // Never log minor's full name in audit logs
          diff: { classLabel: parsed.data.classLabel, consentStatus: parsed.data.parentalConsentStatus },
        });
        return res.rows[0];
      },
    );
    return reply.status(201).send({ data: row });
  });

  // Update member
  app.patch('/api/v1/members/:id', async (req, reply) => {
    const auth = requireAuth(req);
    const id = uuidSchema.parse((req.params as { id: string }).id);
    const parsed = updateMemberSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Invalid member update.', parsed.error.flatten());
    }
    if (auth.effectiveScopes.churchIds.length === 0) {
      requireOverrideReasonIfSuperAdmin(auth, false, (req.body as { reason?: string })?.reason);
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
        const res = await client.query<{
          id: string;
          diocese_id: string;
          forane_id: string;
          church_id: string;
          full_name: string;
          class_label: string;
          parental_consent_status: string;
          archived_at: Date | null;
        }>(
          `UPDATE members
           SET full_name = COALESCE($1, full_name),
               class_label = COALESCE($2, class_label),
               archived_at = CASE
                 WHEN $3::boolean IS TRUE THEN now()
                 WHEN $3::boolean IS FALSE THEN NULL
                 ELSE archived_at
               END,
               updated_at = now()
           WHERE id = $4
           RETURNING id, diocese_id, forane_id, church_id, full_name, class_label,
                     parental_consent_status, archived_at`,
          [
            parsed.data.fullName ?? null,
            parsed.data.classLabel ?? null,
            parsed.data.archived ?? null,
            id,
          ],
        );
        const updated = res.rows[0];
        if (!updated) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Member not found.');
        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'member.update',
          resourceType: 'member',
          resourceId: id,
          dioceseId: updated.diocese_id,
          foraneId: updated.forane_id,
          churchId: updated.church_id,
          requestId: req.id,
          diff: { classLabel: parsed.data.classLabel, archived: parsed.data.archived },
        });
        return {
          id: updated.id,
          fullName: updated.full_name,
          classLabel: updated.class_label,
          parentalConsentStatus: updated.parental_consent_status,
          archivedAt: updated.archived_at,
        };
      },
    );
    return reply.send({ data: row });
  });

  // Record / update verifiable parental consent metadata (DPDP 2027 readiness)
  app.post('/api/v1/members/:id/consent', async (req, reply) => {
    const auth = requireAuth(req);
    const id = uuidSchema.parse((req.params as { id: string }).id);
    const parsed = recordConsentSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Invalid consent data.', parsed.error.flatten());
    }
    if (auth.effectiveScopes.churchIds.length === 0) {
      requireOverrideReasonIfSuperAdmin(auth, false, (req.body as { reason?: string })?.reason);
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
        const res = await client.query<{
          id: string;
          diocese_id: string;
          forane_id: string;
          church_id: string;
          parental_consent_status: string;
          consent_recorded_at: Date;
        }>(
          `UPDATE members
           SET parental_consent_status = $1::parental_consent_status,
               consent_reference = $2,
               consent_recorded_at = now(),
               consent_recorded_by = $3,
               updated_at = now()
           WHERE id = $4
           RETURNING id, diocese_id, forane_id, church_id, parental_consent_status, consent_recorded_at`,
          [parsed.data.status, parsed.data.consentReference ?? null, auth.user.id, id],
        );
        const updated = res.rows[0];
        if (!updated) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Member not found.');
        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'member.consent_recorded',
          resourceType: 'member',
          resourceId: id,
          dioceseId: updated.diocese_id,
          foraneId: updated.forane_id,
          churchId: updated.church_id,
          requestId: req.id,
          diff: { status: parsed.data.status },
        });
        return {
          id: updated.id,
          parentalConsentStatus: updated.parental_consent_status,
          consentRecordedAt: updated.consent_recorded_at,
        };
      },
    );
    return reply.send({ data: row });
  });

  // DPDP erasure: anonymize minor PII while preserving aggregate loan statistics
  app.post('/api/v1/members/:id/anonymize', async (req, reply) => {
    const auth = requireAuth(req);
    const id = uuidSchema.parse((req.params as { id: string }).id);
    if (!auth.effectiveScopes.isSuperAdmin && auth.effectiveScopes.churchVicarIds.length === 0) {
      throw new AppError(
        403,
        ERROR_CODES.FORBIDDEN,
        'Only a church vicar or super admin can anonymize member records.',
      );
    }
    if (auth.effectiveScopes.churchIds.length === 0) {
      requireOverrideReasonIfSuperAdmin(auth, false, (req.body as { reason?: string })?.reason);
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
        const activeLoans = await client.query(
          `SELECT 1 FROM loans WHERE member_id = $1 AND status IN ('active', 'overdue') LIMIT 1`,
          [id],
        );
        if (activeLoans.rowCount && activeLoans.rowCount > 0) {
          throw new AppError(
            409,
            ERROR_CODES.CONFLICT,
            'Cannot anonymize a member who still has unreturned books.',
          );
        }

        const res = await client.query<{
          id: string;
          diocese_id: string;
          forane_id: string;
          church_id: string;
          anonymized_at: Date;
        }>(
          `UPDATE members
           SET full_name = 'Anonymized Member',
               consent_reference = NULL,
               parental_consent_status = 'withdrawn',
               anonymized_at = now(),
               archived_at = COALESCE(archived_at, now()),
               updated_at = now()
           WHERE id = $1
           RETURNING id, diocese_id, forane_id, church_id, anonymized_at`,
          [id],
        );
        const updated = res.rows[0];
        if (!updated) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Member not found.');
        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'member.anonymize',
          resourceType: 'member',
          resourceId: id,
          dioceseId: updated.diocese_id,
          foraneId: updated.forane_id,
          churchId: updated.church_id,
          requestId: req.id,
        });
        return { id: updated.id, fullName: 'Anonymized Member', anonymizedAt: updated.anonymized_at };
      },
    );
    return reply.send({ data: row });
  });
}
