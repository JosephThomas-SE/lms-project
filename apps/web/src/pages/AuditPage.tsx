import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ApiClientError, apiFetch } from '../api';

interface AuditRow {
  id: string;
  actorName: string | null;
  actorRole: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  isOverride: boolean;
  reason: string | null;
  createdAt: string;
}

export function AuditPage() {
  const { t } = useTranslation();
  const query = useQuery({
    queryKey: ['audit-logs'],
    queryFn: () => apiFetch<{ data: AuditRow[] }>('/audit-logs?limit=50'),
  });

  const isForbidden = query.error instanceof ApiClientError && query.error.status === 403;

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{t('audit.title')}</h1>

      {query.isLoading ? (
        <div className="card p-6 text-sm" style={{ color: 'var(--text-secondary)' }}>
          {t('dashboard.loading')}
        </div>
      ) : isForbidden ? (
        <div
          role="alert"
          className="card p-6 text-sm font-medium"
          style={{
            backgroundColor: 'var(--status-overdue-bg)',
            color: 'var(--status-overdue-fg)',
          }}
        >
          {t('audit.forbidden')}
        </div>
      ) : query.isError ? (
        <div
          role="alert"
          className="card p-6 flex items-center justify-between gap-4"
          style={{
            backgroundColor: 'var(--status-overdue-bg)',
            color: 'var(--status-overdue-fg)',
          }}
        >
          <span className="text-sm">{t('dashboard.error')}</span>
          <button type="button" className="btn-secondary" onClick={() => void query.refetch()}>
            {t('dashboard.retry')}
          </button>
        </div>
      ) : !query.data?.data.length ? (
        <div className="card p-6 text-sm" style={{ color: 'var(--text-secondary)' }}>
          {t('audit.empty')}
        </div>
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr
                className="border-b"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border-default)',
                  color: 'var(--text-secondary)',
                }}
              >
                <th className="py-3 px-4 font-semibold">{t('audit.time')}</th>
                <th className="py-3 px-4 font-semibold">{t('audit.actor')}</th>
                <th className="py-3 px-4 font-semibold">{t('audit.action')}</th>
                <th className="py-3 px-4 font-semibold">{t('audit.resource')}</th>
                <th className="py-3 px-4 font-semibold">{t('audit.reason')}</th>
              </tr>
            </thead>
            <tbody>
              {query.data.data.map((row) => (
                <tr
                  key={row.id}
                  className="border-b last:border-b-0"
                  style={{ borderColor: 'var(--border-default)' }}
                >
                  <td className="py-3 px-4 text-xs whitespace-nowrap">
                    {new Date(row.createdAt).toLocaleString()}
                  </td>
                  <td className="py-3 px-4">{row.actorName ?? '—'}</td>
                  <td className="py-3 px-4 font-mono text-xs">
                    <span>{row.action}</span>
                    {row.isOverride && (
                      <span
                        className="ml-2 inline-flex px-2 py-0.5 rounded-full text-[11px] font-sans font-semibold"
                        style={{
                          backgroundColor: 'var(--status-overdue-bg)',
                          color: 'var(--status-overdue-fg)',
                        }}
                      >
                        {t('audit.override')}
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-xs">{row.resourceType}</td>
                  <td className="py-3 px-4 text-xs" style={{ color: 'var(--text-secondary)' }}>
                    {row.reason ?? '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
