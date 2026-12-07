'use client';

import * as M from '@radix-ui/react-dropdown-menu';
import { MoreHorizontal } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Button } from './button';

export interface MenuAction {
  label: string;
  onSelect: () => void;
  icon?: ReactNode;
  danger?: boolean;
  hidden?: boolean;
}

/** A "more actions" button with a list of actions. Hidden actions are left out. */
export function ActionMenu({ label, actions, trigger }: { label: string; actions: MenuAction[]; trigger?: ReactNode }) {
  const visible = actions.filter((a) => !a.hidden);
  if (visible.length === 0) return null;
  return (
    <M.Root>
      <M.Trigger asChild>
        {trigger ?? (
          <Button variant="ghost" size="icon" aria-label={label}>
            <MoreHorizontal />
          </Button>
        )}
      </M.Trigger>
      <M.Portal>
        <M.Content
          align="end"
          sideOffset={6}
          className="z-50 min-w-48 rounded-xl border border-line bg-surface p-1.5 shadow-[var(--shadow-pop)]"
        >
          {visible.map((a) => (
            <M.Item
              key={a.label}
              onSelect={a.onSelect}
              className={cn(
                'flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm outline-none [&_svg]:size-4',
                a.danger ? 'text-danger-700 data-[highlighted]:bg-danger-50' : 'text-ink data-[highlighted]:bg-subtle',
              )}
            >
              {a.icon}
              {a.label}
            </M.Item>
          ))}
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}
