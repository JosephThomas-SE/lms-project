import { BrowserQRCodeReader } from '@zxing/browser';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, Printer, Search } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiClientError, apiFetch } from '../api';

interface ScannedCopy {
  id: string;
  bookTitle: string;
  bookAuthor: string;
  accessionCode: string;
  status: string;
  condition: string;
  activeLoanId: string | null;
  borrowerName: string | null;
  borrowerClass: string | null;
  dueAt: string | null;
}

interface MemberRow {
  id: string;
  fullName: string;
  classLabel: string;
  parentalConsentStatus: string;
}

export function ScanLendPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [scanning, setScanning] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [copy, setCopy] = useState<ScannedCopy | null>(null);
  const [selectedMemberId, setSelectedMemberId] = useState('');
  const [returnCondition, setReturnCondition] = useState<'good' | 'worn' | 'damaged' | 'lost'>('good');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const membersQuery = useQuery({
    queryKey: ['members'],
    queryFn: () => apiFetch<{ data: MemberRow[] }>('/members'),
  });

  const lookupByToken = async (token: string) => {
    setError(null);
    setSuccess(null);
    try {
      const res = await apiFetch<{ data: ScannedCopy }>(`/copies/by-qr/${encodeURIComponent(token)}`);
      setCopy(res.data);
      setScanning(false);
    } catch (err) {
      setCopy(null);
      setError(err instanceof ApiClientError ? err.message : t('dashboard.error'));
    }
  };

  const lookupByAccession = async (e: FormEvent) => {
    e.preventDefault();
    if (!manualCode.trim()) return;
    setError(null);
    setSuccess(null);
    try {
      const res = await apiFetch<{ data: ScannedCopy }>(
        `/copies/by-accession/${encodeURIComponent(manualCode.trim())}`,
      );
      setCopy(res.data);
    } catch (err) {
      setCopy(null);
      setError(err instanceof ApiClientError ? err.message : t('dashboard.error'));
    }
  };

  useEffect(() => {
    if (!scanning || !videoRef.current) return;
    const reader = new BrowserQRCodeReader();
    let active = true;
    let controls: { stop: () => void } | null = null;

    void reader
      .decodeFromVideoDevice(undefined, videoRef.current, (result) => {
        if (!active || !result) return;
        const text = result.getText().trim();
        if (text) {
          void lookupByToken(text);
          controls?.stop();
        }
      })
      .then((c) => {
        controls = c;
      })
      .catch(() => {
        setError(t('scan.cameraError'));
        setScanning(false);
      });

    return () => {
      active = false;
      controls?.stop();
    };
  }, [scanning]);

  const lendMutation = useMutation({
    mutationFn: () =>
      apiFetch('/loans', {
        method: 'POST',
        body: JSON.stringify({ copyId: copy!.id, memberId: selectedMemberId }),
      }),
    onSuccess: () => {
      setSuccess(t('scan.lentSuccess'));
      setCopy(null);
      setSelectedMemberId('');
      void qc.invalidateQueries({ queryKey: ['loans'] });
      void qc.invalidateQueries({ queryKey: ['catalog'] });
      void qc.invalidateQueries({ queryKey: ['members'] });
    },
    onError: (err) => setError(err instanceof Error ? err.message : t('dashboard.error')),
  });

  const returnMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/loans/${copy!.activeLoanId}/return`, {
        method: 'POST',
        body: JSON.stringify({ condition: returnCondition }),
      }),
    onSuccess: () => {
      setSuccess(t('scan.returnedSuccess'));
      setCopy(null);
      void qc.invalidateQueries({ queryKey: ['loans'] });
      void qc.invalidateQueries({ queryKey: ['catalog'] });
      void qc.invalidateQueries({ queryKey: ['members'] });
    },
    onError: (err) => setError(err instanceof Error ? err.message : t('dashboard.error')),
  });

  return (
    <div className="space-y-4 max-w-2xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">{t('scan.title')}</h1>
        <a
          href="/api/v1/copies/qr-sheet"
          target="_blank"
          rel="noreferrer"
          className="btn-secondary text-sm"
        >
          <Printer className="w-4 h-4" aria-hidden="true" />
          <span>{t('scan.printLabels')}</span>
        </a>
      </div>

      {/* Tap 1: Scan QR or type accession code */}
      <div className="card p-5 space-y-4">
        <button
          type="button"
          className="btn-primary w-full"
          onClick={() => setScanning((s) => !s)}
        >
          <Camera className="w-5 h-5" aria-hidden="true" />
          <span>{scanning ? t('scan.stopCamera') : t('scan.startCamera')}</span>
        </button>

        {scanning && (
          <video
            ref={videoRef}
            className="w-full rounded-lg border"
            style={{ borderColor: 'var(--border-default)' }}
          />
        )}

        <form onSubmit={(e) => void lookupByAccession(e)} className="flex gap-2">
          <input
            type="text"
            className="field-input"
            placeholder={t('scan.manualPlaceholder')}
            aria-label={t('scan.manualPlaceholder')}
            value={manualCode}
            onChange={(e) => setManualCode(e.target.value)}
          />
          <button type="submit" className="btn-secondary shrink-0">
            <Search className="w-4 h-4" aria-hidden="true" />
            <span>{t('scan.find')}</span>
          </button>
        </form>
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

      {/* Taps 2 & 3: Action Sheet */}
      {copy && (
        <div className="card p-5 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold">{copy.bookTitle}</h2>
              <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
                {copy.bookAuthor || '—'} · <span className="font-mono">{copy.accessionCode}</span>
              </p>
            </div>
            <span
              className="px-2.5 py-0.5 rounded-full text-xs font-semibold shrink-0"
              style={{
                backgroundColor:
                  copy.status === 'available'
                    ? 'var(--status-available-bg)'
                    : 'var(--status-reserved-bg)',
                color:
                  copy.status === 'available'
                    ? 'var(--status-available-fg)'
                    : 'var(--status-reserved-fg)',
              }}
            >
              {copy.status}
            </span>
          </div>

          {copy.status === 'available' ? (
            <div className="space-y-3">
              <label htmlFor="select-member" className="block text-sm font-medium">
                {t('scan.selectMember')}
              </label>
              <select
                id="select-member"
                className="field-input"
                value={selectedMemberId}
                onChange={(e) => setSelectedMemberId(e.target.value)}
              >
                <option value="">— {t('scan.chooseStudent')} —</option>
                {(membersQuery.data?.data ?? []).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.fullName} ({m.classLabel}) — {m.parentalConsentStatus}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!selectedMemberId || lendMutation.isPending}
                className="btn-primary w-full"
                onClick={() => lendMutation.mutate()}
              >
                {t('scan.issueBook')}
              </button>
            </div>
          ) : copy.activeLoanId ? (
            <div className="space-y-3">
              <div className="text-sm">
                <strong>{t('scan.borrowedBy')}:</strong> {copy.borrowerName} ({copy.borrowerClass})
                {copy.dueAt && (
                  <div className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                    Due: {new Date(copy.dueAt).toLocaleDateString()}
                  </div>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {(['good', 'worn', 'damaged', 'lost'] as const).map((cond) => (
                  <button
                    key={cond}
                    type="button"
                    className={returnCondition === cond ? 'btn-primary text-sm' : 'btn-secondary text-sm'}
                    onClick={() => setReturnCondition(cond)}
                  >
                    {cond}
                  </button>
                ))}
              </div>
              <button
                type="button"
                disabled={returnMutation.isPending}
                className="btn-primary w-full"
                onClick={() => returnMutation.mutate()}
              >
                {t('scan.markReturned')}
              </button>
            </div>
          ) : (
            <div className="text-sm" style={{ color: 'var(--status-overdue-fg)' }}>
              {t('scan.unavailable')}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
