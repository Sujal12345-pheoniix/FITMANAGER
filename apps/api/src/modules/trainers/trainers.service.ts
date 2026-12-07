/**
 * Trainers: profiles, weekly shifts, client assignments, personal-training sessions and monthly
 * pay. Pay (salary + completed sessions × the rate snapshotted on each session) is recorded as an
 * expense in the built-in "Trainer pay" category, once per trainer and month.
 */
import {
  addDays,
  addMonthsRollForward,
  type CalendarDate,
  compareDates,
  computePayout,
  minutesToTime,
  monthStart,

  type payoutSchema,
  startOfMonth,
  timeToMinutes,
  type TrainerAssignmentDto,
  type TrainerDetailDto,
  type TrainerListItemDto,
  type TrainerPayoutDto,
  type TrainerPayStatementDto,
  type TrainerValues,
  type TrainingSessionDto,
  type trainingSessionSchema,
  type TrainerShiftsInput,
} from '@fitmanager/shared';
import { type Prisma } from '@prisma/client';
import type { z } from 'zod';
import { audit } from '../../core/audit';
import { canAccessBranch } from '../../core/auth';
import { badRequest, conflict, forbidden, notFound } from '../../core/errors';
import type { TenantTx } from '../../core/idempotency';
import type { TenantDb } from '../../core/tenant-db';
import { fromDbDate, fromDbDateOrNull, moneyOut, toDbDate } from '../../lib/db-values';
import type { OpContext } from '../billing/billing.service';
import { trainerPayCategory } from '../expenses/expenses.service';

type Db = TenantDb | TenantTx;

const canSeePay = (ctx: OpContext) => ctx.auth.permissions.has('finance.view');

function assertBranch(ctx: OpContext, branchId: string) {
  if (!canAccessBranch(ctx.auth, branchId)) throw forbidden('You do not work at this branch');
}

// ------------------------------------------------------------------------------ profiles

const trainerInclude = {
  homeBranch: { select: { id: true, name: true } },
  user: { select: { id: true, name: true, email: true } },
} satisfies Prisma.TrainerInclude;
type TrainerRow = Prisma.TrainerGetPayload<{ include: typeof trainerInclude }>;

function toListItem(ctx: OpContext, t: TrainerRow, activeClients: number, sessionsThisMonth: number): TrainerListItemDto {
  return {
    id: t.id,
    fullName: t.fullName,
    phone: t.phone,
    email: t.email,
    specializations: t.specializations,
    homeBranch: t.homeBranch,
    isActive: t.isActive,
    activeClients,
    sessionsThisMonth,
    monthlySalary: canSeePay(ctx) ? moneyOut(t.monthlySalary) : null,
    sessionRate: canSeePay(ctx) ? moneyOut(t.sessionRate) : null,
    linkedUser: t.user,
  };
}

async function counts(db: Db, ctx: OpContext, trainerIds: string[]) {
  const [clients, sessions] = await Promise.all([
    db.trainerAssignment.groupBy({ by: ['trainerId'], where: { trainerId: { in: trainerIds }, endDate: null }, _count: { _all: true } }),
    db.trainingSession.groupBy({
      by: ['trainerId'],
      where: { trainerId: { in: trainerIds }, status: 'COMPLETED', date: { gte: toDbDate(startOfMonth(ctx.today)) } },
      _count: { _all: true },
    }),
  ]);
  return {
    clients: new Map(clients.map((c) => [c.trainerId, c._count._all])),
    sessions: new Map(sessions.map((s) => [s.trainerId, s._count._all])),
  };
}

export async function listTrainers(db: Db, ctx: OpContext, includeInactive: boolean): Promise<TrainerListItemDto[]> {
  const rows = await db.trainer.findMany({
    where: includeInactive ? {} : { isActive: true },
    include: trainerInclude,
    orderBy: [{ isActive: 'desc' }, { fullName: 'asc' }],
  });
  const c = await counts(
    db,
    ctx,
    rows.map((r) => r.id),
  );
  return rows.map((r) => toListItem(ctx, r, c.clients.get(r.id) ?? 0, c.sessions.get(r.id) ?? 0));
}

async function loadTrainer(db: Db, id: string) {
  const t = await db.trainer.findUnique({ where: { id }, include: trainerInclude });
  if (!t) throw notFound('Trainer');
  return t;
}

