import { useState, type ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ApiClientError, apiFetch } from '../api';

interface StagedRow {
  rowNumber: number;
  accessionCode: string;
  title: string;
  author: string;
  category: string;
  errors: string[];
  warnings: string[];
}

interface ImportJob {
  id: string;
  fileName: string;
  status: string;
  totalRows: number;
  validRows: number;
  errorRows: number;
  stagingRows: StagedRow[];
}

export function ImportPage() {
  const { t } = useTranslation();
  const [job, setJob] = useState<ImportJob | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const handleUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setSuccess(null);
    setBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/v1/imports', {
        method: 'POST',
        body: form,
        credentials: 'include',
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(body?.error?.message ?? res.statusText);
      }
      const data = (await res.json()) as { data: ImportJob };
      setJob(data.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('dashboard.error'));
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  };

  const handleCommit = async () => {
    if (!job) return;
    setError(null);
    setBusy(true);
    try {
      const res = await apiFetch<{
        data: { titlesCreated: number; copiesCreated: number; skippedErrorRows: number };
      }>(`/imports/${job.id}/commit`, { method: 'POST' });
      setSuccess(
        `Committed ${res.data.copiesCreated} copies (${res.data.titlesCreated} new titles, ${res.data.skippedErrorRows} skipped errors).`,
      );
      setJob({ ...job, status: 'committed' });
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : t('dashboard.error'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">{t('import.title')}</h1>
        <Link to="/catalog" className="btn-secondary text-sm">
          {t('import.backToCatalog')}
        </Link>
      </div>

      <div className="card p-5 space-y-3">
        <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
          {t('import.instructions')}
        </p>
        <input
          type="file"
          accept=".csv,.xlsx"
          disabled={busy}
          onChange={(e) => void handleUpload(e)}
          aria-label={t('import.uploadLabel')}
          className="block text-sm"
        />
      </div>

      {error && (
        <div
          role="alert"
          className="card px-4 py-3 text-sm font-medium"
          style={{
            backgroundColor: 'var(--status-overdue-bg)',
            color: 'var(--status-overdue-fg)',
          }}
        >
          {error}
        </div>
      )}

      {success && (
        <div
          role="status"
          className="card px-4 py-3 text-sm font-medium"
          style={{
            backgroundColor: 'var(--status-available-bg)',
            color: 'var(--status-available-fg)',
          }}
        >
          {success}
        </div>
      )}

      {job && (
        <div className="card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-semibold">{job.fileName}</div>
              <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                Total: {job.totalRows} · Valid: {job.validRows} · Errors: {job.errorRows}
              </div>
            </div>
            {job.status === 'previewed' && job.validRows > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleCommit()}
                className="btn-primary text-sm"
              >
                {t('import.commitValid')} ({job.validRows})
              </button>
            )}
          </div>

          <div className="overflow-x-auto">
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
                  <th className="py-2 px-3">#</th>
                  <th className="py-2 px-3">{t('catalog.accessionCode')}</th>
                  <th className="py-2 px-3">{t('catalog.bookTitle')}</th>
                  <th className="py-2 px-3">{t('catalog.author')}</th>
                  <th className="py-2 px-3">{t('hierarchy.status')}</th>
                </tr>
              </thead>
              <tbody>
                {job.stagingRows.map((row) => (
                  <tr
                    key={row.rowNumber}
                    className="border-b last:border-b-0"
                    style={{ borderColor: 'var(--border-default)' }}
                  >
                    <td className="py-2 px-3 text-xs">{row.rowNumber}</td>
                    <td className="py-2 px-3 font-mono text-xs">{row.accessionCode || '—'}</td>
                    <td className="py-2 px-3">{row.title || '—'}</td>
                    <td className="py-2 px-3">{row.author || '—'}</td>
                    <td className="py-2 px-3 text-xs">
                      {row.errors.length > 0 ? (
                        <span style={{ color: 'var(--status-overdue-fg)' }}>
                          {row.errors.join(' ')}
                        </span>
                      ) : row.warnings.length > 0 ? (
                        <span style={{ color: 'var(--status-reserved-fg)' }}>
                          {row.warnings.join(' ')}
                        </span>
                      ) : (
                        <span style={{ color: 'var(--status-available-fg)' }}>OK</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
