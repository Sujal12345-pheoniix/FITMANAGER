'use client';

import { useEffect } from 'react';
import { ErrorState } from '@/components/ui/primitives';

export default function RouteError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div className="grid min-h-[60dvh] place-items-center">
      <ErrorState message="An unexpected error occurred on this page." onRetry={reset} />
    </div>
  );
}
