'use client';

import type { MemberListItemDto, Paginated } from '@fitmanager/shared';
import { useQuery } from '@tanstack/react-query';
import { Search, X } from 'lucide-react';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/form';
import { api, qs } from '@/lib/api';
import { useDebounced } from '@/lib/use-debounced';
import { cn } from '@/lib/utils';

export interface PickedMember {
  id: string;
  fullName: string;
  memberCode: string;
}

/** Search-as-you-type member chooser (members.read). Archived members are left out. */
export function MemberPicker({
  value,
  onChange,
  invalid,
  describedBy,
}: {
  value: PickedMember | null;
  onChange: (m: PickedMember | null) => void;
  invalid?: boolean;
  describedBy?: string;
}) {
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  const q = useDebounced(text.trim(), 250);
  const listId = useId();
  const results = useQuery({
    queryKey: ['member-picker', q],
    queryFn: () => api.get<Paginated<MemberListItemDto>>(`/members${qs({ q, pageSize: 8 })}`).then((r) => r.items.filter((m) => !m.archived)),
    enabled: q.length >= 2 && !value,
  });

  if (value) {
    return (
      <div className="flex h-10 items-center justify-between gap-2 rounded-lg border border-line-strong bg-subtle px-3 text-sm">
        <span className="truncate">
          <span className="font-medium text-ink">{value.fullName}</span> <span className="text-ink-muted">· {value.memberCode}</span>
        </span>
        <Button variant="ghost" size="sm" className="-mr-2 h-7 px-2" onClick={() => onChange(null)} aria-label="Choose a different member">
          <X />
        </Button>
      </div>
    );
  }

  const items = results.data ?? [];
  const open = q.length >= 2;
  const pick = (m: MemberListItemDto) => {
    onChange({ id: m.id, fullName: m.fullName, memberCode: m.memberCode });
    setText('');
  };

  return (
    <div className="relative">
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" aria-hidden />
      <Input
        className="pl-9"
        placeholder="Search by name, phone or member ID"
        value={text}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        aria-activedescendant={open && items[active] ? `${listId}-${active}` : undefined}
        onChange={(e) => {
          setText(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (!open || items.length === 0) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((i) => Math.min(items.length - 1, i + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((i) => Math.max(0, i - 1));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            pick(items[active]!);
          }
        }}
        autoComplete="off"
      />
      {open && (
        <ul id={listId} role="listbox" className="absolute inset-x-0 top-full z-10 mt-1 max-h-64 overflow-y-auto rounded-lg border border-line bg-surface p-1 shadow-[var(--shadow-pop)]">
          {results.isPending ? (
            <li className="px-3 py-2 text-sm text-ink-muted">Searching…</li>
          ) : items.length === 0 ? (
            <li className="px-3 py-2 text-sm text-ink-muted">No member found</li>
          ) : (
            items.map((m, i) => (
              <li
                key={m.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                className={cn('cursor-pointer rounded-md px-3 py-2 text-sm', i === active ? 'bg-subtle' : '')}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(m);
                }}
              >
                <span className="font-medium text-ink">{m.fullName}</span>
                <span className="ml-1 text-ink-muted">· {m.memberCode}</span>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
