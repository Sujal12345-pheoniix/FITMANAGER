import { describe, expect, it } from 'vitest';
import {
  addDays,
  addMonthsRollForward,
  startOfDayIn,
  startOfMonth,
  countdownLabel,
  daysLeft,
  diffCalendarDays,
  expiryUrgency,
  isCalendarDate,
  isValidTimeZone,
  periodEndDate,
  toCalendarDate as d,
  todayIn,
} from './date';

describe('isCalendarDate', () => {
  it.each(['2026-01-01', '2024-02-29', '2000-02-29', '2026-12-31'])('accepts %s', (v) => {
    expect(isCalendarDate(v)).toBe(true);
  });
  it.each(['2026-02-29', '1900-02-29', '2026-13-01', '2026-04-31', '2026-1-1', '', '2026-01-01T00:00', 20260101])(
    'rejects %s',
    (v) => {
      expect(isCalendarDate(v)).toBe(false);
    },
  );
});

describe('addDays / diffCalendarDays', () => {
  it('crosses month, year and leap-day boundaries', () => {
    expect(addDays(d('2026-01-31'), 1)).toBe('2026-02-01');
    expect(addDays(d('2026-12-31'), 1)).toBe('2027-01-01');
    expect(addDays(d('2024-02-28'), 1)).toBe('2024-02-29');
    expect(addDays(d('2026-02-28'), 1)).toBe('2026-03-01');
    expect(addDays(d('2026-03-01'), -1)).toBe('2026-02-28');
  });
  it('is unaffected by DST transitions (whole days only)', () => {
    // Europe/US DST changes happen around these dates; calendar maths must ignore them.
    expect(diffCalendarDays(d('2026-03-30'), d('2026-03-28'))).toBe(2);
    expect(diffCalendarDays(d('2026-11-02'), d('2026-10-31'))).toBe(2);
  });
  it('counts a leap year as 366 days', () => {
    expect(diffCalendarDays(d('2025-01-01'), d('2024-01-01'))).toBe(366);
    expect(diffCalendarDays(d('2026-01-01'), d('2025-01-01'))).toBe(365);
  });
});

describe('addMonthsRollForward', () => {
  it('keeps the day when it exists', () => {
    expect(addMonthsRollForward(d('2026-01-15'), 1)).toBe('2026-02-15');
    expect(addMonthsRollForward(d('2026-10-15'), 3)).toBe('2027-01-15');
  });
  it('rolls forward to the 1st when the day does not exist', () => {
    expect(addMonthsRollForward(d('2026-01-31'), 1)).toBe('2026-03-01');
    expect(addMonthsRollForward(d('2026-01-29'), 1)).toBe('2026-03-01');
    expect(addMonthsRollForward(d('2024-01-29'), 1)).toBe('2024-02-29');
    expect(addMonthsRollForward(d('2026-03-31'), 1)).toBe('2026-05-01');
    expect(addMonthsRollForward(d('2026-12-31'), 2)).toBe('2027-03-01');
    expect(addMonthsRollForward(d('2026-11-30'), 3)).toBe('2027-03-01');
  });
  it('handles year rollover and multi-year spans', () => {
    expect(addMonthsRollForward(d('2026-11-10'), 3)).toBe('2027-02-10');
    expect(addMonthsRollForward(d('2024-02-29'), 12)).toBe('2025-03-01');
    expect(addMonthsRollForward(d('2024-02-29'), 48)).toBe('2028-02-29');
  });
});

