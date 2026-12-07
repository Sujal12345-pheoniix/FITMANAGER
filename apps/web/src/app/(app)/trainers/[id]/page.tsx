'use client';

import type { TrainerDetailDto } from '@fitmanager/shared';
import * as Tabs from '@radix-ui/react-tabs';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Pencil, Power, PowerOff } from 'lucide-react';
import Link from 'next/link';
import { use, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { ClientsTab } from '@/components/trainers/clients-tab';
import { PayTab } from '@/components/trainers/pay-tab';
import { ScheduleTab } from '@/components/trainers/schedule-tab';
import { SessionsTab } from '@/components/trainers/sessions-tab';
import { TrainerDialog } from '@/components/trainers/trainer-dialog';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Badge, Card, ErrorState, NoAccess, Skeleton } from '@/components/ui/primitives';
import { api, errorMessage } from '@/lib/api';
import { formatDate, money } from '@/lib/format';
import { invalidateTrainers, useTrainer } from '@/lib/operations-queries';
import { useApp } from '@/lib/session';

function ProfileTab({ t }: { t: TrainerDetailDto }) {
  const { session } = useApp();
  const currency = session.tenant?.currency ?? 'INR';
  const rows: [string, ReactNode][] = [
    ['Mobile', t.phone],
    ['Email', t.email ?? '—'],
    ['Home branch', t.homeBranch.name],
    ['Joined', formatDate(t.joinedOn)],
    ['Specialisations', t.specializations.join(', ') || '—'],
    ['Staff login', t.linkedUser ? `${t.linkedUser.name} (${t.linkedUser.email})` : 'None: this trainer can’t sign in'],
  ];
  if (t.monthlySalary !== null) rows.push(['Monthly salary', money(t.monthlySalary, currency)]);
  if (t.sessionRate !== null) rows.push(['Rate per session', money(t.sessionRate, currency)]);
  rows.push(['About', t.bio || '—']);
  return (
    <dl className="grid gap-x-8 gap-y-4 p-5 sm:grid-cols-2">
      {rows.map(([k, v]) => (
        <div key={k} className={k === 'About' ? 'sm:col-span-2' : undefined}>
          <dt className="text-xs font-medium tracking-wide text-ink-muted uppercase">{k}</dt>
          <dd className="mt-0.5 text-sm break-words whitespace-pre-line text-ink">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function TrainerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { can } = useApp();
  const qc = useQueryClient();
  const trainer = useTrainer(id);
  const [editing, setEditing] = useState(false);

  if (!can('trainers.read')) return <NoAccess message="Your role cannot view trainers." />;
  if (trainer.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (trainer.isError) {
    return (
      <Card>
        <ErrorState message={errorMessage(trainer.error)} onRetry={() => void trainer.refetch()} />
      </Card>
    );
  }
  const t = trainer.data;
  const manage = can('trainers.manage');
  const showPay = manage && can('finance.view');
  const tabs: [string, string][] = [
    ['clients', `Clients (${t.activeClients})`],
    ['sessions', 'Sessions'],
    ['schedule', 'Schedule'],
    ...(showPay ? ([['pay', 'Pay']] as [string, string][]) : []),
    ['profile', 'Profile'],
  ];

  return (
    <>
      <Link href="/trainers" className="mb-3 inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden /> Trainers
      </Link>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-ink">{t.fullName}</h1>
            {t.isActive ? <Badge tone="success">Active</Badge> : <Badge>Inactive</Badge>}
            {t.isSelf && <Badge tone="info">You</Badge>}
          </div>
          <p className="mt-1 text-sm text-ink-muted">
            {[t.specializations.join(' · '), t.homeBranch.name, `${t.sessionsThisMonth} ${t.sessionsThisMonth === 1 ? 'session' : 'sessions'} this month`].filter(Boolean).join(' · ')}
          </p>
        </div>
        {manage && (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={() => setEditing(true)}>
              <Pencil /> Edit
            </Button>
            <ConfirmDialog
              title={t.isActive ? `Deactivate ${t.fullName}?` : `Reactivate ${t.fullName}?`}
              description={
                t.isActive
                  ? 'They are hidden from lists and can’t take new clients or sessions. Their history and pay records are kept. A trainer with current clients can’t be deactivated.'
                  : 'They appear in lists again and can take clients and sessions.'
              }
              confirmLabel={t.isActive ? 'Deactivate' : 'Reactivate'}
              tone={t.isActive ? 'danger' : 'primary'}
              onConfirm={async () => {
                try {
                  await api.post(`/trainers/${t.id}/status`, { isActive: !t.isActive });
                  await invalidateTrainers(qc);
                  toast.success(t.isActive ? 'Trainer deactivated' : 'Trainer reactivated');
                } catch (err) {
                  toast.error(errorMessage(err));
                }
              }}
              trigger={(open) => (
                <Button variant="ghost" onClick={open}>
                  {t.isActive ? <PowerOff /> : <Power />} {t.isActive ? 'Deactivate' : 'Reactivate'}
                </Button>
              )}
            />
          </div>
        )}
      </div>

      <Card>
        <Tabs.Root defaultValue="clients">
          <Tabs.List className="flex gap-1 overflow-x-auto border-b border-line px-3" aria-label="Trainer sections">
            {tabs.map(([value, label]) => (
              <Tabs.Trigger
                key={value}
                value={value}
                className="border-b-2 border-transparent px-3 py-3 text-sm font-medium whitespace-nowrap text-ink-muted hover:text-ink data-[state=active]:border-brand-600 data-[state=active]:text-ink"
              >
                {label}
              </Tabs.Trigger>
            ))}
          </Tabs.List>
          <Tabs.Content value="clients">
            <ClientsTab trainer={t} />
          </Tabs.Content>
          <Tabs.Content value="sessions">
            <SessionsTab trainer={t} />
          </Tabs.Content>
          <Tabs.Content value="schedule">
            <ScheduleTab trainer={t} />
          </Tabs.Content>
          {showPay && (
            <Tabs.Content value="pay">
              <PayTab trainer={t} />
            </Tabs.Content>
          )}
          <Tabs.Content value="profile">
            <ProfileTab t={t} />
          </Tabs.Content>
        </Tabs.Root>
      </Card>
      {manage && <TrainerDialog trainer={t} open={editing} onOpenChange={setEditing} />}
    </>
  );
}
