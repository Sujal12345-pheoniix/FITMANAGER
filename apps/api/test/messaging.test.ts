/**
 * Phase 3: templates, automations, the outbox, delivery, consent, reminders, manual sends,
 * WhatsApp webhooks and member imports. Messages go to fake or simulated providers.
 */
import { createHmac } from 'node:crypto';
import {
  addDays,
  type CalendarDate,
  diffCalendarDays,
  type ImportJobDto,
  type MemberCreateResultDto,
  type MemberDetailDto,
  type NotificationDetailDto,
  type NotificationListDto,
  periodEndDate,
  type PlanDto,
  type RuleDto,
  type SendPreviewDto,
  type SendResultDto,
  type TemplateDto,
  todayIn,
} from '@fitmanager/shared';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/core/prisma';
import { processImportJob } from '../src/modules/members/import';
import { deliverNotification } from '../src/modules/messaging/deliver';
import {
  type ChannelProvider,
  PermanentSendError,
  resetProvidersForTest,
  setProviderForTest,
  TransientSendError,
} from '../src/modules/messaging/providers';
import { runDueReminders, runReminderScan } from '../src/modules/messaging/reminders';
import { app, type Client, createGym, type Fixture, resetDb, signIn } from './helpers';

let gym: Fixture;
let owner: Client;
let today: CalendarDate;
let phoneSeq = 0;

beforeEach(async () => {
  await resetDb();
  resetProvidersForTest();
  gym = await createGym('msg');
  owner = await signIn(gym.emails.owner);
  today = todayIn('Asia/Kolkata');
});
afterEach(() => resetProvidersForTest());

function nextPhone() {
  phoneSeq += 1;
  return `98111${String(phoneSeq).padStart(5, '0')}`;
}

