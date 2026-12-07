import { Prisma } from '@prisma/client';
import type { Request } from 'express';
import { prisma } from './prisma';

export interface AuditEntry {
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Prisma.InputJsonValue;
  /** Override for flows where the request is not yet authenticated (login, invite). */
  tenantId?: string | null;
  actorUserId?: string | null;
}

/** Any client or transaction that can write audit rows (plain or tenant-scoped). */
interface Tx {
  auditLog: { create(args: { data: Prisma.AuditLogUncheckedCreateInput }): PromiseLike<unknown> };
}

/** Records a sensitive action. Pass `tx` to commit it atomically with the change. */
export async function audit(req: Request, entry: AuditEntry, tx: Tx = prisma) {
  await tx.auditLog.create({
    data: {
      tenantId: entry.tenantId !== undefined ? entry.tenantId : (req.auth?.tenant?.id ?? null),
      actorUserId: entry.actorUserId !== undefined ? entry.actorUserId : (req.auth?.user.id ?? null),
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      metadata: entry.metadata ?? Prisma.JsonNull,
      ip: req.ip ?? null,
      requestId: req.id ? String(req.id) : null,
    },
  });
}