export async function trainerDetail(db: Db, ctx: OpContext, id: string): Promise<TrainerDetailDto> {
  const t = await loadTrainer(db, id);
  const [c, shifts] = await Promise.all([
    counts(db, ctx, [id]),
    db.trainerShift.findMany({
      where: { trainerId: id },
      include: { branch: { select: { name: true } } },
      orderBy: [{ weekday: 'asc' }, { startMinute: 'asc' }],
    }),
  ]);
  return {
    ...toListItem(ctx, t, c.clients.get(id) ?? 0, c.sessions.get(id) ?? 0),
    bio: t.bio,
    joinedOn: fromDbDate(t.joinedOn),
    shifts: shifts.map((s) => ({
      id: s.id,
      weekday: s.weekday,
      branchId: s.branchId,
      branchName: s.branch.name,
      start: minutesToTime(s.startMinute),
      end: minutesToTime(s.endMinute),
    })),
    isSelf: t.userId !== null && t.userId === ctx.userId,
  };
}

/** A linked login must be an active staff account of this gym, not already linked elsewhere. */
async function checkLinkedUser(db: Db, userId: string | null, trainerId?: string) {
  if (!userId) return;
  const membership = await db.tenantMembership.findFirst({ where: { userId, role: { not: 'MEMBER' } }, select: { status: true } });
  if (!membership || membership.status === 'DISABLED') {
    throw badRequest('Choose a team member of this gym', { userId: ['Not a team member of this gym'] });
  }
  const other = await db.trainer.findFirst({ where: { userId, ...(trainerId && { id: { not: trainerId } }) }, select: { fullName: true } });
  if (other) throw conflict(`This login is already linked to ${other.fullName}`, 'USER_ALREADY_LINKED', { userId: ['Already linked'] });
}

function trainerData(v: TrainerValues) {
  return {
    fullName: v.fullName,
    phone: v.phone,
    email: v.email ?? null,
    specializations: v.specializations,
    bio: v.bio,
    homeBranchId: v.homeBranchId,
    joinedOn: toDbDate(v.joinedOn),
    monthlySalary: v.monthlySalary,
    sessionRate: v.sessionRate,
    userId: v.userId,
  };
}

export async function createTrainer(tx: TenantTx, ctx: OpContext, input: TrainerValues) {
  // Pay is set only by someone allowed to see it.
  const v = canSeePay(ctx) ? input : { ...input, monthlySalary: '0', sessionRate: '0' };
  assertBranch(ctx, v.homeBranchId);
  await checkLinkedUser(tx, v.userId);
  const t = await tx.trainer.create({ data: { tenantId: ctx.tenantId, ...trainerData(v) } });
  await audit(ctx.req, { action: 'trainer.created', entityType: 'Trainer', entityId: t.id, metadata: { name: v.fullName } }, tx);
  return t.id;
}

export async function updateTrainer(tx: TenantTx, ctx: OpContext, id: string, input: TrainerValues) {
  const before = await loadTrainer(tx, id);
  // Someone who cannot see pay cannot change it either: keep what is stored.
  const v = canSeePay(ctx)
    ? input
    : { ...input, monthlySalary: moneyOut(before.monthlySalary), sessionRate: moneyOut(before.sessionRate) };
  assertBranch(ctx, v.homeBranchId);
  await checkLinkedUser(tx, v.userId, id);
  await tx.trainer.update({ where: { id }, data: trainerData(v) });
  const payChanged = !before.monthlySalary.equals(v.monthlySalary) || !before.sessionRate.equals(v.sessionRate);
  await audit(
    ctx.req,
    {
      action: 'trainer.updated',
      entityType: 'Trainer',
      entityId: id,
      metadata: payChanged
        ? {
            pay: {
              before: { monthlySalary: moneyOut(before.monthlySalary), sessionRate: moneyOut(before.sessionRate) },
              after: { monthlySalary: v.monthlySalary, sessionRate: v.sessionRate },
            },
          }
        : {},
    },
    tx,
  );
}

