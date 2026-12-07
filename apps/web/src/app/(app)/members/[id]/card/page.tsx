'use client';

import type { MemberCardDto } from '@fitmanager/shared';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Printer, RefreshCcw, ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import { use, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, FormError, Textarea } from '@/components/ui/form';
import { Card, ErrorState, NoAccess, Skeleton } from '@/components/ui/primitives';
import { api, errorMessage } from '@/lib/api';
import { formatDateTimeShort } from '@/lib/format';
import { ok, useMemberCard } from '@/lib/operations-queries';
import { useApp } from '@/lib/session';

/** The QR as an image: the SVG never runs as markup inside the page. */
function qrSrc(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function ReissueDialog({ card, open, onOpenChange }: { card: MemberCardDto; open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title="Issue a new card?"
      description={`Card ${card.cardVersion} stops working immediately.`}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="danger"
            loading={busy}
            disabled={reason.trim().length < 3}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                const next = await api.post<MemberCardDto>(`/attendance/members/${card.memberId}/card/reissue`, { reason: reason.trim() });
                qc.setQueryData(ok.memberCard(card.memberId), next);
                toast.success(`Card ${next.cardVersion} issued. Print it and hand it to ${card.fullName}.`);
                setReason('');
                onOpenChange(false);
              } catch (err) {
                setError(errorMessage(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            Issue new card
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={error} />
        <p className="text-sm text-ink-muted">Do this when a card is lost or someone else may have a copy. The old card is refused at the desk.</p>
        <Field label="Reason" required hint="Recorded in the audit log.">
          {(p) => <Textarea {...p} className="min-h-20" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />}
        </Field>
      </div>
    </Dialog>
  );
}

export default function MemberCardPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { can } = useApp();
  const allowed = can('members.write');
  const card = useMemberCard(id, allowed);
  const [reissuing, setReissuing] = useState(false);

  if (!allowed) return <NoAccess message="Your role cannot print member cards." />;

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link href={`/members/${id}`} className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink">
          <ArrowLeft className="size-4" aria-hidden /> Back to member
        </Link>
        {card.data && (
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setReissuing(true)}>
              <RefreshCcw /> Issue new card
            </Button>
            <Button onClick={() => window.print()}>
              <Printer /> Print
            </Button>
          </div>
        )}
      </div>

      {card.isPending ? (
        <Skeleton className="h-72 w-full" />
      ) : card.isError ? (
        <Card>
          <ErrorState message={errorMessage(card.error)} onRetry={() => void card.refetch()} />
        </Card>
      ) : (
        <>
          <div className="mb-6 flex items-start gap-3 rounded-[var(--radius-card)] border border-warn-600/25 bg-warn-50 px-4 py-3 text-sm text-warn-700 print:hidden">
            <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <p>
              Anyone holding this card can check in as {card.data.fullName}. If it’s lost, issue a new card: the old one stops working at
              once.
            </p>
          </div>
          {/* Credit-card size when printed (85.6 × 54 mm). */}
          <article
            aria-label={`Check-in card for ${card.data.fullName}`}
            className="mx-auto flex w-full max-w-md items-center gap-5 rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)] print:h-[54mm] print:w-[85.6mm] print:max-w-none print:gap-[4mm] print:rounded-[3mm] print:p-[4mm] print:shadow-none"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold tracking-wide text-brand-700 uppercase print:text-[7pt]">{card.data.gymName}</p>
              <p className="mt-3 text-xl leading-tight font-semibold break-words text-ink print:mt-[2mm] print:text-[11pt]">{card.data.fullName}</p>
              <p className="mt-1 font-mono text-sm text-ink-muted print:text-[8pt]">{card.data.memberCode}</p>
              <p className="mt-4 text-xs text-ink-muted print:mt-[3mm] print:text-[6pt]">Show this card at the front desk to check in.</p>
              <p className="mt-1 text-[11px] text-ink-faint print:text-[5.5pt]">Card {card.data.cardVersion}</p>
            </div>
            <img src={qrSrc(card.data.qrSvg)} alt="Check-in QR code" className="size-36 shrink-0 print:size-[40mm]" />
          </article>
          <p className="mt-4 text-center text-sm text-ink-muted print:hidden">
            {card.data.issuedAt ? `Card ${card.data.cardVersion}, issued ${formatDateTimeShort(card.data.issuedAt)}.` : `Card ${card.data.cardVersion}.`}{' '}
            Print on card stock or laminate it.
          </p>
          <ReissueDialog card={card.data} open={reissuing} onOpenChange={setReissuing} />
        </>
      )}
    </div>
  );
}
