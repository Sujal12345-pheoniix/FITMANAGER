/**
 * Calendar-date utilities. See docs/ARCHITECTURE.md ADR-06.
 *
 * A CalendarDate is a 'YYYY-MM-DD' string with no time and no timezone.
 * All membership arithmetic uses whole calendar days (UTC epoch-day numbers), so DST,
 * 24-hour drift and the server's local timezone cannot shift a result.
 *
 * The only function that reads the clock is `todayIn`, and it takes `now` as a
 * parameter so callers (and tests) control it.
 */

export type CalendarDate = string & { readonly __brand: 'CalendarDate' };

export type DurationUnit = 'DAY' | 'WEEK' | 'MONTH' | 'YEAR';

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0');
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  // month is 1-12
  return [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]!;
}

export function isCalendarDate(value: unknown): value is CalendarDate {
  if (typeof value !== 'string') return false;
  const m = DATE_RE.exec(value);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  return y >= 1900 && y <= 9999 && mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonth(y, mo);
}

export function toCalendarDate(value: string): CalendarDate {
  if (!isCalendarDate(value)) throw new RangeError(`Invalid calendar date: ${value}`);
  return value;
}

function parts(date: CalendarDate): [number, number, number] {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return [y, m, d];
}

function fromParts(y: number, m: number, d: number): CalendarDate {
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}` as CalendarDate;
}

/** Days since 1970-01-01 (UTC epoch day). */
export function toEpochDay(date: CalendarDate): number {
  const [y, m, d] = parts(date);
  return Date.UTC(y, m - 1, d) / MS_PER_DAY;
}

export function fromEpochDay(day: number): CalendarDate {
  const dt = new Date(day * MS_PER_DAY);
  return fromParts(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function addDays(date: CalendarDate, days: number): CalendarDate {
  if (!Number.isInteger(days)) throw new RangeError('days must be an integer');
  return fromEpochDay(toEpochDay(date) + days);
}

/** Whole calendar days from `from` to `to` (positive when `to` is later). */
export function diffCalendarDays(to: CalendarDate, from: CalendarDate): number {
  return toEpochDay(to) - toEpochDay(from);
}

export function compareDates(a: CalendarDate, b: CalendarDate): number {
  return a < b ? -1 : a > b ? 1 : 0; // ISO dates sort lexically
}

export function maxDate(a: CalendarDate, b: CalendarDate): CalendarDate {
  return a >= b ? a : b;
}

/**
 * The anniversary `months` after `date`. When that day does not exist in the target month
 * (e.g. 31 Jan + 1 month), the anniversary rolls forward to the 1st of the following month,
 * so the member never loses days.
 */
export function addMonthsRollForward(date: CalendarDate, months: number): CalendarDate {
  if (!Number.isInteger(months)) throw new RangeError('months must be an integer');
  const [y, m, d] = parts(date);
  const total = y * 12 + (m - 1) + months;
  const ty = Math.floor(total / 12);
  const tm = (total % 12) + 1;
  if (d <= daysInMonth(ty, tm)) return fromParts(ty, tm, d);
  // Day does not exist: roll to the first day of the next month.
  return tm === 12 ? fromParts(ty + 1, 1, 1) : fromParts(ty, tm + 1, 1);
}

/**
 * Inclusive end date of a period that starts on `start` and lasts `value` units.
 *   end = anniversary(start, value units) − 1 day
 * Examples: 2026-01-15 + 1 MONTH → 2026-02-14; 2026-01-31 + 1 MONTH → 2026-02-28;
 *           2024-01-31 + 1 MONTH → 2024-02-29; 2026-03-01 + 30 DAY → 2026-03-30.
 */
export function periodEndDate(start: CalendarDate, value: number, unit: DurationUnit): CalendarDate {
  if (!Number.isInteger(value) || value < 1) throw new RangeError('duration must be a positive integer');
  switch (unit) {
    case 'DAY':
      return addDays(start, value - 1);
    case 'WEEK':
      return addDays(start, value * 7 - 1);
    case 'MONTH':
      return addDays(addMonthsRollForward(start, value), -1);
    case 'YEAR':
      return addDays(addMonthsRollForward(start, value * 12), -1);
  }
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** The calendar date it currently is in the IANA timezone `tz`. */
export function todayIn(tz: string, now: Date = new Date()): CalendarDate {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const p = Object.fromEntries(fmt.formatToParts(now).map((x) => [x.type, x.value]));
  return fromParts(Number(p.year), Number(p.month), Number(p.day));
}

function zoneOffsetMs(tz: string, at: Date): number {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const p = Object.fromEntries(fmt.formatToParts(at).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(
    Number(p.year),
    Number(p.month) - 1,
    Number(p.day),
    Number(p.hour),
    Number(p.minute),
    Number(p.second),
  );
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/**
 * The instant local midnight starts `date` in timezone `tz`. Use it to turn a calendar-day
 * range into a timestamp range: [startOfDayIn(from), startOfDayIn(to + 1 day)).
 */
export function startOfDayIn(date: CalendarDate, tz: string): Date {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d);
  const first = zoneOffsetMs(tz, new Date(guess));
  const second = zoneOffsetMs(tz, new Date(guess - first));
  return new Date(guess - (first === second ? first : second));
}

/** First day of the month containing `date`. */
export function startOfMonth(date: CalendarDate): CalendarDate {
  return (date.slice(0, 8) + '01') as CalendarDate;
}

/**
 * Days remaining including today's validity. The end date is inclusive:
 * 0 = expires today (still valid), −1 = expired yesterday.
 */
export function daysLeft(endDate: CalendarDate, today: CalendarDate): number {
  return diffCalendarDays(endDate, today);
}

export type ExpiryUrgency = 'healthy' | 'notice' | 'warning' | 'critical' | 'today' | 'expired';

/** healthy > 30 days · notice 8–30 · warning 4–7 · critical 1–3 · today 0 · expired < 0 */
export function expiryUrgency(days: number): ExpiryUrgency {
  if (days < 0) return 'expired';
  if (days === 0) return 'today';
  if (days <= 3) return 'critical';
  if (days <= 7) return 'warning';
  if (days <= 30) return 'notice';
  return 'healthy';
}

export function countdownLabel(days: number): string {
  if (days === 0) return 'Expires today';
  if (days === 1) return '1 day left';
  if (days > 1) return `${days} days left`;
  const ago = -days;
  return ago === 1 ? 'Expired 1 day ago' : `Expired ${ago} days ago`;
}