export async function setTrainerActive(tx: TenantTx, ctx: OpContext, id: string, isActive: boolean) {
  await loadTrainer(tx, id);
  if (!isActive) {
    const clients = await tx.trainerAssignment.count({ where: { trainerId: id, endDate: null } });
    if (clients > 0) {
      throw conflict(`This trainer still has ${clients} client${clients === 1 ? '' : 's'}. End or move those assignments first.`, 'TRAINER_HAS_CLIENTS');
    }
  }
  await tx.trainer.update({ where: { id }, data: { isActive } });
  await audit(ctx.req, { action: isActive ? 'trainer.activated' : 'trainer.deactivated', entityType: 'Trainer', entityId: id }, tx);
}

/** Replaces the weekly schedule. */
export async function replaceShifts(tx: TenantTx, ctx: OpContext, id: string, input: TrainerShiftsInput) {
  await loadTrainer(tx, id);
  const branchIds = [...new Set(input.shifts.map((s) => s.branchId))];
  for (const b of branchIds) assertBranch(ctx, b);
  const active = await tx.branch.count({ where: { id: { in: branchIds }, isActive: true } });
  if (active !== branchIds.length) throw badRequest('Choose active branches');
  await tx.trainerShift.deleteMany({ where: { trainerId: id } });
  if (input.shifts.length) {
    await tx.trainerShift.createMany({
      data: input.shifts.map((s) => ({
        tenantId: ctx.tenantId,
        trainerId: id,
        branchId: s.branchId,
        weekday: s.weekday,
        startMinute: timeToMinutes(s.start),
        endMinute: timeToMinutes(s.end),
      })),
    });
  }
  await audit(ctx.req, { action: 'trainer.schedule_updated', entityType: 'Trainer', entityId: id, metadata: { shifts: input.shifts.length } }, tx);
}

// ------------------------------------------------------------------------------ assignments

const assignmentInclude = {
  member: { select: { id: true, memberCode: true, fullName: true } },
  trainer: { select: { fullName: true } },
} satisfies Prisma.TrainerAssignmentInclude;

function toAssignmentDto(a: Prisma.TrainerAssignmentGetPayload<{ include: typeof assignmentInclude }>): TrainerAssignmentDto {
  return {
    id: a.id,
    member: a.member,
    trainerId: a.trainerId,
    trainerName: a.trainer.fullName,
    startDate: fromDbDate(a.startDate),
    endDate: fromDbDateOrNull(a.endDate),
    notes: a.notes,
  };
}

export async function trainerAssignments(db: Db, trainerId: string, history: boolean) {
  await loadTrainer(db, trainerId);
  const rows = await db.trainerAssignment.findMany({
    where: { trainerId, ...(history ? {} : { endDate: null }) },
    include: assignmentInclude,
    orderBy: [{ endDate: { sort: 'desc', nulls: 'first' } }, { startDate: 'desc' }],
    take: 200,
  });
  return rows.map(toAssignmentDto);
}

export async function memberAssignments(db: Db, memberId: string) {
  const rows = await db.trainerAssignment.findMany({
    where: { memberId },
    include: assignmentInclude,
    orderBy: [{ endDate: { sort: 'desc', nulls: 'first' } }, { startDate: 'desc' }],
    take: 20,
  });
  return rows.map(toAssignmentDto);
}

export async function assignMember(
  tx: TenantTx,
  ctx: OpContext,
  trainerId: string,
  input: { memberId: string; startDate?: CalendarDate; notes: string },
) {
  const trainer = await loadTrainer(tx, trainerId);
  if (!trainer.isActive) throw badRequest('This trainer is inactive');
  const member = await tx.member.findUnique({ where: { id: input.memberId }, select: { archivedAt: true, fullName: true } });
  if (!member) throw notFound('Member');
  if (member.archivedAt) throw badRequest('This member is archived');
  const current = await tx.trainerAssignment.findFirst({
    where: { memberId: input.memberId, endDate: null },
    include: { trainer: { select: { fullName: true } } },
  });
  if (current) {
    throw conflict(
      current.trainerId === trainerId
        ? `${member.fullName} is already a client of this trainer`
        : `${member.fullName} is a client of ${current.trainer.fullName}. End that assignment first.`,
      'TRAINER_ALREADY_ASSIGNED',
    );
  }
  const startDate = input.startDate ?? ctx.today;
  const a = await tx.trainerAssignment.create({
    data: {
      tenantId: ctx.tenantId,
      trainerId,
      memberId: input.memberId,
      startDate: toDbDate(startDate),
      notes: input.notes,
      createdById: ctx.userId,
    },
    include: assignmentInclude,
  });
  await audit(ctx.req, { action: 'trainer.client_assigned', entityType: 'TrainerAssignment', entityId: a.id, metadata: { trainerId, memberId: input.memberId } }, tx);
  return toAssignmentDto(a);
}

