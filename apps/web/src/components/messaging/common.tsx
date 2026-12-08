'use client';

import type { NotificationChannel, NotificationDto, NotificationStatus } from '@fitmanager/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Mail, MessageCircle, MessageSquareText, RotateCcw, Smartphone } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Badge, ErrorState, LoadingRows } from '@/components/ui/primitives';
import { api, errorMessage } from '@/lib/api';
import { formatDateTimeShort } from '@/lib/format';
import { CATEGORY_LABEL, CHANNEL_LABEL, invalidateMessaging, NOTIFICATION_STATUS, useMessagingSettings, useNotification } from '@/lib/messaging-queries';
import { useApp } from '@/lib/session';
import { cn } from '@/lib/utils';

export function NotificationStatusBadge({ status }: { status: NotificationStatus }) {
  const s = NOTIFICATION_STATUS[status];
  return (
    <span title={s.help}>
      <Badge tone={s.tone}>{s.label}</Badge>
    </span>
  );
}

const CHANNEL_ICON = { EMAIL: Mail, SMS: MessageSquareText, WHATSAPP: MessageCircle, APP: Smartphone } as const;

export function ChannelLabel({ channel, className }: { channel: NotificationChannel; className?: string }) {
  const Icon = CHANNEL_ICON[channel];
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap', className)}>
      <Icon className="size-4 text-ink-muted" aria-hidden />
      {CHANNEL_LABEL[channel]}
    </span>
  );
}

const TABS = [
  { href: '/messages', label: 'Delivery log' },
  { href: '/messages/templates', label: 'Templates' },
  { href: '/messages/automations', label: 'Automations' },
  { href: '/messages/settings', label: 'Channels & settings' },
];

export function MessagesTabs() {
  const pathname = usePathname();
  return (
    <nav className="mb-6 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-line" aria-label="Messages sections">
      {TABS.map((t) => {
        const active = pathname === t.href;
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              '-mb-px border-b-2 px-3 py-2.5 text-sm font-medium whitespace-nowrap transition-colors',
              active ? 'border-brand-600 text-brand-700' : 'border-transparent text-ink-muted hover:text-ink',
            )}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** Retry is offered for failures, and for messages skipped only because the channel was not set up. */
export function canRetry(n: Pick<NotificationDto, 'status' | 'skipReason'>): boolean {
  return n.status === 'FAILED' || (n.status === 'SKIPPED' && !!n.skipReason?.endsWith('is not set up for this gym yet'));
}

export function useRetry() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  async function retry(id: string) {
    setBusy(id);
    try {
      const res = await api.post<{ queued: boolean }>(`/messaging/notifications/${id}/retry`);
      toast.success(res.queued ? 'Queued to send again' : 'Marked to send again. It goes out when the background worker is running.');
      await invalidateMessaging(qc);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }
  return { retry, busy };
}

export function NotificationDetailDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { can } = useApp();
  const q = useNotification(id);
  const { retry, busy } = useRetry();
  const n = q.data;
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Message details"
      size="lg"
      footer={
        n && can('notifications.send') && canRetry(n) ? (
          <Button loading={busy === n.id} onClick={() => void retry(n.id)}>
            <RotateCcw /> Send again
          </Button>
        ) : undefined
      }
    >
      {q.isPending ? (
        <LoadingRows rows={4} />
      ) : q.isError ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : (
        n && (
          <div className="space-y-5 text-sm">
            <dl className="grid grid-cols-[8rem_1fr] gap-x-4 gap-y-2">
              <dt className="text-ink-muted">Status</dt>
              <dd className="flex flex-wrap items-center gap-2">
                <NotificationStatusBadge status={n.status} />
                <span className="text-ink-muted">{NOTIFICATION_STATUS[n.status].help}</span>
              </dd>
              {(n.skipReason || n.lastError) && (
                <>
                  <dt className="text-ink-muted">Reason</dt>
                  <dd className="text-danger-700">{n.skipReason ?? n.lastError}</dd>
                </>
              )}
              <dt className="text-ink-muted">To</dt>
              <dd>
                {n.member ? (
                  <Link href={`/members/${n.member.id}`} className="text-brand-700 hover:underline">
                    {n.member.fullName}
                  </Link>
                ) : (
                  '—'
                )}{' '}
                <span className="text-ink-muted">· {n.recipient || 'no address'}</span>
              </dd>
              <dt className="text-ink-muted">Channel</dt>
              <dd>
                <ChannelLabel channel={n.channel} /> <span className="text-ink-muted">· {CATEGORY_LABEL[n.category]}</span>
              </dd>
              <dt className="text-ink-muted">Source</dt>
              <dd>
                {n.source.kind === 'rule' ? `Automation: ${n.source.name}` : n.source.name}
                {n.triggeredBy && <span className="text-ink-muted"> · by {n.triggeredBy}</span>}
              </dd>
              {n.providerTemplate && (
                <>
                  <dt className="text-ink-muted">Provider template</dt>
                  <dd className="font-mono text-xs">{n.providerTemplate}</dd>
                </>
              )}
              {n.providerMessageId && (
                <>
                  <dt className="text-ink-muted">Provider ID</dt>
                  <dd className="font-mono text-xs break-all">
                    {n.provider} · {n.providerMessageId}
                  </dd>
                </>
              )}
            </dl>
            <div className="rounded-xl border border-line bg-canvas/60 p-4">
              {n.subject && <p className="mb-2 font-medium text-ink">{n.subject}</p>}
              <p className="whitespace-pre-wrap text-ink">{n.body}</p>
            </div>
            <div>
              <h3 className="mb-2 font-medium text-ink">History</h3>
              <ol className="space-y-2 border-l border-line pl-4">
                {n.events.map((e) => (
                  <li key={e.id} className="relative">
                    <span className="absolute top-1.5 -left-[1.31rem] size-2 rounded-full bg-line-strong" aria-hidden />
                    <div className="flex flex-wrap items-center gap-2">
                      <NotificationStatusBadge status={e.status} />
                      <span className="text-xs text-ink-muted">{formatDateTimeShort(e.createdAt)}</span>
                    </div>
                    {e.detail && <p className="mt-0.5 text-ink-muted">{e.detail}</p>}
                  </li>
                ))}
              </ol>
            </div>
          </div>
        )
      )}
    </Dialog>
  );
}

/** Tells staff when messages cannot go out yet, or are only simulated. */
export function QueueBanner() {
  const settings = useMessagingSettings();
  const s = settings.data;
  if (!s) return null;
  const simulated = s.channels.filter((c) => c.simulated).map((c) => CHANNEL_LABEL[c.channel]);
  return (
    <div className="mb-4 space-y-2">
      {!s.queueConnected && (
        <p role="status" className="rounded-lg border border-warn-600/25 bg-warn-50 px-3 py-2 text-sm text-warn-700">
          The message queue is not connected, so messages wait in the outbox. They go out once Redis and the background worker are running.
        </p>
      )}
      {simulated.length > 0 && (
        <p role="status" className="rounded-lg border border-info-700/15 bg-info-50 px-3 py-2 text-sm text-info-700">
          Development simulator on for {simulated.join(', ')}: those messages are recorded as “Simulated” and nothing is delivered.
        </p>
      )}
    </div>
  );
}
