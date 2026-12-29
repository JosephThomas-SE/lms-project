import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import { ERROR_CODES } from '@sslms/shared';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { ZodError } from 'zod';
import type { AppConfig } from './config.js';
import { AppError } from './lib/errors.js';
import { registerAuditHook } from './plugins/audit-hook.js';
import { resolveSession } from './plugins/auth.js';
import { registerAuditRoutes } from './routes/audit.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerCatalogRoutes } from './routes/catalog.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerImportRoutes } from './routes/imports.js';
import { registerLoanRoutes } from './routes/loans.js';
import { registerMemberRoutes } from './routes/members.js';
import { registerNotificationRoutes } from './routes/notifications.js';
import { registerOrgRoutes } from './routes/org.js';
import { registerQrRoutes } from './routes/qr.js';
import { registerReportRoutes } from './routes/reports.js';
import { registerRequestRoutes } from './routes/requests.js';
import { registerUserAndRoleRoutes } from './routes/users.js';

export async function buildApp(config: AppConfig, pool: Pool): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      redact: [
        'req.headers.authorization',
        'req.headers.cookie',
        'body.password',
        'body.newPassword',
        'body.token',
      ],
    },
    trustProxy: true,
  });

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
      },
    },
  });

  const allowedOrigins = config.CORS_ORIGIN.split(',').map((o) => o.trim());
  await app.register(cors, {
    origin: allowedOrigins,
    credentials: true,
  });

  await app.register(cookie);
  await app.register(multipart, {
    limits: {
      fileSize: 5 * 1024 * 1024, // 5 MB max import file
      files: 1,
    },
  });

  await app.register(rateLimit, {
    max: 120,
    timeWindow: '1 minute',
  });

  app.decorateRequest('auth', null);

  app.addHook('onRequest', async (req) => {
    const rawToken = req.cookies[config.SESSION_COOKIE_NAME];
    req.auth = await resolveSession(pool, rawToken);
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) {
      return reply.status(err.statusCode).send({
        error: {
          code: err.code,
          message: err.message,
          requestId: req.id,
          ...(err.details ? { details: err.details } : {}),
        },
      });
    }
    if (err instanceof ZodError) {
      return reply.status(400).send({
        error: {
          code: ERROR_CODES.VALIDATION_ERROR,
          message: 'Validation failed.',
          requestId: req.id,
          details: err.flatten(),
        },
      });
    }
    const pgErr = err as { code?: string; statusCode?: number; message?: string };
    if (pgErr.code === '23505') {
      return reply.status(409).send({
        error: {
          code: ERROR_CODES.CONFLICT,
          message: 'A record with this unique value already exists.',
          requestId: req.id,
        },
      });
    }
    if (pgErr.statusCode === 429) {
      return reply.status(429).send({
        error: {
          code: ERROR_CODES.RATE_LIMITED,
          message: 'Too many requests. Please slow down.',
          requestId: req.id,
        },
      });
    }
    req.log.error(err);
    return reply.status(500).send({
      error: {
        code: ERROR_CODES.INTERNAL_ERROR,
        message: 'Internal server error.',
        requestId: req.id,
      },
    });
  });

  registerAuditHook(app, pool);
  registerHealthRoutes(app, pool);
  registerAuthRoutes(app, pool, config);
  registerOrgRoutes(app, pool);
  registerUserAndRoleRoutes(app, pool);
  registerAuditRoutes(app, pool);
  registerCatalogRoutes(app, pool);
  registerImportRoutes(app, pool);
  registerMemberRoutes(app, pool);
  registerLoanRoutes(app, pool);
  registerQrRoutes(app, pool);
  registerRequestRoutes(app, pool);
  registerNotificationRoutes(app, pool);
  registerReportRoutes(app, pool);

  return app;
}
