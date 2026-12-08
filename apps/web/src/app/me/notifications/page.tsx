'use client';

import { useQueryClient } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Card, EmptyState, ErrorState, LoadingRows } from '@/components/ui/primitives';
import { api, errorMessage } from '@/lib/api';
import { formatDateTimeShort } from '@/lib/format';
import { pk, useMyNotifications } from '@/lib/portal-queries';
import { cn } from '@/lib/utils';

export default function NotificationsPage() {
  const qc = useQueryClient();
  const q = useMyNotifications();
  const marked = useRef(false);

  // Opening the inbox reads it. The dots stay for this visit so new items are still visible.
  const unread = q.data?.unread ?? 0;
  useEffect(() => {
    if (!unread || marked.current) return;
    marked.current = true;
    void api
      .post('/me/notifications/read', {})
      .then(() => qc.invalidateQueries({ queryKey: pk.home }))
      .catch(() => {
        marked.current = false;
      });
  }, [unread, qc]);

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold tracking-tight text-ink">Notifications</h1>
      <Card>
        {q.isPending ? (
          <LoadingRows rows={3} />
        ) : q.isError ? (
          <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
        ) : q.data.items.length === 0 ? (
          <EmptyState
            icon={Bell}
            title="Nothing yet"
            description="Messages from your gym show here: renewals, replies to your questions and reminders."
          />
        ) : (
          <ul className="divide-y divide-line">
            {q.data.items.map((n) => (
              <li key={n.id} className="flex gap-3 px-5 py-4">
                <span
                  className={cn('mt-1.5 size-2 shrink-0 rounded-full', n.read ? 'bg-transparent' : 'bg-brand-600')}
                  aria-label={n.read ? undefined : 'New'}
                />
                <div className="min-w-0 text-sm">
                  <p className="font-medium text-ink">{n.title}</p>
                  <p className="mt-0.5 break-words whitespace-pre-wrap text-ink-muted">{n.body}</p>
                  <p className="mt-1 text-xs text-ink-faint">{formatDateTimeShort(n.createdAt)}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
