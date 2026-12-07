/**
 * Development seed: one platform admin and one demo gym with a full staff team.
 * Idempotent — safe to run repeatedly. Refuses to run with NODE_ENV=production.
 *
 * Every seeded account uses the password in SEED_PASSWORD, or the default below.
 * These are development-only credentials (documented in README.md).
 */
import { PrismaClient, type TenantRole } from '@prisma/client';
import { hash } from '@node-rs/argon2';

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to seed a production database.');
  process.exit(1);
}

const prisma = new PrismaClient();
const PASSWORD = process.env.SEED_PASSWORD ?? 'FitManager@Dev2026';

async function upsertUser(email: string, name: string, passwordHash: string, platformRole?: 'SUPER_ADMIN') {
  return prisma.user.upsert({
    where: { email },
    update: { name, passwordHash, status: 'ACTIVE', failedLoginCount: 0, lockedUntil: null },
    create: { email, name, passwordHash, platformRole: platformRole ?? null },
  });
}

async function main() {
  const passwordHash = await hash(PASSWORD, { memoryCost: 19_456, timeCost: 2, parallelism: 1 });

  await upsertUser('admin@fitmanager.test', 'Platform Admin', passwordHash, 'SUPER_ADMIN');

  const tenant = await prisma.tenant.upsert({
    where: { slug: 'iron-temple' },
    update: {},
    create: {
      name: 'Iron Temple Fitness',
      slug: 'iron-temple',
      timezone: 'Asia/Kolkata',
      currency: 'INR',
      contactPhone: '+919820000000',
      contactEmail: 'hello@irontemple.test',
    },
  });

  const branchData = [
    { code: 'AND', name: 'Andheri West', address: 'Link Road, Andheri West, Mumbai 400053' },
    { code: 'BAN', name: 'Bandra', address: 'Hill Road, Bandra West, Mumbai 400050' },
  ];
  const branches: Record<string, string> = {};
  for (const b of branchData) {
    const row = await prisma.branch.upsert({
      where: { tenantId_code: { tenantId: tenant.id, code: b.code } },
      update: {},
      create: { tenantId: tenant.id, ...b, phone: '+919820000001' },
    });
    branches[b.code] = row.id;
  }

  const team: { email: string; name: string; role: TenantRole; branches: string[] }[] = [
    { email: 'owner@irontemple.test', name: 'Rohan Mehta', role: 'OWNER', branches: ['AND', 'BAN'] },
    { email: 'manager@irontemple.test', name: 'Priya Nair', role: 'MANAGER', branches: ['AND', 'BAN'] },
    { email: 'reception@irontemple.test', name: 'Aman Verma', role: 'RECEPTIONIST', branches: ['AND'] },
    { email: 'trainer@irontemple.test', name: 'Kabir Singh', role: 'TRAINER', branches: ['AND'] },
  ];

  for (const t of team) {
    const user = await upsertUser(t.email, t.name, passwordHash);
    const membership = await prisma.tenantMembership.upsert({
      where: { userId_tenantId: { userId: user.id, tenantId: tenant.id } },
      update: { role: t.role, status: 'ACTIVE' },
      create: { userId: user.id, tenantId: tenant.id, role: t.role, status: 'ACTIVE' },
    });
    await prisma.membershipBranch.deleteMany({ where: { membershipId: membership.id } });
    await prisma.membershipBranch.createMany({
      data: t.branches.map((code) => ({
        tenantId: tenant.id,
        membershipId: membership.id,
        branchId: branches[code]!,
      })),
    });
  }

  // Membership plans (prices in INR, GST-inclusive). Existing plans are left as they are.
  await prisma.tenant.update({ where: { id: tenant.id }, data: { receiptPrefix: 'IT' } });
  const plans = [
    { name: 'Monthly', durationValue: 1, durationUnit: 'MONTH', price: '1500', maxFreezeDays: 0, maxFreezeCount: 0 },
    { name: 'Quarterly', durationValue: 3, durationUnit: 'MONTH', price: '4000', maxFreezeDays: 15, maxFreezeCount: 1 },
    { name: 'Half-yearly', durationValue: 6, durationUnit: 'MONTH', price: '7000', maxFreezeDays: 30, maxFreezeCount: 2 },
    { name: 'Yearly', durationValue: 1, durationUnit: 'YEAR', price: '12000', maxFreezeDays: 45, maxFreezeCount: 3 },
  ] as const;
  for (const p of plans) {
    await prisma.membershipPlan.upsert({
      where: { tenantId_name: { tenantId: tenant.id, name: p.name } },
      update: {},
      create: { tenantId: tenant.id, ...p, registrationFee: '500', taxRatePercent: '18', taxInclusive: true },
    });
  }

  console.log(`Seeded tenant "${tenant.name}" with ${team.length} staff, 2 branches and ${plans.length} plans.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
