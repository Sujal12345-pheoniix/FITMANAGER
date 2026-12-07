/** Shapes shared by the API and its clients. */
import type { CalendarDate } from './date';
import type { Permission, PlatformRole, TenantRole } from './permissions';

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    /** Field errors keyed by dotted path, for forms. */
    fields?: Record<string, string[]>;
    requestId?: string;
  };
}

export interface Paginated<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface BranchDto {
  id: string;
  name: string;
  code: string;
  address: string;
  phone: string | null;
  timezone: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface TenantDto {
  id: string;
  name: string;
  slug: string;
  status: 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  timezone: string;
  currency: string;
  contactPhone: string | null;
  contactEmail: string | null;
  expiringSoonDays: number;
}

export interface SessionDto {
  user: { id: string; name: string; email: string };
  /** Present for platform administrators. */
  platformRole: PlatformRole | null;
  /** Present when the session is bound to a gym. */
  tenant: (TenantDto & { today: CalendarDate }) | null;
  role: TenantRole | null;
  permissions: Permission[];
  /** Branches this user may access (all active branches for OWNER). */
  branches: Pick<BranchDto, 'id' | 'name' | 'code'>[];
  csrfToken: string;
}

export interface StaffDto {
  membershipId: string;
  userId: string;
  name: string;
  email: string;
  role: TenantRole;
  status: 'INVITED' | 'ACTIVE' | 'DISABLED';
  branchIds: string[];
  lastLoginAt: string | null;
  createdAt: string;
}

export interface AuditLogDto {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  actorName: string | null;
  at: string;
  metadata: unknown;
}
