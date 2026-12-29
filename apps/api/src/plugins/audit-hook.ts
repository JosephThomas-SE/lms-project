import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { writeAuditLog } from '../lib/audit.js';

/**
 * Global audit trail hook: records every /api/v1/* request/method call
 * (excluding health probes) in the append-only audit_logs table.
 * Never logs passwords, tokens, cookies, or minor PII.
 */
export function registerAuditHook(app: FastifyInstance, pool: Pool): void {
  app.addHook('onResponse', async (req, reply) => {
    const urlPath = req.url.split('?')[0] ?? req.url;
    if (!urlPath.startsWith('/api/v1/') || urlPath.startsWith('/api/v1/health/')) {
      return;
    }

    const client = await pool.connect();
    try {
      await writeAuditLog(client, {
        actorUserId: req.auth?.user.id ?? null,
        actorRole: req.auth?.primaryRole ?? null,
        action: `http.${req.method.toLowerCase()}`,
        resourceType: 'endpoint',
        resourceId: urlPath,
        isOverride: false,
        requestId: req.id,
        diff: {
          method: req.method,
          path: urlPath,
          statusCode: reply.statusCode,
          elapsedMs: Math.round(reply.elapsedTime),
        },
      });
    } catch (err) {
      req.log.error({ err }, 'Failed to write HTTP audit log');
    } finally {
      client.release();
    }
  });
}
