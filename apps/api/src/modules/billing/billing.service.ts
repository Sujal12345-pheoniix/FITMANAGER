/**
 * The subscription and money engine (ADR-07, ADR-08). Every function runs inside the
 * caller's transaction, so a sale, its first payment, the ledger rows and the audit
 * entry all commit together or not at all.
 *
 * Invariants (also enforced by database constraints):
 *  - amountDue = finalAmount − amountPaid − amountWaived, and never negative
 *  - a member's live subscriptions never overlap (exclusion constraint)
 *  - the ledger is append-only
 */
import {
  addDays,
  type CalendarDate,
  compareMoney,
  computeCharge,
  diffCalendarDays,
  formatMoney,
  hasAllBranchAccess,
  isZeroMoney,
  money,
  periodEndDate,
  renewalStartDate,
  subtractMoney,
  todayIn,
  toMoneyString,
  type cancelSchema,
  type extendSchema,
  type freezeSchema,
  type inlinePaymentSchema,
  type refundCreateSchema,
  type saleSchema,
} from '@fitmanager/shared';
import type { LedgerEntryType, Member, Prisma, Subscription } from '@prisma/client';
import type { Request } from 'express';
import type { z } from 'zod';
import { audit } from '../../core/audit';
import { canAccessBranch, tenantContext, type TenantRequestContext } from '../../core/auth';
import { AppError, badRequest, conflict, forbidden, notFound } from '../../core/errors';
import type { TenantTx } from '../../core/idempotency';
import { emitPaymentReceived } from '../messaging/outbox';
import { fromDbDate, moneyOut, toDbDate } from '../../lib/db-values';
import {
  paymentInclude,
  subscriptionInclude,
  toPaymentDto,
  toSubscriptionDto,
  type PaymentFull,
} from './billing.dto';

export interface OpContext {
  req: Request;
  tenantId: string;
  userId: string;
  auth: TenantRequestContext['auth'];
  today: CalendarDate;
  currency: string;
  expiringSoonDays: number;
}

export function opContext(req: Request): OpContext {
  const { auth, tenantId } = tenantContext(req);
  return {
    req,
    tenantId,
    userId: auth.user.id,
    auth,
    today: todayIn(auth.tenant.timezone),
    currency: auth.tenant.currency,
    expiringSoonDays: auth.tenant.expiringSoonDays,
  };
}

/** Branches the user may see, or null for all (owner). */
export function visibleBranchIds(ctx: Pick<OpContext, 'auth'>): string[] | null {
  return hasAllBranchAccess(ctx.auth.role) ? null : ctx.auth.branches.map((b) => b.id);
}

export function assertMemberVisible(ctx: Pick<OpContext, 'auth'>, member: Pick<Member, 'homeBranchId'>) {
  const ids = visibleBranchIds(ctx);
  if (ids && !ids.includes(member.homeBranchId)) throw notFound('Member');
}

const fmt = (ctx: OpContext, amount: string) => formatMoney(amount, ctx.currency);

// ------------------------------------------------------------------ sequences

async function nextSeq(tx: TenantTx, tenantId: string, column: 'memberSeq' | 'receiptSeq') {
  // UPDATE ... RETURNING takes a row lock, so concurrent sales get distinct numbers.
  const rows =
    column === 'memberSeq'
      ? await tx.$queryRaw<{ seq: number; prefix: string }[]>`
          UPDATE "Tenant" SET "memberSeq" = "memberSeq" + 1 WHERE "id" = ${tenantId}::uuid
          RETURNING "memberSeq" AS seq, "receiptPrefix" AS prefix`
      : await tx.$queryRaw<{ seq: number; prefix: string }[]>`
          UPDATE "Tenant" SET "receiptSeq" = "receiptSeq" + 1 WHERE "id" = ${tenantId}::uuid
          RETURNING "receiptSeq" AS seq, "receiptPrefix" AS prefix`;
  const row = rows[0];
  if (!row) throw notFound('Gym');
  return row;
}

