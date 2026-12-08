'use client';

import {
  type RenewalRequestDto,
  type RenewalRequestStatus,
  SUPPORT_CATEGORY_LABELS,
  type SupportStatus,
  type SupportTicketDetailDto,
  type SupportTicketDto,
} from '@fitmanager/shared';
import * as Tabs from '@radix-ui/react-tabs';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarClock, LifeBuoy } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { RenewDialog } from '@/components/billing/dialogs';
import { Conversation, SupportStatusBadge } from '@/components/portal/conversation';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, FormError, Select, Textarea } from '@/components/ui/form';
import { Badge, Card, EmptyState, ErrorState, LoadingRows, NoAccess, PageHeader } from '@/components/ui/primitives';
import { DataTable, type Column } from '@/components/ui/table';
import { api, errorMessage, newIdempotencyKey } from '@/lib/api';
import { useMember } from '@/lib/billing-queries';
import { formatDateTimeShort, money, type Tone } from '@/lib/format';
import { invalidateRequests, rk, useRenewalQueue, useRequestsSummary, useStaffTicket, useSupportQueue } from '@/lib/portal-queries';
import { useApp } from '@/lib/session';

const RENEWAL_STATUS: Record<RenewalRequestStatus, { label: string; tone: Tone }> = {
  OPEN: { label: 'Waiting', tone: 'info' },
  COMPLETED: { label: 'Renewed', tone: 'success' },
  DECLINED: { label: 'Declined', tone: 'danger' },
  CANCELLED: { label: 'Cancelled by member', tone: 'neutral' },
};

// ------------------------------------------------------------------------------ renewals

/** Loads the member, then opens the usual sale dialog with the requested plan. The sale closes the request. */
function SellForRequest({ request, onClose }: { request: RenewalRequestDto; onClose: () => void }) {
  const qc = useQueryClient();
  const member = useMember(request.member.id);
  const failed = member.isError ? errorMessage(member.error) : null;
  useEffect(() => {
    if (failed) {
      toast.error(failed);
      onClose();
    }
  }, [failed, onClose]);
  if (!member.data) return null;
  const m = member.data;
  return (
    <RenewDialog
      open
      onOpenChange={(o) => !o && onClose()}
      defaultPlanId={request.plan.id}
      renewalRequestId={request.id}
      onSold={() => void invalidateRequests(qc)}
      member={{
        id: m.id,
        fullName: m.fullName,
        homeBranchId: m.homeBranchId,
        nextRenewalStart: m.nextRenewalStart,
        hasHistory: m.subscriptions.some((s) => s.state === 'ACTIVE'),
      }}
    />
  );
}

