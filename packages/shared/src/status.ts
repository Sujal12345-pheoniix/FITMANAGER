/**
 * Derived statuses (ADR-07). The database stores only the lifecycle events people cause
 * (ACTIVE, FROZEN, CANCELLED). Everything time-dependent is computed here, so every
 * screen and job agrees.
 */
import { type CalendarDate, compareDates, daysLeft } from './date';
import { compareMoney, isZeroMoney } from './money';
import { isFrozenOn } from './subscription';

export const SUBSCRIPTION_STATES = ['ACTIVE', 'FROZEN', 'CANCELLED'] as const;
export type SubscriptionState = (typeof SUBSCRIPTION_STATES)[number];

export type SubscriptionStatus =
  | 'UPCOMING'
  | 'ACTIVE'
  | 'EXPIRING_SOON'
  | 'EXPIRES_TODAY'
  | 'EXPIRED'
  | 'FROZEN'
  | 'CANCELLED';

export type PaymentStatus = 'PAID' | 'PARTIAL' | 'UNPAID';

export type MemberStatus =
  | 'ACTIVE'
  | 'UPCOMING'
  | 'EXPIRING_SOON'
  | 'EXPIRED'
  | 'PENDING_PAYMENT'
  | 'FROZEN'
  | 'SUSPENDED'
  | 'CANCELLED'
  | 'NO_MEMBERSHIP';

export const DEFAULT_EXPIRING_SOON_DAYS = 7;

export interface SubscriptionDates {
  state: SubscriptionState;
  startDate: CalendarDate;
  /** Effective (inclusive) end date, including freezes and extensions. */
  endDate: CalendarDate;
  /** Freeze window (inclusive). While today is inside it the membership is frozen. */
  frozenFrom?: CalendarDate | null;
  frozenUntil?: CalendarDate | null;
}

export function deriveSubscriptionStatus(
  sub: SubscriptionDates,
  today: CalendarDate,
  expiringSoonDays = DEFAULT_EXPIRING_SOON_DAYS,
): SubscriptionStatus {
  if (sub.state === 'CANCELLED') return 'CANCELLED';
  if (sub.state === 'FROZEN' || isFrozenOn(sub.frozenFrom, sub.frozenUntil, today)) return 'FROZEN';
  if (compareDates(today, sub.startDate) < 0) return 'UPCOMING';
  const left = daysLeft(sub.endDate, today);
  if (left < 0) return 'EXPIRED';
  if (left === 0) return 'EXPIRES_TODAY';
  if (left <= expiringSoonDays) return 'EXPIRING_SOON';
  return 'ACTIVE';
}

export function derivePaymentStatus(finalAmount: string, amountPaid: string): PaymentStatus {
  if (compareMoney(amountPaid, finalAmount) >= 0) return 'PAID';
  if (isZeroMoney(amountPaid)) return 'UNPAID';
  return 'PARTIAL';
}

/** Whether a subscription allows entry today. Payment is not considered here. */
export function isEntitledOn(sub: SubscriptionDates, today: CalendarDate): boolean {
  const s = deriveSubscriptionStatus(sub, today);
  return s === 'ACTIVE' || s === 'EXPIRING_SOON' || s === 'EXPIRES_TODAY';
}

export interface MemberStatusInput {
  suspended: boolean;
  /** The member's current subscription: the one covering today, else the most recent one. */
  current?: (SubscriptionDates & { finalAmount: string; amountPaid: string }) | null;
}

/**
 * Precedence: SUSPENDED > NO_MEMBERSHIP > CANCELLED > FROZEN > EXPIRED > PENDING_PAYMENT
 * (nothing paid) > UPCOMING > EXPIRING_SOON (incl. expires today) > ACTIVE.
 * A part-paid membership stays ACTIVE; the outstanding due is shown separately.
 */
export function deriveMemberStatus(
  input: MemberStatusInput,
  today: CalendarDate,
  expiringSoonDays = DEFAULT_EXPIRING_SOON_DAYS,
): MemberStatus {
  if (input.suspended) return 'SUSPENDED';
  const sub = input.current;
  if (!sub) return 'NO_MEMBERSHIP';
  const s = deriveSubscriptionStatus(sub, today, expiringSoonDays);
  if (s === 'CANCELLED') return 'CANCELLED';
  if (s === 'FROZEN') return 'FROZEN';
  if (s === 'EXPIRED') return 'EXPIRED';
  if (derivePaymentStatus(sub.finalAmount, sub.amountPaid) === 'UNPAID') return 'PENDING_PAYMENT';
  if (s === 'UPCOMING') return 'UPCOMING';
  if (s === 'EXPIRING_SOON' || s === 'EXPIRES_TODAY') return 'EXPIRING_SOON';
  return 'ACTIVE';
}
