import { CalendarClock, ShieldCheck, Users } from 'lucide-react';
import type { ReactNode } from 'react';
import { Logo } from '@/components/layout/logo';

const points = [
  { icon: Users, text: 'Members, memberships and renewals in one place' },
  { icon: CalendarClock, text: 'Expiry tracking calculated in your gym’s timezone' },
  { icon: ShieldCheck, text: 'Role-based access for owners, managers and front desk' },
];

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <section className="relative hidden overflow-hidden bg-graphite-900 p-10 lg:flex lg:flex-col">
        <div
          className="pointer-events-none absolute -top-40 -right-40 size-[28rem] rounded-full bg-brand-600/20 blur-3xl"
          aria-hidden
        />
        <Logo />
        <div className="relative mt-auto max-w-md">
          <h2 className="text-3xl leading-tight font-semibold tracking-tight text-white">
            Run your gym from one dashboard.
          </h2>
          <ul className="mt-8 space-y-4">
            {points.map(({ icon: Icon, text }) => (
              <li key={text} className="flex items-start gap-3 text-graphite-300">
                <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-md bg-brand-600/15 text-brand-500">
                  <Icon className="size-4" aria-hidden />
                </span>
                {text}
              </li>
            ))}
          </ul>
        </div>
        <p className="relative mt-12 text-xs text-graphite-400">© {new Date().getFullYear()} FitManager</p>
      </section>
      <section className="flex items-center justify-center px-5 py-10 sm:px-10">
        <div className="w-full max-w-sm">
          <div className="mb-8 lg:hidden">
            <Logo tone="dark" />
          </div>
          {children}
        </div>
      </section>
    </div>
  );
}
