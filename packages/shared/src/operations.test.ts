import { describe, expect, it } from 'vitest';
import type { CalendarDate } from './date';
import {
  appCodeWindow,
  checkEligibility,
  computePayout,
  type EligibilitySubscription,
  formatMinutes,
  minutesToTime,
  overlappingShifts,
  parseCardToken,
  timeToMinutes,
} from './operations';
import { trainerShiftsSchema } from './schemas/operations';

const d = (s: string) => s as CalendarDate;
const TODAY = d('2026-12-07');
const BRANCH = 'branch-a';

function sub(over: Partial<EligibilitySubscription> = {}): EligibilitySubscription {
  return {
    id: 's1',
    planName: 'Monthly',
    state: 'ACTIVE',
    startDate: d('2026-12-01'),
    endDate: d('2026-12-31'),
    frozenFrom: null,
    frozenUntil: null,
    branchIds: [],
    amountDue: '0.00',
    ...over,
  };
}

const check = (subscriptions: EligibilitySubscription[], over: Partial<Parameters<typeof checkEligibility>[0]> = {}) =>
  checkEligibility({
    archived: false,
    suspended: false,
    subscriptions,
    branchId: BRANCH,
    branchName: 'Andheri West',
    today: TODAY,
    ...over,
  });

describe('checkEligibility', () => {
  it('lets in a member whose membership covers today, and reports the balance', () => {
    const r = check([sub({ amountDue: '800.00' })]);
    expect(r).toMatchObject({ eligible: true, problem: null, balanceDue: '800.00' });
    expect(r.subscription).toEqual({ id: 's1', planName: 'Monthly', endDate: '2026-12-31', daysLeft: 24 });
    expect(r.message).toBe('Monthly, valid until 31 Dec 2026');
  });

  it('allows entry on the first and the last day', () => {
    expect(check([sub({ startDate: TODAY })]).eligible).toBe(true);
    expect(check([sub({ endDate: TODAY })]).eligible).toBe(true);
  });

  it('refuses archived and suspended members first', () => {
    expect(check([sub()], { archived: true }).problem).toBe('ARCHIVED');
    const s = check([sub()], { suspended: true, suspendedReason: 'Unpaid locker damage' });
    expect(s.problem).toBe('SUSPENDED');
    expect(s.message).toBe('Member is suspended: Unpaid locker damage');
  });

  it('explains an expired membership', () => {
    const r = check([sub({ startDate: d('2026-11-01'), endDate: d('2026-11-30') })]);
    expect(r).toMatchObject({ eligible: false, problem: 'EXPIRED', message: 'Membership expired on 30 Nov 2026' });
  });

  it('explains a renewal that starts later', () => {
    const r = check([
      sub({ id: 'old', startDate: d('2026-11-01'), endDate: d('2026-11-30') }),
      sub({ id: 'new', startDate: d('2026-12-10'), endDate: d('2027-01-09') }),
    ]);
    expect(r.problem).toBe('NOT_STARTED');
    expect(r.message).toBe('Membership expired on 30 Nov 2026; next membership starts on 10 Dec 2026');
    expect(check([sub({ startDate: d('2026-12-10') })]).message).toBe('Next membership starts on 10 Dec 2026');
  });

  it('refuses a frozen membership and says until when', () => {
    const r = check([sub({ frozenFrom: d('2026-12-05'), frozenUntil: d('2026-12-09'), endDate: d('2027-01-04') })]);
    expect(r).toMatchObject({ eligible: false, problem: 'FROZEN', message: 'Membership is frozen until 9 Dec 2026' });
  });

  it('refuses a plan that is not sold at this branch', () => {
    const r = check([sub({ branchIds: ['branch-b'] })]);
    expect(r).toMatchObject({ problem: 'BRANCH_NOT_ALLOWED', message: 'Monthly is not valid at Andheri West' });
    expect(check([sub({ branchIds: ['branch-b', BRANCH] })]).eligible).toBe(true);
  });

  it('distinguishes cancelled from never having a membership', () => {
    expect(check([sub({ state: 'CANCELLED' })]).problem).toBe('CANCELLED');
    expect(check([]).problem).toBe('NO_MEMBERSHIP');
  });

  it('ignores cancelled memberships in the balance', () => {
    expect(check([sub({ amountDue: '500.00' }), sub({ id: 'x', state: 'CANCELLED', amountDue: '900.00' })]).balanceDue).toBe('500.00');
  });
});

