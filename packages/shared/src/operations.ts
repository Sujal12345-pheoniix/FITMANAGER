/**
 * Daily operations (Phase 4): attendance eligibility, check-in cards, trainer schedules and pay,
 * expense categories. Pure functions, shared by the API (which decides) and the web app (which
 * explains).
 */
import { type CalendarDate, compareDates, daysLeft } from './date';
import { compareMoney, money, sumMoney, toMoneyString } from './money';
import { isEntitledOn, type SubscriptionDates } from './status';
import { isFrozenOn } from './subscription';

const displayDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** '7 Dec 2026' for a calendar date, independent of the viewer's timezone. */
export function formatCalendarDate(date: CalendarDate): string {
  return displayDate.format(new Date(`${date}T00:00:00Z`));
}

// ------------------------------------------------------------------------------ eligibility

export const ELIGIBILITY_PROBLEMS = [
  'ARCHIVED',
  'SUSPENDED',
  'NO_MEMBERSHIP',
  'NOT_STARTED',
  'EXPIRED',
  'FROZEN',
  'CANCELLED',
  'BRANCH_NOT_ALLOWED',
] as const;
export type EligibilityProblem = (typeof ELIGIBILITY_PROBLEMS)[number];

export interface EligibilitySubscription extends SubscriptionDates {
  id: string;
  planName: string;
  /** Branches the plan is sold at; empty means every branch. */
  branchIds: string[];
  amountDue: string;
}

export interface EligibilityInput {
  archived: boolean;
  suspended: boolean;
  suspendedReason?: string | null;
  subscriptions: EligibilitySubscription[];
  branchId: string;
  branchName: string;
  today: CalendarDate;
}

export interface EligibilityResult {
  eligible: boolean;
  problem: EligibilityProblem | null;
  /** One sentence for the desk, e.g. "Membership expired on 3 Dec 2026". */
  message: string;
  /** The membership that allows entry today. */
  subscription: { id: string; planName: string; endDate: CalendarDate; daysLeft: number } | null;
  /** Unpaid balance across live memberships. Shown, never blocking. */
  balanceDue: string;
}

const allowsBranch = (s: EligibilitySubscription, branchId: string) => s.branchIds.length === 0 || s.branchIds.includes(branchId);

/**
 * Whether a member may enter `branchId` today (ADR-11). Payment is not a condition: an unpaid
 * balance is reported for the desk to collect, not used to turn people away.
 */
export function checkEligibility(input: EligibilityInput): EligibilityResult {
  const { today, branchId } = input;
  const live = input.subscriptions.filter((s) => s.state !== 'CANCELLED');
  const balanceDue = sumMoney(live.map((s) => s.amountDue));
  const fail = (problem: EligibilityProblem, message: string): EligibilityResult => ({
    eligible: false,
    problem,
    message,
    subscription: null,
    balanceDue,
  });

  if (input.archived) return fail('ARCHIVED', 'This member is archived');
  if (input.suspended) {
    return fail('SUSPENDED', input.suspendedReason ? `Member is suspended: ${input.suspendedReason}` : 'Member is suspended');
  }

  const entitled = live.filter((s) => isEntitledOn(s, today));
  const here = entitled.find((s) => allowsBranch(s, branchId));
  if (here) {
    return {
      eligible: true,
      problem: null,
      message: `${here.planName}, valid until ${formatCalendarDate(here.endDate)}`,
      subscription: { id: here.id, planName: here.planName, endDate: here.endDate, daysLeft: daysLeft(here.endDate, today) },
      balanceDue,
    };
  }
  if (entitled.length > 0) {
    return fail('BRANCH_NOT_ALLOWED', `${entitled[0]!.planName} is not valid at ${input.branchName}`);
  }

  const frozen = live.find(
    (s) => compareDates(s.startDate, today) <= 0 && compareDates(today, s.endDate) <= 0 && isFrozenOn(s.frozenFrom, s.frozenUntil, today),
  );
  if (frozen) {
    return fail('FROZEN', frozen.frozenUntil ? `Membership is frozen until ${formatCalendarDate(frozen.frozenUntil)}` : 'Membership is frozen');
  }

  const upcoming = live
    .filter((s) => compareDates(s.startDate, today) > 0)
    .sort((a, b) => compareDates(a.startDate, b.startDate))[0];
  const ended = live
    .filter((s) => compareDates(s.endDate, today) < 0)
    .sort((a, b) => compareDates(b.endDate, a.endDate))[0];
  if (upcoming) {
    const next = `next membership starts on ${formatCalendarDate(upcoming.startDate)}`;
    return fail(
      'NOT_STARTED',
      ended ? `Membership expired on ${formatCalendarDate(ended.endDate)}; ${next}` : `${next[0]!.toUpperCase()}${next.slice(1)}`,
    );
  }
  if (ended) return fail('EXPIRED', `Membership expired on ${formatCalendarDate(ended.endDate)}`);
  if (input.subscriptions.length > 0) return fail('CANCELLED', 'Membership was cancelled');
  return fail('NO_MEMBERSHIP', 'No membership yet');
}

// ------------------------------------------------------------------------------ check-in card

/**
 * Printed check-in card: `FMC1.<memberId>.<version>.<signature>`. The signature (HMAC, server
 * side) covers the gym, the member and the card version, so a card cannot be forged, does not
 * work at another gym, and stops working when the card is reissued.
 */
export const CARD_TOKEN_PREFIX = 'FMC1';
/**
 * Member app code (Phase 5): `FMA1.<memberId>.<version>.<window>.<signature>`. Same idea as the
 * card, plus a time window of APP_CODE_WINDOW_SECONDS, so a screenshot stops working within a
 * minute or two. The app fetches a fresh code from the server; the key never leaves the server.
 */
