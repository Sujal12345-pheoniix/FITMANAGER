/** Staff invitation lifecycle. */
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/core/prisma';
import { Client, ORIGIN, app, createGym, resetDb, signIn, type Fixture } from './helpers';

let gym: Fixture;

beforeEach(async () => {
  await resetDb();
  gym = await createGym('staff');
});

function tokenFrom(url: string) {
  return url.split('/invite/')[1]!;
}

async function invite(owner: Client, email = 'new.desk@staff.test') {
  const res = await owner.post('/api/v1/staff/invite', {
    name: 'New Desk',
    email,
    role: 'RECEPTIONIST',
    branchIds: [gym.branchB],
  });
  expect(res.status).toBe(201);
  return res.body as { staff: { membershipId: string; status: string }; inviteUrl: string; emailSent: boolean };
}

describe('staff invitations', () => {
  it('invite → preview → accept → signed in with the right role and branch', async () => {
    const owner = await signIn(gym.emails.owner);
    const inv = await invite(owner);
    expect(inv.staff.status).toBe('INVITED');
    expect(inv.emailSent).toBe(false); // email is not configured in tests, and the API says so
    const token = tokenFrom(inv.inviteUrl);

    const preview = await request(app).get(`/api/v1/auth/invite/${token}`);
    expect(preview.status).toBe(200);
    expect(preview.body).toMatchObject({ email: 'new.desk@staff.test', role: 'RECEPTIONIST', gymName: 'Gym staff' });

    // Cannot sign in before accepting (no password yet).
    expect((await new Client().login('new.desk@staff.test', 'Whatever-123')).status).toBe(401);

    const accept = await request(app)
      .post('/api/v1/auth/invite/accept')
      .set('Origin', ORIGIN)
      .send({ token, name: 'Neha Desk', password: 'Desk-password-42' });
    expect(accept.status).toBe(200);
    expect(accept.body.role).toBe('RECEPTIONIST');
    expect(accept.body.user.name).toBe('Neha Desk');
    expect(accept.body.branches.map((b: { id: string }) => b.id)).toEqual([gym.branchB]);

    // Single use.
    const again = await request(app)
      .post('/api/v1/auth/invite/accept')
      .set('Origin', ORIGIN)
      .send({ token, name: 'X', password: 'Desk-password-42' });
    expect(again.status).toBe(400);

    const c = new Client();
    expect((await c.login('new.desk@staff.test', 'Desk-password-42')).status).toBe(200);
  });

  it('rejects duplicate emails', async () => {
    const owner = await signIn(gym.emails.owner);
    const res = await owner.post('/api/v1/staff/invite', {
      name: 'Dup',
      email: gym.emails.manager,
      role: 'TRAINER',
      branchIds: [gym.branchA],
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('STAFF_EXISTS');
  });

  it('resending invalidates the previous link', async () => {
    const owner = await signIn(gym.emails.owner);
    const first = await invite(owner);
    const second = await owner.post(`/api/v1/staff/${first.staff.membershipId}/resend-invite`);
    expect(second.status).toBe(200);
    expect((await request(app).get(`/api/v1/auth/invite/${tokenFrom(first.inviteUrl)}`)).status).toBe(400);
    expect((await request(app).get(`/api/v1/auth/invite/${tokenFrom(second.body.inviteUrl)}`)).status).toBe(200);
  });

  it('expired invitations are rejected', async () => {
    const owner = await signIn(gym.emails.owner);
    const inv = await invite(owner);
    await prisma.authToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await request(app).get(`/api/v1/auth/invite/${tokenFrom(inv.inviteUrl)}`)).status).toBe(400);
  });

  it('disabling a staff member signs them out immediately', async () => {
    const desk = await signIn(gym.emails.reception);
    const owner = await signIn(gym.emails.owner);
    const res = await owner.patch(`/api/v1/staff/${gym.memberships.reception}`, { status: 'DISABLED' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('DISABLED');
    expect((await desk.get('/api/v1/auth/session')).status).toBe(401);
    expect((await new Client().login(gym.emails.reception)).status).toBe(403);
  });

  it('changing branch scope takes effect on next sign-in and is audited', async () => {
    const owner = await signIn(gym.emails.owner);
    const res = await owner.patch(`/api/v1/staff/${gym.memberships.reception}`, {
      branchIds: [gym.branchA, gym.branchB],
    });
    expect(res.status).toBe(200);
    const desk = await signIn(gym.emails.reception);
    expect(desk.session!.branches).toHaveLength(2);
    const log = await prisma.auditLog.findFirst({ where: { action: 'staff.updated', entityId: gym.memberships.reception } });
    expect(log).not.toBeNull();
  });
});
