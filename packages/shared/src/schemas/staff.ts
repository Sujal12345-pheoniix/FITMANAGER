import { z } from 'zod';
import { STAFF_ROLES } from '../permissions';
import { emailSchema, nameSchema, uuidSchema } from './common';

export const staffInviteSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  role: z.enum(STAFF_ROLES),
  branchIds: z.array(uuidSchema).min(1, 'Assign at least one branch').max(50),
});
export type StaffInviteInput = z.infer<typeof staffInviteSchema>;

export const staffUpdateSchema = z.object({
  role: z.enum(STAFF_ROLES).optional(),
  branchIds: z.array(uuidSchema).min(1).max(50).optional(),
  status: z.enum(['ACTIVE', 'DISABLED']).optional(),
});
export type StaffUpdateInput = z.infer<typeof staffUpdateSchema>;
