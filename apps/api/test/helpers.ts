import type { SessionDto } from '@fitmanager/shared';
import type { TenantRole } from '@prisma/client';
import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/core/prisma';
import { hashPassword } from '../src/core/security';

export const app = createApp();
export const ORIGIN = 'http://localhost:3000';
export const PASSWORD = 'Test-password-123';

let passwordHash: string | undefined;

export async function resetDb() {
  await prisma.$executeRawUnsafe(
    'TRUNCATE "PushSubscription","SupportMessage","SupportTicket","RenewalRequest","CheckIn","TrainingSession","TrainerPayout","ExpenseAttachment","Expense","ExpenseCategory","TrainerAssignment","TrainerShift","Trainer","WebhookEvent","NotificationEvent","Notification","NotificationRule","NotificationTemplate","ReminderRun","ImportJob","IdempotencyKey","LedgerEntry","Refund","Payment","SubscriptionAdjustment","Subscription","Member","PlanBranch","MembershipPlan","AuditLog","AuthToken","Session","MembershipBranch","TenantMembership","Branch","User","Tenant" CASCADE',
  );
}

export interface Fixture {
  tenantId: string;
  branchA: string;
  branchB: string;
  emails: Record<'owner' | 'manager' | 'reception' | 'trainer', string>;
  memberships: Record<'owner' | 'manager' | 'reception' | 'trainer', string>;
}

/** A gym with two branches and four staff. Reception and trainer only have branch A. */
export async function createGym(slug: string): Promise<Fixture> {
  passwordHash ??= await hashPassword(PASSWORD);
  const tenant = await prisma.tenant.create({ data: { name: `Gym ${slug}`, slug } });
  const a = await prisma.branch.create({ data: { tenantId: tenant.id, name: 'Alpha', code: 'ALP' } });
  const b = await prisma.branch.create({ data: { tenantId: tenant.id, name: 'Beta', code: 'BET' } });

  const roles: [keyof Fixture['emails'], TenantRole, string[]][] = [
    ['owner', 'OWNER', [a.id, b.id]],
    ['manager', 'MANAGER', [a.id, b.id]],
    ['reception', 'RECEPTIONIST', [a.id]],
    ['trainer', 'TRAINER', [a.id]],
  ];
  const emails = {} as Fixture['emails'];
  const memberships = {} as Fixture['memberships'];
  for (const [key, role, branchIds] of roles) {
    const email = `${key}@${slug}.test`;
    const user = await prisma.user.create({ data: { email, name: `${key} ${slug}`, passwordHash } });
    const m = await prisma.tenantMembership.create({
      data: {
        tenantId: tenant.id,
        userId: user.id,
        role,
        status: 'ACTIVE',
      },
    });
    await prisma.membershipBranch.createMany({
      data: branchIds.map((branchId) => ({ tenantId: tenant.id, membershipId: m.id, branchId })),
    });
    emails[key] = email;
    memberships[key] = m.id;
  }
  return { tenantId: tenant.id, branchA: a.id, branchB: b.id, emails, memberships };
}

/** A signed-in HTTP client that sends the Origin and CSRF headers a browser would. */
export class Client {
  readonly agent = request.agent(app);
  csrf = '';
  session: SessionDto | null = null;

  async login(email: string, password = PASSWORD) {
    const res = await this.agent.post('/api/v1/auth/login').set('Origin', ORIGIN).send({ email, password });
    if (res.status === 200) {
      this.session = res.body as SessionDto;
      this.csrf = this.session.csrfToken;
    }
    return res;
  }

  get(url: string) {
    return this.agent.get(url);
  }
  post(url: string, body?: object) {
    return this.agent.post(url).set('Origin', ORIGIN).set('X-CSRF-Token', this.csrf).send(body);
  }
  patch(url: string, body?: object) {
    return this.agent.patch(url).set('Origin', ORIGIN).set('X-CSRF-Token', this.csrf).send(body);
  }
  put(url: string, body?: object) {
    return this.agent.put(url).set('Origin', ORIGIN).set('X-CSRF-Token', this.csrf).send(body);
  }
  delete(url: string) {
    return this.agent.delete(url).set('Origin', ORIGIN).set('X-CSRF-Token', this.csrf);
  }
}

export async function signIn(email: string): Promise<Client> {
  const c = new Client();
  const res = await c.login(email);
  if (res.status !== 200) throw new Error(`login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
  return c;
}
