import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { apiFetch } from '../api';

interface LoanRow {
  id: string;
  accessionCode: string;
  bookTitle: string;
  memberName: string;
  classLabel: string;
  issuedAt: string;
  dueAt: string;
  returnedAt: string | null;
  status: string;
}

export function LoansPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [filter, setFilter] = useState<'active' | 'overdue' | 'returned' | ''>('');

  const query = useQuery({
    queryKey: ['loans', filter],
    queryFn: () =>
      apiFetch<{ data: LoanRow[] }>(`/loans${filter ? `?status=${filter}` : ''}`),
  });

  const returnMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/loans/${id}/return`, {
        method: 'POST',
        body: JSON.stringify({ condition: 'good' }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['loans'] });
      void qc.invalidateQueries({ queryKey: ['catalog'] });
      void qc.invalidateQueries({ queryKey: ['members'] });
    },
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">{t('loans.title')}</h1>
        <Link to="/scan" className="btn-primary text-sm">
          {t('scan.title')}
        </Link>
      </div>

      <div className="flex flex-wrap gap-2">
        {(['', 'active', 'overdue', 'returned'] as const).map((st) => (
          <button
            key={st || 'all'}
            type="button"
            className={filter === st ? 'btn-primary text-sm' : 'btn-secondary text-sm'}
            onClick={() => setFilter(st)}
          >
            {st === '' ? t('loans.all') : st}
          </button>
        ))}
      </div>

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
          {t('loans.empty')}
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
                <th className="py-3 px-4 font-semibold">{t('catalog.bookTitle')}</th>
                <th className="py-3 px-4 font-semibold">{t('members.name')}</th>
                <th className="py-3 px-4 font-semibold">{t('loans.due')}</th>
                <th className="py-3 px-4 font-semibold">{t('hierarchy.status')}</th>
                <th className="py-3 px-4 font-semibold">{t('members.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {query.data.data.map((loan) => (
                <tr
                  key={loan.id}
                  className="border-b last:border-b-0"
                  style={{ borderColor: 'var(--border-default)' }}
                >
                  <td className="py-3 px-4">
                    <div className="font-medium">{loan.bookTitle}</div>
                    <div className="text-xs font-mono" style={{ color: 'var(--text-secondary)' }}>
                      {loan.accessionCode}
                    </div>
                  </td>
                  <td className="py-3 px-4">
                    {loan.memberName} ({loan.classLabel})
                  </td>
                  <td className="py-3 px-4 text-xs">
                    {new Date(loan.dueAt).toLocaleDateString()}
                  </td>
                  <td className="py-3 px-4">
                    <span
                      className="inline-flex px-2 py-0.5 rounded-full text-xs font-semibold"
                      style={{
                        backgroundColor:
                          loan.status === 'overdue'
                            ? 'var(--status-overdue-bg)'
                            : loan.status === 'active'
                              ? 'var(--status-reserved-bg)'
                              : 'var(--status-available-bg)',
                        color:
                          loan.status === 'overdue'
                            ? 'var(--status-overdue-fg)'
                            : loan.status === 'active'
                              ? 'var(--status-reserved-fg)'
                              : 'var(--status-available-fg)',
                      }}
                    >
                      {loan.status}
                    </span>
                  </td>
                  <td className="py-3 px-4">
                    {['active', 'overdue'].includes(loan.status) && (
                      <button
                        type="button"
                        disabled={returnMutation.isPending}
                        className="btn-secondary text-xs min-h-[36px] px-3"
                        onClick={() => returnMutation.mutate(loan.id)}
                      >
                        {t('scan.markReturned')}
                      </button>
                    )}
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
