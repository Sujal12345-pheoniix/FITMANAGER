/**
 * Phase 4: attendance (eligibility, overrides, one open visit, cards, auto check-out, stats),
 * trainers (profiles, schedule, clients, sessions, pay), expenses (with bill uploads) and staff.
 */
import {
  addDays,
  type AttendanceListDto,
  type AttendanceStatsDto,
  type CalendarDate,
  type CheckInCandidateDto,
  type CheckInResultDto,
  type DashboardDto,
  type ExpenseCategoryDto,
  type ExpenseDto,
  type ExpenseListDto,
  type MemberAttendanceDto,
  type MemberCardDto,
  type MemberCreateResultDto,
  type PlanDto,
  type PresentNowDto,
  type StaffDetailDto,
  type TrainerDetailDto,
  type TrainerListItemDto,
  type TrainerPayoutDto,
  type TrainerPayStatementDto,
  type TrainingSessionDto,
  todayIn,
} from '@fitmanager/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/core/prisma';
import { closeStaleVisits } from '../src/modules/attendance/attendance.service';
import { cardToken } from '../src/modules/attendance/card';
import { detectType, stripJpegMetadata, stripPngMetadata } from '../src/lib/files';
import { type Client, createGym, type Fixture, ORIGIN, resetDb, signIn } from './helpers';

let gym: Fixture;
let owner: Client;
let today: CalendarDate;
let phoneSeq = 0;

beforeEach(async () => {
  await resetDb();
  gym = await createGym('ops');
  owner = await signIn(gym.emails.owner);
  today = todayIn('Asia/Kolkata');
});

const nextPhone = () => `97000${String(++phoneSeq).padStart(5, '0')}`;