export async function endAssignment(tx: TenantTx, ctx: OpContext, id: string, endDate?: CalendarDate) {
  const a = await tx.trainerAssignment.findUnique({ where: { id } });
  if (!a) throw notFound('Assignment');
  if (a.endDate) throw conflict('This assignment has already ended', 'ASSIGNMENT_ENDED');
  const end = endDate ?? ctx.today;
  if (compareDates(end, fromDbDate(a.startDate)) < 0) {
    throw badRequest('The end date is before the start date', { endDate: ['Before the start date'] });
  }
  const updated = await tx.trainerAssignment.update({
    where: { id },
    data: { endDate: toDbDate(end), endedById: ctx.userId },
    include: assignmentInclude,
  });
  await audit(ctx.req, { action: 'trainer.client_unassigned', entityType: 'TrainerAssignment', entityId: id }, tx);
  return toAssignmentDto(updated);
}

// ------------------------------------------------------------------------------ sessions

const sessionInclude = {
  member: { select: { id: true, memberCode: true, fullName: true } },
  branch: { select: { id: true, name: true } },
} satisfies Prisma.TrainingSessionInclude;
type SessionRow = Prisma.TrainingSessionGetPayload<{ include: typeof sessionInclude }>;

function toSessionDto(ctx: OpContext, s: SessionRow): TrainingSessionDto {
  return {
    id: s.id,
    trainerId: s.trainerId,
    member: s.member,
    branch: s.branch,
    date: fromDbDate(s.date),
    startTime: s.startMinute === null ? null : minutesToTime(s.startMinute),
    durationMinutes: s.durationMinutes,
    status: s.status,
    notes: s.notes,
    rate: canSeePay(ctx) ? moneyOut(s.rate) : null,
    paid: s.payoutId !== null,
  };
}

function monthRange(month: string): { from: CalendarDate; to: CalendarDate } {
  const from = monthStart(month);
  return { from, to: addDays(addMonthsRollForward(from, 1), -1) };
}

export async function trainerSessions(db: Db, ctx: OpContext, trainerId: string, month: string) {
  await loadTrainer(db, trainerId);
  const { from, to } = monthRange(month);
  const rows = await db.trainingSession.findMany({
    where: { trainerId, date: { gte: toDbDate(from), lte: toDbDate(to) } },
    include: sessionInclude,
    orderBy: [{ date: 'desc' }, { startMinute: 'desc' }],
  });
  return rows.map((s) => toSessionDto(ctx, s));
}

/** Without trainers.manage, a TRAINER may only log sessions for their own profile. */
function assertMayLog(ctx: OpContext, trainer: { userId: string | null }) {
  if (ctx.auth.permissions.has('trainers.manage')) return;
  if (ctx.auth.role === 'TRAINER' && trainer.userId !== ctx.userId) {
    throw forbidden('You can only log your own sessions');
  }
}

type SessionValues = z.output<typeof trainingSessionSchema>;

async function checkSessionMember(db: Db, memberId: string | null) {
  if (!memberId) return;
  const m = await db.member.findUnique({ where: { id: memberId }, select: { archivedAt: true } });
  if (!m) throw notFound('Member');
}

function sessionData(v: SessionValues) {
  return {
    memberId: v.memberId,
    branchId: v.branchId,
    date: toDbDate(v.date),
    startMinute: v.startTime === null ? null : timeToMinutes(v.startTime),
    durationMinutes: v.durationMinutes,
    status: v.status,
    notes: v.notes,
  };
}

export async function logSession(tx: TenantTx, ctx: OpContext, trainerId: string, v: SessionValues) {
  const trainer = await loadTrainer(tx, trainerId);
  assertMayLog(ctx, trainer);
  if (!trainer.isActive) throw badRequest('This trainer is inactive');
  assertBranch(ctx, v.branchId);
  await checkSessionMember(tx, v.memberId);
  if (v.status === 'COMPLETED' && compareDates(v.date, ctx.today) > 0) {
    throw badRequest('A session in the future cannot be completed yet', { status: ['Not yet'] });
  }
  const s = await tx.trainingSession.create({
    data: { tenantId: ctx.tenantId, trainerId, rate: trainer.sessionRate, recordedById: ctx.userId, ...sessionData(v) },
    include: sessionInclude,
  });
  return toSessionDto(ctx, s);
}

