'use client';

import { ArrowLeft, Printer } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { use } from 'react';
import { ReceiptView } from '@/components/billing/receipt-view';
import { Button } from '@/components/ui/button';
import { Card, ErrorState, Skeleton } from '@/components/ui/primitives';
import { errorMessage } from '@/lib/api';
import { useReceipt } from '@/lib/billing-queries';

export default function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const receipt = useReceipt(id);

  if (receipt.isPending) return <Skeleton className="mx-auto h-[32rem] max-w-xl" />;
  if (receipt.isError) {
    return (
      <Card>
        <ErrorState message={errorMessage(receipt.error)} onRetry={() => void receipt.refetch()} />
      </Card>
    );
  }
  return (
    <div className="mx-auto max-w-xl">
      <div className="mb-4 flex items-center justify-between print:hidden">
        <button onClick={() => router.back()} className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink">
          <ArrowLeft className="size-4" aria-hidden /> Back
        </button>
        <Button onClick={() => window.print()}>
          <Printer /> Print / Save as PDF
        </Button>
      </div>
      <ReceiptView receipt={receipt.data} />
    </div>
  );
}
