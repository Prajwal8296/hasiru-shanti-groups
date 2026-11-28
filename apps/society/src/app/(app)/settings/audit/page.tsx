import type { Metadata } from 'next';
import Link from 'next/link';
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
import { AUDIT_LOGS_PER_PAGE, listAudit } from '../../../../lib/audit';
import { assertPermission } from '../../../../lib/rbac/guards';
import { PERMISSIONS } from '../../../../lib/rbac/permissions';

export const metadata: Metadata = { title: 'Audit log' };

type PageProps = {
  searchParams: Promise<{
    actorId?: string | string[];
    entityType?: string | string[];
    from?: string | string[];
    to?: string | string[];
    page?: string | string[];
  }>;
};

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Date inputs are UTC calendar days; `to` includes the whole day. */
function utcDate(value: string | undefined, endOfDay = false): Date | undefined {
  if (!value || !DATE.test(value)) {
    return undefined;
  }
  const millis = Date.parse(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(millis) || new Date(millis).toISOString().slice(0, 10) !== value) {
    return undefined;
  }
  return new Date(endOfDay ? millis + 86_399_999 : millis);
}

function auditHref(
  page: number,
  actorId: string,
  entityType: string,
  from: string,
  to: string,
): string {
  const params = new URLSearchParams();
  if (actorId) {
    params.set('actorId', actorId);
  }
  if (entityType) {
    params.set('entityType', entityType);
  }
  if (from) {
    params.set('from', from);
  }
  if (to) {
    params.set('to', to);
  }
  if (page > 1) {
    params.set('page', String(page));
  }
  const query = params.toString();
  return query ? `/settings/audit?${query}` : '/settings/audit';
}

function payload(value: unknown): string {
  return value === null || value === undefined ? '—' : JSON.stringify(value);
}

export default async function AuditPage({ searchParams }: PageProps) {
  const user = await assertPermission(PERMISSIONS.AUDIT_VIEW);
  const params = await searchParams;
  const actorId = first(params.actorId)?.trim() ?? '';
  const entityType = first(params.entityType)?.trim() ?? '';
  const from = first(params.from) ?? '';
  const to = first(params.to) ?? '';
  const rawPage = Number(first(params.page) ?? '1');
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;

  const { rows, total } = await listAudit(
    {
      actorId: z.uuid().safeParse(actorId).success ? actorId : undefined,
      entityType: entityType || undefined,
      from: utcDate(from),
      to: utcDate(to, true),
      page,
    },
    user.id,
  );

  const firstRow = total === 0 ? 0 : (page - 1) * AUDIT_LOGS_PER_PAGE + 1;
  const lastRow = Math.min(page * AUDIT_LOGS_PER_PAGE, total);
  const lastPage = Math.max(1, Math.ceil(total / AUDIT_LOGS_PER_PAGE));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Audit log</h1>
        <p className="mt-1 text-sm text-slate-600">
          Append-only history of changes in your branches. Entries can be read but never rewritten.
        </p>
      </div>

      <Card>
        <CardTitle>Filter entries</CardTitle>
        <CardDescription>Combine filters to narrow the trail. Dates use UTC.</CardDescription>
        <form method="get" className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <FormField id="audit-actor" label="Actor id" hint="User id (UUID)">
            <Input
              id="audit-actor"
              name="actorId"
              defaultValue={actorId}
              maxLength={36}
              aria-describedby="audit-actor-hint"
              placeholder="All actors"
            />
          </FormField>
          <FormField id="audit-entity" label="Entity type">
            <Input
              id="audit-entity"
              name="entityType"
              defaultValue={entityType}
              maxLength={80}
              placeholder="All entities"
            />
          </FormField>
          <FormField id="audit-from" label="From">
            <Input id="audit-from" name="from" type="date" defaultValue={utcDate(from) ? from : ''} />
          </FormField>
          <FormField id="audit-to" label="To">
            <Input id="audit-to" name="to" type="date" defaultValue={utcDate(to) ? to : ''} />
          </FormField>
          <div className="flex items-end gap-2 lg:col-span-1">
            <Button type="submit" className="flex-1">
              Apply
            </Button>
            <Link
              href="/settings/audit"
              className="shrink-0 rounded-md px-3 py-2 text-sm text-brand-700 underline underline-offset-2"
            >
              Clear
            </Link>
          </div>
        </form>
      </Card>

      <Card>
        <CardTitle>Entries</CardTitle>
        <CardDescription>
          {total === 0
            ? 'No audit entries match these filters.'
            : `Showing ${firstRow}–${lastRow} of ${total} entries.`}
        </CardDescription>
        <div className="mt-4">
          <Table caption="Append-only audit entries">
            <TableHead>
              <TableRow>
                <TableHeaderCell>When (UTC)</TableHeaderCell>
                <TableHeaderCell>Actor</TableHeaderCell>
                <TableHeaderCell>Action</TableHeaderCell>
                <TableHeaderCell>Entity</TableHeaderCell>
                <TableHeaderCell>Before</TableHeaderCell>
                <TableHeaderCell>After</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="whitespace-nowrap font-mono text-xs">
                    {row.createdAt.toISOString().replace('T', ' ').slice(0, 19)}
                  </TableCell>
                  <TableCell className="font-mono text-xs break-all">{row.actorId}</TableCell>
                  <TableCell className="whitespace-nowrap">{row.action}</TableCell>
                  <TableCell className="font-mono text-xs break-all">
                    {row.entityType}: {row.entityId}
                  </TableCell>
                  <TableCell className="max-w-xs font-mono text-xs break-all">
                    {payload(row.before)}
                  </TableCell>
                  <TableCell className="max-w-xs font-mono text-xs break-all">
                    {payload(row.after)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <nav
          aria-label="Audit pages"
          className="mt-4 flex flex-wrap items-center justify-between gap-4 text-sm"
        >
          {page > 1 ? (
            <Link
              href={auditHref(page - 1, actorId, entityType, from, to)}
              className="text-brand-700 underline underline-offset-2"
            >
              Previous page
            </Link>
          ) : (
            <span className="text-slate-500">Previous page</span>
          )}
          <span className="text-slate-600">
            Page {page} of {lastPage}
          </span>
          {page < lastPage ? (
            <Link
              href={auditHref(page + 1, actorId, entityType, from, to)}
              className="text-brand-700 underline underline-offset-2"
            >
              Next page
            </Link>
          ) : (
            <span className="text-slate-500">Next page</span>
          )}
        </nav>
      </Card>
    </div>
  );
}
