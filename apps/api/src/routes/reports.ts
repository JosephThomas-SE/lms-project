import { sanitizeSpreadsheetCell } from '@sslms/shared';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { withDbContext } from '../db/pool.js';
import { writeAuditLog } from '../lib/audit.js';
import { requireAuth } from '../plugins/auth.js';

export function registerReportRoutes(app: FastifyInstance, pool: Pool): void {
  // Role-scoped summary & dashboard metrics (strictly zero cross-church member PII)
  app.get('/api/v1/reports/summary', async (req, reply) => {
    const auth = requireAuth(req);
    const hasChurchScope = auth.effectiveScopes.churchIds.length > 0;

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
        const countsRes = await client.query<{
          pending_approvals: string;
          in_transit: string;
          inter_church_total: string;
        }>(
          `SELECT
             COUNT(*) FILTER (WHERE status IN ('requested', 'pending_forane_endorsement', 'pending_forane_approval', 'pending_diocese_approval'))::text AS pending_approvals,
             COUNT(*) FILTER (WHERE status IN ('dispatched', 'return_dispatched'))::text AS in_transit,
             COUNT(*)::text AS inter_church_total
           FROM inter_church_requests`,
        );

        const interChurchTrafficRes = await client.query(
          `SELECT r.request_type AS "requestType", r.status, COUNT(*)::int AS count
           FROM inter_church_requests r
           GROUP BY r.request_type, r.status
           ORDER BY count DESC`,
        );

        // Local loan reports are ONLY returned when actor has own-church scope (strict minor PII isolation)
        let overdueCount = 0;
        let mostReadBooks: Array<{ title: string; author: string; loanCount: number }> = [];
        let loansByClass: Array<{ classLabel: string; loanCount: number }> = [];
        let overdueList: Array<{
          loanId: string;
          bookTitle: string;
          accessionCode: string;
          memberName: string;
          classLabel: string;
          dueAt: string;
        }> = [];

        if (hasChurchScope) {
          const overdueRes = await client.query<{ cnt: string }>(
            `SELECT COUNT(*)::text AS cnt
             FROM loans
             WHERE status = 'overdue' OR (status = 'active' AND due_at < now())`,
          );
          overdueCount = Number(overdueRes.rows[0]?.cnt ?? 0);

          const mostReadRes = await client.query<{ title: string; author: string; loanCount: number }>(
            `SELECT t.title, t.author, COUNT(l.id)::int AS "loanCount"
             FROM loans l
             JOIN copies cp ON cp.id = l.copy_id
             JOIN titles t ON t.id = cp.title_id
             GROUP BY t.id, t.title, t.author
             ORDER BY "loanCount" DESC, t.title ASC
             LIMIT 10`,
          );
          mostReadBooks = mostReadRes.rows;

          const byClassRes = await client.query<{ classLabel: string; loanCount: number }>(
            `SELECT m.class_label AS "classLabel", COUNT(l.id)::int AS "loanCount"
             FROM loans l
             JOIN members m ON m.id = l.member_id
             GROUP BY m.class_label
             ORDER BY "loanCount" DESC, m.class_label ASC`,
          );
          loansByClass = byClassRes.rows;

          const overdueListRes = await client.query<{
            loanId: string;
            bookTitle: string;
            accessionCode: string;
            memberName: string;
            classLabel: string;
            dueAt: string;
          }>(
            `SELECT l.id AS "loanId", t.title AS "bookTitle", cp.accession_code AS "accessionCode",
                    m.full_name AS "memberName", m.class_label AS "classLabel", l.due_at AS "dueAt"
             FROM loans l
             JOIN copies cp ON cp.id = l.copy_id
             JOIN titles t ON t.id = cp.title_id
             JOIN members m ON m.id = l.member_id
             WHERE l.status = 'overdue' OR (l.status = 'active' AND l.due_at < now())
             ORDER BY l.due_at ASC
             LIMIT 50`,
          );
          overdueList = overdueListRes.rows;
        }

        const recentRes = await client.query(
          `SELECT e.id, e.to_status AS status, t.title AS "bookTitle",
                  rc.name AS "requesterChurchName", oc.name AS "ownerChurchName",
                  e.created_at AS "createdAt"
           FROM request_events e
           JOIN inter_church_requests r ON r.id = e.request_id
           JOIN titles t ON t.id = r.requested_title_id
           JOIN churches rc ON rc.id = r.requester_church_id
           JOIN churches oc ON oc.id = r.owner_church_id
           ORDER BY e.created_at DESC
           LIMIT 10`,
        );

        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'report.summary_read',
          resourceType: 'report',
          requestId: req.id,
        });

        return {
          pendingApprovals: Number(countsRes.rows[0]?.pending_approvals ?? 0),
          inTransit: Number(countsRes.rows[0]?.in_transit ?? 0),
          interChurchTotal: Number(countsRes.rows[0]?.inter_church_total ?? 0),
          overdueCount,
          mostReadBooks,
          loansByClass,
          overdueList,
          interChurchTraffic: interChurchTrafficRes.rows,
          recentActivity: recentRes.rows,
        };
      },
    );

    return reply.send({ data });
  });

  // Formula-injection-safe CSV export of inter-church aggregate report (zero member PII)
  app.get('/api/v1/reports/export', async (req, reply) => {
    const auth = requireAuth(req);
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
        const res = await client.query<{
          request_type: string;
          status: string;
          count: number;
        }>(
          `SELECT request_type, status::text, COUNT(*)::int AS count
           FROM inter_church_requests
           GROUP BY request_type, status
           ORDER BY request_type, status`,
        );
        await writeAuditLog(client, {
          actorUserId: auth.user.id,
          actorRole: auth.primaryRole,
          action: 'report.export',
          resourceType: 'report',
          requestId: req.id,
          diff: { rowCount: res.rows.length },
        });
        return res.rows;
      },
    );

    const escapeCsv = (v: unknown) => `"${sanitizeSpreadsheetCell(v).replaceAll('"', '""')}"`;
    const csv = [
      'request_type,status,count',
      ...rows.map((r) => [r.request_type, r.status, r.count].map(escapeCsv).join(',')),
    ].join('\n');

    return reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', 'attachment; filename="sslms-inter-church-report.csv"')
      .send(`\uFEFF${csv}`);
  });
}
