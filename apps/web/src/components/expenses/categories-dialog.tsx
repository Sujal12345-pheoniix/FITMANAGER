'use client';

import type { ExpenseCategoryDto } from '@fitmanager/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Lock, Pencil, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { FormError, Input } from '@/components/ui/form';
import { Badge, LoadingRows } from '@/components/ui/primitives';
import { api, errorMessage } from '@/lib/api';
import { invalidateExpenses, ok, useExpenseCategories } from '@/lib/operations-queries';

function CategoryRow({ c }: { c: ExpenseCategoryDto }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(c.name);
  const [busy, setBusy] = useState(false);

  async function patch(body: { name?: string; isActive?: boolean }) {
    setBusy(true);
    try {
      const r = await api.patch<{ items: ExpenseCategoryDto[] }>(`/expenses/categories/${c.id}`, body);
      qc.setQueryData(ok.expenseCategories, r.items);
      await invalidateExpenses(qc);
      setEditing(false);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="flex items-center gap-3 px-3 py-2 text-sm">
      {editing ? (
        <form
          className="flex flex-1 items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void patch({ name: name.trim() });
          }}
        >
          <Input aria-label="Category name" className="h-8" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} autoFocus />
          <Button type="submit" variant="ghost" size="icon" className="size-8" aria-label="Save name" loading={busy} disabled={!name.trim()}>
            {!busy && <Check />}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label="Cancel"
            onClick={() => {
              setName(c.name);
              setEditing(false);
            }}
          >
            <X />
          </Button>
        </form>
      ) : (
        <>
          <span className={c.isActive ? 'flex-1 text-ink' : 'flex-1 text-ink-muted line-through'}>{c.name}</span>
          <span className="text-xs text-ink-muted tabular-nums">{c.expenseCount} {c.expenseCount === 1 ? 'expense' : 'expenses'}</span>
          {c.systemKey ? (
            <Badge>
              <Lock className="size-3" aria-hidden /> Built in
            </Badge>
          ) : (
            <>
              <Button variant="ghost" size="icon" className="size-8" aria-label={`Rename ${c.name}`} onClick={() => setEditing(true)}>
                <Pencil />
              </Button>
              <Button variant="ghost" size="sm" loading={busy} onClick={() => void patch({ isActive: !c.isActive })}>
                {c.isActive ? 'Hide' : 'Show'}
              </Button>
            </>
          )}
        </>
      )}
    </li>
  );
}

/** Add, rename and hide expense categories. Hidden ones keep their expenses but can't be chosen. */
export function CategoriesDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const categories = useExpenseCategories();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Expense categories" description="Hidden categories keep their history but can’t be picked." footer={<Button onClick={onClose}>Done</Button>}>
      <div className="space-y-4">
        <form
          className="flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            try {
              const r = await api.post<{ items: ExpenseCategoryDto[] }>('/expenses/categories', { name: name.trim() });
              qc.setQueryData(ok.expenseCategories, r.items);
              setName('');
            } catch (err) {
              setError(errorMessage(err));
            } finally {
              setBusy(false);
            }
          }}
        >
          <Input aria-label="New category" placeholder="New category, e.g. Water" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" variant="secondary" loading={busy} disabled={!name.trim()}>
            <Plus /> Add
          </Button>
        </form>
        <FormError message={error} />
        {categories.isPending ? (
          <LoadingRows rows={4} />
        ) : (
          <ul className="divide-y divide-line rounded-lg border border-line">
            {(categories.data ?? []).map((c) => (
              <CategoryRow key={c.id} c={c} />
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
