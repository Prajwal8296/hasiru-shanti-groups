import type { Metadata } from 'next';
import Link from 'next/link';
import { Button } from '../../../../components/ui/button';
import { Card, CardDescription, CardTitle } from '../../../../components/ui/card';
import { FormField } from '../../../../components/ui/form-field';
import { Input } from '../../../../components/ui/input';
import { Select } from '../../../../components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from '../../../../components/ui/table';
import { getMember, listMemberBranches, listMembers } from '../../../../lib/members/service';
import { assertPermission, hasPermission } from '../../../../lib/rbac/guards';
import { PERMISSIONS } from '../../../../lib/rbac/permissions';
import {
  listAccounts,
  listSchemes,
  SAVINGS_ACCOUNTS_PER_PAGE,
} from '../../../../lib/savings/service';

export const metadata: Metadata = { title: 'Savings accounts' };

type PageProps = {
  searchParams: Promise<{
    memberId?: string | string[];
    page?: string | string[];
    created?: string | string[];
  }>;
};

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function accountHref(page: number, memberId: string): string {
  const params = new URLSearchParams();
  if (memberId) {
    params.set('memberId', memberId);
  }
  if (page > 1) {
    params.set('page', String(page));
  }
  const query = params.toString();
  return query ? `/savings/accounts?${query}` : '/savings/accounts';
}

function rupees(paise: bigint): string {
  return `₹${(Number(paise) / 100).toFixed(2)}`;
}

export default async function SavingsAccountsPage({ searchParams }: PageProps) {
  const user = await assertPermission(PERMISSIONS.SAVINGS_VIEW);
  const params = await searchParams;
  const memberId = first(params.memberId) ?? '';
  const rawPage = Number(first(params.page) ?? '1');
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;

  const [{ rows, total }, branches, memberOptions, allSchemes] = await Promise.all([
    listAccounts({ memberId: memberId || undefined, page }, user.id),
    listMemberBranches(user.id, PERMISSIONS.SAVINGS_VIEW),
    listMembers({ page: 1 }, user.id),
    listSchemes(user.id),
  ]);
  const members = await Promise.all(
    rows.map((account) => getMember(account.memberId, user.id, PERMISSIONS.SAVINGS_VIEW)),
  );
  const schemeNames = new Map(allSchemes.map((scheme) => [scheme.id, scheme.name]));
  const canOpen = hasPermission(user, PERMISSIONS.SAVINGS_OPEN);
  const firstRow = total === 0 ? 0 : (page - 1) * SAVINGS_ACCOUNTS_PER_PAGE + 1;
  const lastRow = Math.min(page * SAVINGS_ACCOUNTS_PER_PAGE, total);
  const lastPage = Math.max(1, Math.ceil(total / SAVINGS_ACCOUNTS_PER_PAGE));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Savings accounts</h1>
          <p className="mt-1 text-sm text-slate-600">
            Member accounts in your branches. Balances are shown in rupees and stored as integer paise.
          </p>
        </div>
        {canOpen ? (
          <Link
            href="/savings/accounts/new"
            className="inline-flex items-center justify-center rounded-md bg-brand-700 px-4 py-2 text-sm font-medium text-white hover:bg-brand-800"
          >
            Open account
          </Link>
        ) : null}
      </div>

      {params.created ? (
        <p role="status" className="rounded-md border border-green-300 bg-green-50 p-3 text-sm text-green-800">
          Savings account opened with a zero balance.
        </p>
      ) : null}

      <Card>
        <CardTitle>Find an account</CardTitle>
        <CardDescription>Narrow the list to one member.</CardDescription>
        <form action="/savings/accounts" method="get" className="mt-4 grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
          <FormField id="account-member-filter" label="Member">
            <Select id="account-member-filter" name="memberId" defaultValue={memberId}>
              <option value="">All members</option>
              {memberOptions.rows.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.memberNo} — {member.name}
                </option>
              ))}
            </Select>
          </FormField>
          <Button type="submit">Search</Button>
        </form>
      </Card>

      <Card>
        <CardTitle>Account list</CardTitle>
        <CardDescription>
          Showing {firstRow}–{lastRow} of {total} accounts in your branches.
        </CardDescription>
        <div className="mt-4">
          <Table caption="Savings accounts, member, scheme and balance">
            <TableHead>
              <TableRow>
                <TableHeaderCell>Account no.</TableHeaderCell>
                <TableHeaderCell>Member</TableHeaderCell>
                <TableHeaderCell>Scheme</TableHeaderCell>
                <TableHeaderCell>Branch</TableHeaderCell>
                <TableHeaderCell>Opened on</TableHeaderCell>
                <TableHeaderCell>Balance</TableHeaderCell>
                <TableHeaderCell>Status</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7}>No savings accounts match this search.</TableCell>
                </TableRow>
              ) : (
                rows.map((account, index) => (
                  <TableRow key={account.id}>
                    <TableCell className="font-mono text-xs">
                      <Link
                        href={`/savings/accounts/${account.id}`}
                        className="text-brand-700 underline underline-offset-2"
                      >
                        {account.accountNo}
                      </Link>
                    </TableCell>
                    <TableCell>
                      {members[index]!.memberNo} — {members[index]!.name}
                    </TableCell>
                    <TableCell>{schemeNames.get(account.schemeId) ?? account.schemeId}</TableCell>
                    <TableCell>
                      {branches.find((branch) => branch.id === account.branchId)?.code ??
                        account.branchId}
                    </TableCell>
                    <TableCell>{account.openedOn}</TableCell>
                    <TableCell>{rupees(account.balancePaise)}</TableCell>
                    <TableCell>{account.status}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
        <nav aria-label="Savings account pages" className="mt-4 flex items-center justify-between gap-4 text-sm">
          {page > 1 ? (
            <Link
              href={accountHref(page - 1, memberId)}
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
              href={accountHref(page + 1, memberId)}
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
