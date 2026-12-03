import type { Metadata } from 'next';
import Link from 'next/link';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { Button } from '../../../../../components/ui/button';
import { Card, CardDescription, CardTitle } from '../../../../../components/ui/card';
import { FormField } from '../../../../../components/ui/form-field';
import { Input } from '../../../../../components/ui/input';
import { Select } from '../../../../../components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from '../../../../../components/ui/table';
import { getMember, listMemberBranches } from '../../../../../lib/members/service';
import { assertPermission } from '../../../../../lib/rbac/guards';
import { PERMISSIONS } from '../../../../../lib/rbac/permissions';
import {
  ELIGIBLE_MEMBERS_PER_PAGE,
  listEligibleMembers,
  listSchemes,
  openAccount,
  openAccountSchema,
} from '../../../../../lib/savings/service';

export const metadata: Metadata = { title: 'Open savings account' };

type PageProps = {
  searchParams: Promise<{
    error?: string | string[];
    search?: string | string[];
    memberId?: string | string[];
    memberPage?: string | string[];
  }>;
};

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function pickerHref(memberId: string, search: string, memberPage: number): string {
  const params = new URLSearchParams();
  if (memberId) {
    params.set('memberId', memberId);
  }
  if (search) {
    params.set('search', search);
  }
  if (memberPage > 1) {
    params.set('memberPage', String(memberPage));
  }
  const query = params.toString();
  return query ? `/savings/accounts/new?${query}` : '/savings/accounts/new';
}

