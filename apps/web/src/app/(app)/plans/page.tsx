'use client';

import { DURATION_UNITS, planSchema, type PlanDto, type PlanInput, type PlanValues } from '@fitmanager/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Copy, Layers, Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ConfirmDialog, Dialog } from '@/components/ui/dialog';
import { Field, FormError, Input, Select } from '@/components/ui/form';
import { Badge, Card, EmptyState, ErrorState, LoadingRows, NoAccess, PageHeader } from '@/components/ui/primitives';
import { DataTable, type Column } from '@/components/ui/table';
import { api, errorMessage } from '@/lib/api';
import { usePlans } from '@/lib/billing-queries';
import { durationText, money } from '@/lib/format';
import { applyApiError } from '@/lib/forms';
import { useBranches } from '@/lib/queries';
import { useApp } from '@/lib/session';

const UNIT_LABEL = { DAY: 'Days', WEEK: 'Weeks', MONTH: 'Months', YEAR: 'Years' } as const;

function defaults(plan: PlanDto | null): PlanInput {
  return {
    name: plan?.name ?? '',
    description: plan?.description ?? '',
    durationValue: plan?.durationValue ?? 1,
    durationUnit: plan?.durationUnit ?? 'MONTH',
    price: plan?.price ?? '',
    registrationFee: plan?.registrationFee ?? '0',
    taxRatePercent: plan?.taxRatePercent ?? '0',
    taxInclusive: plan?.taxInclusive ?? true,
    allowDiscount: plan?.allowDiscount ?? true,
    maxFreezeDays: plan?.maxFreezeDays ?? 0,
    maxFreezeCount: plan?.maxFreezeCount ?? 0,
    branchIds: plan?.branchIds ?? [],
    isActive: plan?.isActive ?? true,
  };
}

