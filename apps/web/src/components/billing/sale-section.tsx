'use client';

import {
  type CalendarDate,
  computeCharge,
  isCalendarDate,
  MANUAL_PAYMENT_METHODS,
  MONEY_RE,
  periodEndDate,
  type PlanDto,
} from '@fitmanager/shared';
import { Field, Input, Select } from '@/components/ui/form';
import { durationText, formatDate, money, PAYMENT_METHOD_LABEL } from '@/lib/format';

export interface SaleDraft {
  planId: string;
  startDate: string;
  discount: string;
  takePayment: boolean;
  amount: string;
  method: (typeof MANUAL_PAYMENT_METHODS)[number];
  reference: string;
}

export function emptySale(startDate: CalendarDate): SaleDraft {
  return { planId: '', startDate, discount: '', takePayment: true, amount: '', method: 'CASH', reference: '' };
}

/** Price breakdown for a draft, or null while the inputs are incomplete or invalid. */
export function salePreview(draft: SaleDraft, plan: PlanDto | undefined, firstMembership: boolean) {
  if (!plan) return null;
  const discount = draft.discount.trim() || '0';
  if (!MONEY_RE.test(discount)) return null;
  try {
    const charge = computeCharge({
      price: plan.price,
      registrationFee: firstMembership ? plan.registrationFee : '0',
      discount,
      taxRatePercent: plan.taxRatePercent,
      taxInclusive: plan.taxInclusive,
    });
    const end = isCalendarDate(draft.startDate)
      ? periodEndDate(draft.startDate, plan.durationValue, plan.durationUnit)
      : null;
    return { ...charge, end };
  } catch {
    return null;
  }
}

/** The request body for a sale (new membership or renewal). */
export function saleBody(draft: SaleDraft, total: string | undefined) {
  return {
    planId: draft.planId,
    startDate: draft.startDate || undefined,
    discount: draft.discount.trim() || '0',
    ...(draft.takePayment && {
      payment: {
        amount: draft.amount.trim() || total || '0',
        method: draft.method,
        reference: draft.reference.trim(),
      },
    }),
  };
}

export function SaleSection({
  draft,
  onChange,
  plans,
  branchId,
  firstMembership,
  canRecordPayment,
  errors,
  currency,
}: {
  draft: SaleDraft;
  onChange: (d: SaleDraft) => void;
  plans: PlanDto[];
  branchId: string;
  firstMembership: boolean;
  canRecordPayment: boolean;
  errors: Record<string, string>;
  currency: string;
}) {
  const available = plans.filter((p) => p.isActive && (p.branchIds.length === 0 || p.branchIds.includes(branchId)));
  const plan = available.find((p) => p.id === draft.planId);
  const preview = salePreview(draft, plan, firstMembership);
  const set = (patch: Partial<SaleDraft>) => onChange({ ...draft, ...patch });

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Plan" required error={errors.planId}>
          {(p) => (
            <Select {...p} value={plan ? draft.planId : ''} onChange={(e) => set({ planId: e.target.value, amount: '' })}>
              <option value="">Choose a plan…</option>
              {available.map((pl) => (
                <option key={pl.id} value={pl.id}>
                  {pl.name} · {durationText(pl.durationValue, pl.durationUnit)} · {money(pl.price, currency)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Start date" required error={errors.startDate}>
          {(p) => <Input {...p} type="date" value={draft.startDate} onChange={(e) => set({ startDate: e.target.value })} />}
        </Field>
      </div>
      {available.length === 0 && (
        <p className="text-sm text-warn-700">No active plans are sold at this branch. Add one under Plans first.</p>
      )}

      {plan?.allowDiscount && (
        <Field label="Discount" error={errors.discount} hint="Amount off the price, before tax">
          {(p) => (
            <Input
              {...p}
              inputMode="decimal"
              placeholder="0"
              value={draft.discount}
              onChange={(e) => set({ discount: e.target.value, amount: '' })}
            />
          )}
        </Field>
      )}

      {preview && plan && (
        <dl className="space-y-1.5 rounded-lg border border-line bg-canvas/60 px-4 py-3 text-sm">
          <Row label={`${plan.name} (${durationText(plan.durationValue, plan.durationUnit)})`} value={money(plan.price, currency)} />
          {firstMembership && plan.registrationFee !== '0.00' && (
            <Row label="Registration fee" value={money(plan.registrationFee, currency)} />
          )}
          {preview.discount !== '0.00' && <Row label="Discount" value={`− ${money(preview.discount, currency)}`} />}
          {preview.tax !== '0.00' && (
            <Row
              label={`Tax ${plan.taxRatePercent}% ${plan.taxInclusive ? '(included)' : ''}`}
              value={money(preview.tax, currency)}
            />
          )}
          <div className="flex justify-between border-t border-line pt-1.5 font-semibold text-ink">
            <dt>Total</dt>
            <dd className="tabular-nums">{money(preview.total, currency)}</dd>
          </div>
          {preview.end && (
            <p className="pt-1 text-xs text-ink-muted">
              Valid {formatDate(draft.startDate)} to {formatDate(preview.end)} (inclusive)
            </p>
          )}
        </dl>
      )}

      {canRecordPayment && (
        <fieldset className="space-y-4 rounded-lg border border-line px-4 py-3">
          <legend className="px-1 text-sm font-medium text-ink">Payment</legend>
          <label className="flex items-center gap-2 text-sm text-ink">
            <input
              type="checkbox"
              className="size-4 accent-brand-600"
              checked={draft.takePayment}
              onChange={(e) => set({ takePayment: e.target.checked })}
            />
            Take a payment now
          </label>
          {draft.takePayment && (
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Amount received" error={errors['payment.amount']} hint="Less than the total = part payment">
                {(p) => (
                  <Input
                    {...p}
                    inputMode="decimal"
                    placeholder={preview?.total ?? '0.00'}
                    value={draft.amount}
                    onChange={(e) => set({ amount: e.target.value })}
                  />
                )}
              </Field>
              <Field label="Method" error={errors['payment.method']}>
                {(p) => (
                  <Select {...p} value={draft.method} onChange={(e) => set({ method: e.target.value as SaleDraft['method'] })}>
                    {MANUAL_PAYMENT_METHODS.map((m) => (
                      <option key={m} value={m}>
                        {PAYMENT_METHOD_LABEL[m]}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="Reference" error={errors['payment.reference']} hint="UPI / transaction ID">
                {(p) => <Input {...p} value={draft.reference} onChange={(e) => set({ reference: e.target.value })} />}
              </Field>
            </div>
          )}
        </fieldset>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 text-ink-muted">
      <dt>{label}</dt>
      <dd className="tabular-nums text-ink">{value}</dd>
    </div>
  );
}
