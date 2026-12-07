'use client';

import {
  STAFF_ROLES,
  staffInviteSchema,
  type BranchDto,
  type StaffDto,
  type StaffInviteInput,
  type StaffRole,
} from '@fitmanager/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, MailCheck, MailWarning, Pencil, UserPlus, Users } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Controller, useForm, type Control } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { ConfirmDialog, Dialog } from '@/components/ui/dialog';
import { Field, FormError, Input, Select } from '@/components/ui/form';
import { Badge, Card, EmptyState, ErrorState, LoadingRows, NoAccess, PageHeader } from '@/components/ui/primitives';
import { DataTable, type Column } from '@/components/ui/table';
import { api, errorMessage } from '@/lib/api';
import { applyApiError } from '@/lib/forms';
import { qk, useBranches, useStaff } from '@/lib/queries';
import { useApp } from '@/lib/session';
import { formatDateTime, titleCase } from '@/lib/utils';

interface InviteResult {
  staff: StaffDto;
  inviteUrl: string;
  emailSent: boolean;
}

const ROLE_HELP: Record<StaffRole, string> = {
  MANAGER: 'Everything except branches, gym settings and team management',
  RECEPTIONIST: 'Front desk: members, sales, payments and attendance',
  TRAINER: 'Assigned members and attendance',
};

const statusTone = { ACTIVE: 'success', INVITED: 'info', DISABLED: 'neutral' } as const;

function BranchCheckboxes({
  control,
  branches,
  error,
}: {
  control: Control<{ branchIds: string[] } & Record<string, unknown>>;
  branches: BranchDto[];
  error?: string;
}) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium text-ink">
        Branch access <span className="text-danger-600" aria-hidden>*</span>
      </legend>
      <Controller
        control={control}
        name="branchIds"
        render={({ field }) => (
          <div className="grid gap-2 sm:grid-cols-2">
            {branches.map((b) => {
              const checked = field.value.includes(b.id);
              return (
                <label
                  key={b.id}
                  className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-line px-3 py-2.5 text-sm has-[:checked]:border-brand-600 has-[:checked]:bg-brand-50"
                >
                  <input
                    type="checkbox"
                    className="size-4 accent-brand-600"
                    checked={checked}
                    onChange={() =>
                      field.onChange(checked ? field.value.filter((id) => id !== b.id) : [...field.value, b.id])
                    }
                  />
                  {b.name}
                </label>
              );
            })}
          </div>
        )}
      />
      {error && (
        <p className="mt-1.5 text-[13px] text-danger-700" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  );
}

