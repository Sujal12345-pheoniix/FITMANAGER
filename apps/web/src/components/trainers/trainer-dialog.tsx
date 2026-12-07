'use client';

import type { TrainerDetailDto } from '@fitmanager/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, FormError, Input, Select, Textarea } from '@/components/ui/form';
import { api } from '@/lib/api';
import { applyApiError } from '@/lib/forms';
import { invalidateTrainers } from '@/lib/operations-queries';
import { useStaff } from '@/lib/queries';
import { useApp } from '@/lib/session';
import { titleCase } from '@/lib/utils';

interface FormValues {
  fullName: string;
  phone: string;
  email: string;
  specializations: string;
  bio: string;
  homeBranchId: string;
  joinedOn: string;
  monthlySalary: string;
  sessionRate: string;
  userId: string;
}

/** Create a trainer (trainer = null) or edit one. Pay fields appear only for viewers who may see pay. */
export function TrainerDialog({ trainer, open, onOpenChange }: { trainer: TrainerDetailDto | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { can, session } = useApp();
  const qc = useQueryClient();
  const router = useRouter();
  const seesPay = can('finance.view');
  const staff = useStaff(open && can('staff.read'));
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    values: {
      fullName: trainer?.fullName ?? '',
      phone: trainer?.phone ?? '',
      email: trainer?.email ?? '',
      specializations: trainer?.specializations.join(', ') ?? '',
      bio: trainer?.bio ?? '',
      homeBranchId: trainer?.homeBranch.id ?? session.branches[0]?.id ?? '',
      joinedOn: trainer?.joinedOn ?? session.tenant!.today,
      monthlySalary: trainer?.monthlySalary ?? '0',
      sessionRate: trainer?.sessionRate ?? '0',
      userId: trainer?.linkedUser?.id ?? '',
    },
  });

  async function onSubmit(v: FormValues) {
    setFormError(null);
    const body = {
      fullName: v.fullName,
      phone: v.phone,
      email: v.email,
      specializations: v.specializations
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      bio: v.bio,
      homeBranchId: v.homeBranchId,
      joinedOn: v.joinedOn,
      monthlySalary: seesPay ? v.monthlySalary || '0' : '0',
      sessionRate: seesPay ? v.sessionRate || '0' : '0',
      // Without staff.read the login list is hidden: keep the current link.
      userId: can('staff.read') ? v.userId || null : (trainer?.linkedUser?.id ?? null),
    };
    try {
      const saved = trainer ? await api.put<TrainerDetailDto>(`/trainers/${trainer.id}`, body) : await api.post<TrainerDetailDto>('/trainers', body);
      await invalidateTrainers(qc);
      toast.success(trainer ? 'Trainer updated' : `${saved.fullName} added`);
      onOpenChange(false);
      reset();
      if (!trainer) router.push(`/trainers/${saved.id}`);
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  }

  // Logins that can be linked: active staff accounts (the API refuses one linked to another trainer).
  const logins = (staff.data ?? []).filter((s) => s.status === 'ACTIVE' && s.role !== 'OWNER');

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={trainer ? `Edit ${trainer.fullName}` : 'Add a trainer'}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="trainer-form" loading={isSubmitting}>
            {trainer ? 'Save changes' : 'Add trainer'}
          </Button>
        </>
      }
    >
      <form id="trainer-form" onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
        <FormError message={formError} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name" required error={errors.fullName?.message}>
            {(p) => <Input {...p} autoComplete="off" {...register('fullName')} />}
          </Field>
          <Field label="Mobile" required error={errors.phone?.message}>
            {(p) => <Input {...p} type="tel" autoComplete="off" {...register('phone')} />}
          </Field>
          <Field label="Email" error={errors.email?.message}>
            {(p) => <Input {...p} type="email" autoComplete="off" {...register('email')} />}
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
          <Field label="Specialisations" error={errors.specializations?.message} hint="Separate with commas, e.g. Strength, Yoga" className="sm:col-span-2">
            {(p) => <Input {...p} {...register('specializations')} />}
          </Field>
          <Field label="Joined on" required error={errors.joinedOn?.message}>
            {(p) => <Input {...p} type="date" {...register('joinedOn')} />}
          </Field>
          {can('staff.read') && (
            <Field label="Staff login" error={errors.userId?.message} hint="Lets this trainer sign in and log their own sessions.">
              {(p) => (
                <Select {...p} {...register('userId')}>
                  <option value="">No login</option>
                  {logins.map((s) => (
                    <option key={s.userId} value={s.userId}>
                      {s.name} ({titleCase(s.role)})
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          )}
          {seesPay && (
            <>
              <Field label="Monthly salary" error={errors.monthlySalary?.message} hint="Fixed pay per month. 0 if none.">
                {(p) => <Input {...p} inputMode="decimal" {...register('monthlySalary')} />}
              </Field>
              <Field label="Rate per session" error={errors.sessionRate?.message} hint="Paid for each completed personal-training session.">
                {(p) => <Input {...p} inputMode="decimal" {...register('sessionRate')} />}
              </Field>
            </>
          )}
        </div>
        <Field label="About" error={errors.bio?.message}>
          {(p) => <Textarea {...p} className="min-h-20" maxLength={1000} {...register('bio')} />}
        </Field>
      </form>
    </Dialog>
  );
}
