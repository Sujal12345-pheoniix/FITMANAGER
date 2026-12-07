/** Shapes shared by the API and its clients. */
import type { CalendarDate, DurationUnit } from './date';
import type { MemberStatus, PaymentStatus, SubscriptionStatus } from './status';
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

// ---------------------------------------------------------------- Phase 2

/** Money values are decimal strings with 2 places, e.g. "1500.00". */
export type Money = string;

export interface PlanDto {
  id: string;
  name: string;
  description: string;
  durationValue: number;
  durationUnit: DurationUnit;
  price: Money;
  registrationFee: Money;
  taxRatePercent: string;
  taxInclusive: boolean;
  allowDiscount: boolean;
  maxFreezeDays: number;
  maxFreezeCount: number;
  branchIds: string[];
  isActive: boolean;
  activeSubscriptions: number;
  createdAt: string;
}

export interface SubscriptionDto {
  id: string;
  memberId: string;
  memberName: string;
  memberCode: string;
  memberPhone: string;
  planId: string;
  planName: string;
  branchId: string;
  kind: 'NEW' | 'RENEWAL';
  previousSubscriptionId: string | null;
  startDate: CalendarDate;
  endDate: CalendarDate;
  effectiveEndDate: CalendarDate;
  frozenFrom: CalendarDate | null;
  frozenUntil: CalendarDate | null;
  freezeCount: number;
  freezeDays: number;
  /** Freeze policy copied from the plan at sale. */
  maxFreezeCount: number;
  maxFreezeDays: number;
  extensionDays: number;
  state: 'ACTIVE' | 'CANCELLED';
  status: SubscriptionStatus;
  daysLeft: number;
  listPrice: Money;
  registrationFee: Money;
  discount: Money;
  taxRatePercent: string;
  taxAmount: Money;
  finalAmount: Money;
  amountPaid: Money;
  amountWaived: Money;
  amountDue: Money;
  paymentStatus: PaymentStatus;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdAt: string;
}

export interface SubscriptionAdjustmentDto {
  id: string;
  type: 'FREEZE' | 'UNFREEZE' | 'EXTENSION' | 'CANCELLATION';
  days: number | null;
  fromDate: CalendarDate | null;
  toDate: CalendarDate | null;
  reason: string;
  actorName: string | null;
  createdAt: string;
}

export interface MemberListItemDto {
  id: string;
  memberCode: string;
  fullName: string;
  phone: string;
  email: string | null;
  homeBranchId: string;
  joinedOn: CalendarDate;
  status: MemberStatus;
  archived: boolean;
  current: {
    subscriptionId: string;
    planName: string;
    startDate: CalendarDate;
    effectiveEndDate: CalendarDate;
    daysLeft: number;
    amountDue: Money;
  } | null;
  totalDue: Money;
}

export interface MemberDetailDto extends MemberListItemDto {
  dateOfBirth: CalendarDate | null;
  gender: 'FEMALE' | 'MALE' | 'OTHER' | 'UNDISCLOSED' | null;
  address: string;
  emergencyContactName: string;
  emergencyContactPhone: string | null;
  notes: string;
  suspended: boolean;
  suspendedReason: string | null;
  archivedAt: string | null;
  archivedReason: string | null;
  createdAt: string;
  subscriptions: SubscriptionDto[];
  /** Suggested start date for the next renewal. */
  nextRenewalStart: CalendarDate;
}

export interface RefundDto {
  id: string;
  kind: 'REFUND' | 'REVERSAL';
  amount: Money;
  method: string;
  reason: string;
  recordedByName: string | null;
  createdAt: string;
}

export interface PaymentDto {
  id: string;
  receiptNo: string;
  memberId: string;
  memberName: string;
  memberCode: string;
  subscriptionId: string;
  planName: string;
  branchId: string;
  amount: Money;
  refunded: Money;
  method: string;
  reference: string;
  notes: string;
  status: 'COMPLETED' | 'PARTIALLY_REFUNDED' | 'REFUNDED' | 'REVERSED';
  paidAt: string;
  recordedByName: string | null;
  refunds: RefundDto[];
}

export interface ReceiptDto {
  payment: PaymentDto;
  gym: { name: string; phone: string | null; email: string | null; currency: string; timezone: string };
  branch: { name: string; address: string; phone: string | null };
  member: { fullName: string; memberCode: string; phone: string };
  subscription: {
    planName: string;
    startDate: CalendarDate;
    effectiveEndDate: CalendarDate;
    finalAmount: Money;
    amountPaid: Money;
    amountDue: Money;
  };
}

export interface MemberCreateResultDto {
  member: MemberDetailDto;
  /** The first payment, when one was taken at registration. */
  payment: PaymentDto | null;
}

export interface SubscriptionDetailDto {
  subscription: SubscriptionDto;
  adjustments: SubscriptionAdjustmentDto[];
  payments: PaymentDto[];
}

export interface SaleResultDto {
  subscription: SubscriptionDto;
  payment: PaymentDto | null;
}

export interface DashboardDto {
  today: CalendarDate;
  /** False when the user lacks finance.view: money figures are null and money lists are empty. */
  canViewFinance: boolean;
  range: { from: CalendarDate; to: CalendarDate };
  kpis: {
    totalMembers: number;
    activeMembers: number;
    expiredMembers: number;
    expiringIn7: number;
    expiringIn30: number;
    newMembers: number;
    /** Cash actually received in the range, net of refunds. Null without finance.view. */
    collected: Money | null;
    /** Unpaid balances on all subscriptions (receivables), as of today. Null without finance.view. */
    outstanding: Money | null;
    renewalRate: number | null;
    renewalsDue: number;
    renewalsDone: number;
  };
  /** Last 6 months ending with the month of range.to, net of refunds. */
  collectionsByMonth: { month: string; amount: Money }[];
  registrationsByMonth: { month: string; count: number }[];
  planDistribution: { planName: string; count: number }[];
  expiringToday: SubscriptionDto[];
  upcomingRenewals: SubscriptionDto[];
  overdue: SubscriptionDto[];
  recentPayments: PaymentDto[];
  recentMembers: MemberListItemDto[];
}
