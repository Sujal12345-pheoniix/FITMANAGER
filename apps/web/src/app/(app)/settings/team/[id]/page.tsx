'use client';

import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Dumbbell, LogOut, ScrollText } from 'lucide-react';
import Link from 'next/link';
import { use, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Badge, Card, CardHeader, EmptyState, ErrorState, NoAccess, Skeleton } from '@/components/ui/primitives';
import { api, errorMessage } from '@/lib/api';
import { actionLabel } from '@/lib/audit';
import { formatDateTimeShort, money } from '@/lib/format';
import { ok, useStaffDetail } from '@/lib/operations-queries';
import { useApp } from '@/lib/session';
import { titleCase } from '@/lib/utils';

const statusTone = { ACTIVE: 'success', INVITED: 'info', DISABLED: 'neutral' } as const;

function Tile({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="px-5 py-4">
      <p className="text-xs font-medium tracking-wide text-ink-muted uppercase">{label}</p>
      <p className="mt-1 text-xl font-semibold text-ink tabular-nums">{value}</p>
    </div>
  );
}

export default function StaffDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { can, session } = useApp();
  const qc = useQueryClient();
  const allowed = can('staff.read');
  const staff = useStaffDetail(id);
  const currency = session.tenant?.currency ?? 'INR';

  if (!allowed) return <NoAccess message="Only owners and managers can view the team." />;
  if (staff.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }
  if (staff.isError) {
    return (
      <Card>
        <ErrorState message={errorMessage(staff.error)} onRetry={() => void staff.refetch()} />
      </Card>
    );
  }
  const s = staff.data;
  const isMe = s.userId === session.user.id;
  const branchNames = s.role === 'OWNER' ? 'All branches' : s.branchIds.map((b) => session.branches.find((x) => x.id === b)?.name ?? 'Another branch').join(', ');
  const canSignOut = can('staff.manage') && s.role !== 'OWNER' && !isMe && s.activeSessions > 0;

  return (
    <>
      <Link href="/settings/team" className="mb-3 inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden /> Team
      </Link>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-ink">{s.name}</h1>
            <Badge tone={statusTone[s.status]}>{titleCase(s.status)}</Badge>
            {isMe && <Badge tone="info">You</Badge>}
          </div>
          <p className="mt-1 text-sm text-ink-muted">
            {titleCase(s.role)} · {branchNames}
          </p>
          <p className="text-sm text-ink-muted">
            {s.email}
            {s.phone && ` · ${s.phone}`}
          </p>
          {s.trainerProfile && can('trainers.read') && (
            <p className="mt-1 inline-flex items-center gap-1.5 text-sm">
              <Dumbbell className="size-4 text-ink-muted" aria-hidden />
              <Link href={`/trainers/${s.trainerProfile.id}`} className="text-brand-700 hover:underline">
                Trainer profile
              </Link>
            </p>
          )}
        </div>
        {can('staff.manage') && s.role !== 'OWNER' && !isMe && (
          <ConfirmDialog
            title={`Sign ${s.name} out everywhere?`}
            description={`Ends ${s.activeSessions} active session${s.activeSessions === 1 ? '' : 's'} on every device. They can sign in again with their password. Use “Disable” on the Team page to stop them signing in.`}
            confirmLabel="Sign out everywhere"
            onConfirm={async () => {
              try {
                const r = await api.post<{ sessionsEnded: number }>(`/staff/${s.membershipId}/sign-out`);
                await qc.invalidateQueries({ queryKey: ok.staffDetail(id) });
                toast.success(`${r.sessionsEnded} session${r.sessionsEnded === 1 ? '' : 's'} ended`);
              } catch (err) {
                toast.error(errorMessage(err));
              }
            }}
            trigger={(open) => (
              <Button variant="secondary" onClick={open} disabled={!canSignOut} title={canSignOut ? undefined : 'Not signed in anywhere'}>
                <LogOut /> Sign out everywhere
              </Button>
            )}
          />
        )}
      </div>

      <div className="space-y-6">
        <Card>
          <CardHeader title="This month" description="Work recorded under this login since the 1st." />
          <div className="grid grid-cols-2 divide-line sm:grid-cols-3 lg:grid-cols-5 lg:divide-x">
            <Tile label="Members registered" value={s.thisMonth.membersRegistered} />
            <Tile label="Memberships sold" value={s.thisMonth.membershipsSold} />
            <Tile label="Payments recorded" value={s.thisMonth.paymentsRecorded} />
            {s.thisMonth.amountCollected !== null && <Tile label="Collected" value={money(s.thisMonth.amountCollected, currency)} />}
            <Tile label="Check-ins" value={s.thisMonth.checkInsRecorded} />
          </div>
          <p className="border-t border-line px-5 py-3 text-sm text-ink-muted">
            {s.lastLoginAt ? `Last signed in ${formatDateTimeShort(s.lastLoginAt)}` : 'Never signed in'} · {s.activeSessions} active session
            {s.activeSessions === 1 ? '' : 's'}
          </p>
        </Card>
        {s.recentActivity && (
          <Card>
            <CardHeader title="Recent activity" description="From the audit log" />
            {s.recentActivity.length === 0 ? (
              <EmptyState icon={ScrollText} title="Nothing recorded yet" />
            ) : (
              <ul className="divide-y divide-line">
                {s.recentActivity.map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-4 px-5 py-3 text-sm">
                    <span className="text-ink">{actionLabel(a.action)}</span>
                    <span className="shrink-0 text-ink-muted">{formatDateTimeShort(a.at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}
      </div>
    </>
  );
}
