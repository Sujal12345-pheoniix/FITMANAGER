import { PrismaClient } from '@prisma/client';
import { isProduction } from './config';

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

/** Unscoped client. Use only in auth/platform code; tenant data goes through `tenantDb`. */
export const prisma =
  globalForPrisma.prisma ?? new PrismaClient({ log: isProduction ? ['error'] : ['warn', 'error'] });

if (!isProduction) globalForPrisma.prisma = prisma;
