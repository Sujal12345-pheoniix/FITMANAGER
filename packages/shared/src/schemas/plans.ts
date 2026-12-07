import { z } from 'zod';
import { moneySchema, nameSchema, uuidSchema } from './common';

export const DURATION_UNITS = ['DAY', 'WEEK', 'MONTH', 'YEAR'] as const;

/** Tax rate as a percentage string, 0–100 with up to 2 decimals (e.g. "18" or "12.5"). */
export const taxRateSchema = z
  .string()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, 'Enter a percentage such as 18 or 12.5')
  .refine((v) => Number(v) <= 100, 'Tax rate cannot exceed 100%');

export const planSchema = z.object({
  name: nameSchema,
  description: z.string().trim().max(500).optional().default(''),
  durationValue: z.number().int('Whole numbers only').min(1, 'At least 1').max(3650),
  durationUnit: z.enum(DURATION_UNITS),
  price: moneySchema,
  registrationFee: moneySchema.optional().default('0'),
  taxRatePercent: taxRateSchema.optional().default('0'),
  taxInclusive: z.boolean().optional().default(true),
  allowDiscount: z.boolean().optional().default(true),
  /** 0 disables freezing for this plan. */
  maxFreezeDays: z.number().int().min(0).max(365).optional().default(0),
  maxFreezeCount: z.number().int().min(0).max(12).optional().default(0),
  /** Empty = available at every branch. */
  branchIds: z.array(uuidSchema).max(50).optional().default([]),
  isActive: z.boolean().optional().default(true),
});
export type PlanInput = z.input<typeof planSchema>;
export type PlanValues = z.output<typeof planSchema>;