function DeclineDialog({ request, onClose }: { request: RenewalRequestDto; onClose: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [key] = useState(newIdempotencyKey);
  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/requests/renewals/${request.id}/decline`, { reason }, { idempotencyKey: key });
      await invalidateRequests(qc);
      toast.success('Request declined. The member has been told.');
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !busy && onClose()}
      title="Decline renewal request"
      description={`${request.member.fullName} · ${request.plan.name}`}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="danger" type="submit" form="decline-renewal" loading={busy}>
            Decline
          </Button>
        </>
      }
    >
      <form
        id="decline-renewal"
        noValidate
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <FormError message={error} />
        <Field label="Reason (the member sees this)" required>
          {(f) => <Textarea {...f} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} className="min-h-20" />}
        </Field>
      </form>
    </Dialog>
  );
}

function RenewalsTab() {
  const { can, session } = useApp();
  const [status, setStatus] = useState<RenewalRequestStatus>('OPEN');
  const q = useRenewalQueue(status);
  const [selling, setSelling] = useState<RenewalRequestDto | null>(null);
  const [declining, setDeclining] = useState<RenewalRequestDto | null>(null);
  const currency = session.tenant?.currency ?? 'INR';

  const columns: Column<RenewalRequestDto>[] = [
    {
      key: 'member',
      header: 'Member',
      cell: (r) => (
        <Link href={`/members/${r.member.id}`} className="font-medium text-ink hover:text-brand-700">
          {r.member.fullName}
          <span className="block text-xs font-normal text-ink-muted tabular-nums">{r.member.memberCode}</span>
        </Link>
      ),
    },
    {
      key: 'plan',
      header: 'Plan asked for',
      cell: (r) => (
        <>
          <span className="text-ink">{r.plan.name}</span>
          <span className="block text-xs text-ink-muted tabular-nums">{money(r.plan.price, currency)} list price</span>
        </>
      ),
    },
    {
      key: 'note',
      header: 'Note',
      hideBelow: 'md',
      cell: (r) => <span className="line-clamp-2 max-w-xs text-ink-muted">{r.responseNote || r.note || '—'}</span>,
    },
    { key: 'sent', header: 'Sent', hideBelow: 'sm', cell: (r) => <span className="whitespace-nowrap text-ink-muted">{formatDateTimeShort(r.createdAt)}</span> },
    status === 'OPEN'
      ? {
          key: 'actions',
          header: '',
          className: 'text-right',
          cell: (r) =>
            can('subscriptions.sell') ? (
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="secondary" onClick={() => setDeclining(r)}>
                  Decline
                </Button>
                <Button size="sm" onClick={() => setSelling(r)}>
                  Sell membership
                </Button>
              </div>
            ) : null,
        }
      : {
          key: 'handled',
          header: 'Handled',
          cell: (r) => (
            <>
              <Badge tone={RENEWAL_STATUS[r.status].tone}>{RENEWAL_STATUS[r.status].label}</Badge>
              <span className="block text-xs text-ink-muted">
                {[r.handledBy, r.handledAt && formatDateTimeShort(r.handledAt)].filter(Boolean).join(' · ')}
              </span>
            </>
          ),
        },
  ];

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
        <p className="text-sm text-ink-muted">
          Members ask to renew in the app. Sell the membership as usual: the sale closes the request and tells the member.
        </p>
        <label className="flex items-center gap-2 text-sm">
          <span className="text-ink-muted">Show</span>
          <Select value={status} onChange={(e) => setStatus(e.target.value as RenewalRequestStatus)} className="h-9 w-auto">
            {(Object.keys(RENEWAL_STATUS) as RenewalRequestStatus[]).map((s) => (
              <option key={s} value={s}>
                {RENEWAL_STATUS[s].label}
              </option>
            ))}
          </Select>
        </label>
      </div>
      {q.isPending ? (
        <LoadingRows />
      ) : q.isError ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : q.data.length === 0 ? (
        <EmptyState icon={CalendarClock} title={status === 'OPEN' ? 'No renewal requests waiting' : 'Nothing here'} />
      ) : (
        <DataTable columns={columns} rows={q.data} rowKey={(r) => r.id} caption="Renewal requests" />
      )}
      {selling && <SellForRequest request={selling} onClose={() => setSelling(null)} />}
      {declining && <DeclineDialog request={declining} onClose={() => setDeclining(null)} />}
    </>
  );
}

// ------------------------------------------------------------------------------ support

function TicketDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const t = useStaffTicket(id);
  const [busy, setBusy] = useState(false);

  async function setStatus(status: SupportStatus) {
    setBusy(true);
    try {
      const next = await api.put<SupportTicketDetailDto>(`/requests/support/${id}/status`, { status });
      qc.setQueryData(rk.ticket(id), next);
      await invalidateRequests(qc);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={t.data?.subject ?? 'Support request'}
      description={t.data ? `${t.data.member.fullName} · ${t.data.member.memberCode}` : undefined}
      footer={
        t.data && (
          <>
            <Button variant="ghost" asChild>
              <Link href={`/members/${t.data.member.id}`}>Open member</Link>
            </Button>
            {t.data.status === 'OPEN' ? (
              <Button variant="secondary" loading={busy} onClick={() => void setStatus('RESOLVED')}>
                Mark resolved
              </Button>
            ) : (
              <Button variant="secondary" loading={busy} onClick={() => void setStatus('OPEN')}>
                Reopen
              </Button>
            )}
          </>
        )
      }
    >
      <div className="-mx-5 -my-4">
        {t.isPending ? (
          <LoadingRows rows={3} />
        ) : t.isError ? (
          <ErrorState message={errorMessage(t.error)} onRetry={() => void t.refetch()} />
        ) : (
          <Conversation
            ticket={t.data}
            side="staff"
            onReply={async (body, idempotencyKey) => {
              const next = await api.post<SupportTicketDetailDto>(`/requests/support/${id}/messages`, body, { idempotencyKey });
              qc.setQueryData(rk.ticket(id), next);
              await invalidateRequests(qc);
              toast.success(body.resolve ? 'Replied and resolved' : 'Reply sent');
            }}
          />
        )}
      </div>
    </Dialog>
  );
}

function SupportTab() {
  const [status, setStatus] = useState<SupportStatus | 'ALL'>('OPEN');
  const q = useSupportQueue(status);
  const [openId, setOpenId] = useState<string | null>(null);

  const columns: Column<SupportTicketDto>[] = [
    {
      key: 'subject',
      header: 'Request',
      cell: (t) => (
        <button onClick={() => setOpenId(t.id)} className="text-left">
          <span className="font-medium text-ink hover:text-brand-700">{t.subject}</span>
          <span className="block max-w-md truncate text-xs text-ink-muted">{t.preview}</span>
        </button>
      ),
    },
    {
      key: 'member',
      header: 'Member',
      hideBelow: 'sm',
      cell: (t) => (
        <>
          <span className="text-ink">{t.member.fullName}</span>
          <span className="block text-xs text-ink-muted tabular-nums">{t.member.memberCode}</span>
        </>
      ),
    },
    { key: 'category', header: 'About', hideBelow: 'lg', cell: (t) => <span className="text-ink-muted">{SUPPORT_CATEGORY_LABELS[t.category]}</span> },
    {
      key: 'status',
      header: 'Status',
      cell: (t) => <SupportStatusBadge status={t.status} awaitingReply={t.awaitingReply} side="staff" />,
    },
    { key: 'last', header: 'Last message', hideBelow: 'md', cell: (t) => <span className="whitespace-nowrap text-ink-muted">{formatDateTimeShort(t.lastMessageAt)}</span> },
  ];

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
        <p className="text-sm text-ink-muted">Questions and feedback from the member app. Replies reach the member’s app inbox.</p>
        <label className="flex items-center gap-2 text-sm">
          <span className="text-ink-muted">Show</span>
          <Select value={status} onChange={(e) => setStatus(e.target.value as SupportStatus | 'ALL')} className="h-9 w-auto">
            <option value="OPEN">Open</option>
            <option value="RESOLVED">Resolved</option>
            <option value="ALL">All</option>
          </Select>
        </label>
      </div>
      {q.isPending ? (
        <LoadingRows />
      ) : q.isError ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : q.data.length === 0 ? (
        <EmptyState icon={LifeBuoy} title={status === 'OPEN' ? 'No open requests' : 'Nothing here'} />
      ) : (
        <DataTable columns={columns} rows={q.data} rowKey={(t) => t.id} caption="Support requests" />
      )}
      {openId && <TicketDialog id={openId} onClose={() => setOpenId(null)} />}
    </>
  );
}

// ------------------------------------------------------------------------------ page

export default function RequestsPage() {
  const { can } = useApp();
  const canRenewals = can('subscriptions.read');
  const canSupport = can('support.manage');
  const summary = useRequestsSummary(canRenewals || canSupport);

  if (!canRenewals && !canSupport) return <NoAccess message="Member requests are handled by the front desk and managers." />;

  const tabs = [
    ...(canRenewals ? [{ value: 'renewals', label: 'Renewals', count: summary.data?.openRenewals ?? 0 }] : []),
    ...(canSupport ? [{ value: 'support', label: 'Support', count: summary.data?.awaitingSupport ?? 0 }] : []),
  ];

  return (
    <>
      <PageHeader title="Requests" description="What members asked for in the member app" />
      <Card>
        <Tabs.Root defaultValue={tabs[0]!.value}>
          <Tabs.List className="flex gap-1 border-b border-line px-3" aria-label="Request types">
            {tabs.map((t) => (
              <Tabs.Trigger
                key={t.value}
                value={t.value}
                className="flex items-center gap-2 border-b-2 border-transparent px-3 py-3 text-sm font-medium text-ink-muted hover:text-ink data-[state=active]:border-brand-600 data-[state=active]:text-ink"
              >
                {t.label}
                {t.count > 0 && <Badge tone="info">{t.count}</Badge>}
              </Tabs.Trigger>
            ))}
          </Tabs.List>
          {canRenewals && (
            <Tabs.Content value="renewals">
              <RenewalsTab />
            </Tabs.Content>
          )}
          {canSupport && (
            <Tabs.Content value="support">
              <SupportTab />
            </Tabs.Content>
          )}
        </Tabs.Root>
      </Card>
    </>
  );
}
