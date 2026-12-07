import { tenantSettingsSchema, type TenantDto } from '@fitmanager/shared';
import type { Prisma, Tenant } from '@prisma/client';
import { Router } from 'express';
import { audit } from '../../core/audit';
import { requirePermission, tenantContext } from '../../core/auth';
import { prisma } from '../../core/prisma';

export const tenantRouter = Router();

export function toTenantDto(t: Tenant): TenantDto {
  return {
    id: t.id,
    name: t.name,
    slug: t.slug,
    status: t.status,
    timezone: t.timezone,
    currency: t.currency,
    contactPhone: t.contactPhone,
    contactEmail: t.contactEmail,
    expiringSoonDays: t.expiringSoonDays,
    autoCheckoutHours: t.autoCheckoutHours,
  };
}

tenantRouter.get('/', requirePermission('branches.read'), async (req, res) => {
  const { tenantId } = tenantContext(req);
  res.json(toTenantDto(await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } })));
});

tenantRouter.patch('/', requirePermission('settings.manage'), async (req, res) => {
  const { tenantId } = tenantContext(req);
  const input = tenantSettingsSchema.parse(req.body);
  const before = await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
  const after = await prisma.$transaction(async (tx) => {
    const updated = await tx.tenant.update({
      where: { id: tenantId },
      data: {
        name: input.name,
        timezone: input.timezone,
        currency: input.currency,
        contactPhone: input.contactPhone ?? null,
        contactEmail: input.contactEmail ?? null,
        expiringSoonDays: input.expiringSoonDays,
        ...(input.autoCheckoutHours !== undefined && { autoCheckoutHours: input.autoCheckoutHours }),
      },
    });
    await audit(
      req,
      {
        action: 'tenant.settings_updated',
        entityType: 'Tenant',
        entityId: tenantId,
        metadata: {
          before: toTenantDto(before),
          after: toTenantDto(updated),
        } as unknown as Prisma.InputJsonValue,
      },
      tx,
    );
    return updated;
  });
  res.json(toTenantDto(after));
});
