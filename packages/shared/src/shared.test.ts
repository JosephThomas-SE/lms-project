import { describe, expect, it } from 'vitest';
import {
  canTransition,
  computeEffectiveScopes,
  isAssignmentActive,
  isRoleScopeValid,
  normalizeSearchText,
  requiresReason,
} from './index.js';

describe('normalizeSearchText (Malayalam + English)', () => {
  it('folds legacy ZWJ chillaksharam forms to modern atomic codepoints', () => {
    const legacyN = '\u0D28\u0D4D\u200D'; // ന്‍
    const atomicN = '\u0D7B'; // ൻ
    expect(normalizeSearchText(`വചനം ${legacyN}`)).toBe(normalizeSearchText(`വചനം ${atomicN}`));

    const legacyR = '\u0D30\u0D4D\u200D'; // ര്‍
    const atomicR = '\u0D7C'; // ർ
    expect(normalizeSearchText(`സൈ${legacyR}സ്`)).toBe(normalizeSearchText(`സൈ${atomicR}സ്`));

    const legacyL = '\u0D32\u0D4D\u200D'; // ല്‍
    const atomicL = '\u0D7D'; // ൽ
    expect(normalizeSearchText(`ബൈബി${legacyL}`)).toBe(normalizeSearchText(`ബൈബി${atomicL}`));
  });

  it('lowercases English titles and strips punctuation', () => {
    expect(normalizeSearchText('  Bits Of Success!  ')).toBe('bits of success');
  });
});

describe('roles & post-date scope evaluation', () => {
  const now = new Date('2026-06-15T12:00:00Z');

  it('treats expired, future, and revoked assignments as inactive', () => {
    expect(
      isAssignmentActive(
        { startsAt: '2026-01-01T00:00:00Z', endsAt: '2026-12-31T00:00:00Z', revokedAt: null },
        now,
      ),
    ).toBe(true);
    expect(
      isAssignmentActive(
        { startsAt: '2026-01-01T00:00:00Z', endsAt: '2026-06-01T00:00:00Z', revokedAt: null },
        now,
      ),
    ).toBe(false);
    expect(
      isAssignmentActive(
        { startsAt: '2026-07-01T00:00:00Z', endsAt: null, revokedAt: null },
        now,
      ),
    ).toBe(false);
    expect(
      isAssignmentActive(
        {
          startsAt: '2026-01-01T00:00:00Z',
          endsAt: null,
          revokedAt: '2026-06-10T00:00:00Z',
        },
        now,
      ),
    ).toBe(false);
  });

  it('computes union of active roles only', () => {
    const scopes = computeEffectiveScopes(
      [
        {
          id: '1',
          userId: 'u1',
          role: 'forane_vicar',
          dioceseId: 'd1',
          foraneId: 'f1',
          churchId: null,
          startsAt: '2025-01-01T00:00:00Z',
          endsAt: null,
          revokedAt: null,
        },
        {
          id: '2',
          userId: 'u1',
          role: 'church_vicar',
          dioceseId: 'd1',
          foraneId: 'f2',
          churchId: 'c9',
          startsAt: '2025-01-01T00:00:00Z',
          endsAt: '2026-01-01T00:00:00Z',
          revokedAt: null,
        },
      ],
      now,
    );
    expect(scopes.isSuperAdmin).toBe(false);
    expect(scopes.foraneVicarIds).toEqual(['f1']);
    expect(scopes.churchVicarIds).toEqual([]);
  });

  it('validates role scope matrix strictly', () => {
    expect(isRoleScopeValid('super_admin', { dioceseId: null, foraneId: null, churchId: null })).toBe(
      true,
    );
    expect(isRoleScopeValid('super_admin', { dioceseId: 'd1', foraneId: null, churchId: null })).toBe(
      false,
    );
    expect(
      isRoleScopeValid('diocese_approver', { dioceseId: 'd1', foraneId: null, churchId: null }),
    ).toBe(true);
    expect(
      isRoleScopeValid('forane_vicar', { dioceseId: 'd1', foraneId: 'f1', churchId: null }),
    ).toBe(true);
    expect(isRoleScopeValid('librarian', { dioceseId: 'd1', foraneId: 'f1', churchId: 'c1' })).toBe(
      true,
    );
    expect(isRoleScopeValid('librarian', { dioceseId: 'd1', foraneId: 'f1', churchId: null })).toBe(
      false,
    );
  });
});

describe('inter-church state machine', () => {
  it('enforces same_forane flow', () => {
    expect(canTransition('same_forane', 'requested', 'owner_confirmed')).toBe(true);
    expect(canTransition('same_forane', 'owner_confirmed', 'pending_forane_approval')).toBe(true);
    expect(canTransition('same_forane', 'pending_forane_approval', 'approved')).toBe(true);
    expect(canTransition('same_forane', 'approved', 'dispatched')).toBe(true);
    expect(canTransition('same_forane', 'dispatched', 'received')).toBe(true);
    expect(canTransition('same_forane', 'received', 'return_dispatched')).toBe(true);
    expect(canTransition('same_forane', 'return_dispatched', 'returned')).toBe(true);
    expect(canTransition('same_forane', 'requested', 'dispatched')).toBe(false);
  });

  it('enforces cross_forane flow', () => {
    expect(canTransition('cross_forane', 'pending_forane_endorsement', 'pending_diocese_approval')).toBe(
      true,
    );
    expect(canTransition('cross_forane', 'pending_diocese_approval', 'approved')).toBe(true);
    expect(canTransition('cross_forane', 'approved', 'owner_confirmed')).toBe(true);
    expect(canTransition('cross_forane', 'owner_confirmed', 'dispatched')).toBe(true);
    expect(canTransition('cross_forane', 'approved', 'dispatched')).toBe(false);
  });

  it('requires reason for rejected, lost, and damaged', () => {
    expect(requiresReason('rejected')).toBe(true);
    expect(requiresReason('lost')).toBe(true);
    expect(requiresReason('damaged')).toBe(true);
    expect(requiresReason('returned')).toBe(false);
  });
});