export async function nextMemberCode(tx: TenantTx, tenantId: string): Promise<string> {
  const { seq } = await nextSeq(tx, tenantId, 'memberSeq');
  return `M${String(seq).padStart(5, '0')}`;
}

async function nextReceiptNo(tx: TenantTx, tenantId: string): Promise<string> {
  const { seq, prefix } = await nextSeq(tx, tenantId, 'receiptSeq');
  return `${prefix}-${String(seq).padStart(6, '0')}`;
}

// ------------------------------------------------------------------ ledger

async function ledger(
  tx: TenantTx,
  ctx: OpContext,
  entry: {
    memberId: string;
    subscriptionId: string;
    type: LedgerEntryType;
    amount: string;
    description: string;
    paymentId?: string;
    refundId?: string;
    occurredAt?: Date;
  },
) {
  if (isZeroMoney(entry.amount)) return;
  await tx.ledgerEntry.create({
    data: {
      tenantId: ctx.tenantId,
      memberId: entry.memberId,
      subscriptionId: entry.subscriptionId,
      paymentId: entry.paymentId ?? null,
      refundId: entry.refundId ?? null,
      type: entry.type,
      amount: entry.amount,
      description: entry.description,
      actorUserId: ctx.userId,
      occurredAt: entry.occurredAt ?? new Date(),
    },
  });
}

// ------------------------------------------------------------------ helpers

export async function loadSubscription(tx: TenantTx, ctx: OpContext, id: string) {
  const sub = await tx.subscription.findUnique({
    where: { id },
    include: { ...subscriptionInclude, member: { select: { fullName: true, memberCode: true, phone: true, homeBranchId: true, archivedAt: true } } },
  });
  if (!sub) throw notFound('Membership');
  assertMemberVisible(ctx, sub.member);
  return sub;
}

async function loadPayment(tx: TenantTx, id: string): Promise<PaymentFull> {
  const p = await tx.payment.findUnique({ where: { id }, include: paymentInclude });
  if (!p) throw notFound('Payment');
  return p;
}

function assertBranchUsable(ctx: OpContext, branchId: string) {
  if (!canAccessBranch(ctx.auth, branchId)) {
    throw forbidden('You can only work in your assigned branches');
  }
}

/**
 * Moves the member's later (queued) subscriptions by `delta` days, so a freeze or extension
 * of `sub` pushes them out instead of colliding. Rows are moved in an order that never
 * creates a temporary overlap.
 */
async function shiftLaterSubscriptions(tx: TenantTx, sub: Subscription, delta: number) {
  if (delta === 0) return;
  const later = await tx.subscription.findMany({
    where: {
      memberId: sub.memberId,
      state: 'ACTIVE',
      id: { not: sub.id },
      startDate: { gt: sub.effectiveEndDate },
    },
    orderBy: { startDate: delta > 0 ? 'desc' : 'asc' },
  });
  for (const s of later) {
    await tx.subscription.update({
      where: { id: s.id },
      data: {
        startDate: toDbDate(addDays(fromDbDate(s.startDate), delta)),
        endDate: toDbDate(addDays(fromDbDate(s.endDate), delta)),
        effectiveEndDate: toDbDate(addDays(fromDbDate(s.effectiveEndDate), delta)),
        ...(s.frozenFrom &&
          s.frozenUntil && {
            frozenFrom: toDbDate(addDays(fromDbDate(s.frozenFrom), delta)),
            frozenUntil: toDbDate(addDays(fromDbDate(s.frozenUntil), delta)),
          }),
      },
    });
  }
}

// ------------------------------------------------------------------ sale (new or renewal)

export type SaleValues = z.output<typeof saleSchema>;
type InlinePayment = z.output<typeof inlinePaymentSchema>;

const MAX_BACKDATE_DAYS = 365;
const MAX_FORWARD_DAYS = 90;
const DUPLICATE_WINDOW_MS = 2 * 60 * 1000;

