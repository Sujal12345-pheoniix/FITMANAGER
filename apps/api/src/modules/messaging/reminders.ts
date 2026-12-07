/**
 * Daily reminders. Once per gym per local day, after the gym's reminder hour, scheduled rules are
 * matched against memberships and members and written to the outbox. A ReminderRun row claims the
 * day, and dedupe keys make a repeated scan harmless, so a crash mid-scan is safe to re-run.
 */
import { addDays, type CalendarDate, type NotificationTrigger, SCHEDULED_TRIGGERS, todayIn } from '@fitmanager/shared';
import { type Prisma } from '@prisma/client';
import { logger } from '../../core/logger';
import { prisma } from '../../core/prisma';
import { tenantDb } from '../../core/tenant-db';
import { toDbDate } from '../../lib/db-values';
import {
  buildValues,
  contentFromTemplate,
  insertNotifications,
  type MessageTenant,
  messageMemberSelect,
  messageTenantSelect,
  type PreparedNotification,
  prepareNotification,
} from './outbox';

const BATCH = 500;
/** A run that started this long ago and never finished (worker crashed) may be taken over. */
const STALE_RUN_MS = 30 * 60 * 1000;

function localHour(tz: string, now: Date): number {
  const h = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(now);
  return Number(h);
}

const subscriptionForMessage = {
  id: true,
  planName: true,
  startDate: true,
  effectiveEndDate: true,
  amountDue: true,
  member: { select: messageMemberSelect },
} satisfies Prisma.SubscriptionSelect;

type Rule = Prisma.NotificationRuleGetPayload<{ include: { template: true } }>;
type Db = ReturnType<typeof tenantDb>;

/**
 * Subscriptions a scheduled rule matches today.
 *  - MEMBERSHIP_EXPIRY: the period ends on today − offset (−7 = a week before) and the member has
 *    not renewed (no other live membership ending later).
 *  - PAYMENT_DUE: the period started on today − offset and still has a balance.
 */
function subscriptionWhere(rule: Rule, today: CalendarDate): Prisma.SubscriptionWhereInput | null {
  const target = toDbDate(addDays(today, -rule.offsetDays));
  const member = { archivedAt: null };
  if (rule.trigger === 'MEMBERSHIP_EXPIRY') {
    return {
      state: 'ACTIVE',
      effectiveEndDate: target,
      startDate: { lte: toDbDate(today) },
      member: { ...member, subscriptions: { none: { state: 'ACTIVE', effectiveEndDate: { gt: target } } } },
    };
  }
  if (rule.trigger === 'PAYMENT_DUE') {
    return { state: 'ACTIVE', startDate: target, amountDue: { gt: 0 }, member };
  }
  return null;
}

async function scanSubscriptions(db: Db, tenant: MessageTenant, rule: Rule, today: CalendarDate, where: Prisma.SubscriptionWhereInput) {
  const content = contentFromTemplate(rule.template);
  const ids: string[] = [];
  let cursor: string | undefined;
  for (;;) {
    const subs = await db.subscription.findMany({
      where,
      select: subscriptionForMessage,
      orderBy: { id: 'asc' },
      take: BATCH,
      ...(cursor && { cursor: { id: cursor }, skip: 1 }),
    });
    if (subs.length === 0) break;
    const rows: PreparedNotification[] = subs.map((s) =>
      prepareNotification(tenant, s.member, content, buildValues(tenant, s.member, today, s), {
        // Keyed on the end date too: a freeze moves the end date and the reminder is due again.
        dedupeKey:
          rule.trigger === 'MEMBERSHIP_EXPIRY'
            ? `rule:${rule.id}:sub:${s.id}:end:${s.effectiveEndDate.toISOString().slice(0, 10)}`
            : `rule:${rule.id}:sub:${s.id}`,
        ruleId: rule.id,
      }),
    );
    const created = await insertNotifications(db, tenant.id, rows);
    ids.push(...created.filter((n) => n.status === 'PENDING').map((n) => n.id));
    cursor = subs[subs.length - 1]!.id;
    if (subs.length < BATCH) break;
  }
  return ids;
}

