import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '../api';

interface ChurchRow {
  id: string;
  name: string;
  code: string;
  place: string | null;
  foraneName: string;
  isForaneSeat: boolean;
  isActive: boolean;
}

export function HierarchyPage() {
  const { t } = useTranslation();
  const query = useQuery({
    queryKey: ['churches'],
    queryFn: () => apiFetch<{ data: ChurchRow[] }>('/churches'),
  });

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{t('hierarchy.title')}</h1>

      {query.isLoading ? (
        <div className="card p-6 text-sm" style={{ color: 'var(--text-secondary)' }}>
          {t('dashboard.loading')}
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
          {t('hierarchy.empty')}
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
                <th className="py-3 px-4 font-semibold">{t('hierarchy.title')}</th>
                <th className="py-3 px-4 font-semibold">{t('hierarchy.code')}</th>
                <th className="py-3 px-4 font-semibold">{t('hierarchy.forane')}</th>
                <th className="py-3 px-4 font-semibold">{t('hierarchy.place')}</th>
                <th className="py-3 px-4 font-semibold">{t('hierarchy.status')}</th>
              </tr>
            </thead>
            <tbody>
              {query.data.data.map((church) => (
                <tr
                  key={church.id}
                  className="border-b last:border-b-0"
                  style={{ borderColor: 'var(--border-default)' }}
                >
                  <td className="py-3 px-4 font-medium">
                    <div className="flex flex-wrap items-center gap-2">
                      <span>{church.name}</span>
                      {church.isForaneSeat && (
                        <span
                          className="inline-flex px-2 py-0.5 rounded-full text-xs font-semibold"
                          style={{
                            backgroundColor: 'var(--status-reserved-bg)',
                            color: 'var(--status-reserved-fg)',
                          }}
                        >
                          {t('hierarchy.seatBadge')}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="py-3 px-4 font-mono text-xs">{church.code}</td>
                  <td className="py-3 px-4">{church.foraneName}</td>
                  <td className="py-3 px-4">{church.place ?? '—'}</td>
                  <td className="py-3 px-4">
                    <span
                      className="inline-flex px-2 py-0.5 rounded-full text-xs font-semibold"
                      style={{
                        backgroundColor: church.isActive
                          ? 'var(--status-available-bg)'
                          : 'var(--status-overdue-bg)',
                        color: church.isActive
                          ? 'var(--status-available-fg)'
                          : 'var(--status-overdue-fg)',
                      }}
                    >
                      {church.isActive ? t('hierarchy.active') : t('hierarchy.suspended')}
                    </span>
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
