import type { Metadata } from 'next';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { Button } from '../../../../components/ui/button';
import { Card, CardDescription, CardTitle } from '../../../../components/ui/card';
import { FormField } from '../../../../components/ui/form-field';
import { Input } from '../../../../components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from '../../../../components/ui/table';
import { parseCsv } from '../../../../lib/import/csv';
import {
  commitImport,
  dryRunImport,
  ImportValidationError,
  type DryRunReport,
} from '../../../../lib/import/dry-run';
import { assertPermission, hasPermission } from '../../../../lib/rbac/guards';
import { PERMISSIONS } from '../../../../lib/rbac/permissions';

export const metadata: Metadata = { title: 'Import members' };

type PageProps = {
  searchParams: Promise<{
    batch?: string;
    error?: string;
    imported?: string;
    report?: string;
  }>;
};

const HEADERS =
  'memberNo,branchId,groupId,name,guardianName,seniorCitizen,enrollDate,aadhaarOrGst,pan,kycStatus,mobile,status';

const reportSchema = z.object({
  valid: z.number().int().nonnegative(),
  errors: z.array(
    z.object({
      row: z.number().int(),
      field: z.string(),
      message: z.string(),
    }),
  ),
  truncated: z.boolean().optional(),
});

type DisplayReport = z.infer<typeof reportSchema>;

