/**
 * Messaging: templates, automations (rules), the delivery log, manual sends and settings.
 * Every message goes through the outbox (outbox.ts) and is delivered by the worker.
 */
import { randomUUID } from 'node:crypto';
import {
  addDays,
  describeOffset,
  messagingSettingsSchema,
  missingValues,
  type MessagingSettingsDto,
  notificationListQuerySchema,
  type NotificationDetailDto,
  type NotificationDto,
  type NotificationListDto,
  type NotificationStatus,
  RECOMMENDED_TEMPLATES,
  renderTemplate,
  ruleInputSchema,
  type RuleDto,
  SAMPLE_VALUES,
  sendMessageSchema,
  type SendPreviewDto,
  type SendResultDto,
  startOfDayIn,
  templateInputSchema,
  templateProblems,
  type TemplateDto,
  type TemplateValues,
  uuidSchema,
} from '@fitmanager/shared';
import { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../../core/audit';
import { requirePermission, tenantContext } from '../../core/auth';
import { badRequest, conflict, notFound } from '../../core/errors';
import { idempotentWrite, inTransaction } from '../../core/idempotency';
import { enqueueDelivery, queueAfterCommit, queueEnabled } from '../../core/queue';
import { fromDbDate } from '../../lib/db-values';
import { opContext, type OpContext, visibleBranchIds } from '../billing/billing.service';
import { subscriptionFilterWhere } from '../subscriptions/subscriptions.routes';
import {
  buildValues,
  contentFromTemplate,
  insertNotifications,
  type MessageContent,
  type MessageMember,
  type MessageSubscription,
  messageMemberSelect,
  messageTenantSelect,
  prepareNotification,
} from './outbox';
import { channelStatus } from './providers';

export const messagingRouter = Router();

/** Most members one send may reach. Larger campaigns are split by branch or filter. */
const MAX_RECIPIENTS = 2000;

const P2002 = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

// ----------------------------------------------------------------------------------- settings

messagingRouter.get('/settings', requirePermission('notifications.read'), async (req, res) => {
  const { db, tenantId } = tenantContext(req);
  const [tenant, runs] = await Promise.all([
    db.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: { remindersEnabled: true, reminderHour: true, phoneCountryCode: true, timezone: true },
    }),
    db.reminderRun.findMany({ orderBy: { localDate: 'desc' }, take: 7 }),
  ]);
  const body: MessagingSettingsDto = {
    ...tenant,
    channels: channelStatus(),
    queueConnected: queueEnabled(),
    recentRuns: runs.map((r) => ({
      localDate: fromDbDate(r.localDate),
      created: r.created,
      finishedAt: r.finishedAt?.toISOString() ?? null,
      error: r.error,
    })),
  };
  res.json(body);
});

