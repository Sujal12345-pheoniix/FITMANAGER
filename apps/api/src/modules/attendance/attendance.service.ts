/**
 * Attendance (ADR-11): check-in with a server-side eligibility check, check-out, the visits left
 * open, and the numbers behind "present now" and peak hours.
 */
import {
  addDays,
  type AttendanceListDto,
  type AttendanceListQuery,
  type AttendanceStatsDto,
  type CalendarDate,
  checkEligibility,
  type CheckInCandidateDto,
  type CheckInDto,
  type CheckInInput,
  type CheckInMemberDto,
  type CheckInResultDto,
  diffCalendarDays,
  type EligibilityDto,
  type MemberAttendanceDto,
  type MemberCardDto,
  type PresentNowDto,
  startOfMonth,
} from '@fitmanager/shared';
import { Prisma } from '@prisma/client';
import { audit } from '../../core/audit';
import { canAccessBranch } from '../../core/auth';
import { AppError, badRequest, conflict, forbidden, notFound } from '../../core/errors';
import type { TenantTx } from '../../core/idempotency';
import { prisma } from '../../core/prisma';
import type { TenantDb } from '../../core/tenant-db';
import { fromDbDate, fromDbDateOrNull, moneyOut, toDbDate } from '../../lib/db-values';
import { assertMemberVisible, type OpContext, visibleBranchIds } from '../billing/billing.service';
import { cardToken, qrSvg, verifyCardToken } from './card';

type Db = TenantDb | TenantTx;

const HOUR_MS = 3_600_000;

/** Visits opened before this are treated as over (the worker closes them). */
function staleBefore(ctx: OpContext, now = new Date()): Date {
  return new Date(now.getTime() - ctx.auth.tenant.autoCheckoutHours * HOUR_MS);
}

function timeOfDay(ctx: OpContext, d: Date): string {
  return new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: ctx.auth.tenant.timezone }).format(d);
}

// ------------------------------------------------------------------------------ mapping

const memberForDesk = {
  id: true,
  memberCode: true,
  fullName: true,
  phone: true,
  homeBranch: { select: { name: true } },
} satisfies Prisma.MemberSelect;

function toDeskMember(m: Prisma.MemberGetPayload<{ select: typeof memberForDesk }>): CheckInMemberDto {
  return {
    id: m.id,
    memberCode: m.memberCode,
    fullName: m.fullName,
    phoneLast4: m.phone.slice(-4),
    homeBranchName: m.homeBranch.name,
  };
}

const checkInInclude = {
  member: { select: memberForDesk },
  branch: { select: { id: true, name: true } },
  subscription: { select: { planName: true } },
  recordedBy: { select: { name: true } },
} satisfies Prisma.CheckInInclude;
type CheckInRow = Prisma.CheckInGetPayload<{ include: typeof checkInInclude }>;

export function toCheckInDto(c: CheckInRow): CheckInDto {
  return {
    id: c.id,
    member: toDeskMember(c.member),
    branch: c.branch,
    checkInAt: c.checkInAt.toISOString(),
    checkOutAt: c.checkOutAt?.toISOString() ?? null,
    checkOutSource: c.checkOutSource,
    durationMinutes: c.checkOutAt ? Math.round((c.checkOutAt.getTime() - c.checkInAt.getTime()) / 60_000) : null,
    method: c.method,
    planName: c.subscription?.planName ?? null,
    overrideReason: c.overrideReason,
    overriddenProblem: c.overriddenProblem,
    recordedBy: c.recordedBy?.name ?? null,
  };
}

// ------------------------------------------------------------------------------ eligibility

const memberForCheckIn = {
  ...memberForDesk,
  archivedAt: true,
  suspendedAt: true,
  suspendedReason: true,
  cardVersion: true,
  subscriptions: {
    orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }],
    take: 12,
    select: {
      id: true,
      planName: true,
      state: true,
      startDate: true,
      effectiveEndDate: true,
      frozenFrom: true,
      frozenUntil: true,
      amountDue: true,
      plan: { select: { branches: { select: { branchId: true } } } },
    },
  },
} satisfies Prisma.MemberSelect;
type CheckInMember = Prisma.MemberGetPayload<{ select: typeof memberForCheckIn }>;

