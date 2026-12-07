'use client';

import type { TrainerListItemDto } from '@fitmanager/shared';
import { Dumbbell, UserPlus } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { TrainerDialog } from '@/components/trainers/trainer-dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/form';
import { Badge, Card, EmptyState, ErrorState, LoadingRows, NoAccess, PageHeader } from '@/components/ui/primitives';
import { DataTable, type Column } from '@/components/ui/table';
import { errorMessage } from '@/lib/api';
import { money } from '@/lib/format';
import { useTrainers } from '@/lib/operations-queries';
import { useApp } from '@/lib/session';

export default function TrainersPage() {
  const { can, session, branchId } = useApp();
  const currency = session.tenant?.currency ?? 'INR';
  const [showInactive, setShowInactive] = useState(false);
  const [adding, setAdding] = useState(false);
  const allowed = can('trainers.read');
  const trainers = useTrainers(showInactive, allowed);

  if (!allowed) return <NoAccess message="Your role cannot view trainers." />;

  const seesPay = can('finance.view');
  const rows = (trainers.data ?? []).filter((t) => branchId === 'all' || t.homeBranch.id === branchId);

  const columns: Column<TrainerListItemDto>[] = [
    {
      key: 'name',
      header: 'Trainer',
      cell: (t) => (
        <div className="min-w-0">
          <Link href={`/trainers/${t.id}`} className="font-medium text-ink hover:text-brand-700 hover:underline">
            {t.fullName}
          </Link>
          <p className="truncate text-xs text-ink-muted">{t.specializations.join(' · ') || t.phone}</p>
        </div>
      ),
    },
    { key: 'branch', header: 'Home branch', hideBelow: 'md', cell: (t) => <span className="text-ink-muted">{t.homeBranch.name}</span> },
    { key: 'clients', header: 'Clients', className: 'text-right tabular-nums', cell: (t) => t.activeClients },
    { key: 'sessions', header: 'Sessions this month', hideBelow: 'sm', className: 'text-right tabular-nums', cell: (t) => t.sessionsThisMonth },
    ...(seesPay
      ? [
          {
            key: 'pay',
            header: 'Pay',
            hideBelow: 'lg' as const,
            cell: (t: TrainerListItemDto) => (
              <span className="text-ink-muted tabular-nums">
                {t.monthlySalary !== '0.00' && `${money(t.monthlySalary, currency)}/mo`}
                {t.monthlySalary !== '0.00' && t.sessionRate !== '0.00' && ' + '}
                {t.sessionRate !== '0.00' && `${money(t.sessionRate, currency)}/session`}
                {t.monthlySalary === '0.00' && t.sessionRate === '0.00' && '—'}
              </span>
            ),
          },
        ]
      : []),
    {
      key: 'login',
      header: 'Login',
      hideBelow: 'xl',
      cell: (t) => <span className="text-ink-muted">{t.linkedUser ? t.linkedUser.email : 'None'}</span>,
    },
    { key: 'status', header: 'Status', cell: (t) => (t.isActive ? <Badge tone="success">Active</Badge> : <Badge>Inactive</Badge>) },
  ];

  return (
    <>
      <PageHeader
        title="Trainers"
        description="Profiles, clients, schedules and pay"
        actions={
          can('trainers.manage') && (
            <Button onClick={() => setAdding(true)}>
              <UserPlus /> Add trainer
            </Button>
          )
        }
      />
      <Card>
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
          <p className="text-sm text-ink-muted">{branchId === 'all' ? 'All branches' : 'Trainers based at this branch'}</p>
          <Checkbox label="Show inactive" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
        </div>
        {trainers.isPending ? (
          <LoadingRows />
        ) : trainers.isError ? (
          <ErrorState message={errorMessage(trainers.error)} onRetry={() => void trainers.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={Dumbbell}
            title="No trainers yet"
            description="Add your trainers to assign members, plan their week and work out their pay."
            action={
              can('trainers.manage') && (
                <Button onClick={() => setAdding(true)}>
                  <UserPlus /> Add trainer
                </Button>
              )
            }
          />
        ) : (
          <DataTable caption="Trainers" columns={columns} rows={rows} rowKey={(t) => t.id} />
        )}
      </Card>
      {can('trainers.manage') && <TrainerDialog trainer={null} open={adding} onOpenChange={setAdding} />}
    </>
  );
}
