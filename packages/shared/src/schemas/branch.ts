import { z } from 'zod';
import { nameSchema, phoneSchema, timeZoneSchema } from './common';

/** Empty string from a form clears the value (null); omitted leaves it unchanged. */
const clearable = <T extends z.ZodType>(schema: T) =>
  z.union([z.literal('').transform(() => null), z.null(), schema]).optional();

export const branchCreateSchema = z.object({
  name: nameSchema,
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{2,8}$/, 'Use 2–8 letters or digits'),
  address: z.string().trim().max(500).optional().default(''),
  phone: clearable(phoneSchema),
  timezone: clearable(timeZoneSchema),
});
export type BranchCreateInput = z.infer<typeof branchCreateSchema>;

export const branchUpdateSchema = z.object({
  name: nameSchema.optional(),
  code: branchCreateSchema.shape.code.optional(),
  address: z.string().trim().max(500).optional(),
  phone: clearable(phoneSchema),
  timezone: clearable(timeZoneSchema),
  isActive: z.boolean().optional(),
});
export type BranchUpdateInput = z.infer<typeof branchUpdateSchema>;
