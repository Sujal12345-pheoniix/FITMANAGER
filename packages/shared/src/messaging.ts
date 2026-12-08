/**
 * Message templates and delivery vocabulary (ADR-10), shared by the API, the worker and the web
 * app so the preview a user sees is rendered by the same code that sends the message.
 *
 * Templates use `{{variable}}` placeholders from a fixed list. Provider templates (WhatsApp,
 * SMS/DLT) take their values positionally, in the order the placeholders appear in the body.
 */

/**
 * APP: the member app's inbox (Phase 5), also pushed to the member's devices when they allowed
 * notifications. It reaches only members who have set up the app.
 */
export const NOTIFICATION_CHANNELS = ['EMAIL', 'SMS', 'WHATSAPP', 'APP'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export const CHANNEL_LABELS: Record<NotificationChannel, string> = {
  EMAIL: 'Email',
  SMS: 'SMS',
  WHATSAPP: 'WhatsApp',
  APP: 'Member app',
};

/** Channels whose messages need a provider-approved template (WhatsApp name, DLT ID). */
export const PROVIDER_TEMPLATE_CHANNELS: readonly NotificationChannel[] = ['SMS', 'WHATSAPP'];
/** Channels with a subject line (an email subject, an app notification title). */
export const SUBJECT_CHANNELS: readonly NotificationChannel[] = ['EMAIL', 'APP'];

/**
 * TRANSACTIONAL: receipts and welcome messages. REMINDER: renewals, dues, birthdays.
 * Both go to members unless they opted out of the channel. MARKETING needs an explicit opt-in.
 */
export const NOTIFICATION_CATEGORIES = ['TRANSACTIONAL', 'REMINDER', 'MARKETING'] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

/**
 * SENT means a provider accepted the message, not that it reached the phone or inbox.
 * SIMULATED is what development providers return: nothing claims a delivery that did not happen.
 */
export const NOTIFICATION_STATUSES = [
  'PENDING',
  'QUEUED',
  'SENT',
  'DELIVERED',
  'READ',
  'FAILED',
  'SKIPPED',
  'SIMULATED',
] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

export const NOTIFICATION_TRIGGERS = [
  'MEMBERSHIP_EXPIRY',
  'PAYMENT_DUE',
  'BIRTHDAY',
  'MEMBER_WELCOME',
  'PAYMENT_RECEIVED',
] as const;
export type NotificationTrigger = (typeof NOTIFICATION_TRIGGERS)[number];

/** Triggers evaluated by the daily scan; the others fire when the event happens. */
export const SCHEDULED_TRIGGERS: readonly NotificationTrigger[] = ['MEMBERSHIP_EXPIRY', 'PAYMENT_DUE', 'BIRTHDAY'];

export const TRIGGER_INFO: Record<
  NotificationTrigger,
  { label: string; category: NotificationCategory; offset: 'none' | 'expiry' | 'after_start' }
> = {
  MEMBERSHIP_EXPIRY: { label: 'Membership expiry', category: 'REMINDER', offset: 'expiry' },
  PAYMENT_DUE: { label: 'Unpaid balance', category: 'REMINDER', offset: 'after_start' },
  BIRTHDAY: { label: 'Birthday', category: 'REMINDER', offset: 'none' },
  MEMBER_WELCOME: { label: 'New member welcome', category: 'TRANSACTIONAL', offset: 'none' },
  PAYMENT_RECEIVED: { label: 'Payment receipt', category: 'TRANSACTIONAL', offset: 'none' },
};

export const OFFSET_LIMITS = { min: -60, max: 60 } as const;

/** "7 days before expiry", "On the expiry day", "3 days after the membership started". */
export function describeOffset(trigger: NotificationTrigger, offsetDays: number): string {
  const info = TRIGGER_INFO[trigger];
  const n = Math.abs(offsetDays);
  const days = `${n} day${n === 1 ? '' : 's'}`;
  if (info.offset === 'expiry') {
    if (offsetDays === 0) return 'On the expiry day';
    return offsetDays < 0 ? `${days} before expiry` : `${days} after expiry`;
  }
  if (info.offset === 'after_start') {
    return offsetDays === 0 ? 'On the start day, if unpaid' : `${days} after the start, if still unpaid`;
  }
  if (trigger === 'BIRTHDAY') return 'On the member’s birthday';
  return 'When it happens';
}

// ---------------------------------------------------------------------------------- variables

type Scope = 'member' | 'membership' | 'payment';

export const TEMPLATE_VARIABLES = {
  first_name: { label: 'Member first name', scope: 'member', sample: 'Neha' },
  member_name: { label: 'Member full name', scope: 'member', sample: 'Neha Kapoor' },
  member_code: { label: 'Member ID', scope: 'member', sample: 'M00042' },
  gym_name: { label: 'Gym name', scope: 'member', sample: 'Iron Temple Fitness' },
  gym_phone: { label: 'Gym phone', scope: 'member', sample: '+91 98200 00000' },
  branch_name: { label: 'Home branch', scope: 'member', sample: 'Andheri West' },
  plan_name: { label: 'Plan', scope: 'membership', sample: 'Quarterly' },
  start_date: { label: 'Membership start date', scope: 'membership', sample: '7 Dec 2026' },
  end_date: { label: 'Membership end date', scope: 'membership', sample: '6 Mar 2027' },
  days_left: { label: 'Days left', scope: 'membership', sample: '7' },
  amount_due: { label: 'Amount due', scope: 'membership', sample: '₹2,500.00' },
  amount_paid: { label: 'Payment amount', scope: 'payment', sample: '₹2,000.00' },
  receipt_no: { label: 'Receipt number', scope: 'payment', sample: 'IT-000123' },
} as const satisfies Record<string, { label: string; scope: Scope; sample: string }>;

export type TemplateVariable = keyof typeof TEMPLATE_VARIABLES;
export type TemplateValues = Partial<Record<TemplateVariable, string>>;

const SCOPES_BY_TRIGGER: Record<NotificationTrigger | 'MANUAL', readonly Scope[]> = {
  MEMBERSHIP_EXPIRY: ['member', 'membership'],
  PAYMENT_DUE: ['member', 'membership'],
  BIRTHDAY: ['member'],
  MEMBER_WELCOME: ['member'],
  PAYMENT_RECEIVED: ['member', 'membership', 'payment'],
  MANUAL: ['member', 'membership'],
};

/** Variables a template may use when it is sent for `trigger`. */
export function variablesFor(trigger: NotificationTrigger | 'MANUAL'): TemplateVariable[] {
  const scopes = SCOPES_BY_TRIGGER[trigger];
  return (Object.keys(TEMPLATE_VARIABLES) as TemplateVariable[]).filter((v) =>
    scopes.includes(TEMPLATE_VARIABLES[v].scope),
  );
}

const PLACEHOLDER = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;

/** Placeholders in order of appearance (duplicates kept, since providers take them positionally). */
export function extractVariables(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER)].map((m) => m[1]!);
}