function eligibilityOf(
  ctx: OpContext,
  member: CheckInMember,
  branch: { id: string; name: string },
  openVisit: EligibilityDto['openVisit'],
): EligibilityDto {
  const result = checkEligibility({
    archived: member.archivedAt !== null,
    suspended: member.suspendedAt !== null,
    suspendedReason: member.suspendedReason,
    branchId: branch.id,
    branchName: branch.name,
    today: ctx.today,
    subscriptions: member.subscriptions.map((s) => ({
      id: s.id,
      planName: s.planName,
      state: s.state,
      startDate: fromDbDate(s.startDate),
      endDate: fromDbDate(s.effectiveEndDate),
      frozenFrom: fromDbDateOrNull(s.frozenFrom),
      frozenUntil: fromDbDateOrNull(s.frozenUntil),
      branchIds: s.plan.branches.map((b) => b.branchId),
      amountDue: moneyOut(s.amountDue),
    })),
  });
  return { ...result, openVisit };
}

async function openVisits(db: Db, ctx: OpContext, memberIds: string[]) {
  if (memberIds.length === 0) return new Map<string, EligibilityDto['openVisit']>();
  const rows = await db.checkIn.findMany({
    where: { memberId: { in: memberIds }, checkOutAt: null, checkInAt: { gte: staleBefore(ctx) } },
    select: { id: true, memberId: true, checkInAt: true, branch: { select: { name: true } } },
  });
  return new Map(rows.map((r) => [r.memberId, { id: r.id, branchName: r.branch.name, checkInAt: r.checkInAt.toISOString() }]));
}

/** The branch must be one the user works at. */
async function deskBranch(db: Db, ctx: OpContext, branchId: string) {
  if (!canAccessBranch(ctx.auth, branchId)) throw forbidden('You do not work at this branch');
  const branch = await db.branch.findUnique({ where: { id: branchId }, select: { id: true, name: true, isActive: true } });
  if (!branch?.isActive) throw notFound('Branch');
  return { id: branch.id, name: branch.name };
}

/** Finds the member from an ID or a scanned card. A replaced card is refused. */
async function resolveMember(db: Db, ctx: OpContext, input: { memberId?: string; cardToken?: string }) {
  if (input.cardToken) {
    const card = verifyCardToken(ctx.tenantId, input.cardToken);
    if (!card.ok) {
      if (card.reason === 'EXPIRED') {
        throw new AppError(422, 'CODE_EXPIRED', 'This app code has expired. Ask the member to open their card again.');
      }
      throw badRequest(card.reason === 'UNREADABLE' ? 'This is not a FitManager check-in card' : 'This card is not valid at this gym');
    }
    const member = await db.member.findUnique({ where: { id: card.memberId }, select: memberForCheckIn });
    if (!member) throw badRequest('This card is not valid at this gym');
    if (member.cardVersion !== card.version) {
      throw new AppError(
        422,
        'CARD_REPLACED',
        card.kind === 'app'
          ? `This code belongs to a replaced card. Ask ${member.fullName} to reopen the app.`
          : `This card was replaced. Ask ${member.fullName} for the new card.`,
      );
    }
    return { member, method: 'QR' as const };
  }
  const member = await db.member.findUnique({ where: { id: input.memberId! }, select: memberForCheckIn });
  if (!member) throw notFound('Member');
  return { member, method: 'MANUAL' as const };
}

export async function eligibility(db: Db, ctx: OpContext, input: { branchId: string; memberId?: string; cardToken?: string }) {
  if (!input.memberId && !input.cardToken) throw badRequest('Give a member or a scanned card');
  const branch = await deskBranch(db, ctx, input.branchId);
  const { member } = await resolveMember(db, ctx, input);
  const open = await openVisits(db, ctx, [member.id]);
  return { member: toDeskMember(member), eligibility: eligibilityOf(ctx, member, branch, open.get(member.id) ?? null) };
}