export default async function NewSavingsAccountPage({ searchParams }: PageProps) {
  const user = await assertPermission(PERMISSIONS.SAVINGS_OPEN);
  const params = await searchParams;
  const search = first(params.search)?.trim() ?? '';
  const memberId = first(params.memberId) ?? '';
  const rawPage = Number(first(params.memberPage) ?? '1');
  const memberPage = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;

  const [branches, eligibleMembers, schemes] = await Promise.all([
    listMemberBranches(user.id, PERMISSIONS.SAVINGS_OPEN),
    listEligibleMembers({ search, page: memberPage }, user.id),
    listSchemes(user.id, PERMISSIONS.SAVINGS_OPEN),
  ]);
  const selectedMember = memberId
    ? await getMember(memberId, user.id, PERMISSIONS.SAVINGS_OPEN)
    : undefined;
  const branchNames = new Map(branches.map((branch) => [branch.id, branch.code]));
  const firstRow = eligibleMembers.total === 0 ? 0 : (memberPage - 1) * ELIGIBLE_MEMBERS_PER_PAGE + 1;
  const lastRow = Math.min(memberPage * ELIGIBLE_MEMBERS_PER_PAGE, eligibleMembers.total);
  const lastPage = Math.max(1, Math.ceil(eligibleMembers.total / ELIGIBLE_MEMBERS_PER_PAGE));

  async function openAction(formData: FormData) {
    'use server';
    const actor = await assertPermission(PERMISSIONS.SAVINGS_OPEN);
    const parsed = openAccountSchema.safeParse({
      branchId: formData.get('branchId'),
      memberId: formData.get('memberId'),
      schemeId: formData.get('schemeId'),
    });
    if (!parsed.success) {
      redirect('/savings/accounts/new?error=invalid');
    }
    try {
      await openAccount(parsed.data, actor.id);
    } catch {
      redirect('/savings/accounts/new?error=open');
    }
    revalidatePath('/savings/accounts');
    redirect('/savings/accounts?created=1');
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Open savings account</h1>
        <p className="mt-1 text-sm text-slate-600">
          Accounts open with a zero balance and a number from the branch sequence. Members and schemes
          must belong to the selected branch.
        </p>
      </div>

      {params.error ? (
        <p role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          {first(params.error) === 'invalid'
            ? 'Check the branch, member and scheme before saving.'
            : 'The account could not be opened. The member and scheme must be in the selected branch.'}
        </p>
      ) : null}

      <Card>
        <CardTitle>Choose a member</CardTitle>
        <CardDescription>
          Showing {firstRow}–{lastRow} of {eligibleMembers.total} members in your branches. Search by
          name or member number, then select one.
        </CardDescription>
        <form
          action="/savings/accounts/new"
          method="get"
          className="mt-4 grid gap-4 sm:grid-cols-[1fr_auto_auto] sm:items-end"
        >
          {selectedMember ? <input type="hidden" name="memberId" value={selectedMember.id} /> : null}
          <FormField id="eligible-member-search" label="Search members">
            <Input
              id="eligible-member-search"
              name="search"
              type="search"
              defaultValue={search}
              placeholder="Name or member number"
              maxLength={120}
            />
          </FormField>
          <Button type="submit">Search</Button>
          {selectedMember ? (
            <Link
              href={pickerHref('', search, memberPage)}
              className="pb-2 text-sm text-brand-700 underline underline-offset-2"
            >
              Clear selection
            </Link>
          ) : null}
        </form>
        <div className="mt-4">
          <Table caption="Members available for a savings account">
            <TableHead>
              <TableRow>
                <TableHeaderCell>Member no.</TableHeaderCell>
                <TableHeaderCell>Name</TableHeaderCell>
                <TableHeaderCell>Action</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {eligibleMembers.rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={3}>No members match this search in your branches.</TableCell>
                </TableRow>
              ) : (
                eligibleMembers.rows.map((member) => (
                  <TableRow key={member.id}>
                    <TableCell className="font-mono text-xs">{member.memberNo}</TableCell>
                    <TableCell>{member.name}</TableCell>
                    <TableCell>
                      <Link
                        href={pickerHref(member.id, search, memberPage)}
                        className="text-brand-700 underline underline-offset-2"
                        aria-current={selectedMember?.id === member.id ? 'true' : undefined}
                      >
                        {selectedMember?.id === member.id ? 'Selected' : 'Select'}
                      </Link>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
        <nav aria-label="Member picker pages" className="mt-4 flex items-center justify-between gap-4 text-sm">
          {memberPage > 1 ? (
            <Link
              href={pickerHref(memberId, search, memberPage - 1)}
              className="text-brand-700 underline underline-offset-2"
            >
              Previous page
            </Link>
          ) : (
            <span className="text-slate-500">Previous page</span>
          )}
          <span className="text-slate-600">
            Page {memberPage} of {lastPage}
          </span>
          {memberPage < lastPage ? (
            <Link
              href={pickerHref(memberId, search, memberPage + 1)}
              className="text-brand-700 underline underline-offset-2"
            >
              Next page
            </Link>
          ) : (
            <span className="text-slate-500">Next page</span>
          )}
        </nav>
      </Card>

      {selectedMember && branches.length > 0 && schemes.length > 0 ? (
        <Card>
          <CardTitle>Account details</CardTitle>
          <CardDescription>
            Opening for {selectedMember.memberNo} — {selectedMember.name}. Transactions can be posted
            after the account is open.
          </CardDescription>
          <form action={openAction} className="mt-4 grid gap-4 sm:grid-cols-2">
            <input type="hidden" name="memberId" value={selectedMember.id} />
            <FormField id="new-account-branch" label="Branch" required>
              <Select id="new-account-branch" name="branchId" required defaultValue="">
                <option value="" disabled>
                  Select a branch
                </option>
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.code} — {branch.name}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField id="new-account-scheme" label="Scheme" required>
              <Select id="new-account-scheme" name="schemeId" required defaultValue="">
                <option value="" disabled>
                  Select a scheme
                </option>
                {schemes.map((scheme) => (
                  <option key={scheme.id} value={scheme.id}>
                    {scheme.code} — {scheme.name} ({branchNames.get(scheme.branchId) ?? 'branch'})
                  </option>
                ))}
              </Select>
            </FormField>
            <div className="sm:col-span-2">
              <Button type="submit">Open account</Button>
            </div>
          </form>
        </Card>
      ) : (
        <Card>
          <CardTitle>Account details</CardTitle>
          <CardDescription>
            Select a member above; a branch and a savings scheme in your scope are also required.
          </CardDescription>
        </Card>
      )}
    </div>
  );
}
