/**
 * Subscription period rules (ADR-07). Pure functions shared by the API and the web app.
 */
import { addDays, type CalendarDate, diffCalendarDays, maxDate } from './date';

/**
 * Default start of a new period for a member:
 *  - no previous subscription, or it already ended → today (late renewal starts now)
 *  - still running or queued → the day after it ends (early renewal stacks, no overlap)
 */
export function renewalStartDate(latestEffectiveEnd: CalendarDate | null, today: CalendarDate): CalendarDate {
  if (!latestEffectiveEnd) return today;
  return maxDate(today, addDays(latestEffectiveEnd, 1));
}

/** Inclusive number of days in [from, to]. */
export function inclusiveDays(from: CalendarDate, to: CalendarDate): number {
  return diffCalendarDays(to, from) + 1;
}

/** The effective end date after freezes and extensions push the original end date out. */
export function effectiveEndDate(endDate: CalendarDate, extensionDays: number, freezeDays: number): CalendarDate {
  return addDays(endDate, extensionDays + freezeDays);
}

/** Whether `today` falls inside a freeze window. */
export function isFrozenOn(
  frozenFrom: CalendarDate | null | undefined,
  frozenUntil: CalendarDate | null | undefined,
  today: CalendarDate,
): boolean {
  return !!frozenFrom && !!frozenUntil && frozenFrom <= today && today <= frozenUntil;
}
