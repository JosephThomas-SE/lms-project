import { ROLE_LABELS_EN, ROLE_LABELS_ML } from '@sslms/shared';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { apiFetch } from '../api';
import { useAuth } from '../auth';

interface DashboardSummary {
  pendingApprovals: number;
  inTransit: number;
  overdueCount: number;
  recentActivity: Array<{
    id: string;
    status: string;
    bookTitle: string;
    requesterChurchName: string;
    ownerChurchName: string;
    createdAt: string;
  }>;
}

export function DashboardPage() {
  const { t, i18n } = useTranslation();
  const { session } = useAuth();
  const roleLabels = i18n.language === 'ml' ? ROLE_LABELS_ML : ROLE_LABELS_EN;

  const summary = useQuery({
    queryKey: ['reports-summary'],
    queryFn: () => apiFetch<{ data: DashboardSummary }>('/reports/summary'),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">
          {t('dashboard.welcome')}, {session?.user.fullName}
        </h1>
        <p className="text-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
          {t('tagline')}
        </p>
      </div>

      {summary.isLoading ? (
        <div className="card p-6 text-sm" style={{ color: 'var(--text-secondary)' }}>
          {t('dashboard.loading')}
        </div>
      ) : summary.isError ? (
        <div
          role="alert"
          className="card p-6 flex items-center justify-between gap-4"
          style={{
            backgroundColor: 'var(--status-overdue-bg)',
            color: 'var(--status-overdue-fg)',
          }}
        >
          <span className="text-sm font-medium">{t('dashboard.error')}</span>
          <button type="button" className="btn-secondary" onClick={() => void summary.refetch()}>
            {t('dashboard.retry')}
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Link to="/requests" className="card p-5 hover:opacity-90">
            <div className="text-sm" style={{ color: 'var(--text-secondary)' }}>
              {t('dashboard.pendingApprovals')}
            </div>
            <div className="text-3xl font-bold mt-1">{summary.data?.data.pendingApprovals ?? 0}</div>
          </Link>
          <Link to="/loans" className="card p-5 hover:opacity-90">
            <div className="text-sm" style={{ color: 'var(--text-secondary)' }}>
              {t('dashboard.overdueBooks')}
            </div>
            <div
              className="text-3xl font-bold mt-1"
              style={{
                color:
                  (summary.data?.data.overdueCount ?? 0) > 0
                    ? 'var(--status-overdue-fg)'
                    : 'var(--text-primary)',
              }}
            >
              {summary.data?.data.overdueCount ?? 0}
            </div>
          </Link>
          <Link to="/requests" className="card p-5 hover:opacity-90">
            <div className="text-sm" style={{ color: 'var(--text-secondary)' }}>
              {t('dashboard.inTransit')}
            </div>
            <div className="text-3xl font-bold mt-1">{summary.data?.data.inTransit ?? 0}</div>
          </Link>
        </div>
      )}

      <section className="card p-5 space-y-3">
        <h2 className="text-lg font-semibold">{t('dashboard.recentActivity')}</h2>
        {!summary.data?.data.recentActivity.length ? (
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            {t('reports.none')}
          </p>
        ) : (
          <ul className="divide-y text-sm" style={{ borderColor: 'var(--border-default)' }}>
            {summary.data.data.recentActivity.map((act) => (
              <li key={act.id} className="py-2 flex flex-wrap justify-between gap-2">
                <span>
                  <strong>{act.bookTitle}</strong> ({act.requesterChurchName} → {act.ownerChurchName})
                </span>
                <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                  {act.status} · {new Date(act.createdAt).toLocaleString()}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card p-5 space-y-3">
        <h2 className="text-lg font-semibold">{t('dashboard.activeScope')}</h2>
        {!session?.activeAssignments.length ? (
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            {t('dashboard.noPostings')}
          </p>
        ) : (
          <ul className="divide-y" style={{ borderColor: 'var(--border-default)' }}>
            {session.activeAssignments.map((a) => (
              <li key={a.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <span
                  className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold"
                  style={{
                    backgroundColor: 'var(--status-available-bg)',
                    color: 'var(--status-available-fg)',
                  }}
                >
                  {roleLabels[a.role]}
                </span>
                <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                  {new Date(a.startsAt).toLocaleDateString()}
                  {a.endsAt ? ` → ${new Date(a.endsAt).toLocaleDateString()}` : ' → Present'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
