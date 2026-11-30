import type { Metadata } from 'next';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { Button } from '../../../../../components/ui/button';
import { Card, CardDescription, CardTitle } from '../../../../../components/ui/card';
import { FormField } from '../../../../../components/ui/form-field';
import { Select } from '../../../../../components/ui/select';
import { listMemberBranches, listMembers } from '../../../../../lib/members/service';
import { assertPermission } from '../../../../../lib/rbac/guards';
import { PERMISSIONS } from '../../../../../lib/rbac/permissions';
import { listSchemes, openAccount, openAccountSchema } from '../../../../../lib/savings/service';

export const metadata: Metadata = { title: 'Open savings account' };

type PageProps = {
  searchParams: Promise<{ error?: string | string[] }>;
};

export default async function NewSavingsAccountPage({ searchParams }: PageProps) {
  const user = await assertPermission(PERMISSIONS.SAVINGS_OPEN);
  const [branches, members, schemes] = await Promise.all([
    listMemberBranches(user.id, PERMISSIONS.SAVINGS_OPEN),
    listMembers({ page: 1 }, user.id),
    listSchemes(user.id),
  ]);
  const { error } = await searchParams;
  const branchNames = new Map(branches.map((branch) => [branch.id, branch.code]));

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

      {error ? (
        <p role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          {error === 'invalid'
            ? 'Check the branch, member and scheme before saving.'
            : 'The account could not be opened. The member and scheme must be in the selected branch.'}
        </p>
      ) : null}

      {branches.length === 0 || members.rows.length === 0 || schemes.length === 0 ? (
        <Card>
          <CardTitle>Nothing to open yet</CardTitle>
          <CardDescription>
            A branch, a member and a savings scheme in your scope are all required.
          </CardDescription>
        </Card>
      ) : (
        <Card>
          <CardTitle>Account details</CardTitle>
          <CardDescription>Transactions can be posted after the account is open.</CardDescription>
          <form action={openAction} className="mt-4 grid gap-4 sm:grid-cols-2">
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
            <FormField id="new-account-member" label="Member" required>
              <Select id="new-account-member" name="memberId" required defaultValue="">
                <option value="" disabled>
                  Select a member
                </option>
                {members.rows.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.memberNo} — {member.name}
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
      )}
    </div>
  );
}
