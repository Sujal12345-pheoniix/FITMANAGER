import { z } from 'zod';

const optionalString = z
  .string()
  .optional()
  .transform((v) => v?.trim() || undefined);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  WEB_ORIGIN: z
    .string()
    .default('http://localhost:3000')
    .transform((v) => v.split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean)),
  DATABASE_URL: z.string().min(1),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
  SMTP_URL: z.string().optional().transform((v) => v || undefined),
  EMAIL_FROM: z.string().default('FitManager <no-reply@example.com>'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  TRUST_PROXY: z.coerce.number().int().min(0).default(1),
  /** Idle timeout in hours (sliding). */
  SESSION_IDLE_HOURS: z.coerce.number().int().positive().default(72),
  /** Absolute session lifetime in days. */
  SESSION_MAX_DAYS: z.coerce.number().int().positive().default(30),

  /** Redis for the job queue. Without it, messages wait in the outbox and imports cannot run. */
  REDIS_URL: optionalString,
  /**
   * Development only: channels without credentials record messages as SIMULATED instead of
   * skipping them. Refused in production, so nothing there can look sent when it was not.
   */
  MESSAGING_SIMULATE: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  /** MSG91 (SMS, India). Each SMS template also needs its DLT template ID. */
  MSG91_AUTH_KEY: optionalString,
  /** Meta WhatsApp Cloud API. */
  WHATSAPP_TOKEN: optionalString,
  WHATSAPP_PHONE_NUMBER_ID: optionalString,
  /** Verifies X-Hub-Signature-256 on delivery webhooks. */
  WHATSAPP_APP_SECRET: optionalString,
  /** Echoed back when Meta verifies the webhook URL. */
  WHATSAPP_VERIFY_TOKEN: optionalString,
  WHATSAPP_API_VERSION: z.string().regex(/^v\d+\.\d+$/).default('v21.0'),

  /**
   * Signs printed check-in cards. Kept apart from SESSION_SECRET so rotating that one does not
   * void every card. Required in production; development derives one from SESSION_SECRET.
   */
  CARD_SECRET: z.string().min(32, 'CARD_SECRET must be at least 32 characters').optional(),
  /** Local folder for uploaded files (expense bills). An S3-compatible driver replaces it in Phase 8. */
  STORAGE_DIR: z.string().default('uploads'),

  /**
   * Web push for the member app (VAPID). Generate a pair once with `npx web-push generate-vapid-keys`.
   * Without them the app's inbox still works; notifications are just not pushed to devices.
   */
  VAPID_PUBLIC_KEY: optionalString,
  VAPID_PRIVATE_KEY: optionalString,
  /** A contact for push services, e.g. mailto:ops@yourgym.com. */
  VAPID_SUBJECT: z
    .string()
    .regex(/^(mailto:|https:\/\/)/, 'VAPID_SUBJECT must start with mailto: or https://')
    .default('mailto:support@fitmanager.app'),
});

export type Config = z.infer<typeof envSchema>;

function load(): Config {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  if (parsed.data.NODE_ENV === 'production' && parsed.data.MESSAGING_SIMULATE) {
    throw new Error('MESSAGING_SIMULATE=true is not allowed in production');
  }
  if (parsed.data.NODE_ENV === 'production' && !parsed.data.CARD_SECRET) {
    throw new Error('CARD_SECRET is required in production');
  }
  if (!!parsed.data.VAPID_PUBLIC_KEY !== !!parsed.data.VAPID_PRIVATE_KEY) {
    throw new Error('Set both VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY, or neither');
  }
  return parsed.data;
}

export const config = load();
export const isProduction = config.NODE_ENV === 'production';
export const isTest = config.NODE_ENV === 'test';
