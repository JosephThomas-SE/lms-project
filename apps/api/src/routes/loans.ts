import {
  createLoanSchema,
  ERROR_CODES,
  returnLoanSchema,
  updateLoanStatusSchema,
  uuidSchema,
} from '@sslms/shared';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { withDbContext } from '../db/pool.js';
import { writeAuditLog } from '../lib/audit.js';
import { AppError } from '../lib/errors.js';
import { requireAuth, requireOverrideReasonIfSuperAdmin } from '../plugins/auth.js';

export function registerLoanRoutes(app: FastifyInstance, pool: Pool): void {
  // List own-church loans (with automatic overdue projection check)
  app.get('/api/v1/loans', async (req, reply) => {
    const auth = requireAuth(req);
    if (auth.effectiveScopes.churchIds.length === 0) {
      requireOverrideReasonIfSuperAdmin(auth, false, (req.query as { reason?: string }).reason);
    }
    const statusFilter = (req.query as { status?: string }).status ?? '';

    const rows = await withDbContext(
      pool,
      {
        userId: auth.user.id,
        isSuperAdmin: auth.effectiveScopes.isSuperAdmin,
        churchIds: auth.effectiveScopes.churchIds,
        requestId: req.id,
      },
      async (client) => {
        const res = await client.query(
          `SELECT l.id, l.copy_id AS "copyId", cp.accession_code AS "accessionCode",
                  t.title AS "bookTitle", t.author AS "bookAuthor",
                  l.member_id AS "memberId", m.full_name AS "memberName", m.class_label AS "classLabel",
                  l.issued_at AS "issuedAt", l.due_at AS "dueAt", l.returned_at AS "returnedAt",
                  CASE
                    WHEN l.status = 'active' AND l.due_at < now() THEN 'overdue'
                    ELSE l.status::text
                  END AS status,
                  l.notes
           FROM loans l
           JOIN copies cp ON cp.id = l.copy_id
           JOIN titles t ON t.id = cp.title_id
           JOIN members m ON m.id = l.member_id
           WHERE ($1 = '' OR l.status::text = $1 OR ($1 = 'overdue' AND l.status = 'active' AND l.due_at < now()))
           ORDER BY l.issued_at DESC
           LIMIT 200`,
          [statusFilter],
        );
        return res.rows;
      },
    );
    return reply.send({ data: rows });
  });

  // Issue a local loan (atomic SELECT ... FOR UPDATE + partial unique index guard)
  app.post('/api/v1/loans', async (req, reply) => {
    const auth = requireAuth(req);
    const parsed = createLoanSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Invalid loan data.', parsed.error.flatten());
    }
    if (auth.effectiveScopes.churchIds.length === 0) {
      requireOverrideReasonIfSuperAdmin(auth, false, (req.body as { reason?: string })?.reason);
    }

    const loan = await withDbContext(
      pool,
      {
        userId: auth.user.id,
        isSuperAdmin: auth.effectiveScopes.isSuperAdmin,
        churchIds: auth.effectiveScopes.churchIds,
        requestId: req.id,
      },
      async (client) => {
        // Lock the physical copy row first to prevent concurrent double-lending
        const copyRes = await client.query<{
          id: string;
          diocese_id: string;
          forane_id: string;
          church_id: string;
          status: string;
          archived_at: Date | null;
        }>(
          `SELECT id, diocese_id, forane_id, church_id, status, archived_at
           FROM copies WHERE id = $1 FOR UPDATE`,
          [parsed.data.copyId],
        );
        const copy = copyRes.rows[0];
        if (!copy || copy.archived_at) {
          throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Copy not found in your church.');
        }
        if (copy.status !== 'available') {
          throw new AppError(
            409,
            ERROR_CODES.CONFLICT_COPY_UNAVAILABLE,
            `Copy is currently "${copy.status}" and cannot be lent.`,
          );
        }

        const memberRes = await client.query<{ id: string; church_id: string; anonymized_at: Date | null }>(
          `SELECT id, church_id, anonymized_at FROM members WHERE id = $1 AND archived_at IS NULL`,
          [parsed.data.memberId],
        );
        const member = memberRes.rows[0];
        if (!member || member.church_id !== copy.church_id || member.anonymized_at) {
          throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Member not found or inactive in this church.');
        }

        const settingsRes = await client.query<{ default_loan_days: number }>(
          `SELECT default_loan_days FROM retention_settings WHERE scope_type = 'system' LIMIT 1`,
        );
        const defaultDays = settingsRes.rows[0]?.default_loan_days ?? 14;
        const dueAt = parsed.data.dueAt
          ? new Date(parsed.data.dueAt)
          : new Date(Date.now() + defaultDays * 86_400_000);

        const ins = await client.query(
          `INSERT INTO loans
             (diocese_id, forane_id, church_id, copy_id, member_id, issued_by, due_at, notes)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING id, copy_id AS "copyId", member_id AS "memberId",
                     issued_at AS "issuedAt", due_at AS "dueAt", status`,
          [
            copy.diocese_id,
            copy.forane_id,
            copy.church_id,
            copy.id,
            member.id,
            auth.user.id,
            dueAt,
            parsed.data.notes ?? null,
          ],
        );
        await client.query(
          `UPDATE copies SET status = 'lent_local', updated_at = now() WHERE id = $1`,
          [copy.id],
        );
        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'loan.issue',
          resourceType: 'loan',
          resourceId: ins.rows[0]!.id as string,
          dioceseId: copy.diocese_id,
          foraneId: copy.forane_id,
          churchId: copy.church_id,
          requestId: req.id,
          diff: { copyId: copy.id },
        });
        return ins.rows[0];
      },
    );

    return reply.status(201).send({ data: loan });
  });

  // Return a local loan
  app.post('/api/v1/loans/:id/return', async (req, reply) => {
    const auth = requireAuth(req);
    const id = uuidSchema.parse((req.params as { id: string }).id);
    const parsed = returnLoanSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Invalid return data.', parsed.error.flatten());
    }
    if (auth.effectiveScopes.churchIds.length === 0) {
      requireOverrideReasonIfSuperAdmin(auth, false, (req.body as { reason?: string })?.reason);
    }

    const updated = await withDbContext(
      pool,
      {
        userId: auth.user.id,
        isSuperAdmin: auth.effectiveScopes.isSuperAdmin,
        churchIds: auth.effectiveScopes.churchIds,
        requestId: req.id,
      },
      async (client) => {
        const loanRes = await client.query<{
          id: string;
          copy_id: string;
          diocese_id: string;
          forane_id: string;
          church_id: string;
          status: string;
        }>(
          `SELECT id, copy_id, diocese_id, forane_id, church_id, status FROM loans WHERE id = $1 FOR UPDATE`,
          [id],
        );
        const loan = loanRes.rows[0];
        if (!loan) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Loan not found.');
        if (!['active', 'overdue'].includes(loan.status)) {
          throw new AppError(409, ERROR_CODES.CONFLICT, `Loan is already "${loan.status}".`);
        }

        const nextCopyStatus =
          parsed.data.condition === 'lost'
            ? 'lost'
            : parsed.data.condition === 'damaged'
              ? 'damaged'
              : 'available';
        const nextLoanStatus =
          parsed.data.condition === 'lost'
            ? 'lost'
            : parsed.data.condition === 'damaged'
              ? 'damaged'
              : 'returned';

        await client.query(
          `UPDATE loans
           SET status = $1::loan_status, returned_at = now(), returned_to = $2,
               notes = COALESCE($3, notes), updated_at = now()
           WHERE id = $4`,
          [nextLoanStatus, auth.user.id, parsed.data.notes ?? null, id],
        );
        await client.query(
          `UPDATE copies
           SET status = $1::copy_status, condition = $2::copy_condition, updated_at = now()
           WHERE id = $3`,
          [nextCopyStatus, parsed.data.condition, loan.copy_id],
        );
        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'loan.return',
          resourceType: 'loan',
          resourceId: id,
          dioceseId: loan.diocese_id,
          foraneId: loan.forane_id,
          churchId: loan.church_id,
          requestId: req.id,
          diff: { condition: parsed.data.condition, nextLoanStatus },
        });
        return { id, status: nextLoanStatus, copyStatus: nextCopyStatus };
      },
    );
    return reply.send({ data: updated });
  });

  // Mark active/overdue loan as lost or damaged (with mandatory reason)
  app.post('/api/v1/loans/:id/status', async (req, reply) => {
    const auth = requireAuth(req);
    const id = uuidSchema.parse((req.params as { id: string }).id);
    const parsed = updateLoanStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Reason is required.', parsed.error.flatten());
    }
    if (auth.effectiveScopes.churchIds.length === 0) {
      requireOverrideReasonIfSuperAdmin(auth, false, parsed.data.reason);
    }

    const updated = await withDbContext(
      pool,
      {
        userId: auth.user.id,
        isSuperAdmin: auth.effectiveScopes.isSuperAdmin,
        churchIds: auth.effectiveScopes.churchIds,
        requestId: req.id,
      },
      async (client) => {
        const loanRes = await client.query<{
          id: string;
          copy_id: string;
          diocese_id: string;
          forane_id: string;
          church_id: string;
          status: string;
        }>(`SELECT id, copy_id, diocese_id, forane_id, church_id, status FROM loans WHERE id = $1 FOR UPDATE`, [
          id,
        ]);
        const loan = loanRes.rows[0];
        if (!loan) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Loan not found.');
        if (!['active', 'overdue'].includes(loan.status)) {
          throw new AppError(409, ERROR_CODES.CONFLICT, `Loan is already "${loan.status}".`);
        }

        await client.query(
          `UPDATE loans SET status = $1::loan_status, returned_at = now(), notes = $2, updated_at = now() WHERE id = $3`,
          [parsed.data.status, parsed.data.reason, id],
        );
        await client.query(
          `UPDATE copies SET status = $1::copy_status, condition = $1::copy_condition, updated_at = now() WHERE id = $2`,
          [parsed.data.status, loan.copy_id],
        );
        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: `loan.mark_${parsed.data.status}`,
          resourceType: 'loan',
          resourceId: id,
          dioceseId: loan.diocese_id,
          foraneId: loan.forane_id,
          churchId: loan.church_id,
          reason: parsed.data.reason,
          requestId: req.id,
        });
        return { id, status: parsed.data.status };
      },
    );
    return reply.send({ data: updated });
  });
}
