export const REQUEST_TYPES = ['same_forane', 'cross_forane'] as const;
export type RequestType = (typeof REQUEST_TYPES)[number];

export const REQUEST_STATUSES = [
  'requested',
  'pending_forane_endorsement',
  'owner_confirmed',
  'pending_forane_approval',
  'pending_diocese_approval',
  'approved',
  'dispatched',
  'received',
  'return_dispatched',
  'returned',
  'rejected',
  'cancelled',
  'expired',
  'overdue',
  'lost',
  'damaged',
] as const;

export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const TERMINAL_REQUEST_STATUSES: ReadonlySet<RequestStatus> = new Set([
  'returned',
  'rejected',
  'cancelled',
  'expired',
  'lost',
  'damaged',
]);

export const RESERVING_REQUEST_STATUSES: ReadonlySet<RequestStatus> = new Set([
  'owner_confirmed',
  'pending_forane_approval',
  'pending_diocese_approval',
  'approved',
  'dispatched',
  'received',
  'return_dispatched',
  'overdue',
]);

export const ALLOWED_TRANSITIONS: Record<RequestType, Record<RequestStatus, readonly RequestStatus[]>> = {
  same_forane: {
    requested: ['owner_confirmed', 'rejected', 'cancelled', 'expired'],
    pending_forane_endorsement: [],
    owner_confirmed: ['pending_forane_approval', 'cancelled'],
    pending_forane_approval: ['approved', 'rejected', 'cancelled', 'expired'],
    pending_diocese_approval: ['approved', 'rejected', 'cancelled', 'expired'],
    approved: ['dispatched', 'cancelled', 'expired'],
    dispatched: ['received', 'lost'],
    received: ['return_dispatched', 'overdue', 'lost', 'damaged'],
    overdue: ['return_dispatched', 'lost', 'damaged'],
    return_dispatched: ['returned', 'damaged', 'lost'],
    returned: [],
    rejected: [],
    cancelled: [],
    expired: [],
    lost: [],
    damaged: [],
  },
  cross_forane: {
    requested: [],
    pending_forane_endorsement: ['pending_diocese_approval', 'rejected', 'cancelled', 'expired'],
    pending_diocese_approval: ['approved', 'rejected', 'cancelled', 'expired'],
    approved: ['owner_confirmed', 'rejected', 'cancelled', 'expired'],
    owner_confirmed: ['dispatched', 'cancelled'],
    pending_forane_approval: [],
    dispatched: ['received', 'lost'],
    received: ['return_dispatched', 'overdue', 'lost', 'damaged'],
    overdue: ['return_dispatched', 'lost', 'damaged'],
    return_dispatched: ['returned', 'damaged', 'lost'],
    returned: [],
    rejected: [],
    cancelled: [],
    expired: [],
    lost: [],
    damaged: [],
  },
};

export function canTransition(
  requestType: RequestType,
  from: RequestStatus,
  to: RequestStatus,
): boolean {
  return ALLOWED_TRANSITIONS[requestType][from].includes(to);
}

export function requiresReason(to: RequestStatus): boolean {
  return to === 'rejected' || to === 'lost' || to === 'damaged';
}
