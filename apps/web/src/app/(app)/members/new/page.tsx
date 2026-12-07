'use client';

import { calendarDateSchema, GENDERS, memberProfileSchema, type MemberCreateResultDto } from '@fitmanager/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm, type Path } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { emptySale, SaleSection, saleBody, salePreview, type SaleDraft } from '@/components/billing/sale-section';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, FormError, Input, Select } from '@/components/ui/form';
import { Card, CardHeader, NoAccess, PageHeader } from '@/components/ui/primitives';
import { nested, toActionErrors } from '@/lib/action-errors';
import { api, newIdempotencyKey } from '@/lib/api';
import { invalidateBilling, usePlans } from '@/lib/billing-queries';
import { titleCase } from '@/lib/utils';
import { useApp } from '@/lib/session';

const formSchema = memberProfileSchema.extend({ joinedOn: calendarDateSchema, marketingOptIn: z.boolean() });
type FormInput = z.input<typeof formSchema>;
type FormOutput = z.output<typeof formSchema>;

/** API field names raised by the sale/payment rules → the sale form's field names. */
const SALE_FIELDS: Record<string, string> = {
  planId: 'planId',
  discount: 'discount',
  startDate: 'startDate',
  amount: 'payment.amount',
  branchId: 'planId',
};

export default function NewMemberPage() {
  const { can, session, branchId } = useApp();
  const router = useRouter();
  const qc = useQueryClient();
  const today = session.tenant!.today;
  const currency = session.tenant?.currency ?? 'INR';
  const canSell = can('subscriptions.sell');
  const plans = usePlans(false, canSell);
  const [sell, setSell] = useState(true);
  const [sale, setSale] = useState<SaleDraft>(() => emptySale(today));
  const [saleErrors, setSaleErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  // Stored by the server only when the registration succeeds, so it is safe to reuse after an error.
  const [key] = useState(newIdempotencyKey);

  const defaultBranch = branchId !== 'all' ? branchId : (session.branches[0]?.id ?? '');
  const {
    register,
    handleSubmit,
    setError,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<FormInput, unknown, FormOutput>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      fullName: '',
      phone: '',
      email: '',
      dateOfBirth: '',
      gender: '',
      address: '',
      emergencyContactName: '',
      emergencyContactPhone: '',
      homeBranchId: defaultBranch,
      notes: '',
      joinedOn: today,
      marketingOptIn: false,
    },
  });
  const homeBranchId = watch('homeBranchId');

  if (!can('members.write')) return <NoAccess message="Your role cannot register members." />;

  const plan = plans.data?.find((p) => p.id === sale.planId);
  const preview = salePreview(sale, plan, true);

  async function onSubmit(values: FormOutput) {
    setFormError(null);
    setSaleErrors({});
    if (canSell && sell && !sale.planId) {
      setSaleErrors({ planId: 'Choose a plan, or untick “Sell a membership now”' });
      return;
    }
    const body = {
      ...values,
      ...(canSell && sell && { sale: saleBody({ ...sale, takePayment: sale.takePayment && can('payments.record') }, preview?.total) }),
    };
    try {
      const out = await api.post<MemberCreateResultDto>('/members', body, { idempotencyKey: key });
      await invalidateBilling(qc);
      toast.success(`${out.member.fullName} registered as ${out.member.memberCode}`, {
        ...(out.payment && {
          action: { label: 'View receipt', onClick: () => router.push(`/payments/${out.payment!.id}/receipt`) },
        }),
      });
      router.push(`/members/${out.member.id}`);
    } catch (err) {
      const { form, fields } = toActionErrors(err);
      // Validation errors arrive as "sale.*"; business rules in the sale use bare names.
      const saleFields = nested(fields, 'sale.');
      for (const [key, target] of Object.entries(SALE_FIELDS)) if (fields[key]) saleFields[target] = fields[key];
      setSaleErrors(saleFields);
      for (const [key, message] of Object.entries(fields)) {
        if (!key.startsWith('sale.') && !(key in SALE_FIELDS)) setError(key as Path<FormInput>, { message });
      }
      setFormError(form);
    }
  }

  return (
    <>
      <Link href="/members" className="mb-3 inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden /> Members
      </Link>
      <PageHeader title="Add member" description="Register a member and, if you like, sell their first membership." />
      <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-6">
        <FormError message={formError} />
        <Card>
          <CardHeader title="Member details" />
          <div className="grid gap-4 p-5 sm:grid-cols-2">
            <Field label="Full name" required error={errors.fullName?.message}>
              {(p) => <Input {...p} autoComplete="off" {...register('fullName')} />}
            </Field>
            <Field label="Mobile number" required error={errors.phone?.message}>
              {(p) => <Input {...p} type="tel" placeholder="+91 98765 43210" {...register('phone')} />}
            </Field>
            <Field label="Email" error={errors.email?.message}>
              {(p) => <Input {...p} type="email" {...register('email')} />}
            </Field>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Date of birth" error={errors.dateOfBirth?.message}>
                {(p) => <Input {...p} type="date" max={today} {...register('dateOfBirth')} />}
              </Field>
              <Field label="Gender" error={errors.gender?.message}>
                {(p) => (
                  <Select {...p} {...register('gender')}>
                    <option value="">Not given</option>
                    {GENDERS.map((g) => (
                      <option key={g} value={g}>
                        {titleCase(g)}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </div>
            <Field label="Address" error={errors.address?.message} className="sm:col-span-2">
              {(p) => <Input {...p} {...register('address')} />}
            </Field>
            <Field label="Emergency contact name" error={errors.emergencyContactName?.message}>
              {(p) => <Input {...p} {...register('emergencyContactName')} />}
            </Field>
            <Field label="Emergency contact phone" error={errors.emergencyContactPhone?.message}>
              {(p) => <Input {...p} type="tel" {...register('emergencyContactPhone')} />}
            </Field>
            <Field label="Home branch" required error={errors.homeBranchId?.message}>
              {(p) => (
                <Select {...p} {...register('homeBranchId')}>
                  {session.branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Registration date" required error={errors.joinedOn?.message}>
              {(p) => <Input {...p} type="date" max={today} {...register('joinedOn')} />}
            </Field>
            <Field label="Notes" error={errors.notes?.message} className="sm:col-span-2">
              {(p) => <Input {...p} placeholder="Goals, medical notes, how they heard about you…" {...register('notes')} />}
            </Field>
            <Checkbox
              className="sm:col-span-2"
              label="Agrees to receive offers and promotions"
              hint="Reminders and receipts are sent either way, unless the member opts out later."
              {...register('marketingOptIn')}
            />
          </div>
        </Card>

        {canSell && (
          <Card>
            <CardHeader
              title="First membership"
              actions={
                <label className="flex items-center gap-2 text-sm text-ink">
                  <input
                    type="checkbox"
                    className="size-4 accent-brand-600"
                    checked={sell}
                    onChange={(e) => setSell(e.target.checked)}
                  />
                  Sell a membership now
                </label>
              }
            />
            {sell && (
              <div className="p-5">
                {plans.isPending ? (
                  <p className="text-sm text-ink-muted">Loading plans…</p>
                ) : (
                  <SaleSection
                    draft={sale}
                    onChange={setSale}
                    plans={plans.data ?? []}
                    branchId={homeBranchId}
                    firstMembership
                    canRecordPayment={can('payments.record')}
                    errors={saleErrors}
                    currency={currency}
                  />
                )}
              </div>
            )}
          </Card>
        )}

        <div className="flex justify-end gap-2">
          <Button variant="secondary" asChild>
            <Link href="/members">Cancel</Link>
          </Button>
          <Button type="submit" loading={isSubmitting}>
            {canSell && sell ? 'Register and sell' : 'Register member'}
          </Button>
        </div>
      </form>
    </>
  );
}