export async function sellSubscription(
  tx: TenantTx,
  ctx: OpContext,
  member: Pick<Member, 'id' | 'homeBranchId' | 'archivedAt' | 'suspendedAt'>,
  input: SaleValues,
) {
  if (member.archivedAt) throw badRequest('Restore this member before selling a membership');

  const plan = await tx.membershipPlan.findUnique({ where: { id: input.planId }, include: { branches: true } });
  if (!plan) throw badRequest('Choose a valid plan', { planId: ['Plan not found'] });
  if (!plan.isActive) throw badRequest('This plan is no longer sold', { planId: ['Plan is inactive'] });

  const branchId = input.branchId ?? member.homeBranchId;
  assertBranchUsable(ctx, branchId);
  const branch = await tx.branch.findUnique({ where: { id: branchId } });
  if (!branch?.isActive) throw badRequest('Choose an active branch', { branchId: ['Branch is inactive'] });
  if (plan.branches.length > 0 && !plan.branches.some((b) => b.branchId === branchId)) {
    throw badRequest('This plan is not sold at this branch', { planId: ['Not available at this branch'] });
  }

  if (!isZeroMoney(input.discount) && !plan.allowDiscount) {
    throw badRequest('This plan does not allow discounts', { discount: ['Discounts are off for this plan'] });
  }

  const history = await tx.subscription.findMany({
    where: { memberId: member.id, state: 'ACTIVE' },
    orderBy: { effectiveEndDate: 'desc' },
  });
  const latest = history[0] ?? null;

  if (!input.confirmDuplicate) {
    const recent = history.find(
      (s) => s.planId === plan.id && Date.now() - s.createdAt.getTime() < DUPLICATE_WINDOW_MS,
    );
    if (recent) {
      throw conflict(
        'This member was sold this plan less than two minutes ago. Confirm to sell it again.',
        'POSSIBLE_DUPLICATE_SALE',
      );
    }
  }

  const startDate =
    input.startDate ?? renewalStartDate(latest ? fromDbDate(latest.effectiveEndDate) : null, ctx.today);
  if (diffCalendarDays(ctx.today, startDate) > MAX_BACKDATE_DAYS) {
    throw badRequest('Start date is too far in the past', { startDate: ['At most one year back'] });
  }
  if (diffCalendarDays(startDate, ctx.today) > MAX_FORWARD_DAYS) {
    throw badRequest('Start date is too far ahead', { startDate: ['At most 90 days ahead'] });
  }
  const endDate = periodEndDate(startDate, plan.durationValue, plan.durationUnit);

  // The registration fee applies only to a member's first membership.
  const kind = latest ? 'RENEWAL' : 'NEW';
  const registrationFee = kind === 'NEW' ? moneyOut(plan.registrationFee) : '0.00';
  let charge;
  try {
    charge = computeCharge({
      price: moneyOut(plan.price),
      registrationFee,
      discount: input.discount,
      taxRatePercent: plan.taxRatePercent.toString(),
      taxInclusive: plan.taxInclusive,
    });
  } catch (err) {
    if (err instanceof RangeError) throw badRequest(err.message, { discount: [err.message] });
    throw err;
  }

  const sub = await tx.subscription.create({
    data: {
      tenantId: ctx.tenantId,
      memberId: member.id,
      planId: plan.id,
      branchId,
      kind,
      previousSubscriptionId: latest?.id ?? null,
      startDate: toDbDate(startDate),
      endDate: toDbDate(endDate),
      effectiveEndDate: toDbDate(endDate),
      planName: plan.name,
      durationValue: plan.durationValue,
      durationUnit: plan.durationUnit,
      listPrice: plan.price,
      registrationFee,
      discount: charge.discount,
      taxRatePercent: plan.taxRatePercent,
      taxInclusive: plan.taxInclusive,
      taxAmount: charge.tax,
      finalAmount: charge.total,
      maxFreezeDays: plan.maxFreezeDays,
      maxFreezeCount: plan.maxFreezeCount,
      amountDue: charge.total,
      notes: input.notes,
      soldById: ctx.userId,
    },
  });

  await ledger(tx, ctx, {
    memberId: member.id,
    subscriptionId: sub.id,
    type: 'CHARGE',
    amount: charge.total,
    description: `${kind === 'NEW' ? 'New membership' : 'Renewal'}: ${plan.name} (${startDate} to ${endDate})`,
  });
  await audit(
    ctx.req,
    {
      action: kind === 'NEW' ? 'subscription.sold' : 'subscription.renewed',
      entityType: 'Subscription',
      entityId: sub.id,
      metadata: { memberId: member.id, plan: plan.name, startDate, endDate, total: charge.total, discount: charge.discount },
    },
    tx,
  );

  const payment = input.payment ? await recordPayment(tx, ctx, sub.id, { ...input.payment, notes: '' }) : null;
  const fresh = await tx.subscription.findUniqueOrThrow({ where: { id: sub.id }, include: subscriptionInclude });
  return {
    subscription: toSubscriptionDto(fresh, ctx.today, ctx.expiringSoonDays),
    payment: payment ? toPaymentDto(payment) : null,
  };
}

