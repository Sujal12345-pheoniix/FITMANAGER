/**
 * Phase 5: the member app. Invite and sign-up, what a member can and cannot see, the rotating
 * check-in code, renewal requests through the staff queue, support conversations, the app inbox
 * with web push, and switching access off.
 */
import {
  appCodeWindow,
  type AppInviteResultDto,
  type AppNotificationListDto,
  type MemberCardCodeDto,
  type MemberCreateResultDto,
  type MemberDetailDto,
  type MemberHomeDto,
  type MemberProfileDto,
  type MemberVisitsDto,
  type PlanDto,
  type PortalPaymentDto,
  type PortalPlanDto,
  type ReceiptDto,
  type RenewalRequestDto,
  type RequestsSummaryDto,
  type SupportTicketDetailDto,
  type SupportTicketDto,
} from '@fitmanager/shared';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/core/prisma';
import { appCode } from '../src/modules/attendance/card';
import { deliverNotification } from '../src/modules/messaging/deliver';
import { setPushSenderForTest } from '../src/lib/push';
import { app, Client, createGym, type Fixture, ORIGIN, resetDb, signIn } from './helpers';

let gym: Fixture;
let owner: Client;
let plan: PlanDto;
let seq = 0;

const MEMBER_PASSWORD = 'Member-password-77';

beforeEach(async () => {
  await resetDb();
  gym = await createGym('app');
  owner = await signIn(gym.emails.owner);
  const res = await owner.post('/api/v1/plans', { name: 'Monthly', durationValue: 1, durationUnit: 'MONTH', price: '2000' });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  plan = res.body as PlanDto;
});

afterEach(() => setPushSenderForTest(null));

