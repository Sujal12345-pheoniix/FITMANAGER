'use client';

import { branchCreateSchema, type BranchDto } from '@fitmanager/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Building2, Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import type { z } from 'zod';
import { Button } from '@/components/ui/button';
import { ConfirmDialog, Dialog } from '@/components/ui/dialog';
import { Field, FormError, Input } from '@/components/ui/form';
import { Badge, Card, EmptyState, ErrorState, LoadingRows, PageHeader } from '@/components/ui/primitives';
import { DataTable, type Column } from '@/components/ui/table';
import { api, errorMessage } from '@/lib/api';
import { applyApiError } from '@/lib/forms';
import { useBranches } from '@/lib/queries';
import { SESSION_KEY, useApp } from '@/lib/session';

type FormInput = z.input<typeof branchCreateSchema>;
type FormOutput = z.output<typeof branchCreateSchema>;

function BranchForm({
  branch,
  open,
  onOpenChange,
}: {
  branch: BranchDto | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const qc = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormInput, unknown, FormOutput>({
    resolver: zodResolver(branchCreateSchema),
    values: {
      name: branch?.name ?? '',
      code: branch?.code ?? '',
      address: branch?.address ?? '',
      phone: branch?.phone ?? '',
      timezone: branch?.timezone ?? '',
    },
  });

  async function onSubmit(values: FormOutput) {
    setFormError(null);
    const body = { ...values, phone: values.phone ?? null, timezone: values.timezone ?? null };
    try {
      if (branch) await api.patch(`/branches/${branch.id}`, body);
      else await api.post('/branches', body);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['branches'] }),
        qc.invalidateQueries({ queryKey: SESSION_KEY }),
      ]);
      toast.success(branch ? 'Branch updated' : 'Branch added');
      onOpenChange(false);
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={branch ? 'Edit branch' : 'Add branch'}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="branch-form" loading={isSubmitting}>
            {branch ? 'Save changes' : 'Add branch'}
          </Button>
        </>
      }
    >
      <form id="branch-form" onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
        <FormError message={formError} />
        <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
          <Field label="Branch name" required error={errors.name?.message}>
            {(p) => <Input {...p} placeholder="e.g. Andheri West" {...register('name')} />}
          </Field>
          <Field label="Code" required error={errors.code?.message}>
            {(p) => <Input {...p} placeholder="AND" className="uppercase" maxLength={8} {...register('code')} />}
          </Field>
        </div>
        <Field label="Address" error={errors.address?.message}>
          {(p) => <Input {...p} {...register('address')} />}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Phone" error={errors.phone?.message}>
            {(p) => <Input {...p} type="tel" autoComplete="tel" {...register('phone')} />}
          </Field>
          <Field label="Timezone" error={errors.timezone?.message} hint="Leave blank to use the gym’s timezone">
            {(p) => <Input {...p} placeholder="Asia/Kolkata" {...register('timezone')} />}
          </Field>
        </div>
      </form>
    </Dialog>
  );
}

export default function BranchesPage() {
  const { can, session } = useApp();
  const canManage = can('branches.manage');
  const branches = useBranches(canManage);
  const qc = useQueryClient();
  const [editing, setEditing] = useState<BranchDto | null>(null);
  const [formOpen, setFormOpen] = useState(false);

  const toggle = useMutation({
    mutationFn: (b: BranchDto) => api.patch(`/branches/${b.id}`, { isActive: !b.isActive }),
    onSuccess: async (_d, b) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['branches'] }),
        qc.invalidateQueries({ queryKey: SESSION_KEY }),
      ]);
      toast.success(b.isActive ? `${b.name} deactivated` : `${b.name} reactivated`);
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const openForm = (b: BranchDto | null) => {
    setEditing(b);
    setFormOpen(true);
  };

  const columns: Column<BranchDto>[] = [
    {
      key: 'name',
      header: 'Branch',
      cell: (b) => (
        <div>
          <p className="font-medium text-ink">{b.name}</p>
          <p className="text-xs text-ink-muted">{b.code}</p>
        </div>
      ),
    },
    { key: 'address', header: 'Address', hideBelow: 'md', cell: (b) => <span className="text-ink-muted">{b.address || '—'}</span> },
    { key: 'phone', header: 'Phone', hideBelow: 'lg', cell: (b) => <span className="text-ink-muted">{b.phone ?? '—'}</span> },
    {
      key: 'status',
      header: 'Status',
      cell: (b) => <Badge tone={b.isActive ? 'success' : 'neutral'}>{b.isActive ? 'Active' : 'Inactive'}</Badge>,
    },
  ];
  if (canManage) {
    columns.push({
      key: 'actions',
      header: 'Actions',
      className: 'text-right',
      cell: (b) => (
        <div className="flex justify-end gap-1">
          <Button variant="ghost" size="sm" onClick={() => openForm(b)} aria-label={`Edit ${b.name}`}>
            <Pencil /> <span className="hidden sm:inline">Edit</span>
          </Button>
          <ConfirmDialog
            title={b.isActive ? `Deactivate ${b.name}?` : `Reactivate ${b.name}?`}
            description={
              b.isActive
                ? 'Staff assigned only to this branch will lose access to it. You can reactivate it later.'
                : 'The branch becomes available again to its assigned staff.'
            }
            confirmLabel={b.isActive ? 'Deactivate' : 'Reactivate'}
            tone={b.isActive ? 'danger' : 'primary'}
            onConfirm={() => toggle.mutateAsync(b).catch(() => undefined)}
            trigger={(open) => (
              <Button variant="ghost" size="sm" onClick={open}>
                {b.isActive ? 'Deactivate' : 'Reactivate'}
              </Button>
            )}
          />
        </div>
      ),
    });
  }

  return (
    <>
      <PageHeader
        title="Branches"
        description={`Locations of ${session.tenant?.name}`}
        actions={
          canManage && (
            <Button onClick={() => openForm(null)}>
              <Plus /> Add branch
            </Button>
          )
        }
      />
      <Card>
        {branches.isPending ? (
          <LoadingRows />
        ) : branches.isError ? (
          <ErrorState message={errorMessage(branches.error)} onRetry={() => void branches.refetch()} />
        ) : branches.data.length === 0 ? (
          <EmptyState
            icon={Building2}
            title="No branches yet"
            description="Add your first location to start assigning staff."
            action={canManage && <Button onClick={() => openForm(null)}>Add branch</Button>}
          />
        ) : (
          <DataTable caption="Branches" columns={columns} rows={branches.data} rowKey={(b) => b.id} />
        )}
      </Card>
      {canManage && <BranchForm branch={editing} open={formOpen} onOpenChange={setFormOpen} />}
    </>
  );
}
