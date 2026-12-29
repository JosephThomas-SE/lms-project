import { ERROR_CODES } from '@sslms/shared';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { withDbContext } from '../db/pool.js';
import { AppError } from '../lib/errors.js';
import { requireAuth } from '../plugins/auth.js';

export function registerAuditRoutes(app: FastifyInstance, pool: Pool): void {
  // Strictly super_admin ONLY — no diocese_approver, forane_vicar, church_vicar, or librarian
  app.get('/api/v1/audit-logs', async (req, reply) => {
    const auth = requireAuth(req);
    if (!auth.effectiveScopes.isSuperAdmin) {
      throw new AppError(
        403,
        ERROR_CODES.FORBIDDEN,
        'Audit logs are accessible only to super admin.',
      );
    }

    const query = req.query as { limit?: string; action?: string; overrideOnly?: string };
    const limit = Math.min(Math.max(Number(query.limit ?? 50) || 50, 1), 200);
    const actionFilter = (query.action ?? '').trim();
    const overrideOnly = query.overrideOnly === 'true';

    const rows = await withDbContext(
      pool,
      {
        userId: auth.user.id,
        isSuperAdmin: true,
        requestId: req.id,
      },
      async (client) => {
        const res = await client.query(
          `SELECT a.id, a.actor_user_id AS "actorUserId", u.full_name AS "actorName",
                  a.actor_role AS "actorRole", a.action,
                  a.resource_type AS "resourceType", a.resource_id AS "resourceId",
                  a.diocese_id AS "dioceseId", a.forane_id AS "foraneId", a.church_id AS "churchId",
                  a.is_override AS "isOverride", a.reason, a.request_id AS "requestId",
                  a.diff, a.created_at AS "createdAt"
           FROM audit_logs a
           LEFT JOIN users u ON u.id = a.actor_user_id
           WHERE ($1 = '' OR a.action ILIKE '%' || $1 || '%')
             AND (NOT $2::boolean OR a.is_override = true)
           ORDER BY a.created_at DESC
           LIMIT $3`,
          [actionFilter, overrideOnly, limit],
        );
        return res.rows;
      },
    );
    return reply.send({ data: rows });
  });
}
