/**
 * Member queries. A member's status is derived (ADR-07) from their "current" subscription:
 * the live one covering today, otherwise the most recent one. The list query computes this
 * in SQL so it can filter and paginate; `pickCurrent` + `deriveMemberStatus` do the same in
 * TypeScript for a single member. Integration tests check that the two agree.
 */
import {
  type CalendarDate,
  daysLeft,
  deriveMemberStatus,
  type MemberDetailDto,
  type MemberListItemDto,
  type MemberListQuery,
  type MemberStatus,
  renewalStartDate,
  sumMoney,
} from '@fitmanager/shared';
import { Prisma, type Subscription } from '@prisma/client';
import { notFound } from '../../core/errors';
import type { TenantTx } from '../../core/idempotency';
import { fromDbDate, fromDbDateOrNull, likeEscape, moneyOut } from '../../lib/db-values';
import { subscriptionInclude, toSubscriptionDto } from '../billing/billing.dto';
import { assertMemberVisible, type OpContext, visibleBranchIds } from '../billing/billing.service';
import { appAccessFor } from '../portal/app-access';

interface MemberRow {
  id: string;
  memberCode: string;
  fullName: string;
  phone: string;
  email: string | null;
  homeBranchId: string;
  joinedOn: Date;
  archivedAt: Date | null;
  subId: string | null;
  planName: string | null;
  startDate: Date | null;
  effectiveEndDate: Date | null;
  subDue: Prisma.Decimal | null;
  totalDue: Prisma.Decimal | string | null;
  status: MemberStatus;
}

const SORTS: Record<MemberListQuery['sort'], Prisma.Sql> = {
  joined_desc: Prisma.sql`x."joinedOn" DESC, x."createdAt" DESC`,
  joined_asc: Prisma.sql`x."joinedOn" ASC, x."createdAt" ASC`,
  expiry_asc: Prisma.sql`x."effectiveEndDate" ASC NULLS LAST, x."fullName" ASC`,
  expiry_desc: Prisma.sql`x."effectiveEndDate" DESC NULLS LAST, x."fullName" ASC`,
  name_asc: Prisma.sql`lower(x."fullName") ASC, x."createdAt" ASC`,
};

export type MemberFilters = Partial<Pick<MemberListQuery, 'q' | 'status' | 'planId' | 'branchId' | 'archived'>>;

function memberSelect(ctx: OpContext, f: MemberFilters): Prisma.Sql {
  const today = Prisma.sql`${ctx.today}::date`;
  const soon = ctx.expiringSoonDays;
  const where: Prisma.Sql[] = [Prisma.sql`m."tenantId" = ${ctx.tenantId}::uuid`];
  where.push(f.archived === 'true' ? Prisma.sql`m."archivedAt" IS NOT NULL` : Prisma.sql`m."archivedAt" IS NULL`);
  const visible = visibleBranchIds(ctx);
  if (visible) where.push(Prisma.sql`m."homeBranchId" = ANY(${visible}::uuid[])`);
  if (f.branchId) where.push(Prisma.sql`m."homeBranchId" = ${f.branchId}::uuid`);
  if (f.planId) where.push(Prisma.sql`c."planId" = ${f.planId}::uuid`);
  if (f.q) {
    const text = likeEscape(f.q);
    const digits = f.q.replace(/\D/g, '');
    const parts = [
      Prisma.sql`m."fullName" ILIKE ${`%${text}%`}`,
      Prisma.sql`m."memberCode" ILIKE ${`${text}%`}`,
      Prisma.sql`m."email" ILIKE ${`%${text}%`}`,
    ];
    if (digits.length >= 3) parts.push(Prisma.sql`m."phone" LIKE ${`%${digits}%`}`);
    where.push(Prisma.sql`(${Prisma.join(parts, ' OR ')})`);
  }

  // Mirrors deriveMemberStatus() in packages/shared/src/status.ts.
  return Prisma.sql`
    SELECT m."id", m."memberCode", m."fullName", m."phone", m."email", m."homeBranchId",
           m."joinedOn", m."createdAt", m."archivedAt",
           c."id" AS "subId", c."planName", c."startDate", c."effectiveEndDate", c."amountDue" AS "subDue",
           COALESCE(d."totalDue", 0) AS "totalDue",
           CASE
             WHEN m."suspendedAt" IS NOT NULL THEN 'SUSPENDED'
             WHEN c."id" IS NULL THEN 'NO_MEMBERSHIP'
             WHEN c."state" = 'CANCELLED' THEN 'CANCELLED'
             WHEN c."frozenFrom" IS NOT NULL AND c."frozenFrom" <= ${today} AND ${today} <= c."frozenUntil" THEN 'FROZEN'
             WHEN c."effectiveEndDate" < ${today} THEN 'EXPIRED'
             WHEN c."amountPaid" = 0 AND c."finalAmount" > 0 THEN 'PENDING_PAYMENT'
             WHEN c."startDate" > ${today} THEN 'UPCOMING'
             WHEN c."effectiveEndDate" - ${today} <= ${soon} THEN 'EXPIRING_SOON'
             ELSE 'ACTIVE'
           END AS "status"
    FROM "Member" m
    LEFT JOIN LATERAL (
      SELECT s.* FROM "Subscription" s
      WHERE s."tenantId" = m."tenantId" AND s."memberId" = m."id"
      ORDER BY (s."state" = 'ACTIVE' AND s."startDate" <= ${today} AND s."effectiveEndDate" >= ${today}) DESC,
               s."startDate" DESC, s."createdAt" DESC
      LIMIT 1
    ) c ON true
    LEFT JOIN LATERAL (
      SELECT SUM(s2."amountDue") AS "totalDue" FROM "Subscription" s2
      WHERE s2."tenantId" = m."tenantId" AND s2."memberId" = m."id"
    ) d ON true
    WHERE ${Prisma.join(where, ' AND ')}`;
}

