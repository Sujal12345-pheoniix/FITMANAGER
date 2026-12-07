/**
 * Conversions between database values and the API's wire formats.
 *  - @db.Date columns come back as UTC-midnight Date objects → 'YYYY-MM-DD'.
 *  - Decimal columns → 2-decimal strings (never floats).
 */
import { type CalendarDate, toMoneyString } from '@fitmanager/shared';

export function toDbDate(date: CalendarDate): Date {
  return new Date(`${date}T00:00:00.000Z`);
}

export function fromDbDate(date: Date): CalendarDate {
  return date.toISOString().slice(0, 10) as CalendarDate;
}

export function fromDbDateOrNull(date: Date | null | undefined): CalendarDate | null {
  return date ? fromDbDate(date) : null;
}

/** Any Decimal-like value (Prisma.Decimal, string, number from SQL aggregates) → "1234.50". */
export function moneyOut(value: { toString(): string } | string | number | null | undefined): string {
  if (value === null || value === undefined) return '0.00';
  return toMoneyString(value.toString());
}

/** Escapes LIKE/ILIKE wildcards in user search text. */
export function likeEscape(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}
