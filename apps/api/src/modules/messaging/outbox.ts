/**
 * The notification outbox (ADR-10). Messages are written as Notification rows, deduplicated by
 * a key, before anything is queued. A row is either PENDING (ready for a provider) or SKIPPED
 * with the reason it cannot be sent: opted out, no email address, a missing value…
 */
import {
  type CalendarDate,
  daysLeft,
  extractVariables,
  formatMoney,
  missingValues,
  type NotificationCategory,
  type NotificationChannel,
  type NotificationTrigger,
  renderTemplate,
  type TemplateValues,
  toInternationalPhone,
} from '@fitmanager/shared';
import { type Prisma } from '@prisma/client';
import type { TenantTx } from '../../core/idempotency';
import { logger } from '../../core/logger';
import { queueAfterCommit } from '../../core/queue';
import { fromDbDate, moneyOut } from '../../lib/db-values';

/** A tenant-scoped transaction (a TenantDb also fits). */
type Db = TenantTx;

export interface MsgContext {
  tenantId: string;
  today: CalendarDate;
  /** The HTTP request, when there is one: new notifications are queued after its commit. */
  req?: object;
}

export const messageMemberSelect = {
  id: true,
  tenantId: true,
  fullName: true,
  memberCode: true,
  phone: true,
  email: true,
  archivedAt: true,
  emailOptOutAt: true,
  smsOptOutAt: true,
  whatsappOptOutAt: true,
  marketingOptIn: true,
  homeBranch: { select: { name: true, phone: true } },
  /** The member app login, for APP messages. */
  appUser: { select: { id: true, status: true, memberships: { where: { role: 'MEMBER' }, select: { tenantId: true, status: true } } } },
} satisfies Prisma.MemberSelect;
export type MessageMember = Prisma.MemberGetPayload<{ select: typeof messageMemberSelect }>;

export const messageTenantSelect = {
  id: true,
  name: true,
  contactPhone: true,
  currency: true,
  timezone: true,
  phoneCountryCode: true,
} satisfies Prisma.TenantSelect;
export type MessageTenant = Prisma.TenantGetPayload<{ select: typeof messageTenantSelect }>;

export interface MessageSubscription {
  planName: string;
  startDate: Date;
  effectiveEndDate: Date;
  amountDue: Prisma.Decimal | string;
}

export interface MessagePayment {
  receiptNo: string;
  amount: Prisma.Decimal | string;
}

export interface MessageContent {
  channel: NotificationChannel;
  category: NotificationCategory;
  templateId: string | null;
  subject: string;
  body: string;
  providerTemplate: string;
  language: string;
}

const displayDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function formatDay(d: Date): string {
  return displayDate.format(d);
}

export function buildValues(
  tenant: MessageTenant,
  member: MessageMember,
  today: CalendarDate,
  sub?: MessageSubscription | null,
  payment?: MessagePayment | null,
): TemplateValues {
  const values: TemplateValues = {
    first_name: member.fullName.trim().split(/\s+/)[0] ?? member.fullName,
    member_name: member.fullName,
    member_code: member.memberCode,
    gym_name: tenant.name,
    gym_phone: tenant.contactPhone ?? member.homeBranch.phone ?? '',
    branch_name: member.homeBranch.name,
  };
  if (sub) {
    values.plan_name = sub.planName;
    values.start_date = formatDay(sub.startDate);
    values.end_date = formatDay(sub.effectiveEndDate);
    values.days_left = String(Math.max(0, daysLeft(fromDbDate(sub.effectiveEndDate), today)));
    values.amount_due = formatMoney(moneyOut(sub.amountDue), tenant.currency);
  }
  if (payment) {
    values.amount_paid = formatMoney(moneyOut(payment.amount), tenant.currency);
    values.receipt_no = payment.receiptNo;
  }
  return values;
}

/** APP has no opt-out here: members silence pushes on their device, and the inbox is theirs to read. */
const OPT_OUT_FIELD: Partial<Record<NotificationChannel, 'emailOptOutAt' | 'smsOptOutAt' | 'whatsappOptOutAt'>> = {
  EMAIL: 'emailOptOutAt',
  SMS: 'smsOptOutAt',
  WHATSAPP: 'whatsappOptOutAt',
};

const CHANNEL_NAME: Record<NotificationChannel, string> = { EMAIL: 'email', SMS: 'SMS', WHATSAPP: 'WhatsApp', APP: 'the app' };

