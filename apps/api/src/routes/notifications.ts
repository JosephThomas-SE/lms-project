import { ERROR_CODES, uuidSchema } from '@sslms/shared';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { withDbContext } from '../db/pool.js';
import { writeAuditLog } from '../lib/audit.js';
import { AppError } from '../lib/errors.js';
import { requireAuth } from '../plugins/auth.js';

export function registerNotificationRoutes(app: FastifyInstance, pool: Pool): void {
  app.get('/api/v1/notifications', async (req, reply) => {
    const auth = requireAuth(req);
    const rows = await withDbContext(
      pool,
      {
        userId: auth.user.id,
        isSuperAdmin: false, // always self-scoped
        requestId: req.id,
      },
      async (client) => {
        const res = await client.query(
          `SELECT id, type, title, body, link_path AS "linkPath",
                  read_at AS "readAt", channel, delivery_status AS "deliveryStatus",
                  created_at AS "createdAt"
           FROM notifications
           WHERE recipient_user_id = $1
           ORDER BY created_at DESC
           LIMIT 50`,
          [auth.user.id],
        );
        return res.rows;
      },
    );
    return reply.send({ data: rows });
  });

  app.post('/api/v1/notifications/:id/read', async (req, reply) => {
    const auth = requireAuth(req);
    const id = uuidSchema.parse((req.params as { id: string }).id);

    const updated = await withDbContext(
      pool,
      {
        userId: auth.user.id,
        isSuperAdmin: false,
        requestId: req.id,
      },
      async (client) => {
        const res = await client.query(
          `UPDATE notifications
           SET read_at = COALESCE(read_at, now())
           WHERE id = $1 AND recipient_user_id = $2
           RETURNING id, read_at AS "readAt"`,
          [id, auth.user.id],
        );
        if (!res.rows[0]) {
          throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Notification not found.');
        }
        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'notification.read',
          resourceType: 'notification',
          resourceId: id,
          requestId: req.id,
        });
        return res.rows[0];
      },
    );
    return reply.send({ data: updated });
  });
}
