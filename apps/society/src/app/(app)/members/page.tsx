import type { Metadata } from 'next';
import Link from 'next/link';
import { Button } from '../../../components/ui/button';
import { Card, CardDescription, CardTitle } from '../../../components/ui/card';
import { FormField } from '../../../components/ui/form-field';
import { Input } from '../../../components/ui/input';
import { Select } from '../../../components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from '../../../components/ui/table';
import { assertPermission, hasPermission } from '../../../lib/rbac/guards';
import { PERMISSIONS } from '../../../lib/rbac/permissions';
import {
  listMemberBranches,
  listMemberGroups,
  listMembers,
  MEMBERS_PER_PAGE,
} from '../../../lib/members/service';

export const metadata: Metadata = { title: 'Members' };

type PageProps = {
  searchParams: Promise<{
    search?: string | string[];
    branchId?: string | string[];
    page?: string | string[];
    created?: string | string[];
  }>;
};

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function memberHref(page: number, search: string, branchId: string): string {
  const params = new URLSearchParams();
  if (search) {
    params.set('search', search);
  }
  if (branchId) {
    params.set('branchId', branchId);
  }
  if (page > 1) {
    params.set('page', String(page));
  }
  const query = params.toString();
  return query ? `/members?${query}` : '/members';
}

export default async function MembersPage({ searchParams }: PageProps) {
  const user = await assertPermission(PERMISSIONS.MEMBER_VIEW);
  const params = await searchParams;
  const search = first(params.search)?.trim() ?? '';
  const branchId = first(params.branchId) ?? '';
  const rawPage = Number(first(params.page) ?? '1');
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;

  const [{ rows, total }, branches, groups] = await Promise.all([
    listMembers({ search, branchId: branchId || undefined, page }, user.id),
    listMemberBranches(user.id),
    listMemberGroups(user.id),
  ]);
  const branchNames = new Map(branches.map((branch) => [branch.id, branch.code]));
  const groupNames = new Map(groups.map((group) => [group.id, group.name]));
  const canCreate = hasPermission(user, PERMISSIONS.MEMBER_CREATE);
  const canEdit = hasPermission(user, PERMISSIONS.MEMBER_EDIT);
  const firstRow = total === 0 ? 0 : (page - 1) * MEMBERS_PER_PAGE + 1;
  const lastRow = Math.min(page * MEMBERS_PER_PAGE, total);
  const lastPage = Math.max(1, Math.ceil(total / MEMBERS_PER_PAGE));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Members</h1>
          <p className="mt-1 text-sm text-slate-600">
            Member records and KYC status, limited to your branches.
          </p>
        </div>
        {canCreate ? (
          <Link
            href="/members/new"
            className="inline-flex items-center justify-center rounded-md bg-brand-700 px-4 py-2 text-sm font-medium text-white hover:bg-brand-800"
          >
            Add member
          </Link>
        ) : null}
      </div>

      {params.created ? (
        <p role="status" className="rounded-md border border-green-300 bg-green-50 p-3 text-sm text-green-800">
          Member created.
        </p>
      ) : null}

      <Card>
        <CardTitle>Find a member</CardTitle>
        <CardDescription>Search by name or member number, or narrow to one branch.</CardDescription>
        <form action="/members" method="get" className="mt-4 grid gap-4 sm:grid-cols-[1fr_auto_auto] sm:items-end">
          <FormField id="member-search" label="Search members">
            <Input
              id="member-search"
              name="search"
              type="search"
              defaultValue={search}
              placeholder="Name or member number"
              maxLength={120}
            />
          </FormField>
          <FormField id="member-branch-filter" label="Branch">
            <Select id="member-branch-filter" name="branchId" defaultValue={branchId}>
              <option value="">All branches</option>
              {branches.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.code} — {branch.name}
                </option>
              ))}
            </Select>
          </FormField>
          <Button type="submit">Search</Button>
        </form>
      </Card>

      <Card>
        <CardTitle>Member list</CardTitle>
        <CardDescription>
          Showing {firstRow}–{lastRow} of {total} members. KYC identifiers are hidden here; opening a
          record reveals them with an audit entry.
        </CardDescription>
        <div className="mt-4">
          <Table caption="Members, group, KYC and status">
            <TableHead>
              <TableRow>
                <TableHeaderCell>Group</TableHeaderCell>
                <TableHeaderCell>Member no.</TableHeaderCell>
                <TableHeaderCell>Branch</TableHeaderCell>
                <TableHeaderCell>Name</TableHeaderCell>
                <TableHeaderCell>F/H name</TableHeaderCell>
                <TableHeaderCell>Senior citizen</TableHeaderCell>
                <TableHeaderCell>Enroll date</TableHeaderCell>
                <TableHeaderCell>Aadhaar/GST</TableHeaderCell>
                <TableHeaderCell>PAN</TableHeaderCell>
                <TableHeaderCell>KYC status</TableHeaderCell>
                <TableHeaderCell>Mobile</TableHeaderCell>
                <TableHeaderCell>Loans</TableHeaderCell>
                <TableHeaderCell>Deposits</TableHeaderCell>
                <TableHeaderCell>Status</TableHeaderCell>
                <TableHeaderCell>Actions</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={15}>No members match this search.</TableCell>
                </TableRow>
              ) : (
                rows.map((member) => (
                  <TableRow key={member.id}>
                    <TableCell>{member.groupId ? groupNames.get(member.groupId) ?? '—' : '—'}</TableCell>
                    <TableCell>{member.memberNo}</TableCell>
                    <TableCell>{branchNames.get(member.branchId) ?? member.branchId}</TableCell>
                    <TableCell>
                      <Link
                        href={`/members/${member.id}`}
                        className="font-medium text-brand-700 underline underline-offset-2"
                      >
                        {member.name}
                      </Link>
                    </TableCell>
                    <TableCell>{member.guardianName ?? '—'}</TableCell>
                    <TableCell>{member.seniorCitizen ? 'Yes' : 'No'}</TableCell>
                    <TableCell>{member.enrollDate}</TableCell>
                    <TableCell>{member.aadhaarOrGst ? 'On file' : '—'}</TableCell>
                    <TableCell>{member.pan ? 'On file' : '—'}</TableCell>
                    <TableCell>{member.kycStatus}</TableCell>
                    <TableCell>{member.mobile}</TableCell>
                    <TableCell>—</TableCell>
                    <TableCell>—</TableCell>
                    <TableCell>{member.status}</TableCell>
                    <TableCell>
                      <div className="flex gap-3">
                        <Link href={`/members/${member.id}`} className="text-brand-700 underline underline-offset-2">
                          View
                        </Link>
                        {canEdit ? (
                          <Link
                            href={`/members/${member.id}/edit`}
                            className="text-brand-700 underline underline-offset-2"
                          >
                            Edit
                          </Link>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
        <nav aria-label="Member pages" className="mt-4 flex items-center justify-between gap-4 text-sm">
          {page > 1 ? (
            <Link href={memberHref(page - 1, search, branchId)} className="text-brand-700 underline underline-offset-2">
              Previous page
            </Link>
          ) : (
            <span className="text-slate-500">Previous page</span>
          )}
          <span className="text-slate-600">
            Page {page} of {lastPage}
          </span>
          {page < lastPage ? (
            <Link href={memberHref(page + 1, search, branchId)} className="text-brand-700 underline underline-offset-2">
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
