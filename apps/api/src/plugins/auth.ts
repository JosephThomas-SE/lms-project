import {
  computeEffectiveScopes,
  ERROR_CODES,
  type EffectiveScopes,
  type RoleAssignmentScope,
  type StaffRole,
} from '@sslms/shared';
import type { FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { sha256Hex } from '../lib/crypto.js';
import { AppError } from '../lib/errors.js';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  preferredLocale: 'en' | 'ml';
  isActive: boolean;
}

export interface AuthContext {
  sessionId: string;
  user: AuthUser;
  activeAssignments: RoleAssignmentScope[];
  effectiveScopes: EffectiveScopes;
  primaryRole: StaffRole | null;
}

declare module 'fastify' {
  interface FastifyRequest {
    auth: AuthContext | null;
  }
}

export async function resolveSession(
  pool: Pool,
  rawToken: string | undefined,
): Promise<AuthContext | null> {
  if (!rawToken) return null;
  const tokenHash = sha256Hex(rawToken);

  const sessionRes = await pool.query<{
    session_id: string;
    user_id: string;
    email: string;
    full_name: string;
    preferred_locale: 'en' | 'ml';
    is_active: boolean;
  }>(
    `SELECT s.id AS session_id, u.id AS user_id, u.email, u.full_name, u.preferred_locale, u.is_active
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1
       AND s.revoked_at IS NULL
       AND s.expires_at > now()
     LIMIT 1`,
    [tokenHash],
  );

  const row = sessionRes.rows[0];
  if (!row || !row.is_active) return null;

  const client = await pool.connect();
  let rolesRes;
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.user_id', $1, true)`, [row.user_id]);
    rolesRes = await client.query<{
      id: string;
      user_id: string;
      role: StaffRole;
      diocese_id: string | null;
      forane_id: string | null;
      church_id: string | null;
      starts_at: Date;
      ends_at: Date | null;
      revoked_at: Date | null;
    }>(
      `SELECT id, user_id, role, diocese_id, forane_id, church_id, starts_at, ends_at, revoked_at
       FROM role_assignments
       WHERE user_id = $1
         AND revoked_at IS NULL
         AND starts_at <= now()
         AND (ends_at IS NULL OR ends_at > now())
       ORDER BY created_at ASC`,
      [row.user_id],
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  const activeAssignments: RoleAssignmentScope[] = rolesRes.rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    role: r.role,
    dioceseId: r.diocese_id,
    foraneId: r.forane_id,
    churchId: r.church_id,
    startsAt: r.starts_at.toISOString(),
    endsAt: r.ends_at ? r.ends_at.toISOString() : null,
    revokedAt: r.revoked_at ? r.revoked_at.toISOString() : null,
  }));

  const effectiveScopes = computeEffectiveScopes(activeAssignments);

  const rolePriority: StaffRole[] = [
    'super_admin',
    'diocese_approver',
    'forane_vicar',
    'church_vicar',
    'librarian',
  ];
  const primaryRole =
    rolePriority.find((rp) => activeAssignments.some((a) => a.role === rp)) ?? null;

  return {
    sessionId: row.session_id,
    user: {
      id: row.user_id,
      email: row.email,
      fullName: row.full_name,
      preferredLocale: row.preferred_locale,
      isActive: row.is_active,
    },
    activeAssignments,
    effectiveScopes,
    primaryRole,
  };
}

export function requireAuth(req: FastifyRequest): AuthContext {
  if (!req.auth) {
    throw new AppError(401, ERROR_CODES.UNAUTHENTICATED, 'Authentication required.');
  }
  return req.auth;
}

export function requireOverrideReasonIfSuperAdmin(
  auth: AuthContext,
  hasNormalAccess: boolean,
  reason: string | undefined,
): boolean {
  if (hasNormalAccess) return false;
  if (!auth.effectiveScopes.isSuperAdmin) {
    throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Insufficient permissions for this scope.');
  }
  if (!reason || reason.trim().length < 5) {
    throw new AppError(
      400,
      ERROR_CODES.OVERRIDE_REASON_REQUIRED,
      'Super admin override requires a reason (minimum 5 characters).',
    );
  }
  return true;
}
