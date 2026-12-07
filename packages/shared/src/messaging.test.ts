import { describe, expect, it } from 'vitest';
import {
  describeOffset,
  extractVariables,
  missingValues,
  RECOMMENDED_TEMPLATES,
  renderTemplate,
  templateParams,
  templateProblems,
  toInternationalPhone,
  TRIGGER_INFO,
  variablesFor,
} from './messaging';

describe('templates', () => {
  const body = 'Hi {{first_name}}, your {{ plan_name }} ends on {{end_date}}. Bye {{first_name}}';

  it('extracts placeholders in order, keeping repeats', () => {
    expect(extractVariables(body)).toEqual(['first_name', 'plan_name', 'end_date', 'first_name']);
  });

  it('renders known variables and blanks unknown ones', () => {
    expect(renderTemplate('Hi {{first_name}}{{nope}}!', { first_name: 'Neha' })).toBe('Hi Neha!');
    expect(renderTemplate(body, { first_name: 'A', plan_name: 'Monthly', end_date: '6 Mar 2027' })).toBe(
      'Hi A, your Monthly ends on 6 Mar 2027. Bye A',
    );
  });

  it('returns positional provider parameters', () => {
    expect(templateParams(body, { first_name: 'A', plan_name: 'P', end_date: 'E' })).toEqual(['A', 'P', 'E', 'A']);
  });

  it('reports unknown variables, ones the trigger cannot fill, and unclosed braces', () => {
    expect(templateProblems('Hi {{firstname}}')).toEqual(['{{firstname}} is not a known variable']);
    expect(templateProblems('Paid {{amount_paid}}', 'MEMBERSHIP_EXPIRY')).toEqual([
      '{{amount_paid}} is not available for this message type',
    ]);
    expect(templateProblems('Paid {{amount_paid}}', 'PAYMENT_RECEIVED')).toEqual([]);
    expect(templateProblems('Hi {{first_name')).toEqual(['A placeholder is not closed with }}']);
  });

  it('finds missing values', () => {
    expect(missingValues('{{first_name}} {{end_date}}', { first_name: 'A', end_date: ' ' })).toEqual(['end_date']);
  });

  it('limits variables by trigger', () => {
    expect(variablesFor('BIRTHDAY')).not.toContain('end_date');
    expect(variablesFor('MANUAL')).toContain('amount_due');
    expect(variablesFor('MANUAL')).not.toContain('receipt_no');
  });

  it('ships recommended templates that pass their own rule checks', () => {
    for (const t of RECOMMENDED_TEMPLATES) {
      const trigger = t.rule?.trigger ?? 'MANUAL';
      expect(templateProblems(t.subject + t.body, trigger), t.name).toEqual([]);
      if (t.rule) expect(TRIGGER_INFO[t.rule.trigger].category, t.name).toBe(t.category);
    }
  });

  it('describes offsets', () => {
    expect(describeOffset('MEMBERSHIP_EXPIRY', -7)).toBe('7 days before expiry');
    expect(describeOffset('MEMBERSHIP_EXPIRY', 0)).toBe('On the expiry day');
    expect(describeOffset('MEMBERSHIP_EXPIRY', 1)).toBe('1 day after expiry');
    expect(describeOffset('PAYMENT_DUE', 3)).toBe('3 days after the start, if still unpaid');
  });
});

describe('toInternationalPhone', () => {
  it.each([
    ['9820011122', '+919820011122'],
    ['09820011122', '+919820011122'],
    ['919820011122', '+919820011122'],
    ['+919820011122', '+919820011122'],
    ['+44 20 7946 0958', '+442079460958'],
    ['0044 20 7946 0958', '+442079460958'],
    ['9123456789', '+919123456789'],
  ])('%s → %s', (input, out) => {
    expect(toInternationalPhone(input, '91')).toBe(out);
  });

  it('rejects junk', () => {
    expect(toInternationalPhone('12ab', '91')).toBeNull();
    expect(toInternationalPhone('+12', '91')).toBeNull();
  });
});