// ------------------------------------------------------------------ payments

export interface PaymentValues extends InlinePayment {
  notes: string;
  paidAt?: string;
  branchId?: string;
}

export async function recordPayment(
  tx: TenantTx,
  ctx: OpContext,
  subscriptionId: string,
  input: PaymentValues,
): Promise<PaymentFull> {
  const sub = await loadSubscription(tx, ctx, subscriptionId);
  const due = moneyOut(sub.amountDue);
  if (isZeroMoney(due)) throw badRequest('Nothing is due on this membership', { amount: ['Nothing due'] });
  if (compareMoney(input.amount, due) > 0) {
    throw badRequest(`Amount is more than the balance due (${fmt(ctx, due)})`, {
      amount: [`At most ${fmt(ctx, due)}`],
    });
  }

  const paidAt = input.paidAt ? new Date(input.paidAt) : new Date();
  if (paidAt.getTime() > Date.now() + 5 * 60 * 1000) {
    throw badRequest('Payment date cannot be in the future', { paidAt: ['Cannot be in the future'] });
  }
  if (Date.now() - paidAt.getTime() > 366 * 24 * 3600 * 1000) {
    throw badRequest('Payment date is more than a year ago', { paidAt: ['Too far in the past'] });
  }

  const branchId = input.branchId ?? sub.branchId;
  assertBranchUsable(ctx, branchId);

  const amount = toMoneyString(input.amount);
  // Conditional update: two concurrent payments can never take the balance below zero.
  const updated = await tx.subscription.updateMany({
    where: { id: sub.id, amountDue: { gte: amount } },
    data: { amountPaid: { increment: amount }, amountDue: { decrement: amount } },
  });
  if (updated.count !== 1) throw conflict('The balance changed. Refresh and try again.', 'BALANCE_CHANGED');

  const receiptNo = await nextReceiptNo(tx, ctx.tenantId);
  const payment = await tx.payment.create({
    data: {
      tenantId: ctx.tenantId,
      receiptNo,
      memberId: sub.memberId,
      subscriptionId: sub.id,
      branchId,
      amount,
      method: input.method,
      reference: input.reference,
      notes: input.notes,
      paidAt,
      recordedById: ctx.userId,
    },
  });
  await ledger(tx, ctx, {
    memberId: sub.memberId,
    subscriptionId: sub.id,
    paymentId: payment.id,
    type: 'PAYMENT',
    amount,
    description: `Payment ${receiptNo} (${input.method})`,
    occurredAt: paidAt,
  });
  await audit(
    ctx.req,
    {
      action: 'payment.recorded',
      entityType: 'Payment',
      entityId: payment.id,
      metadata: { receiptNo, amount, method: input.method, subscriptionId: sub.id, memberId: sub.memberId },
    },
    tx,
  );
  await emitPaymentReceived(tx, ctx, payment.id);
  return loadPayment(tx, payment.id);
}

