/** Role-based access and branch scoping (ADR-05). */
import { beforeEach, describe, expect, it } from 'vitest';
import { createGym, resetDb, signIn, type Fixture } from './helpers';

let gym: Fixture;

beforeEach(async () => {
  await resetDb();
  gym = await createGym('perm');
});

describe('permission guards', () => {
  it('only the owner can create branches', async () => {
    for (const who of ['manager', 'reception', 'trainer'] as const) {
      const c = await signIn(gym.emails[who]);
      const res = await c.post('/api/v1/branches', { name: `B-${who}`, code: 'ZZ' });
      expect(res.status, who).toBe(403);
    }
    const owner = await signIn(gym.emails.owner);
    expect((await owner.post('/api/v1/branches', { name: 'Gamma', code: 'GAM' })).status).toBe(201);
  });

  it('only the owner can invite or change staff', async () => {
    for (const who of ['manager', 'reception'] as const) {
      const c = await signIn(gym.emails[who]);
      const invite = await c.post('/api/v1/staff/invite', {
        name: 'New',
        email: `new-${who}@perm.test`,
        role: 'RECEPTIONIST',
        branchIds: [gym.branchA],
      });
      expect(invite.status, who).toBe(403);
      const patch = await c.patch(`/api/v1/staff/${gym.memberships.trainer}`, { status: 'DISABLED' });
      expect(patch.status, who).toBe(403);
    }
  });

  it('nobody can modify the owner account through staff endpoints', async () => {
    const owner = await signIn(gym.emails.owner);
    const res = await owner.patch(`/api/v1/staff/${gym.memberships.owner}`, { status: 'DISABLED' });
    expect(res.status).toBe(403);
  });

  it('an owner cannot grant the OWNER role', async () => {
    const owner = await signIn(gym.emails.owner);
    const res = await owner.patch(`/api/v1/staff/${gym.memberships.manager}`, { role: 'OWNER' });
    expect(res.status).toBe(400); // rejected by validation: OWNER is not a staff role
  });

  it('managers can view staff; receptionists and trainers cannot', async () => {
    expect((await (await signIn(gym.emails.manager)).get('/api/v1/staff')).status).toBe(200);
    expect((await (await signIn(gym.emails.reception)).get('/api/v1/staff')).status).toBe(403);
    expect((await (await signIn(gym.emails.trainer)).get('/api/v1/staff')).status).toBe(403);
  });

  it('only owner and manager can read the audit log; only owner can change settings', async () => {
    expect((await (await signIn(gym.emails.manager)).get('/api/v1/audit-logs')).status).toBe(200);
    expect((await (await signIn(gym.emails.reception)).get('/api/v1/audit-logs')).status).toBe(403);
    const manager = await signIn(gym.emails.manager);
    const res = await manager.patch('/api/v1/tenant', {
      name: 'X',
      timezone: 'Asia/Kolkata',
      currency: 'INR',
      expiringSoonDays: 7,
    });
    expect(res.status).toBe(403);
  });

  it('session permissions for a receptionist exclude finance', async () => {
    const c = await signIn(gym.emails.reception);
    expect(c.session!.permissions).toContain('payments.record');
    expect(c.session!.permissions).not.toContain('finance.view');
    expect(c.session!.permissions).not.toContain('payments.refund');
  });
});

describe('branch scoping', () => {
  it('a receptionist sees only assigned branches', async () => {
    const c = await signIn(gym.emails.reception);
    expect(c.session!.branches.map((b) => b.id)).toEqual([gym.branchA]);
    const list = await c.get('/api/v1/branches');
    expect(list.body.items.map((b: { id: string }) => b.id)).toEqual([gym.branchA]);
    expect((await c.get(`/api/v1/branches/${gym.branchB}`)).status).toBe(404);
  });

  it('an owner sees every active branch, plus inactive ones on request', async () => {
    const owner = await signIn(gym.emails.owner);
    await owner.patch(`/api/v1/branches/${gym.branchB}`, { isActive: false });
    expect((await owner.get('/api/v1/branches')).body.items).toHaveLength(1);
    expect((await owner.get('/api/v1/branches?includeInactive=true')).body.items).toHaveLength(2);
  });

  it('the last active branch cannot be deactivated', async () => {
    const owner = await signIn(gym.emails.owner);
    expect((await owner.patch(`/api/v1/branches/${gym.branchB}`, { isActive: false })).status).toBe(200);
    expect((await owner.patch(`/api/v1/branches/${gym.branchA}`, { isActive: false })).status).toBe(400);
  });

  it('branch codes are unique per gym with a field-level error', async () => {
    const owner = await signIn(gym.emails.owner);
    const res = await owner.post('/api/v1/branches', { name: 'Another', code: 'alp' });
    expect(res.status).toBe(409);
    expect(res.body.error.fields.code).toBeDefined();
  });
});
