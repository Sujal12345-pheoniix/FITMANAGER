'use client';

import type { MemberDetailDto, PaymentDto, SubscriptionDto } from '@fitmanager/shared';
import * as Tabs from '@radix-ui/react-tabs';
import { Archive, ArchiveRestore, ArrowLeft, Ban, CalendarPlus, IdCard, IndianRupee, MessageSquarePlus, Pencil, ReceiptText, RotateCcw, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useState } from 'react';
import { MemberAttendanceTab, MemberCheckInButton, MemberTrainerLine } from '@/components/attendance/member-attendance';
import { PaymentDialog, RefundDialog, RenewDialog } from '@/components/billing/dialogs';
import { Countdown, MemberStatusBadge, PaymentStatusBadge, SubscriptionStatusBadge } from '@/components/billing/status';
import { SubscriptionActions } from '@/components/billing/subscription-actions';
import { EditMemberDialog, MemberStateDialog } from '@/components/members/member-dialogs';
import { MemberMessagesTab } from '@/components/messaging/member-messages';
import { SendMessageDialog } from '@/components/messaging/send-dialog';
import { AppAccessCard } from '@/components/portal/app-access-card';
import { Button } from '@/components/ui/button';
import { ActionMenu } from '@/components/ui/menu';
import { Badge, Card, CardHeader, EmptyState, ErrorState, LoadingRows, Skeleton } from '@/components/ui/primitives';
import { DataTable, type Column } from '@/components/ui/table';
import { errorMessage } from '@/lib/api';
import { useMember, usePayments } from '@/lib/billing-queries';
import { formatDate, formatDateTimeShort, money, PAYMENT_METHOD_LABEL } from '@/lib/format';
import { useApp } from '@/lib/session';
import { titleCase } from '@/lib/utils';

function Stat({ label, value, sub }: { label: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium tracking-wide text-ink-muted uppercase">{label}</dt>
      <dd className="mt-1 truncate text-[15px] font-medium text-ink">{value}</dd>
      {sub && <dd className="text-sm">{sub}</dd>}
    </div>
  );
}

function CurrentMembership({ member, currency }: { member: MemberDetailDto; currency: string }) {
  const { can } = useApp();
  const [paying, setPaying] = useState(false);
  const sub = member.subscriptions.find((s) => s.id === member.current?.subscriptionId);
  if (!sub) {
    return (
      <Card>
        <CardHeader title="Current membership" />
        <p className="px-5 py-6 text-sm text-ink-muted">No membership yet.</p>
      </Card>
    );
  }
  return (
    <Card>
      <CardHeader
        title="Current membership"
        description={sub.planName}
        actions={
          <>
            <SubscriptionStatusBadge status={sub.status} />
            <SubscriptionActions sub={sub} />
          </>
        }
      />
      <dl className="grid grid-cols-2 gap-5 p-5 sm:grid-cols-4">
        <Stat label="Started" value={formatDate(sub.startDate)} />
        <Stat
          label="Expires"
          value={formatDate(sub.effectiveEndDate)}
          sub={sub.state === 'ACTIVE' ? <Countdown days={sub.daysLeft} /> : null}
        />
        <Stat label="Amount" value={money(sub.finalAmount, currency)} sub={<span className="text-ink-muted">{money(sub.amountPaid, currency)} paid</span>} />
        <Stat
          label="Due"
          value={<span className={sub.amountDue === '0.00' ? '' : 'text-warn-700'}>{money(sub.amountDue, currency)}</span>}
          sub={
            sub.amountDue !== '0.00' && can('payments.record') ? (
              <Button variant="link" className="text-sm" onClick={() => setPaying(true)}>
                Record payment
              </Button>
            ) : null
          }
        />
      </dl>
      {sub.frozenFrom && sub.frozenUntil && (
        <p className="border-t border-line px-5 py-3 text-sm text-info-700">
          Frozen {formatDate(sub.frozenFrom)} – {formatDate(sub.frozenUntil)}
        </p>
      )}
      <PaymentDialog open={paying} onOpenChange={setPaying} subscription={sub} />
    </Card>
  );
}

