import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '../api';

interface NotificationRow {
  id: string;
  type: string;
  title: string;
  body: string;
  linkPath: string | null;
  readAt: string | null;
  createdAt: string;
}

export function NotificationsPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();

  const query = useQuery({
    queryKey: ['notifications'],
    queryFn: () => apiFetch<{ data: NotificationRow[] }>('/notifications'),
  });

  const readMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/notifications/${id}/read`, { method: 'POST' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{t('notifications.title')}</h1>

      {query.isLoading ? (
        <div className="card p-6 text-sm" style={{ color: 'var(--text-secondary)' }}>
          {t('dashboard.loading')}
        </div>
      ) : query.isError ? (
        <div role="alert" className="card p-6 text-sm" style={{ color: 'var(--status-overdue-fg)' }}>
          {t('dashboard.error')}
        </div>
      ) : !query.data?.data.length ? (
        <div className="card p-6 text-sm" style={{ color: 'var(--text-secondary)' }}>
          {t('notifications.empty')}
        </div>
      ) : (
        <div className="space-y-2.5">
          {query.data.data.map((n) => (
            <article
              key={n.id}
              className="card p-4 flex flex-wrap items-start justify-between gap-3"
              style={{
                borderColor: n.readAt ? 'var(--border-default)' : 'var(--accent-primary)',
              }}
            >
              <div>
                <h2 className="font-semibold text-sm">{n.title}</h2>
                <p className="text-sm mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                  {n.body}
                </p>
                <div className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
                  {new Date(n.createdAt).toLocaleString()}
                </div>
              </div>
              {!n.readAt && (
                <button
                  type="button"
                  disabled={readMutation.isPending}
                  className="btn-secondary text-xs min-h-[36px] px-3"
                  onClick={() => readMutation.mutate(n.id)}
                >
                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{t('notifications.markRead')}</span>
                </button>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
