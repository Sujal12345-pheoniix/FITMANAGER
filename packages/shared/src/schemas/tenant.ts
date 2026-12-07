import { z } from 'zod';
import { nameSchema, phoneSchema, timeZoneSchema, emailSchema } from './common';

export const tenantSettingsSchema = z.object({
  name: nameSchema,
  timezone: timeZoneSchema,
  currency: z.string().regex(/^[A-Z]{3}$/, 'Use a 3-letter ISO currency code'),
  contactPhone: phoneSchema.optional().or(z.literal('').transform(() => undefined)),
  contactEmail: emailSchema.optional().or(z.literal('').transform(() => undefined)),
  expiringSoonDays: z.number().int().min(1).max(60),
  /** Visits still open this long after check-in are closed automatically. */
  autoCheckoutHours: z.number().int().min(1, 'At least 1 hour').max(24, 'At most 24 hours').optional(),
});
export type TenantSettingsInput = z.infer<typeof tenantSettingsSchema>;