async function scanBirthdays(db: Db, tenant: MessageTenant, rule: Rule, today: CalendarDate) {
  const [year, month, day] = today.split('-').map(Number) as [number, number, number];
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  // 29 February birthdays are celebrated on 28 February in other years.
  const alsoLeapDay = !leap && month === 2 && day === 28;
  // Raw SQL is not tenant-scoped by tenantDb: the tenant filter is written out here.
  const matches = await prisma.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Member"
    WHERE "tenantId" = ${tenant.id}::uuid
      AND "archivedAt" IS NULL
      AND "dateOfBirth" IS NOT NULL
      AND (
        (EXTRACT(MONTH FROM "dateOfBirth") = ${month} AND EXTRACT(DAY FROM "dateOfBirth") = ${day})
        OR (${alsoLeapDay} AND EXTRACT(MONTH FROM "dateOfBirth") = 2 AND EXTRACT(DAY FROM "dateOfBirth") = 29)
      )
    ORDER BY id`;
  const content = contentFromTemplate(rule.template);
  const ids: string[] = [];
  for (let i = 0; i < matches.length; i += BATCH) {
    const members = await db.member.findMany({
      where: { id: { in: matches.slice(i, i + BATCH).map((m) => m.id) } },
      select: messageMemberSelect,
    });
    const rows = members.map((m) =>
      prepareNotification(tenant, m, content, buildValues(tenant, m, today), {
        dedupeKey: `rule:${rule.id}:member:${m.id}:${year}`,
        ruleId: rule.id,
      }),
    );
    const created = await insertNotifications(db, tenant.id, rows);
    ids.push(...created.filter((n) => n.status === 'PENDING').map((n) => n.id));
  }
  return ids;
}

/** Writes today's scheduled notifications for one gym. Returns the IDs ready to send. */
export async function runReminderScan(tenantId: string, today: CalendarDate): Promise<string[]> {
  const db = tenantDb(tenantId);
  const rules = await db.notificationRule.findMany({
    where: { isEnabled: true, trigger: { in: [...SCHEDULED_TRIGGERS] as NotificationTrigger[] }, template: { isActive: true } },
    include: { template: true },
    orderBy: { createdAt: 'asc' },
  });
  if (rules.length === 0) return [];
  const tenant = await db.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: messageTenantSelect });

  const ids: string[] = [];
  for (const rule of rules) {
    if (rule.trigger === 'BIRTHDAY') {
      ids.push(...(await scanBirthdays(db, tenant, rule, today)));
      continue;
    }
    const where = subscriptionWhere(rule, today);
    if (where) ids.push(...(await scanSubscriptions(db, tenant, rule, today, where)));
  }
  return ids;
}

/** Claims today's run for a gym. False if it already ran or another worker is running it. */
async function claimRun(tenantId: string, today: CalendarDate, now: Date): Promise<boolean> {
  const localDate = toDbDate(today);
  const inserted = await prisma.reminderRun.createMany({ data: [{ tenantId, localDate }], skipDuplicates: true });
  if (inserted.count === 1) return true;
  // Take over a run that failed or was abandoned.
  const retaken = await prisma.reminderRun.updateMany({
    where: {
      tenantId,
      localDate,
      finishedAt: null,
      OR: [{ error: { not: null } }, { startedAt: { lt: new Date(now.getTime() - STALE_RUN_MS) } }],
    },
    data: { error: null, startedAt: now },
  });
  return retaken.count === 1;
}

export interface ReminderTickResult {
  tenantId: string;
  created: number;
  error?: string;
}

/**
 * Runs due reminders for every gym whose local time is past its reminder hour and which has not
 * run today. `queue` hands the created notification IDs to the delivery queue.
 */
export async function runDueReminders(queue: (ids: string[]) => Promise<unknown>, now = new Date()): Promise<ReminderTickResult[]> {
  // Gyms without a scheduled automation are left out, so they do not use up the day: one set up
  // in the afternoon still gets today's reminders on the next tick.
  const tenants = await prisma.tenant.findMany({
    where: {
      status: 'ACTIVE',
      remindersEnabled: true,
      templates: { some: { isActive: true, rules: { some: { isEnabled: true, trigger: { in: [...SCHEDULED_TRIGGERS] } } } } },
    },
    select: { id: true, timezone: true, reminderHour: true },
  });
  const results: ReminderTickResult[] = [];
  for (const t of tenants) {
    if (localHour(t.timezone, now) < t.reminderHour) continue;
    const today = todayIn(t.timezone, now);
    if (!(await claimRun(t.id, today, now))) continue;
    const localDate = toDbDate(today);
    try {
      const ids = await runReminderScan(t.id, today);
      await prisma.reminderRun.update({
        where: { tenantId_localDate: { tenantId: t.id, localDate } },
        data: { created: ids.length, finishedAt: new Date() },
      });
      await queue(ids);
      results.push({ tenantId: t.id, created: ids.length });
    } catch (err) {
      const message = (err as Error).message.slice(0, 500);
      logger.error({ err, tenantId: t.id }, 'reminder scan failed');
      await prisma.reminderRun
        .update({ where: { tenantId_localDate: { tenantId: t.id, localDate } }, data: { error: message } })
        .catch(() => undefined);
      results.push({ tenantId: t.id, created: 0, error: message });
    }
  }
  return results;
}