export async function updateSession(tx: TenantTx, ctx: OpContext, id: string, v: SessionValues) {
  const s = await tx.trainingSession.findUnique({ where: { id }, include: { trainer: { select: { userId: true } } } });
  if (!s) throw notFound('Session');
  assertMayLog(ctx, s.trainer);
  if (s.payoutId) throw conflict('This session is already paid and cannot change', 'SESSION_PAID');
  assertBranch(ctx, v.branchId);
  await checkSessionMember(tx, v.memberId);
  if (v.status === 'COMPLETED' && compareDates(v.date, ctx.today) > 0) {
    throw badRequest('A session in the future cannot be completed yet', { status: ['Not yet'] });
  }
  const updated = await tx.trainingSession.update({ where: { id }, data: sessionData(v), include: sessionInclude });
  return toSessionDto(ctx, updated);
}

// ------------------------------------------------------------------------------ pay

const payoutInclude = { expense: { select: { expenseDate: true, method: true } } } satisfies Prisma.TrainerPayoutInclude;

function toPayoutDto(p: Prisma.TrainerPayoutGetPayload<{ include: typeof payoutInclude }>, recordedBy: string | null): TrainerPayoutDto {
  return {
    id: p.id,
    month: fromDbDate(p.month).slice(0, 7),
    salary: moneyOut(p.salary),
    sessionCount: p.sessionCount,
    sessionAmount: moneyOut(p.sessionAmount),
    adjustment: moneyOut(p.adjustment),
    adjustmentNote: p.adjustmentNote,
    total: moneyOut(p.total),
    paidOn: fromDbDate(p.expense.expenseDate),
    method: p.expense.method,
    expenseId: p.expenseId,
    voidedAt: p.voidedAt?.toISOString() ?? null,
    voidReason: p.voidReason,
    recordedBy,
    createdAt: p.createdAt.toISOString(),
  };
}

async function payoutDtos(db: Db, rows: Prisma.TrainerPayoutGetPayload<{ include: typeof payoutInclude }>[]) {
  const ids = [...new Set(rows.map((r) => r.recordedById).filter((x): x is string => !!x))];
  const users = ids.length ? await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
  const names = new Map(users.map((u) => [u.id, u.name]));
  return rows.map((r) => toPayoutDto(r, r.recordedById ? (names.get(r.recordedById) ?? null) : null));
}

export async function payStatement(db: Db, trainerId: string, month: string): Promise<TrainerPayStatementDto> {
  const trainer = await loadTrainer(db, trainerId);
  const { from, to } = monthRange(month);
  const inMonth = { trainerId, date: { gte: toDbDate(from), lte: toDbDate(to) } };
  const [unpaid, scheduled, live, history] = await Promise.all([
    db.trainingSession.findMany({ where: { ...inMonth, status: 'COMPLETED', payoutId: null }, select: { rate: true } }),
    db.trainingSession.count({ where: { ...inMonth, status: 'SCHEDULED' } }),
    db.trainerPayout.findFirst({ where: { trainerId, month: toDbDate(from), voidedAt: null }, include: payoutInclude }),
    db.trainerPayout.findMany({ where: { trainerId }, include: payoutInclude, orderBy: [{ month: 'desc' }, { createdAt: 'desc' }], take: 24 }),
  ]);
  const calc = computePayout({ salary: moneyOut(trainer.monthlySalary), sessionRates: unpaid.map((s) => moneyOut(s.rate)), adjustment: '0' });
  const dtos = await payoutDtos(db, history);
  return {
    month,
    salary: calc.salary,
    completedUnpaid: { count: calc.sessionCount, amount: calc.sessionAmount },
    scheduled,
    due: live ? calc.sessionAmount : calc.total,
    payout: live ? (dtos.find((d) => d.id === live.id) ?? null) : null,
    history: dtos,
  };
}

