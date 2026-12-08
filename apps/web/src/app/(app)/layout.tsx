'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { AppShell } from '@/components/layout/app-shell';
import { ErrorState, Skeleton } from '@/components/ui/primitives';
import { errorMessage } from '@/lib/api';
import { AppSessionProvider, useSessionQuery } from '@/lib/session';

function FullPageLoading() {
  return (
    <div className="grid min-h-dvh place-items-center" role="status" aria-label="Loading">
      <div className="w-64 space-y-3">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-3/4" />
      </div>
    </div>
  );
}

export default function SignedInLayout({ children }: { children: ReactNode }) {
  const { data: session, isPending, isError, error, refetch } = useSessionQuery();
  const router = useRouter();
  const pathname = usePathname();

  const needsLogin = !isPending && !isError && !session;
  const platformOnly = !!session && !session.tenant;
  // Members use the member app only.
  const isMember = session?.role === 'MEMBER';

  useEffect(() => {
    if (needsLogin) router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    else if (platformOnly) router.replace('/platform');
    else if (isMember) router.replace('/me');
  }, [needsLogin, platformOnly, isMember, pathname, router]);

  if (isError) {
    return (
      <div className="grid min-h-dvh place-items-center">
        <ErrorState message={errorMessage(error)} onRetry={() => void refetch()} />
      </div>
    );
  }
  if (isPending || !session || platformOnly || isMember) return <FullPageLoading />;

  return (
    <AppSessionProvider session={session}>
      <AppShell>{children}</AppShell>
    </AppSessionProvider>
  );
}
