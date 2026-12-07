import type { Permission } from '@fitmanager/shared';
import { Building2, LayoutDashboard, ScrollText, Settings, Users, type LucideIcon } from 'lucide-react';

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Shown only to users holding this permission. */
  permission?: Permission;
}

/**
 * Only modules that exist are listed (no dead links). Members, Memberships, Renewals,
 * Payments etc. are added here as each phase ships.
 */
export const NAV: { section: string; items: NavItem[] }[] = [
  {
    section: 'Overview',
    items: [{ href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, permission: 'branches.read' }],
  },
  {
    section: 'Administration',
    items: [
      { href: '/settings/branches', label: 'Branches', icon: Building2, permission: 'branches.read' },
      { href: '/settings/team', label: 'Team', icon: Users, permission: 'staff.read' },
      { href: '/settings/audit', label: 'Audit log', icon: ScrollText, permission: 'audit.read' },
      { href: '/settings/gym', label: 'Settings', icon: Settings, permission: 'settings.manage' },
    ],
  },
];