/** Members matching a name, phone or member ID, each with whether they may enter now. */
export async function searchForDesk(db: Db, ctx: OpContext, q: string, branchId: string): Promise<CheckInCandidateDto[]> {
  const branch = await deskBranch(db, ctx, branchId);
  const digits = q.replace(/\D/g, '');
  const or: Prisma.MemberWhereInput[] = [
    { fullName: { contains: q, mode: 'insensitive' } },
    { memberCode: { equals: q.toUpperCase() } },
  ];
  if (digits.length >= 3) or.push({ phone: { contains: digits } });
  // Any branch: a member may train wherever their plan allows. Only desk fields are returned.
  const members = await db.member.findMany({
    where: { archivedAt: null, OR: or },
    select: memberForCheckIn,
    orderBy: { fullName: 'asc' },
    take: 8,
  });
  const open = await openVisits(
    db,
    ctx,
    members.map((m) => m.id),
  );
  return members.map((m) => ({ ...toDeskMember(m), eligibility: eligibilityOf(ctx, m, branch, open.get(m.id) ?? null) }));
}

// ------------------------------------------------------------------------------ check-in / out

/** Closes this member's visit left open past the auto check-out window. */
async function closeStaleVisitOf(tx: TenantTx, ctx: OpContext, memberId: string) {
  await tx.$executeRaw`
    UPDATE "CheckIn"
    SET "checkOutAt" = "checkInAt" + make_interval(hours => ${ctx.auth.tenant.autoCheckoutHours}::int),
        "checkOutSource" = 'AUTO'
    WHERE "tenantId" = ${ctx.tenantId}::uuid AND "memberId" = ${memberId}::uuid
      AND "checkOutAt" IS NULL AND "checkInAt" < ${staleBefore(ctx)}`;
}

export async function checkIn(tx: TenantTx, ctx: OpContext, input: CheckInInput): Promise<CheckInResultDto> {
  const branch = await deskBranch(tx, ctx, input.branchId);
  const { member, method } = await resolveMember(tx, ctx, input);

  await closeStaleVisitOf(tx, ctx, member.id);
  const open = (await openVisits(tx, ctx, [member.id])).get(member.id) ?? null;
  const elig = eligibilityOf(ctx, member, branch, open);
  if (open) {
    throw conflict(
      `${member.fullName} is already checked in at ${open.branchName} since ${timeOfDay(ctx, new Date(open.checkInAt))}`,
      'ALREADY_CHECKED_IN',
    );
  }

  const overriding = !elig.eligible;
  if (overriding) {
    if (!input.overrideReason) throw new AppError(422, 'NOT_ELIGIBLE', elig.message);
    if (!ctx.auth.permissions.has('attendance.override')) {
      throw forbidden(`${elig.message}. Only a manager can let this member in.`);
    }
  }

  const created = await tx.checkIn.create({
    data: {
      tenantId: ctx.tenantId,
      branchId: branch.id,
      memberId: member.id,
      subscriptionId: elig.subscription?.id ?? null,
      localDate: toDbDate(ctx.today),
      method,
      overrideReason: overriding ? input.overrideReason! : null,
      overriddenProblem: overriding ? elig.message : null,
      recordedById: ctx.userId,
    },
    include: checkInInclude,
  });
  if (overriding) {
    await audit(
      ctx.req,
      {
        action: 'attendance.override',
        entityType: 'CheckIn',
        entityId: created.id,
        metadata: { memberId: member.id, branchId: branch.id, problem: elig.message, reason: input.overrideReason! },
      },
      tx,
    );
  }
  return { checkIn: toCheckInDto(created), eligibility: { ...elig, openVisit: null } };
}

export async function checkOut(tx: TenantTx, ctx: OpContext, id: string): Promise<CheckInDto> {
  const visit = await tx.checkIn.findUnique({ where: { id }, select: { branchId: true, checkOutAt: true } });
  if (!visit || !canAccessBranch(ctx.auth, visit.branchId)) throw notFound('Visit');
  if (visit.checkOutAt) throw conflict('This visit is already closed', 'ALREADY_CHECKED_OUT');
  const updated = await tx.checkIn.update({
    where: { id },
    data: { checkOutAt: new Date(), checkOutSource: 'STAFF', checkedOutById: ctx.userId },
    include: checkInInclude,
  });
  return toCheckInDto(updated);
}

/**
 * Closes visits left open past each gym's auto check-out window (worker job). The visit is
 * recorded as ending when the window ran out, not when the job happened to run.
 */