async function createPlan(body: Record<string, unknown> = {}): Promise<PlanDto> {
  const res = await owner.post('/api/v1/plans', { name: `Plan ${phoneSeq}-${Math.random()}`, durationValue: 1, durationUnit: 'MONTH', price: '2000', ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as PlanDto;
}

/** A member with a membership starting today (unless `sale` is null). */
async function member(sale: Record<string, unknown> | null = {}, extra: Record<string, unknown> = {}) {
  const plan = sale === null ? null : await createPlan();
  const res = await owner.post('/api/v1/members', {
    fullName: `Member ${phoneSeq + 1}`,
    phone: nextPhone(),
    homeBranchId: gym.branchA,
    ...(plan && { sale: { planId: plan.id, ...sale } }),
    ...extra,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return (res.body as MemberCreateResultDto).member;
}

const checkIn = (c: Client, body: Record<string, unknown>) => c.post('/api/v1/attendance/check-ins', { branchId: gym.branchA, ...body });

// ------------------------------------------------------------------------------ attendance

describe('check-in', () => {
  it('lets in an eligible member, shows them as present, then checks them out', async () => {
    const m = await member();
    const res = await checkIn(owner, { memberId: m.id });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const r = res.body as CheckInResultDto;
    expect(r.eligibility).toMatchObject({ eligible: true, balanceDue: '2000.00' });
    expect(r.checkIn).toMatchObject({ method: 'MANUAL', checkOutAt: null, overrideReason: null, branch: { id: gym.branchA } });
    expect(r.checkIn.member.phoneLast4).toHaveLength(4);
    expect(r.checkIn.planName).toBeTruthy();

    const present = (await owner.get('/api/v1/attendance/present')).body as PresentNowDto;
    expect(present.items.map((v) => v.member.id)).toEqual([m.id]);

    const again = await checkIn(owner, { memberId: m.id });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('ALREADY_CHECKED_IN');

    const out = await owner.post(`/api/v1/attendance/check-ins/${r.checkIn.id}/check-out`);
    expect(out.status).toBe(200);
    expect(out.body).toMatchObject({ checkOutSource: 'STAFF' });
    expect((await owner.post(`/api/v1/attendance/check-ins/${r.checkIn.id}/check-out`)).status).toBe(409);
    expect(((await owner.get('/api/v1/attendance/present')).body as PresentNowDto).items).toHaveLength(0);
    // A new visit is allowed once the last one is closed.
    expect((await checkIn(owner, { memberId: m.id })).status).toBe(201);
  });

  it('refuses an expired membership unless a manager overrides it with a reason, and audits the override', async () => {
    const m = await member();
    await prisma.subscription.updateMany({
      where: { memberId: m.id },
      data: { startDate: new Date(`${addDays(today, -40)}T00:00:00Z`), endDate: new Date(`${addDays(today, -10)}T00:00:00Z`), effectiveEndDate: new Date(`${addDays(today, -10)}T00:00:00Z`) },
    });
    const refused = await checkIn(owner, { memberId: m.id });
    expect(refused.status).toBe(422);
    expect(refused.body.error).toMatchObject({ code: 'NOT_ELIGIBLE' });
    expect(refused.body.error.message).toMatch(/^Membership expired on/);

    const reception = await signIn(gym.emails.reception);
    const denied = await checkIn(reception, { memberId: m.id, overrideReason: 'Paying tomorrow' });
    expect(denied.status).toBe(403);

    const manager = await signIn(gym.emails.manager);
    const ok = await checkIn(manager, { memberId: m.id, overrideReason: 'Renewal promised' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    const v = (ok.body as CheckInResultDto).checkIn;
    expect(v).toMatchObject({ overrideReason: 'Renewal promised', planName: null });
    expect(v.overriddenProblem).toMatch(/^Membership expired on/);

    const log = await prisma.auditLog.findFirst({ where: { tenantId: gym.tenantId, action: 'attendance.override' } });
    expect(log).toMatchObject({ entityId: v.id });
    const list = (await owner.get(`/api/v1/attendance/check-ins?from=${today}&to=${today}&view=overridden`)).body as AttendanceListDto;
    expect(list.items.map((i) => i.id)).toEqual([v.id]);
  });

  it('refuses members with no membership, suspended members and plans not sold at the branch', async () => {
    const none = await member(null);
    expect((await checkIn(owner, { memberId: none.id })).body.error.message).toBe('No membership yet');

    const s = await member();
    await owner.post(`/api/v1/members/${s.id}/suspension`, { suspended: true, reason: 'Rude to staff' });
    expect((await checkIn(owner, { memberId: s.id })).body.error.message).toBe('Member is suspended: Rude to staff');

    const betaOnly = await createPlan({ branchIds: [gym.branchB] });
    const b = await owner.post('/api/v1/members', { fullName: 'Beta Person', phone: nextPhone(), homeBranchId: gym.branchB, sale: { planId: betaOnly.id } });
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    const id = (b.body as MemberCreateResultDto).member.id;
    const refused = await checkIn(owner, { memberId: id });
    expect(refused.body.error.message).toMatch(/is not valid at Alpha$/);
    expect((await checkIn(owner, { memberId: id, branchId: gym.branchB })).status).toBe(201);
  });

  it('allows only one open visit even when two desks check in at once', async () => {
    const m = await member();
    const manager = await signIn(gym.emails.manager);
    const results = await Promise.all([checkIn(owner, { memberId: m.id }), checkIn(manager, { memberId: m.id, branchId: gym.branchB })]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await prisma.checkIn.count({ where: { memberId: m.id, checkOutAt: null } })).toBe(1);
  });

  it('keeps staff to their own branches', async () => {
    const m = await member();
    const reception = await signIn(gym.emails.reception);
    expect((await checkIn(reception, { memberId: m.id, branchId: gym.branchB })).status).toBe(403);
    expect((await reception.get(`/api/v1/attendance/present?branchId=${gym.branchB}`)).status).toBe(403);
    expect((await checkIn(reception, { memberId: m.id })).status).toBe(201);
  });

  it('finds members for the desk with their eligibility and no full phone number', async () => {
    const m = await member({}, { fullName: 'Zoya Desk' });
    const res = await owner.get(`/api/v1/attendance/search?q=zoya&branchId=${gym.branchA}`);
    expect(res.status).toBe(200);
    const [c] = (res.body as { items: CheckInCandidateDto[] }).items;
    expect(c).toMatchObject({ id: m.id, fullName: 'Zoya Desk', eligibility: { eligible: true, openVisit: null } });
    expect(JSON.stringify(c)).not.toContain(m.phone);
  });

  it('closes visits left open past the gym’s window, at the end of the window', async () => {
    const m = await member();
    const v = (await checkIn(owner, { memberId: m.id })).body as CheckInResultDto;
    const fiveHoursAgo = new Date(Date.now() - 5 * 3_600_000);
    await prisma.checkIn.update({ where: { id: v.checkIn.id }, data: { checkInAt: fiveHoursAgo } });
    // Stale visits no longer count as present, even before the job runs.
    expect(((await owner.get('/api/v1/attendance/present')).body as PresentNowDto).items).toHaveLength(0);
    // And the member can check in again: the stale visit is closed on the way.
    expect((await checkIn(owner, { memberId: m.id })).status).toBe(201);
    const closed = await prisma.checkIn.findUniqueOrThrow({ where: { id: v.checkIn.id } });
    expect(closed.checkOutSource).toBe('AUTO');
    expect(closed.checkOutAt!.getTime() - fiveHoursAgo.getTime()).toBe(4 * 3_600_000);

    const other = await member();
    const w = (await checkIn(owner, { memberId: other.id })).body as CheckInResultDto;
    await prisma.checkIn.update({ where: { id: w.checkIn.id }, data: { checkInAt: fiveHoursAgo } });
    expect(await closeStaleVisits()).toBe(1);
    expect(await closeStaleVisits()).toBe(0);
  });

  it('counts visits per day and per hour, and lists a member’s history', async () => {
    const a = await member();
    const b = await member();
    await checkIn(owner, { memberId: a.id });
    await checkIn(owner, { memberId: b.id });
    const stats = (await owner.get(`/api/v1/attendance/stats?from=${addDays(today, -6)}&to=${today}`)).body as AttendanceStatsDto;
    expect(stats).toMatchObject({ visits: 2, uniqueMembers: 2 });
    expect(stats.daily).toHaveLength(7);
    expect(stats.daily.at(-1)).toEqual({ date: today, visits: 2 });
    expect(stats.heatmap.flat().reduce((x, y) => x + y, 0)).toBe(2);
    expect(stats.byHour.reduce((x, y) => x + y, 0)).toBe(2);

    const hist = (await owner.get(`/api/v1/attendance/members/${a.id}`)).body as MemberAttendanceDto;
    expect(hist).toMatchObject({ visitsThisMonth: 1, visitsLast30Days: 1 });
    expect((await owner.get(`/api/v1/attendance/stats?from=${today}&to=${addDays(today, 400)}`)).status).toBe(400);

    const dash = (await owner.get('/api/v1/dashboard')).body as DashboardDto;
    expect(dash.kpis).toMatchObject({ checkInsToday: 2, presentNow: 2 });
  });
});

describe('check-in cards', () => {
  it('checks in with a card, refuses forged, foreign and replaced cards', async () => {
    const m = await member();
    const card = (await owner.get(`/api/v1/attendance/members/${m.id}/card`)).body as MemberCardDto;
    expect(card.token).toMatch(/^FMC1\./);
    expect(card.qrSvg).toContain('<svg');

    const forged = card.token.slice(0, -3) + (card.token.endsWith('AAA') ? 'BBB' : 'AAA');
    expect((await checkIn(owner, { cardToken: forged })).body.error.message).toBe('This card is not valid at this gym');
    expect((await checkIn(owner, { cardToken: 'hello' })).body.error.message).toBe('This is not a FitManager check-in card');
    const otherGym = await prisma.tenant.create({ data: { name: 'Other', slug: 'other' } });
    expect((await checkIn(owner, { cardToken: cardToken(otherGym.id, m.id, 1) })).status).toBe(400);

    const reissued = await owner.post(`/api/v1/attendance/members/${m.id}/card/reissue`, { reason: 'Lost the card' });
    expect(reissued.status).toBe(200);
    expect((reissued.body as MemberCardDto).cardVersion).toBe(2);
    const old = await checkIn(owner, { cardToken: card.token });
    expect(old.status).toBe(422);
    expect(old.body.error.code).toBe('CARD_REPLACED');

    const ok = await checkIn(owner, { cardToken: (reissued.body as MemberCardDto).token });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect((ok.body as CheckInResultDto).checkIn.method).toBe('QR');
  });

  it('only staff who can edit members can print cards', async () => {
    const m = await member();
    const trainer = await signIn(gym.emails.trainer);
    expect((await trainer.get(`/api/v1/attendance/members/${m.id}/card`)).status).toBe(403);
  });
});

// ------------------------------------------------------------------------------ trainers

async function createTrainer(body: Record<string, unknown> = {}) {
  const res = await owner.post('/api/v1/trainers', {
    fullName: 'Vikram Rao',
    phone: nextPhone(),
    specializations: ['Strength', 'Strength', 'Yoga'],
    homeBranchId: gym.branchA,
    joinedOn: today,
    monthlySalary: '15000',
    sessionRate: '500',
    ...body,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as TrainerDetailDto;
}

describe('trainers', () => {
  it('creates a trainer and hides pay from staff without finance access', async () => {
    const t = await createTrainer();
    expect(t).toMatchObject({ specializations: ['Strength', 'Yoga'], monthlySalary: '15000.00', sessionRate: '500.00', isActive: true });
    const reception = await signIn(gym.emails.reception);
    const list = ((await reception.get('/api/v1/trainers')).body as { items: TrainerListItemDto[] }).items;
    expect(list[0]).toMatchObject({ id: t.id, monthlySalary: null, sessionRate: null });
    expect((await reception.post('/api/v1/trainers', {})).status).toBe(403);
  });

  it('saves a weekly schedule and rejects overlapping shifts', async () => {
    const t = await createTrainer();
    const ok = await owner.put(`/api/v1/trainers/${t.id}/shifts`, {
      shifts: [
        { weekday: 1, branchId: gym.branchA, start: '06:00', end: '10:00' },
        { weekday: 1, branchId: gym.branchB, start: '17:00', end: '21:00' },
      ],
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((ok.body as TrainerDetailDto).shifts.map((s) => `${s.weekday} ${s.start}-${s.end} ${s.branchName}`)).toEqual([
      '1 06:00-10:00 Alpha',
      '1 17:00-21:00 Beta',
    ]);
    const bad = await owner.put(`/api/v1/trainers/${t.id}/shifts`, {
      shifts: [
        { weekday: 2, branchId: gym.branchA, start: '06:00', end: '10:00' },
        { weekday: 2, branchId: gym.branchA, start: '09:00', end: '11:00' },
      ],
    });
    expect(bad.status).toBe(400);
  });

  it('assigns one trainer per member at a time and refuses to deactivate a trainer with clients', async () => {
    const t1 = await createTrainer();
    const t2 = await createTrainer({ fullName: 'Second Trainer' });
    const m = await member();
    const a = await owner.post(`/api/v1/trainers/${t1.id}/assignments`, { memberId: m.id });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    const clash = await owner.post(`/api/v1/trainers/${t2.id}/assignments`, { memberId: m.id });
    expect(clash.status).toBe(409);
    expect(clash.body.error.message).toContain('Vikram Rao');

    expect((await owner.post(`/api/v1/trainers/${t1.id}/status`, { isActive: false })).status).toBe(409);
    const ended = await owner.post(`/api/v1/trainers/assignments/${a.body.id}/end`, {});
    expect(ended.status).toBe(200);
    expect((await owner.post(`/api/v1/trainers/${t2.id}/assignments`, { memberId: m.id })).status).toBe(201);
    const history = ((await owner.get(`/api/v1/trainers/assignments/member/${m.id}`)).body as { items: { trainerName: string; endDate: string | null }[] }).items;
    expect(history.map((h) => [h.trainerName, h.endDate === null])).toEqual([
      ['Second Trainer', true],
      ['Vikram Rao', false],
    ]);
  });

  it('lets a trainer log only their own sessions', async () => {
    const trainerUser = await prisma.tenantMembership.findUniqueOrThrow({ where: { id: gym.memberships.trainer } });
    const own = await createTrainer({ userId: trainerUser.userId });
    const other = await createTrainer({ fullName: 'Someone Else' });
    const trainer = await signIn(gym.emails.trainer);
    const body = { branchId: gym.branchA, date: today, startTime: '07:00', status: 'COMPLETED' };
    expect((await trainer.post(`/api/v1/trainers/${own.id}/sessions`, body)).status).toBe(201);
    expect((await trainer.post(`/api/v1/trainers/${other.id}/sessions`, body)).status).toBe(403);
    expect((await trainer.get(`/api/v1/trainers/${own.id}`)).body).toMatchObject({ isSelf: true, monthlySalary: null });
    const future = await trainer.post(`/api/v1/trainers/${own.id}/sessions`, { ...body, date: addDays(today, 2) });
    expect(future.status).toBe(400);
  });

  it('records a month’s pay once, as an expense, and can void it', async () => {
    const t = await createTrainer();
    const month = today.slice(0, 7);
    for (let i = 0; i < 3; i++) {
      const s = await owner.post(`/api/v1/trainers/${t.id}/sessions`, { branchId: gym.branchA, date: today, status: 'COMPLETED' });
      expect(s.status, JSON.stringify(s.body)).toBe(201);
    }
    await owner.post(`/api/v1/trainers/${t.id}/sessions`, { branchId: gym.branchA, date: today, status: 'CANCELLED' });
    // A rate change does not change sessions already logged.
    await owner.put(`/api/v1/trainers/${t.id}`, { fullName: 'Vikram Rao', phone: t.phone, homeBranchId: gym.branchA, joinedOn: today, monthlySalary: '15000', sessionRate: '900' });

    const statement = (await owner.get(`/api/v1/trainers/${t.id}/pay?month=${month}`)).body as TrainerPayStatementDto;
    expect(statement).toMatchObject({ salary: '15000.00', completedUnpaid: { count: 3, amount: '1500.00' }, due: '16500.00', payout: null });

    const pay = { month, salary: '15000', adjustment: '-500', adjustmentNote: 'Advance', paidOn: today, method: 'BANK_TRANSFER', branchId: gym.branchA };
    const key = 'payout-key-0001';
    const res = await owner.agent.post(`/api/v1/trainers/${t.id}/payouts`).set('Origin', ORIGIN).set('X-CSRF-Token', owner.csrf).set('Idempotency-Key', key).send(pay);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const payout = res.body as TrainerPayoutDto;
    expect(payout).toMatchObject({ salary: '15000.00', sessionCount: 3, sessionAmount: '1500.00', adjustment: '-500.00', total: '16000.00' });
    // A replay returns the same payout; a second payout for the month is refused.
    const replay = await owner.agent.post(`/api/v1/trainers/${t.id}/payouts`).set('Origin', ORIGIN).set('X-CSRF-Token', owner.csrf).set('Idempotency-Key', key).send(pay);
    expect(replay.body.id).toBe(payout.id);
    expect((await owner.post(`/api/v1/trainers/${t.id}/payouts`, pay)).status).toBe(409);

    const expense = (await owner.get(`/api/v1/expenses/${payout.expenseId}`)).body as ExpenseDto;
    expect(expense).toMatchObject({ amount: '16000.00', category: { name: 'Trainer pay' }, vendor: 'Vikram Rao', payout: { id: payout.id } });
    // Paying a trainer before anyone opened Expenses still leaves the gym its starter categories.
    expect((await categories()).map((c) => c.name)).toEqual(expect.arrayContaining(['Rent', 'Trainer pay']));
    // Paid sessions are locked; the expense can only change through the payout.
    const sessions = ((await owner.get(`/api/v1/trainers/${t.id}/sessions?month=${month}`)).body as { items: TrainingSessionDto[] }).items;
    const paid = sessions.find((s) => s.paid)!;
    expect((await owner.patch(`/api/v1/trainers/sessions/${paid.id}`, { branchId: gym.branchA, date: today, status: 'NO_SHOW' })).status).toBe(409);
    expect((await owner.post(`/api/v1/expenses/${payout.expenseId}/void`, { reason: 'Wrong' })).status).toBe(409);

    expect((await owner.post(`/api/v1/trainers/payouts/${payout.id}/void`, { reason: 'Wrong amount' })).status).toBe(204);
    const after = (await owner.get(`/api/v1/trainers/${t.id}/pay?month=${month}`)).body as TrainerPayStatementDto;
    expect(after).toMatchObject({ payout: null, completedUnpaid: { count: 3 } });
    expect(((await owner.get(`/api/v1/expenses/${payout.expenseId}`)).body as ExpenseDto).voidedAt).not.toBeNull();
    expect((await owner.post(`/api/v1/trainers/${t.id}/payouts`, pay)).status).toBe(201);

    const reception = await signIn(gym.emails.reception);
    expect((await reception.get(`/api/v1/trainers/${t.id}/pay?month=${month}`)).status).toBe(403);
  });
});

// ------------------------------------------------------------------------------ expenses

async function categories() {
  return ((await owner.get('/api/v1/expenses/categories')).body as { items: ExpenseCategoryDto[] }).items;
}

async function createExpense(body: Record<string, unknown> = {}) {
  const rent = (await categories()).find((c) => c.name === 'Rent')!;
  const res = await owner.post('/api/v1/expenses', {
    branchId: gym.branchA,
    categoryId: rent.id,
    amount: '45000',
    expenseDate: today,
    vendor: 'Landlord',
    method: 'BANK_TRANSFER',
    ...body,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as ExpenseDto;
}

/** A minimal JPEG: SOI, an APP1 (EXIF) segment, a comment, SOS with data, EOI. Built from hex. */
function jpegWithExif(): Buffer {
  const exif = Buffer.concat([Buffer.from('ffe1', 'hex'), Buffer.from([0, 12]), Buffer.from('457869660000475053', 'hex'), Buffer.from([1])]);
  return Buffer.concat([Buffer.from('ffd8', 'hex'), exif, Buffer.from('fffe0005414243', 'hex'), Buffer.from('ffda000201020304', 'hex'), Buffer.from('ffd9', 'hex')]);
}

describe('expenses', () => {
  it('starts every gym with categories, including the built-in trainer pay one', async () => {
    const list = await categories();
    expect(list.map((c) => c.name)).toEqual(expect.arrayContaining(['Rent', 'Electricity & utilities', 'Trainer pay']));
    const builtIn = list.find((c) => c.systemKey === 'TRAINER_PAY')!;
    expect((await owner.patch(`/api/v1/expenses/categories/${builtIn.id}`, { name: 'Coaches' })).status).toBe(400);
    expect((await createExpenseRaw({ categoryId: builtIn.id })).status).toBe(400);
    expect((await owner.post('/api/v1/expenses/categories', { name: 'rent' })).status).toBe(201); // names are case-sensitive
    expect((await owner.post('/api/v1/expenses/categories', { name: 'Rent' })).status).toBe(409);
  });

  async function createExpenseRaw(body: Record<string, unknown>) {
    return owner.post('/api/v1/expenses', { branchId: gym.branchA, amount: '10', expenseDate: today, method: 'CASH', ...body });
  }

  it('records, edits (audited), voids and totals expenses', async () => {
    const e = await createExpense();
    await createExpense({ amount: '1200.50', vendor: 'BESCOM', categoryId: (await categories()).find((c) => c.name === 'Electricity & utilities')!.id });
    const edited = await owner.put(`/api/v1/expenses/${e.id}`, {
      branchId: gym.branchA,
      categoryId: e.category.id,
      amount: '46000',
      expenseDate: today,
      vendor: 'Landlord',
      method: 'BANK_TRANSFER',
    });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    const audit = await prisma.auditLog.findFirst({ where: { tenantId: gym.tenantId, action: 'expense.updated' } });
    expect(audit?.metadata).toMatchObject({ changed: ['amount'], before: { amount: '45000.00' }, after: { amount: '46000.00' } });

    let list = (await owner.get(`/api/v1/expenses?from=${today}&to=${today}`)).body as ExpenseListDto;
    expect(list.summary).toMatchObject({ total: '47200.50', count: 2 });
    expect(list.summary.byCategory[0]).toMatchObject({ name: 'Rent', total: '46000.00' });

    expect((await owner.post(`/api/v1/expenses/${e.id}/void`, { reason: 'Duplicate entry' })).status).toBe(200);
    list = (await owner.get(`/api/v1/expenses?from=${today}&to=${today}`)).body as ExpenseListDto;
    expect(list.summary.total).toBe('1200.50');
    expect(list.items).toHaveLength(1);
    const withVoided = (await owner.get(`/api/v1/expenses?from=${today}&to=${today}&includeVoided=true`)).body as ExpenseListDto;
    expect(withVoided.items).toHaveLength(2);
    expect(withVoided.summary.total).toBe('1200.50');
    expect((await owner.put(`/api/v1/expenses/${e.id}`, { branchId: gym.branchA, categoryId: e.category.id, amount: '1', expenseDate: today, method: 'CASH' })).status).toBe(409);

    const dash = (await owner.get('/api/v1/dashboard')).body as DashboardDto;
    expect(dash.kpis.expenses).toBe('1200.50');
  });

  it('rejects future dates and keeps branch staff and receptionists out', async () => {
    const rent = (await categories()).find((c) => c.name === 'Rent')!;
    expect((await createExpenseRaw({ categoryId: rent.id, expenseDate: addDays(today, 1) })).status).toBe(400);
    const reception = await signIn(gym.emails.reception);
    expect((await reception.get(`/api/v1/expenses?from=${today}&to=${today}`)).status).toBe(403);
  });

  it('stores bills without photo metadata, serves them safely, and refuses other files', async () => {
    const e = await createExpense();
    const jpeg = jpegWithExif();
    expect(detectType(jpeg)).toBe('image/jpeg');
    const up = await owner.agent
      .post(`/api/v1/expenses/${e.id}/attachments`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', owner.csrf)
      .set('Content-Type', 'image/jpeg')
      .set('X-File-Name', encodeURIComponent('bill "march".jpg'))
      .send(jpeg);
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    const att = (up.body as ExpenseDto).attachments[0]!;
    expect(att).toMatchObject({ fileName: 'bill march .jpg', contentType: 'image/jpeg' });

    const file = await owner.get(`/api/v1/expenses/${e.id}/attachments/${att.id}`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(file.status).toBe(200);
    expect(file.headers['x-content-type-options']).toBe('nosniff');
    expect(file.headers['content-security-policy']).toContain('sandbox');
    const stored = file.body as Buffer;
    expect(stored.includes(Buffer.from('457869660000', 'hex'))).toBe(false); // no EXIF
    expect(stored.includes(Buffer.from('414243', 'hex'))).toBe(false); // no comment
    expect(stored.includes(Buffer.from('01020304', 'hex'))).toBe(true); // image data kept

    const text = await owner.agent
      .post(`/api/v1/expenses/${e.id}/attachments`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', owner.csrf)
      .set('Content-Type', 'image/jpeg')
      .send(Buffer.from('not really an image'));
    expect(text.status).toBe(415);

    const other = await createGym('ops2');
    const stranger = await signIn(other.emails.owner);
    expect((await stranger.get(`/api/v1/expenses/${e.id}/attachments/${att.id}`)).status).toBe(404);

    const removed = await owner.delete(`/api/v1/expenses/${e.id}/attachments/${att.id}`);
    expect((removed.body as ExpenseDto).attachments).toHaveLength(0);
  });

  it('strips PNG text and EXIF chunks', () => {
    const chunk = (type: string, data: Buffer) => {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(data.length);
      return Buffer.concat([len, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)]);
    };
    const png = Buffer.concat([
      Buffer.from('89504e470d0a1a0a', 'hex'),
      chunk('IHDR', Buffer.alloc(13)),
      chunk('tEXt', Buffer.from('Author\0me', 'latin1')),
      chunk('eXIf', Buffer.from('gps')),
      chunk('IDAT', Buffer.from([1, 2, 3])),
      chunk('IEND', Buffer.alloc(0)),
    ]);
    const out = stripPngMetadata(png);
    expect(out.includes(Buffer.from('tEXt'))).toBe(false);
    expect(out.includes(Buffer.from('eXIf'))).toBe(false);
    expect(out.includes(Buffer.from('IDAT'))).toBe(true);
    expect(() => stripJpegMetadata(Buffer.from('ffd8ff', 'hex'))).toThrow();
  });
});

// ------------------------------------------------------------------------------ staff

describe('staff pages', () => {
  it('shows a team member’s month and lets the owner sign them out everywhere', async () => {
    const reception = await signIn(gym.emails.reception);
    const m = await member();
    expect((await checkIn(reception, { memberId: m.id })).status).toBe(201);

    const detail = (await owner.get(`/api/v1/staff/${gym.memberships.reception}`)).body as StaffDetailDto;
    expect(detail).toMatchObject({ role: 'RECEPTIONIST', activeSessions: 1, thisMonth: { checkInsRecorded: 1, amountCollected: '0.00' } });
    expect(detail.recentActivity).not.toBeNull();

    const out = await owner.post(`/api/v1/staff/${gym.memberships.reception}/sign-out`);
    expect(out.body).toEqual({ sessionsEnded: 1 });
    expect((await reception.get('/api/v1/attendance/present')).status).toBe(401);

    const manager = await signIn(gym.emails.manager);
    expect((await manager.post(`/api/v1/staff/${gym.memberships.trainer}/sign-out`)).status).toBe(403);
    const seen = (await manager.get(`/api/v1/staff/${gym.memberships.trainer}`)).body as StaffDetailDto;
    expect(seen.thisMonth.amountCollected).toBe('0.00');
  });
});
