'use client';

import type { AuditLogDto } from '@fitmanager/shared';
import { ScrollText, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Input } from '@/components/ui/form';
import { Card, EmptyState, ErrorState, LoadingRows, NoAccess, PageHeader } from '@/components/ui/primitives';
import { DataTable, Pagination, type Column } from '@/components/ui/table';
import { errorMessage } from '@/lib/api';
import { useAuditLogs } from '@/lib/queries';
import { useApp } from '@/lib/session';
import { formatDateTime } from '@/lib/utils';

const ACTION_LABELS: Record<string, string> = {
  'auth.login': 'Signed in',
  'auth.logout': 'Signed out',
  'auth.password_changed': 'Changed password',
  'auth.password_reset': 'Reset password',
  'branch.created': 'Added a branch',
  'branch.updated': 'Updated a branch',
  'staff.invited': 'Invited a team member',
  'staff.invite_resent': 'Resent an invitation',
  'staff.invite_accepted': 'Accepted an invitation',
  'staff.updated': 'Changed a team member',
  'tenant.settings_updated': 'Changed gym settings',
};

export default function AuditPage() {
  const { can, session } = useApp();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const logs = useAuditLogs(page, q);

  // Debounce the search box.
  useEffect(() => {
    const t = setTimeout(() => {
      setQ(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  if (!can('audit.read')) return <NoAccess message="Only owners and managers can view the audit log." />;

  const columns: Column<AuditLogDto>[] = [
    {
      key: 'at',
      header: 'When',
      hideBelow: 'sm',
      className: 'whitespace-nowrap',
      cell: (r) => <span className="text-ink-muted tabular-nums">{formatDateTime(r.at, session.tenant?.timezone)}</span>,
    },
    { key: 'actor', header: 'Who', cell: (r) => r.actorName ?? <span className="text-ink-muted">System</span> },
    {
      key: 'action',
      header: 'What',
      cell: (r) => (
        <div>
          <p className="text-ink">{ACTION_LABELS[r.action] ?? r.action}</p>
          <p className="font-mono text-xs text-ink-faint">{r.action}</p>
          <p className="mt-0.5 text-xs text-ink-muted sm:hidden">{formatDateTime(r.at, session.tenant?.timezone)}</p>
        </div>
      ),
    },
    { key: 'entity', header: 'Record', hideBelow: 'md', cell: (r) => <span className="text-ink-muted">{r.entityType}</span> },
  ];

  return (
    <>
      <PageHeader title="Audit log" description="Sensitive actions in your gym, newest first" />
      <Card>
        <div className="border-b border-line p-4">
          <label className="relative block max-w-sm">
            <span className="sr-only">Filter by action</span>
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-faint" aria-hidden />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter by action, e.g. staff"
              className="pl-9"
            />
          </label>
        </div>
        {logs.isPending ? (
          <LoadingRows rows={6} />
        ) : logs.isError ? (
          <ErrorState message={errorMessage(logs.error)} onRetry={() => void logs.refetch()} />
        ) : logs.data.items.length === 0 ? (
          <EmptyState icon={ScrollText} title={q ? 'No matching entries' : 'No activity yet'} />
        ) : (
          <>
            <DataTable caption="Audit log" columns={columns} rows={logs.data.items} rowKey={(r) => r.id} />
            <Pagination page={logs.data.page} pageSize={logs.data.pageSize} total={logs.data.total} onPage={setPage} />
          </>
        )}
      </Card>
    </>
  );
}