export function isTemplateVariable(name: string): name is TemplateVariable {
  return Object.hasOwn(TEMPLATE_VARIABLES, name);
}

/** Problems with a template's text: unknown placeholders, or ones the trigger cannot fill. */
export function templateProblems(text: string, trigger?: NotificationTrigger | 'MANUAL'): string[] {
  const problems: string[] = [];
  const allowed = trigger ? new Set<string>(variablesFor(trigger)) : null;
  for (const name of new Set(extractVariables(text))) {
    if (!isTemplateVariable(name)) problems.push(`{{${name}}} is not a known variable`);
    else if (allowed && !allowed.has(name)) problems.push(`{{${name}}} is not available for this message type`);
  }
  if (/\{\{(?![^{}]*\}\})/.test(text)) problems.push('A placeholder is not closed with }}');
  return problems;
}

/** Placeholders whose value is missing or blank, so the message cannot be sent as written. */
export function missingValues(text: string, values: TemplateValues): string[] {
  return [...new Set(extractVariables(text))].filter((n) => !isTemplateVariable(n) || !values[n]?.trim());
}

export function renderTemplate(text: string, values: TemplateValues): string {
  return text.replace(PLACEHOLDER, (_m, name: string) =>
    isTemplateVariable(name) ? (values[name] ?? '') : '',
  );
}

/** Values in placeholder order, for WhatsApp template parameters and SMS template variables. */
export function templateParams(text: string, values: TemplateValues): string[] {
  return extractVariables(text).map((n) => (isTemplateVariable(n) ? (values[n] ?? '') : ''));
}

export const SAMPLE_VALUES: TemplateValues = Object.fromEntries(
  (Object.keys(TEMPLATE_VARIABLES) as TemplateVariable[]).map((k) => [k, TEMPLATE_VARIABLES[k].sample]),
);

// ---------------------------------------------------------------------------------- phones

/**
 * International format (+<country><number>) for a phone stored as typed. A number without
 * a + is read as a national number of the gym's country: a leading trunk 0 is dropped, and a
 * number that already starts with the country code is kept.
 */