describe('parseCardToken', () => {
  const id = '01a250a1-3bfc-7122-af27-4a3cd8747d77';
  it('reads a well-formed token', () => {
    expect(parseCardToken(`FMC1.${id}.3.abcdefghijklmnop_-12`)).toEqual({
      kind: 'card',
      memberId: id,
      version: 3,
      window: null,
      signature: 'abcdefghijklmnop_-12',
    });
    expect(parseCardToken(`  FMC1.${id}.1.abcdefghijklmnopqrstuv \n`)?.version).toBe(1);
  });
  it('reads a member app code with its time window', () => {
    expect(parseCardToken(`FMA1.${id}.2.59876543.abcdefghijklmnop_-12`)).toEqual({
      kind: 'app',
      memberId: id,
      version: 2,
      window: 59876543,
      signature: 'abcdefghijklmnop_-12',
    });
  });
  it('rejects anything else', () => {
    for (const t of [
      '',
      id,
      `FMC2.${id}.1.abcdefghijklmnop`,
      `FMC1.${id}.x.abcdefghijklmnop`,
      `FMC1.${id}.1.short`,
      `FMC1.${id.toUpperCase()}.1.abcdefghijklmnop`,
      `FMA1.${id}.1.abcdefghijklmnop`, // app code without a window
      `FMC1.${id}.1.123.abcdefghijklmnop`, // card with a window
    ]) {
      expect(parseCardToken(t)).toBeNull();
    }
  });
});

describe('appCodeWindow', () => {
  it('changes every 30 seconds', () => {
    const t0 = Date.UTC(2026, 11, 8, 10, 0, 0);
    expect(appCodeWindow(t0 + 29_999)).toBe(appCodeWindow(t0));
    expect(appCodeWindow(t0 + 30_000)).toBe(appCodeWindow(t0) + 1);
    expect(appCodeWindow(new Date(t0))).toBe(appCodeWindow(t0));
  });
});

describe('time helpers', () => {
  it('converts between HH:MM and minutes', () => {
    expect(timeToMinutes('06:30')).toBe(390);
    expect(timeToMinutes('24:00')).toBe(1440);
    expect(minutesToTime(390)).toBe('06:30');
    expect(minutesToTime(1440)).toBe('24:00');
    expect(() => timeToMinutes('25:00')).toThrow();
  });
  it('formats for people', () => {
    expect(formatMinutes(390)).toBe('6:30 am');
    expect(formatMinutes(720)).toBe('12:00 pm');
    expect(formatMinutes(0)).toBe('12:00 am');
    expect(formatMinutes(1290)).toBe('9:30 pm');
  });
  it('finds overlapping shifts on the same day only', () => {
    const shifts = [
      { weekday: 1, startMinute: 360, endMinute: 600 },
      { weekday: 1, startMinute: 600, endMinute: 720 },
      { weekday: 1, startMinute: 540, endMinute: 660 },
      { weekday: 2, startMinute: 360, endMinute: 600 },
    ];
    expect(overlappingShifts(shifts)).toEqual([
      [0, 2],
      [1, 2],
    ]);
  });
  it('validates a weekly schedule', () => {
    const b = '01a24f6f-5d61-7c50-b065-1da62c942cab';
    expect(trainerShiftsSchema.safeParse({ shifts: [{ weekday: 1, branchId: b, start: '06:00', end: '10:00' }] }).success).toBe(true);
    expect(trainerShiftsSchema.safeParse({ shifts: [{ weekday: 1, branchId: b, start: '10:00', end: '06:00' }] }).success).toBe(false);
    expect(
      trainerShiftsSchema.safeParse({
        shifts: [
          { weekday: 1, branchId: b, start: '06:00', end: '10:00' },
          { weekday: 1, branchId: b, start: '09:00', end: '12:00' },
        ],
      }).success,
    ).toBe(false);
  });
});

describe('computePayout', () => {
  it('adds salary, completed sessions and the adjustment', () => {
    expect(computePayout({ salary: '15000', sessionRates: ['500', '500', '650.50'], adjustment: '-250' })).toEqual({
      salary: '15000.00',
      sessionCount: 3,
      sessionAmount: '1650.50',
      adjustment: '-250.00',
      total: '16400.50',
    });
    expect(computePayout({ salary: '0', sessionRates: [], adjustment: '0' }).total).toBe('0.00');
  });
});
