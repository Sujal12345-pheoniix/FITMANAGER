/** Shapes shared by the API and its clients. */
import type { CalendarDate, DurationUnit } from './date';
import type { MemberStatus, PaymentStatus, SubscriptionStatus } from './status';
import type { Permission, PlatformRole, TenantRole } from './permissions';
import type { NotificationCategory, NotificationChannel, NotificationStatus, NotificationTrigger } from './messaging';
import type { EligibilityProblem, TrainingSessionStatus } from './operations';
import type { CheckInMethod } from './schemas/operations';
import type { AppAccessStatus, RenewalRequestStatus, SupportCategory, SupportStatus } from './portal';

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
  autoCheckoutHours: number;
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
  /** Which messages the member gets (false = opted out). */
  communication: MemberCommunicationDto;
  /** Member app sign-in. Null for viewers without members.write. */
  appAccess: MemberAppAccessDto | null;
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
    /** Visits today and members inside now. Null without attendance.read. */
    checkInsToday: number | null;
    presentNow: number | null;
    /** Expenses dated in the range (not void). Null without expenses.read and finance.view. */
    expenses: Money | null;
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

// ------------------------------------------------------------------------------- messaging

export interface ChannelStatusDto {
  channel: NotificationChannel;
  /** A real provider has credentials. */
  configured: boolean;
  /** Development simulator: messages are recorded but nothing leaves the server. */
  simulated: boolean;
  provider: string | null;
}

export interface MessagingSettingsDto {
  remindersEnabled: boolean;
  reminderHour: number;
  phoneCountryCode: string;
  timezone: string;
  channels: ChannelStatusDto[];
  /** False when the API has no Redis: messages wait in the outbox until a worker picks them up. */
  queueConnected: boolean;
  recentRuns: { localDate: CalendarDate; created: number; finishedAt: string | null; error: string | null }[];
}