function MembershipsTab({ member, currency }: { member: MemberDetailDto; currency: string }) {
  const columns: Column<SubscriptionDto>[] = [
    {
      key: 'plan',
      header: 'Plan',
      cell: (s) => (
        <div>
          <p className="font-medium text-ink">{s.planName}</p>
          <p className="text-xs text-ink-muted">{s.kind === 'NEW' ? 'First membership' : 'Renewal'}</p>
        </div>
      ),
    },
    {
      key: 'period',
      header: 'Period',
      cell: (s) => (
        <div>
          <p className="text-ink">
            {formatDate(s.startDate)} – {formatDate(s.effectiveEndDate)}
          </p>
          {s.state === 'ACTIVE' && s.status !== 'UPCOMING' && <Countdown days={s.daysLeft} className="text-xs" />}
        </div>
      ),
    },
    { key: 'amount', header: 'Amount', hideBelow: 'md', className: 'text-right tabular-nums', cell: (s) => money(s.finalAmount, currency) },
    { key: 'paid', header: 'Paid', hideBelow: 'lg', className: 'text-right tabular-nums', cell: (s) => money(s.amountPaid, currency) },
    {
      key: 'due',
      header: 'Due',
      hideBelow: 'sm',
      className: 'text-right tabular-nums',
      cell: (s) => (s.amountDue === '0.00' ? <span className="text-ink-faint">—</span> : <span className="text-warn-700">{money(s.amountDue, currency)}</span>),
    },
    { key: 'status', header: 'Status', cell: (s) => <SubscriptionStatusBadge status={s.status} /> },
    { key: 'actions', header: '', className: 'w-0', cell: (s) => <SubscriptionActions sub={s} /> },
  ];
  if (member.subscriptions.length === 0) {
    return <EmptyState icon={CalendarPlus} title="No memberships yet" description="Sell a membership to get started." />;
  }
  return <DataTable caption="Membership history" columns={columns} rows={member.subscriptions} rowKey={(s) => s.id} />;
}

function PaymentsTab({ memberId, currency }: { memberId: string; currency: string }) {
  const { can } = useApp();
  const payments = usePayments({ memberId, pageSize: 100 });
  const [refunding, setRefunding] = useState<PaymentDto | null>(null);
  if (payments.isPending) return <LoadingRows />;
  if (payments.isError) return <ErrorState message={errorMessage(payments.error)} onRetry={() => void payments.refetch()} />;
  if (payments.data.items.length === 0) {
    return <EmptyState icon={ReceiptText} title="No payments yet" />;
  }
  const columns: Column<PaymentDto>[] = [
    {
      key: 'receipt',
      header: 'Receipt',
      cell: (p) => (
        <Link href={`/payments/${p.id}/receipt`} className="font-medium text-brand-700 hover:underline">
          {p.receiptNo}
        </Link>
      ),
    },
    { key: 'date', header: 'Date', cell: (p) => <span className="text-ink-muted">{formatDateTimeShort(p.paidAt)}</span> },
    { key: 'plan', header: 'For', hideBelow: 'md', cell: (p) => <span className="text-ink-muted">{p.planName}</span> },
    { key: 'method', header: 'Method', hideBelow: 'sm', cell: (p) => PAYMENT_METHOD_LABEL[p.method] ?? p.method },
    { key: 'amount', header: 'Amount', className: 'text-right tabular-nums', cell: (p) => money(p.amount, currency) },
    { key: 'status', header: 'Status', hideBelow: 'sm', cell: (p) => <PaymentStatusBadge status={p.status} /> },
    {
      key: 'actions',
      header: '',
      className: 'w-0',
      cell: (p) => (
        <ActionMenu
          label={`Actions for ${p.receiptNo}`}
          actions={[
            { label: 'Refund or reverse', icon: <RotateCcw />, danger: true, onSelect: () => setRefunding(p), hidden: !can('payments.refund') || p.status === 'REFUNDED' || p.status === 'REVERSED' },
          ]}
        />
      ),
    },
  ];
  return (
    <>
      <DataTable caption="Payments" columns={columns} rows={payments.data.items} rowKey={(p) => p.id} />
      {refunding && <RefundDialog open onOpenChange={(o) => !o && setRefunding(null)} payment={refunding} />}
    </>
  );
}

