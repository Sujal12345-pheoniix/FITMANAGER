import { z } from 'zod';
import { calendarDateSchema, moneySchema, uuidSchema } from './common';

/** Methods staff can record by hand. Gateway payments are only created by verified webhooks. */
export const MANUAL_PAYMENT_METHODS = ['CASH', 'UPI', 'BANK_TRANSFER', 'CARD', 'OTHER'] as const;
export const PAYMENT_METHODS = [...MANUAL_PAYMENT_METHODS, 'GATEWAY'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const positiveMoneySchema = moneySchema.refine((v) => Number(v) > 0, 'Amount must be more than zero');

/** A payment taken at the same time as a sale or renewal. */
export const inlinePaymentSchema = z.object({
  amount: positiveMoneySchema,
  method: z.enum(MANUAL_PAYMENT_METHODS),
  reference: z.string().trim().max(100).optional().default(''),
});

/** Selling a membership: on registration or as a renewal. */
export const saleSchema = z.object({
  planId: uuidSchema,
  /** Omit to use the default (today, or the day after the current membership ends). */
  startDate: calendarDateSchema.optional(),
  discount: moneySchema.optional().default('0'),
  branchId: uuidSchema.optional(),
  payment: inlinePaymentSchema.optional(),
  /** Set when staff confirm that selling the same plan again within 2 minutes is intended. */
  confirmDuplicate: z.boolean().optional().default(false),
  notes: z.string().trim().max(500).optional().default(''),
});
export type SaleInput = z.input<typeof saleSchema>;

export const paymentCreateSchema = z.object({
  subscriptionId: uuidSchema,
  amount: positiveMoneySchema,
  method: z.enum(MANUAL_PAYMENT_METHODS),
  reference: z.string().trim().max(100).optional().default(''),
  /** When the money was received; defaults to now. Cannot be in the future. */
  paidAt: z.iso.datetime({ offset: true }).optional(),
  notes: z.string().trim().max(500).optional().default(''),
});
export type PaymentCreateInput = z.input<typeof paymentCreateSchema>;

export const REFUND_KINDS = ['REFUND', 'REVERSAL'] as const;

export const refundCreateSchema = z.object({
  /** REVERSAL voids a payment recorded in error (full amount); REFUND returns money. */
  kind: z.enum(REFUND_KINDS),
  amount: positiveMoneySchema,
  method: z.enum(MANUAL_PAYMENT_METHODS),
  reason: z.string().trim().min(3, 'Give a reason').max(500),
});
export type RefundCreateInput = z.input<typeof refundCreateSchema>;

export const freezeSchema = z.object({
  startDate: calendarDateSchema.optional(),
  days: z.number().int().min(1).max(365),
  reason: z.string().trim().min(3, 'Give a reason').max(500),
});

export const extendSchema = z.object({
  days: z.number().int().min(1).max(365),
  reason: z.string().trim().min(3, 'Give a reason').max(500),
});

export const cancelSchema = z.object({
  reason: z.string().trim().min(3, 'Give a reason').max(500),
  /** Write off any unpaid balance on this subscription. */
  waiveOutstanding: z.boolean().optional().default(true),
});

export const SUBSCRIPTION_FILTERS = [
  'all',
  'active',
  'expiring_today',
  'expiring_3',
  'expiring_7',
  'expiring_15',
  'expiring_30',
  'expired',
  'pending_payment',
] as const;
export type SubscriptionFilter = (typeof SUBSCRIPTION_FILTERS)[number];

export const subscriptionListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(100).optional(),
  filter: z.enum(SUBSCRIPTION_FILTERS).default('all'),
  branchId: uuidSchema.optional(),
  planId: uuidSchema.optional(),
  sort: z.enum(['expiry_asc', 'expiry_desc', 'start_desc', 'due_desc']).default('expiry_asc'),
});

export const paymentListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(100).optional(),
  from: calendarDateSchema.optional(),
  to: calendarDateSchema.optional(),
  method: z.enum(PAYMENT_METHODS).optional(),
  branchId: uuidSchema.optional(),
  memberId: uuidSchema.optional(),
});

export const dateRangeQuerySchema = z.object({
  from: calendarDateSchema.optional(),
  to: calendarDateSchema.optional(),
  branchId: uuidSchema.optional(),
});