function toListItem(r: MemberRow, today: CalendarDate): MemberListItemDto {
  const end = fromDbDateOrNull(r.effectiveEndDate);
  return {
    id: r.id,
    memberCode: r.memberCode,
    fullName: r.fullName,
    phone: r.phone,
    email: r.email,
    homeBranchId: r.homeBranchId,
    joinedOn: fromDbDate(r.joinedOn),
    status: r.status,
    archived: r.archivedAt !== null,
    current:
      r.subId && r.startDate && end
        ? {
            subscriptionId: r.subId,
            planName: r.planName ?? '',
            startDate: fromDbDate(r.startDate),
            effectiveEndDate: end,
            daysLeft: daysLeft(end, today),
            amountDue: moneyOut(r.subDue),
          }
        : null,
    totalDue: moneyOut(r.totalDue),
  };
}

export async function listMembers(
  tx: TenantTx,
  ctx: OpContext,
  query: MemberFilters & { page: number; pageSize: number; sort: MemberListQuery['sort'] },
) {
  const inner = memberSelect(ctx, query);
  const statusWhere = query.status ? Prisma.sql`WHERE x."status" = ${query.status}` : Prisma.empty;
  const [rows, count] = await Promise.all([
    tx.$queryRaw<MemberRow[]>`
      SELECT x.* FROM (${inner}) x ${statusWhere}
      ORDER BY ${SORTS[query.sort]}
      LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`,
    tx.$queryRaw<{ total: bigint }[]>`SELECT COUNT(*) AS total FROM (${inner}) x ${statusWhere}`,
  ]);
  return {
    items: rows.map((r) => toListItem(r, ctx.today)),
    page: query.page,
    pageSize: query.pageSize,
    total: Number(count[0]?.total ?? 0),
  };
}

/** Members grouped by derived status (for the dashboard). */
export async function countMembersByStatus(tx: TenantTx, ctx: OpContext, branchId?: string) {
  const inner = memberSelect(ctx, { branchId });
  const rows = await tx.$queryRaw<{ status: MemberStatus; n: bigint }[]>`
    SELECT x."status", COUNT(*) AS n FROM (${inner}) x GROUP BY x."status"`;
  return new Map(rows.map((r) => [r.status, Number(r.n)]));
}

