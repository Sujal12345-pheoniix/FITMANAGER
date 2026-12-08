'use client';

import { SUPPORT_CATEGORY_LABELS, type SupportStatus, type SupportTicketDetailDto } from '@fitmanager/shared';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox, FormError, Textarea } from '@/components/ui/form';
import { Badge } from '@/components/ui/primitives';
import { errorMessage, newIdempotencyKey } from '@/lib/api';
import { formatDateTimeShort } from '@/lib/format';
import { cn } from '@/lib/utils';

/** `side` words an unanswered ticket for whoever is reading: the member waits, the gym needs to reply. */
export function SupportStatusBadge({
  status,
  awaitingReply,
  side = 'member',
}: {
  status: SupportStatus;
  awaitingReply?: boolean;
  side?: 'member' | 'staff';
}) {
  if (status === 'RESOLVED') return <Badge tone="success">Resolved</Badge>;
  if (awaitingReply) return <Badge tone="warning">{side === 'staff' ? 'Needs reply' : 'Waiting for the gym'}</Badge>;
  return <Badge tone="info">{side === 'staff' ? 'Waiting for member' : 'Answered'}</Badge>;
}

/**
 * A support conversation. `side` is whose screen this is: their own messages sit on the right.
 * `onReply` sends a message (staff may also resolve) with a key that is new for each message.
 */
export function Conversation({
  ticket,
  side,
  onReply,
}: {
  ticket: SupportTicketDetailDto;
  side: 'member' | 'staff';
  onReply: (body: { message: string; resolve: boolean }, idempotencyKey: string) => Promise<void>;
}) {
  const [message, setMessage] = useState('');
  const [resolve, setResolve] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [key, setKey] = useState(newIdempotencyKey);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [ticket.messages.length]);

  async function send() {
    const text = message.trim();
    if (!text) {
      setError('Write a message first');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onReply({ message: text, resolve }, key);
      setMessage('');
      setResolve(false);
      setKey(newIdempotencyKey());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const mine = (fromMember: boolean) => (side === 'member' ? fromMember : !fromMember);

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-5 py-3 text-sm">
        <span className="text-ink-muted">{SUPPORT_CATEGORY_LABELS[ticket.category]}</span>
        <span className="text-ink-faint">·</span>
        <SupportStatusBadge status={ticket.status} awaitingReply={ticket.awaitingReply} side={side} />
      </div>
      <ol className="space-y-3 px-5 py-4" aria-label="Messages">
        {ticket.messages.map((m) => (
          <li key={m.id} className={cn('flex', mine(m.fromMember) ? 'justify-end' : 'justify-start')}>
            <div
              className={cn(
                'max-w-[85%] rounded-2xl px-4 py-2.5 text-sm',
                mine(m.fromMember) ? 'rounded-br-md bg-brand-600 text-white' : 'rounded-bl-md bg-subtle text-ink',
              )}
            >
              <p className={cn('mb-0.5 text-xs', mine(m.fromMember) ? 'text-brand-100' : 'text-ink-muted')}>
                {m.authorName} · {formatDateTimeShort(m.createdAt)}
              </p>
              <p className="break-words whitespace-pre-wrap">{m.body}</p>
            </div>
          </li>
        ))}
        <div ref={end} />
      </ol>
      <form
        noValidate
        className="space-y-3 border-t border-line px-5 py-4"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <FormError message={error} />
        <label className="sr-only" htmlFor={`reply-${ticket.id}`}>
          Reply
        </label>
        <Textarea
          id={`reply-${ticket.id}`}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          maxLength={2000}
          placeholder={
            side === 'member' && ticket.status === 'RESOLVED' ? 'Write again to reopen this request' : 'Write a reply'
          }
          className="min-h-20"
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          {side === 'staff' ? (
            <Checkbox label="Mark as resolved" checked={resolve} onChange={(e) => setResolve(e.target.checked)} />
          ) : (
            <span />
          )}
          <Button type="submit" loading={busy}>
            Send
          </Button>
        </div>
      </form>
    </div>
  );
}