export const APP_CODE_PREFIX = 'FMA1';
export const APP_CODE_WINDOW_SECONDS = 30;

const UUID = '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})';
const CARD_RE = new RegExp(`^FMC1\\.${UUID}\\.(\\d{1,6})\\.([A-Za-z0-9_-]{16,64})$`);
const APP_RE = new RegExp(`^FMA1\\.${UUID}\\.(\\d{1,6})\\.(\\d{1,12})\\.([A-Za-z0-9_-]{16,64})$`);

export interface CardToken {
  /** A printed card, or a rotating code from the member app. */
  kind: 'card' | 'app';
  memberId: string;
  version: number;
  /** App codes only: the time window the code was issued for. */
  window: number | null;
  signature: string;
}

export function parseCardToken(text: string): CardToken | null {
  const t = text.trim();
  const c = CARD_RE.exec(t);
  if (c) return { kind: 'card', memberId: c[1]!, version: Number(c[2]), window: null, signature: c[3]! };
  const a = APP_RE.exec(t);
  if (a) return { kind: 'app', memberId: a[1]!, version: Number(a[2]), window: Number(a[3]), signature: a[4]! };
  return null;
}

/** The app-code window for a moment in time. */
export function appCodeWindow(at: Date | number = Date.now()): number {
  return Math.floor((typeof at === 'number' ? at : at.getTime()) / 1000 / APP_CODE_WINDOW_SECONDS);
}

// ------------------------------------------------------------------------------ time of day

export const WEEKDAYS = [
  { value: 1, short: 'Mon', long: 'Monday' },
  { value: 2, short: 'Tue', long: 'Tuesday' },
  { value: 3, short: 'Wed', long: 'Wednesday' },
  { value: 4, short: 'Thu', long: 'Thursday' },
  { value: 5, short: 'Fri', long: 'Friday' },
  { value: 6, short: 'Sat', long: 'Saturday' },
  { value: 7, short: 'Sun', long: 'Sunday' },
] as const;

export const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** '06:30' → 390. '24:00' is accepted as the end of the day (1440). */
export function timeToMinutes(time: string): number {
  if (time === '24:00') return 1440;
  const m = TIME_RE.exec(time);
  if (!m) throw new Error(`Invalid time: ${time}`);
  return Number(m[1]) * 60 + Number(m[2]);
}

/** 390 → '06:30'. */
export function minutesToTime(minutes: number): string {
  if (minutes === 1440) return '24:00';
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** 390 → '6:30 am', 1440 → '12:00 am'. */
export function formatMinutes(minutes: number): string {
  const h24 = Math.floor(minutes / 60) % 24;
  const mm = String(minutes % 60).padStart(2, '0');
  const suffix = h24 < 12 ? 'am' : 'pm';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${mm} ${suffix}`;
}

export interface ShiftInput {
  weekday: number;
  startMinute: number;
  endMinute: number;
}

/** Index pairs of shifts on the same day whose hours overlap. */
export function overlappingShifts(shifts: ShiftInput[]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < shifts.length; i++) {
    for (let j = i + 1; j < shifts.length; j++) {
      const a = shifts[i]!;
      const b = shifts[j]!;
      if (a.weekday === b.weekday && a.startMinute < b.endMinute && b.startMinute < a.endMinute) out.push([i, j]);
    }
  }
  return out;
}

// ------------------------------------------------------------------------------ trainer pay

export const TRAINING_SESSION_STATUSES = ['SCHEDULED', 'COMPLETED', 'CANCELLED', 'NO_SHOW'] as const;
export type TrainingSessionStatus = (typeof TRAINING_SESSION_STATUSES)[number];

export interface PayoutCalcInput {
  salary: string;
  /** Rates of the completed, unpaid sessions in the month. */
  sessionRates: string[];
  /** Bonus (positive) or deduction (negative). */
  adjustment: string;
}

export interface PayoutBreakdown {
  salary: string;
  sessionCount: number;
  sessionAmount: string;
  adjustment: string;
  total: string;
}

export function computePayout(input: PayoutCalcInput): PayoutBreakdown {
  const sessionAmount = sumMoney(input.sessionRates);
  const total = money(input.salary).plus(sessionAmount).plus(input.adjustment);
  return {
    salary: toMoneyString(input.salary),
    sessionCount: input.sessionRates.length,
    sessionAmount,
    adjustment: toMoneyString(input.adjustment),
    total: toMoneyString(total),
  };
}

export function isPositiveMoney(amount: string): boolean {
  return compareMoney(amount, '0') > 0;
}

/** 'YYYY-MM' → the month's first day. */
export function monthStart(month: string): CalendarDate {
  return `${month}-01` as CalendarDate;
}

// ------------------------------------------------------------------------------ expenses

/** Categories every gym starts with. Gyms add, rename and turn off their own. */
export const DEFAULT_EXPENSE_CATEGORIES = [
  'Rent',
  'Electricity & utilities',
  'Staff salaries',
  'Equipment',
  'Repairs & maintenance',
  'Cleaning & supplies',
  'Marketing',
  'Other',
] as const;

/** Built-in category that trainer payouts are booked to. */
export const TRAINER_PAY_CATEGORY = { systemKey: 'TRAINER_PAY', name: 'Trainer pay' } as const;

export const ATTACHMENT_TYPES = {
  'image/jpeg': 'JPEG image',
  'image/png': 'PNG image',
  'application/pdf': 'PDF',
} as const;
export type AttachmentType = keyof typeof ATTACHMENT_TYPES;
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
export const MAX_ATTACHMENTS_PER_EXPENSE = 5;
