import type { Permission } from '@fitmanager/shared';
import {
  Building2,
  CalendarCheck,
  CalendarClock,
  Dumbbell,
  Layers,
  LayoutDashboard,
  Inbox,
  MessagesSquare,
  ReceiptText,
  ScanLine,
  ScrollText,
  Settings,
  UserCog,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Shown only to users holding this permission. */
  permission?: Permission;
  /** Shown to users holding any of these. */
  anyPermission?: Permission[];
  /** A live count next to the label. */
  badge?: 'requests';
}

/** Only modules that exist are listed (no dead links). Later phases add their modules here. */
export const NAV: { section: string; items: NavItem[] }[] = [
  {
    section: 'Overview',
    items: [{ href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, permission: 'dashboard.view' }],
  },
  {
    section: 'Front desk',
    items: [
      { href: '/check-in', label: 'Check-in', icon: ScanLine, permission: 'attendance.mark' },
      { href: '/members', label: 'Members', icon: Users, permission: 'members.read' },
      { href: '/subscriptions', label: 'Memberships', icon: CalendarClock, permission: 'subscriptions.read' },
      { href: '/payments', label: 'Payments', icon: ReceiptText, permission: 'payments.read' },
      { href: '/requests', label: 'Requests', icon: Inbox, anyPermission: ['subscriptions.read', 'support.manage'], badge: 'requests' },
      { href: '/messages', label: 'Messages', icon: MessagesSquare, permission: 'notifications.read' },
    ],
  },
  {
    section: 'Operations',
    items: [
      { href: '/attendance', label: 'Attendance', icon: CalendarCheck, permission: 'attendance.read' },
      { href: '/trainers', label: 'Trainers', icon: Dumbbell, permission: 'trainers.read' },
      { href: '/expenses', label: 'Expenses', icon: Wallet, permission: 'expenses.read' },
    ],
  },
  {
    section: 'Setup',
    items: [
      { href: '/plans', label: 'Plans', icon: Layers, permission: 'plans.read' },
      { href: '/settings/branches', label: 'Branches', icon: Building2, permission: 'branches.read' },
      { href: '/settings/team', label: 'Team', icon: UserCog, permission: 'staff.read' },
      { href: '/settings/audit', label: 'Audit log', icon: ScrollText, permission: 'audit.read' },
      { href: '/settings/gym', label: 'Settings', icon: Settings, permission: 'settings.manage' },
    ],
  },
];

/** The first page this user may open, for redirects after sign-in. */
export function homeFor(permissions: readonly Permission[]): string {
  for (const section of NAV) {
    for (const item of section.items) {
      if (!item.permission || permissions.includes(item.permission)) return item.href;
    }
  }
  return '/account';
}