export async function closeStaleVisits(now = new Date()): Promise<number> {
  return prisma.$executeRaw`
    UPDATE "CheckIn" c
    SET "checkOutAt" = c."checkInAt" + make_interval(hours => t."autoCheckoutHours"),
        "checkOutSource" = 'AUTO'
    FROM "Tenant" t
    WHERE t."id" = c."tenantId"
      AND c."checkOutAt" IS NULL
      AND c."checkInAt" < ${now}::timestamptz - make_interval(hours => t."autoCheckoutHours")`;
}

// ------------------------------------------------------------------------------ reading

/** Branches to read visits from: the one asked for (if allowed), else all the user's branches. */
function branchScope(ctx: OpContext, branchId?: string): Prisma.CheckInWhereInput {
  if (branchId) {
    if (!canAccessBranch(ctx.auth, branchId)) throw forbidden('You do not work at this branch');
    return { branchId };
  }
  const visible = visibleBranchIds(ctx);
  return visible ? { branchId: { in: visible } } : {};
}

export async function presentNow(db: Db, ctx: OpContext, branchId?: string): Promise<PresentNowDto> {
  const items = await db.checkIn.findMany({
    where: { ...branchScope(ctx, branchId), checkOutAt: null, checkInAt: { gte: staleBefore(ctx) } },
    include: checkInInclude,
    orderBy: { checkInAt: 'desc' },
    take: 500,
  });
  return { items: items.map(toCheckInDto), autoCheckoutHours: ctx.auth.tenant.autoCheckoutHours };
}

const MAX_RANGE_DAYS = 366;

function checkRange(from: CalendarDate, to: CalendarDate) {
  const days = diffCalendarDays(to, from) + 1;
  if (days < 1) throw badRequest('The start date is after the end date', { from: ['After the end date'] });
  if (days > MAX_RANGE_DAYS) throw badRequest('Choose at most a year', { from: ['At most 366 days'] });
  return days;
}

export async function listVisits(db: Db, ctx: OpContext, q: AttendanceListQuery): Promise<AttendanceListDto> {
  checkRange(q.from, q.to);
  const where: Prisma.CheckInWhereInput = {
    ...branchScope(ctx, q.branchId),
    localDate: { gte: toDbDate(q.from), lte: toDbDate(q.to) },
    ...(q.memberId && { memberId: q.memberId }),
    ...(q.method && { method: q.method }),
    ...(q.view === 'open' && { checkOutAt: null }),
    ...(q.view === 'overridden' && { overrideReason: { not: null } }),
  };
  if (q.q) {
    const digits = q.q.replace(/\D/g, '');
    where.member = {
      OR: [
        { fullName: { contains: q.q, mode: 'insensitive' } },
        { memberCode: { equals: q.q.toUpperCase() } },
        ...(digits.length >= 3 ? [{ phone: { contains: digits } }] : []),
      ],
    };
  }
  const [items, total, overridden, members] = await Promise.all([
    db.checkIn.findMany({
      where,
      include: checkInInclude,
      orderBy: { checkInAt: 'desc' },
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
    }),
    db.checkIn.count({ where }),
    db.checkIn.count({ where: { ...where, overrideReason: { not: null } } }),
    db.checkIn.groupBy({ by: ['memberId'], where }),
  ]);
  return {
    items: items.map(toCheckInDto),
    page: q.page,
    pageSize: q.pageSize,
    total,
    summary: { visits: total, uniqueMembers: members.length, overridden },
  };
}

