import { z } from 'zod';
import {
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_STATUSES,
  NOTIFICATION_TRIGGERS,
  OFFSET_LIMITS,
  PROVIDER_TEMPLATE_CHANNELS,
  SUBJECT_CHANNELS,
  templateProblems,
  TRIGGER_INFO,
} from '../messaging';
import { SUBSCRIPTION_FILTERS } from './billing';
import { calendarDateSchema, uuidSchema } from './common';

export const templateInputSchema = z
  .object({
    name: z.string().trim().min(1, 'Required').max(80),
    channel: z.enum(NOTIFICATION_CHANNELS),
    category: z.enum(NOTIFICATION_CATEGORIES),
    subject: z.string().trim().max(200).optional().default(''),
    body: z.string().trim().min(1, 'Required').max(2000),
    /** WhatsApp: the approved template name. SMS: the provider (DLT) template ID. */
    providerTemplateId: z.string().trim().max(120).optional().default(''),
    /** WhatsApp template language code, e.g. en, en_US, hi. */
    language: z.string().trim().min(2).max(10).optional().default('en'),
    isActive: z.boolean().optional().default(true),
  })
  .superRefine((t, ctx) => {
    if (SUBJECT_CHANNELS.includes(t.channel) && !t.subject) {
      ctx.addIssue({ code: 'custom', path: ['subject'], message: t.channel === 'APP' ? 'App notifications need a title' : 'Email needs a subject' });
    }
    if (PROVIDER_TEMPLATE_CHANNELS.includes(t.channel) && !t.providerTemplateId) {
      ctx.addIssue({
        code: 'custom',
        path: ['providerTemplateId'],
        message: t.channel === 'WHATSAPP' ? 'Enter the approved WhatsApp template name' : 'Enter the DLT template ID',
      });
    }
    for (const [field, text] of [['subject', t.subject], ['body', t.body]] as const) {
      const problems = templateProblems(text);
      if (problems.length) ctx.addIssue({ code: 'custom', path: [field], message: problems.join('; ') });
    }
  });
export type TemplateInput = z.input<typeof templateInputSchema>;

export const ruleInputSchema = z
  .object({
    name: z.string().trim().min(1, 'Required').max(80),
    trigger: z.enum(NOTIFICATION_TRIGGERS),
    offsetDays: z.number().int().min(OFFSET_LIMITS.min).max(OFFSET_LIMITS.max).optional().default(0),
    templateId: uuidSchema,
    isEnabled: z.boolean().optional().default(true),
  })
  .superRefine((r, ctx) => {
    const kind = TRIGGER_INFO[r.trigger].offset;
    if (kind === 'none' && r.offsetDays !== 0) {
      ctx.addIssue({ code: 'custom', path: ['offsetDays'], message: 'This message type has no timing offset' });
    }
    if (kind === 'after_start' && r.offsetDays < 0) {
      ctx.addIssue({ code: 'custom', path: ['offsetDays'], message: 'Use 0 or more days after the start' });
    }
  });
export type RuleInput = z.input<typeof ruleInputSchema>;

/** Recipients: explicit members, or everyone in a Memberships filter. */
export const recipientsSchema = z.union([
  z.object({ memberIds: z.array(uuidSchema).min(1).max(500) }),
  z.object({
    subscriptionFilter: z.enum(SUBSCRIPTION_FILTERS).exclude(['all']),
    branchId: uuidSchema.optional(),
  }),
]);

export const sendMessageSchema = z
  .object({
    recipients: recipientsSchema,
    /** Either a saved template... */
    templateId: uuidSchema.optional(),
    /** ...or a one-off email. SMS and WhatsApp need a provider-approved template. */
    subject: z.string().trim().max(200).optional(),
    body: z.string().trim().max(2000).optional(),
    /** One-off messages: a promotion goes only to members who opted in to marketing. */
    marketing: z.boolean().optional().default(false),
    /** Preview only: count recipients and render the first message, send nothing. */
    dryRun: z.boolean().optional().default(false),
  })
  .superRefine((m, ctx) => {
    if (m.templateId) return;
    if (!m.subject) ctx.addIssue({ code: 'custom', path: ['subject'], message: 'Required' });
    if (!m.body) ctx.addIssue({ code: 'custom', path: ['body'], message: 'Required' });
    for (const [field, text] of [['subject', m.subject ?? ''], ['body', m.body ?? '']] as const) {
      const problems = templateProblems(text, 'MANUAL');
      if (problems.length) ctx.addIssue({ code: 'custom', path: [field], message: problems.join('; ') });
    }
  });
export type SendMessageInput = z.input<typeof sendMessageSchema>;

export const notificationListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  status: z.enum(NOTIFICATION_STATUSES).optional(),
  channel: z.enum(NOTIFICATION_CHANNELS).optional(),
  memberId: uuidSchema.optional(),
  from: calendarDateSchema.optional(),
  to: calendarDateSchema.optional(),
  q: z.string().trim().max(100).optional(),
});
export type NotificationListQuery = z.infer<typeof notificationListQuerySchema>;

export const memberConsentSchema = z.object({
  email: z.boolean(),
  sms: z.boolean(),
  whatsapp: z.boolean(),
  marketing: z.boolean(),
});
export type MemberConsentInput = z.infer<typeof memberConsentSchema>;

export const messagingSettingsSchema = z.object({
  remindersEnabled: z.boolean(),
  /** Local hour (0–23) after which the daily reminders go out. */
  reminderHour: z.number().int().min(0).max(23),
  /** Country calling code for numbers saved without one, digits only (91 for India). */
  phoneCountryCode: z.string().trim().regex(/^\d{1,4}$/, 'Digits only, e.g. 91'),
});
export type MessagingSettingsInput = z.infer<typeof messagingSettingsSchema>;

export const MAX_IMPORT_BYTES = 2_000_000;
export const MAX_IMPORT_ROWS = 5000;

export const memberImportSchema = z.object({
  fileName: z.string().trim().min(1).max(200),
  csv: z.string().min(1, 'The file is empty').max(MAX_IMPORT_BYTES, 'The file is larger than 2 MB'),
  /** Home branch for every member in the file. */
  branchId: uuidSchema,
});
export type MemberImportInput = z.infer<typeof memberImportSchema>;
