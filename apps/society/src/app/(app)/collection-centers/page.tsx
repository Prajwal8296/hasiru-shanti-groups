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
  collectionCenterSchema,
  createCollectionCenter,
  listBranches,
  listCollectionCenters,
} from '../../../lib/branches/service';
import { assertPermission, hasPermission } from '../../../lib/rbac/guards';
import { PERMISSIONS } from '../../../lib/rbac/permissions';

export const metadata: Metadata = { title: 'Collection centres' };

type PageProps = {
  searchParams: Promise<{ error?: string | string[] }>;
};

export default async function CollectionCentersPage({ searchParams }: PageProps) {
  const user = await assertPermission(PERMISSIONS.BRANCH_VIEW);
  const canManage = hasPermission(user, PERMISSIONS.BRANCH_MANAGE);
  const [centers, branches] = await Promise.all([
    listCollectionCenters(user.id),
    listBranches(user.id),
  ]);
  const { error } = await searchParams;
  const message =
    error === 'invalid'
      ? 'Choose a branch and enter a collection centre name. The code is optional.'
      : error === 'create'
        ? 'The collection centre could not be created for that branch.'
        : undefined;
  const branchNames = new Map(branches.map((branch) => [branch.id, branch.name]));

  async function createAction(formData: FormData) {
    'use server';
    const actor = await assertPermission(PERMISSIONS.BRANCH_MANAGE);
    const code = formData.get('code');
    const parsed = collectionCenterSchema.safeParse({
      branchId: formData.get('branchId'),
      code: typeof code === 'string' && code.trim() !== '' ? code : null,
      name: formData.get('name'),
    });
    if (!parsed.success) {
      redirect('/collection-centers?error=invalid');
    }
    try {
      await createCollectionCenter(parsed.data, actor.id);
    } catch {
      redirect('/collection-centers?error=create');
    }
    revalidatePath('/collection-centers');
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Collection centres</h1>
        <p className="mt-1 text-sm text-slate-600">
          Places where members submit collections, grouped by branch.
        </p>
      </div>

      {message ? (
        <p role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          {message}
        </p>
      ) : null}

      {canManage ? (
        <Card>
          <CardTitle>Add a collection centre</CardTitle>
          <CardDescription>Centres are created within a branch you can access.</CardDescription>
          <form action={createAction} className="mt-4 grid gap-4 sm:grid-cols-2">
            <FormField id="center-branch" label="Branch" required>
              <Select id="center-branch" name="branchId" required defaultValue="">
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
            <FormField id="center-name" label="Name" required>
              <Input id="center-name" name="name" required maxLength={120} />
            </FormField>
            <FormField id="center-code" label="Code" hint="Optional">
              <Input id="center-code" name="code" maxLength={32} autoComplete="off" />
            </FormField>
            <div className="flex items-end">
              <Button type="submit" disabled={branches.length === 0}>
                Add centre
              </Button>
            </div>
          </form>
          {branches.length === 0 ? (
            <p className="mt-3 text-sm text-slate-600">
              Ask an administrator for branch access before adding a centre.
            </p>
          ) : null}
        </Card>
      ) : null}

      <Card>
        <CardTitle>Collection centre list</CardTitle>
        <CardDescription>
          {centers.length === 0
            ? 'No collection centres yet.'
            : `${centers.length} centre${centers.length === 1 ? '' : 's'} shown.`}
        </CardDescription>
        <div className="mt-4">
          <Table caption="Collection centres in your branches">
            <TableHead>
              <TableRow>
                <TableHeaderCell>Branch</TableHeaderCell>
                <TableHeaderCell>Code</TableHeaderCell>
                <TableHeaderCell>Name</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {centers.map((center) => (
                <TableRow key={center.id}>
                  <TableCell>{branchNames.get(center.branchId) ?? center.branchId}</TableCell>
                  <TableCell>{center.code ?? '—'}</TableCell>
                  <TableCell>{center.name}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Card>
    </div>
  );
}
