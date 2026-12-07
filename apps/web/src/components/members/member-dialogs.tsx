'use client';

import { GENDERS, memberUpdateSchema, type MemberDetailDto } from '@fitmanager/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import type { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, FormError, Input, Select } from '@/components/ui/form';
import { NO_ERRORS, toActionErrors, type ActionErrors } from '@/lib/action-errors';
import { api } from '@/lib/api';
import { invalidateBilling } from '@/lib/billing-queries';
import { applyApiError } from '@/lib/forms';
import { useApp } from '@/lib/session';
import { titleCase } from '@/lib/utils';

type EditInput = z.input<typeof memberUpdateSchema>;
type EditOutput = z.output<typeof memberUpdateSchema>;

export function EditMemberDialog({
  member,
  open,
  onOpenChange,
}: {
  member: MemberDetailDto;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const { session } = useApp();
  const qc = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<EditInput, unknown, EditOutput>({
    resolver: zodResolver(memberUpdateSchema),
    values: {
      fullName: member.fullName,
      phone: member.phone,
      email: member.email ?? '',
      dateOfBirth: member.dateOfBirth ?? '',
      gender: member.gender ?? '',
      address: member.address,
      emergencyContactName: member.emergencyContactName,
      emergencyContactPhone: member.emergencyContactPhone ?? '',
      homeBranchId: member.homeBranchId,
      notes: member.notes,
    },
  });

  async function onSubmit(values: EditOutput) {
    setFormError(null);
    try {
      await api.patch(`/members/${member.id}`, values);
      await invalidateBilling(qc);
      toast.success('Member details saved');
      onOpenChange(false);
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Edit member"
      description={member.memberCode}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="member-edit" loading={isSubmitting}>
            Save changes
          </Button>
        </>
      }
    >
      <form id="member-edit" onSubmit={handleSubmit(onSubmit)} noValidate className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <FormError message={formError} />
        </div>
        <Field label="Full name" required error={errors.fullName?.message}>
          {(p) => <Input {...p} {...register('fullName')} />}
        </Field>
        <Field label="Mobile number" required error={errors.phone?.message}>
          {(p) => <Input {...p} type="tel" {...register('phone')} />}
        </Field>
        <Field label="Email" error={errors.email?.message}>
          {(p) => <Input {...p} type="email" {...register('email')} />}
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Date of birth" error={errors.dateOfBirth?.message}>
            {(p) => <Input {...p} type="date" {...register('dateOfBirth')} />}
          </Field>
          <Field label="Gender">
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
        <Field label="Address" className="sm:col-span-2" error={errors.address?.message}>
          {(p) => <Input {...p} {...register('address')} />}
        </Field>
        <Field label="Emergency contact name" error={errors.emergencyContactName?.message}>
          {(p) => <Input {...p} {...register('emergencyContactName')} />}
        </Field>
        <Field label="Emergency contact phone" error={errors.emergencyContactPhone?.message}>
          {(p) => <Input {...p} type="tel" {...register('emergencyContactPhone')} />}
        </Field>
        <Field label="Home branch" error={errors.homeBranchId?.message}>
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
        <Field label="Notes" error={errors.notes?.message}>
          {(p) => <Input {...p} {...register('notes')} />}
        </Field>
      </form>
    </Dialog>
  );
}

/** Suspend / lift suspension / archive / restore: each needs a reason (except restore). */
export function MemberStateDialog({
  member,
  action,
  onClose,
}: {
  member: MemberDetailDto;
  action: 'suspend' | 'unsuspend' | 'archive' | 'restore' | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<ActionErrors>(NO_ERRORS);
  const open = action !== null;

  useEffect(() => {
    if (open) {
      setReason('');
      setErrors(NO_ERRORS);
    }
  }, [open]);

  const cfg = {
    suspend: {
      title: 'Suspend member',
      text: 'A suspended member is shown as Suspended everywhere until you lift it. Their membership dates do not change.',
      submit: 'Suspend',
      done: 'Member suspended',
      danger: true,
    },
    unsuspend: { title: 'Lift suspension', text: 'The member’s normal status returns.', submit: 'Lift suspension', done: 'Suspension lifted', danger: false },
    archive: {
      title: 'Archive member',
      text: 'Archived members are hidden from lists and their phone number can be reused. Only possible with no running membership and nothing owed.',
      submit: 'Archive',
      done: 'Member archived',
      danger: true,
    },
    restore: { title: 'Restore member', text: 'The member returns to the active list.', submit: 'Restore', done: 'Member restored', danger: false },
  }[action ?? 'suspend'];

  async function submit() {
    setBusy(true);
    setErrors(NO_ERRORS);
    try {
      if (action === 'suspend' || action === 'unsuspend') {
        await api.post(`/members/${member.id}/suspension`, { suspended: action === 'suspend', reason: reason.trim() });
      } else if (action === 'archive') {
        await api.post(`/members/${member.id}/archive`, { reason: reason.trim() });
      } else {
        await api.post(`/members/${member.id}/restore`);
      }
      await invalidateBilling(qc);
      toast.success(cfg.done);
      onClose();
    } catch (err) {
      setErrors(toActionErrors(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && !busy && onClose()}
      title={cfg.title}
      description={`${member.fullName} · ${member.memberCode}`}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant={cfg.danger ? 'danger' : 'primary'} loading={busy} onClick={() => void submit()}>
            {cfg.submit}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={errors.form} />
        <p className="text-sm text-ink-muted">{cfg.text}</p>
        {action !== 'restore' && (
          <Field label="Reason" required error={errors.fields.reason} hint="Saved in the audit trail">
            {(p) => <Input {...p} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />}
          </Field>
        )}
      </div>
    </Dialog>
  );
}