function PlanForm({ plan, open, onOpenChange }: { plan: PlanDto | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const branches = useBranches(false);
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<PlanInput, unknown, PlanValues>({ resolver: zodResolver(planSchema), values: defaults(plan) });
  const branchIds = watch('branchIds') ?? [];

  async function onSubmit(values: PlanValues) {
    setFormError(null);
    try {
      if (plan) await api.put(`/plans/${plan.id}`, values);
      else await api.post('/plans', values);
      await qc.invalidateQueries({ queryKey: ['plans'] });
      toast.success(plan ? 'Plan saved' : 'Plan created');
      onOpenChange(false);
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={plan ? 'Edit plan' : 'New plan'}
      description={plan ? 'Changes apply to new sales only. Existing memberships keep the price they were sold at.' : undefined}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="plan-form" loading={isSubmitting}>
            {plan ? 'Save plan' : 'Create plan'}
          </Button>
        </>
      }
    >
      <form id="plan-form" onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
        <FormError message={formError} />
        <Field label="Plan name" required error={errors.name?.message}>
          {(p) => <Input {...p} placeholder="e.g. Quarterly" {...register('name')} />}
        </Field>
        <Field label="Description" error={errors.description?.message}>
          {(p) => <Input {...p} placeholder="What’s included" {...register('description')} />}
        </Field>
        <div className="grid gap-4 sm:grid-cols-4">
          <Field label="Duration" required error={errors.durationValue?.message}>
            {(p) => <Input {...p} type="number" min={1} {...register('durationValue', { valueAsNumber: true })} />}
          </Field>
          <Field label="Unit" required>
            {(p) => (
              <Select {...p} {...register('durationUnit')}>
                {DURATION_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {UNIT_LABEL[u]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Price" required error={errors.price?.message}>
            {(p) => <Input {...p} inputMode="decimal" placeholder="1500" {...register('price')} />}
          </Field>
          <Field label="Registration fee" error={errors.registrationFee?.message} hint="First membership only">
            {(p) => <Input {...p} inputMode="decimal" {...register('registrationFee')} />}
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Tax rate (%)" error={errors.taxRatePercent?.message} hint="e.g. 18 for GST">
            {(p) => <Input {...p} inputMode="decimal" {...register('taxRatePercent')} />}
          </Field>
          <Field label="Price includes tax?">
            {(p) => (
              <Select
                {...p}
                value={watch('taxInclusive') ? 'yes' : 'no'}
                onChange={(e) => setValue('taxInclusive', e.target.value === 'yes')}
              >
                <option value="yes">Yes, the price includes tax</option>
                <option value="no">No, add tax on top</option>
              </Select>
            )}
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Max freeze days" error={errors.maxFreezeDays?.message} hint="0 = freezing not allowed">
            {(p) => <Input {...p} type="number" min={0} {...register('maxFreezeDays', { valueAsNumber: true })} />}
          </Field>
          <Field label="Max number of freezes" error={errors.maxFreezeCount?.message}>
            {(p) => <Input {...p} type="number" min={0} {...register('maxFreezeCount', { valueAsNumber: true })} />}
          </Field>
        </div>
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium text-ink">Sold at</legend>
          <p className="mb-2 text-[13px] text-ink-muted">Leave all unticked to sell it at every branch.</p>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {(branches.data ?? []).map((b) => (
              <label key={b.id} className="flex items-center gap-2 text-sm text-ink">
                <input
                  type="checkbox"
                  className="size-4 accent-brand-600"
                  checked={branchIds.includes(b.id)}
                  onChange={(e) =>
                    setValue(
                      'branchIds',
                      e.target.checked ? [...branchIds, b.id] : branchIds.filter((id) => id !== b.id),
                    )
                  }
                />
                {b.name}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          <label className="flex items-center gap-2 text-sm text-ink">
            <input type="checkbox" className="size-4 accent-brand-600" {...register('allowDiscount')} />
            Staff may give discounts
          </label>
          <label className="flex items-center gap-2 text-sm text-ink">
            <input type="checkbox" className="size-4 accent-brand-600" {...register('isActive')} />
            Available for sale
          </label>
        </div>
      </form>
    </Dialog>
  );
}

export default function PlansPage() {
  const { can, session } = useApp();
  const canManage = can('plans.manage');
  const plans = usePlans(canManage, can('plans.read'));
  const branches = useBranches(false);
  const qc = useQueryClient();
  const [editing, setEditing] = useState<PlanDto | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const currency = session.tenant?.currency ?? 'INR';

  const duplicate = useMutation({
    mutationFn: (p: PlanDto) => api.post<PlanDto>(`/plans/${p.id}/duplicate`),
    onSuccess: async (copy) => {
      await qc.invalidateQueries({ queryKey: ['plans'] });
      toast.success(`Created “${copy.name}” as an inactive draft`);
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  if (!can('plans.read')) return <NoAccess message="Ask the gym owner if you need to see membership plans." />;

  const branchName = (id: string) => branches.data?.find((b) => b.id === id)?.code ?? '…';
  const open = (p: PlanDto | null) => {
    setEditing(p);
    setFormOpen(true);
  };

  const columns: Column<PlanDto>[] = [
    {
      key: 'name',
      header: 'Plan',
      cell: (p) => (
        <div className="min-w-0">
          <p className="font-medium text-ink">{p.name}</p>
          <p className="text-xs text-ink-muted">{durationText(p.durationValue, p.durationUnit)}</p>
        </div>
      ),
    },
    {
      key: 'price',
      header: 'Price',
      cell: (p) => (
        <div className="tabular-nums">
          <p className="text-ink">{money(p.price, currency)}</p>
          {p.registrationFee !== '0.00' && (
            <p className="text-xs text-ink-muted">+ {money(p.registrationFee, currency)} joining</p>
          )}
        </div>
      ),
    },
    {
      key: 'tax',
      header: 'Tax',
      hideBelow: 'md',
      cell: (p) =>
        p.taxRatePercent === '0' || p.taxRatePercent === '0.00' ? (
          <span className="text-ink-muted">None</span>
        ) : (
          <span className="text-ink-muted">
            {p.taxRatePercent}% {p.taxInclusive ? 'incl.' : 'extra'}
          </span>
        ),
    },
    {
      key: 'freeze',
      header: 'Freeze',
      hideBelow: 'lg',
      cell: (p) => (
        <span className="text-ink-muted">
          {p.maxFreezeDays > 0 && p.maxFreezeCount > 0 ? `${p.maxFreezeDays} days, ${p.maxFreezeCount}×` : 'Not allowed'}
        </span>
      ),
    },
    {
      key: 'branches',
      header: 'Branches',
      hideBelow: 'lg',
      cell: (p) => <span className="text-ink-muted">{p.branchIds.length ? p.branchIds.map(branchName).join(', ') : 'All'}</span>,
    },
    { key: 'active', header: 'Members', hideBelow: 'sm', cell: (p) => <span className="tabular-nums">{p.activeSubscriptions}</span> },
    {
      key: 'status',
      header: 'Status',
      cell: (p) => (p.isActive ? <Badge tone="success">On sale</Badge> : <Badge>Inactive</Badge>),
    },
  ];

  if (canManage) {
    columns.push({
      key: 'actions',
      header: '',
      className: 'w-0 text-right',
      cell: (p) => (
        <div className="flex justify-end gap-1">
          <Button variant="ghost" size="icon" aria-label={`Edit ${p.name}`} onClick={() => open(p)}>
            <Pencil />
          </Button>
          <ConfirmDialog
            title="Duplicate plan?"
            description={`Creates an inactive copy of “${p.name}” that you can adjust before putting it on sale.`}
            confirmLabel="Duplicate"
            tone="primary"
            onConfirm={() => duplicate.mutateAsync(p).catch(() => undefined)}
            trigger={(openConfirm) => (
              <Button variant="ghost" size="icon" aria-label={`Duplicate ${p.name}`} onClick={openConfirm}>
                <Copy />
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
        title="Plans"
        description="The memberships your gym sells. Price changes affect new sales only."
        actions={
          canManage && (
            <Button onClick={() => open(null)}>
              <Plus /> New plan
            </Button>
          )
        }
      />
      <Card>
        {plans.isPending ? (
          <LoadingRows />
        ) : plans.isError ? (
          <ErrorState message={errorMessage(plans.error)} onRetry={() => void plans.refetch()} />
        ) : plans.data.length === 0 ? (
          <EmptyState
            icon={Layers}
            title="No plans yet"
            description="Create your first membership plan, such as Monthly or Quarterly, to start selling memberships."
            action={canManage && <Button onClick={() => open(null)}>Create a plan</Button>}
          />
        ) : (
          <DataTable caption="Membership plans" columns={columns} rows={plans.data} rowKey={(p) => p.id} />
        )}
      </Card>
      {canManage && <PlanForm plan={editing} open={formOpen} onOpenChange={setFormOpen} />}
    </>
  );
}
