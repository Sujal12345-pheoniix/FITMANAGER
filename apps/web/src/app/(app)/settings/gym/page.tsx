'use client';

import { tenantSettingsSchema, type TenantDto } from '@fitmanager/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import type { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Field, FormError, Input } from '@/components/ui/form';
import { Card, CardHeader, ErrorState, LoadingRows, NoAccess, PageHeader } from '@/components/ui/primitives';
import { api, errorMessage } from '@/lib/api';
import { applyApiError } from '@/lib/forms';
import { qk, useTenant } from '@/lib/queries';
import { SESSION_KEY, useApp } from '@/lib/session';

type FormInput = z.input<typeof tenantSettingsSchema>;
type FormOutput = z.output<typeof tenantSettingsSchema>;

function SettingsForm({ tenant }: { tenant: TenantDto }) {
  const qc = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<FormInput, unknown, FormOutput>({
    resolver: zodResolver(tenantSettingsSchema),
    defaultValues: {
      name: tenant.name,
      timezone: tenant.timezone,
      currency: tenant.currency,
      contactPhone: tenant.contactPhone ?? '',
      contactEmail: tenant.contactEmail ?? '',
      expiringSoonDays: tenant.expiringSoonDays,
      autoCheckoutHours: tenant.autoCheckoutHours,
    },
  });

  async function onSubmit(values: FormOutput) {
    setFormError(null);
    try {
      const updated = await api.patch<TenantDto>('/tenant', {
        ...values,
        contactPhone: values.contactPhone ?? '',
        contactEmail: values.contactEmail ?? '',
      });
      qc.setQueryData(qk.tenant, updated);
      await qc.invalidateQueries({ queryKey: SESSION_KEY });
      reset({
        ...values,
        contactPhone: updated.contactPhone ?? '',
        contactEmail: updated.contactEmail ?? '',
      });
      toast.success('Settings saved');
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate>
      <Card>
        <CardHeader title="Business details" description="Shown on receipts and member messages." />
        <div className="space-y-4 p-5">
          <FormError message={formError} />
          <Field label="Gym name" required error={errors.name?.message}>
            {(p) => <Input {...p} {...register('name')} />}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Contact phone" error={errors.contactPhone?.message}>
              {(p) => <Input {...p} type="tel" {...register('contactPhone')} />}
            </Field>
            <Field label="Contact email" error={errors.contactEmail?.message}>
              {(p) => <Input {...p} type="email" {...register('contactEmail')} />}
            </Field>
          </div>
        </div>
        <CardHeader
          className="border-t"
          title="Membership rules"
          description="Used to calculate days left and expiry status."
        />
        <div className="grid gap-4 p-5 sm:grid-cols-3">
          <Field
            label="Timezone"
            required
            error={errors.timezone?.message}
            hint="IANA name, e.g. Asia/Kolkata. Decides when a day starts and ends."
          >
            {(p) => <Input {...p} {...register('timezone')} />}
          </Field>
          <Field label="Currency" required error={errors.currency?.message} hint="3-letter code, e.g. INR">
            {(p) => <Input {...p} maxLength={3} className="uppercase" {...register('currency', { setValueAs: (v: string) => v.toUpperCase() })} />}
          </Field>
          <Field
            label="‘Expiring soon’ window (days)"
            required
            error={errors.expiringSoonDays?.message}
            hint="Memberships ending within this many days are flagged."
          >
            {(p) => <Input {...p} type="number" min={1} max={60} {...register('expiringSoonDays', { valueAsNumber: true })} />}
          </Field>
        </div>
        <CardHeader className="border-t" title="Attendance" description="How long a visit can stay open when nobody checks the member out." />
        <div className="grid gap-4 p-5 sm:grid-cols-3">
          <Field
            label="Automatic check-out (hours)"
            required
            error={errors.autoCheckoutHours?.message}
            hint="Visits still open after this long are closed automatically and stop counting as present."
          >
            {(p) => <Input {...p} type="number" min={1} max={24} {...register('autoCheckoutHours', { valueAsNumber: true })} />}
          </Field>
        </div>
        <div className="flex justify-end gap-2 border-t border-line bg-canvas/60 px-5 py-3">
          <Button variant="secondary" disabled={!isDirty || isSubmitting} onClick={() => reset()}>
            Discard
          </Button>
          <Button type="submit" loading={isSubmitting} disabled={!isDirty}>
            Save changes
          </Button>
        </div>
      </Card>
    </form>
  );
}

export default function GymSettingsPage() {
  const { can } = useApp();
  const tenant = useTenant();
  if (!can('settings.manage')) return <NoAccess message="Only the gym owner can change these settings." />;
  return (
    <>
      <PageHeader title="Settings" description="Business details, membership rules and attendance" />
      {tenant.isPending ? (
        <Card>
          <LoadingRows rows={5} />
        </Card>
      ) : tenant.isError ? (
        <Card>
          <ErrorState message={errorMessage(tenant.error)} onRetry={() => void tenant.refetch()} />
        </Card>
      ) : (
        <SettingsForm tenant={tenant.data} />
      )}
    </>
  );
}