const NO_RECIPIENT: Record<NotificationChannel, string> = {
  EMAIL: 'Member has no email address',
  SMS: 'Member’s phone number is not a valid mobile number',
  WHATSAPP: 'Member’s phone number is not a valid mobile number',
  APP: 'Member has not set up the member app',
};

/** The member's app login when it is set up and switched on, else null. */
export function appUserId(member: Pick<MessageMember, 'tenantId' | 'appUser'>): string | null {
  const u = member.appUser;
  if (!u || u.status !== 'ACTIVE') return null;
  return u.memberships.some((m) => m.tenantId === member.tenantId && m.status === 'ACTIVE') ? u.id : null;
}

/** Why this member cannot get this message, or null if they can. Checked again just before sending. */
export function consentProblem(member: MessageMember, channel: NotificationChannel, category: NotificationCategory): string | null {
  if (member.archivedAt) return 'Member is archived';
  const optOut = OPT_OUT_FIELD[channel];
  if (optOut && member[optOut]) return `Member opted out of ${CHANNEL_NAME[channel]}`;
  if (category === 'MARKETING' && !member.marketingOptIn) return 'Member has not agreed to promotions';
  return null;
}

export function recipientFor(member: MessageMember, channel: NotificationChannel, countryCode: string): string | null {
  if (channel === 'EMAIL') return member.email || null;
  if (channel === 'APP') return appUserId(member);
  return toInternationalPhone(member.phone, countryCode);
}

export interface PreparedNotification {
  memberId: string;
  channel: NotificationChannel;
  category: NotificationCategory;
  templateId: string | null;
  ruleId: string | null;
  recipient: string;
  subject: string;
  body: string;
  params: { name: string; value: string }[];
  providerTemplate: string;
  language: string;
  status: 'PENDING' | 'SKIPPED';
  skipReason: string | null;
  dedupeKey: string;
  triggeredById: string | null;
}

export function prepareNotification(
  tenant: MessageTenant,
  member: MessageMember,
  content: MessageContent,
  values: TemplateValues,
  meta: { dedupeKey: string; ruleId?: string | null; triggeredById?: string | null },
): PreparedNotification {
  const recipient = recipientFor(member, content.channel, tenant.phoneCountryCode);
  const missing = missingValues(`${content.subject}\n${content.body}`, values);
  const skipReason =
    consentProblem(member, content.channel, content.category) ??
    (recipient ? null : NO_RECIPIENT[content.channel]) ??
    (missing.length ? `No value for ${missing.map((m) => `{{${m}}}`).join(', ')}` : null);

  return {
    memberId: member.id,
    channel: content.channel,
    category: content.category,
    templateId: content.templateId,
    ruleId: meta.ruleId ?? null,
    recipient: recipient ?? (content.channel === 'SMS' || content.channel === 'WHATSAPP' ? member.phone : ''),
    subject: renderTemplate(content.subject, values),
    body: renderTemplate(content.body, values),
    params: extractVariables(content.body).map((name) => ({ name, value: values[name as keyof TemplateValues] ?? '' })),
    providerTemplate: content.providerTemplate,
    language: content.language,
    status: skipReason ? 'SKIPPED' : 'PENDING',
    skipReason,
    dedupeKey: meta.dedupeKey,
    triggeredById: meta.triggeredById ?? null,
  };
}

/**
 * Inserts prepared notifications; rows whose dedupe key already exists are left alone. Returns
 * the rows actually created. Never throws on a duplicate, so it is safe inside a sale transaction.
 */
export async function insertNotifications(db: Db, tenantId: string, rows: PreparedNotification[]) {
  if (rows.length === 0) return [];
  const created = await db.notification.createManyAndReturn({
    data: rows.map((r) => ({ ...r, tenantId, params: r.params as Prisma.InputJsonValue })),
    skipDuplicates: true,
    select: { id: true, status: true, skipReason: true },
  });
  // "Created" is not stored as an event (the row's createdAt says it, and the log shows it);
  // only a skip at creation is, so the common case costs one round trip inside the sale.
  const skipped = created.filter((n) => n.status === 'SKIPPED');
  if (skipped.length) {
    await db.notificationEvent.createMany({
      data: skipped.map((n) => ({ tenantId, notificationId: n.id, status: n.status, detail: n.skipReason ?? '' })),
    });
  }
  return created;
}

