import { isAssignmentActive, ROLE_LABELS_EN, ROLE_LABELS_ML, type StaffRole } from '@sslms/shared';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '../api';

interface RoleRow {
  id: string;
  userName: string;
  userEmail: string;
  role: StaffRole;
  dioceseName: string | null;
  foraneName: string | null;
  churchName: string | null;
  startsAt: string;
  endsAt: string | null;
  revokedAt: string | null;
}

export function RolesPage() {
  const { t, i18n } = useTranslation();
  const roleLabels = i18n.language === 'ml' ? ROLE_LABELS_ML : ROLE_LABELS_EN;
  const query = useQuery({
    queryKey: ['role-assignments'],
    queryFn: () => apiFetch<{ data: RoleRow[] }>('/role-assignments'),
  });

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{t('roles.title')}</h1>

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
          {t('roles.empty')}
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
                <th className="py-3 px-4 font-semibold">{t('roles.user')}</th>
                <th className="py-3 px-4 font-semibold">{t('roles.role')}</th>
                <th className="py-3 px-4 font-semibold">{t('roles.scope')}</th>
                <th className="py-3 px-4 font-semibold">{t('roles.dates')}</th>
                <th className="py-3 px-4 font-semibold">{t('hierarchy.status')}</th>
              </tr>
            </thead>
            <tbody>
              {query.data.data.map((r) => {
                const active = isAssignmentActive(r);
                const scopeLabel =
                  r.churchName ?? r.foraneName ?? r.dioceseName ?? t('roles.systemWide');
                return (
                  <tr
                    key={r.id}
                    className="border-b last:border-b-0"
                    style={{ borderColor: 'var(--border-default)' }}
                  >
                    <td className="py-3 px-4">
                      <div className="font-medium">{r.userName}</div>
                      <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                        {r.userEmail}
                      </div>
                    </td>
                    <td className="py-3 px-4">{roleLabels[r.role]}</td>
                    <td className="py-3 px-4">{scopeLabel}</td>
                    <td className="py-3 px-4 text-xs" style={{ color: 'var(--text-secondary)' }}>
                      {new Date(r.startsAt).toLocaleDateString()}
                      {r.endsAt ? ` → ${new Date(r.endsAt).toLocaleDateString()}` : ''}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className="inline-flex px-2 py-0.5 rounded-full text-xs font-semibold"
                        style={{
                          backgroundColor: active
                            ? 'var(--status-available-bg)'
                            : 'var(--status-reserved-bg)',
                          color: active
                            ? 'var(--status-available-fg)'
                            : 'var(--status-reserved-fg)',
                        }}
                      >
                        {active ? t('roles.active') : t('roles.ended')}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
