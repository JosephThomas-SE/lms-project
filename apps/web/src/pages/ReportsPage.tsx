import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '../api';

interface ReportSummary {
  pendingApprovals: number;
  inTransit: number;
  interChurchTotal: number;
  overdueCount: number;
  mostReadBooks: Array<{ title: string; author: string; loanCount: number }>;
  loansByClass: Array<{ classLabel: string; loanCount: number }>;
  overdueList: Array<{
    loanId: string;
    bookTitle: string;
    accessionCode: string;
    memberName: string;
    classLabel: string;
    dueAt: string;
  }>;
  interChurchTraffic: Array<{ requestType: string; status: string; count: number }>;
}

export function ReportsPage() {
  const { t } = useTranslation();
  const query = useQuery({
    queryKey: ['reports-summary'],
    queryFn: () => apiFetch<{ data: ReportSummary }>('/reports/summary'),
  });

  const data = query.data?.data;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">{t('reports.title')}</h1>
        <a href="/api/v1/reports/export" className="btn-secondary text-sm">
          <Download className="w-4 h-4" aria-hidden="true" />
          <span>{t('catalog.export')}</span>
        </a>
      </div>

      {query.isLoading ? (
        <div className="card p-6 text-sm" style={{ color: 'var(--text-secondary)' }}>
          {t('dashboard.loading')}
        </div>
      ) : query.isError || !data ? (
        <div role="alert" className="card p-6 text-sm" style={{ color: 'var(--status-overdue-fg)' }}>
          {t('dashboard.error')}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <section className="card p-5 space-y-3">
            <h2 className="text-lg font-semibold">{t('reports.mostRead')}</h2>
            {!data.mostReadBooks.length ? (
              <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
                {t('reports.none')}
              </p>
            ) : (
              <ul className="divide-y text-sm" style={{ borderColor: 'var(--border-default)' }}>
                {data.mostReadBooks.map((b, i) => (
                  <li key={`${b.title}-${i}`} className="py-2 flex justify-between gap-2">
                    <span>
                      {b.title} <span style={{ color: 'var(--text-secondary)' }}>({b.author || '—'})</span>
                    </span>
                    <span className="font-semibold">{b.loanCount}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card p-5 space-y-3">
            <h2 className="text-lg font-semibold">{t('reports.byClass')}</h2>
            {!data.loansByClass.length ? (
              <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
                {t('reports.none')}
              </p>
            ) : (
              <ul className="divide-y text-sm" style={{ borderColor: 'var(--border-default)' }}>
                {data.loansByClass.map((c) => (
                  <li key={c.classLabel} className="py-2 flex justify-between gap-2">
                    <span>{c.classLabel}</span>
                    <span className="font-semibold">{c.loanCount}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card p-5 space-y-3">
            <h2 className="text-lg font-semibold">{t('reports.overdueList')}</h2>
            {!data.overdueList.length ? (
              <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
                {t('reports.none')}
              </p>
            ) : (
              <ul className="divide-y text-sm" style={{ borderColor: 'var(--border-default)' }}>
                {data.overdueList.map((o) => (
                  <li key={o.loanId} className="py-2">
                    <div className="font-medium">{o.bookTitle} ({o.accessionCode})</div>
                    <div className="text-xs" style={{ color: 'var(--status-overdue-fg)' }}>
                      {o.memberName} ({o.classLabel}) · Due {new Date(o.dueAt).toLocaleDateString()}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card p-5 space-y-3">
            <h2 className="text-lg font-semibold">{t('reports.interChurch')}</h2>
            {!data.interChurchTraffic.length ? (
              <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
                {t('reports.none')}
              </p>
            ) : (
              <ul className="divide-y text-sm" style={{ borderColor: 'var(--border-default)' }}>
                {data.interChurchTraffic.map((row, idx) => (
                  <li key={`${row.requestType}-${row.status}-${idx}`} className="py-2 flex justify-between gap-2">
                    <span>
                      {row.requestType} · {row.status}
                    </span>
                    <span className="font-semibold">{row.count}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
