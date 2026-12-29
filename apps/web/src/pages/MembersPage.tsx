import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck, Trash2, UserPlus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '../api';

interface MemberRow {
  id: string;
  fullName: string;
  classLabel: string;
  parentalConsentStatus: 'pending' | 'verified' | 'withdrawn' | 'not_required';
  consentReference: string | null;
  activeLoanCount: number;
}

export function MembersPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();

  const [fullName, setFullName] = useState('');
  const [classLabel, setClassLabel] = useState('');
  const [consentRef, setConsentRef] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ['members'],
    queryFn: () => apiFetch<{ data: MemberRow[] }>('/members'),
  });

  const addMutation = useMutation({
    mutationFn: () =>
      apiFetch('/members', {
        method: 'POST',
        body: JSON.stringify({
          fullName: fullName.trim(),
          classLabel: classLabel.trim(),
          parentalConsentStatus: consentRef.trim() ? 'verified' : 'pending',
          consentReference: consentRef.trim() || null,
        }),
      }),
    onSuccess: () => {
      setFullName('');
      setClassLabel('');
      setConsentRef('');
      setShowAdd(false);
      setStatusMsg(t('members.added'));
      void qc.invalidateQueries({ queryKey: ['members'] });
    },
    onError: (err) => setStatusMsg(err instanceof Error ? err.message : t('dashboard.error')),
  });

  const verifyConsentMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/members/${id}/consent`, {
        method: 'POST',
        body: JSON.stringify({ status: 'verified', consentReference: 'Paper form verified' }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['members'] });
    },
  });

  const anonymizeMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/members/${id}/anonymize`, { method: 'POST' }),
    onSuccess: () => {
      setStatusMsg(t('members.anonymized'));
      void qc.invalidateQueries({ queryKey: ['members'] });
    },
    onError: (err) => setStatusMsg(err instanceof Error ? err.message : t('dashboard.error')),
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);
    addMutation.mutate();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{t('members.title')}</h1>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
            {t('members.privacyNote')}
          </p>
        </div>
        <button type="button" className="btn-primary text-sm" onClick={() => setShowAdd((s) => !s)}>
          <UserPlus className="w-4 h-4" aria-hidden="true" />
          <span>{t('members.add')}</span>
        </button>
      </div>

      {statusMsg && (
        <div
          role="status"
          className="card px-4 py-3 text-sm font-medium"
          style={{
            backgroundColor: 'var(--status-available-bg)',
            color: 'var(--status-available-fg)',
          }}
        >
          {statusMsg}
        </div>
      )}

      {showAdd && (
        <form onSubmit={handleSubmit} className="card p-5 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="m-name" className="block text-sm font-medium mb-1">
                {t('members.name')}
              </label>
              <input
                id="m-name"
                required
                className="field-input"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="m-class" className="block text-sm font-medium mb-1">
                {t('members.class')}
              </label>
              <input
                id="m-class"
                required
                placeholder="Class 6"
                className="field-input"
                value={classLabel}
                onChange={(e) => setClassLabel(e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="m-consent" className="block text-sm font-medium mb-1">
                {t('members.consentRef')}
              </label>
              <input
                id="m-consent"
                placeholder="Form #104 (optional)"
                className="field-input"
                value={consentRef}
                onChange={(e) => setConsentRef(e.target.value)}
              />
            </div>
          </div>
          <div className="flex gap-2">
            <button type="submit" disabled={addMutation.isPending} className="btn-primary text-sm">
              {t('catalog.save')}
            </button>
            <button type="button" className="btn-secondary text-sm" onClick={() => setShowAdd(false)}>
              {t('catalog.cancel')}
            </button>
          </div>
        </form>
      )}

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
          {t('members.empty')}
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
                <th className="py-3 px-4 font-semibold">{t('members.name')}</th>
                <th className="py-3 px-4 font-semibold">{t('members.class')}</th>
                <th className="py-3 px-4 font-semibold">{t('members.consent')}</th>
                <th className="py-3 px-4 font-semibold">{t('members.activeLoans')}</th>
                <th className="py-3 px-4 font-semibold">{t('members.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {query.data.data.map((m) => (
                <tr
                  key={m.id}
                  className="border-b last:border-b-0"
                  style={{ borderColor: 'var(--border-default)' }}
                >
                  <td className="py-3 px-4 font-medium">{m.fullName}</td>
                  <td className="py-3 px-4">{m.classLabel}</td>
                  <td className="py-3 px-4">
                    <span
                      className="inline-flex px-2 py-0.5 rounded-full text-xs font-semibold"
                      style={{
                        backgroundColor:
                          m.parentalConsentStatus === 'verified'
                            ? 'var(--status-available-bg)'
                            : 'var(--status-reserved-bg)',
                        color:
                          m.parentalConsentStatus === 'verified'
                            ? 'var(--status-available-fg)'
                            : 'var(--status-reserved-fg)',
                      }}
                    >
                      {m.parentalConsentStatus}
                    </span>
                  </td>
                  <td className="py-3 px-4">{m.activeLoanCount}</td>
                  <td className="py-3 px-4">
                    <div className="flex flex-wrap gap-2">
                      {m.parentalConsentStatus !== 'verified' && (
                        <button
                          type="button"
                          className="btn-secondary text-xs min-h-[36px] px-2.5"
                          onClick={() => verifyConsentMutation.mutate(m.id)}
                        >
                          <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{t('members.verify')}</span>
                        </button>
                      )}
                      {m.activeLoanCount === 0 && (
                        <button
                          type="button"
                          className="btn-secondary text-xs min-h-[36px] px-2.5"
                          onClick={() => anonymizeMutation.mutate(m.id)}
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{t('members.anonymize')}</span>
                        </button>
                      )}
                    </div>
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
