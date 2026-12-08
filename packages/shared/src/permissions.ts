/**
 * Role → permission matrix (ADR-05). The API enforces it; the web app uses it only to hide
 * controls the user cannot use.
 */

export const TENANT_ROLES = ['OWNER', 'MANAGER', 'RECEPTIONIST', 'TRAINER', 'MEMBER'] as const;
export type TenantRole = (typeof TENANT_ROLES)[number];

/** Roles an owner can grant to staff accounts. */
export const STAFF_ROLES = ['MANAGER', 'RECEPTIONIST', 'TRAINER'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const PLATFORM_ROLES = ['SUPER_ADMIN'] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export const PERMISSIONS = [
  'dashboard.view',
  'finance.view',
  'members.read',
  'members.write',
  'members.archive',
  'members.import',
  'members.export',
  'plans.read',
  'plans.manage',
  'subscriptions.read',
  'subscriptions.sell',
  'subscriptions.adjust',
  'subscriptions.cancel',
  'payments.read',
  'payments.record',
  'payments.refund',
  'attendance.read',
  'attendance.mark',
  'attendance.override',
  'trainers.read',
  'trainers.manage',
  /** Log and update personal-training sessions. A TRAINER only for their own profile. */
  'trainers.sessions',
  'expenses.read',
  'expenses.manage',
  'reports.view',
  'reports.financial',
  'notifications.read',
  'notifications.send',
  'notifications.manage',
  'staff.read',
  'staff.manage',
  'branches.read',
  'branches.manage',
  'settings.manage',
  'audit.read',
  /** Answer members' support requests from the member app. */
  'support.manage',
  'portal.self',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const PLATFORM_PERMISSIONS = [
  'platform.tenants.read',
  'platform.tenants.manage',
  'platform.plans.manage',
  'platform.audit.read',
  'platform.health.read',
] as const;
export type PlatformPermission = (typeof PLATFORM_PERMISSIONS)[number];

const STAFF_PERMS = PERMISSIONS.filter((p) => p !== 'portal.self');

const MANAGER_DENY: Permission[] = ['branches.manage', 'settings.manage', 'staff.manage'];

export const ROLE_PERMISSIONS: Record<TenantRole, ReadonlySet<Permission>> = {
  OWNER: new Set(STAFF_PERMS),
  MANAGER: new Set(STAFF_PERMS.filter((p) => !MANAGER_DENY.includes(p))),
  RECEPTIONIST: new Set<Permission>([
    'dashboard.view',
    'members.read',
    'members.write',
    'plans.read',
    'subscriptions.read',
    'subscriptions.sell',
    'payments.read',
    'payments.record',
    'attendance.read',
    'attendance.mark',
    'trainers.read',
    'trainers.sessions',
    'reports.view',
    'notifications.read',
    'notifications.send',
    'branches.read',
    'support.manage',
  ]),
  TRAINER: new Set<Permission>([
    'members.read',
    'attendance.read',
    'attendance.mark',
    'trainers.read',
    'trainers.sessions',
    'branches.read',
  ]),
  MEMBER: new Set<Permission>(['portal.self']),
};

export const PLATFORM_ROLE_PERMISSIONS: Record<PlatformRole, ReadonlySet<PlatformPermission>> = {
  SUPER_ADMIN: new Set(PLATFORM_PERMISSIONS),
};

export function roleHasPermission(role: TenantRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].has(permission);
}

export function permissionsForRole(role: TenantRole): Permission[] {
  return [...ROLE_PERMISSIONS[role]];
}

/** OWNER sees every branch; other staff roles are limited to their assigned branches. */
export function hasAllBranchAccess(role: TenantRole): boolean {
  return role === 'OWNER';
}

/** Whether `actor` may create, edit or remove a staff account that holds `target`. */
export function canManageRole(actor: TenantRole, target: TenantRole): boolean {
  if (actor !== 'OWNER') return false;
  return (STAFF_ROLES as readonly string[]).includes(target);
}
