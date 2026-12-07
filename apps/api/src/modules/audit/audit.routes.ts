import { paginationQuerySchema, type AuditLogDto, type Paginated } from '@fitmanager/shared';
import { Router } from 'express';
import { requirePermission, tenantContext } from '../../core/auth';
import { prisma } from '../../core/prisma';

export const auditRouter = Router();

auditRouter.get('/', requirePermission('audit.read'), async (req, res) => {
  const { tenantId } = tenantContext(req);
  const { page, pageSize, q } = paginationQuerySchema.parse(req.query);
  // AuditLog.tenantId is nullable (platform events), so it is scoped explicitly here.
  const where = {
    tenantId,
    ...(q ? { action: { contains: q, mode: 'insensitive' as const } } : {}),
  };
  const [total, rows] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      where,
      include: { actor: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);
  const body: Paginated<AuditLogDto> = {
    items: rows.map((r) => ({
      id: r.id,
      action: r.action,
      entityType: r.entityType,
      entityId: r.entityId,
      actorName: r.actor?.name ?? null,
      at: r.createdAt.toISOString(),
      metadata: r.metadata,
    })),
    page,
    pageSize,
    total,
  };
  res.json(body);
});
