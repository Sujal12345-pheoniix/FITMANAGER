'use client';

import { NOTIFICATION_CHANNELS, NOTIFICATION_STATUSES, type NotificationDto, type NotificationStatus } from '@fitmanager/shared';
import { Inbox, RotateCcw, Search } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { initialRange, RangePicker, type RangeValue } from '@/components/billing/range-picker';
import { canRetry, ChannelLabel, MessagesTabs, NotificationDetailDialog, NotificationStatusBadge, QueueBanner, useRetry } from '@/components/messaging/common';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/form';
import { Card, EmptyState, ErrorState, LoadingRows, NoAccess, PageHeader } from '@/components/ui/primitives';
import { DataTable, Pagination, type Column } from '@/components/ui/table';
import { errorMessage } from '@/lib/api';
import { formatDateTimeShort } from '@/lib/format';
import { CHANNEL_LABEL, NOTIFICATION_STATUS, useNotifications } from '@/lib/messaging-queries';
import { useApp } from '@/lib/session';
import { useDebounced } from '@/lib/use-debounced';

/** Summary tiles, in the order a message moves through. */
const TILES: { label: string; statuses: NotificationStatus[]; tone?: string }[] = [
  { label: 'Waiting / sending', statuses: ['PENDING', 'QUEUED'] },
  { label: 'Sent', statuses: ['SENT', 'DELIVERED', 'READ'], tone: 'text-brand-700' },
  { label: 'Simulated', statuses: ['SIMULATED'] },
  { label: 'Not sent', statuses: ['SKIPPED'], tone: 'text-warn-700' },
  { label: 'Failed', statuses: ['FAILED'], tone: 'text-danger-700' },
];

export default function MessagesPage() {
  const { can, session } = useApp();
  const today = session.tenant!.today;
  const [range, setRange] = useState<RangeValue>(() => initialRange('last30', today));
  const [status, setStatus] = useState('');
  const [channel, setChannel] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const q = useDebounced(search.trim());
  const { retry, busy } = useRetry();

  const list = useNotifications({ from: range.from, to: range.to, status, channel, q, page, pageSize: 25 }, can('notifications.read'));
  useEffect(() => setPage(1), [range, status, channel, q]);

  if (!can('notifications.read')) return <NoAccess message="Your role cannot view messages." />;

  const columns: Column<NotificationDto>[] = [
    {
      key: 'member',
      header: 'Member',
      cell: (n) => (
        <button type="button" onClick={() => setOpenId(n.id)} className="group block min-w-0 text-left">
          <p className="truncate text-ink group-hover:text-brand-700">{n.member?.fullName ?? '—'}</p>
          <p className="truncate text-xs text-ink-muted">{n.recipient || 'no address'}</p>
        </button>
      ),
    },
    {
      key: 'message',
      header: 'Message',
      cell: (n) => (
        <button type="button" onClick={() => setOpenId(n.id)} className="block max-w-72 min-w-0 text-left">
          <p className="truncate text-ink">{n.subject || n.body}</p>
          <p className="truncate text-xs text-ink-muted">{n.source.kind === 'rule' ? `Automation · ${n.source.name}` : n.source.name}</p>
        </button>
      ),
    },
    { key: 'channel', header: 'Channel', hideBelow: 'md', cell: (n) => <ChannelLabel channel={n.channel} /> },
    { key: 'when', header: 'Created', hideBelow: 'lg', cell: (n) => <span className="text-ink-muted">{formatDateTimeShort(n.createdAt)}</span> },
    {
      key: 'status',
      header: 'Status',
      cell: (n) => (
        <div className="max-w-56">
          <NotificationStatusBadge status={n.status} />
          {(n.skipReason || (n.status === 'FAILED' && n.lastError)) && (
            <p className="mt-0.5 truncate text-xs text-ink-muted" title={n.skipReason ?? n.lastError ?? ''}>
              {n.skipReason ?? n.lastError}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'actions',
      header: '',
      className: 'w-0',
      cell: (n) =>
        can('notifications.send') && canRetry(n) ? (
          <Button variant="ghost" size="sm" loading={busy === n.id} onClick={() => void retry(n.id)}>
            <RotateCcw /> <span className="hidden sm:inline">Retry</span>
          </Button>
        ) : null,
    },
  ];

  const summary = list.data?.summary;
  const count = (statuses: NotificationStatus[]) => (summary ? statuses.reduce((s, k) => s + (summary[k] ?? 0), 0) : null);

  return (
    <>
      <PageHeader title="Messages" description="Reminders, receipts and messages to members, and what happened to each." />
      <MessagesTabs />
      <QueueBanner />
      <Card className="mb-6">
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
          <RangePicker value={range} onChange={setRange} today={today} />
          <Select aria-label="Status" className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {NOTIFICATION_STATUSES.map((s) => (
              <option key={s} value={s}>
                {NOTIFICATION_STATUS[s].label}
              </option>
            ))}
          </Select>
          <Select aria-label="Channel" className="w-auto" value={channel} onChange={(e) => setChannel(e.target.value)}>
            <option value="">All channels</option>
            {NOTIFICATION_CHANNELS.map((c) => (
              <option key={c} value={c}>
                {CHANNEL_LABEL[c]}
              </option>
            ))}
          </Select>
          <label className="relative min-w-56 flex-1">
            <span className="sr-only">Search</span>
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" aria-hidden />
            <Input className="pl-9" placeholder="Member, email, phone or subject" value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
        </div>
        <div className="grid grid-cols-2 divide-line sm:grid-cols-5 sm:divide-x">
          {TILES.map((t) => (
            <div key={t.label} className="px-5 py-4">
              <p className="text-xs font-medium tracking-wide text-ink-muted uppercase">{t.label}</p>
              <p className={`mt-1 text-xl font-semibold tabular-nums ${t.tone ?? 'text-ink'}`}>{count(t.statuses) ?? '…'}</p>
            </div>
          ))}
        </div>
      </Card>
      <Card>
        {list.isPending ? (
          <LoadingRows rows={6} />
        ) : list.isError ? (
          <ErrorState message={errorMessage(list.error)} onRetry={() => void list.refetch()} />
        ) : list.data.items.length === 0 ? (
          <EmptyState
            icon={Inbox}
            title="No messages in this period"
            description="Turn on automations to send reminders and receipts, or send a message from a member’s page."
            action={
              can('notifications.manage') ? (
                <Button asChild variant="secondary">
                  <Link href="/messages/automations">Set up automations</Link>
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <DataTable caption="Messages" columns={columns} rows={list.data.items} rowKey={(n) => n.id} />
            <Pagination page={page} pageSize={25} total={list.data.total} onPage={setPage} />
          </>
        )}
      </Card>
      {openId && <NotificationDetailDialog id={openId} onClose={() => setOpenId(null)} />}
    </>
  );
}
