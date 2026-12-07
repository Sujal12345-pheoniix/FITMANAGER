import { z } from 'zod';
import {
  overlappingShifts,
  TIME_RE,
  timeToMinutes,
  TRAINING_SESSION_STATUSES,
} from '../operations';
import { MANUAL_PAYMENT_METHODS, positiveMoneySchema } from './billing';
import { calendarDateSchema, emailSchema, moneySchema, nameSchema, phoneSchema, uuidSchema } from './common';

const optionalText = (max: number) => z.string().trim().max(max).optional().default('');
const booleanQuery = z
  .enum(['true', 'false'])
  .optional()
  .transform((v) => v === 'true');

// ------------------------------------------------------------------------------ attendance

export const CHECK_IN_METHODS = ['MANUAL', 'QR'] as const;
export type CheckInMethod = (typeof CHECK_IN_METHODS)[number];

export const checkInSchema = z
  .object({
    branchId: uuidSchema,
    memberId: uuidSchema.optional(),
    /** The scanned check-in card. */
    cardToken: z.string().trim().max(200).optional(),
    /** Let the member in although the eligibility check failed (attendance.override). */
    overrideReason: z.string().trim().min(3, 'Say why (at least 3 characters)').max(300).optional(),
  })
  .refine((v) => (v.memberId ? 1 : 0) + (v.cardToken ? 1 : 0) === 1, {
    message: 'Give a member or a scanned card',
    path: ['memberId'],
  });
export type CheckInInput = z.infer<typeof checkInSchema>;

export const eligibilityQuerySchema = z.object({
  branchId: uuidSchema,
  memberId: uuidSchema.optional(),
  cardToken: z.string().trim().max(200).optional(),
});

export const checkInSearchQuerySchema = z.object({
  q: z.string().trim().min(2, 'Type at least 2 characters').max(100),
  branchId: uuidSchema,
});

export const ATTENDANCE_VIEWS = ['all', 'open', 'overridden'] as const;

export const attendanceListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  q: z.string().trim().max(100).optional(),
  from: calendarDateSchema,
  to: calendarDateSchema,
  branchId: uuidSchema.optional(),
  memberId: uuidSchema.optional(),
  method: z.enum(CHECK_IN_METHODS).optional(),
  view: z.enum(ATTENDANCE_VIEWS).default('all'),
});
export type AttendanceListQuery = z.infer<typeof attendanceListQuerySchema>;

export const attendanceStatsQuerySchema = z.object({
  from: calendarDateSchema,
  to: calendarDateSchema,
  branchId: uuidSchema.optional(),
});

export const attendanceSettingsSchema = z.object({
  autoCheckoutHours: z.number().int().min(1, 'At least 1 hour').max(24, 'At most 24 hours'),
});
export type AttendanceSettingsInput = z.infer<typeof attendanceSettingsSchema>;

// ------------------------------------------------------------------------------ trainers

const timeSchema = z.string().regex(TIME_RE, 'Use HH:MM (24-hour)');

export const trainerSchema = z.object({
  fullName: nameSchema,
  phone: phoneSchema,
  email: emailSchema.optional().or(z.literal('').transform(() => undefined)),
  specializations: z
    .array(z.string().trim().min(1).max(40))
    .max(10, 'At most 10')
    .default([])
    .transform((list) => [...new Set(list)]),
  bio: optionalText(1000),
  homeBranchId: uuidSchema,
  joinedOn: calendarDateSchema,
  monthlySalary: moneySchema.default('0'),
  sessionRate: moneySchema.default('0'),
  /** Staff login of this trainer, so they see their own clients and sessions. */
  userId: uuidSchema.nullable().optional().default(null),
});
export type TrainerInput = z.input<typeof trainerSchema>;
export type TrainerValues = z.output<typeof trainerSchema>;

export const trainerStatusSchema = z.object({ isActive: z.boolean() });

export const trainerShiftsSchema = z
  .object({
    shifts: z
      .array(
        z
          .object({
            weekday: z.number().int().min(1).max(7),
            branchId: uuidSchema,
            start: timeSchema,
            end: timeSchema.or(z.literal('24:00')),
          })
          .refine((s) => timeToMinutes(s.start) < timeToMinutes(s.end), { message: 'Ends before it starts', path: ['end'] }),
      )
      .max(50),
  })
  .superRefine((v, ctx) => {
    const ranges = v.shifts.map((s) => ({ weekday: s.weekday, startMinute: timeToMinutes(s.start), endMinute: timeToMinutes(s.end) }));
    for (const [, j] of overlappingShifts(ranges)) {
      ctx.addIssue({ code: 'custom', message: 'Overlaps another shift on the same day', path: ['shifts', j, 'start'] });
    }
  });
export type TrainerShiftsInput = z.infer<typeof trainerShiftsSchema>;

export const assignmentCreateSchema = z.object({
  memberId: uuidSchema,
  startDate: calendarDateSchema.optional(),
  notes: optionalText(500),
});

export const assignmentEndSchema = z.object({
  endDate: calendarDateSchema.optional(),
});

export const trainingSessionSchema = z.object({
  memberId: uuidSchema.nullable().optional().default(null),
  branchId: uuidSchema,
  date: calendarDateSchema,
  startTime: timeSchema.nullable().optional().default(null),
  durationMinutes: z.number().int().min(5).max(600).default(60),
  status: z.enum(TRAINING_SESSION_STATUSES).default('SCHEDULED'),
  notes: optionalText(500),
});
export type TrainingSessionInput = z.input<typeof trainingSessionSchema>;

export const trainingSessionStatusSchema = z.object({ status: z.enum(TRAINING_SESSION_STATUSES) });

const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM');
const signedMoneySchema = z.string().regex(/^-?\d{1,10}(\.\d{1,2})?$/, 'Enter an amount with up to 2 decimal places');

export const trainerSessionsQuerySchema = z.object({ month: monthSchema });

export const payoutSchema = z.object({
  month: monthSchema,
  salary: moneySchema,
  adjustment: signedMoneySchema.default('0'),
  adjustmentNote: optionalText(200),
  paidOn: calendarDateSchema,
  method: z.enum(MANUAL_PAYMENT_METHODS),
  reference: optionalText(100),
  /** Branch the expense is booked to. */
  branchId: uuidSchema,
});
export type PayoutInput = z.input<typeof payoutSchema>;

export const voidSchema = z.object({ reason: z.string().trim().min(3, 'Say why (at least 3 characters)').max(300) });

// ------------------------------------------------------------------------------ expenses

export const expenseSchema = z.object({
  branchId: uuidSchema,
  categoryId: uuidSchema,
  amount: positiveMoneySchema,
  expenseDate: calendarDateSchema,
  vendor: optionalText(120),
  method: z.enum(MANUAL_PAYMENT_METHODS),
  reference: optionalText(100),
  notes: optionalText(1000),
});
export type ExpenseInput = z.input<typeof expenseSchema>;

export const expenseListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  q: z.string().trim().max(100).optional(),
  from: calendarDateSchema,
  to: calendarDateSchema,
  branchId: uuidSchema.optional(),
  categoryId: uuidSchema.optional(),
  includeVoided: booleanQuery,
});
export type ExpenseListQuery = z.infer<typeof expenseListQuerySchema>;

export const expenseCategorySchema = z.object({ name: z.string().trim().min(1, 'Required').max(60) });
export const expenseCategoryUpdateSchema = z.object({
  name: z.string().trim().min(1, 'Required').max(60).optional(),
  isActive: z.boolean().optional(),
});