messagingRouter.put('/settings', requirePermission('settings.manage'), async (req, res) => {
  const { db, tenantId } = tenantContext(req);
  const input = messagingSettingsSchema.parse(req.body);
  await db.tenant.update({ where: { id: tenantId }, data: input });
  await audit(req, { action: 'messaging.settings_updated', entityType: 'Tenant', entityId: tenantId, metadata: input });
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------------- templates

type TemplateRow = Prisma.NotificationTemplateGetPayload<{ include: { _count: { select: { rules: true } } } }>;

function toTemplateDto(t: TemplateRow): TemplateDto {
  return {
    id: t.id,
    name: t.name,
    channel: t.channel,
    category: t.category,
    subject: t.subject,
    body: t.body,
    providerTemplateId: t.providerTemplateId,
    language: t.language,
    isActive: t.isActive,
    ruleCount: t._count.rules,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  };
}

const withRuleCount = { _count: { select: { rules: true } } } as const;

messagingRouter.get('/templates', requirePermission('notifications.read'), async (req, res) => {
  const { db } = tenantContext(req);
  const rows = await db.notificationTemplate.findMany({ include: withRuleCount, orderBy: [{ channel: 'asc' }, { name: 'asc' }] });
  res.json(rows.map(toTemplateDto));
});

messagingRouter.post('/templates', requirePermission('notifications.manage'), async (req, res) => {
  const { db, tenantId, auth } = tenantContext(req);
  const input = templateInputSchema.parse(req.body);
  const created = await db.notificationTemplate
    .create({ data: { ...input, tenantId, createdById: auth.user.id }, include: withRuleCount })
    .catch((err) => {
      if (P2002(err)) throw conflict('A template with this name already exists for this channel', 'DUPLICATE', { name: ['Already used'] });
      throw err;
    });
  await audit(req, { action: 'template.created', entityType: 'NotificationTemplate', entityId: created.id, metadata: { name: input.name } });
  res.status(201).json(toTemplateDto(created));
});

messagingRouter.put('/templates/:id', requirePermission('notifications.manage'), async (req, res) => {
  const { db } = tenantContext(req);
  const id = uuidSchema.parse(req.params.id);
  const input = templateInputSchema.parse(req.body);
  const updated = await inTransaction(db, async (tx) => {
    const before = await tx.notificationTemplate.findUnique({ where: { id }, include: { rules: true } });
    if (!before) throw notFound('Template');
    if (input.channel !== before.channel && before.rules.length) {
      throw badRequest('Automations use this template, so its channel cannot change', { channel: ['In use'] });
    }
    // Automations fill the placeholders: each must still be able to.
    for (const rule of before.rules) {
      const problems = templateProblems(`${input.subject}\n${input.body}`, rule.trigger);
      if (problems.length) {
        throw badRequest(`The automation “${rule.name}” cannot fill this text: ${problems.join('; ')}`, { body: problems });
      }
    }
    return tx.notificationTemplate.update({ where: { id }, data: input, include: withRuleCount }).catch((err) => {
      if (P2002(err)) throw conflict('A template with this name already exists for this channel', 'DUPLICATE', { name: ['Already used'] });
      throw err;
    });
  });
  await audit(req, { action: 'template.updated', entityType: 'NotificationTemplate', entityId: id, metadata: { name: input.name } });
  res.json(toTemplateDto(updated));
});

messagingRouter.delete('/templates/:id', requirePermission('notifications.manage'), async (req, res) => {
  const { db } = tenantContext(req);
  const id = uuidSchema.parse(req.params.id);
  const t = await db.notificationTemplate.findUnique({
    where: { id },
    include: { _count: { select: { rules: true, notifications: true } } },
  });
  if (!t) throw notFound('Template');
  if (t._count.rules) throw conflict(`${t._count.rules} automation(s) use this template. Remove them first.`, 'IN_USE');
  if (t._count.notifications) {
    throw conflict('Messages were already sent with this template, so it is kept for the log. Turn it off instead.', 'IN_USE');
  }
  await db.notificationTemplate.delete({ where: { id } });
  await audit(req, { action: 'template.deleted', entityType: 'NotificationTemplate', entityId: id, metadata: { name: t.name } });
  res.status(204).end();
});

const previewSchema = z.object({
  subject: z.string().max(200).optional().default(''),
  body: z.string().min(1).max(2000),
  memberId: uuidSchema.optional(),
});

/** Renders text with a real member's values (or sample values), and lists what would block sending. */
messagingRouter.post('/templates/preview', requirePermission('notifications.read'), async (req, res) => {
  const ctx = opContext(req);
  const { db } = tenantContext(req);
  const input = previewSchema.parse(req.body);
  let values: TemplateValues = SAMPLE_VALUES;
  if (input.memberId) {
    const [member] = await loadMembers(db, ctx, [input.memberId]);
    if (!member) throw notFound('Member');
    const tenant = await db.tenant.findUniqueOrThrow({ where: { id: ctx.tenantId }, select: messageTenantSelect });
    const subs = await latestSubscriptions(db, ctx, [member.id]);
    values = buildValues(tenant, member, ctx.today, subs.get(member.id));
  }
  res.json({
    subject: renderTemplate(input.subject, values),
    body: renderTemplate(input.body, values),
    problems: [...templateProblems(input.subject), ...templateProblems(input.body)],
    missing: missingValues(`${input.subject}\n${input.body}`, values),
  });
});

/** Adds the starter email templates and their automations that the gym does not have yet. */
messagingRouter.post('/templates/recommended', requirePermission('notifications.manage'), async (req, res) => {
  const { db, tenantId, auth } = tenantContext(req);
  // A handful of set-based queries rather than one round trip per template (hosted databases are far away).
  const result = await inTransaction(db, async (tx) => {
    const key = (name: string, channel: string) => `${channel}:${name}`;
    const existing = await tx.notificationTemplate.findMany({
      where: { name: { in: RECOMMENDED_TEMPLATES.map((r) => r.name) } },
      select: { id: true, name: true, channel: true },
    });
    const have = new Set(existing.map((t) => key(t.name, t.channel)));
    const created = await tx.notificationTemplate.createManyAndReturn({
      data: RECOMMENDED_TEMPLATES.filter((r) => !have.has(key(r.name, r.channel))).map((r) => ({
        tenantId,
        name: r.name,
        channel: r.channel,
        category: r.category,
        subject: r.subject,
        body: r.body,
        createdById: auth.user.id,
      })),
      skipDuplicates: true,
      select: { id: true, name: true, channel: true },
    });
    const ids = new Map([...existing, ...created].map((t) => [key(t.name, t.channel), t.id]));
    const wanted = RECOMMENDED_TEMPLATES.flatMap((r) => {
      const templateId = ids.get(key(r.name, r.channel));
      return r.rule && templateId ? [{ tenantId, templateId, name: r.rule.name, trigger: r.rule.trigger, offsetDays: r.rule.offsetDays }] : [];
    });
    // The unique (tenant, trigger, offset, template) key skips automations the gym already has.
    const rules = await tx.notificationRule.createMany({ data: wanted, skipDuplicates: true });
    return { templates: created.length, rules: rules.count };
  });
  await audit(req, { action: 'templates.recommended_added', entityType: 'NotificationTemplate', metadata: result });
  res.status(201).json(result);
});

// -------------------------------------------------------------------------------------- rules

type RuleRow = Prisma.NotificationRuleGetPayload<{ include: { template: true } }>;

function toRuleDto(r: RuleRow): RuleDto {
  return {
    id: r.id,
    name: r.name,
    trigger: r.trigger,
    offsetDays: r.offsetDays,
    timing: describeOffset(r.trigger, r.offsetDays),
    isEnabled: r.isEnabled,
    template: { id: r.template.id, name: r.template.name, channel: r.template.channel, isActive: r.template.isActive },
    createdAt: r.createdAt.toISOString(),
  };
}

messagingRouter.get('/rules', requirePermission('notifications.read'), async (req, res) => {
  const { db } = tenantContext(req);
  const rows = await db.notificationRule.findMany({ include: { template: true }, orderBy: [{ trigger: 'asc' }, { offsetDays: 'asc' }] });
  res.json(rows.map(toRuleDto));
});

async function checkRuleTemplate(db: ReturnType<typeof tenantContext>['db'], input: z.infer<typeof ruleInputSchema>) {
  const t = await db.notificationTemplate.findUnique({ where: { id: input.templateId } });
  if (!t) throw badRequest('Choose a template', { templateId: ['Template not found'] });
  const problems = templateProblems(`${t.subject}\n${t.body}`, input.trigger);
  if (problems.length) throw badRequest(`This template cannot be used here: ${problems.join('; ')}`, { templateId: problems });
}

const ruleTaken = (err: unknown): never => {
  if (P2002(err)) throw conflict('An automation with this message, timing and template already exists', 'DUPLICATE');
  throw err;
};

messagingRouter.post('/rules', requirePermission('notifications.manage'), async (req, res) => {
  const { db, tenantId } = tenantContext(req);
  const input = ruleInputSchema.parse(req.body);
  await checkRuleTemplate(db, input);
  const rule = await db.notificationRule.create({ data: { ...input, tenantId }, include: { template: true } }).catch(ruleTaken);
  await audit(req, { action: 'rule.created', entityType: 'NotificationRule', entityId: rule.id, metadata: { name: rule.name } });
  res.status(201).json(toRuleDto(rule));
});

messagingRouter.put('/rules/:id', requirePermission('notifications.manage'), async (req, res) => {
  const { db } = tenantContext(req);
  const id = uuidSchema.parse(req.params.id);
  const input = ruleInputSchema.parse(req.body);
  if (!(await db.notificationRule.findUnique({ where: { id } }))) throw notFound('Automation');
  await checkRuleTemplate(db, input);
  const rule = await db.notificationRule.update({ where: { id }, data: input, include: { template: true } }).catch(ruleTaken);
  await audit(req, { action: 'rule.updated', entityType: 'NotificationRule', entityId: id, metadata: { name: rule.name } });
  res.json(toRuleDto(rule));
});

messagingRouter.patch('/rules/:id', requirePermission('notifications.manage'), async (req, res) => {
  const { db } = tenantContext(req);
  const id = uuidSchema.parse(req.params.id);
  const { isEnabled } = z.object({ isEnabled: z.boolean() }).parse(req.body);
  if (!(await db.notificationRule.findUnique({ where: { id } }))) throw notFound('Automation');
  const rule = await db.notificationRule.update({ where: { id }, data: { isEnabled }, include: { template: true } });
  await audit(req, { action: isEnabled ? 'rule.enabled' : 'rule.disabled', entityType: 'NotificationRule', entityId: id });
  res.json(toRuleDto(rule));
});

messagingRouter.delete('/rules/:id', requirePermission('notifications.manage'), async (req, res) => {
  const { db } = tenantContext(req);
  const id = uuidSchema.parse(req.params.id);
  const rule = await db.notificationRule.findUnique({ where: { id }, include: { _count: { select: { notifications: true } } } });
  if (!rule) throw notFound('Automation');
  if (rule._count.notifications) {
    throw conflict('This automation already sent messages, so it is kept for the log. Turn it off instead.', 'IN_USE');
  }
  await db.notificationRule.delete({ where: { id } });
  await audit(req, { action: 'rule.deleted', entityType: 'NotificationRule', entityId: id, metadata: { name: rule.name } });
  res.status(204).end();
});

// ------------------------------------------------------------------------------ delivery log

const notificationInclude = {
  member: { select: { id: true, fullName: true, memberCode: true } },
  rule: { select: { name: true } },
  template: { select: { name: true } },
  triggeredBy: { select: { name: true } },
} satisfies Prisma.NotificationInclude;
type NotificationRow = Prisma.NotificationGetPayload<{ include: typeof notificationInclude }>;

function toNotificationDto(n: NotificationRow): NotificationDto {
  return {
    id: n.id,
    channel: n.channel,
    category: n.category,
    status: n.status,
    recipient: n.recipient,
    subject: n.subject,
    body: n.body,
    skipReason: n.skipReason,
    lastError: n.lastError,
    attempts: n.attempts,
    provider: n.provider,
    member: n.member,
    source: n.rule ? { kind: 'rule', name: n.rule.name } : { kind: 'manual', name: n.template?.name ?? 'One-off message' },
    triggeredBy: n.triggeredBy?.name ?? null,
    createdAt: n.createdAt.toISOString(),
    sentAt: n.sentAt?.toISOString() ?? null,
    deliveredAt: n.deliveredAt?.toISOString() ?? null,
    readAt: n.readAt?.toISOString() ?? null,
    failedAt: n.failedAt?.toISOString() ?? null,
  };
}

/** Staff limited to some branches see only their members' messages. */
function visibilityWhere(ctx: OpContext): Prisma.NotificationWhereInput {
  const visible = visibleBranchIds(ctx);
  return visible ? { member: { homeBranchId: { in: visible } } } : {};
}

messagingRouter.get('/notifications', requirePermission('notifications.read'), async (req, res) => {
  const ctx = opContext(req);
  const { db, auth } = tenantContext(req);
  const query = notificationListQuerySchema.parse(req.query);
  const tz = auth.tenant.timezone;
  const base: Prisma.NotificationWhereInput = {
    ...visibilityWhere(ctx),
    ...(query.channel && { channel: query.channel }),
    ...(query.memberId && { memberId: query.memberId }),
    ...((query.from || query.to) && {
      createdAt: {
        ...(query.from && { gte: startOfDayIn(query.from, tz) }),
        ...(query.to && { lt: startOfDayIn(addDays(query.to, 1), tz) }),
      },
    }),
    ...(query.q && {
      OR: [
        { recipient: { contains: query.q, mode: 'insensitive' } },
        { subject: { contains: query.q, mode: 'insensitive' } },
        { member: { fullName: { contains: query.q, mode: 'insensitive' } } },
        { member: { memberCode: { startsWith: query.q, mode: 'insensitive' } } },
      ],
    }),
  };
  const where = { ...base, ...(query.status && { status: query.status }) };
  const [rows, total, groups] = await Promise.all([
    db.notification.findMany({
      where,
      include: notificationInclude,
      orderBy: { createdAt: 'desc' },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    db.notification.count({ where }),
    db.notification.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
  ]);
  const body: NotificationListDto = {
    items: rows.map(toNotificationDto),
    page: query.page,
    pageSize: query.pageSize,
    total,
    summary: Object.fromEntries(groups.map((g) => [g.status, g._count._all])) as Partial<Record<NotificationStatus, number>>,
  };
  res.json(body);
});

messagingRouter.get('/notifications/:id', requirePermission('notifications.read'), async (req, res) => {
  const ctx = opContext(req);
  const { db } = tenantContext(req);
  const id = uuidSchema.parse(req.params.id);
  const n = await db.notification.findFirst({
    where: { id, ...visibilityWhere(ctx) },
    include: { ...notificationInclude, events: { orderBy: { createdAt: 'asc' } } },
  });
  if (!n) throw notFound('Message');
  const body: NotificationDetailDto = {
    ...toNotificationDto(n),
    providerMessageId: n.providerMessageId,
    providerTemplate: n.providerTemplate,
    params: (n.params as { name: string; value: string }[] | null) ?? [],
    // Creation is not stored as an event (see insertNotifications); it is shown from createdAt.
    events: [
      { id: `${n.id}:created`, status: 'PENDING' as const, detail: n.triggeredBy ? `Created by ${n.triggeredBy.name}` : 'Created', createdAt: n.createdAt.toISOString() },
      ...n.events.map((e) => ({ id: e.id, status: e.status, detail: e.detail, createdAt: e.createdAt.toISOString() })),
    ],
  };
  res.json(body);
});

const NOT_SET_UP = 'is not set up for this gym yet';

/** Sends a failed message again (or one skipped because its channel was not set up then). */
messagingRouter.post('/notifications/:id/retry', requirePermission('notifications.send'), async (req, res) => {
  const ctx = opContext(req);
  const { db, auth } = tenantContext(req);
  const id = uuidSchema.parse(req.params.id);
  await inTransaction(db, async (tx) => {
    const n = await tx.notification.findFirst({ where: { id, ...visibilityWhere(ctx) } });
    if (!n) throw notFound('Message');
    const retryable = n.status === 'FAILED' || (n.status === 'SKIPPED' && (n.skipReason ?? '').endsWith(NOT_SET_UP));
    if (!retryable) throw conflict('Only failed messages can be sent again', 'NOT_RETRYABLE');
    await tx.notification.update({
      where: { id },
      data: { status: 'PENDING', lockedUntil: null, lastError: null, skipReason: null, failedAt: null, scheduledFor: new Date() },
    });
    await tx.notificationEvent.create({
      data: { tenantId: ctx.tenantId, notificationId: id, status: 'PENDING', detail: `Sent again by ${auth.user.name}` },
    });
    await audit(req, { action: 'notification.retried', entityType: 'Notification', entityId: id }, tx);
  });
  const queued = await enqueueDelivery([id]);
  res.json({ ok: true, queued });
});

// --------------------------------------------------------------------------------------- send

type Db = ReturnType<typeof tenantContext>['db'];

async function loadMembers(db: Db, ctx: OpContext, ids: string[]): Promise<MessageMember[]> {
  const visible = visibleBranchIds(ctx);
  return db.member.findMany({
    where: { id: { in: ids }, ...(visible && { homeBranchId: { in: visible } }) },
    select: messageMemberSelect,
  });
}

/** Each member's latest started membership (current, or the last one that ended). */
async function latestSubscriptions(db: Db, ctx: OpContext, memberIds: string[]) {
  const subs = await db.subscription.findMany({
    where: { memberId: { in: memberIds }, state: 'ACTIVE', startDate: { lte: new Date(`${ctx.today}T00:00:00Z`) } },
    select: { memberId: true, planName: true, startDate: true, effectiveEndDate: true, amountDue: true },
    orderBy: { effectiveEndDate: 'desc' },
  });
  const map = new Map<string, MessageSubscription>();
  for (const s of subs) if (!map.has(s.memberId)) map.set(s.memberId, s);
  return map;
}

async function resolveRecipients(db: Db, ctx: OpContext, recipients: z.infer<typeof sendMessageSchema>['recipients']) {
  if ('memberIds' in recipients) {
    const ids = [...new Set(recipients.memberIds)];
    const members = await loadMembers(db, ctx, ids);
    if (members.length !== ids.length) throw notFound('One or more members');
    const subs = await latestSubscriptions(db, ctx, ids);
    return members.map((m) => ({ member: m, sub: subs.get(m.id) ?? null }));
  }
  const where = subscriptionFilterWhere(ctx, recipients.subscriptionFilter, { branchId: recipients.branchId });
  const count = await db.subscription.count({ where });
  if (count > MAX_RECIPIENTS) {
    throw badRequest(`This filter matches ${count} memberships. Send to at most ${MAX_RECIPIENTS} at a time (pick a branch).`);
  }
  const subs = await db.subscription.findMany({
    where,
    select: { planName: true, startDate: true, effectiveEndDate: true, amountDue: true, member: { select: messageMemberSelect } },
    orderBy: { effectiveEndDate: 'asc' },
  });
  const seen = new Set<string>();
  return subs.flatMap(({ member, ...sub }) => {
    if (seen.has(member.id)) return [];
    seen.add(member.id);
    return [{ member, sub }];
  });
}

messagingRouter.post('/send', requirePermission('notifications.send'), async (req, res) => {
  const ctx = opContext(req);
  const { db } = tenantContext(req);
  const input = sendMessageSchema.parse(req.body);

  let content: MessageContent;
  if (input.templateId) {
    const t = await db.notificationTemplate.findUnique({ where: { id: input.templateId } });
    if (!t) throw badRequest('Choose a template', { templateId: ['Template not found'] });
    if (!t.isActive) throw badRequest('This template is turned off', { templateId: ['Turned off'] });
    const problems = templateProblems(`${t.subject}\n${t.body}`, 'MANUAL');
    if (problems.length) throw badRequest(`This template cannot be sent by hand: ${problems.join('; ')}`, { templateId: problems });
    content = contentFromTemplate(t);
    if (input.marketing) content.category = 'MARKETING';
  } else {
    // One-off text goes by email only: SMS and WhatsApp accept only provider-approved templates.
    content = {
      channel: 'EMAIL',
      category: input.marketing ? 'MARKETING' : 'TRANSACTIONAL',
      templateId: null,
      subject: input.subject ?? '',
      body: input.body ?? '',
      providerTemplate: '',
      language: 'en',
    };
  }

  const [tenant, targets] = await Promise.all([
    db.tenant.findUniqueOrThrow({ where: { id: ctx.tenantId }, select: messageTenantSelect }),
    resolveRecipients(db, ctx, input.recipients),
  ]);
  if (targets.length === 0) throw badRequest('No members match these recipients');
  const batch = randomUUID();
  const prepared = targets.map(({ member, sub }) =>
    prepareNotification(tenant, member, content, buildValues(tenant, member, ctx.today, sub), {
      dedupeKey: `manual:${batch}:${member.id}`,
      triggeredById: ctx.userId,
    }),
  );

  if (input.dryRun) {
    const skipped = new Map<string, number>();
    for (const p of prepared) if (p.skipReason) skipped.set(p.skipReason, (skipped.get(p.skipReason) ?? 0) + 1);
    const first = prepared.find((p) => p.status === 'PENDING') ?? prepared[0]!;
    const firstMember = targets.find((t) => t.member.id === first.memberId)!.member;
    const body: SendPreviewDto = {
      recipients: prepared.length,
      ready: prepared.filter((p) => p.status === 'PENDING').length,
      skipped: [...skipped].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
      sample: { member: firstMember.fullName, recipient: first.recipient, subject: first.subject, body: first.body },
    };
    res.json(body);
    return;
  }

  await idempotentWrite<SendResultDto>(req, res, 'POST /messaging/send', async (tx) => {
    const created = await insertNotifications(tx, ctx.tenantId, prepared);
    const ready = created.filter((n) => n.status === 'PENDING').map((n) => n.id);
    queueAfterCommit(req, ready);
    await audit(
      req,
      {
        action: 'messages.sent',
        entityType: 'Notification',
        metadata: {
          channel: content.channel,
          templateId: content.templateId,
          category: content.category,
          recipients: created.length,
          ready: ready.length,
        },
      },
      tx,
    );
    return {
      status: 201,
      body: { created: created.length, ready: ready.length, skipped: created.length - ready.length, queued: queueEnabled() },
    };
  });
});
