'use client';

import {
  type ImportJobDto,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
  MEMBER_IMPORT_COLUMNS,
  MEMBER_IMPORT_SAMPLE,
  readMemberImport,
} from '@fitmanager/shared';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Download, FileUp, Upload } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, FormError, Select } from '@/components/ui/form';
import { Badge, Card, CardHeader, ErrorState, LoadingRows, NoAccess, PageHeader } from '@/components/ui/primitives';
import { api, errorMessage } from '@/lib/api';
import { formatDateTimeShort } from '@/lib/format';
import { mk, useImports } from '@/lib/messaging-queries';
import { useApp } from '@/lib/session';

const STATUS: Record<ImportJobDto['status'], { label: string; tone: 'neutral' | 'info' | 'success' | 'danger' }> = {
  QUEUED: { label: 'Waiting', tone: 'neutral' },
  RUNNING: { label: 'Importing', tone: 'info' },
  COMPLETED: { label: 'Done', tone: 'success' },
  FAILED: { label: 'Failed', tone: 'danger' },
};

function sampleHref() {
  return `data:text/csv;charset=utf-8,${encodeURIComponent(MEMBER_IMPORT_SAMPLE)}`;
}

function ReportDialog({ job, onClose }: { job: ImportJobDto; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Import report: ${job.fileName}`} size="lg">
      <div className="space-y-4 text-sm">
        <p>
          {job.createdRows} of {job.totalRows} members imported to {job.branch.name}. {job.skippedRows} row{job.skippedRows === 1 ? '' : 's'} skipped.
        </p>
        {job.error && <FormError message={job.error} />}
        {job.problems.length > 0 && (
          <div className="max-h-96 overflow-y-auto rounded-lg border border-line">
            <table className="w-full text-left">
              <thead className="sticky top-0 bg-canvas text-xs text-ink-muted uppercase">
                <tr>
                  <th className="px-3 py-2">Row</th>
                  <th className="px-3 py-2">Column</th>
                  <th className="px-3 py-2">Problem</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {job.problems.map((p, i) => (
                  <tr key={i}>
                    <td className="px-3 py-2 tabular-nums">{p.row}</td>
                    <td className="px-3 py-2">{p.field ?? '—'}</td>
                    <td className="px-3 py-2 text-ink-muted">{p.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {job.problems.length > 0 && <p className="text-ink-muted">Fix these rows in your spreadsheet and import them again. Members already imported are skipped by phone number.</p>}
      </div>
    </Dialog>
  );
}

export default function ImportMembersPage() {
  const { can, session, branchId } = useApp();
  const qc = useQueryClient();
  const imports = useImports(can('members.import'));
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [homeBranch, setHomeBranch] = useState(branchId !== 'all' ? branchId : (session.branches[0]?.id ?? ''));
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<ImportJobDto | null>(null);
  const today = session.tenant!.today;

  const check = useMemo(() => (file ? readMemberImport(file.text, today) : null), [file, today]);

  if (!can('members.import')) return <NoAccess message="Your role cannot import members." />;

  async function pick(f: File | undefined) {
    setFileError(null);
    setFile(null);
    if (!f) return;
    if (f.size > MAX_IMPORT_BYTES) {
      setFileError('The file is larger than 2 MB. Split it into smaller files.');
      return;
    }
    setFile({ name: f.name, text: await f.text() });
  }

  async function upload() {
    if (!file) return;
    setBusy(true);
    try {
      const job = await api.post<ImportJobDto>('/member-imports', { fileName: file.name, csv: file.text, branchId: homeBranch });
      toast.success(`Importing ${job.totalRows} rows. This page updates when it finishes.`);
      setFile(null);
      await qc.invalidateQueries({ queryKey: mk.imports });
    } catch (err) {
      setFileError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Import members"
        description="Add many members at once from a spreadsheet saved as CSV."
        actions={
          <Button variant="ghost" asChild>
            <Link href="/members">
              <ArrowLeft /> Members
            </Link>
          </Button>
        }
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <Card>
          <CardHeader title="Upload a file" description={`CSV, up to ${MAX_IMPORT_ROWS.toLocaleString('en-IN')} members and 2 MB.`} />
          <div className="space-y-4 p-5">
            <FormError message={fileError} />
            <Field label="Home branch for these members" required>
              {(p) => (
                <Select {...p} value={homeBranch} onChange={(e) => setHomeBranch(e.target.value)}>
                  {session.branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-line-strong px-6 py-10 text-center hover:border-brand-600">
              <FileUp className="size-6 text-ink-muted" aria-hidden />
              <span className="font-medium text-ink">{file ? file.name : 'Choose a CSV file'}</span>
              <span className="text-sm text-ink-muted">In Excel or Google Sheets: File → Download / Save as → CSV</span>
              <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => void pick(e.target.files?.[0])} />
            </label>

            {check && (
              <div className="space-y-2 rounded-xl border border-line bg-canvas/60 p-4 text-sm">
                {check.fileProblems.length > 0 ? (
                  <ul className="list-disc space-y-0.5 pl-5 text-danger-700">
                    {check.fileProblems.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                ) : (
                  <>
                    <p className="text-ink">
                      <strong>{check.members.length}</strong> of {check.totalRows} rows look ready.
                      {check.problems.length > 0 && <> {new Set(check.problems.map((p) => p.row)).size} will be skipped:</>}
                    </p>
                    {check.problems.length > 0 && (
                      <ul className="max-h-40 space-y-0.5 overflow-y-auto text-ink-muted">
                        {check.problems.slice(0, 50).map((p, i) => (
                          <li key={i}>
                            Row {p.row}
                            {p.field && <> · {p.field}</>}: {p.message}
                          </li>
                        ))}
                      </ul>
                    )}
                    {check.ignoredColumns.length > 0 && <p className="text-ink-muted">Ignored columns: {check.ignoredColumns.join(', ')}</p>}
                    <p className="text-ink-muted">Phone numbers already registered are checked during the import.</p>
                  </>
                )}
              </div>
            )}
          </div>
          <div className="flex justify-end border-t border-line bg-canvas/60 px-5 py-3">
            <Button onClick={() => void upload()} loading={busy} disabled={!check || check.fileProblems.length > 0 || check.members.length === 0 || !homeBranch}>
              <Upload /> Import {check && !check.fileProblems.length ? `${check.members.length} members` : ''}
            </Button>
          </div>
        </Card>

        <Card>
          <CardHeader title="Columns" />
          <div className="space-y-3 p-5 text-sm">
            <ul className="space-y-1">
              {MEMBER_IMPORT_COLUMNS.map((c) => (
                <li key={c.key} className="flex justify-between gap-2">
                  <span className="text-ink">{c.label}</span>
                  {c.required ? <Badge tone="info">Required</Badge> : <span className="text-ink-muted">optional</span>}
                </li>
              ))}
            </ul>
            <p className="text-ink-muted">
              Dates as 2026-03-21 or 21/03/2026 (day first). Gender: Female, Male or Other. Promotions: yes or no. Memberships are
              sold afterwards from each member’s page, so every payment gets a receipt.
            </p>
            <Button variant="secondary" size="sm" asChild>
              <a href={sampleHref()} download="fitmanager-members-sample.csv">
                <Download /> Sample file
              </a>
            </Button>
          </div>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader title="Recent imports" />
        {imports.isPending ? (
          <LoadingRows rows={3} />
        ) : imports.isError ? (
          <ErrorState message={errorMessage(imports.error)} onRetry={() => void imports.refetch()} />
        ) : imports.data.length === 0 ? (
          <p className="px-5 py-4 text-sm text-ink-muted">No imports yet.</p>
        ) : (
          <ul className="divide-y divide-line text-sm">
            {imports.data.map((j) => (
              <li key={j.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <div className="min-w-0">
                  <p className="truncate font-medium text-ink">{j.fileName}</p>
                  <p className="text-xs text-ink-muted">
                    {formatDateTimeShort(j.createdAt)} · {j.branch.name}
                    {j.createdBy && <> · {j.createdBy}</>}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-ink-muted tabular-nums">
                    {j.createdRows}/{j.totalRows} imported
                  </span>
                  <Badge tone={STATUS[j.status].tone}>{STATUS[j.status].label}</Badge>
                  {(j.status === 'COMPLETED' || j.status === 'FAILED') && (
                    <Button variant="ghost" size="sm" onClick={() => setReport(j)}>
                      Report
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {report && <ReportDialog job={report} onClose={() => setReport(null)} />}
    </>
  );
}
