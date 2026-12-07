import { describe, expect, it } from 'vitest';
import { PERMISSIONS, canManageRole, hasAllBranchAccess, roleHasPermission } from './permissions';

describe('role permissions', () => {
  it('owner has every staff permission but not member-portal access', () => {
    for (const p of PERMISSIONS) {
      expect(roleHasPermission('OWNER', p)).toBe(p !== 'portal.self');
    }
  });

  it('receptionist cannot see finances, refund, adjust subscriptions or manage staff', () => {
    for (const p of [
      'finance.view',
      'reports.financial',
      'payments.refund',
      'subscriptions.adjust',
      'subscriptions.cancel',
      'staff.manage',
      'settings.manage',
      'expenses.read',
      'audit.read',
      'attendance.override',
    ] as const) {
      expect(roleHasPermission('RECEPTIONIST', p)).toBe(false);
    }
    expect(roleHasPermission('RECEPTIONIST', 'payments.record')).toBe(true);
    expect(roleHasPermission('RECEPTIONIST', 'subscriptions.sell')).toBe(true);
  });

  it('manager cannot manage branches, settings or staff', () => {
    expect(roleHasPermission('MANAGER', 'branches.manage')).toBe(false);
    expect(roleHasPermission('MANAGER', 'settings.manage')).toBe(false);
    expect(roleHasPermission('MANAGER', 'staff.manage')).toBe(false);
    expect(roleHasPermission('MANAGER', 'finance.view')).toBe(true);
  });

  it('members only get portal access', () => {
    for (const p of PERMISSIONS) {
      expect(roleHasPermission('MEMBER', p)).toBe(p === 'portal.self');
    }
  });

  it('trainers cannot read payments or finance', () => {
    expect(roleHasPermission('TRAINER', 'payments.read')).toBe(false);
    expect(roleHasPermission('TRAINER', 'finance.view')).toBe(false);
  });

  it('only owners have all-branch access and can manage staff roles, never other owners', () => {
    expect(hasAllBranchAccess('OWNER')).toBe(true);
    expect(hasAllBranchAccess('MANAGER')).toBe(false);
    expect(canManageRole('OWNER', 'RECEPTIONIST')).toBe(true);
    expect(canManageRole('OWNER', 'OWNER')).toBe(false);
    expect(canManageRole('MANAGER', 'RECEPTIONIST')).toBe(false);
  });
});
