'use client';

import type { SupportTicketDetailDto } from '@fitmanager/shared';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { use } from 'react';
import { Conversation } from '@/components/portal/conversation';
import { Card, CardHeader, ErrorState, LoadingRows } from '@/components/ui/primitives';
import { api, errorMessage } from '@/lib/api';
import { invalidateMe, pk, useMyTicket } from '@/lib/portal-queries';

export default function SupportTicketPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const qc = useQueryClient();
  const ticket = useMyTicket(id);

  return (
    <div className="space-y-4">
      <Link href="/me/support" className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden /> Help
      </Link>
      <Card>
        {ticket.isPending ? (
          <LoadingRows rows={3} />
        ) : ticket.isError ? (
          <ErrorState message={errorMessage(ticket.error)} onRetry={() => void ticket.refetch()} />
        ) : (
          <>
            <CardHeader title={ticket.data.subject} />
            <Conversation
              ticket={ticket.data}
              side="member"
              onReply={async ({ message }, idempotencyKey) => {
                const t = await api.post<SupportTicketDetailDto>(`/me/support/${id}/messages`, { message }, { idempotencyKey });
                qc.setQueryData(pk.ticket(id), t);
                await invalidateMe(qc);
              }}
            />
          </>
        )}
      </Card>
    </div>
  );
}
