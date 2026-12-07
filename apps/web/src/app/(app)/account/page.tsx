'use client';

import { passwordSchema } from '@fitmanager/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Field, FormError, Input } from '@/components/ui/form';
import { Card, CardHeader, PageHeader } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { applyApiError } from '@/lib/forms';
import { useApp } from '@/lib/session';
import { titleCase } from '@/lib/utils';

const schema = z
  .object({ currentPassword: z.string().min(1, 'Required'), newPassword: passwordSchema, confirm: z.string() })
  .refine((v) => v.newPassword === v.confirm, { path: ['confirm'], message: 'Passwords do not match' });
type Values = z.infer<typeof schema>;

export default function AccountPage() {
  const { session } = useApp();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { currentPassword: '', newPassword: '', confirm: '' } });

  async function onSubmit(values: Values) {
    setFormError(null);
    try {
      await api.post('/auth/password/change', {
        currentPassword: values.currentPassword,
        newPassword: values.newPassword,
      });
      reset();
      toast.success('Password changed. Other devices have been signed out.');
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  }

  return (
    <>
      <PageHeader title="Account" description="Your profile and sign-in security" />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <Card>
          <CardHeader title="Profile" />
          <dl className="divide-y divide-line text-sm">
            {[
              ['Name', session.user.name],
              ['Email', session.user.email],
              ['Gym', session.tenant?.name ?? '—'],
              ['Role', session.role ? titleCase(session.role) : '—'],
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4 px-5 py-3">
                <dt className="text-ink-muted">{k}</dt>
                <dd className="truncate font-medium">{v}</dd>
              </div>
            ))}
          </dl>
        </Card>
        <Card>
          <CardHeader title="Change password" description="You’ll stay signed in here; other devices are signed out." />
          <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4 p-5">
            <FormError message={formError} />
            <Field label="Current password" error={errors.currentPassword?.message}>
              {(p) => <Input {...p} type="password" autoComplete="current-password" {...register('currentPassword')} />}
            </Field>
            <Field label="New password" error={errors.newPassword?.message} hint="At least 10 characters, with a letter and a number.">
              {(p) => <Input {...p} type="password" autoComplete="new-password" {...register('newPassword')} />}
            </Field>
            <Field label="Confirm new password" error={errors.confirm?.message}>
              {(p) => <Input {...p} type="password" autoComplete="new-password" {...register('confirm')} />}
            </Field>
            <div className="flex justify-end">
              <Button type="submit" loading={isSubmitting}>
                Update password
              </Button>
            </div>
          </form>
        </Card>
      </div>
    </>
  );
}