/** A paid-up member at branch A (or B). */
async function createMember(opts: { branch?: 'A' | 'B'; email?: string | null } = {}) {
  seq++;
  const res = await owner.post('/api/v1/members', {
    fullName: `Asha Member${seq}`,
    phone: `98100${String(seq).padStart(5, '0')}`,
    email: opts.email === undefined ? `asha${seq}@member.test` : (opts.email ?? undefined),
    homeBranchId: opts.branch === 'B' ? gym.branchB : gym.branchA,
    sale: { planId: plan.id, payment: { amount: '2000', method: 'CASH' } },
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as MemberCreateResultDto;
}

const tokenFrom = (url: string) => url.split('/invite/')[1]!;

/** Invites the member, accepts the invite and returns their signed-in client. */
async function memberApp(memberId: string, staff = owner): Promise<{ client: Client; invite: AppInviteResultDto }> {
  const inv = await staff.post(`/api/v1/members/${memberId}/app-invite`);
  expect(inv.status, JSON.stringify(inv.body)).toBe(201);
  const invite = inv.body as AppInviteResultDto;
  const client = new Client();
  const accept = await client.agent
    .post('/api/v1/auth/invite/accept')
    .set('Origin', ORIGIN)
    .send({ token: tokenFrom(invite.inviteUrl), name: 'Asha', password: MEMBER_PASSWORD });
  expect(accept.status, JSON.stringify(accept.body)).toBe(200);
  client.session = accept.body;
  client.csrf = accept.body.csrfToken;
  return { client, invite };
}

// ------------------------------------------------------------------------------ access

describe('member app access', () => {
  it('invite → sign up → member session with only portal.self; staff see the status', async () => {
    const { member } = await createMember();
    expect(member.appAccess).toEqual({ status: 'NONE', email: null, lastLoginAt: null });

    const { client, invite } = await memberApp(member.id);
    expect(invite.access.status).toBe('INVITED');
    expect(client.session!.role).toBe('MEMBER');
    expect(client.session!.permissions).toEqual(['portal.self']);

    const detail = (await owner.get(`/api/v1/members/${member.id}`)).body as MemberDetailDto;
    expect(detail.appAccess).toMatchObject({ status: 'ACTIVE', email: member.email });

    // A second invite is refused once the member uses the app.
    const again = await owner.post(`/api/v1/members/${member.id}/app-invite`);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('APP_ALREADY_ACTIVE');

    // The trainer cannot see app access (no members.write).
    const trainer = await signIn(gym.emails.trainer);
    const asTrainer = await trainer.get(`/api/v1/members/${member.id}`);
    if (asTrainer.status === 200) expect((asTrainer.body as MemberDetailDto).appAccess).toBeNull();

    const audit = await prisma.auditLog.findMany({ where: { tenantId: gym.tenantId, action: { startsWith: 'member.app_' } } });
    expect(audit.map((a) => a.action).sort()).toEqual(['member.app_invited', 'member.app_joined']);
  });

  it('needs an email, and refuses an email that already has a login', async () => {
    const { member } = await createMember({ email: null });
    const res = await owner.post(`/api/v1/members/${member.id}/app-invite`);
    expect(res.status).toBe(400);

    const { member: m2 } = await createMember({ email: gym.emails.reception });
    const taken = await owner.post(`/api/v1/members/${m2.id}/app-invite`);
    expect(taken.status).toBe(409);
    expect(taken.body.error.code).toBe('EMAIL_IN_USE');
  });

  it('resending an invite voids the earlier link', async () => {
    const { member } = await createMember();
    const first = (await owner.post(`/api/v1/members/${member.id}/app-invite`)).body as AppInviteResultDto;
    const second = await owner.post(`/api/v1/members/${member.id}/app-invite`);
    expect(second.status).toBe(201);
    expect((await request(app).get(`/api/v1/auth/invite/${tokenFrom(first.inviteUrl)}`)).status).toBe(400);
    expect((await request(app).get(`/api/v1/auth/invite/${tokenFrom((second.body as AppInviteResultDto).inviteUrl)}`)).status).toBe(200);
  });

  it('a member cannot reach any staff endpoint, and staff cannot use the member app', async () => {
    const { member } = await createMember();
    const { client } = await memberApp(member.id);
    for (const url of [
      '/api/v1/members',
      `/api/v1/members/${member.id}`,
      '/api/v1/payments',
      '/api/v1/subscriptions',
      '/api/v1/dashboard',
      '/api/v1/attendance/present',
      '/api/v1/requests/summary',
      '/api/v1/requests/support',
      '/api/v1/staff',
      '/api/v1/messaging/notifications',
    ]) {
      expect((await client.get(url)).status, url).toBe(403);
    }
    expect((await client.post('/api/v1/attendance/check-ins', { branchId: gym.branchA, memberId: member.id })).status).toBe(403);
    expect((await owner.get('/api/v1/me/home')).status).toBe(403);
  });

  it('switching access off signs the member out and blocks sign-in; switching it on restores it', async () => {
    const { member } = await createMember();
    const { client } = await memberApp(member.id);
    expect((await client.get('/api/v1/me/home')).status).toBe(200);

    const reception = await signIn(gym.emails.reception);
    const off = await reception.put(`/api/v1/members/${member.id}/app-access`, { enabled: false, reason: 'Lost phone' });
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    expect(off.body.status).toBe('DISABLED');
    expect((await client.get('/api/v1/me/home')).status).toBe(401);
    expect((await new Client().login(member.email!, MEMBER_PASSWORD)).status).toBe(403);

    const on = await reception.put(`/api/v1/members/${member.id}/app-access`, { enabled: true, reason: 'Found it' });
    expect(on.body.status).toBe('ACTIVE');
    expect((await new Client().login(member.email!, MEMBER_PASSWORD)).status).toBe(200);
  });

  it('staff only manage app access for members at their branches', async () => {
    const { member } = await createMember({ branch: 'B' });
    const reception = await signIn(gym.emails.reception);
    expect((await reception.post(`/api/v1/members/${member.id}/app-invite`)).status).toBe(404);
  });

  it('an archived member loses the app', async () => {
    const { member } = await createMember();
    const { client } = await memberApp(member.id);
    // Archiving needs no live membership; the state is what matters here.
    await prisma.member.update({ where: { id: member.id }, data: { archivedAt: new Date(), archivedReason: 'Moved away' } });
    const res = await client.get('/api/v1/me/home');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('MEMBER_ARCHIVED');
  });
});

// ------------------------------------------------------------------------------ own data

describe('the member sees their own data only', () => {
  it('home, memberships, payments and receipts', async () => {
    const { member, payment } = await createMember();
    const other = await createMember();
    const { client } = await memberApp(member.id);

    const home = (await client.get('/api/v1/me/home')).body as MemberHomeDto;
    expect(home.member).toMatchObject({ id: member.id, firstName: 'Asha', homeBranchName: 'Alpha', suspended: false });
    expect(home.current).toMatchObject({ planName: 'Monthly', status: 'ACTIVE', paymentStatus: 'PAID', amountDue: '0.00' });
    expect(home.canEnter.eligible).toBe(true);
    expect(home.balanceDue).toBe('0.00');
    expect(home.gym.name).toBe('Gym app');

    const pays = (await client.get('/api/v1/me/payments')).body as PortalPaymentDto[];
    expect(pays.map((p) => p.id)).toEqual([payment!.id]);

    const receipt = await client.get(`/api/v1/me/payments/${payment!.id}/receipt`);
    expect(receipt.status).toBe(200);
    const r = receipt.body as ReceiptDto;
    expect(r.member.memberCode).toBe(member.memberCode);
    expect(r.payment.recordedByName).toBeNull();
    expect(r.payment.notes).toBe('');

    // Another member's receipt does not exist for this member.
    expect((await client.get(`/api/v1/me/payments/${other.payment!.id}/receipt`)).status).toBe(404);
    expect((await client.get('/api/v1/me/memberships')).body).toHaveLength(1);
  });

  it('a suspended member is told to see the desk, without the staff reason', async () => {
    const { member } = await createMember();
    const { client } = await memberApp(member.id);
    await owner.post(`/api/v1/members/${member.id}/suspension`, { suspended: true, reason: 'Rude to staff' });
    const home = (await client.get('/api/v1/me/home')).body as MemberHomeDto;
    expect(home.canEnter.eligible).toBe(false);
    expect(home.canEnter.message).toBe('Your membership is on hold. Please speak to the front desk.');
    expect(JSON.stringify(home)).not.toContain('Rude');
  });

  it('visits list without staff details', async () => {
    const { member } = await createMember();
    const { client } = await memberApp(member.id);
    expect((await owner.post('/api/v1/attendance/check-ins', { branchId: gym.branchA, memberId: member.id })).status).toBe(201);
    const v = (await client.get('/api/v1/me/visits')).body as MemberVisitsDto;
    expect(v.visitsThisMonth).toBe(1);
    expect(v.items[0]).toEqual({
      id: expect.any(String),
      branchName: 'Alpha',
      checkInAt: expect.any(String),
      checkOutAt: null,
      durationMinutes: null,
    });
    expect(((await client.get('/api/v1/me/home')).body as MemberHomeDto).openVisit).toMatchObject({ branchName: 'Alpha' });
  });

  it('message preferences are the member’s own and audited', async () => {
    const { member } = await createMember();
    const { client } = await memberApp(member.id);
    const res = await client.put('/api/v1/me/preferences', { email: true, sms: false, whatsapp: true, marketing: true });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((res.body as MemberProfileDto).preferences).toEqual({ email: true, sms: false, whatsapp: true, marketing: true });
    const row = await prisma.member.findUniqueOrThrow({ where: { id: member.id } });
    expect(row.smsOptOutAt).not.toBeNull();
    expect(await prisma.auditLog.count({ where: { action: 'member.preferences_updated', entityId: member.id } })).toBe(1);
  });
});

// ------------------------------------------------------------------------------ check-in code

describe('rotating check-in code', () => {
  it('the desk accepts the current code; old codes expire and a reissued card voids them', async () => {
    const { member } = await createMember();
    const { client } = await memberApp(member.id);
    const code = (await client.get('/api/v1/me/card-code')).body as MemberCardCodeDto;
    expect(code.token).toMatch(/^FMA1\./);
    expect(code.qrSvg).toContain('<svg');
    expect(new Date(code.refreshAt).getTime()).toBeGreaterThan(Date.now());

    const ok = await owner.post('/api/v1/attendance/check-ins', { branchId: gym.branchA, cardToken: code.token });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.checkIn.method).toBe('QR');

    // Three windows old: expired.
    const old = appCode(gym.tenantId, member.id, 1, appCodeWindow() - 3);
    const expired = await owner.get(`/api/v1/attendance/eligibility?branchId=${gym.branchA}&cardToken=${encodeURIComponent(old)}`);
    expect(expired.status).toBe(422);
    expect(expired.body.error.code).toBe('CODE_EXPIRED');

    // A code from another gym's key is not valid.
    const forged = appCode('00000000-0000-7000-8000-000000000000', member.id, 1);
    const bad = await owner.get(`/api/v1/attendance/eligibility?branchId=${gym.branchA}&cardToken=${encodeURIComponent(forged)}`);
    expect(bad.status).toBe(400);

    const fresh = ((await client.get('/api/v1/me/card-code')).body as MemberCardCodeDto).token;
    expect((await owner.post(`/api/v1/attendance/members/${member.id}/card/reissue`, { reason: 'Card lost' })).status).toBe(200);
    const replaced = await owner.get(`/api/v1/attendance/eligibility?branchId=${gym.branchA}&cardToken=${encodeURIComponent(fresh)}`);
    expect(replaced.status).toBe(422);
    expect(replaced.body.error.code).toBe('CARD_REPLACED');
    // The app picks up the new version on its next code.
    const next = ((await client.get('/api/v1/me/card-code')).body as MemberCardCodeDto).token;
    expect(next).toContain(`.${member.id}.2.`);
  });
});

// ------------------------------------------------------------------------------ renewals

async function inbox(client: Client) {
  return (await client.get('/api/v1/me/notifications')).body as AppNotificationListDto;
}

/** Runs delivery for the member's pending app messages, as the worker would. */
async function deliverApp(memberId: string) {
  const rows = await prisma.notification.findMany({ where: { memberId, channel: 'APP', status: 'PENDING' } });
  for (const n of rows) await deliverNotification(n.id);
  return rows.length;
}

describe('renewal requests', () => {
  it('member asks → desk sells with the request → request completed and the member is told', async () => {
    const { member } = await createMember();
    const { client } = await memberApp(member.id);

    const plans = (await client.get('/api/v1/me/plans')).body as PortalPlanDto[];
    expect(plans.map((p) => p.id)).toEqual([plan.id]);
    expect(plans[0]).toMatchObject({ total: '2000.00', registrationFee: '0.00' });

    const created = await client.post('/api/v1/me/renewal-requests', { planId: plan.id, note: 'Same as before' });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const req = created.body as RenewalRequestDto;
    expect(req).toMatchObject({ status: 'OPEN', handledBy: null });

    const dup = await client.post('/api/v1/me/renewal-requests', { planId: plan.id });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('RENEWAL_ALREADY_OPEN');

    const reception = await signIn(gym.emails.reception);
    expect(((await reception.get('/api/v1/requests/summary')).body as RequestsSummaryDto).openRenewals).toBe(1);
    const queue = (await reception.get('/api/v1/requests/renewals')).body as RenewalRequestDto[];
    expect(queue.map((r) => r.id)).toEqual([req.id]);

    // No money moves when the member asks: the desk sells and takes payment.
    const sale = await reception.post(`/api/v1/members/${member.id}/subscriptions`, {
      planId: plan.id,
      confirmDuplicate: true,
      renewalRequestId: req.id,
      payment: { amount: '2000', method: 'UPI' },
    });
    expect(sale.status, JSON.stringify(sale.body)).toBe(201);

    const after = (await client.get('/api/v1/me/renewal-requests')).body as RenewalRequestDto[];
    expect(after[0]).toMatchObject({ status: 'COMPLETED', subscriptionId: sale.body.subscription.id, handledBy: null });
    expect(((await reception.get('/api/v1/requests/renewals?status=COMPLETED')).body as RenewalRequestDto[])[0]!.handledBy).toBe('reception app');

    expect(await deliverApp(member.id)).toBe(1);
    const box = await inbox(client);
    expect(box.unread).toBe(1);
    expect(box.items[0]).toMatchObject({ title: 'Membership renewed', read: false });

    // A second sale cannot complete the same request.
    const twice = await reception.post(`/api/v1/members/${member.id}/subscriptions`, {
      planId: plan.id,
      confirmDuplicate: true,
      renewalRequestId: req.id,
    });
    expect(twice.status).toBe(409);
  });

  it('desk declines with a reason the member sees; the member can cancel an open request', async () => {
    const { member } = await createMember();
    const { client } = await memberApp(member.id);
    const req = (await client.post('/api/v1/me/renewal-requests', { planId: plan.id })).body as RenewalRequestDto;

    const declined = await owner.post(`/api/v1/requests/renewals/${req.id}/decline`, { reason: 'Please clear dues first' });
    expect(declined.status, JSON.stringify(declined.body)).toBe(200);
    await deliverApp(member.id);
    expect((await inbox(client)).items[0]!.body).toContain('Please clear dues first');
    expect((await owner.post(`/api/v1/requests/renewals/${req.id}/decline`, { reason: 'Again' })).status).toBe(409);

    const second = (await client.post('/api/v1/me/renewal-requests', { planId: plan.id })).body as RenewalRequestDto;
    const cancel = await client.post(`/api/v1/me/renewal-requests/${second.id}/cancel`);
    expect(cancel.status).toBe(200);
    expect(cancel.body.status).toBe('CANCELLED');
    expect((await client.post(`/api/v1/me/renewal-requests/${second.id}/cancel`)).status).toBe(409);
  });

  it('a request for a plan not sold at the member’s branch is refused, and staff see only their branches', async () => {
    const onlyB = (
      await owner.post('/api/v1/plans', { name: 'Beta only', durationValue: 1, durationUnit: 'MONTH', price: '999', branchIds: [gym.branchB] })
    ).body as PlanDto;
    const { member } = await createMember();
    const { client } = await memberApp(member.id);
    expect((await client.post('/api/v1/me/renewal-requests', { planId: onlyB.id })).status).toBe(400);

    const { member: bMember } = await createMember({ branch: 'B' });
    const { client: bClient } = await memberApp(bMember.id);
    expect((await bClient.post('/api/v1/me/renewal-requests', { planId: onlyB.id })).status).toBe(201);
    const reception = await signIn(gym.emails.reception);
    expect((await reception.get('/api/v1/requests/renewals')).body).toEqual([]);
  });
});

// ------------------------------------------------------------------------------ support

describe('support requests', () => {
  it('member writes → staff reply and resolve → member reply reopens it', async () => {
    const { member } = await createMember();
    const { client } = await memberApp(member.id);
    const created = await client.post('/api/v1/me/support', { category: 'FACILITIES', subject: 'Shower is cold', message: 'Since Monday.' });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const t = created.body as SupportTicketDetailDto;
    expect(t).toMatchObject({ status: 'OPEN', awaitingReply: true, messageCount: 1 });

    const reception = await signIn(gym.emails.reception);
    expect(((await reception.get('/api/v1/requests/summary')).body as RequestsSummaryDto).awaitingSupport).toBe(1);
    const trainer = await signIn(gym.emails.trainer);
    expect((await trainer.get('/api/v1/requests/support')).status).toBe(403);

    const reply = await reception.post(`/api/v1/requests/support/${t.id}/messages`, { message: 'Fixed the heater today.', resolve: true });
    expect(reply.status, JSON.stringify(reply.body)).toBe(201);
    const staffView = reply.body as SupportTicketDetailDto;
    expect(staffView).toMatchObject({ status: 'RESOLVED', awaitingReply: false });
    expect(staffView.messages[1]!.authorName).toBe('reception app');

    const memberView = (await client.get(`/api/v1/me/support/${t.id}`)).body as SupportTicketDetailDto;
    // Members see the gym, not the staff member.
    expect(memberView.messages.map((m) => m.authorName)).toEqual([member.fullName, 'Gym app']);
    await deliverApp(member.id);
    expect((await inbox(client)).items[0]!.title).toBe('Reply: Shower is cold');

    const back = await client.post(`/api/v1/me/support/${t.id}/messages`, { message: 'Still cold!', resolve: true });
    expect(back.status).toBe(201);
    expect(back.body).toMatchObject({ status: 'OPEN', awaitingReply: true, messageCount: 3 });
  });

  it('a member cannot read another member’s request', async () => {
    const a = await createMember();
    const b = await createMember();
    const { client: ca } = await memberApp(a.member.id);
    const { client: cb } = await memberApp(b.member.id);
    const t = (await ca.post('/api/v1/me/support', { category: 'OTHER', subject: 'Locker', message: 'Locker 12 jammed' })).body as SupportTicketDto;
    expect((await cb.get(`/api/v1/me/support/${t.id}`)).status).toBe(404);
    expect((await cb.post(`/api/v1/me/support/${t.id}/messages`, { message: 'hi' })).status).toBe(404);
    expect((await cb.get('/api/v1/me/support')).body).toEqual([]);
  });
});

// ------------------------------------------------------------------------------ inbox and push

describe('app inbox and web push', () => {
  const sub = (n: number) => ({
    endpoint: `https://push.example.test/send/device-${n}`,
    keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) },
  });

  it('pushes to the member’s devices, drops gone ones, and marks read', async () => {
    const sent: string[] = [];
    setPushSenderForTest(async (s) => {
      if (s.endpoint.endsWith('device-2')) throw Object.assign(new Error('gone'), { statusCode: 410 });
      sent.push(s.endpoint);
    });
    const { member } = await createMember();
    const { client } = await memberApp(member.id);
    expect(((await client.get('/api/v1/me/profile')).body as MemberProfileDto).pushPublicKey).not.toBeUndefined();
    expect((await client.post('/api/v1/me/push-subscriptions', sub(1))).status).toBe(204);
    expect((await client.post('/api/v1/me/push-subscriptions', sub(2))).status).toBe(204);
    expect((await client.post('/api/v1/me/push-subscriptions', { endpoint: 'http://insecure.test/x', keys: sub(3).keys })).status).toBe(400);

    const t = (await client.post('/api/v1/me/support', { category: 'OTHER', subject: 'Hello', message: 'Hi' })).body as SupportTicketDto;
    await owner.post(`/api/v1/requests/support/${t.id}/messages`, { message: 'Hello back' });
    await deliverApp(member.id);

    expect(sent).toEqual([sub(1).endpoint]);
    expect(await prisma.pushSubscription.count({ where: { userId: client.session!.user.id } })).toBe(1);
    const row = await prisma.notification.findFirstOrThrow({ where: { memberId: member.id, channel: 'APP' } });
    expect(row.status).toBe('SENT');

    const box = await inbox(client);
    expect(box.unread).toBe(1);
    const read = await client.post('/api/v1/me/notifications/read', {});
    expect(read.body).toEqual({ updated: 1 });
    expect((await inbox(client)).unread).toBe(0);
  });

  it('members without the app get no app messages', async () => {
    const { member } = await createMember();
    const other = await createMember();
    const { client } = await memberApp(member.id);
    const req = (await client.post('/api/v1/me/renewal-requests', { planId: plan.id })).body as RenewalRequestDto;
    await owner.post(`/api/v1/requests/renewals/${req.id}/decline`, { reason: 'Not now' });
    expect(await prisma.notification.count({ where: { memberId: other.member.id, channel: 'APP' } })).toBe(0);
    expect(await prisma.notification.count({ where: { memberId: member.id, channel: 'APP' } })).toBe(1);
  });
});
