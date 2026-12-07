'use client';

import type { MemberCommunicationDto, MemberDetailDto, NotificationDto } from '@fitmanager/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Inbox } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Checkbox } from '@/components/ui/form';
import { EmptyState, ErrorState, LoadingRows } from '@/components/ui/primitives';
import { DataTable, Pagination, type Column } from '@/components/ui/table';
import { api, errorMessage } from '@/lib/api';
import { bk } from '@/lib/billing-queries';
import { formatDateTimeShort } from '@/lib/format';
import { useNotifications } from '@/lib/messaging-queries';
import { useApp } from '@/lib/session';
import { ChannelLabel, NotificationDetailDialog, NotificationStatusBadge } from './common';

const PREFS: { key: keyof MemberCommunicationDto; label: string; hint: string }[] = [
  { key: 'email', label: 'Email', hint: 'Reminders, receipts and notices by email' },
  { key: 'sms', label: 'SMS', hint: 'Reminders and notices by text message' },
  { key: 'whatsapp', label: 'WhatsApp', hint: 'Turned off automatically if the member replies STOP' },
  { key: 'marketing', label: 'Offers and promotions', hint: 'Only on the channels allowed above' },
];

function CommunicationPrefs({ member }: { member: MemberDetailDto }) {
  const { can } = useApp();
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const editable = can('members.write') && !member.archived;

  async function toggle(key: keyof MemberCommunicationDto, value: boolean) {
    setBusy(key);
    try {
      const next = await api.put<MemberCommunicationDto>(`/members/${member.id}/communication`, { ...member.communication, [key]: value });
      qc.setQueryData<MemberDetailDto>(bk.member(member.id), (m) => (m ? { ...m, communication: next } : m));
      toast.success('Preferences saved');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="border-b border-line p-5">
      <h3 className="mb-3 text-sm font-medium text-ink">Messages this member gets</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        {PREFS.map((p) => (
          <Checkbox
            key={p.key}
            label={p.label}
            hint={p.hint}
            checked={member.communication[p.key]}
            disabled={!editable || busy !== null}
            onChange={(e) => void toggle(p.key, e.target.checked)}
          />
        ))}
      </div>
      {!member.email && <p className="mt-3 text-[13px] text-warn-700">No email address saved, so email messages are skipped.</p>}
    </div>
  );
}

export function MemberMessagesTab({ member }: { member: MemberDetailDto }) {
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const list = useNotifications({ memberId: member.id, page, pageSize: 10 });

  const columns: Column<NotificationDto>[] = [
    {
      key: 'message',
      header: 'Message',
      cell: (n) => (
        <button type="button" onClick={() => setOpenId(n.id)} className="block max-w-80 min-w-0 text-left">
          <p className="truncate text-ink hover:text-brand-700">{n.subject || n.body}</p>
          <p className="truncate text-xs text-ink-muted">{n.source.kind === 'rule' ? `Automation · ${n.source.name}` : n.source.name}</p>
        </button>
      ),
    },
    { key: 'channel', header: 'Channel', hideBelow: 'sm', cell: (n) => <ChannelLabel channel={n.channel} /> },
    { key: 'when', header: 'Date', hideBelow: 'md', cell: (n) => <span className="text-ink-muted">{formatDateTimeShort(n.createdAt)}</span> },
    {
      key: 'status',
      header: 'Status',
      cell: (n) => (
        <div className="max-w-48">
          <NotificationStatusBadge status={n.status} />
          {n.skipReason && <p className="mt-0.5 truncate text-xs text-ink-muted" title={n.skipReason}>{n.skipReason}</p>}
        </div>
      ),
    },
  ];

  return (
    <>
      <CommunicationPrefs member={member} />
      {list.isPending ? (
        <LoadingRows rows={3} />
      ) : list.isError ? (
        <ErrorState message={errorMessage(list.error)} onRetry={() => void list.refetch()} />
      ) : list.data.items.length === 0 ? (
        <EmptyState icon={Inbox} title="No messages yet" description="Reminders, receipts and messages sent to this member appear here." />
      ) : (
        <>
          <DataTable caption="Messages to this member" columns={columns} rows={list.data.items} rowKey={(n) => n.id} />
          {list.data.total > 10 && <Pagination page={page} pageSize={10} total={list.data.total} onPage={setPage} />}
        </>
      )}
      {openId && <NotificationDetailDialog id={openId} onClose={() => setOpenId(null)} />}
    </>
  );
}