function ProfileTab({ member }: { member: MemberDetailDto }) {
  const { session } = useApp();
  const branch = session.branches.find((b) => b.id === member.homeBranchId)?.name ?? '—';
  const rows: [string, React.ReactNode][] = [
    ['Mobile', member.phone],
    ['Email', member.email ?? '—'],
    ['Date of birth', formatDate(member.dateOfBirth)],
    ['Gender', member.gender ? titleCase(member.gender) : '—'],
    ['Address', member.address || '—'],
    ['Emergency contact', [member.emergencyContactName, member.emergencyContactPhone].filter(Boolean).join(' · ') || '—'],
    ['Home branch', branch],
    ['Registered', formatDate(member.joinedOn)],
    ['Notes', member.notes || '—'],
  ];
  return (
    <dl className="grid gap-x-8 gap-y-4 p-5 sm:grid-cols-2">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt className="text-xs font-medium tracking-wide text-ink-muted uppercase">{k}</dt>
          <dd className="mt-0.5 text-sm break-words text-ink">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function MemberPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { can, session } = useApp();
  const router = useRouter();
  const member = useMember(id);
  const [renewing, setRenewing] = useState(false);
  const [editing, setEditing] = useState(false);
  const [messaging, setMessaging] = useState(false);
  const [stateAction, setStateAction] = useState<'suspend' | 'unsuspend' | 'archive' | 'restore' | null>(null);
  const currency = session.tenant?.currency ?? 'INR';

  if (member.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  if (member.isError) {
    return (
      <Card>
        <ErrorState message={errorMessage(member.error)} onRetry={() => void member.refetch()} />
      </Card>
    );
  }
  const m = member.data;
  const live = m.subscriptions.filter((s) => s.state === 'ACTIVE');
  const hasHistory = live.length > 0;
  // Renewals default to the plan of the membership that ends last.
  const lastPlanId = live.reduce<(typeof live)[number] | undefined>(
    (best, s) => (!best || s.effectiveEndDate > best.effectiveEndDate ? s : best),
    undefined,
  )?.planId;

  return (
    <>
      <Link href="/members" className="mb-3 inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden /> Members
      </Link>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-ink">{m.fullName}</h1>
            <MemberStatusBadge status={m.status} />
            {m.archived && <Badge>Archived</Badge>}
          </div>
          <p className="mt-1 text-sm text-ink-muted tabular-nums">
            {m.memberCode} · {m.phone}
            {m.totalDue !== '0.00' && <span className="font-medium text-warn-700"> · {money(m.totalDue, currency)} due</span>}
          </p>
          {m.suspended && m.suspendedReason && <p className="mt-1 text-sm text-danger-700">Suspended: {m.suspendedReason}</p>}
          {can('trainers.read') && <MemberTrainerLine memberId={m.id} />}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {can('attendance.mark') && !m.archived && <MemberCheckInButton member={m} />}
          {can('members.write') && !m.archived && (
            <Button variant="secondary" onClick={() => setEditing(true)}>
              <Pencil /> Edit
            </Button>
          )}
          {can('subscriptions.sell') && !m.archived && !m.suspended && (
            <Button onClick={() => setRenewing(true)}>
              {hasHistory ? <RotateCcw /> : <IndianRupee />} {hasHistory ? 'Renew' : 'Sell membership'}
            </Button>
          )}
          <ActionMenu
            label="More member actions"
            actions={[
              { label: 'Check-in card', icon: <IdCard />, onSelect: () => router.push(`/members/${m.id}/card`), hidden: !can('members.write') || m.archived },
              { label: 'Send message', icon: <MessageSquarePlus />, onSelect: () => setMessaging(true), hidden: !can('notifications.send') || m.archived },
              { label: 'Suspend', icon: <Ban />, danger: true, onSelect: () => setStateAction('suspend'), hidden: !can('members.archive') || m.suspended || m.archived },
              { label: 'Lift suspension', icon: <ShieldCheck />, onSelect: () => setStateAction('unsuspend'), hidden: !can('members.archive') || !m.suspended },
              { label: 'Archive', icon: <Archive />, danger: true, onSelect: () => setStateAction('archive'), hidden: !can('members.archive') || m.archived },
              { label: 'Restore', icon: <ArchiveRestore />, onSelect: () => setStateAction('restore'), hidden: !can('members.archive') || !m.archived },
            ]}
          />
        </div>
      </div>

      <div className="space-y-6">
        <CurrentMembership member={m} currency={currency} />
        <AppAccessCard member={m} />
        <Card>
          <Tabs.Root defaultValue="memberships">
            <Tabs.List className="flex gap-1 overflow-x-auto border-b border-line px-3" aria-label="Member sections">
              {[
                ['memberships', 'Memberships'],
                ...(can('payments.read') ? [['payments', 'Payments']] : []),
                ...(can('attendance.read') ? [['attendance', 'Attendance']] : []),
                ...(can('notifications.read') ? [['messages', 'Messages']] : []),
                ['profile', 'Profile'],
              ].map(([value, label]) => (
                <Tabs.Trigger
                  key={value}
                  value={value!}
                  className="border-b-2 border-transparent px-3 py-3 text-sm font-medium text-ink-muted hover:text-ink data-[state=active]:border-brand-600 data-[state=active]:text-ink"
                >
                  {label}
                </Tabs.Trigger>
              ))}
            </Tabs.List>
            <Tabs.Content value="memberships">
              <MembershipsTab member={m} currency={currency} />
            </Tabs.Content>
            {can('payments.read') && (
              <Tabs.Content value="payments">
                <PaymentsTab memberId={m.id} currency={currency} />
              </Tabs.Content>
            )}
            {can('attendance.read') && (
              <Tabs.Content value="attendance">
                <MemberAttendanceTab memberId={m.id} />
              </Tabs.Content>
            )}
            {can('notifications.read') && (
              <Tabs.Content value="messages">
                <MemberMessagesTab member={m} />
              </Tabs.Content>
            )}
            <Tabs.Content value="profile">
              <ProfileTab member={m} />
            </Tabs.Content>
          </Tabs.Root>
        </Card>
      </div>

      <RenewDialog
        open={renewing}
        onOpenChange={setRenewing}
        defaultPlanId={lastPlanId}
        member={{ id: m.id, fullName: m.fullName, homeBranchId: m.homeBranchId, nextRenewalStart: m.nextRenewalStart, hasHistory }}
      />
      <EditMemberDialog member={m} open={editing} onOpenChange={setEditing} />
      {messaging && (
        <SendMessageDialog open onOpenChange={setMessaging} recipients={{ memberIds: [m.id] }} recipientLabel={`${m.fullName} (${m.memberCode})`} />
      )}
      <MemberStateDialog member={m} action={stateAction} onClose={() => setStateAction(null)} />
    </>
  );
}
