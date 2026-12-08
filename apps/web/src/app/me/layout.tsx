'use client';

import { Bell, CreditCard, Home, LifeBuoy, QrCode, UserRound } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { ErrorState, Skeleton } from '@/components/ui/primitives';
import { errorMessage } from '@/lib/api';
import { useMemberHome } from '@/lib/portal-queries';
import { homePath, useSessionQuery } from '@/lib/session';
import { cn } from '@/lib/utils';

const TABS = [
  { href: '/me', label: 'Home', icon: Home },
  { href: '/me/card', label: 'Check in', icon: QrCode },
  { href: '/me/membership', label: 'Membership', icon: CreditCard },
  { href: '/me/support', label: 'Help', icon: LifeBuoy },
  { href: '/me/settings', label: 'Account', icon: UserRound },
] as const;

function isActive(pathname: string, href: string) {
  return href === '/me' ? pathname === '/me' : pathname === href || pathname.startsWith(`${href}/`);
}

/** Registers the service worker once: it shows push notifications and makes the app installable. */
function useServiceWorker() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      // Push is optional: the app works without it.
    });
  }, []);
}

function Loading() {
  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4" role="status" aria-label="Loading">
      <Skeleton className="h-8 w-40" />
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-24 w-full" />
    </div>
  );
}

function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const home = useMemberHome();
  const unread = home.data?.unreadNotifications ?? 0;
  const gymName = home.data?.gym.name;

  return (
    <div className="min-h-dvh bg-canvas pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-10">
      <header className="sticky top-0 z-30 border-b border-line bg-surface/95 backdrop-blur print:hidden">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between gap-3 px-4">
          <Link href="/me" className="flex min-w-0 items-center gap-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand-600 text-white" aria-hidden>
              <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
                <path d="M6 8v8M18 8v8M3 10v4M21 10v4M6 12h12" />
              </svg>
            </span>
            <span className="truncate font-semibold text-ink">{gymName ?? 'Member app'}</span>
          </Link>
          <nav className="hidden items-center gap-1 md:flex" aria-label="Member app">
            {TABS.map((t) => (
              <Link
                key={t.href}
                href={t.href}
                aria-current={isActive(pathname, t.href) ? 'page' : undefined}
                className={cn(
                  'rounded-lg px-3 py-1.5 text-sm font-medium transition-colors',
                  isActive(pathname, t.href) ? 'bg-brand-50 text-brand-800' : 'text-ink-muted hover:bg-subtle hover:text-ink',
                )}
              >
                {t.label}
              </Link>
            ))}
          </nav>
          <Link
            href="/me/notifications"
            className="relative grid size-10 shrink-0 place-items-center rounded-full text-ink-muted hover:bg-subtle hover:text-ink"
            aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
          >
            <Bell className="size-5" aria-hidden />
            {unread > 0 && (
              <span className="absolute top-1 right-1 grid min-w-[18px] place-items-center rounded-full bg-danger-600 px-1 text-[11px] leading-[18px] font-semibold text-white">
                {unread > 9 ? '9+' : unread}
              </span>
            )}
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-5">{children}</main>

      <nav
        className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden print:hidden"
        aria-label="Member app"
      >
        <ul className="grid grid-cols-5">
          {TABS.map((t) => {
            const active = isActive(pathname, t.href);
            return (
              <li key={t.href}>
                <Link
                  href={t.href}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-medium',
                    active ? 'text-brand-700' : 'text-ink-muted',
                  )}
                >
                  <t.icon className={cn('size-[22px]', active && 'text-brand-600')} aria-hidden />
                  {t.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}

export default function MemberLayout({ children }: { children: ReactNode }) {
  const { data: session, isPending, isError, error, refetch } = useSessionQuery();
  const router = useRouter();
  const pathname = usePathname();
  useServiceWorker();

  const needsLogin = !isPending && !isError && !session;
  const notMember = !!session && session.role !== 'MEMBER';

  useEffect(() => {
    if (needsLogin) router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    else if (notMember && session) router.replace(homePath(session));
  }, [needsLogin, notMember, session, pathname, router]);

  if (isError) {
    return (
      <div className="grid min-h-dvh place-items-center">
        <ErrorState message={errorMessage(error)} onRetry={() => void refetch()} />
      </div>
    );
  }
  if (isPending || !session || notMember) return <Loading />;
  return <Shell>{children}</Shell>;
}
