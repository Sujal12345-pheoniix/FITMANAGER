import { describe, expect, it } from 'vitest';
import { toCalendarDate as d } from './date';
import {
  deriveMemberStatus,
  derivePaymentStatus,
  deriveSubscriptionStatus,
  isEntitledOn,
  type SubscriptionDates,
} from './status';

const today = d('2026-12-07');
const sub = (start: string, end: string, state: SubscriptionDates['state'] = 'ACTIVE') => ({
  state,
  startDate: d(start),
  endDate: d(end),
});
const paid = { finalAmount: '1500', amountPaid: '1500' };

describe('deriveSubscriptionStatus', () => {
  it.each([
    ['starts tomorrow', sub('2026-12-08', '2027-01-07'), 'UPCOMING'],
    ['mid-period', sub('2026-11-01', '2027-01-31'), 'ACTIVE'],
    ['7 days left', sub('2026-11-14', '2026-12-14'), 'EXPIRING_SOON'],
    ['1 day left', sub('2026-11-14', '2026-12-08'), 'EXPIRING_SOON'],
    ['ends today', sub('2026-11-07', '2026-12-07'), 'EXPIRES_TODAY'],
    ['ended yesterday', sub('2026-11-06', '2026-12-06'), 'EXPIRED'],
    ['frozen', sub('2026-11-01', '2027-01-31', 'FROZEN'), 'FROZEN'],
    ['cancelled', sub('2026-11-01', '2027-01-31', 'CANCELLED'), 'CANCELLED'],
  ] as const)('%s → %s', (_label, s, expected) => {
    expect(deriveSubscriptionStatus(s, today)).toBe(expected);
  });

  it('respects a custom expiring-soon window', () => {
    expect(deriveSubscriptionStatus(sub('2026-11-01', '2026-12-20'), today, 7)).toBe('ACTIVE');
    expect(deriveSubscriptionStatus(sub('2026-11-01', '2026-12-20'), today, 15)).toBe(
      'EXPIRING_SOON',
    );
  });

  it('a one-day membership starting today is valid today only', () => {
    const s = sub('2026-12-07', '2026-12-07');
    expect(isEntitledOn(s, today)).toBe(true);
    expect(isEntitledOn(s, d('2026-12-08'))).toBe(false);
    expect(isEntitledOn(s, d('2026-12-06'))).toBe(false);
  });
});

describe('derivePaymentStatus', () => {
  it.each([
    ['4000.00', '4000', 'PAID'],
    ['4000.00', '4500', 'PAID'],
    ['4000.00', '1000', 'PARTIAL'],
    ['4000.00', '0', 'UNPAID'],
    ['0.00', '0', 'PAID'],
  ] as const)('final %s paid %s → %s', (f, p, s) => {
    expect(derivePaymentStatus(f, p)).toBe(s);
  });
});

describe('deriveMemberStatus', () => {
  const active = sub('2026-11-01', '2027-01-31');

  it('suspension overrides everything', () => {
    expect(deriveMemberStatus({ suspended: true, current: { ...active, ...paid } }, today)).toBe(
      'SUSPENDED',
    );
  });
  it('no subscription', () => {
    expect(deriveMemberStatus({ suspended: false, current: null }, today)).toBe('NO_MEMBERSHIP');
  });
  it('unpaid active membership is pending payment; part-paid stays active', () => {
    expect(
      deriveMemberStatus(
        { suspended: false, current: { ...active, finalAmount: '1500', amountPaid: '0' } },
        today,
      ),
    ).toBe('PENDING_PAYMENT');
    expect(
      deriveMemberStatus(
        { suspended: false, current: { ...active, finalAmount: '1500', amountPaid: '500' } },
        today,
      ),
    ).toBe('ACTIVE');
  });
  it('expired wins over unpaid', () => {
    expect(
      deriveMemberStatus(
        {
          suspended: false,
          current: { ...sub('2026-10-01', '2026-11-30'), finalAmount: '1500', amountPaid: '0' },
        },
        today,
      ),
    ).toBe('EXPIRED');
  });
  it('expiring today counts as expiring soon', () => {
    expect(
      deriveMemberStatus(
        { suspended: false, current: { ...sub('2026-11-07', '2026-12-07'), ...paid } },
        today,
      ),
    ).toBe('EXPIRING_SOON');
  });
});
