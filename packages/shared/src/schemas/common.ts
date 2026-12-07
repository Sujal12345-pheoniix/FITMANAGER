import { z } from 'zod';
import { isCalendarDate, isValidTimeZone, type CalendarDate } from '../date';
import { MONEY_RE } from '../money';

export const uuidSchema = z.uuid();

export const calendarDateSchema = z
  .string()
  .refine(isCalendarDate, { message: 'Must be a valid date (YYYY-MM-DD)' })
  .transform((v) => v as CalendarDate);

export const timeZoneSchema = z
  .string()
  .min(1)
  .refine(isValidTimeZone, { message: 'Unknown time zone' });

export const moneySchema = z
  .string()
  .regex(MONEY_RE, 'Enter an amount with up to 2 decimal places');

/** Indian and international numbers: optional +, 7–15 digits, spaces/dashes allowed. */
export const phoneSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s-]/g, ''))
  .pipe(z.string().regex(/^\+?\d{7,15}$/, 'Enter a valid phone number'));

export const emailSchema = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email'));

export const nameSchema = z.string().trim().min(1, 'Required').max(120);

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(100).optional(),
});
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;
