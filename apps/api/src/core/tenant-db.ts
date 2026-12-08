/**
 * Tenant-scoped data access (ADR-03).
 *
 * `tenantDb(tenantId)` returns a Prisma client whose queries on tenant-owned models are
 * forced into that tenant:
 *  - reads, updates and deletes get `tenantId` added to `where`
 *  - creates get `tenantId` set, and are refused if they name a different tenant
 *
 * The tenantId always comes from the authenticated session, never from client input.
 * Composite (tenantId, id) foreign keys in the schema back this up at the database level.
 */
import type { Prisma } from '@prisma/client';
import { prisma } from './prisma';

/** Models that carry a required tenantId and must always be scoped. */
export const TENANT_SCOPED_MODELS = new Set<Prisma.ModelName>([
  'Branch',
  'TenantMembership',
  'MembershipBranch',
  'MembershipPlan',
  'PlanBranch',
  'Member',
  'Subscription',
  'SubscriptionAdjustment',
  'Payment',
  'Refund',
  'LedgerEntry',
  'IdempotencyKey',
  'NotificationTemplate',
  'NotificationRule',
  'Notification',
  'NotificationEvent',
  'ReminderRun',
  'ImportJob',
  'CheckIn',
  'Trainer',
  'TrainerShift',
  'TrainerAssignment',
  'TrainingSession',
  'TrainerPayout',
  'ExpenseCategory',
  'Expense',
  'ExpenseAttachment',
  'RenewalRequest',
  'SupportTicket',
  'SupportMessage',
  'PushSubscription',
]);

/*
 * Not covered: nested writes (create the child with its own call) and raw SQL
 * ($queryRaw must filter on tenantId explicitly).
 */

const WHERE_OPS = new Set([
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'count',
  'aggregate',
  'groupBy',
  'update',
  'updateMany',
  'updateManyAndReturn',
  'delete',
  'deleteMany',
]);

export class TenantScopeViolation extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TenantScopeViolation';
  }
}

function withTenant(tenantId: string, data: unknown): Record<string, unknown> {
  const d = { ...(data as Record<string, unknown>) };
  if ('tenant' in d) {
    throw new TenantScopeViolation('Tenant-scoped creates must not set the tenant relation');
  }
  if (d.tenantId !== undefined && d.tenantId !== tenantId) {
    throw new TenantScopeViolation('Attempted to write a row for a different tenant');
  }
  d.tenantId = tenantId;
  return d;
}

export function tenantDb(tenantId: string) {
  if (!tenantId) throw new TenantScopeViolation('tenantDb requires a tenantId');
  return prisma.$extends({
    name: 'tenant-scope',
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          if (!TENANT_SCOPED_MODELS.has(model as Prisma.ModelName)) return query(args);
          const a = { ...(args as Record<string, unknown>) };
          if (WHERE_OPS.has(operation)) {
            a.where = { ...(a.where as object | undefined), tenantId };
          } else if (operation === 'create') {
            a.data = withTenant(tenantId, a.data);
          } else if (operation === 'createMany' || operation === 'createManyAndReturn') {
            a.data = Array.isArray(a.data)
              ? a.data.map((row) => withTenant(tenantId, row))
              : withTenant(tenantId, a.data);
          } else if (operation === 'upsert') {
            a.where = { ...(a.where as object | undefined), tenantId };
            a.create = withTenant(tenantId, a.create);
          }
          return query(a as typeof args);
        },
      },
    },
  });
}

export type TenantDb = ReturnType<typeof tenantDb>;
