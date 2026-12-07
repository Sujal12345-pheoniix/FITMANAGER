/**
 * Phase 2 business flows: plans → register → sell → pay → renew → freeze/extend → cancel → refund.
 * Dates are relative to "today" in the gym's timezone, so the suite works on any day.
 */
import {
  addDays,
  type CalendarDate,
  type MemberCreateResultDto,
  type MemberDetailDto,
  type MemberListItemDto,
  type PaymentDto,
  periodEndDate,
  type PlanDto,
  type SaleResultDto,
  type SubscriptionDetailDto,
  todayIn,
} from '@fitmanager/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/core/prisma';
import { type Client, createGym, type Fixture, resetDb, signIn } from './helpers';

let gym: Fixture;
let owner: Client;
let today: CalendarDate;
let phoneSeq = 0;

beforeEach(async () => {
  await resetDb();
  gym = await createGym('billing');
  owner = await signIn(gym.emails.owner);
  today = todayIn('Asia/Kolkata');
});

async function createPlan(c: Client, overrides: Record<string, unknown> = {}): Promise<PlanDto> {
  const res = await c.post('/api/v1/plans', {
    name: 'Monthly',
    durationValue: 1,
    durationUnit: 'MONTH',
    price: '1500',
    registrationFee: '500',
    ...overrides,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as PlanDto;
}

function nextPhone() {
  phoneSeq += 1;
  return `98765${String(phoneSeq).padStart(5, '0')}`;
}

async function register(c: Client, body: Record<string, unknown> = {}, key?: string) {
  const req = c.post('/api/v1/members', {
    fullName: 'Asha Verma',
    phone: nextPhone(),
    homeBranchId: gym.branchA,
    ...body,
  });
  if (key) req.set('Idempotency-Key', key);
  return req;
}

async function registerOk(c: Client, body: Record<string, unknown> = {}) {
  const res = await register(c, body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as MemberCreateResultDto;
}

async function sell(c: Client, memberId: string, body: Record<string, unknown>, key?: string) {
  const req = c.post(`/api/v1/members/${memberId}/subscriptions`, body);
  if (key) req.set('Idempotency-Key', key);
  return req;
}

async function memberDetail(c: Client, id: string) {
  const res = await c.get(`/api/v1/members/${id}`);
  expect(res.status).toBe(200);
  return res.body as MemberDetailDto;
}

describe('plans', () => {
  it('creates, rejects duplicate names, duplicates as an inactive copy, and enforces permissions', async () => {
    const plan = await createPlan(owner);
    expect(plan).toMatchObject({ price: '1500.00', registrationFee: '500.00', isActive: true, branchIds: [] });

    const dup = await owner.post('/api/v1/plans', { name: 'monthly', durationValue: 1, durationUnit: 'MONTH', price: '1' });
    // Names are unique per gym (case-sensitive in the database; same-case is refused).
    expect([201, 409]).toContain(dup.status);
    const same = await owner.post('/api/v1/plans', { name: 'Monthly', durationValue: 1, durationUnit: 'MONTH', price: '1' });
    expect(same.status).toBe(409);
    expect(same.body.error.code).toBe('PLAN_NAME_TAKEN');

    const copy = await owner.post(`/api/v1/plans/${plan.id}/duplicate`);
    expect(copy.status).toBe(201);
    expect(copy.body).toMatchObject({ name: 'Monthly (copy)', isActive: false, price: '1500.00' });
    const copy2 = await owner.post(`/api/v1/plans/${plan.id}/duplicate`);
    expect(copy2.body.name).toBe('Monthly (copy 2)');

    const desk = await signIn(gym.emails.reception);
    expect((await desk.get('/api/v1/plans')).status).toBe(200);
    const denied = await desk.post('/api/v1/plans', { name: 'X', durationValue: 1, durationUnit: 'DAY', price: '1' });
    expect(denied.status).toBe(403);
  });

  it('editing a plan never changes what members already bought (price snapshot)', async () => {
    const plan = await createPlan(owner);
    const { member } = await registerOk(owner, { sale: { planId: plan.id } });
    const put = await owner.put(`/api/v1/plans/${plan.id}`, {
      name: 'Monthly',
      durationValue: 2,
      durationUnit: 'MONTH',
      price: '9999',
    });
    expect(put.status).toBe(200);
    expect(put.body.activeSubscriptions).toBe(1);
    const after = await memberDetail(owner, member.id);
    expect(after.subscriptions[0]).toMatchObject({ listPrice: '1500.00', finalAmount: '2000.00' });
    expect(after.subscriptions[0]!.endDate).toBe(periodEndDate(today, 1, 'MONTH'));
  });

  it('refuses to sell a plan at a branch it is not available at, or an inactive plan', async () => {
    const plan = await createPlan(owner, { branchIds: [gym.branchB] });
    const res = await register(owner, { sale: { planId: plan.id } });
    expect(res.status).toBe(400);
    const inactive = await createPlan(owner, { name: 'Old', isActive: false });
    expect((await register(owner, { sale: { planId: inactive.id } })).status).toBe(400);
    // Nothing was half-created.
    expect(await prisma.member.count()).toBe(0);
  });
});

describe('registration and payments', () => {
  it('registers a member, sells the first membership and takes a part payment in one step', async () => {
    const plan = await createPlan(owner);
    const out = await registerOk(owner, {
      sale: { planId: plan.id, discount: '100', payment: { amount: '1000', method: 'UPI', reference: 'UTR123' } },
    });
    const m = out.member;
    expect(m.memberCode).toBe('M00001');
    expect(m.status).toBe('ACTIVE'); // part-paid stays active; the due is shown separately
    const sub = m.subscriptions[0]!;
    expect(sub).toMatchObject({
      kind: 'NEW',
      startDate: today,
      endDate: periodEndDate(today, 1, 'MONTH'),
      listPrice: '1500.00',
      registrationFee: '500.00',
      discount: '100.00',
      finalAmount: '1900.00',
      amountPaid: '1000.00',
      amountDue: '900.00',
      paymentStatus: 'PARTIAL',
    });
    expect(m.totalDue).toBe('900.00');
    expect(out.payment).toMatchObject({ receiptNo: 'RCPT-000001', amount: '1000.00', method: 'UPI', reference: 'UTR123' });

    const ledger = await prisma.ledgerEntry.findMany({ orderBy: { createdAt: 'asc' } });
    expect(ledger.map((l) => [l.type, l.amount.toFixed(2)])).toEqual([
      ['CHARGE', '1900.00'],
      ['PAYMENT', '1000.00'],
    ]);

    // Second installment: overpaying is refused, paying the exact balance settles it.
    const over = await owner.post('/api/v1/payments', { subscriptionId: sub.id, amount: '901', method: 'CASH' });
    expect(over.status).toBe(400);
    const pay = await owner.post('/api/v1/payments', { subscriptionId: sub.id, amount: '900', method: 'CASH' });
    expect(pay.status).toBe(201);
    expect((pay.body as PaymentDto).receiptNo).toBe('RCPT-000002');
    const after = await memberDetail(owner, m.id);
    expect(after.subscriptions[0]).toMatchObject({ amountPaid: '1900.00', amountDue: '0.00', paymentStatus: 'PAID' });
    const nothing = await owner.post('/api/v1/payments', { subscriptionId: sub.id, amount: '1', method: 'CASH' });
    expect(nothing.status).toBe(400);
  });

  it('rolls everything back when any part of the registration fails', async () => {
    const plan = await createPlan(owner);
    const res = await register(owner, { sale: { planId: plan.id, payment: { amount: '5000', method: 'CASH' } } });
    expect(res.status).toBe(400);
    expect(await prisma.member.count()).toBe(0);
    expect(await prisma.subscription.count()).toBe(0);
    expect(await prisma.ledgerEntry.count()).toBe(0);
    // The member number was not consumed either.
    const ok = await registerOk(owner);
    expect(ok.member.memberCode).toBe('M00001');
  });

  it('refuses a second live member with the same phone number', async () => {
    await registerOk(owner, { phone: '+91 98765-00000' });
    const res = await register(owner, { phone: '+919876500000' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PHONE_IN_USE');
  });

  it('a member without a membership is NO_MEMBERSHIP; one sold with nothing paid is PENDING_PAYMENT', async () => {
    const plan = await createPlan(owner);
    const a = await registerOk(owner);
    expect(a.member.status).toBe('NO_MEMBERSHIP');
    const b = await registerOk(owner, { sale: { planId: plan.id } });
    expect(b.member.status).toBe('PENDING_PAYMENT');
  });
});

describe('renewals', () => {
  it('early renewal stacks after the current period, without the registration fee', async () => {
    const plan = await createPlan(owner);
    const { member } = await registerOk(owner, { sale: { planId: plan.id } });
    const firstEnd = periodEndDate(today, 1, 'MONTH');

    const res = await sell(owner, member.id, { planId: plan.id, confirmDuplicate: true });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { subscription } = res.body as SaleResultDto;
    expect(subscription).toMatchObject({
      kind: 'RENEWAL',
      startDate: addDays(firstEnd, 1),
      registrationFee: '0.00',
      finalAmount: '1500.00',
      status: 'UPCOMING',
    });
    expect(subscription.previousSubscriptionId).toBe(member.subscriptions[0]!.id);
  });

  it('blocks an accidental double renewal, and overlapping dates at the database level', async () => {
    const plan = await createPlan(owner);
    const { member } = await registerOk(owner, { sale: { planId: plan.id } });
    const dup = await sell(owner, member.id, { planId: plan.id });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('POSSIBLE_DUPLICATE_SALE');

    const overlap = await sell(owner, member.id, { planId: plan.id, startDate: addDays(today, 5), confirmDuplicate: true });
    expect(overlap.status).toBe(409);
    expect(overlap.body.error.code).toBe('SUBSCRIPTION_OVERLAP');
    expect(await prisma.subscription.count()).toBe(1);
  });

  it('replays a retried request with the same Idempotency-Key instead of selling twice', async () => {
    const plan = await createPlan(owner);
    const { member } = await registerOk(owner, { sale: { planId: plan.id } });
    const body = { planId: plan.id, confirmDuplicate: true, payment: { amount: '1500', method: 'CASH' } };
    const first = await sell(owner, member.id, body, 'renew-key-0001');
    const retry = await sell(owner, member.id, body, 'renew-key-0001');
    expect(first.status).toBe(201);
    expect(retry.status).toBe(201);
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect(retry.body).toEqual(first.body);
    expect(await prisma.subscription.count()).toBe(2);
    expect(await prisma.payment.count()).toBe(1);

    const misuse = await sell(owner, member.id, { ...body, discount: '10' }, 'renew-key-0001');
    expect(misuse.status).toBe(422);
    expect(misuse.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('late renewal (after expiry) starts today', async () => {
    const plan = await createPlan(owner, { durationValue: 30, durationUnit: 'DAY' });
    const { member } = await registerOk(owner, { sale: { planId: plan.id, startDate: addDays(today, -40) } });
    expect(member.status).toBe('EXPIRED');
    expect(member.nextRenewalStart).toBe(today);
    // (Sold seconds ago in this test, so the duplicate-sale guard needs confirming.)
    const res = await sell(owner, member.id, { planId: plan.id, confirmDuplicate: true });
    expect(res.status).toBe(201);
    expect((res.body as SaleResultDto).subscription.startDate).toBe(today);
    expect((await memberDetail(owner, member.id)).status).toBe('PENDING_PAYMENT');
  });
});

describe('freeze, extension and cancellation', () => {
  async function setup() {
    const plan = await createPlan(owner, { maxFreezeDays: 15, maxFreezeCount: 2 });
    const { member } = await registerOk(owner, { sale: { planId: plan.id } });
    const renewal = await sell(owner, member.id, { planId: plan.id, confirmDuplicate: true });
    return { plan, member, current: member.subscriptions[0]!, queued: (renewal.body as SaleResultDto).subscription };
  }

  it('freezing pushes the end date and any queued renewal out; ending it early pulls them back', async () => {
    const { member, current, queued } = await setup();
    const frozen = await owner.post(`/api/v1/subscriptions/${current.id}/freeze`, { days: 10, reason: 'Travelling' });
    expect(frozen.status, JSON.stringify(frozen.body)).toBe(200);
    const d = frozen.body as SubscriptionDetailDto;
    expect(d.subscription).toMatchObject({
      status: 'FROZEN',
      frozenFrom: today,
      frozenUntil: addDays(today, 9),
      freezeDays: 10,
      freezeCount: 1,
      effectiveEndDate: addDays(current.effectiveEndDate, 10),
    });
    expect(d.adjustments[0]).toMatchObject({ type: 'FREEZE', days: 10, reason: 'Travelling' });
    const shifted = await memberDetail(owner, member.id);
    expect(shifted.status).toBe('FROZEN');
    const q = shifted.subscriptions.find((s) => s.id === queued.id)!;
    expect(q.startDate).toBe(addDays(queued.startDate, 10));

    expect((await owner.post(`/api/v1/subscriptions/${current.id}/freeze`, { days: 2, reason: 'Again' })).status).toBe(400);

    const un = await owner.post(`/api/v1/subscriptions/${current.id}/unfreeze`, { reason: 'Back early' });
    expect(un.status).toBe(200);
    // The freeze had not used any day yet (it started today), so everything returns.
    expect((un.body as SubscriptionDetailDto).subscription).toMatchObject({
      frozenFrom: null,
      freezeDays: 0,
      freezeCount: 0,
      effectiveEndDate: current.effectiveEndDate,
    });
    const back = await memberDetail(owner, member.id);
    expect(back.subscriptions.find((s) => s.id === queued.id)!.startDate).toBe(queued.startDate);
  });

  it('enforces the plan freeze policy', async () => {
    const { current } = await setup();
    const tooLong = await owner.post(`/api/v1/subscriptions/${current.id}/freeze`, { days: 16, reason: 'Long trip' });
    expect(tooLong.status).toBe(400);
    const noFreezePlan = await createPlan(owner, { name: 'No freeze' });
    const { member } = await registerOk(owner, { sale: { planId: noFreezePlan.id } });
    const res = await owner.post(`/api/v1/subscriptions/${member.subscriptions[0]!.id}/freeze`, { days: 1, reason: 'Sick' });
    expect(res.status).toBe(400);
  });

  it('extends a membership with an audit trail', async () => {
    const { current } = await setup();
    const res = await owner.post(`/api/v1/subscriptions/${current.id}/extend`, { days: 5, reason: 'Gym closed for repairs' });
    expect(res.status).toBe(200);
    const d = res.body as SubscriptionDetailDto;
    expect(d.subscription.effectiveEndDate).toBe(addDays(current.effectiveEndDate, 5));
    expect(d.subscription.extensionDays).toBe(5);
    expect(d.adjustments[0]).toMatchObject({ type: 'EXTENSION', days: 5 });
    const logs = await prisma.auditLog.count({ where: { action: 'subscription.extended' } });
    expect(logs).toBe(1);
  });

  it('cancel writes off the balance; refunds need a cancelled membership; reversals reopen the balance', async () => {
    const plan = await createPlan(owner);
    const { member, payment } = await registerOk(owner, {
      sale: { planId: plan.id, payment: { amount: '1200', method: 'CASH' } },
    });
    const subId = member.subscriptions[0]!.id;

    // A reversal (payment recorded by mistake) must be the full amount and makes it due again.
    const partialReversal = await owner.post(`/api/v1/payments/${payment!.id}/refunds`, {
      kind: 'REVERSAL', amount: '100', method: 'CASH', reason: 'Wrong amount',
    });
    expect(partialReversal.status).toBe(400);
    const refundActive = await owner.post(`/api/v1/payments/${payment!.id}/refunds`, {
      kind: 'REFUND', amount: '100', method: 'CASH', reason: 'Goodwill',
    });
    expect(refundActive.status).toBe(400);

    const cancel = await owner.post(`/api/v1/subscriptions/${subId}/cancel`, { reason: 'Moving city' });
    expect(cancel.status).toBe(200);
    expect((cancel.body as SubscriptionDetailDto).subscription).toMatchObject({
      state: 'CANCELLED',
      status: 'CANCELLED',
      amountDue: '0.00',
      amountWaived: '800.00',
    });

    const refund = await owner.post(`/api/v1/payments/${payment!.id}/refunds`, {
      kind: 'REFUND', amount: '500', method: 'CASH', reason: 'Unused period',
    });
    expect(refund.status, JSON.stringify(refund.body)).toBe(201);
    expect(refund.body as PaymentDto).toMatchObject({ refunded: '500.00', status: 'PARTIALLY_REFUNDED' });
    const after = await memberDetail(owner, member.id);
    expect(after.subscriptions[0]).toMatchObject({ amountPaid: '700.00', amountWaived: '1300.00', amountDue: '0.00' });
    expect(after.status).toBe('CANCELLED');

    const tooMuch = await owner.post(`/api/v1/payments/${payment!.id}/refunds`, {
      kind: 'REFUND', amount: '701', method: 'CASH', reason: 'Too much',
    });
    expect(tooMuch.status).toBe(400);

    // Ledger: balance = charges + refunds − payments − waivers = amountDue.
    const rows = await prisma.ledgerEntry.findMany({ where: { subscriptionId: subId } });
    const sign = { CHARGE: 1, REFUND: 1, PAYMENT: -1, WAIVER: -1 } as const;
    const balance = rows.reduce((acc, r) => acc + sign[r.type] * Number(r.amount), 0);
    expect(balance).toBe(0);
  });

  it('a reversal on a running membership makes the amount due again', async () => {
    const plan = await createPlan(owner);
    const { member, payment } = await registerOk(owner, {
      sale: { planId: plan.id, payment: { amount: '2000', method: 'CARD' } },
    });
    const res = await owner.post(`/api/v1/payments/${payment!.id}/refunds`, {
      kind: 'REVERSAL', amount: '2000', method: 'CARD', reason: 'Card charge failed',
    });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('REVERSED');
    const after = await memberDetail(owner, member.id);
    expect(after.subscriptions[0]).toMatchObject({ amountPaid: '0.00', amountDue: '2000.00' });
    expect(after.status).toBe('PENDING_PAYMENT');
  });

  it('only permitted roles can adjust, cancel or refund', async () => {
    const { current } = await setup();
    const desk = await signIn(gym.emails.reception);
    expect((await desk.post(`/api/v1/subscriptions/${current.id}/extend`, { days: 1, reason: 'Desk try' })).status).toBe(403);
    expect((await desk.post(`/api/v1/subscriptions/${current.id}/cancel`, { reason: 'Desk try' })).status).toBe(403);
  });
});

describe('ledger integrity', () => {
  it('rejects updates and deletes of ledger rows', async () => {
    const plan = await createPlan(owner);
    await registerOk(owner, { sale: { planId: plan.id } });
    const row = await prisma.ledgerEntry.findFirstOrThrow();
    await expect(prisma.ledgerEntry.update({ where: { id: row.id }, data: { amount: 1 } })).rejects.toThrow(/append-only/);
    await expect(prisma.ledgerEntry.delete({ where: { id: row.id } })).rejects.toThrow(/append-only/);
  });

  it('the database refuses a balance that does not add up', async () => {
    const plan = await createPlan(owner);
    const { member } = await registerOk(owner, { sale: { planId: plan.id } });
    await expect(
      prisma.subscription.update({ where: { id: member.subscriptions[0]!.id }, data: { amountPaid: 5 } }),
    ).rejects.toThrow(/Subscription_amounts_check/);
  });
});

describe('member list, filters and status', () => {
  it('SQL-derived list status matches the detail view for every lifecycle state', async () => {
    const plan = await createPlan(owner, { durationValue: 30, durationUnit: 'DAY', registrationFee: '0' });
    const pay = { amount: '1500', method: 'CASH' };
    const make = async (name: string, sale?: Record<string, unknown>) =>
      (await registerOk(owner, { fullName: name, ...(sale && { sale }) })).member;

    const active = await make('Active Arjun', { planId: plan.id, payment: pay });
    const soon = await make('Soon Sana', { planId: plan.id, startDate: addDays(today, -27), payment: pay });
    const expired = await make('Expired Esha', { planId: plan.id, startDate: addDays(today, -60), payment: pay });
    const unpaid = await make('Unpaid Uma', { planId: plan.id });
    const upcoming = await make('Upcoming Usha', { planId: plan.id, startDate: addDays(today, 3), payment: pay });
    const none = await make('None Neel');
    const suspended = await make('Suspended Sam', { planId: plan.id, payment: pay });
    await owner.post(`/api/v1/members/${suspended.id}/suspension`, { suspended: true, reason: 'Behaviour' });

    const expected: Record<string, string> = {
      [active.id]: 'ACTIVE',
      [soon.id]: 'EXPIRING_SOON',
      [expired.id]: 'EXPIRED',
      [unpaid.id]: 'PENDING_PAYMENT',
      [upcoming.id]: 'UPCOMING',
      [none.id]: 'NO_MEMBERSHIP',
      [suspended.id]: 'SUSPENDED',
    };
    const list = (await owner.get('/api/v1/members?pageSize=100')).body.items as MemberListItemDto[];
    expect(list).toHaveLength(7);
    for (const item of list) {
      expect(item.status).toBe(expected[item.id]);
      expect((await memberDetail(owner, item.id)).status).toBe(item.status);
    }

    const byStatus = await owner.get('/api/v1/members?status=EXPIRING_SOON');
    expect(byStatus.body.items.map((m: MemberListItemDto) => m.id)).toEqual([soon.id]);
    const search = await owner.get(`/api/v1/members?q=${encodeURIComponent('esha')}`);
    expect(search.body.items.map((m: MemberListItemDto) => m.id)).toEqual([expired.id]);
    const byCode = await owner.get(`/api/v1/members?q=${active.memberCode}`);
    expect(byCode.body.total).toBe(1);
    const byPhone = await owner.get(`/api/v1/members?q=${active.phone.slice(-6)}`);
    expect(byPhone.body.items[0].id).toBe(active.id);

    // Subscription expiry filters.
    const exp7 = await owner.get('/api/v1/subscriptions?filter=expiring_7');
    expect(exp7.body.items.map((s: { memberId: string }) => s.memberId)).toEqual([soon.id]);
    const lapsed = await owner.get('/api/v1/subscriptions?filter=expired');
    expect(lapsed.body.items.map((s: { memberId: string }) => s.memberId)).toEqual([expired.id]);
    const pending = await owner.get('/api/v1/subscriptions?filter=pending_payment');
    expect(pending.body.items.map((s: { memberId: string }) => s.memberId)).toEqual([unpaid.id]);

    // Renewing takes the member off the "expiring" list.
    await sell(owner, soon.id, { planId: plan.id, confirmDuplicate: true });
    expect((await owner.get('/api/v1/subscriptions?filter=expiring_7')).body.total).toBe(0);
  });

  it('exports CSV with formula-injection protection', async () => {
    await registerOk(owner, { fullName: '=HYPERLINK("x")' });
    const res = await owner.get('/api/v1/members/export');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.text).toContain('Member ID,Name,Phone');
    expect(res.text).toContain(`"'=HYPERLINK(""x"")"`);
    const desk = await signIn(gym.emails.reception);
    expect((await desk.get('/api/v1/members/export')).status).toBe(403);
  });

  it('archive is refused while a membership runs or money is owed, then works', async () => {
    const plan = await createPlan(owner);
    const { member } = await registerOk(owner, { sale: { planId: plan.id, payment: { amount: '500', method: 'CASH' } } });
    const blocked = await owner.post(`/api/v1/members/${member.id}/archive`, { reason: 'Left the gym' });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('MEMBER_HAS_LIVE_MEMBERSHIP');

    await owner.post(`/api/v1/subscriptions/${member.subscriptions[0]!.id}/cancel`, { reason: 'Left', waiveOutstanding: false });
    const owes = await owner.post(`/api/v1/members/${member.id}/archive`, { reason: 'Left the gym' });
    expect(owes.status).toBe(409);
    expect(owes.body.error.code).toBe('MEMBER_HAS_DUES');

    await owner.post('/api/v1/payments', { subscriptionId: member.subscriptions[0]!.id, amount: '1500', method: 'CASH' });
    const ok = await owner.post(`/api/v1/members/${member.id}/archive`, { reason: 'Left the gym' });
    expect(ok.status).toBe(200);
    expect(ok.body.archived).toBe(true);
    expect((await owner.get('/api/v1/members')).body.total).toBe(0);
    expect((await owner.get('/api/v1/members?archived=true')).body.total).toBe(1);

    // The phone number is free again for a new member; restoring the old one then conflicts.
    await registerOk(owner, { phone: member.phone });
    expect((await owner.post(`/api/v1/members/${member.id}/restore`)).status).toBe(409);
  });
});

describe('access control', () => {
  it('staff only see and register members in their own branches', async () => {
    const plan = await createPlan(owner);
    const inB = (await registerOk(owner, { homeBranchId: gym.branchB, sale: { planId: plan.id } })).member;
    const desk = await signIn(gym.emails.reception);
    expect((await desk.get(`/api/v1/members/${inB.id}`)).status).toBe(404);
    expect((await desk.get(`/api/v1/subscriptions/${inB.subscriptions[0]!.id}`)).status).toBe(404);
    expect((await desk.get('/api/v1/members')).body.total).toBe(0);
    expect((await register(desk, { homeBranchId: gym.branchB })).status).toBe(403);
    const mine = await register(desk, { homeBranchId: gym.branchA, sale: { planId: plan.id, payment: { amount: '100', method: 'CASH' } } });
    expect(mine.status).toBe(201);
    const trainer = await signIn(gym.emails.trainer);
    expect((await trainer.get('/api/v1/payments')).status).toBe(403);
    expect((await register(trainer)).status).toBe(403);
  });

  it('another gym cannot read or pay into this gym’s records', async () => {
    const plan = await createPlan(owner);
    const { member, payment } = await registerOk(owner, { sale: { planId: plan.id, payment: { amount: '100', method: 'CASH' } } });
    const other = await createGym('rival');
    const rival = await signIn(other.emails.owner);
    expect((await rival.get(`/api/v1/members/${member.id}`)).status).toBe(404);
    expect((await rival.get(`/api/v1/plans/${plan.id}`)).status).toBe(404);
    expect((await rival.get(`/api/v1/payments/${payment!.id}/receipt`)).status).toBe(404);
    const pay = await rival.post('/api/v1/payments', { subscriptionId: member.subscriptions[0]!.id, amount: '1', method: 'CASH' });
    expect(pay.status).toBe(404);
    expect((await rival.get('/api/v1/members')).body.total).toBe(0);
  });
});

describe('receipts and dashboard', () => {
  it('builds a receipt from stored records', async () => {
    const plan = await createPlan(owner);
    const { payment } = await registerOk(owner, { sale: { planId: plan.id, payment: { amount: '2000', method: 'UPI' } } });
    const res = await owner.get(`/api/v1/payments/${payment!.id}/receipt`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      payment: { receiptNo: 'RCPT-000001', amount: '2000.00' },
      gym: { name: 'Gym billing', currency: 'INR' },
      branch: { name: 'Alpha' },
      subscription: { planName: 'Monthly', amountDue: '0.00' },
    });
  });

  it('computes KPIs from the database and hides money from roles without finance access', async () => {
    const plan = await createPlan(owner, { durationValue: 30, durationUnit: 'DAY', registrationFee: '0' });
    await registerOk(owner, { sale: { planId: plan.id, payment: { amount: '1500', method: 'CASH' } } });
    await registerOk(owner, { sale: { planId: plan.id, startDate: addDays(today, -26), payment: { amount: '1000', method: 'UPI' } } });
    await registerOk(owner, { sale: { planId: plan.id, startDate: addDays(today, -45) } });
    // Running but unpaid: still an active member (status PENDING_PAYMENT).
    await registerOk(owner, { sale: { planId: plan.id, startDate: addDays(today, -3) } });

    const res = await owner.get('/api/v1/dashboard');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.canViewFinance).toBe(true);
    expect(res.body.kpis).toMatchObject({
      totalMembers: 4,
      activeMembers: 3,
      expiredMembers: 1,
      expiringIn7: 1,
      collected: '2500.00',
      outstanding: '3500.00',
    });
    expect(res.body.planDistribution).toEqual([{ planName: 'Monthly', count: 3 }]);
    expect(res.body.collectionsByMonth).toHaveLength(6);
    expect(res.body.collectionsByMonth.at(-1).amount).toBe('2500.00');
    expect(res.body.recentPayments).toHaveLength(2);
    expect(res.body.overdue.length).toBe(3);

    const desk = await signIn(gym.emails.reception);
    const limited = await desk.get('/api/v1/dashboard');
    expect(limited.status).toBe(200);
    expect(limited.body.canViewFinance).toBe(false);
    expect(limited.body.kpis.collected).toBeNull();
    expect(limited.body.collectionsByMonth).toEqual([]);
  });
});