async function createPlan(body: Record<string, unknown> = {}): Promise<PlanDto> {
  const res = await owner.post('/api/v1/plans', { name: 'Ten days', durationValue: 10, durationUnit: 'DAY', price: '1000', ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as PlanDto;
}

async function register(body: Record<string, unknown> = {}, c: Client = owner) {
  const res = await c.post('/api/v1/members', {
    fullName: 'Neha Kapoor',
    phone: nextPhone(),
    email: `m${phoneSeq}@example.com`,
    homeBranchId: gym.branchA,
    ...body,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as MemberCreateResultDto;
}

async function addRecommended() {
  const res = await owner.post('/api/v1/messaging/templates/recommended', {});
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { templates: number; rules: number };
}

async function createTemplate(body: Record<string, unknown>) {
  const res = await owner.post('/api/v1/messaging/templates', {
    name: 'Note',
    channel: 'EMAIL',
    category: 'TRANSACTIONAL',
    subject: 'Hello {{first_name}}',
    body: 'Hi {{first_name}}, see you at {{gym_name}}.',
    ...body,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as TemplateDto;
}

async function createRule(body: Record<string, unknown>) {
  const res = await owner.post('/api/v1/messaging/rules', { name: 'Rule', ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as RuleDto;
}

const notifications = (where: object = {}) =>
  prisma.notification.findMany({ where: { tenantId: gym.tenantId, ...where }, orderBy: { createdAt: 'asc' } });

/** Records every message instead of sending it. */
function fakeProvider(behaviour: () => void = () => undefined) {
  const sent: { to: string; body: string; params: { name: string; value: string }[] }[] = [];
  const provider: ChannelProvider = {
    name: 'fake',
    simulated: false,
    async send(m) {
      behaviour();
      sent.push({ to: m.to, body: m.body, params: m.params });
      return { provider: 'fake', providerMessageId: `fake_${sent.length}`, simulated: false };
    },
  };
  return { provider, sent };
}

// ------------------------------------------------------------------------------- templates

describe('templates and automations', () => {
  it('adds the recommended set once, validates text, and guards deletes', async () => {
    expect(await addRecommended()).toEqual({ templates: 7, rules: 7 });
    expect(await addRecommended()).toEqual({ templates: 0, rules: 0 });

    const list = (await owner.get('/api/v1/messaging/templates')).body as TemplateDto[];
    expect(list).toHaveLength(7);
    expect(list.every((t) => t.ruleCount === 1)).toBe(true);

    const unknown = await owner.post('/api/v1/messaging/templates', {
      name: 'Bad', channel: 'EMAIL', category: 'REMINDER', subject: 'Hi', body: 'Hello {{nickname}}',
    });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.fields.body[0]).toMatch(/not a known variable/);

    const noSubject = await owner.post('/api/v1/messaging/templates', { name: 'Bad', channel: 'EMAIL', category: 'REMINDER', body: 'Hi' });
    expect(noSubject.status).toBe(400);
    const smsNoId = await owner.post('/api/v1/messaging/templates', { name: 'Bad', channel: 'SMS', category: 'REMINDER', body: 'Hi' });
    expect(smsNoId.status).toBe(400);

    const inUse = list[0]!;
    expect((await owner.delete(`/api/v1/messaging/templates/${inUse.id}`)).status).toBe(409);
    const spare = await createTemplate({ name: 'Spare' });
    expect((await owner.delete(`/api/v1/messaging/templates/${spare.id}`)).status).toBe(204);
  });

  it('refuses a rule whose template uses values the trigger cannot fill', async () => {
    const receiptOnly = await createTemplate({ name: 'Receipt', body: 'Paid {{amount_paid}}, receipt {{receipt_no}}' });
    const res = await owner.post('/api/v1/messaging/rules', {
      name: 'Expiry', trigger: 'MEMBERSHIP_EXPIRY', offsetDays: -7, templateId: receiptOnly.id,
    });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/not available/);

    const ok = await createRule({ trigger: 'PAYMENT_RECEIVED', templateId: receiptOnly.id });
    expect(ok.timing).toBe('When it happens');
    // Editing the template may not break the automation that uses it.
    const edit = await owner.put(`/api/v1/messaging/templates/${receiptOnly.id}`, {
      name: 'Receipt', channel: 'EMAIL', category: 'TRANSACTIONAL', subject: 'x', body: 'Ends {{end_date}} {{receipt_no}}',
    });
    expect(edit.status).toBe(200);
    const bad = await owner.put(`/api/v1/messaging/templates/${receiptOnly.id}`, {
      name: 'Receipt', channel: 'EMAIL', category: 'TRANSACTIONAL', subject: 'x', body: 'Hi',
    });
    expect(bad.status).toBe(200);
    // Now a welcome automation uses it too: payment values can no longer be added.
    await createRule({ trigger: 'MEMBER_WELCOME', templateId: receiptOnly.id });
    const breaks = await owner.put(`/api/v1/messaging/templates/${receiptOnly.id}`, {
      name: 'Receipt', channel: 'EMAIL', category: 'TRANSACTIONAL', subject: 'x', body: 'Receipt {{receipt_no}}',
    });
    expect(breaks.status).toBe(400);
    expect(breaks.body.error.message).toMatch(/cannot fill this text/);

    const offsetOnWelcome = await owner.post('/api/v1/messaging/rules', {
      name: 'W', trigger: 'MEMBER_WELCOME', offsetDays: 2, templateId: receiptOnly.id,
    });
    expect(offsetOnWelcome.status).toBe(400);

    const off = await owner.patch(`/api/v1/messaging/rules/${ok.id}`, { isEnabled: false });
    expect(off.body.isEnabled).toBe(false);
  });

  it('lets reception read and send but not manage templates', async () => {
    const reception = await signIn(gym.emails.reception);
    expect((await reception.get('/api/v1/messaging/templates')).status).toBe(200);
    expect((await reception.post('/api/v1/messaging/templates/recommended', {})).status).toBe(403);
    expect((await reception.put('/api/v1/messaging/settings', { remindersEnabled: false, reminderHour: 9, phoneCountryCode: '91' })).status).toBe(403);
    const trainer = await signIn(gym.emails.trainer);
    expect((await trainer.get('/api/v1/messaging/notifications')).status).toBe(403);
  });
});

// ---------------------------------------------------------------------------- event messages

describe('event messages (outbox)', () => {
  it('writes a welcome and a receipt with the sale, deduplicated, and skips members without email', async () => {
    await addRecommended();
    const plan = await createPlan();
    const reg = await owner
      .post('/api/v1/members', {
        fullName: 'Neha Kapoor',
        phone: nextPhone(),
        email: 'neha@example.com',
        homeBranchId: gym.branchA,
        sale: { planId: plan.id, payment: { amount: '400', method: 'CASH' } },
      })
      .set('Idempotency-Key', 'reg-key-0001');
    expect(reg.status).toBe(201);
    // A retried request replays the stored response and writes nothing new.
    const replay = await owner
      .post('/api/v1/members', {
        fullName: 'Neha Kapoor',
        phone: `98111${String(phoneSeq).padStart(5, '0')}`,
        email: 'neha@example.com',
        homeBranchId: gym.branchA,
        sale: { planId: plan.id, payment: { amount: '400', method: 'CASH' } },
      })
      .set('Idempotency-Key', 'reg-key-0001');
    expect(replay.status).toBe(201);

    const rows = await notifications();
    expect(rows.map((n) => n.status)).toEqual(['PENDING', 'PENDING']);
    const receipt = rows.find((n) => n.subject.includes('Receipt') || n.body.includes('receipt'))!;
    expect(receipt.body).toContain('₹400.00');
    expect(receipt.recipient).toBe('neha@example.com');
    const welcome = rows.find((n) => n !== receipt)!;
    expect(welcome.body).toContain('Neha');
    expect(welcome.body).not.toContain('{{');

    await register({ email: '' });
    const skipped = (await notifications({ status: 'SKIPPED' }))[0]!;
    expect(skipped.skipReason).toBe('Member has no email address');
  });
});

// ---------------------------------------------------------------------------------- delivery

describe('delivery', () => {
  async function pendingOne() {
    const t = await createTemplate({});
    await createRule({ trigger: 'MEMBER_WELCOME', templateId: t.id });
    const { member } = await register();
    const [n] = await notifications({ memberId: member.id });
    return { n: n!, member };
  }

  it('marks simulated sends, logs events, and never sends a row twice', async () => {
    const { n } = await pendingOne();
    const first = await deliverNotification(n.id);
    expect(first).toEqual({ outcome: 'sent', status: 'SIMULATED' });
    expect(await deliverNotification(n.id)).toEqual({ outcome: 'not-claimed' });

    const detail = (await owner.get(`/api/v1/messaging/notifications/${n.id}`)).body as NotificationDetailDto;
    expect(detail.status).toBe('SIMULATED');
    expect(detail.attempts).toBe(1);
    expect(detail.events.map((e) => e.status)).toEqual(['PENDING', 'SIMULATED']);
    expect(detail.events[1]!.detail).toMatch(/nothing was delivered/);
  });

  it('two workers racing for one row: exactly one sends', async () => {
    const { n } = await pendingOne();
    const fake = fakeProvider();
    setProviderForTest('EMAIL', fake.provider);
    const results = await Promise.all([deliverNotification(n.id), deliverNotification(n.id), deliverNotification(n.id)]);
    expect(results.filter((r) => r.outcome === 'sent')).toHaveLength(1);
    expect(fake.sent).toHaveLength(1);
  });

  it('retries temporary errors, fails permanent ones, and allows a manual retry', async () => {
    const { n } = await pendingOne();
    setProviderForTest('EMAIL', fakeProvider(() => { throw new TransientSendError('SMTP 421 try later'); }).provider);
    expect((await deliverNotification(n.id)).outcome).toBe('retry');
    let row = await prisma.notification.findUniqueOrThrow({ where: { id: n.id } });
    expect(row).toMatchObject({ status: 'QUEUED', lockedUntil: null, lastError: 'SMTP 421 try later', attempts: 1 });

    expect((await deliverNotification(n.id, { finalAttempt: true })).outcome).toBe('failed');
    row = await prisma.notification.findUniqueOrThrow({ where: { id: n.id } });
    expect(row.status).toBe('FAILED');

    const reception = await signIn(gym.emails.reception);
    const retry = await reception.post(`/api/v1/messaging/notifications/${n.id}/retry`, {});
    expect(retry.status, JSON.stringify(retry.body)).toBe(200);
    setProviderForTest('EMAIL', fakeProvider(() => { throw new PermanentSendError('550 mailbox unavailable'); }).provider);
    expect(await deliverNotification(n.id)).toEqual({ outcome: 'failed', reason: '550 mailbox unavailable' });

    // A sent message cannot be retried.
    setProviderForTest('EMAIL', undefined);
    await owner.post(`/api/v1/messaging/notifications/${n.id}/retry`, {});
    expect((await deliverNotification(n.id)).outcome).toBe('sent');
    expect((await owner.post(`/api/v1/messaging/notifications/${n.id}/retry`, {})).status).toBe(409);
  });

  it('skips a channel with no provider and says so', async () => {
    const { n } = await pendingOne();
    setProviderForTest('EMAIL', null);
    expect(await deliverNotification(n.id)).toEqual({ outcome: 'skipped', reason: 'Email is not set up for this gym yet' });
    // Once set up, it can be sent again by hand.
    setProviderForTest('EMAIL', undefined);
    expect((await owner.post(`/api/v1/messaging/notifications/${n.id}/retry`, {})).status).toBe(200);
    expect((await deliverNotification(n.id)).outcome).toBe('sent');
  });

  it('re-checks consent just before sending', async () => {
    const { n, member } = await pendingOne();
    const res = await owner.put(`/api/v1/members/${member.id}/communication`, { email: false, sms: true, whatsapp: true, marketing: false });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ email: false, sms: true, whatsapp: true, marketing: false });
    expect(await deliverNotification(n.id)).toEqual({ outcome: 'skipped', reason: 'Member opted out of email' });
    const detail = (await owner.get(`/api/v1/members/${member.id}`)).body as MemberDetailDto;
    expect(detail.communication.email).toBe(false);
  });
});

// --------------------------------------------------------------------------------- reminders

describe('daily reminders', () => {
  it('matches expiry, payment-due and birthday rules once each', async () => {
    const t = await createTemplate({ name: 'Expiry', category: 'REMINDER', body: 'Hi {{first_name}}, {{plan_name}} ends {{end_date}} ({{days_left}} days)' });
    const due = await createTemplate({ name: 'Due', category: 'REMINDER', body: '{{amount_due}} is due' });
    const bday = await createTemplate({ name: 'Bday', category: 'REMINDER', body: 'Happy birthday {{first_name}}' });
    const plan = await createPlan();

    // A 10-day membership that started 2 days ago ends in 7 days.
    const start = addDays(today, -2);
    const end = periodEndDate(start, 10, 'DAY');
    const offset = -diffCalendarDays(end, today);
    await createRule({ trigger: 'MEMBERSHIP_EXPIRY', offsetDays: offset, templateId: t.id });
    await createRule({ trigger: 'PAYMENT_DUE', offsetDays: 2, templateId: due.id });
    await createRule({ trigger: 'BIRTHDAY', templateId: bday.id });

    await register({ fullName: 'Paid Up', sale: { planId: plan.id, startDate: start, payment: { amount: '1000', method: 'CASH' } } });
    await register({ fullName: 'Owes Money', sale: { planId: plan.id, startDate: start } });
    const renewed = await register({ fullName: 'Renewed Already', sale: { planId: plan.id, startDate: start, payment: { amount: '1000', method: 'CASH' } } });
    const renew = await owner.post(`/api/v1/members/${renewed.member.id}/subscriptions`, { planId: plan.id, confirmDuplicate: true, payment: { amount: '1000', method: 'CASH' } });
    expect(renew.status, JSON.stringify(renew.body)).toBe(201);
    const [, month, day] = today.split('-');
    await register({ fullName: 'Birthday Person', dateOfBirth: `1990-${month}-${day}` });

    const ids = await runReminderScan(gym.tenantId, today);
    const rows = await prisma.notification.findMany({ where: { id: { in: ids } }, include: { member: true } });
    const byName = rows.map((r) => `${r.member!.fullName}: ${r.body}`).sort();
    expect(byName).toHaveLength(4);
    expect(byName.filter((s) => s.startsWith('Paid Up'))[0]).toMatch(/Ten days ends .* \(7 days\)/);
    expect(byName.filter((s) => s.startsWith('Owes Money'))).toHaveLength(2); // expiry + balance due
    expect(byName.some((s) => s.startsWith('Owes Money') && s.includes('₹1,000.00 is due'))).toBe(true);
    expect(byName.some((s) => s.startsWith('Renewed'))).toBe(false);
    expect(byName.some((s) => s.startsWith('Birthday Person: Happy birthday Birthday'))).toBe(true);

    // Running the scan again creates nothing new.
    expect(await runReminderScan(gym.tenantId, today)).toEqual([]);
  });

  it('runs once per gym per local day, after the reminder hour', async () => {
    // A gym with no scheduled automation does not use up the day.
    expect(await runDueReminders(async () => undefined, new Date(`${today}T04:00:00Z`))).toEqual([]);
    expect(await prisma.reminderRun.count()).toBe(0);

    const t = await createTemplate({ name: 'Bday', category: 'REMINDER', body: 'Happy birthday {{first_name}}' });
    await createRule({ trigger: 'BIRTHDAY', templateId: t.id });
    await prisma.tenant.update({ where: { id: gym.tenantId }, data: { reminderHour: 9 } });

    // 02:30 UTC is 08:00 in India: too early.
    const early = new Date(`${today}T02:30:00Z`);
    const queued: string[][] = [];
    const queue = async (ids: string[]) => void queued.push(ids);
    expect(await runDueReminders(queue, early)).toEqual([]);

    const later = new Date(`${today}T04:00:00Z`); // 09:30 in India
    const results = await runDueReminders(queue, later);
    expect(results).toEqual([{ tenantId: gym.tenantId, created: 0 }]);
    expect(await runDueReminders(queue, later)).toEqual([]);
    const run = await prisma.reminderRun.findFirstOrThrow({ where: { tenantId: gym.tenantId } });
    expect(run.finishedAt).not.toBeNull();

    await prisma.tenant.update({ where: { id: gym.tenantId }, data: { remindersEnabled: false } });
    await prisma.reminderRun.deleteMany({});
    expect(await runDueReminders(queue, later)).toEqual([]);
  });
});

// -------------------------------------------------------------------------------- manual send

describe('manual send', () => {
  it('previews, sends once per idempotency key, respects consent and branch access', async () => {
    const a = await register({ fullName: 'Alpha One' });
    const b = await register({ fullName: 'Alpha Two', marketingOptIn: true });
    const other = await register({ fullName: 'Beta One', homeBranchId: gym.branchB });
    const body = {
      recipients: { memberIds: [a.member.id, b.member.id] },
      subject: 'Diwali offer for {{first_name}}',
      body: 'Hi {{first_name}}, 20% off renewals this week at {{gym_name}}.',
      marketing: true,
    };

    const preview = await owner.post('/api/v1/messaging/send', { ...body, dryRun: true });
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    expect(preview.body as SendPreviewDto).toEqual({
      recipients: 2,
      ready: 1,
      skipped: [{ reason: 'Member has not agreed to promotions', count: 1 }],
      sample: { member: 'Alpha Two', recipient: b.member.email, subject: 'Diwali offer for Alpha', body: 'Hi Alpha, 20% off renewals this week at Gym msg.' },
    });
    expect(await notifications()).toHaveLength(0);

    const send = () => owner.post('/api/v1/messaging/send', body).set('Idempotency-Key', 'send-key-0001');
    const first = await send();
    expect(first.status).toBe(201);
    expect(first.body as SendResultDto).toEqual({ created: 2, ready: 1, skipped: 1, queued: false });
    expect((await send()).status).toBe(201);
    expect(await notifications()).toHaveLength(2);

    const reception = await signIn(gym.emails.reception);
    const hidden = await reception.post('/api/v1/messaging/send', { ...body, recipients: { memberIds: [other.member.id] } });
    expect(hidden.status).toBe(404);

    // SMS and WhatsApp need a provider template; free text is email only.
    const sms = await createTemplate({ name: 'SMS note', channel: 'SMS', providerTemplateId: '64f0c0ffee', subject: '' });
    const smsSend = await owner.post('/api/v1/messaging/send', { recipients: { memberIds: [a.member.id] }, templateId: sms.id });
    expect(smsSend.status).toBe(201);
    const smsRow = (await notifications({ channel: 'SMS' }))[0]!;
    expect(smsRow.recipient).toMatch(/^\+9198111\d{5}$/);
    expect(smsRow.providerTemplate).toBe('64f0c0ffee');
    expect(smsRow.params).toEqual([{ name: 'first_name', value: 'Alpha' }, { name: 'gym_name', value: 'Gym msg' }]);
  });

  it('sends to a memberships filter and lists the log with a summary', async () => {
    const plan = await createPlan();
    await register({ fullName: 'Running', sale: { planId: plan.id, payment: { amount: '1000', method: 'CASH' } } });
    await register({ fullName: 'No membership' });
    const res = await owner.post('/api/v1/messaging/send', {
      recipients: { subscriptionFilter: 'active' },
      subject: 'Closed on Monday',
      body: 'Hi {{first_name}}, your {{plan_name}} is extended by a day.',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.created).toBe(1);

    const list = (await owner.get('/api/v1/messaging/notifications?status=PENDING')).body as NotificationListDto;
    expect(list.total).toBe(1);
    expect(list.items[0]!.body).toBe('Hi Running, your Ten days is extended by a day.');
    expect(list.items[0]!.source).toEqual({ kind: 'manual', name: 'One-off message' });
    expect(list.summary).toEqual({ PENDING: 1 });
  });
});

// ---------------------------------------------------------------------------------- webhooks

describe('WhatsApp webhook', () => {
  const sign = (raw: string) => `sha256=${createHmac('sha256', 'test-app-secret').update(raw).digest('hex')}`;
  const post = (payload: object, signature?: string) => {
    const raw = JSON.stringify(payload);
    return request(app)
      .post('/webhooks/whatsapp')
      .set('Content-Type', 'application/json')
      .set('X-Hub-Signature-256', signature ?? sign(raw))
      .send(raw);
  };
  const statusEvent = (id: string, status: string, ts = 1_800_000_000) => ({
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ field: 'messages', value: { statuses: [{ id, status, timestamp: String(ts) }] } }] }],
  });

  it('answers the verification challenge only with the right token', async () => {
    const ok = await request(app).get('/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=test-verify-token&hub.challenge=42');
    expect(ok.status).toBe(200);
    expect(ok.text).toBe('42');
    const bad = await request(app).get('/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=42');
    expect(bad.status).toBe(403);
  });

  it('rejects bad signatures and moves statuses only forward, once', async () => {
    const t = await createTemplate({ name: 'WA', channel: 'WHATSAPP', providerTemplateId: 'welcome_v1', subject: '' });
    await createRule({ trigger: 'MEMBER_WELCOME', templateId: t.id });
    const { member } = await register();
    const [n] = await notifications({ memberId: member.id });
    await prisma.notification.update({ where: { id: n!.id }, data: { status: 'SENT', provider: 'meta', providerMessageId: 'wamid.1' } });

    expect((await post(statusEvent('wamid.1', 'delivered'), 'sha256=00')).status).toBe(401);
    expect((await post(statusEvent('wamid.1', 'read'))).status).toBe(200);
    expect((await post(statusEvent('wamid.1', 'read'))).status).toBe(200); // repeat: ignored
    expect((await post(statusEvent('wamid.1', 'delivered'))).status).toBe(200); // late: ignored
    expect((await post(statusEvent('wamid.1', 'failed'))).status).toBe(200); // after delivery: ignored

    const detail = (await owner.get(`/api/v1/messaging/notifications/${n!.id}`)).body as NotificationDetailDto;
    expect(detail.status).toBe('READ');
    expect(detail.readAt).toBe(new Date(1_800_000_000_000).toISOString());
    expect(detail.events.filter((e) => e.status === 'READ')).toHaveLength(1);
    expect(detail.events.some((e) => e.status === 'DELIVERED' || e.status === 'FAILED')).toBe(false);
  });

  it('opts a member out of WhatsApp when they reply STOP', async () => {
    const t = await createTemplate({ name: 'WA', channel: 'WHATSAPP', providerTemplateId: 'welcome_v1', subject: '' });
    await createRule({ trigger: 'MEMBER_WELCOME', templateId: t.id });
    const { member } = await register();
    const [n] = await notifications({ memberId: member.id });
    const res = await post({
      object: 'whatsapp_business_account',
      entry: [{ changes: [{ field: 'messages', value: { messages: [{ id: 'wamid.in1', from: n!.recipient.slice(1), type: 'text', text: { body: ' stop ' } }] } }] }],
    });
    expect(res.status).toBe(200);
    const after = await prisma.member.findUniqueOrThrow({ where: { id: member.id } });
    expect(after.whatsappOptOutAt).not.toBeNull();
    expect(after.emailOptOutAt).toBeNull();
    expect(await deliverNotification(n!.id)).toEqual({ outcome: 'skipped', reason: 'Member opted out of WhatsApp' });
  });
});

// ----------------------------------------------------------------------------------- imports

describe('member import', () => {
  it('checks the file, imports valid rows, and reports the rest', async () => {
    const existing = await register({ phone: '9000000001' });
    const csv = [
      'Name,Mobile,Email,DOB,Gender,Joined on,Promotions,Shoe size',
      'Asha Verma,98765 43210,asha@example.com,21/08/1994,F,2026-01-15,yes,7',
      'Rahul Singh,+91 98765 43211,,1990-03-21,M,,no,9',
      ',9876543212,,,,,,',
      'Dup Phone,9876543210,,,,,,',
      `Already Here,${existing.member.phone},,,,,,`,
      'Bad Date,9876543213,,31/02/1990,,,maybe,',
    ].join('\n');

    const reception = await signIn(gym.emails.reception);
    expect((await reception.post('/api/v1/member-imports', { fileName: 'm.csv', csv, branchId: gym.branchA })).status).toBe(403);
    const missing = await owner.post('/api/v1/member-imports', { fileName: 'm.csv', csv: 'Name,Email\nA,a@b.co', branchId: gym.branchA });
    expect(missing.status).toBe(400);
    expect(missing.body.error.message).toMatch(/Missing the “Phone” column/);

    const res = await owner.post('/api/v1/member-imports', { fileName: 'members.csv', csv, branchId: gym.branchB });
    expect(res.status, JSON.stringify(res.body)).toBe(202);
    expect(res.body.status).toBe('QUEUED');
    await processImportJob(res.body.id);

    const job = (await owner.get(`/api/v1/member-imports/${res.body.id}`)).body as ImportJobDto;
    expect(job).toMatchObject({ status: 'COMPLETED', totalRows: 6, createdRows: 2, skippedRows: 4, branch: { name: 'Beta' } });
    expect(job.problems.map((p) => `${p.row}:${p.field}`)).toEqual(['4:Name', '5:Phone', '6:Phone', '7:Date of birth', '7:Promotions']);

    const asha = await prisma.member.findFirstOrThrow({ where: { tenantId: gym.tenantId, fullName: 'Asha Verma' } });
    expect(asha).toMatchObject({ phone: '9876543210', gender: 'FEMALE', marketingOptIn: true, homeBranchId: gym.branchB, importJobId: job.id });
    expect(asha.dateOfBirth?.toISOString().slice(0, 10)).toBe('1994-08-21');
    expect(asha.memberCode).toBe('M00002');
    const stored = await prisma.importJob.findUniqueOrThrow({ where: { id: job.id } });
    expect(stored.csv).toBeNull();
    // Imported members get no welcome message.
    expect(await notifications()).toHaveLength(0);
  });
});
