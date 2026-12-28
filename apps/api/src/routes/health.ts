import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';

export function registerHealthRoutes(app: FastifyInstance, pool: Pool): void {
  app.get('/api/v1/health/live', async (_req, reply) => {
    return reply.send({ status: 'ok' });
  });

  app.get('/api/v1/health/ready', async (_req, reply) => {
    try {
      await pool.query('SELECT 1');
      return reply.send({ status: 'ok', db: 'connected' });
    } catch {
      return reply.status(503).send({
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Database is not ready.',
        },
      });
    }
  });
}
