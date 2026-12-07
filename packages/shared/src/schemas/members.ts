import { z } from 'zod';
import { saleSchema } from './billing';
import { calendarDateSchema, emailSchema, nameSchema, phoneSchema, uuidSchema } from './common';

export const GENDERS = ['FEMALE', 'MALE', 'OTHER', 'UNDISCLOSED'] as const;

/** '' from a form → null (clears); omitted → unchanged. */
const blankToNull = <T extends z.ZodType>(schema: T) =>
  z.union([z.literal('').transform(() => null), z.null(), schema]).optional();

export const memberProfileSchema = z.object({
  fullName: nameSchema,
  phone: phoneSchema,
  email: blankToNull(emailSchema),
  dateOfBirth: blankToNull(calendarDateSchema),
  gender: blankToNull(z.enum(GENDERS)),
  address: z.string().trim().max(500).optional().default(''),
  emergencyContactName: z.string().trim().max(120).optional().default(''),
  emergencyContactPhone: blankToNull(phoneSchema),
  homeBranchId: uuidSchema,
  notes: z.string().trim().max(2000).optional().default(''),
});

export const memberCreateSchema = memberProfileSchema.extend({
  /** Registration date; defaults to today in the gym's timezone. */
  joinedOn: calendarDateSchema.optional(),
  /** First membership sold at registration (optional). */
  sale: saleSchema.optional(),
  /** The member agreed to receive promotions. Reminders and receipts do not need this. */
  marketingOptIn: z.boolean().optional().default(false),
});
export type MemberCreateInput = z.input<typeof memberCreateSchema>;

export const memberUpdateSchema = memberProfileSchema.partial();
export type MemberUpdateInput = z.input<typeof memberUpdateSchema>;

export const MEMBER_STATUS_FILTERS = [
  'ACTIVE',
  'EXPIRING_SOON',
  'EXPIRED',
  'PENDING_PAYMENT',
  'UPCOMING',
  'FROZEN',
  'SUSPENDED',
  'CANCELLED',
  'NO_MEMBERSHIP',
] as const;

export const memberListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(100).optional(),
  status: z.enum(MEMBER_STATUS_FILTERS).optional(),
  planId: uuidSchema.optional(),
  branchId: uuidSchema.optional(),
  archived: z.enum(['true', 'false']).optional(),
  sort: z.enum(['joined_desc', 'joined_asc', 'expiry_asc', 'expiry_desc', 'name_asc']).default('joined_desc'),
});
export type MemberListQuery = z.infer<typeof memberListQuerySchema>;

export const memberArchiveSchema = z.object({
  reason: z.string().trim().min(3, 'Give a reason').max(500),
});

export const memberSuspendSchema = z.object({
  suspended: z.boolean(),
  reason: z.string().trim().min(3, 'Give a reason').max(500),
});
