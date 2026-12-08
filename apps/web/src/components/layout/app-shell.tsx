'use client';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import * as Menu from '@radix-ui/react-dropdown-menu';
import { ChevronDown, KeyRound, LogOut, MapPin, Menu as MenuIcon, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { api, errorMessage } from '@/lib/api';
import { NAV } from '@/lib/nav';
import { useRequestsSummary } from '@/lib/portal-queries';
import { useApp } from '@/lib/session';
import { cn, initials, titleCase } from '@/lib/utils';
import { Logo } from './logo';

/** Open renewal requests plus support requests waiting for a reply. */
function RequestsBadge() {
  const { can } = useApp();
  const summary = useRequestsSummary(can('subscriptions.read') || can('support.manage'));
  const n = (summary.data?.openRenewals ?? 0) + (summary.data?.awaitingSupport ?? 0);
  if (!n) return null;
  return (
    <span className="rounded-full bg-brand-600 px-1.5 text-[11px] leading-[18px] font-semibold text-white" aria-label={`${n} waiting`}>
      {n > 99 ? '99+' : n}
    </span>
  );
}

function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const { can, session } = useApp();
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-16 items-center px-5">
        <Logo />
      </div>
      <div className="mx-3 mb-3 rounded-lg bg-graphite-800/70 px-3 py-2.5">
        <p className="truncate text-sm font-medium text-white">{session.tenant?.name}</p>
        <p className="text-xs text-graphite-400">{session.role ? titleCase(session.role) : ''}</p>
      </div>
      <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-2" aria-label="Main">
        {NAV.map((group) => {
          const items = group.items.filter(
            (i) => (!i.permission || can(i.permission)) && (!i.anyPermission || i.anyPermission.some((p) => can(p))),
          );
          if (!items.length) return null;
          return (
            <div key={group.section}>
              <p className="px-3 pb-1.5 text-[11px] font-semibold tracking-wider text-graphite-400 uppercase">
                {group.section}
              </p>
              <ul className="space-y-0.5">
                {items.map((item) => {
                  const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        onClick={onNavigate}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                          'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                          active
                            ? 'bg-brand-600/15 text-brand-200'
                            : 'text-graphite-300 hover:bg-graphite-800 hover:text-white',
                        )}
                      >
                        <item.icon className={cn('size-[18px]', active ? 'text-brand-500' : 'text-graphite-400')} aria-hidden />
                        <span className="flex-1">{item.label}</span>
                        {item.badge === 'requests' && <RequestsBadge />}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>
    </div>
  );
}

function BranchSelector() {
  const { session, branchId, setBranchId } = useApp();
  if (!session.branches.length) return null;
  const allowAll = session.role === 'OWNER' || session.branches.length > 1;
  return (
    <label className="relative flex items-center">
      <span className="sr-only">Branch</span>
      <MapPin className="pointer-events-none absolute left-2.5 size-4 text-ink-muted" aria-hidden />
      <select
        value={branchId}
        onChange={(e) => setBranchId(e.target.value)}
        className="h-9 max-w-[11rem] appearance-none truncate rounded-lg border border-line-strong bg-surface pr-8 pl-8 text-sm font-medium text-ink shadow-sm focus:border-brand-600 focus:outline-none sm:max-w-[16rem]"
      >
        {allowAll && <option value="all">All branches</option>}
        {session.branches.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2.5 size-4 text-ink-muted" aria-hidden />
    </label>
  );
}

function ProfileMenu() {
  const { session } = useApp();
  async function signOut() {
    try {
      await api.post('/auth/logout');
    } catch (err) {
      toast.error(errorMessage(err));
      return;
    }
    // Full page load: drops every cached query and in-memory state from this session.
    window.location.assign('/login');
  }

  return (
    <Menu.Root>
      <Menu.Trigger asChild>
        <button
          className="flex items-center gap-2 rounded-full py-1 pr-2 pl-1 transition-colors hover:bg-subtle"
          aria-label="Account menu"
        >
          <span className="grid size-8 place-items-center rounded-full bg-graphite-800 text-xs font-semibold text-white">
            {initials(session.user.name)}
          </span>
          <span className="hidden text-left md:block">
            <span className="block max-w-[10rem] truncate text-sm leading-tight font-medium text-ink">
              {session.user.name}
            </span>
          </span>
          <ChevronDown className="hidden size-4 text-ink-muted md:block" aria-hidden />
        </button>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          align="end"
          sideOffset={8}
          className="z-50 min-w-56 rounded-xl border border-line bg-surface p-1.5 shadow-[var(--shadow-pop)]"
        >
          <div className="px-2.5 py-2">
            <p className="truncate text-sm font-medium text-ink">{session.user.name}</p>
            <p className="truncate text-xs text-ink-muted">{session.user.email}</p>
          </div>
          <Menu.Separator className="my-1 h-px bg-line" />
          <Menu.Item asChild>
            <Link
              href="/account"
              className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm text-ink outline-none data-[highlighted]:bg-subtle"
            >
              <KeyRound className="size-4 text-ink-muted" aria-hidden /> Account & password
            </Link>
          </Menu.Item>
          <Menu.Item
            onSelect={signOut}
            className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm text-danger-700 outline-none data-[highlighted]:bg-danger-50"
          >
            <LogOut className="size-4" aria-hidden /> Sign out
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  return (
    <div className="min-h-dvh">
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-surface px-3 py-2 focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </a>

      <aside className="fixed inset-y-0 left-0 hidden w-64 bg-graphite-900 lg:block print:hidden">
        <SidebarNav />
      </aside>

      <DialogPrimitive.Root open={mobileOpen} onOpenChange={setMobileOpen}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-graphite-950/50 lg:hidden" />
          <DialogPrimitive.Content className="fixed inset-y-0 left-0 z-50 w-72 bg-graphite-900 shadow-xl focus:outline-none lg:hidden">
            <DialogPrimitive.Title className="sr-only">Navigation</DialogPrimitive.Title>
            <DialogPrimitive.Description className="sr-only">Main navigation</DialogPrimitive.Description>
            <DialogPrimitive.Close asChild>
              <button
                className="absolute top-4 right-3 grid size-9 place-items-center rounded-lg text-graphite-300 hover:bg-graphite-800"
                aria-label="Close navigation"
              >
                <X className="size-5" />
              </button>
            </DialogPrimitive.Close>
            <SidebarNav onNavigate={() => setMobileOpen(false)} />
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>

      <div className="lg:pl-64 print:pl-0">
        <header className="sticky top-0 z-30 flex h-16 print:hidden items-center gap-3 border-b border-line bg-surface/90 px-4 backdrop-blur sm:px-6">
          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden"
            aria-label="Open navigation"
            onClick={() => setMobileOpen(true)}
          >
            <MenuIcon />
          </Button>
          <div className="flex-1" />
          <BranchSelector />
          <ProfileMenu />
        </header>
        <main id="main" className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:py-8 print:max-w-none print:p-0">
          {children}
        </main>
      </div>
    </div>
  );
}
