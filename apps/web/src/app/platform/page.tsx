'use client';

import { ShieldCheck } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { Logo } from '@/components/layout/logo';
import { Button } from '@/components/ui/button';
import { Card, Skeleton } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { homePath, useSessionQuery } from '@/lib/session';

/**
 * Landing page for platform administrators. The super-admin console (tenants, plans,
 * usage, health) is delivered in Phase 7; this page says so plainly.
 */
export default function PlatformPage() {
  const { data: session, isPending } = useSessionQuery();
  const router = useRouter();

  useEffect(() => {
    if (!isPending && !session) router.replace('/login');
    else if (session?.tenant) router.replace(homePath(session));
  }, [isPending, session, router]);

  if (!session || session.tenant) {
    return (
      <div className="grid min-h-dvh place-items-center">
        <Skeleton className="h-40 w-80" />
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-graphite-900 px-5 py-8">
      <div className="mx-auto max-w-xl">
        <Logo />
        <Card className="mt-10 p-8">
          <span className="grid size-11 place-items-center rounded-xl bg-brand-50 text-brand-700">
            <ShieldCheck className="size-5" aria-hidden />
          </span>
          <h1 className="mt-4 text-xl font-semibold">Platform administrator</h1>
          <p className="mt-1 text-sm text-ink-muted">
            Signed in as {session.user.name} ({session.user.email}).
          </p>
          <p className="mt-4 text-sm text-ink-muted">
            The platform console for managing gyms, subscription plans and system health is scheduled for Phase 7 of the
            roadmap. Platform accounts cannot access individual gyms’ data.
          </p>
          <Button
            variant="secondary"
            className="mt-6"
            onClick={async () => {
              await api.post('/auth/logout');
              window.location.assign('/login');
            }}
          >
            Sign out
          </Button>
        </Card>
      </div>
    </div>
  );
}