/** Report summaries travel in the URL; never echo CSV content (PAN/Aadhaar) there. */
function readReport(value: string | undefined): DisplayReport | undefined {
  if (!value || value.length > 8000) {
    return undefined;
  }
  try {
    const parsed = reportSchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

function reportQuery(report: DryRunReport): string {
  const summary: DisplayReport = {
    valid: report.valid,
    errors: report.errors.slice(0, 20).map((error) => ({
      row: error.row,
      field: error.field,
      message: error.message.slice(0, 200),
    })),
    truncated: report.errors.length > 20,
  };
  return `report=${encodeURIComponent(JSON.stringify(summary))}`;
}

function errorQuery(message: string): string {
  return `error=${encodeURIComponent(message.slice(0, 200))}`;
}

function csvText(formData: FormData): string {
  return String(formData.get('csv') ?? '');
}

function fileName(formData: FormData): string | undefined {
  const value = String(formData.get('fileName') ?? '').trim();
  return value || undefined;
}

export default async function ImportPage({ searchParams }: PageProps) {
  const user = await assertPermission(PERMISSIONS.IMPORT_RUN);
  const canCreate = hasPermission(user, PERMISSIONS.MEMBER_CREATE);
  const params = await searchParams;
  const report = readReport(params.report);
  const error = params.error?.slice(0, 200);
  const batchId = params.batch;
  const imported = params.imported;

  async function dryRunAction(formData: FormData) {
    'use server';
    await assertPermission(PERMISSIONS.IMPORT_RUN);
    let rows: Awaited<ReturnType<typeof parseCsv>> = [];
    let parseError: string | undefined;
    try {
      rows = await parseCsv(csvText(formData));
    } catch (cause) {
      parseError = cause instanceof Error ? cause.message : 'Invalid CSV file';
    }
    if (parseError) {
      redirect(`/settings/import?${errorQuery(parseError)}`);
    }
    const result = await dryRunImport(rows);
    redirect(`/settings/import?${reportQuery(result)}`);
  }

  async function commitAction(formData: FormData) {
    'use server';
    const actor = await assertPermission(PERMISSIONS.IMPORT_RUN);
    if (formData.get('confirm') !== 'yes') {
      redirect(`/settings/import?${errorQuery('Confirm the dry run before importing.')}`);
    }
    let rows: Awaited<ReturnType<typeof parseCsv>> = [];
    let parseError: string | undefined;
    try {
      rows = await parseCsv(csvText(formData));
    } catch (cause) {
      parseError = cause instanceof Error ? cause.message : 'Invalid CSV file';
    }
    if (parseError) {
      redirect(`/settings/import?${errorQuery(parseError)}`);
    }

    let result: Awaited<ReturnType<typeof commitImport>> | undefined;
    let failure: string | undefined;
    let validation: DryRunReport | undefined;
    try {
      result = await commitImport(rows, actor.id, fileName(formData));
    } catch (cause) {
      if (cause instanceof ImportValidationError) {
        validation = { valid: 0, errors: cause.errors };
      } else {
        failure = cause instanceof Error ? cause.message : 'Import failed';
      }
    }
    if (validation) {
      redirect(`/settings/import?${reportQuery(validation)}`);
    }
    if (failure) {
      redirect(`/settings/import?${errorQuery(failure)}`);
    }
    if (!result) {
      redirect(`/settings/import?${errorQuery('Import failed')}`);
    }
    revalidatePath('/settings/import');
    redirect(
      `/settings/import?batch=${encodeURIComponent(result.batchId)}&imported=${result.imported}`,
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Import members</h1>
        <p className="mt-1 text-sm text-slate-600">
          Validate exported member data offline, then commit a single branch in one audited batch.
          Nothing is written during a dry run.
        </p>
      </div>

      <Card>
        <CardTitle>Before you start</CardTitle>
        <CardDescription>
          Work through `apps/society/docs/cutover-checklist.md`: export and freeze the source data,
          dry-run until every error is fixed, reconcile counts against the source, then pass the
          go-live gate.
        </CardDescription>
        <p className="mt-3 font-mono text-xs break-all text-slate-700">{HEADERS}</p>
        <p className="mt-2 text-sm text-slate-600">
          One header row, one member per row, and every row in the same branch. Quoted fields may
          contain commas, escaped quotes and newlines. Sensitive identifiers are encrypted on
          write and are never echoed back to this page.
        </p>
      </Card>

      {error ? (
        <p role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          {error}
        </p>
      ) : null}

      {batchId ? (
        <p role="status" className="rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900">
          Imported {imported ?? '0'} row(s) in batch {batchId}. Reconcile the count and review the{' '}
          <a href="/settings/audit" className="underline underline-offset-2">
            audit log
          </a>
          .
        </p>
      ) : null}

      {report ? (
        <Card>
          <CardTitle>Dry-run report</CardTitle>
          <CardDescription>
            {report.valid} valid row(s), {report.errors.length} error(s)
            {report.truncated ? ' (showing the first 20)' : ''}. Import is blocked until every error
            is fixed.
          </CardDescription>
          {report.errors.length > 0 ? (
            <div className="mt-4">
              <Table caption="Import validation errors">
                <TableHead>
                  <TableRow>
                    <TableHeaderCell>Row</TableHeaderCell>
                    <TableHeaderCell>Field</TableHeaderCell>
                    <TableHeaderCell>Problem</TableHeaderCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {report.errors.map((item, index) => (
                    <TableRow key={`${item.row}-${item.field}-${index}`}>
                      <TableCell>{item.row}</TableCell>
                      <TableCell className="font-mono text-xs">{item.field}</TableCell>
                      <TableCell>{item.message}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : (
            <p role="status" className="mt-4 rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900">
              No validation errors. Paste the same CSV again, confirm the review, and import.
            </p>
          )}
        </Card>
      ) : null}

      <Card>
        <CardTitle>CSV and import</CardTitle>
        <CardDescription>
          Dry run only validates. Import revalidates, checks your grants and branch scope, and
          writes the members and the batch audit entry in one transaction.
        </CardDescription>
        <form action={dryRunAction} className="mt-4 space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="import-csv" className="block text-sm font-medium text-slate-800">
              CSV data
            </label>
            <p id="import-csv-hint" className="text-sm text-slate-600">
              Paste the exported CSV, including the header row.
            </p>
            <textarea
              id="import-csv"
              name="csv"
              rows={10}
              required
              aria-describedby="import-csv-hint"
              placeholder={HEADERS}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900"
            />
          </div>
          <FormField id="import-file" label="File name" hint="Recorded on the import batch">
            <Input
              id="import-file"
              name="fileName"
              maxLength={200}
              aria-describedby="import-file-hint"
              placeholder="members.csv"
            />
          </FormField>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="secondary">
              Dry run
            </Button>
          </div>
        </form>

        <form action={commitAction} className="mt-6 space-y-4 border-t border-slate-200 pt-6">
          <div className="space-y-1.5">
            <label htmlFor="import-confirm-csv" className="block text-sm font-medium text-slate-800">
              CSV data to import
            </label>
            <p id="import-confirm-csv-hint" className="text-sm text-slate-600">
              Paste the same validated CSV again; it is not stored between steps.
            </p>
            <textarea
              id="import-confirm-csv"
              name="csv"
              rows={6}
              required
              aria-describedby="import-confirm-csv-hint"
              placeholder={HEADERS}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900"
            />
          </div>
          <FormField id="import-confirm-file" label="File name" hint="Recorded on the import batch">
            <Input
              id="import-confirm-file"
              name="fileName"
              maxLength={200}
              aria-describedby="import-confirm-file-hint"
              placeholder="members.csv"
            />
          </FormField>
          <div className="flex items-start gap-3">
            <input
              id="import-confirm"
              name="confirm"
              type="checkbox"
              value="yes"
              required
              className="mt-1 size-4 rounded border-slate-300"
            />
            <label htmlFor="import-confirm" className="text-sm text-slate-800">
              I reviewed the dry-run report and reconciled the source counts.
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={!canCreate}>
              Import and audit batch
            </Button>
            {!canCreate ? (
              <p className="text-sm text-slate-600">
                You need the member.create permission to import members.
              </p>
            ) : null}
          </div>
        </form>
      </Card>
    </div>
  );
}
