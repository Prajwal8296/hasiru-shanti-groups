import type { Metadata } from 'next';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { Button } from '../../../components/ui/button';
import { Card, CardDescription, CardTitle } from '../../../components/ui/card';
import { FormField } from '../../../components/ui/form-field';
import { Input } from '../../../components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from '../../../components/ui/table';
import {
  branchSchema,
  createBranch,
  listBranches,
  updateBranch,
} from '../../../lib/branches/service';
import { assertPermission, hasPermission } from '../../../lib/rbac/guards';
import { PERMISSIONS } from '../../../lib/rbac/permissions';

export const metadata: Metadata = { title: 'Branches' };

type PageProps = {
  searchParams: Promise<{ error?: string | string[] }>;
};

export default async function BranchesPage({ searchParams }: PageProps) {
  const user = await assertPermission(PERMISSIONS.BRANCH_VIEW);
  const canManage = hasPermission(user, PERMISSIONS.BRANCH_MANAGE);
  const branches = await listBranches(user.id);
  const { error } = await searchParams;
  const message =
    error === 'invalid'
      ? 'Check the branch code and name. Use letters, numbers, hyphens or underscores for the code.'
      : error === 'create'
        ? 'The branch could not be created. Its code may already be in use.'
        : error === 'update'
          ? 'The branch could not be updated.'
          : undefined;

  async function createAction(formData: FormData) {
    'use server';
    const actor = await assertPermission(PERMISSIONS.BRANCH_MANAGE);
    const parsed = branchSchema.safeParse({
      code: formData.get('code'),
      name: formData.get('name'),
    });
    if (!parsed.success) {
      redirect('/branches?error=invalid');
    }
    try {
      await createBranch(parsed.data, actor.id);
    } catch {
      redirect('/branches?error=create');
    }
    revalidatePath('/branches');
  }

  async function updateAction(formData: FormData) {
    'use server';
    const actor = await assertPermission(PERMISSIONS.BRANCH_MANAGE);
    const id = formData.get('id');
    const parsed = branchSchema.safeParse({
      code: formData.get('code'),
      name: formData.get('name'),
    });
    if (typeof id !== 'string' || !id || !parsed.success) {
      redirect('/branches?error=invalid');
    }
    try {
      await updateBranch(id, parsed.data, actor.id);
    } catch {
      redirect('/branches?error=update');
    }
    revalidatePath('/branches');
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Branches</h1>
        <p className="mt-1 text-sm text-slate-600">
          Branches available to your account. Codes are unique across the society.
        </p>
      </div>

      {message ? (
        <p role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          {message}
        </p>
      ) : null}

      {canManage ? (
        <Card>
          <CardTitle>Add a branch</CardTitle>
          <CardDescription>Create a branch before assigning groups, centres or staff.</CardDescription>
          <form action={createAction} className="mt-4 grid gap-4 sm:grid-cols-2">
            <FormField id="new-branch-code" label="Code" required hint="For example, KA">
              <Input id="new-branch-code" name="code" required maxLength={32} autoComplete="off" />
            </FormField>
            <FormField id="new-branch-name" label="Name" required>
              <Input id="new-branch-name" name="name" required maxLength={120} />
            </FormField>
            <div className="sm:col-span-2">
              <Button type="submit">Add branch</Button>
            </div>
          </form>
        </Card>
      ) : null}

      <Card>
        <CardTitle>Branch list</CardTitle>
        <CardDescription>
          {branches.length === 0
            ? 'No branches are assigned to your account yet.'
            : `${branches.length} branch${branches.length === 1 ? '' : 'es'} shown.`}
        </CardDescription>
        <div className="mt-4">
          <Table caption="Branches you can access">
            <TableHead>
              <TableRow>
                <TableHeaderCell>Code</TableHeaderCell>
                <TableHeaderCell>Name</TableHeaderCell>
                {canManage ? <TableHeaderCell>Edit</TableHeaderCell> : null}
              </TableRow>
            </TableHead>
            <TableBody>
              {branches.map((branch) => (
                <TableRow key={branch.id}>
                  <TableCell>{branch.code}</TableCell>
                  <TableCell>{branch.name}</TableCell>
                  {canManage ? (
                    <TableCell>
                      <form action={updateAction} className="flex flex-wrap items-end gap-2">
                        <Input type="hidden" name="id" value={branch.id} />
                        <FormField
                          id={`branch-code-${branch.id}`}
                          label={`Code for ${branch.name}`}
                          required
                        >
                          <Input
                            id={`branch-code-${branch.id}`}
                            name="code"
                            defaultValue={branch.code}
                            required
                            maxLength={32}
                          />
                        </FormField>
                        <FormField
                          id={`branch-name-${branch.id}`}
                          label={`Name for ${branch.name}`}
                          required
                        >
                          <Input
                            id={`branch-name-${branch.id}`}
                            name="name"
                            defaultValue={branch.name}
                            required
                            maxLength={120}
                          />
                        </FormField>
                        <Button type="submit" variant="secondary" size="sm">
                          Save
                        </Button>
                      </form>
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Card>
    </div>
  );
}
