import type { PoolClient } from 'pg';

export interface AuditEntry {
  actorUserId?: string | null;
  actorRole?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  dioceseId?: string | null;
  foraneId?: string | null;
  churchId?: string | null;
  isOverride?: boolean;
  reason?: string | null;
  requestId?: string | null;
  diff?: Record<string, unknown> | null;
}

export async function writeAuditLog(client: PoolClient, entry: AuditEntry): Promise<void> {
  await client.query(
    `INSERT INTO audit_logs
       (actor_user_id, actor_role, action, resource_type, resource_id, diocese_id, forane_id, church_id, is_override, reason, request_id, diff)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb)`,
    [
      entry.actorUserId ?? null,
      entry.actorRole ?? null,
      entry.action,
      entry.resourceType,
      entry.resourceId ?? null,
      entry.dioceseId ?? null,
      entry.foraneId ?? null,
      entry.churchId ?? null,
      entry.isOverride ?? false,
      entry.reason ?? null,
      entry.requestId ?? null,
      entry.diff ? JSON.stringify(entry.diff) : null,
    ],
  );
}
