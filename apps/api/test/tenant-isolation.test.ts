/**
 * Cross-tenant isolation (ADR-03). Gym A's staff must never read or change gym B's data,
 * whatever IDs or tenant fields they send.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/core/prisma';
import { TenantScopeViolation, tenantDb } from '../src/core/tenant-db';
import { createGym, resetDb, signIn, type Fixture } from './helpers';

let a: Fixture;
let b: Fixture;

beforeEach(async () => {
  await resetDb();
  a = await createGym('gym-a');
  b = await createGym('gym-b');
});

describe('API isolation', () => {
  it('lists only the caller’s own branches', async () => {
    const owner = await signIn(a.emails.owner);
    const res = await owner.get('/api/v1/branches?includeInactive=true');
    const ids = res.body.items.map((x: { id: string }) => x.id).sort();
    expect(ids).toEqual([a.branchA, a.branchB].sort());
  });

  it('cannot read, update or deactivate another gym’s branch (404, unchanged)', async () => {
    const owner = await signIn(a.emails.owner);
    expect((await owner.get(`/api/v1/branches/${b.branchA}`)).status).toBe(404);
    expect((await owner.patch(`/api/v1/branches/${b.branchA}`, { name: 'Hijacked' })).status).toBe(404);
    expect((await owner.patch(`/api/v1/branches/${b.branchA}`, { isActive: false })).status).toBe(404);
    const branch = await prisma.branch.findUniqueOrThrow({ where: { id: b.branchA } });
    expect(branch.name).toBe('Alpha');
    expect(branch.isActive).toBe(true);
  });

  it('ignores a tenantId smuggled into a request body', async () => {
    const owner = await signIn(a.emails.owner);
    const res = await owner.post('/api/v1/branches', { name: 'Gamma', code: 'GAM', tenantId: b.tenantId });
    expect(res.status).toBe(201);
    const created = await prisma.branch.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(created.tenantId).toBe(a.tenantId);
  });

  it('cannot see or change another gym’s staff', async () => {
    const owner = await signIn(a.emails.owner);
    const list = await owner.get('/api/v1/staff');
    const emails = list.body.items.map((s: { email: string }) => s.email);
    expect(emails.every((e: string) => e.endsWith('@gym-a.test'))).toBe(true);

    const res = await owner.patch(`/api/v1/staff/${b.memberships.reception}`, { status: 'DISABLED' });
    expect(res.status).toBe(404);
    const m = await prisma.tenantMembership.findUniqueOrThrow({ where: { id: b.memberships.reception } });
    expect(m.status).toBe('ACTIVE');
  });

  it('cannot assign staff to another gym’s branch', async () => {
    const owner = await signIn(a.emails.owner);
    const invite = await owner.post('/api/v1/staff/invite', {
      name: 'Sneaky',
      email: 'sneaky@x.test',
      role: 'RECEPTIONIST',
      branchIds: [b.branchA],
    });
    expect(invite.status).toBe(400);
    const update = await owner.patch(`/api/v1/staff/${a.memberships.reception}`, { branchIds: [b.branchB] });
    expect(update.status).toBe(400);
  });

  it('audit logs only show the caller’s gym', async () => {
    const ownerA = await signIn(a.emails.owner);
    await signIn(b.emails.owner); // creates an auth.login audit row in gym B
    const res = await ownerA.get('/api/v1/audit-logs');
    expect(res.status).toBe(200);
    const rows = await prisma.auditLog.findMany({ where: { id: { in: res.body.items.map((x: { id: string }) => x.id) } } });
    expect(rows.every((r) => r.tenantId === a.tenantId)).toBe(true);
  });

  it('settings changes only affect the caller’s gym', async () => {
    const owner = await signIn(a.emails.owner);
    const res = await owner.patch('/api/v1/tenant', {
      name: 'Renamed A',
      timezone: 'Asia/Dubai',
      currency: 'AED',
      expiringSoonDays: 10,
    });
    expect(res.status).toBe(200);
    const other = await prisma.tenant.findUniqueOrThrow({ where: { id: b.tenantId } });
    expect(other.name).toBe('Gym gym-b');
  });
});

describe('tenantDb scoping', () => {
  it('scopes reads, counts and updates to the tenant', async () => {
    const db = tenantDb(a.tenantId);
    expect(await db.branch.findUnique({ where: { id: b.branchA } })).toBeNull();
    expect(await db.branch.count()).toBe(2);
    const res = await db.branch.updateMany({ data: { address: 'scoped' } });
    expect(res.count).toBe(2);
    expect((await prisma.branch.findUniqueOrThrow({ where: { id: b.branchA } })).address).toBe('');
  });

  it('refuses to create rows for another tenant', async () => {
    const db = tenantDb(a.tenantId);
    await expect(
      db.branch.create({ data: { tenantId: b.tenantId, name: 'X', code: 'XX' } }),
    ).rejects.toBeInstanceOf(TenantScopeViolation);
  });

  it('database rejects a membership-branch link across tenants (composite FK)', async () => {
    await expect(
      prisma.membershipBranch.create({
        data: { tenantId: a.tenantId, membershipId: a.memberships.reception, branchId: b.branchA },
      }),
    ).rejects.toThrow();
  });
});
