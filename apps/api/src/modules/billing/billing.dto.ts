import {
  type CalendarDate,
  daysLeft,
  derivePaymentStatus,
  deriveSubscriptionStatus,
  type PaymentDto,
  type RefundDto,
  type SubscriptionAdjustmentDto,
  type SubscriptionDto,
  subtractMoney,
} from '@fitmanager/shared';
import type { Prisma } from '@prisma/client';
import { fromDbDate, fromDbDateOrNull, moneyOut } from '../../lib/db-values';

export const subscriptionInclude = {
  member: { select: { fullName: true, memberCode: true, phone: true } },
} satisfies Prisma.SubscriptionInclude;

export type SubscriptionWithMember = Prisma.SubscriptionGetPayload<{ include: typeof subscriptionInclude }>;

export function toSubscriptionDto(
  s: SubscriptionWithMember,
  today: CalendarDate,
  expiringSoonDays: number,
): SubscriptionDto {
  const startDate = fromDbDate(s.startDate);
  const effectiveEndDate = fromDbDate(s.effectiveEndDate);
  const frozenFrom = fromDbDateOrNull(s.frozenFrom);
  const frozenUntil = fromDbDateOrNull(s.frozenUntil);
  const finalAmount = moneyOut(s.finalAmount);
  const amountPaid = moneyOut(s.amountPaid);
  const amountWaived = moneyOut(s.amountWaived);
  return {
    id: s.id,
    memberId: s.memberId,
    memberName: s.member.fullName,
    memberCode: s.member.memberCode,
    memberPhone: s.member.phone,
    planId: s.planId,
    planName: s.planName,
    branchId: s.branchId,
    kind: s.kind,
    previousSubscriptionId: s.previousSubscriptionId,
    startDate,
    endDate: fromDbDate(s.endDate),
    effectiveEndDate,
    frozenFrom,
    frozenUntil,
    freezeCount: s.freezeCount,
    freezeDays: s.freezeDays,
    maxFreezeCount: s.maxFreezeCount,
    maxFreezeDays: s.maxFreezeDays,
    extensionDays: s.extensionDays,
    state: s.state,
    status: deriveSubscriptionStatus(
      { state: s.state, startDate, endDate: effectiveEndDate, frozenFrom, frozenUntil },
      today,
      expiringSoonDays,
    ),
    daysLeft: daysLeft(effectiveEndDate, today),
    listPrice: moneyOut(s.listPrice),
    registrationFee: moneyOut(s.registrationFee),
    discount: moneyOut(s.discount),
    taxRatePercent: s.taxRatePercent.toString(),
    taxAmount: moneyOut(s.taxAmount),
    finalAmount,
    amountPaid,
    amountWaived,
    amountDue: moneyOut(s.amountDue),
    // Waived amounts are written off, so they do not count as unpaid.
    paymentStatus: derivePaymentStatus(subtractMoney(finalAmount, amountWaived), amountPaid),
    cancelledAt: s.cancelledAt?.toISOString() ?? null,
    cancelReason: s.cancelReason,
    createdAt: s.createdAt.toISOString(),
  };
}

export const adjustmentInclude = { actor: { select: { name: true } } } satisfies Prisma.SubscriptionAdjustmentInclude;

export function toAdjustmentDto(
  a: Prisma.SubscriptionAdjustmentGetPayload<{ include: typeof adjustmentInclude }>,
): SubscriptionAdjustmentDto {
  return {
    id: a.id,
    type: a.type,
    days: a.days,
    fromDate: fromDbDateOrNull(a.fromDate),
    toDate: fromDbDateOrNull(a.toDate),
    reason: a.reason,
    actorName: a.actor?.name ?? null,
    createdAt: a.createdAt.toISOString(),
  };
}

export const paymentInclude = {
  member: { select: { fullName: true, memberCode: true, phone: true } },
  subscription: { select: { planName: true } },
  recordedBy: { select: { name: true } },
  refunds: { include: { recordedBy: { select: { name: true } } }, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.PaymentInclude;

export type PaymentFull = Prisma.PaymentGetPayload<{ include: typeof paymentInclude }>;

export function toRefundDto(r: PaymentFull['refunds'][number]): RefundDto {
  return {
    id: r.id,
    kind: r.kind,
    amount: moneyOut(r.amount),
    method: r.method,
    reason: r.reason,
    recordedByName: r.recordedBy?.name ?? null,
    createdAt: r.createdAt.toISOString(),
  };
}

export function toPaymentDto(p: PaymentFull): PaymentDto {
  return {
    id: p.id,
    receiptNo: p.receiptNo,
    memberId: p.memberId,
    memberName: p.member.fullName,
    memberCode: p.member.memberCode,
    subscriptionId: p.subscriptionId,
    planName: p.subscription.planName,
    branchId: p.branchId,
    amount: moneyOut(p.amount),
    refunded: moneyOut(p.refundedAmount),
    method: p.method,
    reference: p.reference,
    notes: p.notes,
    status: p.status,
    paidAt: p.paidAt.toISOString(),
    recordedByName: p.recordedBy?.name ?? null,
    refunds: p.refunds.map(toRefundDto),
  };
}