export type RefundValues = z.output<typeof refundCreateSchema>;

/**
 * REVERSAL voids a payment recorded by mistake: it must be the full remaining amount, and
 * the balance becomes due again. REFUND returns money on a cancelled membership; the
 * refunded part is written off so the member does not owe it again.
 */
export async function refundPayment(tx: TenantTx, ctx: OpContext, paymentId: string, input: RefundValues) {
  const payment = await loadPayment(tx, paymentId);
  const sub = await loadSubscription(tx, ctx, payment.subscriptionId);
  const amount = toMoneyString(input.amount);
  const refundable = subtractMoney(moneyOut(payment.amount), moneyOut(payment.refundedAmount));

  if (isZeroMoney(refundable)) throw badRequest('This payment has already been fully refunded or reversed');
  if (compareMoney(amount, refundable) > 0) {
    throw badRequest(`At most ${fmt(ctx, refundable)} can be returned`, { amount: [`At most ${fmt(ctx, refundable)}`] });
  }
  if (input.kind === 'REVERSAL' && compareMoney(amount, refundable) !== 0) {
    throw badRequest('A reversal voids the whole remaining payment', { amount: [`Must be ${fmt(ctx, refundable)}`] });
  }
  if (input.kind === 'REFUND' && sub.state !== 'CANCELLED') {
    throw badRequest('Cancel the membership before refunding money. Use a reversal to undo a payment recorded by mistake.');
  }

  const newRefunded = toMoneyString(money(moneyOut(payment.refundedAmount)).plus(amount));
  const fully = compareMoney(newRefunded, moneyOut(payment.amount)) === 0;
  const status = fully ? (input.kind === 'REVERSAL' ? 'REVERSED' : 'REFUNDED') : 'PARTIALLY_REFUNDED';
  const updated = await tx.payment.updateMany({
    where: { id: payment.id, refundedAmount: payment.refundedAmount },
    data: { refundedAmount: newRefunded, status },
  });
  if (updated.count !== 1) throw conflict('This payment changed. Refresh and try again.', 'PAYMENT_CHANGED');

  const cancelled = sub.state === 'CANCELLED';
  await tx.subscription.update({
    where: { id: sub.id },
    data: cancelled
      ? { amountPaid: { decrement: amount }, amountWaived: { increment: amount } }
      : { amountPaid: { decrement: amount }, amountDue: { increment: amount } },
  });

  const refund = await tx.refund.create({
    data: {
      tenantId: ctx.tenantId,
      paymentId: payment.id,
      kind: input.kind,
      amount,
      method: input.method,
      reason: input.reason,
      recordedById: ctx.userId,
    },
  });
  const label = input.kind === 'REVERSAL' ? 'Reversal' : 'Refund';
  await ledger(tx, ctx, {
    memberId: sub.memberId,
    subscriptionId: sub.id,
    paymentId: payment.id,
    refundId: refund.id,
    type: 'REFUND',
    amount,
    description: `${label} of ${payment.receiptNo}: ${input.reason}`,
  });
  if (cancelled) {
    await ledger(tx, ctx, {
      memberId: sub.memberId,
      subscriptionId: sub.id,
      refundId: refund.id,
      type: 'WAIVER',
      amount,
      description: `Written off with ${label.toLowerCase()} of ${payment.receiptNo} (membership cancelled)`,
    });
  }
  await audit(
    ctx.req,
    {
      action: input.kind === 'REVERSAL' ? 'payment.reversed' : 'payment.refunded',
      entityType: 'Payment',
      entityId: payment.id,
      metadata: { receiptNo: payment.receiptNo, amount, method: input.method, reason: input.reason },
    },
    tx,
  );
  return loadPayment(tx, payment.id);
}

