'use client';

import { ArrowLeft, Printer } from 'lucide-react';
import Link from 'next/link';
import { use } from 'react';
import { ReceiptView } from '@/components/billing/receipt-view';
import { Button } from '@/components/ui/button';
import { Card, ErrorState, Skeleton } from '@/components/ui/primitives';
import { errorMessage } from '@/lib/api';
import { useMyReceipt } from '@/lib/portal-queries';

export default function MyReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const receipt = useMyReceipt(id);
  return (
    <div className="mx-auto max-w-xl">
      <div className="mb-4 flex items-center justify-between print:hidden">
        <Link href="/me/membership" className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink">
          <ArrowLeft className="size-4" aria-hidden /> Membership
        </Link>
        {receipt.data && (
          <Button variant="secondary" onClick={() => window.print()}>
            <Printer /> Print / Save as PDF
          </Button>
        )}
      </div>
      {receipt.isPending ? (
        <Skeleton className="h-[32rem] w-full" />
      ) : receipt.isError ? (
        <Card>
          <ErrorState message={errorMessage(receipt.error)} onRetry={() => void receipt.refetch()} />
        </Card>
      ) : (
        <ReceiptView receipt={receipt.data} forMember />
      )}
    </div>
  );
}