export interface TemplateDto {
  id: string;
  name: string;
  channel: NotificationChannel;
  category: NotificationCategory;
  subject: string;
  body: string;
  providerTemplateId: string;
  language: string;
  isActive: boolean;
  ruleCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface RuleDto {
  id: string;
  name: string;
  trigger: NotificationTrigger;
  offsetDays: number;
  /** "7 days before expiry". */
  timing: string;
  isEnabled: boolean;
  template: { id: string; name: string; channel: NotificationChannel; isActive: boolean };
  createdAt: string;
}

export interface NotificationDto {
  id: string;
  channel: NotificationChannel;
  category: NotificationCategory;
  status: NotificationStatus;
  recipient: string;
  subject: string;
  /** Rendered text (for SMS/WhatsApp, as the provider template will show it). */
  body: string;
  skipReason: string | null;
  lastError: string | null;
  attempts: number;
  provider: string | null;
  member: { id: string; fullName: string; memberCode: string } | null;
  source: { kind: 'rule' | 'manual'; name: string };
  triggeredBy: string | null;
  createdAt: string;
  sentAt: string | null;
  deliveredAt: string | null;
  readAt: string | null;
  failedAt: string | null;
}

export interface NotificationDetailDto extends NotificationDto {
  providerMessageId: string | null;
  providerTemplate: string;
  params: { name: string; value: string }[];
  events: { id: string; status: NotificationStatus; detail: string; createdAt: string }[];
}

export interface NotificationListDto extends Paginated<NotificationDto> {
  /** Counts by status for the same filters (ignoring the status filter). */
  summary: Partial<Record<NotificationStatus, number>>;
}

export interface SendPreviewDto {
  recipients: number;
  ready: number;
  skipped: { reason: string; count: number }[];
  sample: { member: string; recipient: string; subject: string; body: string } | null;
}

export interface SendResultDto {
  created: number;
  ready: number;
  skipped: number;
  /** False if the queue was unreachable: the messages wait in the outbox and are sent later. */
  queued: boolean;
}

export interface MemberCommunicationDto {
  email: boolean;
  sms: boolean;
  whatsapp: boolean;
  marketing: boolean;
}

export interface ImportJobDto {
  id: string;
  fileName: string;
  branch: { id: string; name: string };
  status: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED';
  totalRows: number;
  createdRows: number;
  skippedRows: number;
  problems: { row: number; field?: string; message: string }[];
  error: string | null;
  createdBy: string | null;
  createdAt: string;
  finishedAt: string | null;
}

// ------------------------------------------------------------------------------ Phase 4

export interface EligibilityDto {
  eligible: boolean;
  problem: EligibilityProblem | null;
  message: string;
  subscription: { id: string; planName: string; endDate: CalendarDate; daysLeft: number } | null;
  balanceDue: Money;
  /** The member's visit in progress, if any (at any branch). */
  openVisit: { id: string; branchName: string; checkInAt: string } | null;
}

/** A member as the front desk sees them: enough to recognise them, nothing more. */
export interface CheckInMemberDto {
  id: string;
  memberCode: string;
  fullName: string;
  /** Last 4 digits only. */
  phoneLast4: string;
  homeBranchName: string;
}

export interface CheckInCandidateDto extends CheckInMemberDto {
  eligibility: EligibilityDto;
}

export interface CheckInDto {
  id: string;
  member: CheckInMemberDto;
  branch: { id: string; name: string };
  checkInAt: string;
  checkOutAt: string | null;
  checkOutSource: 'STAFF' | 'AUTO' | null;
  /** Minutes inside; null while the visit is open. */
  durationMinutes: number | null;
  method: CheckInMethod;
  planName: string | null;
  overrideReason: string | null;
  overriddenProblem: string | null;
  recordedBy: string | null;
}

export interface CheckInResultDto {
  checkIn: CheckInDto;
  eligibility: EligibilityDto;
}

export interface PresentNowDto {
  items: CheckInDto[];
  /** Visits open longer than the auto check-out window are not counted as present. */
  autoCheckoutHours: number;
}

export interface AttendanceListDto extends Paginated<CheckInDto> {
  summary: { visits: number; uniqueMembers: number; overridden: number };
}

export interface AttendanceStatsDto {
  from: CalendarDate;
  to: CalendarDate;
  visits: number;
  uniqueMembers: number;
  averageMinutes: number | null;
  /** Visits per day, every day of the range included. */
  daily: { date: CalendarDate; visits: number }[];
  /** heatmap[weekday 0=Mon..6=Sun][hour 0..23], by check-in time in the gym's timezone. */
  heatmap: number[][];
  byHour: number[];
}

export interface MemberCardDto {
  memberId: string;
  memberCode: string;
  fullName: string;
  gymName: string;
  cardVersion: number;
  issuedAt: string | null;
  token: string;
  /** The token as an SVG QR code. */
  qrSvg: string;
}

export interface MemberAttendanceDto {
  visitsThisMonth: number;
  visitsLast30Days: number;
  lastVisitAt: string | null;
  items: CheckInDto[];
}

export interface TrainerShiftDto {
  id: string;
  weekday: number;
  branchId: string;
  branchName: string;
  start: string;
  end: string;
}

export interface TrainerListItemDto {
  id: string;
  fullName: string;
  phone: string;
  email: string | null;
  specializations: string[];
  homeBranch: { id: string; name: string };
  isActive: boolean;
  activeClients: number;
  sessionsThisMonth: number;
  /** Null for viewers without finance.view. */
  monthlySalary: Money | null;
  sessionRate: Money | null;
  linkedUser: { id: string; name: string; email: string } | null;
}

export interface TrainerDetailDto extends TrainerListItemDto {
  bio: string;
  joinedOn: CalendarDate;
  shifts: TrainerShiftDto[];
  /** Whether the viewer is this trainer (signed in with the linked login). */
  isSelf: boolean;
}

export interface TrainerAssignmentDto {
  id: string;
  member: { id: string; memberCode: string; fullName: string };
  trainerId: string;
  trainerName: string;
  startDate: CalendarDate;
  endDate: CalendarDate | null;
  notes: string;
}

export interface TrainingSessionDto {
  id: string;
  trainerId: string;
  member: { id: string; memberCode: string; fullName: string } | null;
  branch: { id: string; name: string };
  date: CalendarDate;
  startTime: string | null;
  durationMinutes: number;
  status: TrainingSessionStatus;
  notes: string;
  /** Null for viewers without finance.view. */
  rate: Money | null;
  paid: boolean;
}

export interface TrainerPayoutDto {
  id: string;
  month: string;
  salary: Money;
  sessionCount: number;
  sessionAmount: Money;
  adjustment: Money;
  adjustmentNote: string;
  total: Money;
  paidOn: CalendarDate;
  method: string;
  expenseId: string;
  voidedAt: string | null;
  voidReason: string | null;
  recordedBy: string | null;
  createdAt: string;
}

/** A trainer's month: what is owed and what was paid. */
export interface TrainerPayStatementDto {
  month: string;
  salary: Money;
  completedUnpaid: { count: number; amount: Money };
  scheduled: number;
  /** What a payout recorded now would come to (before any adjustment). */
  due: Money;
  payout: TrainerPayoutDto | null;
  history: TrainerPayoutDto[];
}

export interface ExpenseCategoryDto {
  id: string;
  name: string;
  systemKey: string | null;
  isActive: boolean;
  expenseCount: number;
}

export interface ExpenseAttachmentDto {
  id: string;
  fileName: string;
  contentType: string;
  size: number;
  createdAt: string;
}

export interface ExpenseDto {
  id: string;
  branch: { id: string; name: string };
  category: { id: string; name: string };
  amount: Money;
  expenseDate: CalendarDate;
  vendor: string;
  method: string;
  reference: string;
  notes: string;
  recordedBy: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  /** Set when the expense is a trainer payout: edit or void it from the trainer's page. */
  payout: { id: string; trainerId: string; trainerName: string; month: string } | null;
  attachments: ExpenseAttachmentDto[];
  createdAt: string;
}

export interface ExpenseListDto extends Paginated<ExpenseDto> {
  summary: { total: Money; count: number; byCategory: { categoryId: string; name: string; total: Money }[] };
}

export interface StaffDetailDto extends StaffDto {
  phone: string | null;
  activeSessions: number;
  trainerProfile: { id: string; fullName: string } | null;
  /** This calendar month, in the gym's timezone. */
  thisMonth: {
    membersRegistered: number;
    membershipsSold: number;
    paymentsRecorded: number;
    /** Null for viewers without finance.view. */
    amountCollected: Money | null;
    checkInsRecorded: number;
  };
  /** Null for viewers without audit.read. */
  recentActivity: AuditLogDto[] | null;
}

// ------------------------------------------------------------------------------ Phase 5 (member app)

export interface MemberAppAccessDto {
  status: AppAccessStatus;
  /** The login email (the member's email when invited). */
  email: string | null;
  lastLoginAt: string | null;
}

export interface AppInviteResultDto {
  access: MemberAppAccessDto;
  /** Shown once to staff, who may share it themselves (e.g. on WhatsApp). */
  inviteUrl: string;
  emailSent: boolean;
}

/** A membership as the member sees it: no staff notes, no internal IDs beyond its own. */
export interface PortalMembershipDto {
  id: string;
  planName: string;
  branchName: string;
  startDate: CalendarDate;
  effectiveEndDate: CalendarDate;
  status: SubscriptionStatus;
  daysLeft: number;
  frozenFrom: CalendarDate | null;
  frozenUntil: CalendarDate | null;
  finalAmount: Money;
  amountPaid: Money;
  amountDue: Money;
  paymentStatus: PaymentStatus;
}

export interface RenewalRequestDto {
  id: string;
  status: RenewalRequestStatus;
  plan: { id: string; name: string; price: Money };
  member: { id: string; fullName: string; memberCode: string; homeBranchId: string };
  note: string;
  /** Staff's reason when declined. */
  responseNote: string;
  subscriptionId: string | null;
  handledBy: string | null;
  handledAt: string | null;
  createdAt: string;
}

export interface MemberHomeDto {
  member: { id: string; fullName: string; firstName: string; memberCode: string; homeBranchName: string; joinedOn: CalendarDate; suspended: boolean };
  gym: { name: string; phone: string | null; email: string | null; currency: string; today: CalendarDate };
  /** The membership covering today (it may be frozen), else null. */
  current: PortalMembershipDto | null;
  /** Memberships bought ahead, starting after today. */
  upcoming: PortalMembershipDto[];
  /** The most recent one that ended, when nothing covers today. */
  lastEnded: PortalMembershipDto | null;
  balanceDue: Money;
  /** Whether the member can check in today, in the words the desk sees. */
  canEnter: { eligible: boolean; message: string };
  openVisit: { branchName: string; checkInAt: string } | null;
  visitsThisMonth: number;
  lastVisitAt: string | null;
  trainer: { fullName: string; specializations: string[] } | null;
  openRenewalRequest: RenewalRequestDto | null;
  unreadNotifications: number;
}

export interface MemberCardCodeDto {
  token: string;
  qrSvg: string;
  /** When the app should fetch the next code. */
  refreshAt: string;
  memberCode: string;
  fullName: string;
  gymName: string;
}

export interface PortalPaymentDto {
  id: string;
  receiptNo: string;
  planName: string;
  amount: Money;
  refunded: Money;
  method: string;
  status: PaymentDto['status'];
  paidAt: string;
}

/** A visit as the member sees it: no staff names, no override reasons. */
export interface PortalVisitDto {
  id: string;
  branchName: string;
  checkInAt: string;
  checkOutAt: string | null;
  durationMinutes: number | null;
}

export interface MemberVisitsDto {
  visitsThisMonth: number;
  visitsLast30Days: number;
  items: PortalVisitDto[];
}

export interface PortalPlanDto {
  id: string;
  name: string;
  description: string;
  durationValue: number;
  durationUnit: DurationUnit;
  price: Money;
  /** What this member would pay at the desk: tax included, registration fee only for a first membership. */
  total: Money;
  taxRatePercent: string;
  registrationFee: Money;
}

export interface PortalSessionDto {
  id: string;
  date: CalendarDate;
  startTime: string | null;
  durationMinutes: number;
  status: TrainingSessionStatus;
  branchName: string;
  trainerName: string;
}

export interface MemberTrainingDto {
  trainer: { fullName: string; specializations: string[]; bio: string; shifts: TrainerShiftDto[] } | null;
  upcoming: PortalSessionDto[];
  recent: PortalSessionDto[];
}

export interface SupportMessageDto {
  id: string;
  fromMember: boolean;
  /** Staff replies show the gym's name, not the staff member's. */
  authorName: string;
  body: string;
  createdAt: string;
}

export interface SupportTicketDto {
  id: string;
  category: SupportCategory;
  subject: string;
  status: SupportStatus;
  member: { id: string; fullName: string; memberCode: string };
  /** Who wrote last: a member's message waiting for an answer shows in the staff queue. */
  awaitingReply: boolean;
  preview: string;
  messageCount: number;
  lastMessageAt: string;
  resolvedAt: string | null;
  createdAt: string;
}

export interface SupportTicketDetailDto extends SupportTicketDto {
  messages: SupportMessageDto[];
}

export interface AppNotificationDto {
  id: string;
  title: string;
  body: string;
  read: boolean;
  createdAt: string;
}

export interface AppNotificationListDto {
  items: AppNotificationDto[];
  unread: number;
}

export interface MemberProfileDto {
  fullName: string;
  memberCode: string;
  email: string | null;
  phone: string;
  homeBranchName: string;
  preferences: MemberCommunicationDto;
  /** Web push: the VAPID public key, or null when push is not set up on the server. */
  pushPublicKey: string | null;
}

export interface RequestsSummaryDto {
  openRenewals: number;
  /** Open support requests whose last message is from the member. */
  awaitingSupport: number;
}
