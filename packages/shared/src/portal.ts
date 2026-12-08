/**
 * Member app (Phase 5): requests members send to their gym, and what members may change about
 * themselves. Shared by the API and the web app.
 */
import { z } from 'zod';
import { uuidSchema } from './schemas/common';

// ---------------------------------------------------------------------------------- app access

/** NONE: never invited. INVITED: link sent, not used yet. ACTIVE: signed up. DISABLED: turned off by staff. */
export const APP_ACCESS_STATUSES = ['NONE', 'INVITED', 'ACTIVE', 'DISABLED'] as const;
export type AppAccessStatus = (typeof APP_ACCESS_STATUSES)[number];

// ---------------------------------------------------------------------------------- renewal requests

/**
 * OPEN: waiting for the desk. COMPLETED: staff sold the membership. DECLINED: staff turned it
 * down with a reason. CANCELLED: the member withdrew it.
 */
export const RENEWAL_REQUEST_STATUSES = ['OPEN', 'COMPLETED', 'DECLINED', 'CANCELLED'] as const;
export type RenewalRequestStatus = (typeof RENEWAL_REQUEST_STATUSES)[number];

export const renewalRequestCreateSchema = z.object({
  planId: uuidSchema,
  note: z.string().trim().max(500).optional().default(''),
});
export type RenewalRequestCreateInput = z.input<typeof renewalRequestCreateSchema>;

export const renewalRequestDeclineSchema = z.object({
  reason: z.string().trim().min(3, 'Tell the member why (at least 3 characters)').max(500),
});

// ---------------------------------------------------------------------------------- support

export const SUPPORT_CATEGORIES = ['MEMBERSHIP', 'PAYMENT', 'FACILITIES', 'TRAINER', 'FEEDBACK', 'OTHER'] as const;
export type SupportCategory = (typeof SUPPORT_CATEGORIES)[number];

export const SUPPORT_CATEGORY_LABELS: Record<SupportCategory, string> = {
  MEMBERSHIP: 'Membership (freeze, plan, dates)',
  PAYMENT: 'Payment or receipt',
  FACILITIES: 'Equipment or facilities',
  TRAINER: 'Trainer or sessions',
  FEEDBACK: 'Feedback or suggestion',
  OTHER: 'Something else',
};

export const SUPPORT_STATUSES = ['OPEN', 'RESOLVED'] as const;
export type SupportStatus = (typeof SUPPORT_STATUSES)[number];

export const supportTicketCreateSchema = z.object({
  category: z.enum(SUPPORT_CATEGORIES),
  subject: z.string().trim().min(3, 'At least 3 characters').max(120),
  message: z.string().trim().min(1, 'Required').max(2000),
});
export type SupportTicketCreateInput = z.input<typeof supportTicketCreateSchema>;

export const supportReplySchema = z.object({
  message: z.string().trim().min(1, 'Required').max(2000),
  /** Staff only: close the request with this reply. */
  resolve: z.boolean().optional().default(false),
});

export const supportListQuerySchema = z.object({
  status: z.enum(SUPPORT_STATUSES).optional(),
});

export const renewalListQuerySchema = z.object({
  status: z.enum(RENEWAL_REQUEST_STATUSES).optional(),
});

// ---------------------------------------------------------------------------------- member settings

/** What a member may change themselves: which messages they get. Contact details stay with the desk. */
export const memberPreferencesSchema = z.object({
  email: z.boolean(),
  sms: z.boolean(),
  whatsapp: z.boolean(),
  marketing: z.boolean(),
});
export type MemberPreferencesInput = z.input<typeof memberPreferencesSchema>;

// ---------------------------------------------------------------------------------- web push

/** A browser push subscription (PushSubscription.toJSON()). Only https push services are accepted. */
export const pushSubscriptionSchema = z.object({
  endpoint: z
    .string()
    .url()
    .max(1000)
    .refine((u) => u.startsWith('https://'), 'Push endpoints must use https'),
  keys: z.object({
    p256dh: z.string().min(20).max(200),
    auth: z.string().min(8).max(100),
  }),
});
export type PushSubscriptionInput = z.input<typeof pushSubscriptionSchema>;

export const pushUnsubscribeSchema = z.object({ endpoint: z.string().url().max(1000) });
