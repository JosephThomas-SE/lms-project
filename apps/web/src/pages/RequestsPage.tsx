import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiClientError, apiFetch } from '../api';

interface RequestSummary {
  id: string;
  requestType: 'same_forane' | 'cross_forane';
  status: string;
  bookTitle: string;
  bookAuthor: string;
  copyCode: string | null;
  requesterChurchName: string;
  ownerChurchName: string;
  requestedByName: string;
  reason: string | null;
  rejectionReason: string | null;
  createdAt: string;
  expiresAt: string;
}

interface RequestDetail extends RequestSummary {
  events: Array<{
    id: string;
    fromStatus: string | null;
    toStatus: string;
    actorName: string;
    actorRole: string | null;
    reason: string | null;
    createdAt: string;
  }>;
}

export function RequestsPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [copyIdInput, setCopyIdInput] = useState('');
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const listQuery = useQuery({
    queryKey: ['requests'],
    queryFn: () => apiFetch<{ data: RequestSummary[] }>('/requests'),
  });

  const detailQuery = useQuery({
    queryKey: ['request', selectedId],
    enabled: !!selectedId,
    queryFn: () => apiFetch<{ data: RequestDetail }>(`/requests/${selectedId}`),
  });

  const transitionMutation = useMutation({
    mutationFn: (vars: { id: string; toStatus: string; copyId?: string; reason?: string }) =>
      apiFetch(`/requests/${vars.id}/transition`, {
        method: 'POST',
        body: JSON.stringify({
          toStatus: vars.toStatus,
          ...(vars.copyId ? { copyId: vars.copyId } : {}),
          ...(vars.reason ? { reason: vars.reason } : {}),
        }),
      }),
    onSuccess: () => {
      setMsg({ type: 'ok', text: t('requests.updated') });
      setReason('');
      setCopyIdInput('');
      void qc.invalidateQueries({ queryKey: ['requests'] });
      void qc.invalidateQueries({ queryKey: ['request', selectedId] });
    },
    onError: (err) => {
      setMsg({
        type: 'err',
        text: err instanceof ApiClientError ? err.message : t('dashboard.error'),
      });
    },
  });

  const selected = detailQuery.data?.data ?? null;

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{t('requests.title')}</h1>

      {msg && (
        <div
          role={msg.type === 'err' ? 'alert' : 'status'}
          className="card px-4 py-3 text-sm font-medium"
          style={{
            backgroundColor:
              msg.type === 'err' ? 'var(--status-overdue-bg)' : 'var(--status-available-bg)',
            color: msg.type === 'err' ? 'var(--status-overdue-fg)' : 'var(--status-available-fg)',
          }}
        >
          {msg.text}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Request list */}
        <div className="space-y-3">
          {listQuery.isLoading ? (
            <div className="card p-6 text-sm" style={{ color: 'var(--text-secondary)' }}>
              {t('dashboard.loading')}
            </div>
          ) : listQuery.isError ? (
            <div role="alert" className="card p-6 text-sm" style={{ color: 'var(--status-overdue-fg)' }}>
              {t('dashboard.error')}
            </div>
          ) : !listQuery.data?.data.length ? (
            <div className="card p-6 text-sm" style={{ color: 'var(--text-secondary)' }}>
              {t('requests.empty')}
            </div>
          ) : (
            listQuery.data.data.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => {
                  setSelectedId(r.id);
                  setMsg(null);
                }}
                className="card p-4 w-full text-left space-y-1.5 cursor-pointer"
                style={{
                  borderColor: selectedId === r.id ? 'var(--accent-primary)' : 'var(--border-default)',
                }}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="font-semibold">{r.bookTitle}</div>
                  <span
                    className="shrink-0 px-2 py-0.5 rounded-full text-xs font-semibold"
                    style={{
                      backgroundColor:
                        r.status === 'rejected' || r.status === 'lost' || r.status === 'overdue'
                          ? 'var(--status-overdue-bg)'
                          : r.status === 'returned' || r.status === 'approved'
                            ? 'var(--status-available-bg)'
                            : 'var(--status-reserved-bg)',
                      color:
                        r.status === 'rejected' || r.status === 'lost' || r.status === 'overdue'
                          ? 'var(--status-overdue-fg)'
                          : r.status === 'returned' || r.status === 'approved'
                            ? 'var(--status-available-fg)'
                            : 'var(--status-reserved-fg)',
                    }}
                  >
                    {r.status}
                  </span>
                </div>
                <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                  {r.requesterChurchName} → {r.ownerChurchName} ({r.requestType})
                </div>
              </button>
            ))
          )}
        </div>

        {/* One-screen approval & history panel */}
        {selected && (
          <div className="card p-5 space-y-4 h-fit">
            <div>
              <h2 className="text-lg font-bold">{selected.bookTitle}</h2>
              <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
                {selected.requesterChurchName} → {selected.ownerChurchName}
              </p>
              <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
                Requested by {selected.requestedByName} on{' '}
                {new Date(selected.createdAt).toLocaleDateString()}
                {selected.copyCode ? ` · Copy: ${selected.copyCode}` : ''}
              </p>
              {selected.rejectionReason && (
                <p className="text-sm mt-2 font-medium" style={{ color: 'var(--status-overdue-fg)' }}>
                  Rejection reason: {selected.rejectionReason}
                </p>
              )}
            </div>

            <div className="space-y-2 border-t pt-3" style={{ borderColor: 'var(--border-default)' }}>
              {selected.status === 'requested' && (
                <input
                  type="text"
                  className="field-input text-sm"
                  placeholder="Copy UUID to reserve (owner)"
                  value={copyIdInput}
                  onChange={(e) => setCopyIdInput(e.target.value)}
                />
              )}
              <input
                type="text"
                className="field-input text-sm"
                placeholder={t('requests.reasonPlaceholder')}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
              <div className="flex flex-wrap gap-2">
                {selected.status === 'requested' && (
                  <button
                    type="button"
                    className="btn-primary text-xs"
                    disabled={transitionMutation.isPending}
                    onClick={() =>
                      transitionMutation.mutate({
                        id: selected.id,
                        toStatus: 'owner_confirmed',
                        copyId: copyIdInput.trim() || undefined,
                      })
                    }
                  >
                    Confirm Copy
                  </button>
                )}
                {selected.status === 'pending_forane_endorsement' && (
                  <button
                    type="button"
                    className="btn-primary text-xs"
                    disabled={transitionMutation.isPending}
                    onClick={() =>
                      transitionMutation.mutate({
                        id: selected.id,
                        toStatus: 'pending_diocese_approval',
                        reason: reason.trim() || undefined,
                      })
                    }
                  >
                    Raise to Diocese
                  </button>
                )}
                {(selected.status === 'pending_forane_approval' ||
                  selected.status === 'pending_diocese_approval') && (
                  <button
                    type="button"
                    className="btn-primary text-xs"
                    disabled={transitionMutation.isPending}
                    onClick={() =>
                      transitionMutation.mutate({
                        id: selected.id,
                        toStatus: 'approved',
                        reason: reason.trim() || undefined,
                      })
                    }
                  >
                    {selected.status === 'pending_diocese_approval'
                      ? 'Approve (Diocese)'
                      : 'Approve'}
                  </button>
                )}
                {selected.status === 'approved' &&
                  selected.requestType === 'cross_forane' &&
                  !selected.copyCode && (
                    <button
                      type="button"
                      className="btn-primary text-xs"
                      disabled={transitionMutation.isPending}
                      onClick={() =>
                        transitionMutation.mutate({
                          id: selected.id,
                          toStatus: 'owner_confirmed',
                          copyId: copyIdInput.trim() || undefined,
                        })
                      }
                    >
                      Confirm Copy
                    </button>
                  )}
                {(selected.status === 'approved' &&
                  (selected.requestType === 'same_forane' || selected.copyCode)) ||
                selected.status === 'owner_confirmed' ? (
                  <button
                    type="button"
                    className="btn-primary text-xs"
                    disabled={transitionMutation.isPending}
                    onClick={() =>
                      transitionMutation.mutate({
                        id: selected.id,
                        toStatus: 'dispatched',
                      })
                    }
                  >
                    Dispatch Copy
                  </button>
                ) : null}
                {selected.status === 'dispatched' && (
                  <button
                    type="button"
                    className="btn-primary text-xs"
                    disabled={transitionMutation.isPending}
                    onClick={() =>
                      transitionMutation.mutate({ id: selected.id, toStatus: 'received' })
                    }
                  >
                    Confirm Receipt
                  </button>
                )}
                {['received', 'overdue'].includes(selected.status) && (
                  <button
                    type="button"
                    className="btn-primary text-xs"
                    disabled={transitionMutation.isPending}
                    onClick={() =>
                      transitionMutation.mutate({ id: selected.id, toStatus: 'return_dispatched' })
                    }
                  >
                    Dispatch Return
                  </button>
                )}
                {selected.status === 'return_dispatched' && (
                  <button
                    type="button"
                    className="btn-primary text-xs"
                    disabled={transitionMutation.isPending}
                    onClick={() =>
                      transitionMutation.mutate({ id: selected.id, toStatus: 'returned' })
                    }
                  >
                    Confirm Return
                  </button>
                )}
                {[
                  'requested',
                  'pending_forane_endorsement',
                  'pending_forane_approval',
                  'pending_diocese_approval',
                ].includes(selected.status) && (
                  <button
                    type="button"
                    className="btn-secondary text-xs"
                    disabled={transitionMutation.isPending}
                    onClick={() =>
                      transitionMutation.mutate({
                        id: selected.id,
                        toStatus: 'rejected',
                        reason: reason.trim(),
                      })
                    }
                  >
                    Reject
                  </button>
                )}
              </div>
            </div>

            <div className="border-t pt-3 space-y-2" style={{ borderColor: 'var(--border-default)' }}>
              <h3 className="text-sm font-semibold">{t('requests.history')}</h3>
              <ol className="space-y-2 text-xs">
                {selected.events.map((ev) => (
                  <li key={ev.id} className="flex flex-col">
                    <span className="font-medium">
                      {ev.fromStatus ? `${ev.fromStatus} → ` : ''}
                      {ev.toStatus}
                    </span>
                    <span style={{ color: 'var(--text-secondary)' }}>
                      {ev.actorName} ({ev.actorRole ?? 'system'}) ·{' '}
                      {new Date(ev.createdAt).toLocaleString()}
                      {ev.reason ? ` — ${ev.reason}` : ''}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
