/**
 * Money helpers. See ADR-08: amounts travel as strings with at most 2 decimals and are
 * computed with decimal.js. JavaScript numbers are never used for money arithmetic.
 */
import Decimal from 'decimal.js';

const Money = Decimal.clone({ precision: 30, rounding: Decimal.ROUND_HALF_UP });
type MoneyValue = Decimal.Value;

export const MONEY_RE = /^\d{1,10}(\.\d{1,2})?$/;

export function money(value: MoneyValue): Decimal {
  const d = new Money(value);
  if (!d.isFinite()) throw new RangeError(`Invalid money value: ${String(value)}`);
  return d;
}

/** Canonical 2-decimal string, rounded half-up. */
export function toMoneyString(value: MoneyValue): string {
  return money(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

export function sumMoney(values: MoneyValue[]): string {
  return toMoneyString(values.reduce<Decimal>((acc, v) => acc.plus(money(v)), money(0)));
}

export function subtractMoney(a: MoneyValue, b: MoneyValue): string {
  return toMoneyString(money(a).minus(money(b)));
}

export function compareMoney(a: MoneyValue, b: MoneyValue): -1 | 0 | 1 {
  return money(a).comparedTo(money(b)) as -1 | 0 | 1;
}

export function isZeroMoney(a: MoneyValue): boolean {
  return money(a).isZero();
}

export interface ChargeInput {
  price: string;
  registrationFee?: string;
  discount?: string;
  /** Tax rate as a percentage, e.g. "18" for 18 %. */
  taxRatePercent?: string;
  /** true: price already includes tax (tax is extracted); false: tax is added on top. */
  taxInclusive?: boolean;
}

export interface ChargeBreakdown {
  gross: string; // price + registration fee
  discount: string;
  taxable: string; // net amount before tax
  tax: string;
  total: string; // amount the member owes
}

/**
 * Computes the amount owed for a sale. The discount applies to the gross amount, and tax
 * applies to the net amount after discount.
 */
export function computeCharge(input: ChargeInput): ChargeBreakdown {
  const gross = money(input.price).plus(money(input.registrationFee ?? 0));
  const discount = money(input.discount ?? 0);
  if (discount.isNegative()) throw new RangeError('Discount cannot be negative');
  if (discount.greaterThan(gross)) throw new RangeError('Discount cannot exceed the gross amount');
  const net = gross.minus(discount);
  const rate = money(input.taxRatePercent ?? 0).dividedBy(100);
  if (rate.isNegative()) throw new RangeError('Tax rate cannot be negative');

  let taxable: Decimal;
  let tax: Decimal;
  let total: Decimal;
  if (input.taxInclusive) {
    total = net.toDecimalPlaces(2);
    taxable = total.dividedBy(rate.plus(1)).toDecimalPlaces(2);
    tax = total.minus(taxable);
  } else {
    taxable = net.toDecimalPlaces(2);
    tax = taxable.times(rate).toDecimalPlaces(2);
    total = taxable.plus(tax);
  }
  return {
    gross: toMoneyString(gross),
    discount: toMoneyString(discount),
    taxable: toMoneyString(taxable),
    tax: toMoneyString(tax),
    total: toMoneyString(total),
  };
}

/** Display formatting only. The exact decimal string is passed to Intl, never a float. */
export function formatMoney(amount: string, currency = 'INR', locale = 'en-IN'): string {
  const fmt = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return fmt.format(toMoneyString(amount) as unknown as number);
}
