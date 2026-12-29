import { hash, verify } from '@node-rs/argon2';
import {
  ERROR_CODES,
  forgotPasswordInputSchema,
  loginInputSchema,
  resetPasswordInputSchema,
} from '@sslms/shared';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import type { AppConfig } from '../config.js';
import { writeAuditLog } from '../lib/audit.js';
import { generateOpaqueToken, sha256Hex } from '../lib/crypto.js';
import { AppError } from '../lib/errors.js';
import { requireAuth, resolveSession } from '../plugins/auth.js';

export function registerAuthRoutes(app: FastifyInstance, pool: Pool, config: AppConfig): void {
  app.post(
    '/api/v1/auth/login',
    {
      config: {
        rateLimit: {
          max: 15,
          timeWindow: '1 minute',
        },
      },
    },
    async (req, reply) => {
      const parsed = loginInputSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Invalid email or password format.');
      }

      const email = parsed.data.email.toLowerCase();
      const password = parsed.data.password;

      const userRes = await pool.query<{
        id: string;
        email: string;
        full_name: string;
        password_hash: string;
        preferred_locale: 'en' | 'ml';
        is_active: boolean;
        failed_login_count: number;
        locked_until: Date | null;
      }>(
        `SELECT id, email, full_name, password_hash, preferred_locale, is_active, failed_login_count, locked_until
         FROM users
         WHERE lower(email) = $1
         LIMIT 1`,
        [email],
      );

      const user = userRes.rows[0];
      if (!user) {
        const client = await pool.connect();
        try {
          await writeAuditLog(client, {
            action: 'auth.login_failed',
            resourceType: 'user',
            requestId: req.id,
            diff: { reason: 'unknown_email' },
          });
        } finally {
          client.release();
        }
        throw new AppError(401, ERROR_CODES.INVALID_CREDENTIALS, 'Invalid email or password.');
      }

      if (!user.is_active) {
        const client = await pool.connect();
        try {
          await writeAuditLog(client, {
            actorUserId: user.id,
            action: 'auth.login_failed',
            resourceType: 'user',
            resourceId: user.id,
            requestId: req.id,
            diff: { reason: 'account_inactive' },
          });
        } finally {
          client.release();
        }
        throw new AppError(403, ERROR_CODES.ACCOUNT_INACTIVE, 'This account is inactive.');
      }

      if (user.locked_until && user.locked_until.getTime() > Date.now()) {
        const client = await pool.connect();
        try {
          await writeAuditLog(client, {
            actorUserId: user.id,
            action: 'auth.login_failed',
            resourceType: 'user',
            resourceId: user.id,
            requestId: req.id,
            diff: { reason: 'account_locked' },
          });
        } finally {
          client.release();
        }
        throw new AppError(
          423,
          ERROR_CODES.ACCOUNT_LOCKED,
          'Account temporarily locked due to repeated failed attempts.',
        );
      }

      const valid = await verify(user.password_hash, password);
      if (!valid) {
        const nextCount = user.failed_login_count + 1;
        const lockUntil =
          nextCount >= config.MAX_FAILED_LOGINS
            ? new Date(Date.now() + config.LOCKOUT_MINUTES * 60_000)
            : null;
        const client = await pool.connect();
        try {
          await client.query(
            `UPDATE users SET failed_login_count = $1, locked_until = $2, updated_at = now() WHERE id = $3`,
            [nextCount, lockUntil, user.id],
          );
          await writeAuditLog(client, {
            actorUserId: user.id,
            action: 'auth.login_failed',
            resourceType: 'user',
            resourceId: user.id,
            requestId: req.id,
            diff: { reason: 'invalid_password', failedCount: nextCount, locked: !!lockUntil },
          });
        } finally {
          client.release();
        }
        throw new AppError(401, ERROR_CODES.INVALID_CREDENTIALS, 'Invalid email or password.');
      }

      const rawToken = generateOpaqueToken(32);
      const tokenHash = sha256Hex(rawToken);
      const expiresAt = new Date(Date.now() + config.SESSION_TTL_HOURS * 3600_000);
      const ipHash = req.ip ? sha256Hex(req.ip) : null;
      const userAgent =
        typeof req.headers['user-agent'] === 'string'
          ? req.headers['user-agent'].slice(0, 255)
          : null;

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(
          `UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = now(), updated_at = now() WHERE id = $1`,
          [user.id],
        );
        await client.query(
          `INSERT INTO sessions (user_id, token_hash, expires_at, ip_hash, user_agent)
           VALUES ($1, $2, $3, $4, $5)`,
          [user.id, tokenHash, expiresAt, ipHash, userAgent],
        );
        await writeAuditLog(client, {
          actorUserId: user.id,
          action: 'auth.login',
          resourceType: 'user',
          resourceId: user.id,
          requestId: req.id,
        });
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }

      const authCtx = await resolveSession(pool, rawToken);
      reply.setCookie(config.SESSION_COOKIE_NAME, rawToken, {
        httpOnly: true,
        sameSite: 'lax',
        secure: config.COOKIE_SECURE,
        path: '/',
        expires: expiresAt,
      });

      return reply.send({
        user: authCtx!.user,
        primaryRole: authCtx!.primaryRole,
        activeAssignments: authCtx!.activeAssignments,
        effectiveScopes: authCtx!.effectiveScopes,
      });
    },
  );

  app.post('/api/v1/auth/logout', async (req, reply) => {
    const rawToken = req.cookies[config.SESSION_COOKIE_NAME];
    if (rawToken) {
      const tokenHash = sha256Hex(rawToken);
      const client = await pool.connect();
      try {
        await client.query(
          `UPDATE sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL`,
          [tokenHash],
        );
        await writeAuditLog(client, {
          actorUserId: req.auth?.user.id ?? null,
          actorRole: req.auth?.primaryRole ?? null,
          action: 'auth.logout',
          resourceType: 'session',
          resourceId: req.auth?.sessionId ?? null,
          requestId: req.id,
        });
      } finally {
        client.release();
      }
    }
    reply.clearCookie(config.SESSION_COOKIE_NAME, { path: '/' });
    return reply.send({ status: 'ok' });
  });

  app.get('/api/v1/auth/me', async (req, reply) => {
    const auth = requireAuth(req);
    return reply.send({
      user: auth.user,
      primaryRole: auth.primaryRole,
      activeAssignments: auth.activeAssignments,
      effectiveScopes: auth.effectiveScopes,
    });
  });

  app.post(
    '/api/v1/auth/forgot-password',
    {
      config: {
        rateLimit: {
          max: 5,
          timeWindow: '15 minutes',
        },
      },
    },
    async (req, reply) => {
      const parsed = forgotPasswordInputSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Invalid email address.');
      }
      // Always return 200 to prevent account enumeration.
      // When SMTP is not configured, an admin/vicar can issue a single-use reset link.
      return reply.send({
        status: 'ok',
        message: 'If the account exists, contact your vicar or diocese administrator for a reset link.',
      });
    },
  );

  app.post(
    '/api/v1/auth/reset-password',
    {
      config: {
        rateLimit: {
          max: 10,
          timeWindow: '15 minutes',
        },
      },
    },
    async (req, reply) => {
      const parsed = resetPasswordInputSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Invalid reset token or password.');
      }
      const tokenHash = sha256Hex(parsed.data.token);
      const newHash = await hash(parsed.data.newPassword);

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const tokRes = await client.query<{ id: string; user_id: string }>(
          `SELECT id, user_id FROM password_reset_tokens
           WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
           FOR UPDATE`,
          [tokenHash],
        );
        const tok = tokRes.rows[0];
        if (!tok) {
          throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Reset token is invalid or expired.');
        }

        await client.query(
          `UPDATE users SET password_hash = $1, failed_login_count = 0, locked_until = NULL, updated_at = now() WHERE id = $2`,
          [newHash, tok.user_id],
        );
        await client.query(`UPDATE password_reset_tokens SET used_at = now() WHERE id = $1`, [
          tok.id,
        ]);
        // Revoke all active sessions after password reset
        await client.query(
          `UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`,
          [tok.user_id],
        );
        await writeAuditLog(client, {
          actorUserId: tok.user_id,
          action: 'auth.password_reset',
          resourceType: 'user',
          resourceId: tok.user_id,
          requestId: req.id,
        });
        await client.query('COMMIT');
        return reply.send({ status: 'ok' });
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
  );
}
