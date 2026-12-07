/**
 * Owner dashboard. Every figure is computed from database records at request time.
 *  - finance.view  → money totals (collected, outstanding, monthly collections)
 *  - payments.read → recent payments and members with overdue balances
 */
import {
  type CalendarDate,
  dateRangeQuerySchema,
  diffCalendarDays,
  startOfDayIn,
  startOfMonth,
  subtractMoney,
  toCalendarDate,
  type DashboardDto,
} from '@fitmanager/shared';
import { Prisma } from '@prisma/client';
import { Router } from 'express';
import { canAccessBranch, requirePermission, tenantContext } from '../../core/auth';
import { badRequest, forbidden } from '../../core/errors';
import type { TenantDb } from '../../core/tenant-db';
import { moneyOut, toDbDate } from '../../lib/db-values';
import { paymentInclude, subscriptionInclude, toPaymentDto, toSubscriptionDto } from '../billing/billing.dto';
import { opContext, type OpContext, visibleBranchIds } from '../billing/billing.service';
import { countMembersByStatus, recentMembers } from '../members/members.service';
import { instantRange, paymentWhere } from '../payments/payments.routes';
import { subscriptionFilterWhere } from '../subscriptions/subscriptions.routes';

export const dashboardRouter = Router();

const MONTHS = 6;
const LIST = 8;
const MAX_RANGE_DAYS = 366 * 2;

/** The last `n` months ending with the month of `to`, as 'YYYY-MM'. */
function lastMonths(to: CalendarDate, n: number): string[] {
  const [y, m] = to.split('-').map(Number) as [number, number];
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(y, m - 1 - (n - 1 - i), 1)).toISOString().slice(0, 7));
}

function nextMonthStart(month: string): CalendarDate {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return toCalendarDate(new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10));
}

/** SQL condition limiting member alias `m` to the visible (and optionally chosen) branches. */
function memberScopeSql(ctx: OpContext, branchId?: string): Prisma.Sql {
  const parts: Prisma.Sql[] = [Prisma.sql`m."tenantId" = ${ctx.tenantId}::uuid`];
  const visible = visibleBranchIds(ctx);
  if (visible) parts.push(Prisma.sql`m."homeBranchId" = ANY(${visible}::uuid[])`);
  if (branchId) parts.push(Prisma.sql`m."homeBranchId" = ${branchId}::uuid`);
  return Prisma.join(parts, ' AND ');
}

/** Attendance and expense figures, each only for users allowed to see them. */
async function operationsKpis(db: TenantDb, ctx: OpContext, from: CalendarDate, to: CalendarDate, branchId?: string) {
  const visible = visibleBranchIds(ctx);
  const branch = branchId ? { branchId } : visible ? { branchId: { in: visible } } : {};
  const perms = ctx.auth.permissions;
  const attendance = perms.has('attendance.read');
  const money = perms.has('expenses.read') && perms.has('finance.view');
  const staleBefore = new Date(Date.now() - ctx.auth.tenant.autoCheckoutHours * 3_600_000);
  const [today, present, spent] = await Promise.all([
    attendance ? db.checkIn.count({ where: { ...branch, localDate: toDbDate(ctx.today) } }) : null,
    attendance ? db.checkIn.count({ where: { ...branch, checkOutAt: null, checkInAt: { gte: staleBefore } } }) : null,
    money
      ? db.expense.aggregate({ where: { ...branch, voidedAt: null, expenseDate: { gte: toDbDate(from), lte: toDbDate(to) } }, _sum: { amount: true } })
      : null,
  ]);
  return { checkInsToday: today, presentNow: present, expenses: spent ? moneyOut(spent._sum.amount ?? 0) : null };
}