function InviteLinkDialog({ result, onClose }: { result: InviteResult | null; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  if (!result) return null;
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Invitation for ${result.staff.name}`}
      footer={<Button onClick={onClose}>Done</Button>}
    >
      <div className="space-y-4 text-sm">
        {result.emailSent ? (
          <p className="flex items-start gap-2 text-ink-muted">
            <MailCheck className="mt-0.5 size-4 shrink-0 text-brand-600" aria-hidden />
            We emailed the invitation to {result.staff.email}. You can also share this link directly.
          </p>
        ) : (
          <p className="flex items-start gap-2 rounded-lg bg-warn-50 p-3 text-warn-700">
            <MailWarning className="mt-0.5 size-4 shrink-0" aria-hidden />
            Email isn’t set up, so no email was sent. Share this link with {result.staff.name} yourself, for example
            over WhatsApp.
          </p>
        )}
        <div className="flex gap-2">
          <Input readOnly value={result.inviteUrl} aria-label="Invitation link" onFocus={(e) => e.currentTarget.select()} />
          <Button
            variant="secondary"
            onClick={async () => {
              await navigator.clipboard.writeText(result.inviteUrl);
              setCopied(true);
              toast.success('Link copied');
            }}
          >
            {copied ? <Check /> : <Copy />} Copy
          </Button>
        </div>
        <p className="text-xs text-ink-muted">The link works once and expires in 7 days.</p>
      </div>
    </Dialog>
  );
}

function InviteDialog({
  open,
  onOpenChange,
  branches,
  onInvited,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  branches: BranchDto[];
  onInvited: (r: InviteResult) => void;
}) {
  const qc = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    control,
    handleSubmit,
    setError,
    reset,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<StaffInviteInput>({
    resolver: zodResolver(staffInviteSchema),
    defaultValues: { name: '', email: '', role: 'RECEPTIONIST', branchIds: branches.length === 1 ? [branches[0]!.id] : [] },
  });
  const role = watch('role');

  async function onSubmit(values: StaffInviteInput) {
    setFormError(null);
    try {
      const result = await api.post<InviteResult>('/staff/invite', values);
      await qc.invalidateQueries({ queryKey: qk.staff });
      reset();
      onOpenChange(false);
      onInvited(result);
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Invite a team member"
      description="They’ll get a link to set their own password."
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="invite-form" loading={isSubmitting}>
            Send invitation
          </Button>
        </>
      }
    >
      <form id="invite-form" onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
        <FormError message={formError} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name" required error={errors.name?.message}>
            {(p) => <Input {...p} autoComplete="off" {...register('name')} />}
          </Field>
          <Field label="Email" required error={errors.email?.message}>
            {(p) => <Input {...p} type="email" autoComplete="off" {...register('email')} />}
          </Field>
        </div>
        <Field label="Role" required error={errors.role?.message} hint={ROLE_HELP[role]}>
          {(p) => (
            <Select {...p} {...register('role')}>
              {STAFF_ROLES.map((r) => (
                <option key={r} value={r}>
                  {titleCase(r)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <BranchCheckboxes
          control={control as unknown as Control<{ branchIds: string[] } & Record<string, unknown>>}
          branches={branches}
          error={errors.branchIds?.message}
        />
      </form>
    </Dialog>
  );
}

const editSchema = z.object({
  role: z.enum(STAFF_ROLES),
  branchIds: z.array(z.string()).min(1, 'Assign at least one branch'),
});
type EditValues = z.infer<typeof editSchema>;

function EditDialog({ member, branches, onClose }: { member: StaffDto | null; branches: BranchDto[]; onClose: () => void }) {
  const qc = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<EditValues>({
    resolver: zodResolver(editSchema),
    values: member
      ? { role: member.role as StaffRole, branchIds: member.branchIds }
      : { role: 'RECEPTIONIST', branchIds: [] },
  });
  if (!member) return null;

  async function onSubmit(values: EditValues) {
    setFormError(null);
    try {
      await api.patch(`/staff/${member!.membershipId}`, values);
      await qc.invalidateQueries({ queryKey: qk.staff });
      toast.success(`${member!.name} updated. They’ll be asked to sign in again.`);
      onClose();
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Edit ${member.name}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="edit-staff-form" loading={isSubmitting}>
            Save changes
          </Button>
        </>
      }
    >
      <form id="edit-staff-form" onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
        <FormError message={formError} />
        <Field label="Role" required error={errors.role?.message}>
          {(p) => (
            <Select {...p} {...register('role')}>
              {STAFF_ROLES.map((r) => (
                <option key={r} value={r}>
                  {titleCase(r)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <BranchCheckboxes
          control={control as unknown as Control<{ branchIds: string[] } & Record<string, unknown>>}
          branches={branches}
          error={errors.branchIds?.message}
        />
      </form>
    </Dialog>
  );
}

export default function TeamPage() {
  const { can, session } = useApp();
  const canManage = can('staff.manage');
  const canRead = can('staff.read');
  const staff = useStaff(canRead);
  const branches = useBranches();
  const qc = useQueryClient();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteResult, setInviteResult] = useState<InviteResult | null>(null);
  const [editing, setEditing] = useState<StaffDto | null>(null);

  const branchName = (id: string) => branches.data?.find((b) => b.id === id)?.name ?? 'Inactive branch';

  const setStatus = useMutation({
    mutationFn: ({ m, status }: { m: StaffDto; status: 'ACTIVE' | 'DISABLED' }) =>
      api.patch(`/staff/${m.membershipId}`, { status }),
    onSuccess: async (_d, { m, status }) => {
      await qc.invalidateQueries({ queryKey: qk.staff });
      toast.success(status === 'DISABLED' ? `${m.name} can no longer sign in` : `${m.name} re-enabled`);
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const resend = useMutation({
    mutationFn: (m: StaffDto) => api.post<InviteResult>(`/staff/${m.membershipId}/resend-invite`),
    onSuccess: (r) => setInviteResult(r),
    onError: (err) => toast.error(errorMessage(err)),
  });

  const columns: Column<StaffDto>[] = [
    {
      key: 'name',
      header: 'Name',
      cell: (m) => (
        <div className="min-w-0">
          <p className="truncate font-medium text-ink">
            <Link href={`/settings/team/${m.membershipId}`} className="hover:text-brand-700 hover:underline">
              {m.name}
            </Link>
            {m.userId === session.user.id && <span className="ml-1.5 text-xs font-normal text-ink-muted">(you)</span>}
          </p>
          <p className="truncate text-xs text-ink-muted">{m.email}</p>
        </div>
      ),
    },
    { key: 'role', header: 'Role', cell: (m) => titleCase(m.role) },
    {
      key: 'branches',
      header: 'Branches',
      hideBelow: 'md',
      cell: (m) =>
        m.role === 'OWNER' ? (
          <span className="text-ink-muted">All branches</span>
        ) : (
          <span className="text-ink-muted">{m.branchIds.map(branchName).join(', ')}</span>
        ),
    },
    { key: 'status', header: 'Status', cell: (m) => <Badge tone={statusTone[m.status]}>{titleCase(m.status)}</Badge> },
    {
      key: 'lastLogin',
      header: 'Last sign-in',
      hideBelow: 'lg',
      className: 'whitespace-nowrap',
      cell: (m) => (
        <span className="text-ink-muted">
          {m.lastLoginAt ? formatDateTime(m.lastLoginAt, session.tenant?.timezone) : 'Never'}
        </span>
      ),
    },
  ];

  if (canManage) {
    columns.push({
      key: 'actions',
      header: 'Actions',
      className: 'text-right',
      cell: (m) =>
        m.role === 'OWNER' ? null : (
          <div className="flex justify-end gap-1">
            {m.status === 'INVITED' && (
              <Button variant="ghost" size="sm" loading={resend.isPending && resend.variables === m} onClick={() => resend.mutate(m)}>
                Resend
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={() => setEditing(m)} aria-label={`Edit ${m.name}`}>
              <Pencil />
            </Button>
            <ConfirmDialog
              title={m.status === 'DISABLED' ? `Re-enable ${m.name}?` : `Disable ${m.name}?`}
              description={
                m.status === 'DISABLED'
                  ? 'They will be able to sign in again with their existing password.'
                  : 'They will be signed out immediately and won’t be able to sign in. Their history is kept.'
              }
              confirmLabel={m.status === 'DISABLED' ? 'Re-enable' : 'Disable'}
              tone={m.status === 'DISABLED' ? 'primary' : 'danger'}
              onConfirm={() =>
                setStatus.mutateAsync({ m, status: m.status === 'DISABLED' ? 'ACTIVE' : 'DISABLED' }).catch(() => undefined)
              }
              trigger={(open) => (
                <Button variant="ghost" size="sm" onClick={open}>
                  {m.status === 'DISABLED' ? 'Enable' : 'Disable'}
                </Button>
              )}
            />
          </div>
        ),
    });
  }

  if (!canRead) return <NoAccess message="Only owners and managers can view the team." />;

  const loading = staff.isPending || branches.isPending;
  const error = staff.error ?? branches.error;

  return (
    <>
      <PageHeader
        title="Team"
        description="Staff accounts, roles and branch access"
        actions={
          canManage && (
            <Button onClick={() => setInviteOpen(true)} disabled={!branches.data?.length}>
              <UserPlus /> Invite
            </Button>
          )
        }
      />
      <Card>
        {loading ? (
          <LoadingRows />
        ) : error ? (
          <ErrorState
            message={errorMessage(error)}
            onRetry={() => {
              void staff.refetch();
              void branches.refetch();
            }}
          />
        ) : staff.data!.length === 0 ? (
          <EmptyState icon={Users} title="No team members yet" />
        ) : (
          <DataTable caption="Team members" columns={columns} rows={staff.data!} rowKey={(m) => m.membershipId} />
        )}
      </Card>
      {canManage && branches.data && (
        <>
          <InviteDialog open={inviteOpen} onOpenChange={setInviteOpen} branches={branches.data} onInvited={setInviteResult} />
          <EditDialog member={editing} branches={branches.data} onClose={() => setEditing(null)} />
        </>
      )}
      <InviteLinkDialog result={inviteResult} onClose={() => setInviteResult(null)} />
    </>
  );
}
