import type { Metadata } from 'next';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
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
import { listBranches } from '../../../../lib/branches/service';
import {
  createLedgerAccount,
  LEDGER_ACCOUNT_TYPES,
  ledgerAccountSchema,
  listLedgerAccounts,
} from '../../../../lib/ledger/service';
import { assertPermission, hasPermission } from '../../../../lib/rbac/guards';
import { PERMISSIONS } from '../../../../lib/rbac/permissions';

export const metadata: Metadata = { title: 'Chart of accounts' };

type PageProps = {
  searchParams: Promise<{ error?: string | string[] }>;
};

function labelFor(type: (typeof LEDGER_ACCOUNT_TYPES)[number]): string {
  return type.replace(/^./, (letter) => letter.toUpperCase());
}

export default async function AccountsPage({ searchParams }: PageProps) {
  const user = await assertPermission(PERMISSIONS.LEDGER_VIEW);
  const canPost = hasPermission(user, PERMISSIONS.LEDGER_POST);
  const [accounts, branches] = await Promise.all([
    listLedgerAccounts(user.id),
    listBranches(user.id),
  ]);
  const { error } = await searchParams;
  const message =
    error === 'invalid'
      ? 'Check the account code, name, type and branch before saving.'
      : error === 'create'
        ? 'The account could not be created. Its code may already be in use in this branch.'
        : undefined;
  const branchNames = new Map(branches.map((branch) => [branch.id, branch.name]));

  async function createAction(formData: FormData) {
    'use server';
    const actor = await assertPermission(PERMISSIONS.LEDGER_POST);
    const parsed = ledgerAccountSchema.safeParse({
      code: formData.get('code'),
      name: formData.get('name'),
      type: formData.get('type'),
      branchId: formData.get('branchId'),
    });
    if (!parsed.success) {
      redirect('/settings/accounts?error=invalid');
    }
    try {
      await createLedgerAccount(parsed.data, actor.id);
    } catch {
      redirect('/settings/accounts?error=create');
    }
    revalidatePath('/settings/accounts');
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Chart of accounts</h1>
        <p className="mt-1 text-sm text-slate-600">
          Accounts are grouped by type and belong to one branch. Codes are unique within a branch;
          posted vouchers can only be corrected by a reversal.
        </p>
      </div>

      {message ? (
        <p role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          {message}
        </p>
      ) : null}

      {canPost && branches.length > 0 ? (
        <Card>
          <CardTitle>Add an account</CardTitle>
          <CardDescription>Every money movement must post to a balanced voucher.</CardDescription>
          <form action={createAction} className="mt-4 grid gap-4 sm:grid-cols-2">
            <FormField id="new-account-code" label="Code" required hint="For example, CASH">
              <Input
                id="new-account-code"
                name="code"
                required
                maxLength={64}
                autoComplete="off"
                aria-describedby="new-account-code-hint"
                placeholder="CASH"
              />
            </FormField>
            <FormField id="new-account-name" label="Name" required>
              <Input id="new-account-name" name="name" required maxLength={120} autoComplete="off" />
            </FormField>
            <FormField id="new-account-type" label="Type" required>
              <Select id="new-account-type" name="type" defaultValue="asset" required>
                {LEDGER_ACCOUNT_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {labelFor(type)}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField id="new-account-branch" label="Branch" required>
              <Select id="new-account-branch" name="branchId" required defaultValue={branches[0]!.id}>
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </Select>
            </FormField>
            <div className="sm:col-span-2">
              <Button type="submit">Add account</Button>
            </div>
          </form>
        </Card>
      ) : null}

      <Card>
        <CardTitle>Accounts</CardTitle>
        <CardDescription>
          {accounts.length === 0
            ? 'No accounts are available in your branches yet.'
            : `${accounts.length} account${accounts.length === 1 ? '' : 's'} shown.`}
        </CardDescription>
        <div className="mt-4">
          <Table caption="Chart of accounts in your branches">
            <TableHead>
              <TableRow>
                <TableHeaderCell>Code</TableHeaderCell>
                <TableHeaderCell>Name</TableHeaderCell>
                <TableHeaderCell>Type</TableHeaderCell>
                <TableHeaderCell>Branch</TableHeaderCell>
                <TableHeaderCell>Status</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {accounts.map((account) => (
                <TableRow key={account.id}>
                  <TableCell className="font-mono text-xs">{account.code}</TableCell>
                  <TableCell>{account.name}</TableCell>
                  <TableCell>{labelFor(account.type as (typeof LEDGER_ACCOUNT_TYPES)[number])}</TableCell>
                  <TableCell>{branchNames.get(account.branchId) ?? account.branchId}</TableCell>
                  <TableCell>{account.isActive ? 'Active' : 'Inactive'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Card>
    </div>
  );
}