// ------------------------------------------------------------------------------- event triggers

async function activeRules(db: Db, trigger: NotificationTrigger) {
  return db.notificationRule.findMany({
    where: { trigger, isEnabled: true, template: { isActive: true } },
    include: { template: true },
  });
}

export function contentFromTemplate(t: {
  id: string;
  channel: NotificationChannel;
  category: NotificationCategory;
  subject: string;
  body: string;
  providerTemplateId: string;
  language: string;
}): MessageContent {
  return {
    channel: t.channel,
    category: t.category,
    templateId: t.id,
    subject: t.subject,
    body: t.body,
    providerTemplate: t.providerTemplateId,
    language: t.language,
  };
}

/**
 * Event messages are a courtesy: a bug here must never undo the sale or payment that caused it.
 * The queries cannot fail on duplicates (skipDuplicates), so only programming errors reach the catch.
 */
async function emit(ctx: MsgContext, label: string, fn: () => Promise<string[]>) {
  try {
    const ids = await fn();
    if (ctx.req) queueAfterCommit(ctx.req, ids);
  } catch (err) {
    logger.error({ err, label }, 'could not create event notifications');
  }
}

const memberWithTenant = { ...messageMemberSelect, tenant: { select: messageTenantSelect } } satisfies Prisma.MemberSelect;

export async function emitMemberWelcome(db: Db, ctx: MsgContext, memberId: string) {
  await emit(ctx, 'welcome', async () => {
    const rules = await activeRules(db, 'MEMBER_WELCOME');
    if (rules.length === 0) return [];
    // Member and gym in one query: every round trip counts inside a sale transaction.
    const { tenant, ...member } = await db.member.findUniqueOrThrow({ where: { id: memberId }, select: memberWithTenant });
    const values = buildValues(tenant, member, ctx.today);
    const rows = rules.map((r) =>
      prepareNotification(tenant, member, contentFromTemplate(r.template), values, {
        dedupeKey: `welcome:${member.id}:${r.id}`,
        ruleId: r.id,
      }),
    );
    const created = await insertNotifications(db, ctx.tenantId, rows);
    return created.filter((n) => n.status === 'PENDING').map((n) => n.id);
  });
}

export async function emitPaymentReceived(db: Db, ctx: MsgContext, paymentId: string) {
  await emit(ctx, 'payment', async () => {
    const rules = await activeRules(db, 'PAYMENT_RECEIVED');
    if (rules.length === 0) return [];
    const payment = await db.payment.findUniqueOrThrow({
      where: { id: paymentId },
      select: {
        receiptNo: true,
        amount: true,
        subscription: { select: { planName: true, startDate: true, effectiveEndDate: true, amountDue: true } },
        member: { select: memberWithTenant },
      },
    });
    const { tenant, ...member } = payment.member;
    const values = buildValues(tenant, member, ctx.today, payment.subscription, payment);
    const rows = rules.map((r) =>
      prepareNotification(tenant, member, contentFromTemplate(r.template), values, {
        dedupeKey: `payment:${paymentId}:${r.id}`,
        ruleId: r.id,
      }),
    );
    const created = await insertNotifications(db, ctx.tenantId, rows);
    return created.filter((n) => n.status === 'PENDING').map((n) => n.id);
  });
}

/**
 * A built-in message to the member app (a request answered, a support reply). Members without
 * the app get nothing: they see the outcome at the desk. Never undoes the caller's change.
 */
export async function emitAppMessage(
  db: Db,
  ctx: MsgContext,
  memberId: string,
  msg: { title: string; body: string; dedupeKey: string; triggeredById?: string | null },
) {
  await emit(ctx, 'app', async () => {
    const { tenant, ...member } = await db.member.findUniqueOrThrow({ where: { id: memberId }, select: memberWithTenant });
    if (!appUserId(member)) return [];
    const content: MessageContent = {
      channel: 'APP',
      category: 'TRANSACTIONAL',
      templateId: null,
      subject: msg.title,
      body: msg.body,
      providerTemplate: '',
      language: 'en',
    };
    const row = prepareNotification(tenant, member, content, buildValues(tenant, member, ctx.today), {
      dedupeKey: msg.dedupeKey,
      triggeredById: msg.triggeredById ?? null,
    });
    const created = await insertNotifications(db, ctx.tenantId, [row]);
    return created.filter((n) => n.status === 'PENDING').map((n) => n.id);
  });
}
