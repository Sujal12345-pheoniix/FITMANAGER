import { describe, expect, it } from 'vitest';
import { toCalendarDate as d } from './date';
import { deriveSubscriptionStatus } from './status';
import { effectiveEndDate, inclusiveDays, isFrozenOn, renewalStartDate } from './subscription';

describe('renewalStartDate', () => {
  const today = d('2026-12-07');
  it('starts today for a first membership', () => {
    expect(renewalStartDate(null, today)).toBe('2026-12-07');
  });
  it('early renewal stacks on the day after the current end', () => {
    expect(renewalStartDate(d('2026-12-20'), today)).toBe('2026-12-21');
    expect(renewalStartDate(d('2026-12-07'), today)).toBe('2026-12-08'); // expires today
  });
  it('late renewal starts today, not in the past', () => {
    expect(renewalStartDate(d('2026-12-06'), today)).toBe('2026-12-07');
    expect(renewalStartDate(d('2026-10-01'), today)).toBe('2026-12-07');
  });
});

describe('freeze and extension', () => {
  it('counts inclusive days', () => {
    expect(inclusiveDays(d('2026-12-01'), d('2026-12-01'))).toBe(1);
    expect(inclusiveDays(d('2026-12-01'), d('2026-12-10'))).toBe(10);
  });
  it('pushes the effective end by extension + freeze days', () => {
    expect(effectiveEndDate(d('2026-12-31'), 5, 10)).toBe('2027-01-15');
    expect(effectiveEndDate(d('2026-12-31'), 0, 0)).toBe('2026-12-31');
  });
  it('reports frozen only inside the window', () => {
    expect(isFrozenOn(d('2026-12-05'), d('2026-12-10'), d('2026-12-07'))).toBe(true);
    expect(isFrozenOn(d('2026-12-05'), d('2026-12-10'), d('2026-12-11'))).toBe(false);
    expect(isFrozenOn(null, null, d('2026-12-07'))).toBe(false);
  });
  it('a frozen window makes the subscription FROZEN, then ACTIVE again after it', () => {
    const sub = {
      state: 'ACTIVE' as const,
      startDate: d('2026-11-01'),
      endDate: d('2027-01-10'),
      frozenFrom: d('2026-12-05'),
      frozenUntil: d('2026-12-14'),
    };
    expect(deriveSubscriptionStatus(sub, d('2026-12-07'))).toBe('FROZEN');
    expect(deriveSubscriptionStatus(sub, d('2026-12-15'))).toBe('ACTIVE');
  });
});
