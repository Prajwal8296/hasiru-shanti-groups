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
import { assertPermission } from '../../../lib/rbac/guards';
import { PERMISSIONS } from '../../../lib/rbac/permissions';
import {
  assignRole,
  createUser,
  createUserSchema,
  listManageableBranches,
  listRoleOptions,
  listUsers,
  setUserBranches,
} from '../../../lib/users/service';

export const metadata: Metadata = { title: 'Users' };

type PageProps = {
  searchParams: Promise<{ error?: string | string[] }>;
};

/** Only ids and the intended change come from the browser; rights are re-read server-side. */
function branchIdsFrom(formData: FormData): string[] {
  return formData
    .getAll('branchIds')
    .filter((value): value is string => typeof value === 'string');
}

export default async function UsersPage({ searchParams }: PageProps) {
  const user = await assertPermission(PERMISSIONS.USER_MANAGE);
  const [rows, roles, branches] = await Promise.all([
    listUsers(user.id),
    listRoleOptions(user.id),
    listManageableBranches(user.id),
  ]);
  const { error } = await searchParams;
  const message =
    error === 'invalid'
      ? 'Check the email, password, role and branches before saving.'
      : error === 'create'
        ? 'The user could not be created. The email may already be in use.'
        : error === 'role'
          ? 'The role could not be assigned to that user.'
          : error === 'branches'
            ? 'The branch assignments could not be saved.'
            : undefined;
  const branchNames = new Map(branches.map((branch) => [branch.id, `${branch.code} — ${branch.name}`]));

  async function createAction(formData: FormData) {
    'use server';
    const actor = await assertPermission(PERMISSIONS.USER_MANAGE);
    const parsed = createUserSchema.safeParse({
      email: formData.get('email'),
      password: formData.get('password'),
      roleId: formData.get('roleId'),
      branchIds: branchIdsFrom(formData),
    });
    if (!parsed.success) {
      redirect('/users?error=invalid');
    }
    try {
      await createUser(parsed.data, actor.id);
    } catch {
      redirect('/users?error=create');
    }
    revalidatePath('/users');
  }

  async function roleAction(formData: FormData) {
    'use server';
    const actor = await assertPermission(PERMISSIONS.USER_MANAGE);
    const userId = formData.get('userId');
    const roleId = formData.get('roleId');
    if (typeof userId !== 'string' || typeof roleId !== 'string') {
      redirect('/users?error=invalid');
    }
    try {
      await assignRole(userId, roleId, actor.id);
    } catch {
      redirect('/users?error=role');
    }
    revalidatePath('/users');
  }

  async function branchesAction(formData: FormData) {
    'use server';
    const actor = await assertPermission(PERMISSIONS.USER_MANAGE);
    const userId = formData.get('userId');
    if (typeof userId !== 'string') {
      redirect('/users?error=invalid');
    }
    try {
      await setUserBranches(userId, branchIdsFrom(formData), actor.id);
    } catch {
      redirect('/users?error=branches');
    }
    revalidatePath('/users');
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Users</h1>
        <p className="mt-1 text-sm text-slate-600">
          Staff accounts, roles and branch access. Changes are recorded in the audit log. Your own
          role and branches cannot be changed here; another administrator must do it.
        </p>
      </div>

      {message ? (
        <p role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          {message}
        </p>
      ) : null}

      <Card>
        <CardTitle>Add a user</CardTitle>
        <CardDescription>
          Accounts are created with a temporary password and only the branches you choose.
        </CardDescription>
        <form action={createAction} className="mt-4 grid gap-4 sm:grid-cols-2">
          <FormField id="new-user-email" label="Email" required>
            <Input
              id="new-user-email"
              name="email"
              type="email"
              required
              autoComplete="off"
              maxLength={254}
            />
          </FormField>
          <FormField id="new-user-password" label="Temporary password" required hint="At least 8 characters">
            <Input
              id="new-user-password"
              name="password"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
            />
          </FormField>
          <FormField id="new-user-role" label="Role" required>
            <Select id="new-user-role" name="roleId" required defaultValue="">
              <option value="" disabled>
                Select a role
              </option>
              {roles.map((role) => (
                <option key={role.id} value={role.id}>
                  {role.name}
                </option>
              ))}
            </Select>
          </FormField>
          <fieldset className="space-y-2 sm:col-span-2">
            <legend className="text-sm font-medium text-slate-800">Branches</legend>
            {branches.length === 0 ? (
              <p className="text-sm text-slate-600">No branches are available to your account.</p>
            ) : (
              <div className="flex flex-wrap gap-x-6 gap-y-2">
                {branches.map((branch) => (
                  <div key={branch.id} className="flex items-center gap-2">
                    <input
                      id={`new-user-branch-${branch.id}`}
                      type="checkbox"
                      name="branchIds"
                      value={branch.id}
                      className="size-4 accent-brand-700"
                    />
                    <label htmlFor={`new-user-branch-${branch.id}`} className="text-sm text-slate-800">
                      {branch.code} — {branch.name}
                    </label>
                  </div>
                ))}
              </div>
            )}
          </fieldset>
          <div className="sm:col-span-2">
            <Button type="submit" disabled={roles.length === 0}>
              Add user
            </Button>
          </div>
        </form>
      </Card>

      <Card>
        <CardTitle>User list</CardTitle>
        <CardDescription>
          {rows.length === 0
            ? 'No users are visible in your branches yet.'
            : `${rows.length} user${rows.length === 1 ? '' : 's'} shown.`}
        </CardDescription>
        <div className="mt-4">
          <Table caption="Users, roles and branch assignments">
            <TableHead>
              <TableRow>
                <TableHeaderCell>Name</TableHeaderCell>
                <TableHeaderCell>Email</TableHeaderCell>
                <TableHeaderCell>Role</TableHeaderCell>
                <TableHeaderCell>Branches</TableHeaderCell>
                <TableHeaderCell>Change role</TableHeaderCell>
                <TableHeaderCell>Change branches</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell>{row.name}</TableCell>
                  <TableCell>{row.email}</TableCell>
                  <TableCell>{row.roleName}</TableCell>
                  <TableCell>
                    {row.branchIds.length === 0
                      ? '—'
                      : row.branchIds.map((id) => branchNames.get(id) ?? id).join(', ')}
                  </TableCell>
                  <TableCell>
                    <form action={roleAction} className="flex flex-wrap items-end gap-2">
                      <Input type="hidden" name="userId" value={row.id} />
                      <FormField id={`role-${row.id}`} label={`Role for ${row.email}`} required>
                        <Select
                          id={`role-${row.id}`}
                          name="roleId"
                          defaultValue={row.roleId}
                          required
                        >
                          {roles.map((role) => (
                            <option key={role.id} value={role.id}>
                              {role.name}
                            </option>
                          ))}
                        </Select>
                      </FormField>
                      <Button type="submit" variant="secondary" size="sm">
                        Save role
                      </Button>
                    </form>
                  </TableCell>
                  <TableCell>
                    <form action={branchesAction} className="space-y-2">
                      <Input type="hidden" name="userId" value={row.id} />
                      <fieldset>
                        <legend className="sr-only">Branches for {row.email}</legend>
                        {branches.map((branch) => (
                          <div key={branch.id} className="flex items-center gap-2">
                            <input
                              id={`branches-${row.id}-${branch.id}`}
                              type="checkbox"
                              name="branchIds"
                              value={branch.id}
                              defaultChecked={row.branchIds.includes(branch.id)}
                              className="size-4 accent-brand-700"
                            />
                            <label
                              htmlFor={`branches-${row.id}-${branch.id}`}
                              className="text-sm text-slate-800"
                            >
                              {branch.code}
                            </label>
                          </div>
                        ))}
                      </fieldset>
                      <Button type="submit" variant="secondary" size="sm">
                        Save branches
                      </Button>
                    </form>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Card>
    </div>
  );
}
