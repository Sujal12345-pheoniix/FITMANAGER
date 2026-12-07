import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../src/core/prisma';
import type * as Mailer from '../src/lib/mailer';
import { MAX_FAILED_LOGINS } from '../src/modules/auth/auth.service';
import { Client, ORIGIN, PASSWORD, app, createGym, resetDb, signIn, type Fixture } from './helpers';

const sent = vi.hoisted(() => [] as { to: string; text: string }[]);
vi.mock('../src/lib/mailer', async (importOriginal) => {
  const actual = await importOriginal<typeof Mailer>();
  return {
    ...actual,
    sendMail: vi.fn(async (mail: { to: string; text: string }) => {
      sent.push(mail);
      return { sent: true };
    }),
  };
});

let gym: Fixture;

beforeEach(async () => {
  await resetDb();
  sent.length = 0;
  gym = await createGym('alpha');
});

describe('login', () => {
  it('signs in and sets an httpOnly, SameSite=Lax session cookie', async () => {
    const c = new Client();
    const res = await c.login(gym.emails.owner);
    expect(res.status).toBe(200);
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toMatch(/fm_session=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(res.body.role).toBe('OWNER');
    expect(res.body.tenant.slug).toBe('alpha');
    expect(res.body.tenant.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(res.body.branches).toHaveLength(2);
    // The raw token is never stored.
    const token = /fm_session=([^;]+)/.exec(cookie)![1]!;
    const stored = await prisma.session.findMany();
    expect(stored).toHaveLength(1);
    expect(stored[0]!.tokenHash).not.toBe(token);
  });

  it('is case-insensitive on email', async () => {
    const res = await new Client().login(gym.emails.owner.toUpperCase());
    expect(res.status).toBe(200);
  });

  it('rejects a wrong password and an unknown email with the same message', async () => {
    const a = await new Client().login(gym.emails.owner, 'wrong-password-1');
    const b = await new Client().login('nobody@nowhere.test', 'wrong-password-1');
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.error.message).toBe(b.body.error.message);
  });

  it(`locks the account after ${MAX_FAILED_LOGINS} failures, even for the right password`, async () => {
    for (let i = 0; i < MAX_FAILED_LOGINS; i++) {
      expect((await new Client().login(gym.emails.owner, 'wrong-password-1')).status).toBe(401);
    }
    const res = await new Client().login(gym.emails.owner);
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('ACCOUNT_LOCKED');
  });

  it('validates input', async () => {
    const res = await request(app).post('/api/v1/auth/login').set('Origin', ORIGIN).send({ email: 'nope' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.fields.email).toBeDefined();
  });

  it('blocks disabled users and staff of suspended gyms', async () => {
    await prisma.tenantMembership.update({ where: { id: gym.memberships.manager }, data: { status: 'DISABLED' } });
    expect((await new Client().login(gym.emails.manager)).body.error.code).toBe('NO_ACCESS');

    await prisma.tenant.update({ where: { id: gym.tenantId }, data: { status: 'SUSPENDED' } });
    expect((await new Client().login(gym.emails.owner)).body.error.code).toBe('TENANT_INACTIVE');
  });
});

describe('session lifecycle', () => {
  it('returns the session, then logs out and invalidates the cookie', async () => {
    const c = await signIn(gym.emails.owner);
    expect((await c.get('/api/v1/auth/session')).status).toBe(200);
    expect((await c.post('/api/v1/auth/logout')).status).toBe(204);
    expect((await c.get('/api/v1/auth/session')).status).toBe(401);
  });

  it('rejects an existing session as soon as the gym is suspended', async () => {
    const c = await signIn(gym.emails.owner);
    await prisma.tenant.update({ where: { id: gym.tenantId }, data: { status: 'SUSPENDED' } });
    expect((await c.get('/api/v1/branches')).status).toBe(401);
  });

  it('rejects expired sessions', async () => {
    const c = await signIn(gym.emails.owner);
    await prisma.session.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await c.get('/api/v1/auth/session')).status).toBe(401);
  });

  it('requires authentication for protected routes', async () => {
    const res = await request(app).get('/api/v1/branches');
    expect(res.status).toBe(401);
  });
});

describe('CSRF and origin protection', () => {
  it('rejects a state-changing request without the CSRF token', async () => {
    const c = await signIn(gym.emails.owner);
    const res = await c.agent.post('/api/v1/branches').set('Origin', ORIGIN).send({ name: 'Gamma', code: 'GAM' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF_INVALID');
  });

  it('rejects a CSRF token from a different session', async () => {
    const victim = await signIn(gym.emails.owner);
    const attacker = await signIn(gym.emails.manager);
    victim.csrf = attacker.csrf;
    expect((await victim.post('/api/v1/branches', { name: 'Gamma', code: 'GAM' })).status).toBe(403);
  });

  it('rejects requests from origins that are not allowed', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', 'https://evil.example')
      .send({ email: gym.emails.owner, password: PASSWORD });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
  });
});

describe('password reset', () => {
  it('resets via the emailed link once, and signs out existing sessions', async () => {
    const existing = await signIn(gym.emails.owner);
    const forgot = await request(app)
      .post('/api/v1/auth/password/forgot')
      .set('Origin', ORIGIN)
      .send({ email: gym.emails.owner });
    expect(forgot.status).toBe(202);
    expect(sent).toHaveLength(1);
    const token = /reset-password\/([A-Za-z0-9_-]+)/.exec(sent[0]!.text)![1]!;

    const reset = () =>
      request(app)
        .post('/api/v1/auth/password/reset')
        .set('Origin', ORIGIN)
        .send({ token, password: 'Brand-new-pass-9' });
    expect((await reset()).status).toBe(204);
    expect((await reset()).status).toBe(400); // single use

    expect((await existing.get('/api/v1/auth/session')).status).toBe(401);
    expect((await new Client().login(gym.emails.owner)).status).toBe(401);
    expect((await new Client().login(gym.emails.owner, 'Brand-new-pass-9')).status).toBe(200);
  });

  it('gives the same answer for unknown emails and sends nothing', async () => {
    const res = await request(app)
      .post('/api/v1/auth/password/forgot')
      .set('Origin', ORIGIN)
      .send({ email: 'ghost@nowhere.test' });
    expect(res.status).toBe(202);
    expect(sent).toHaveLength(0);
  });

  it('enforces password strength on reset', async () => {
    const res = await request(app)
      .post('/api/v1/auth/password/reset')
      .set('Origin', ORIGIN)
      .send({ token: 'x'.repeat(43), password: 'short' });
    expect(res.status).toBe(400);
    expect(res.body.error.fields.password).toBeDefined();
  });
});

describe('change password', () => {
  it('requires the current password and keeps only the current session', async () => {
    const other = await signIn(gym.emails.owner);
    const c = await signIn(gym.emails.owner);
    expect(
      (await c.post('/api/v1/auth/password/change', { currentPassword: 'nope', newPassword: 'Another-pass-77' }))
        .status,
    ).toBe(400);
    expect(
      (await c.post('/api/v1/auth/password/change', { currentPassword: PASSWORD, newPassword: 'Another-pass-77' }))
        .status,
    ).toBe(204);
    expect((await c.get('/api/v1/auth/session')).status).toBe(200);
    expect((await other.get('/api/v1/auth/session')).status).toBe(401);
  });
});