export async function recordPayout(tx: TenantTx, ctx: OpContext, trainerId: string, input: z.output<typeof payoutSchema>) {
  const trainer = await loadTrainer(tx, trainerId);
  assertBranch(ctx, input.branchId);
  const { from, to } = monthRange(input.month);
  if (compareDates(from, ctx.today) > 0) throw badRequest('This month has not started yet', { month: ['In the future'] });
  if (compareDates(input.paidOn, ctx.today) > 0) throw badRequest('The payment date is in the future', { paidOn: ['In the future'] });

  const existing = await tx.trainerPayout.findFirst({ where: { trainerId, month: toDbDate(from), voidedAt: null }, select: { id: true } });
  if (existing) throw conflict('Pay for this month is already recorded. Void it first to record it again.', 'PAYOUT_EXISTS');

  const sessions = await tx.trainingSession.findMany({
    where: { trainerId, status: 'COMPLETED', payoutId: null, date: { gte: toDbDate(from), lte: toDbDate(to) } },
    select: { id: true, rate: true },
  });
  const calc = computePayout({ salary: input.salary, sessionRates: sessions.map((s) => moneyOut(s.rate)), adjustment: input.adjustment });
  if (Number(calc.total) <= 0) throw badRequest('The total to pay must be more than zero', { salary: ['Nothing to pay'] });

  const category = await trainerPayCategory(tx, ctx.tenantId);
  const label = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${from}T00:00:00Z`));
  const parts = [`Salary ${calc.salary}`];
  if (calc.sessionCount) parts.push(`${calc.sessionCount} session${calc.sessionCount === 1 ? '' : 's'} ${calc.sessionAmount}`);
  if (Number(calc.adjustment) !== 0) parts.push(`adjustment ${calc.adjustment}${input.adjustmentNote ? ` (${input.adjustmentNote})` : ''}`);

  const expense = await tx.expense.create({
    data: {
      tenantId: ctx.tenantId,
      branchId: input.branchId,
      categoryId: category.id,
      amount: calc.total,
      expenseDate: toDbDate(input.paidOn),
      vendor: trainer.fullName,
      method: input.method,
      reference: input.reference,
      notes: `Pay for ${label}: ${parts.join(', ')}`,
      recordedById: ctx.userId,
    },
  });
  const payout = await tx.trainerPayout.create({
    data: {
      tenantId: ctx.tenantId,
      trainerId,
      month: toDbDate(from),
      salary: calc.salary,
      sessionCount: calc.sessionCount,
      sessionAmount: calc.sessionAmount,
      adjustment: calc.adjustment,
      adjustmentNote: input.adjustmentNote,
      total: calc.total,
      expenseId: expense.id,
      recordedById: ctx.userId,
    },
    include: payoutInclude,
  });
  if (sessions.length) {
    const marked = await tx.trainingSession.updateMany({
      where: { id: { in: sessions.map((s) => s.id) }, payoutId: null },
      data: { payoutId: payout.id },
    });
    if (marked.count !== sessions.length) throw conflict('Sessions changed while paying. Try again.', 'SESSIONS_CHANGED');
  }
  await audit(
    ctx.req,
    {
      action: 'trainer.payout_recorded',
      entityType: 'TrainerPayout',
      entityId: payout.id,
      metadata: { trainerId, month: input.month, total: calc.total, expenseId: expense.id },
    },
    tx,
  );
  return (await payoutDtos(tx, [payout]))[0]!;
}

export async function voidPayout(tx: TenantTx, ctx: OpContext, id: string, reason: string) {
  const p = await tx.trainerPayout.findUnique({ where: { id }, include: { expense: { select: { branchId: true } } } });
  if (!p) throw notFound('Payout');
  assertBranch(ctx, p.expense.branchId);
  if (p.voidedAt) throw conflict('This payout is already void', 'ALREADY_VOID');
  const now = new Date();
  await tx.trainerPayout.update({ where: { id }, data: { voidedAt: now, voidReason: reason } });
  await tx.expense.update({ where: { id: p.expenseId }, data: { voidedAt: now, voidReason: `Trainer payout voided: ${reason}`, voidedById: ctx.userId } });
  await tx.trainingSession.updateMany({ where: { payoutId: id }, data: { payoutId: null } });
  await audit(ctx.req, { action: 'trainer.payout_voided', entityType: 'TrainerPayout', entityId: id, metadata: { reason, expenseId: p.expenseId } }, tx);
}