dashboardRouter.get('/', requirePermission('dashboard.view'), async (req, res) => {
  const ctx = opContext(req);
  const { db } = tenantContext(req);
  const q = dateRangeQuerySchema.parse(req.query);
  const to = q.to ?? ctx.today;
  const from = q.from ?? startOfMonth(to);
  if (from > to) throw badRequest('The start date is after the end date', { from: ['After the end date'] });
  if (diffCalendarDays(to, from) > MAX_RANGE_DAYS) throw badRequest('Choose a range of at most two years');
  if (q.branchId && !canAccessBranch(ctx.auth, q.branchId)) throw forbidden('You cannot view this branch');

  const tz = ctx.auth.tenant.timezone;
  const branchId = q.branchId;
  const canFinance = ctx.auth.permissions.has('finance.view');
  const canPayments = ctx.auth.permissions.has('payments.read');
  const today = toDbDate(ctx.today);
  const memberScope = memberScopeSql(ctx, branchId);
  const visible = visibleBranchIds(ctx);
  const memberWhere: Prisma.MemberWhereInput = {
    ...(visible && { homeBranchId: { in: visible } }),
    ...(branchId && { AND: [{ homeBranchId: branchId }] }),
  };
  const subMember = (w: Prisma.SubscriptionWhereInput): Prisma.SubscriptionWhereInput => ({
    AND: [w, { member: memberWhere }],
  });

  const months = lastMonths(to, MONTHS);
  const monthsFrom = startOfDayIn(`${months[0]}-01` as CalendarDate, tz);
  const monthsTo = startOfDayIn(nextMonthStart(months[MONTHS - 1]!), tz);
  const renewalEnd = to < ctx.today ? to : ctx.today;

  const [
    byStatus,
    activeMembers,
    expiringIn7,
    expiringIn30,
    newMembers,
    registrations,
    planRows,
    renewal,
    expiringToday,
    upcoming,
    members,
  ] = await Promise.all([
    countMembersByStatus(db, ctx, branchId),
    // Members whose membership runs today (paid or not, frozen or not): the same set as the
    // Memberships "Active" filter the tile links to. The exclusion constraint allows one live
    // subscription per member per day, so counting subscriptions counts members.
    db.subscription.count({ where: subscriptionFilterWhere(ctx, 'active', { branchId }) }),
    db.subscription.count({ where: subscriptionFilterWhere(ctx, 'expiring_7', { branchId }) }),
    db.subscription.count({ where: subscriptionFilterWhere(ctx, 'expiring_30', { branchId }) }),
    db.member.count({ where: { ...memberWhere, joinedOn: { gte: toDbDate(from), lte: toDbDate(to) } } }),
    db.$queryRaw<{ month: string; n: bigint }[]>`
      SELECT to_char(m."joinedOn", 'YYYY-MM') AS month, COUNT(*) AS n FROM "Member" m
      WHERE ${memberScope} AND m."joinedOn" >= ${`${months[0]}-01`}::date
        AND m."joinedOn" < ${nextMonthStart(months[MONTHS - 1]!)}::date
      GROUP BY 1`,
    db.subscription.groupBy({
      by: ['planName'],
      where: subMember({
        state: 'ACTIVE',
        startDate: { lte: today },
        effectiveEndDate: { gte: today },
        member: { archivedAt: null },
      }),
      _count: { _all: true },
      orderBy: { _count: { planName: 'desc' } },
    }),
    db.$queryRaw<{ due: bigint; done: bigint }[]>`
      SELECT COUNT(*) AS due,
             COUNT(*) FILTER (WHERE EXISTS (
               SELECT 1 FROM "Subscription" n
               WHERE n."tenantId" = s."tenantId" AND n."previousSubscriptionId" = s."id" AND n."state" = 'ACTIVE'
             )) AS done
      FROM "Subscription" s
      JOIN "Member" m ON m."tenantId" = s."tenantId" AND m."id" = s."memberId"
      WHERE ${memberScope} AND s."state" = 'ACTIVE'
        AND s."effectiveEndDate" >= ${from}::date AND s."effectiveEndDate" <= ${renewalEnd}::date`,
    db.subscription.findMany({
      where: subscriptionFilterWhere(ctx, 'expiring_today', { branchId }),
      include: subscriptionInclude,
      orderBy: { createdAt: 'asc' },
      take: LIST,
    }),
    db.subscription.findMany({
      where: {
        AND: [subscriptionFilterWhere(ctx, 'expiring_30', { branchId }), { effectiveEndDate: { gt: today } }],
      },
      include: subscriptionInclude,
      orderBy: { effectiveEndDate: 'asc' },
      take: LIST,
    }),
    recentMembers(db, ctx, LIST, branchId),
  ]);

  // Money: only for roles that may see it.
  let collected: string | null = null;
  let outstanding: string | null = null;
  let collectionsByMonth: DashboardDto['collectionsByMonth'] = [];
  if (canFinance) {
    const payScope = paymentWhere(ctx, { branchId });
    const [paid, refunded, due, paidByMonth, refundedByMonth] = await Promise.all([
      db.payment.aggregate({
        where: { AND: [payScope, { paidAt: instantRange(tz, from, to) }] },
        _sum: { amount: true },
      }),
      db.refund.aggregate({
        where: { createdAt: instantRange(tz, from, to), payment: payScope },
        _sum: { amount: true },
      }),
      db.subscription.aggregate({ where: subMember({ amountDue: { gt: 0 } }), _sum: { amountDue: true } }),
      db.$queryRaw<{ month: string; amount: Prisma.Decimal }[]>`
        SELECT to_char(p."paidAt" AT TIME ZONE ${tz}, 'YYYY-MM') AS month, SUM(p."amount") AS amount
        FROM "Payment" p JOIN "Member" m ON m."tenantId" = p."tenantId" AND m."id" = p."memberId"
        WHERE ${memberScope} AND p."paidAt" >= ${monthsFrom} AND p."paidAt" < ${monthsTo}
          ${branchId ? Prisma.sql`AND p."branchId" = ${branchId}::uuid` : Prisma.empty}
        GROUP BY 1`,
      db.$queryRaw<{ month: string; amount: Prisma.Decimal }[]>`
        SELECT to_char(r."createdAt" AT TIME ZONE ${tz}, 'YYYY-MM') AS month, SUM(r."amount") AS amount
        FROM "Refund" r
        JOIN "Payment" p ON p."tenantId" = r."tenantId" AND p."id" = r."paymentId"
        JOIN "Member" m ON m."tenantId" = p."tenantId" AND m."id" = p."memberId"
        WHERE ${memberScope} AND r."createdAt" >= ${monthsFrom} AND r."createdAt" < ${monthsTo}
          ${branchId ? Prisma.sql`AND p."branchId" = ${branchId}::uuid` : Prisma.empty}
        GROUP BY 1`,
    ]);
    collected = subtractMoney(moneyOut(paid._sum.amount), moneyOut(refunded._sum.amount));
    outstanding = moneyOut(due._sum.amountDue);
    const paidMap = new Map(paidByMonth.map((r) => [r.month, moneyOut(r.amount)]));
    const refundMap = new Map(refundedByMonth.map((r) => [r.month, moneyOut(r.amount)]));
    collectionsByMonth = months.map((month) => ({
      month,
      amount: subtractMoney(paidMap.get(month) ?? '0', refundMap.get(month) ?? '0'),
    }));
  }

  let recentPayments: DashboardDto['recentPayments'] = [];
  let overdue: DashboardDto['overdue'] = [];
  if (canPayments) {
    const [payments, overdueSubs] = await Promise.all([
      db.payment.findMany({
        where: paymentWhere(ctx, { branchId }),
        include: paymentInclude,
        orderBy: [{ paidAt: 'desc' }, { createdAt: 'desc' }],
        take: LIST,
      }),
      db.subscription.findMany({
        where: subMember({ amountDue: { gt: 0 }, startDate: { lte: today }, member: { archivedAt: null } }),
        include: subscriptionInclude,
        orderBy: [{ amountDue: 'desc' }, { startDate: 'asc' }],
        take: LIST,
      }),
    ]);
    recentPayments = payments.map(toPaymentDto);
    overdue = overdueSubs.map((s) => toSubscriptionDto(s, ctx.today, ctx.expiringSoonDays));
  }

  const totalMembers = [...byStatus.values()].reduce((a, b) => a + b, 0);
  const regMap = new Map(registrations.map((r) => [r.month, Number(r.n)]));
  const renewalsDue = Number(renewal[0]?.due ?? 0);
  const renewalsDone = Number(renewal[0]?.done ?? 0);
  const sub = (s: Parameters<typeof toSubscriptionDto>[0]) => toSubscriptionDto(s, ctx.today, ctx.expiringSoonDays);

  const ops = await operationsKpis(db, ctx, from, to, q.branchId);
  const body: DashboardDto = {
    today: ctx.today,
    canViewFinance: canFinance,
    range: { from, to },
    kpis: {
      totalMembers,
      activeMembers,
      expiredMembers: byStatus.get('EXPIRED') ?? 0,
      expiringIn7,
      expiringIn30,
      newMembers,
      collected,
      outstanding,
      renewalRate: renewalsDue > 0 ? Math.round((renewalsDone / renewalsDue) * 1000) / 10 : null,
      renewalsDue,
      renewalsDone,
      ...ops,
    },
    collectionsByMonth,
    registrationsByMonth: months.map((month) => ({ month, count: regMap.get(month) ?? 0 })),
    planDistribution: planRows.map((r) => ({ planName: r.planName, count: r._count._all })),
    expiringToday: expiringToday.map(sub),
    upcomingRenewals: upcoming.map(sub),
    overdue,
    recentPayments,
    recentMembers: members,
  };
  res.json(body);
});

