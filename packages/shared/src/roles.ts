/**
 * Roles supported by the Sunday School LMS.
 * Note: "student" has no login in the first release and is not persisted in role_assignments.
 */
export const STAFF_ROLES = [
  'super_admin',
  'diocese_approver',
  'forane_vicar',
  'church_vicar',
  'librarian',
] as const;

export type StaffRole = (typeof STAFF_ROLES)[number];

export interface RoleAssignmentScope {
  id: string;
  userId: string;
  role: StaffRole;
  dioceseId: string | null;
  foraneId: string | null;
  churchId: string | null;
  startsAt: string;
  endsAt: string | null;
  revokedAt: string | null;
}

export interface EffectiveScopes {
  isSuperAdmin: boolean;
  dioceseIds: string[];
  foraneIds: string[];
  churchIds: string[];
  dioceseApproverIds: string[];
  foraneVicarIds: string[];
  churchVicarIds: string[];
  librarianChurchIds: string[];
}

export function isAssignmentActive(
  a: Pick<RoleAssignmentScope, 'startsAt' | 'endsAt' | 'revokedAt'>,
  now: Date = new Date(),
): boolean {
  if (a.revokedAt !== null) return false;
  const start = new Date(a.startsAt).getTime();
  if (Number.isNaN(start) || start > now.getTime()) return false;
  if (a.endsAt !== null) {
    const end = new Date(a.endsAt).getTime();
    if (Number.isNaN(end) || end <= now.getTime()) return false;
  }
  return true;
}

export function computeEffectiveScopes(
  assignments: RoleAssignmentScope[],
  now: Date = new Date(),
): EffectiveScopes {
  const dioceseIds = new Set<string>();
  const foraneIds = new Set<string>();
  const churchIds = new Set<string>();
  const dioceseApproverIds = new Set<string>();
  const foraneVicarIds = new Set<string>();
  const churchVicarIds = new Set<string>();
  const librarianChurchIds = new Set<string>();
  let isSuperAdmin = false;

  for (const a of assignments) {
    if (!isAssignmentActive(a, now)) continue;
    switch (a.role) {
      case 'super_admin':
        isSuperAdmin = true;
        break;
      case 'diocese_approver':
        if (a.dioceseId) {
          dioceseIds.add(a.dioceseId);
          dioceseApproverIds.add(a.dioceseId);
        }
        break;
      case 'forane_vicar':
        if (a.dioceseId) dioceseIds.add(a.dioceseId);
        if (a.foraneId) {
          foraneIds.add(a.foraneId);
          foraneVicarIds.add(a.foraneId);
        }
        break;
      case 'church_vicar':
        if (a.dioceseId) dioceseIds.add(a.dioceseId);
        if (a.foraneId) foraneIds.add(a.foraneId);
        if (a.churchId) {
          churchIds.add(a.churchId);
          churchVicarIds.add(a.churchId);
        }
        break;
      case 'librarian':
        if (a.dioceseId) dioceseIds.add(a.dioceseId);
        if (a.foraneId) foraneIds.add(a.foraneId);
        if (a.churchId) {
          churchIds.add(a.churchId);
          librarianChurchIds.add(a.churchId);
        }
        break;
    }
  }

  return {
    isSuperAdmin,
    dioceseIds: [...dioceseIds],
    foraneIds: [...foraneIds],
    churchIds: [...churchIds],
    dioceseApproverIds: [...dioceseApproverIds],
    foraneVicarIds: [...foraneVicarIds],
    churchVicarIds: [...churchVicarIds],
    librarianChurchIds: [...librarianChurchIds],
  };
}

export function isRoleScopeValid(
  role: StaffRole,
  scope: { dioceseId: string | null; foraneId: string | null; churchId: string | null },
): boolean {
  switch (role) {
    case 'super_admin':
      return scope.dioceseId === null && scope.foraneId === null && scope.churchId === null;
    case 'diocese_approver':
      return scope.dioceseId !== null && scope.foraneId === null && scope.churchId === null;
    case 'forane_vicar':
      return scope.dioceseId !== null && scope.foraneId !== null && scope.churchId === null;
    case 'church_vicar':
    case 'librarian':
      return scope.dioceseId !== null && scope.foraneId !== null && scope.churchId !== null;
  }
}

export const ROLE_LABELS_EN: Record<StaffRole, string> = {
  super_admin: 'Super Admin',
  diocese_approver: 'Diocese Approver',
  forane_vicar: 'Forane Vicar',
  church_vicar: 'Church Vicar',
  librarian: 'Librarian',
};

export const ROLE_LABELS_ML: Record<StaffRole, string> = {
  super_admin: 'സൂപ്പർ അഡ്മിൻ',
  diocese_approver: 'രൂപത അംഗീകാരി',
  forane_vicar: 'ഫൊറോനാ വികാരി',
  church_vicar: 'ഇടവക വികാരി',
  librarian: 'ലൈബ്രേറിയൻ',
};
