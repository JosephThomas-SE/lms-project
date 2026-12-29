import {
  canTransition,
  createRequestSchema,
  ERROR_CODES,
  requiresReason,
  transitionRequestSchema,
  uuidSchema,
  type RequestStatus,
  type RequestType,
} from '@sslms/shared';
import type { FastifyInstance } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { withDbContext } from '../db/pool.js';
import { writeAuditLog } from '../lib/audit.js';
import { AppError } from '../lib/errors.js';
import { defaultNotificationProvider } from '../lib/notifications.js';
import { requireAuth } from '../plugins/auth.js';

async function appendRequestEvent(
  client: PoolClient,
  params: {
    requestId: string;
    fromStatus: string | null;
    toStatus: string;
    actorUserId: string;
    actorRole: string | null;
    reason?: string | null;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  await client.query(
    `INSERT INTO request_events (request_id, from_status, to_status, actor_user_id, actor_role, reason, metadata)
     VALUES ($1, $2::request_status, $3::request_status, $4, $5, $6, $7::jsonb)`,
    [
      params.requestId,
      params.fromStatus,
      params.toStatus,
      params.actorUserId,
      params.actorRole,
      params.reason ?? null,
      JSON.stringify(params.metadata ?? {}),
    ],
  );
}

export function registerRequestRoutes(app: FastifyInstance, pool: Pool): void {
  // List inter-church requests visible in actor's scope
  app.get('/api/v1/requests', async (req, reply) => {
    const auth = requireAuth(req);
    const statusFilter = (req.query as { status?: string }).status ?? '';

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
          `SELECT r.id, r.request_type AS "requestType", r.status,
                  r.requested_title_id AS "requestedTitleId",
                  t.title AS "bookTitle", t.author AS "bookAuthor",
                  r.copy_id AS "copyId", cp.accession_code AS "copyCode",
                  r.requester_church_id AS "requesterChurchId", rc.name AS "requesterChurchName",
                  r.requester_forane_id AS "requesterForaneId",
                  r.owner_church_id AS "ownerChurchId", oc.name AS "ownerChurchName",
                  r.owner_forane_id AS "ownerForaneId",
                  r.requested_by AS "requestedBy", ru.full_name AS "requestedByName",
                  r.reason, r.rejection_reason AS "rejectionReason",
                  r.due_at AS "dueAt", r.expires_at AS "expiresAt",
                  r.created_at AS "createdAt", r.updated_at AS "updatedAt"
           FROM inter_church_requests r
           JOIN titles t ON t.id = r.requested_title_id
           JOIN churches rc ON rc.id = r.requester_church_id
           JOIN churches oc ON oc.id = r.owner_church_id
           JOIN users ru ON ru.id = r.requested_by
           LEFT JOIN copies cp ON cp.id = r.copy_id
           WHERE ($1 = '' OR r.status::text = $1)
           ORDER BY r.created_at DESC
           LIMIT 100`,
          [statusFilter],
        );
        return res.rows;
      },
    );
    return reply.send({ data: rows });
  });

  // Get single request + immutable event timeline (one-screen approval view)
  app.get('/api/v1/requests/:id', async (req, reply) => {
    const auth = requireAuth(req);
    const id = uuidSchema.parse((req.params as { id: string }).id);

    const data = await withDbContext(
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
        const rRes = await client.query(
          `SELECT r.id, r.request_type AS "requestType", r.status,
                  r.requested_title_id AS "requestedTitleId",
                  t.title AS "bookTitle", t.author AS "bookAuthor",
                  r.copy_id AS "copyId", cp.accession_code AS "copyCode",
                  r.requester_church_id AS "requesterChurchId", rc.name AS "requesterChurchName",
                  r.owner_church_id AS "ownerChurchId", oc.name AS "ownerChurchName",
                  r.requester_forane_id AS "requesterForaneId",
                  r.owner_forane_id AS "ownerForaneId",
                  r.requested_by AS "requestedBy", ru.full_name AS "requestedByName",
                  r.reason, r.rejection_reason AS "rejectionReason",
                  r.due_at AS "dueAt", r.expires_at AS "expiresAt",
                  r.dispatched_at AS "dispatchedAt", r.received_at AS "receivedAt",
                  r.return_dispatched_at AS "returnDispatchedAt", r.returned_at AS "returnedAt",
                  r.created_at AS "createdAt"
           FROM inter_church_requests r
           JOIN titles t ON t.id = r.requested_title_id
           JOIN churches rc ON rc.id = r.requester_church_id
           JOIN churches oc ON oc.id = r.owner_church_id
           JOIN users ru ON ru.id = r.requested_by
           LEFT JOIN copies cp ON cp.id = r.copy_id
           WHERE r.id = $1`,
          [id],
        );
        const reqRow = rRes.rows[0];
        if (!reqRow) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Request not found in your scope.');

        const evRes = await client.query(
          `SELECT e.id, e.from_status AS "fromStatus", e.to_status AS "toStatus",
                  e.actor_user_id AS "actorUserId", u.full_name AS "actorName",
                  e.actor_role AS "actorRole", e.reason, e.metadata, e.created_at AS "createdAt"
           FROM request_events e
           JOIN users u ON u.id = e.actor_user_id
           WHERE e.request_id = $1
           ORDER BY e.created_at ASC`,
          [id],
        );
        return { ...reqRow, events: evRes.rows };
      },
    );
    return reply.send({ data });
  });

  // Create same_forane or cross_forane request (church_vicar, forane_vicar, or super_admin; NOT librarian)
  app.post('/api/v1/requests', async (req, reply) => {
    const auth = requireAuth(req);
    const { isSuperAdmin, churchVicarIds } = auth.effectiveScopes;
    if (!isSuperAdmin && churchVicarIds.length === 0) {
      throw new AppError(
        403,
        ERROR_CODES.FORBIDDEN,
        'Only a church vicar, forane vicar (for their seat church), or super admin can raise inter-church requests.',
      );
    }

    const parsed = createRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Invalid request payload.', parsed.error.flatten());
    }

    const requesterChurchId = parsed.data.requesterChurchId ?? churchVicarIds[0] ?? null;
    if (!requesterChurchId) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'requesterChurchId is required.');
    }
    const isOverride = !churchVicarIds.includes(requesterChurchId);
    if (isOverride) {
      if (!isSuperAdmin) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Cannot request on behalf of another church.');
      }
      if (!parsed.data.reason || parsed.data.reason.trim().length < 5) {
        throw new AppError(
          400,
          ERROR_CODES.OVERRIDE_REASON_REQUIRED,
          'Super admin override requires a reason (minimum 5 characters).',
        );
      }
    }

    const created = await withDbContext(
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
        // Look up requester church & owner title safely (note: owner title lookup uses fn_cross_church_availability)
        const rcRes = await client.query<{
          id: string;
          diocese_id: string;
          forane_id: string;
        }>(`SELECT id, diocese_id, forane_id FROM churches WHERE id = $1`, [requesterChurchId]);
        const rc = rcRes.rows[0];
        if (!rc) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Requester church not found.');

        const ownerRes = await client.query<{
          title_id: string;
          diocese_id: string;
          forane_id: string;
          church_id: string;
        }>(
          `SELECT title_id, diocese_id, forane_id, church_id
           FROM fn_cross_church_availability($1, NULL, '', '', '', '', false, 50)
           WHERE title_id = $2
           LIMIT 1`,
          [rc.diocese_id, parsed.data.requestedTitleId],
        );
        const owner = ownerRes.rows[0];
        if (!owner) {
          throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Requested title not found in this diocese.');
        }
        if (owner.church_id === rc.id) {
          throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Cannot request a book from your own church.');
        }

        const requestType: RequestType =
          owner.forane_id === rc.forane_id ? 'same_forane' : 'cross_forane';
        const initialStatus: RequestStatus =
          requestType === 'same_forane' ? 'requested' : 'pending_forane_endorsement';
        const expiresAt = new Date(Date.now() + 7 * 86_400_000);

        const ins = await client.query<{ id: string }>(
          `INSERT INTO inter_church_requests
             (request_type, requester_diocese_id, requester_forane_id, requester_church_id,
              owner_diocese_id, owner_forane_id, owner_church_id, requested_title_id,
              status, requested_by, reason, expires_at)
           VALUES ($1::request_type, $2, $3, $4, $5, $6, $7, $8, $9::request_status, $10, $11, $12)
           RETURNING id, request_type AS "requestType", status, expires_at AS "expiresAt"`,
          [
            requestType,
            rc.diocese_id,
            rc.forane_id,
            rc.id,
            owner.diocese_id,
            owner.forane_id,
            owner.church_id,
            owner.title_id,
            initialStatus,
            auth.user.id,
            parsed.data.reason ?? null,
            expiresAt,
          ],
        );
        const row = ins.rows[0]!;

        await appendRequestEvent(client, {
          requestId: row.id,
          fromStatus: null,
          toStatus: initialStatus,
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          reason: parsed.data.reason ?? null,
          metadata: { requestType },
        });
        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'request.create',
          resourceType: 'inter_church_request',
          resourceId: row.id,
          dioceseId: rc.diocese_id,
          foraneId: rc.forane_id,
          churchId: rc.id,
          isOverride,
          reason: parsed.data.reason ?? null,
          requestId: req.id,
          diff: { requestType, initialStatus, ownerChurchId: owner.church_id },
        });

        return row;
      },
    );

    return reply.status(201).send({ data: created });
  });

  // Explicit state-machine transition endpoint
  app.post('/api/v1/requests/:id/transition', async (req, reply) => {
    const auth = requireAuth(req);
    const id = uuidSchema.parse((req.params as { id: string }).id);
    const parsed = transitionRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Invalid transition payload.', parsed.error.flatten());
    }

    const { toStatus, copyId, reason } = parsed.data;
    if (requiresReason(toStatus) && (!reason || reason.trim().length < 5)) {
      throw new AppError(
        400,
        ERROR_CODES.VALIDATION_ERROR,
        `A reason (minimum 5 characters) is required when transitioning to "${toStatus}".`,
      );
    }

    const result = await withDbContext(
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
        const rRes = await client.query<{
          id: string;
          request_type: RequestType;
          status: RequestStatus;
          requester_diocese_id: string;
          requester_forane_id: string;
          requester_church_id: string;
          owner_diocese_id: string;
          owner_forane_id: string;
          owner_church_id: string;
          requested_title_id: string;
          copy_id: string | null;
          requested_by: string;
        }>(`SELECT * FROM inter_church_requests WHERE id = $1 FOR UPDATE`, [id]);

        const r = rRes.rows[0];
        if (!r) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Request not found in your scope.');

        if (!canTransition(r.request_type, r.status, toStatus)) {
          throw new AppError(
            409,
            ERROR_CODES.INVALID_STATE_TRANSITION,
            `Cannot transition ${r.request_type} request from "${r.status}" to "${toStatus}".`,
          );
        }

        // Anti-self-approval invariant: nobody may approve/endorse their own request
        const isApprovalStep =
          toStatus === 'approved' ||
          toStatus === 'pending_diocese_approval' ||
          (toStatus === 'rejected' &&
            (r.status === 'pending_forane_approval' ||
              r.status === 'pending_diocese_approval' ||
              r.status === 'pending_forane_endorsement'));

        if (isApprovalStep && r.requested_by === auth.user.id && !auth.effectiveScopes.isSuperAdmin) {
          throw new AppError(
            403,
            ERROR_CODES.FORBIDDEN_SELF_APPROVAL,
            'You cannot approve or decide your own request.',
          );
        }

        // Check seat-church escalation for same_forane approval
        const seatRes = await client.query<{ seat_church_id: string | null }>(
          `SELECT seat_church_id FROM foranes WHERE id = $1`,
          [r.owner_forane_id],
        );
        const seatChurchId = seatRes.rows[0]?.seat_church_id ?? null;
        const isSeatEscalation =
          seatChurchId !== null &&
          (r.requester_church_id === seatChurchId || r.owner_church_id === seatChurchId);

        // Role / party authorization per transition
        const { isSuperAdmin, dioceseApproverIds, foraneVicarIds, churchVicarIds, churchIds } =
          auth.effectiveScopes;

        const isOwnerVicar = churchVicarIds.includes(r.owner_church_id);
        const isOwnerStaff = churchIds.includes(r.owner_church_id);
        const isRequesterVicar = churchVicarIds.includes(r.requester_church_id);
        const isRequesterStaff = churchIds.includes(r.requester_church_id);
        const isForaneApprover = foraneVicarIds.includes(r.owner_forane_id);
        const isDioceseApprover =
          dioceseApproverIds.includes(r.owner_diocese_id) ||
          dioceseApproverIds.includes(r.requester_diocese_id);

        let authorized = isSuperAdmin;
        if (!authorized) {
          if (toStatus === 'owner_confirmed') {
            authorized = isOwnerVicar || isOwnerStaff;
          } else if (toStatus === 'approved') {
            if (r.request_type === 'same_forane') {
              authorized = isSeatEscalation ? isDioceseApprover : isForaneApprover;
            } else {
              authorized = isDioceseApprover;
            }
          } else if (toStatus === 'pending_diocese_approval') {
            authorized = foraneVicarIds.includes(r.requester_forane_id) || isDioceseApprover;
          } else if (toStatus === 'dispatched') {
            authorized = isOwnerVicar || isOwnerStaff;
          } else if (toStatus === 'received' || toStatus === 'return_dispatched') {
            authorized = isRequesterVicar || isRequesterStaff;
          } else if (toStatus === 'returned') {
            authorized = isOwnerVicar || isOwnerStaff;
          } else if (toStatus === 'cancelled') {
            authorized = isRequesterVicar || isOwnerVicar;
          } else if (toStatus === 'rejected') {
            if (r.status === 'requested') authorized = isOwnerVicar;
            else if (r.status === 'pending_forane_approval')
              authorized = isSeatEscalation ? isDioceseApprover : isForaneApprover;
            else if (r.status === 'pending_forane_endorsement')
              authorized = foraneVicarIds.includes(r.requester_forane_id) || isDioceseApprover;
            else if (r.status === 'pending_diocese_approval') authorized = isDioceseApprover;
            else if (r.status === 'approved') authorized = isOwnerVicar;
          } else if (toStatus === 'lost' || toStatus === 'damaged') {
            authorized = isOwnerVicar || isRequesterVicar;
          }
        }

        if (!authorized) {
          throw new AppError(
            403,
            ERROR_CODES.FORBIDDEN,
            `You are not authorized to perform "${toStatus}" on this request.`,
          );
        }

        const isOverride =
          isSuperAdmin &&
          !isOwnerStaff &&
          !isRequesterStaff &&
          !isForaneApprover &&
          !isDioceseApprover;
        if (isOverride && (!reason || reason.trim().length < 5)) {
          throw new AppError(
            400,
            ERROR_CODES.OVERRIDE_REASON_REQUIRED,
            'Super admin override requires a reason (minimum 5 characters).',
          );
        }

        let effectiveCopyId = r.copy_id;
        let finalStatus: RequestStatus = toStatus;

        // Owner confirms copy availability -> lock copy row atomically
        if (toStatus === 'owner_confirmed') {
          const targetCopyId = copyId ?? r.copy_id;
          if (!targetCopyId) {
            throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'copyId is required to confirm availability.');
          }
          const cRes = await client.query<{ id: string; status: string; title_id: string; church_id: string }>(
            `SELECT id, status, title_id, church_id FROM copies WHERE id = $1 FOR UPDATE`,
            [targetCopyId],
          );
          const copy = cRes.rows[0];
          if (!copy || copy.church_id !== r.owner_church_id || copy.title_id !== r.requested_title_id) {
            throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Copy does not match requested title/church.');
          }
          if (copy.status !== 'available') {
            throw new AppError(
              409,
              ERROR_CODES.CONFLICT_COPY_UNAVAILABLE,
              `Copy is currently "${copy.status}" and cannot be reserved.`,
            );
          }
          await client.query(
            `UPDATE copies SET status = 'reserved', updated_at = now() WHERE id = $1`,
            [copy.id],
          );
          effectiveCopyId = copy.id;

          // Auto-route same_forane to approval (or diocese if seat church escalated)
          if (r.request_type === 'same_forane') {
            finalStatus = isSeatEscalation
              ? 'pending_diocese_approval'
              : 'pending_forane_approval';
          }
        } else if (toStatus === 'dispatched' && effectiveCopyId) {
          await client.query(
            `UPDATE copies SET status = 'lent_inter_church', updated_at = now() WHERE id = $1`,
            [effectiveCopyId],
          );
        } else if (
          (toStatus === 'returned' || toStatus === 'rejected' || toStatus === 'cancelled' || toStatus === 'expired') &&
          effectiveCopyId
        ) {
          await client.query(
            `UPDATE copies SET status = 'available', updated_at = now() WHERE id = $1 AND status IN ('reserved', 'lent_inter_church')`,
            [effectiveCopyId],
          );
        } else if ((toStatus === 'lost' || toStatus === 'damaged') && effectiveCopyId) {
          await client.query(
            `UPDATE copies SET status = $1::copy_status, condition = $1::copy_condition, updated_at = now() WHERE id = $2`,
            [toStatus, effectiveCopyId],
          );
        }

        const dueAtSql =
          finalStatus === 'received' ? `now() + interval '30 days'` : `due_at`;

        await client.query(
          `UPDATE inter_church_requests
           SET status = $1::request_status,
               copy_id = $2,
               rejection_reason = CASE WHEN $1 = 'rejected' THEN $3 ELSE rejection_reason END,
               dispatched_at = CASE WHEN $1 = 'dispatched' THEN now() ELSE dispatched_at END,
               received_at = CASE WHEN $1 = 'received' THEN now() ELSE received_at END,
               return_dispatched_at = CASE WHEN $1 = 'return_dispatched' THEN now() ELSE return_dispatched_at END,
               returned_at = CASE WHEN $1 = 'returned' THEN now() ELSE returned_at END,
               due_at = ${dueAtSql},
               updated_at = now()
           WHERE id = $4`,
          [finalStatus, effectiveCopyId, reason ?? null, id],
        );

        await appendRequestEvent(client, {
          requestId: id,
          fromStatus: r.status,
          toStatus,
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          reason: reason ?? null,
          metadata: { copyId: effectiveCopyId },
        });
        if (finalStatus !== toStatus) {
          await appendRequestEvent(client, {
            requestId: id,
            fromStatus: toStatus,
            toStatus: finalStatus,
            actorUserId: auth.user.id,
            actorRole: 'system',
            reason: isSeatEscalation ? 'Escalated to diocese approver (Forane seat church)' : 'Auto-routed for Forane approval',
            metadata: { autoRouted: true, isSeatEscalation },
          });
        }

        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: `request.transition.${finalStatus}`,
          resourceType: 'inter_church_request',
          resourceId: id,
          dioceseId: r.owner_diocese_id,
          foraneId: r.owner_forane_id,
          churchId: r.owner_church_id,
          isOverride,
          reason: reason ?? null,
          requestId: req.id,
          diff: { fromStatus: r.status, requestedTo: toStatus, finalStatus, copyId: effectiveCopyId },
        });

        await defaultNotificationProvider.send(client, {
          recipientUserId: r.requested_by,
          type: 'request_status_changed',
          title: `Request updated: ${finalStatus}`,
          body: `Your inter-church request moved from ${r.status} to ${finalStatus}.`,
          linkPath: '/requests',
        });

        return { id, fromStatus: r.status, status: finalStatus, copyId: effectiveCopyId };
      },
    );

    return reply.send({ data: result });
  });
}
