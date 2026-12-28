import { ROLE_LABELS_EN, ROLE_LABELS_ML } from '@sslms/shared';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '../api';
import { useAuth } from '../auth';

interface ListResponse<T> {
  data: T[];
}

export function DashboardPage() {
  const { t, i18n } = useTranslation();
  const { session } = useAuth();
  const roleLabels = i18n.language === 'ml' ? ROLE_LABELS_ML : ROLE_LABELS_EN;

  const dioceses = useQuery({
    queryKey: ['dioceses'],
    queryFn: () => apiFetch<ListResponse<{ id: string }>>('/dioceses'),
  });
  const foranes = useQuery({
    queryKey: ['foranes'],
    queryFn: () => apiFetch<ListResponse<{ id: string }>>('/foranes'),
  });
  const churches = useQuery({
    queryKey: ['churches'],
    queryFn: () => apiFetch<ListResponse<{ id: string }>>('/churches'),
  });

  const isLoading = dioceses.isLoading || foranes.isLoading || churches.isLoading;
  const isError = dioceses.isError || foranes.isError || churches.isError;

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

      {isLoading ? (
        <div className="card p-6 text-sm" style={{ color: 'var(--text-secondary)' }}>
          {t('dashboard.loading')}
        </div>
      ) : isError ? (
        <div
          role="alert"
          className="card p-6 flex items-center justify-between gap-4"
          style={{
            backgroundColor: 'var(--status-overdue-bg)',
            color: 'var(--status-overdue-fg)',
          }}
        >
          <span className="text-sm font-medium">{t('dashboard.error')}</span>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              void dioceses.refetch();
              void foranes.refetch();
              void churches.refetch();
            }}
          >
            {t('dashboard.retry')}
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="card p-5">
            <div className="text-sm" style={{ color: 'var(--text-secondary)' }}>
              {t('dashboard.diocesesInScope')}
            </div>
            <div className="text-3xl font-bold mt-1">{dioceses.data?.data.length ?? 0}</div>
          </div>
          <div className="card p-5">
            <div className="text-sm" style={{ color: 'var(--text-secondary)' }}>
              {t('dashboard.foranesInScope')}
            </div>
            <div className="text-3xl font-bold mt-1">{foranes.data?.data.length ?? 0}</div>
          </div>
          <div className="card p-5">
            <div className="text-sm" style={{ color: 'var(--text-secondary)' }}>
              {t('dashboard.churchesInScope')}
            </div>
            <div className="text-3xl font-bold mt-1">{churches.data?.data.length ?? 0}</div>
          </div>
        </div>
      )}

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