export function toInternationalPhone(phone: string, countryCode: string): string | null {
  const raw = phone.replace(/[\s()-]/g, '');
  const international = (digits: string) => (/^\d{8,15}$/.test(digits) ? `+${digits}` : null);
  if (raw.startsWith('+')) return international(raw.slice(1));
  if (raw.startsWith('00')) return international(raw.slice(2));
  if (!/^\d+$/.test(raw) || !/^\d{1,4}$/.test(countryCode)) return null;
  const national = raw.startsWith('0') ? raw.slice(1) : raw;
  // A national number is at most 10 digits here; anything longer already carries the code.
  if (national.startsWith(countryCode) && national.length > 10) return international(national);
  return international(`${countryCode}${national}`);
}

// ---------------------------------------------------------------------------------- recommended set

export interface RecommendedTemplate {
  name: string;
  channel: NotificationChannel;
  category: NotificationCategory;
  subject: string;
  body: string;
  rule?: { trigger: NotificationTrigger; offsetDays: number; name: string };
}

/** Starter templates a gym can add with one click (email only: SMS and WhatsApp need provider approval first). */
export const RECOMMENDED_TEMPLATES: RecommendedTemplate[] = [
  {
    name: 'Renewal reminder (7 days)',
    channel: 'EMAIL',
    category: 'REMINDER',
    subject: 'Your {{plan_name}} membership ends on {{end_date}}',
    body: 'Hi {{first_name}},\n\nYour {{plan_name}} membership at {{gym_name}} ends on {{end_date}} ({{days_left}} days left). Renew at the front desk to keep training without a break.\n\nQuestions? Call us on {{gym_phone}}.\n\n{{gym_name}}',
    rule: { trigger: 'MEMBERSHIP_EXPIRY', offsetDays: -7, name: 'Renewal reminder, 7 days before' },
  },
  {
    name: 'Expires today',
    channel: 'EMAIL',
    category: 'REMINDER',
    subject: 'Your membership ends today',
    body: 'Hi {{first_name}},\n\nYour {{plan_name}} membership at {{gym_name}} ends today, {{end_date}}. Renew today and your next membership starts tomorrow.\n\n{{gym_name}} · {{gym_phone}}',
    rule: { trigger: 'MEMBERSHIP_EXPIRY', offsetDays: 0, name: 'Expiry day' },
  },
  {
    name: 'We miss you',
    channel: 'EMAIL',
    category: 'REMINDER',
    subject: 'Your membership ended on {{end_date}}',
    body: 'Hi {{first_name}},\n\nYour {{plan_name}} membership ended on {{end_date}}. We would love to see you back at {{gym_name}}. Drop in or call {{gym_phone}} to renew.\n\n{{gym_name}}',
    rule: { trigger: 'MEMBERSHIP_EXPIRY', offsetDays: 3, name: 'Win-back, 3 days after expiry' },
  },
  {
    name: 'Balance due',
    channel: 'EMAIL',
    category: 'REMINDER',
    subject: 'Balance due on your membership: {{amount_due}}',
    body: 'Hi {{first_name}},\n\nThere is a balance of {{amount_due}} on your {{plan_name}} membership at {{gym_name}}. Please clear it at the front desk at your next visit.\n\n{{gym_name}} · {{gym_phone}}',
    rule: { trigger: 'PAYMENT_DUE', offsetDays: 3, name: 'Balance reminder, 3 days after start' },
  },
  {
    name: 'Payment receipt',
    channel: 'EMAIL',
    category: 'TRANSACTIONAL',
    subject: 'Receipt {{receipt_no}} from {{gym_name}}',
    body: 'Hi {{first_name}},\n\nWe received {{amount_paid}} for your {{plan_name}} membership (receipt {{receipt_no}}). Balance remaining: {{amount_due}}.\n\nThank you,\n{{gym_name}}',
    rule: { trigger: 'PAYMENT_RECEIVED', offsetDays: 0, name: 'Payment receipt' },
  },
  {
    name: 'Welcome',
    channel: 'EMAIL',
    category: 'TRANSACTIONAL',
    subject: 'Welcome to {{gym_name}}',
    body: 'Hi {{first_name}},\n\nWelcome to {{gym_name}}! Your member ID is {{member_code}}. We are glad to have you at {{branch_name}}.\n\nSee you on the floor,\n{{gym_name}}',
    rule: { trigger: 'MEMBER_WELCOME', offsetDays: 0, name: 'Welcome new members' },
  },
  {
    name: 'Birthday wishes',
    channel: 'EMAIL',
    category: 'REMINDER',
    subject: 'Happy birthday, {{first_name}}!',
    body: 'Hi {{first_name}},\n\nEveryone at {{gym_name}} wishes you a very happy birthday!\n\n{{gym_name}}',
    rule: { trigger: 'BIRTHDAY', offsetDays: 0, name: 'Birthday wishes' },
  },
];
