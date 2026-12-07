import { describe, expect, it } from 'vitest';
import {
  compareMoney,
  computeCharge,
  formatMoney,
  subtractMoney,
  sumMoney,
  toMoneyString,
} from './money';

describe('money arithmetic', () => {
  it('avoids floating-point error', () => {
    expect(sumMoney(['0.10', '0.20'])).toBe('0.30');
    expect(sumMoney(['1500.00', '4000', '0.01'])).toBe('5500.01');
    expect(subtractMoney('12000', '11999.99')).toBe('0.01');
  });
  it('rounds half-up to 2 decimals', () => {
    expect(toMoneyString('10.005')).toBe('10.01');
    expect(toMoneyString('10.004')).toBe('10.00');
    expect(toMoneyString('7')).toBe('7.00');
  });
  it('compares exactly', () => {
    expect(compareMoney('4000.00', '4000')).toBe(0);
    expect(compareMoney('3999.99', '4000')).toBe(-1);
  });
  it('rejects non-finite input', () => {
    expect(() => toMoneyString('abc')).toThrow();
  });
});

describe('computeCharge', () => {
  it('plain price with no tax', () => {
    expect(computeCharge({ price: '1500' })).toEqual({
      gross: '1500.00',
      discount: '0.00',
      taxable: '1500.00',
      tax: '0.00',
      total: '1500.00',
    });
  });
  it('adds registration fee and applies discount before tax (exclusive 18%)', () => {
    expect(
      computeCharge({ price: '4000', registrationFee: '500', discount: '300', taxRatePercent: '18' }),
    ).toEqual({
      gross: '4500.00',
      discount: '300.00',
      taxable: '4200.00',
      tax: '756.00',
      total: '4956.00',
    });
  });
  it('extracts tax from an inclusive price so parts sum to total', () => {
    const c = computeCharge({ price: '1500', taxRatePercent: '18', taxInclusive: true });
    expect(c.total).toBe('1500.00');
    expect(c.taxable).toBe('1271.19');
    expect(c.tax).toBe('228.81');
    expect(sumMoney([c.taxable, c.tax])).toBe(c.total);
  });
  it('rejects a discount larger than the gross amount', () => {
    expect(() => computeCharge({ price: '1000', discount: '1000.01' })).toThrow();
  });
});

describe('formatMoney', () => {
  it('formats INR with Indian digit grouping', () => {
    expect(formatMoney('123456.5')).toBe('₹1,23,456.50');
  });
});
