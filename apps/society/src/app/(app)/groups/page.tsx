import type { Metadata } from 'next';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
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
import {
  createGroup,
  groupSchema,
  listBranches,
  listGroups,
} from '../../../lib/branches/service';
import { assertPermission, hasPermission } from '../../../lib/rbac/guards';
import { PERMISSIONS } from '../../../lib/rbac/permissions';

export const metadata: Metadata = { title: 'Groups' };

type PageProps = {
  searchParams: Promise<{ error?: string | string[] }>;
};

export default async function GroupsPage({ searchParams }: PageProps) {
  const user = await assertPermission(PERMISSIONS.BRANCH_VIEW);
  const canManage = hasPermission(user, PERMISSIONS.BRANCH_MANAGE);
  const [groups, branches] = await Promise.all([listGroups(user.id), listBranches(user.id)]);
  const { error } = await searchParams;
  const message =
    error === 'invalid'
      ? 'Choose a branch and enter a group name. The code is optional.'
      : error === 'create'
        ? 'The group could not be created for that branch.'
        : undefined;
  const branchNames = new Map(branches.map((branch) => [branch.id, branch.name]));

  async function createAction(formData: FormData) {
    'use server';
    const actor = await assertPermission(PERMISSIONS.BRANCH_MANAGE);
    const code = formData.get('code');
    const parsed = groupSchema.safeParse({
      branchId: formData.get('branchId'),
      code: typeof code === 'string' && code.trim() !== '' ? code : null,
      name: formData.get('name'),
    });
    if (!parsed.success) {
      redirect('/groups?error=invalid');
    }
    try {
      await createGroup(parsed.data, actor.id);
    } catch {
      redirect('/groups?error=create');
    }
    revalidatePath('/groups');
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Groups</h1>
        <p className="mt-1 text-sm text-slate-600">Groups used to organise members by branch.</p>
      </div>

      {message ? (
        <p role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          {message}
        </p>
      ) : null}

      {canManage ? (
        <Card>
          <CardTitle>Add a group</CardTitle>
          <CardDescription>
            Groups are created within a branch you can access.
          </CardDescription>
          <form action={createAction} className="mt-4 grid gap-4 sm:grid-cols-2">
            <FormField id="group-branch" label="Branch" required>
              <Select id="group-branch" name="branchId" required defaultValue="">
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
            <FormField id="group-name" label="Name" required>
              <Input id="group-name" name="name" required maxLength={120} />
            </FormField>
            <FormField id="group-code" label="Code" hint="Optional">
              <Input id="group-code" name="code" maxLength={32} autoComplete="off" />
            </FormField>
            <div className="flex items-end">
              <Button type="submit" disabled={branches.length === 0}>
                Add group
              </Button>
            </div>
          </form>
          {branches.length === 0 ? (
            <p className="mt-3 text-sm text-slate-600">
              Ask an administrator for branch access before adding a group.
            </p>
          ) : null}
        </Card>
      ) : null}

      <Card>
        <CardTitle>Group list</CardTitle>
        <CardDescription>
          {groups.length === 0 ? 'No groups yet.' : `${groups.length} group${groups.length === 1 ? '' : 's'} shown.`}
        </CardDescription>
        <div className="mt-4">
          <Table caption="Groups in your branches">
            <TableHead>
              <TableRow>
                <TableHeaderCell>Branch</TableHeaderCell>
                <TableHeaderCell>Code</TableHeaderCell>
                <TableHeaderCell>Name</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {groups.map((group) => (
                <TableRow key={group.id}>
                  <TableCell>{branchNames.get(group.branchId) ?? group.branchId}</TableCell>
                  <TableCell>{group.code ?? '—'}</TableCell>
                  <TableCell>{group.name}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Card>
    </div>
  );
}