// ------------------------------------------------------------------ adjustments

function assertLive(sub: Subscription) {
  if (sub.state === 'CANCELLED') throw badRequest('This membership is cancelled');
}

export async function freezeSubscription(
  tx: TenantTx,
  ctx: OpContext,
  id: string,
  input: z.output<typeof freezeSchema>,
) {
  const sub = await loadSubscription(tx, ctx, id);
  assertLive(sub);
  const start = fromDbDate(sub.startDate);
  const effEnd = fromDbDate(sub.effectiveEndDate);
  if (sub.maxFreezeDays === 0 || sub.maxFreezeCount === 0) {
    throw badRequest('This plan does not allow freezing');
  }
  if (sub.freezeCount >= sub.maxFreezeCount) {
    throw badRequest(`This membership has used all ${sub.maxFreezeCount} freezes`);
  }
  const remaining = sub.maxFreezeDays - sub.freezeDays;
  if (input.days > remaining) {
    throw badRequest(`Only ${remaining} freeze day(s) left on this membership`, { days: [`At most ${remaining}`] });
  }
  if (sub.frozenUntil && fromDbDate(sub.frozenUntil) >= ctx.today) {
    throw badRequest('This membership already has a freeze. End it before adding another.');
  }
  const from = input.startDate ?? (ctx.today > start ? ctx.today : start);
  if (from < ctx.today) throw badRequest('A freeze cannot start in the past', { startDate: ['Today or later'] });
  if (from < start || from > effEnd) {
    throw badRequest('The freeze must start within the membership period', { startDate: ['Outside the membership'] });
  }
  const until = addDays(from, input.days - 1);

  await shiftLaterSubscriptions(tx, sub, input.days);
  await tx.subscription.update({
    where: { id: sub.id },
    data: {
      frozenFrom: toDbDate(from),
      frozenUntil: toDbDate(until),
      freezeCount: { increment: 1 },
      freezeDays: { increment: input.days },
      effectiveEndDate: toDbDate(addDays(effEnd, input.days)),
    },
  });
  await tx.subscriptionAdjustment.create({
    data: {
      tenantId: ctx.tenantId,
      subscriptionId: sub.id,
      type: 'FREEZE',
      days: input.days,
      fromDate: toDbDate(from),
      toDate: toDbDate(until),
      reason: input.reason,
      actorUserId: ctx.userId,
    },
  });
  await audit(
    ctx.req,
    { action: 'subscription.frozen', entityType: 'Subscription', entityId: sub.id, metadata: { from, until, days: input.days, reason: input.reason } },
    tx,
  );
}

/** Ends the current or upcoming freeze early. Unused days come off the end date again. */
export async function unfreezeSubscription(tx: TenantTx, ctx: OpContext, id: string, reason: string) {
  const sub = await loadSubscription(tx, ctx, id);
  assertLive(sub);
  if (!sub.frozenFrom || !sub.frozenUntil || fromDbDate(sub.frozenUntil) < ctx.today) {
    throw badRequest('This membership has no current or upcoming freeze');
  }
  const from = fromDbDate(sub.frozenFrom);
  const until = fromDbDate(sub.frozenUntil);
  // The member can use the gym again from today, so the freeze now ends yesterday.
  const notStarted = from >= ctx.today;
  const unused = notStarted ? diffCalendarDays(until, from) + 1 : diffCalendarDays(until, ctx.today) + 1;
  const newEnd = addDays(fromDbDate(sub.effectiveEndDate), -unused);

  await tx.subscription.update({
    where: { id: sub.id },
    data: {
      frozenFrom: notStarted ? null : sub.frozenFrom,
      frozenUntil: notStarted ? null : toDbDate(addDays(ctx.today, -1)),
      freezeCount: notStarted ? { decrement: 1 } : undefined,
      freezeDays: { decrement: unused },
      effectiveEndDate: toDbDate(newEnd),
    },
  });
  await shiftLaterSubscriptions(tx, { ...sub, effectiveEndDate: toDbDate(newEnd) }, -unused);
  await tx.subscriptionAdjustment.create({
    data: {
      tenantId: ctx.tenantId,
      subscriptionId: sub.id,
      type: 'UNFREEZE',
      days: unused,
      fromDate: toDbDate(notStarted ? from : ctx.today),
      toDate: toDbDate(until),
      reason,
      actorUserId: ctx.userId,
    },
  });
  await audit(
    ctx.req,
    { action: 'subscription.unfrozen', entityType: 'Subscription', entityId: sub.id, metadata: { unusedDays: unused, reason } },
    tx,
  );
}