export async function attendanceStats(
  ctx: OpContext,
  q: { from: CalendarDate; to: CalendarDate; branchId?: string },
): Promise<AttendanceStatsDto> {
  const days = checkRange(q.from, q.to);
  const scope = branchScope(ctx, q.branchId);
  // Raw SQL is not tenant-scoped: the tenant and branch filters are written out.
  const branchSql =
    typeof scope.branchId === 'string'
      ? Prisma.sql`AND c."branchId" = ${scope.branchId}::uuid`
      : scope.branchId
        ? Prisma.sql`AND c."branchId" = ANY(${(scope.branchId as { in: string[] }).in}::uuid[])`
        : Prisma.empty;
  const tz = ctx.auth.tenant.timezone;
  const base = Prisma.sql`
    FROM "CheckIn" c
    WHERE c."tenantId" = ${ctx.tenantId}::uuid
      AND c."localDate" BETWEEN ${q.from}::date AND ${q.to}::date
      ${branchSql}`;

  const [cells, daily, totals] = await Promise.all([
    prisma.$queryRaw<{ dow: number; hour: number; n: number }[]>`
      SELECT EXTRACT(ISODOW FROM c."checkInAt" AT TIME ZONE ${tz})::int AS dow,
             EXTRACT(HOUR FROM c."checkInAt" AT TIME ZONE ${tz})::int AS hour,
             COUNT(*)::int AS n
      ${base}
      GROUP BY 1, 2`,
    prisma.$queryRaw<{ day: Date; n: number }[]>`
      SELECT c."localDate" AS day, COUNT(*)::int AS n ${base} GROUP BY 1`,
    prisma.$queryRaw<{ visits: number; members: number; avg: number | null }[]>`
      SELECT COUNT(*)::int AS visits,
             COUNT(DISTINCT c."memberId")::int AS members,
             -- Only visits staff closed: auto-closed ones end at an assumed time.
             AVG(EXTRACT(EPOCH FROM (c."checkOutAt" - c."checkInAt")) / 60)
               FILTER (WHERE c."checkOutSource" = 'STAFF')::float AS avg
      ${base}`,
  ]);

  const heatmap = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  const byHour = Array<number>(24).fill(0);
  for (const c of cells) {
    heatmap[c.dow - 1]![c.hour] = c.n;
    byHour[c.hour]! += c.n;
  }
  const perDay = new Map(daily.map((r) => [fromDbDate(r.day), r.n]));
  const t = totals[0]!;
  return {
    from: q.from,
    to: q.to,
    visits: t.visits,
    uniqueMembers: t.members,
    averageMinutes: t.avg === null ? null : Math.round(t.avg),
    daily: Array.from({ length: days }, (_, i) => {
      const date = addDays(q.from, i);
      return { date, visits: perDay.get(date) ?? 0 };
    }),
    heatmap,
    byHour,
  };
}

// ------------------------------------------------------------------------------ member page

async function visibleMember(db: Db, ctx: OpContext, id: string) {
  const member = await db.member.findUnique({
    where: { id },
    select: { id: true, memberCode: true, fullName: true, homeBranchId: true, cardVersion: true, cardIssuedAt: true, createdAt: true },
  });
  if (!member) throw notFound('Member');
  assertMemberVisible(ctx, member);
  return member;
}

export async function memberAttendance(db: Db, ctx: OpContext, memberId: string): Promise<MemberAttendanceDto> {
  await visibleMember(db, ctx, memberId);
  const [items, thisMonth, last30] = await Promise.all([
    db.checkIn.findMany({ where: { memberId }, include: checkInInclude, orderBy: { checkInAt: 'desc' }, take: 30 }),
    db.checkIn.count({ where: { memberId, localDate: { gte: toDbDate(startOfMonth(ctx.today)) } } }),
    db.checkIn.count({ where: { memberId, localDate: { gte: toDbDate(addDays(ctx.today, -29)) } } }),
  ]);
  return {
    visitsThisMonth: thisMonth,
    visitsLast30Days: last30,
    lastVisitAt: items[0]?.checkInAt.toISOString() ?? null,
    items: items.map(toCheckInDto),
  };
}

export async function memberCard(db: Db, ctx: OpContext, memberId: string): Promise<MemberCardDto> {
  const m = await visibleMember(db, ctx, memberId);
  const token = cardToken(ctx.tenantId, m.id, m.cardVersion);
  return {
    memberId: m.id,
    memberCode: m.memberCode,
    fullName: m.fullName,
    gymName: ctx.auth.tenant.name,
    cardVersion: m.cardVersion,
    issuedAt: (m.cardIssuedAt ?? m.createdAt).toISOString(),
    token,
    qrSvg: await qrSvg(token),
  };
}

/** Voids every earlier card of this member. */
export async function reissueCard(tx: TenantTx, ctx: OpContext, memberId: string, reason: string) {
  const m = await visibleMember(tx, ctx, memberId);
  await tx.member.update({ where: { id: memberId }, data: { cardVersion: { increment: 1 }, cardIssuedAt: new Date() } });
  await audit(
    ctx.req,
    { action: 'member.card_reissued', entityType: 'Member', entityId: memberId, metadata: { fromVersion: m.cardVersion, reason } },
    tx,
  );
}