export async function recentMembers(tx: TenantTx, ctx: OpContext, limit: number, branchId?: string) {
  const inner = memberSelect(ctx, { branchId });
  const rows = await tx.$queryRaw<MemberRow[]>`
    SELECT x.* FROM (${inner}) x ORDER BY x."joinedOn" DESC, x."createdAt" DESC LIMIT ${limit}`;
  return rows.map((r) => toListItem(r, ctx.today));
}

/** TypeScript twin of the SQL "current subscription" choice. */
export function pickCurrent<T extends Pick<Subscription, 'state' | 'startDate' | 'effectiveEndDate' | 'createdAt'>>(
  subs: T[],
  today: CalendarDate,
): T | null {
  const covers = (s: T) =>
    s.state === 'ACTIVE' && fromDbDate(s.startDate) <= today && fromDbDate(s.effectiveEndDate) >= today;
  const sorted = [...subs].sort(
    (a, b) =>
      Number(covers(b)) - Number(covers(a)) ||
      b.startDate.getTime() - a.startDate.getTime() ||
      b.createdAt.getTime() - a.createdAt.getTime(),
  );
  return sorted[0] ?? null;
}

export async function getMemberDetail(tx: TenantTx, ctx: OpContext, id: string): Promise<MemberDetailDto> {
  const member = await tx.member.findUnique({ where: { id } });
  if (!member) throw notFound('Member');
  assertMemberVisible(ctx, member);
  const subs = await tx.subscription.findMany({
    where: { memberId: id },
    include: subscriptionInclude,
    orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }],
  });
  const current = pickCurrent(subs, ctx.today);
  const currentEnd = current ? fromDbDate(current.effectiveEndDate) : null;
  const live = subs.filter((s) => s.state === 'ACTIVE');
  const latestEnd = live.reduce<CalendarDate | null>((acc, s) => {
    const e = fromDbDate(s.effectiveEndDate);
    return acc === null || e > acc ? e : acc;
  }, null);

  const status = deriveMemberStatus(
    {
      suspended: member.suspendedAt !== null,
      current: current
        ? {
            state: current.state,
            startDate: fromDbDate(current.startDate),
            endDate: fromDbDate(current.effectiveEndDate),
            frozenFrom: fromDbDateOrNull(current.frozenFrom),
            frozenUntil: fromDbDateOrNull(current.frozenUntil),
            finalAmount: moneyOut(current.finalAmount),
            amountPaid: moneyOut(current.amountPaid),
          }
        : null,
    },
    ctx.today,
    ctx.expiringSoonDays,
  );

  return {
    id: member.id,
    memberCode: member.memberCode,
    fullName: member.fullName,
    phone: member.phone,
    email: member.email,
    homeBranchId: member.homeBranchId,
    joinedOn: fromDbDate(member.joinedOn),
    status,
    archived: member.archivedAt !== null,
    current:
      current && currentEnd
        ? {
            subscriptionId: current.id,
            planName: current.planName,
            startDate: fromDbDate(current.startDate),
            effectiveEndDate: currentEnd,
            daysLeft: daysLeft(currentEnd, ctx.today),
            amountDue: moneyOut(current.amountDue),
          }
        : null,
    totalDue: sumMoney(subs.map((s) => moneyOut(s.amountDue))),
    dateOfBirth: fromDbDateOrNull(member.dateOfBirth),
    gender: member.gender,
    address: member.address,
    emergencyContactName: member.emergencyContactName,
    emergencyContactPhone: member.emergencyContactPhone,
    notes: member.notes,
    suspended: member.suspendedAt !== null,
    suspendedReason: member.suspendedReason,
    archivedAt: member.archivedAt?.toISOString() ?? null,
    archivedReason: member.archivedReason,
    createdAt: member.createdAt.toISOString(),
    subscriptions: subs.map((s) => toSubscriptionDto(s, ctx.today, ctx.expiringSoonDays)),
    nextRenewalStart: renewalStartDate(latestEnd, ctx.today),
    communication: {
      email: member.emailOptOutAt === null,
      sms: member.smsOptOutAt === null,
      whatsapp: member.whatsappOptOutAt === null,
      marketing: member.marketingOptIn,
    },
    appAccess: ctx.auth.permissions.has('members.write') ? await appAccessFor(tx, member) : null,
  };
}