export async function extendSubscription(
  tx: TenantTx,
  ctx: OpContext,
  id: string,
  input: z.output<typeof extendSchema>,
) {
  const sub = await loadSubscription(tx, ctx, id);
  assertLive(sub);
  const oldEnd = fromDbDate(sub.effectiveEndDate);
  const newEnd = addDays(oldEnd, input.days);
  await shiftLaterSubscriptions(tx, sub, input.days);
  await tx.subscription.update({
    where: { id: sub.id },
    data: { extensionDays: { increment: input.days }, effectiveEndDate: toDbDate(newEnd) },
  });
  await tx.subscriptionAdjustment.create({
    data: {
      tenantId: ctx.tenantId,
      subscriptionId: sub.id,
      type: 'EXTENSION',
      days: input.days,
      fromDate: toDbDate(addDays(oldEnd, 1)),
      toDate: toDbDate(newEnd),
      reason: input.reason,
      actorUserId: ctx.userId,
    },
  });
  await audit(
    ctx.req,
    { action: 'subscription.extended', entityType: 'Subscription', entityId: sub.id, metadata: { days: input.days, newEnd, reason: input.reason } },
    tx,
  );
}

export async function cancelSubscription(
  tx: TenantTx,
  ctx: OpContext,
  id: string,
  input: z.output<typeof cancelSchema>,
) {
  const sub = await loadSubscription(tx, ctx, id);
  assertLive(sub);
  const due = moneyOut(sub.amountDue);
  const waive = input.waiveOutstanding && !isZeroMoney(due);
  await tx.subscription.update({
    where: { id: sub.id },
    data: {
      state: 'CANCELLED',
      cancelledAt: new Date(),
      cancelReason: input.reason,
      ...(waive && { amountWaived: { increment: due }, amountDue: 0 }),
    },
  });
  if (waive) {
    await ledger(tx, ctx, {
      memberId: sub.memberId,
      subscriptionId: sub.id,
      type: 'WAIVER',
      amount: due,
      description: `Balance written off on cancellation: ${input.reason}`,
    });
  }
  await tx.subscriptionAdjustment.create({
    data: {
      tenantId: ctx.tenantId,
      subscriptionId: sub.id,
      type: 'CANCELLATION',
      reason: input.reason,
      actorUserId: ctx.userId,
    },
  });
  await audit(
    ctx.req,
    {
      action: 'subscription.cancelled',
      entityType: 'Subscription',
      entityId: sub.id,
      metadata: { reason: input.reason, waived: waive ? due : '0.00' },
    },
    tx,
  );
}

export async function subscriptionDto(tx: TenantTx, ctx: OpContext, id: string) {
  const s = await tx.subscription.findUniqueOrThrow({ where: { id }, include: subscriptionInclude });
  return toSubscriptionDto(s, ctx.today, ctx.expiringSoonDays);
}

export function assertPermission(ctx: OpContext, permission: Parameters<OpContext['auth']['permissions']['has']>[0]) {
  if (!ctx.auth.permissions.has(permission)) throw new AppError(403, 'FORBIDDEN', 'You do not have permission to do this');
}

export type { Prisma };