describe('periodEndDate (inclusive end)', () => {
  it.each([
    ['2026-01-15', 1, 'MONTH', '2026-02-14'],
    ['2026-01-01', 1, 'MONTH', '2026-01-31'],
    ['2026-01-31', 1, 'MONTH', '2026-02-28'],
    ['2024-01-31', 1, 'MONTH', '2024-02-29'],
    ['2024-01-30', 1, 'MONTH', '2024-02-29'],
    ['2024-01-29', 1, 'MONTH', '2024-02-28'],
    ['2026-01-01', 3, 'MONTH', '2026-03-31'],
    ['2026-11-30', 3, 'MONTH', '2027-02-28'],
    ['2026-07-01', 6, 'MONTH', '2026-12-31'],
    ['2026-01-01', 1, 'YEAR', '2026-12-31'],
    ['2024-02-29', 1, 'YEAR', '2025-02-28'],
    ['2026-03-01', 30, 'DAY', '2026-03-30'],
    ['2026-03-01', 1, 'DAY', '2026-03-01'],
    ['2026-12-28', 1, 'WEEK', '2027-01-03'],
  ] as const)('%s + %i %s ends %s', (start, n, unit, end) => {
    expect(periodEndDate(d(start), n, unit)).toBe(end);
  });

  it('back-to-back renewals never overlap and never skip a day', () => {
    let start = d('2026-01-31');
    for (let i = 0; i < 24; i++) {
      const end = periodEndDate(start, 1, 'MONTH');
      expect(diffCalendarDays(end, start)).toBeGreaterThanOrEqual(27);
      const next = addDays(end, 1);
      expect(diffCalendarDays(next, end)).toBe(1);
      start = next;
    }
  });

  it('rejects non-positive or fractional durations', () => {
    expect(() => periodEndDate(d('2026-01-01'), 0, 'MONTH')).toThrow();
    expect(() => periodEndDate(d('2026-01-01'), 1.5, 'DAY')).toThrow();
  });
});

describe('todayIn', () => {
  it('uses the gym timezone, not UTC', () => {
    // 2026-12-07 20:00 UTC is already 2026-12-08 01:30 in India.
    const now = new Date('2026-12-07T20:00:00Z');
    expect(todayIn('Asia/Kolkata', now)).toBe('2026-12-08');
    expect(todayIn('UTC', now)).toBe('2026-12-07');
    expect(todayIn('America/Los_Angeles', now)).toBe('2026-12-07');
  });
  it('flips exactly at local midnight', () => {
    expect(todayIn('Asia/Kolkata', new Date('2026-12-07T18:29:59Z'))).toBe('2026-12-07');
    expect(todayIn('Asia/Kolkata', new Date('2026-12-07T18:30:00Z'))).toBe('2026-12-08');
  });
  it('validates zones', () => {
    expect(isValidTimeZone('Asia/Kolkata')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
  });
});

describe('daysLeft, urgency and labels', () => {
  const today = d('2026-12-07');
  it.each([
    ['2027-01-20', 44, 'healthy', '44 days left'],
    ['2026-12-22', 15, 'notice', '15 days left'],
    ['2026-12-14', 7, 'warning', '7 days left'],
    ['2026-12-10', 3, 'critical', '3 days left'],
    ['2026-12-08', 1, 'critical', '1 day left'],
    ['2026-12-07', 0, 'today', 'Expires today'],
    ['2026-12-06', -1, 'expired', 'Expired 1 day ago'],
    ['2026-11-30', -7, 'expired', 'Expired 7 days ago'],
  ] as const)('end %s → %i (%s)', (end, days, urgency, label) => {
    const left = daysLeft(d(end), today);
    expect(left).toBe(days);
    expect(expiryUrgency(left)).toBe(urgency);
    expect(countdownLabel(left)).toBe(label);
  });
});

describe('startOfDayIn', () => {
  it('gives the UTC instant of local midnight', () => {
    expect(startOfDayIn(d('2026-12-07'), 'Asia/Kolkata').toISOString()).toBe('2026-12-06T18:30:00.000Z');
    expect(startOfDayIn(d('2026-12-07'), 'UTC').toISOString()).toBe('2026-12-07T00:00:00.000Z');
    expect(startOfDayIn(d('2026-01-15'), 'America/New_York').toISOString()).toBe('2026-01-15T05:00:00.000Z');
  });
  it('handles daylight-saving days', () => {
    // New York moves to EDT on 2026-03-08; midnight is still EST (UTC-5).
    expect(startOfDayIn(d('2026-03-08'), 'America/New_York').toISOString()).toBe('2026-03-08T05:00:00.000Z');
    expect(startOfDayIn(d('2026-03-09'), 'America/New_York').toISOString()).toBe('2026-03-09T04:00:00.000Z');
  });
  it('finds the first of the month', () => {
    expect(startOfMonth(d('2026-02-28'))).toBe('2026-02-01');
  });
});
