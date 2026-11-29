import type { Metadata } from 'next';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { Button } from '../../../../components/ui/button';
import { Card, CardDescription, CardTitle } from '../../../../components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from '../../../../components/ui/table';
import { assertPermission } from '../../../../lib/rbac/guards';
import { ALL_PERMISSIONS, PERMISSIONS, type Permission } from '../../../../lib/rbac/permissions';
import { listRoleMatrix, setRolePermissions } from '../../../../lib/users/service';

export const metadata: Metadata = { title: 'Roles and permissions' };

type PageProps = {
  searchParams: Promise<{ error?: string | string[] }>;
};

function labelFor(permission: Permission): string {
  const [group, action] = permission.split('.');
  return `${group?.replace(/^./, (letter) => letter.toUpperCase()) ?? ''}: ${
    action ?? ''
  }`;
}

export default async function RolesPage({ searchParams }: PageProps) {
  const user = await assertPermission(PERMISSIONS.USER_MANAGE);
  const roles = await listRoleMatrix(user.id);
  const { error } = await searchParams;
  const message =
    error === 'invalid'
      ? 'Choose a valid role before saving its permissions.'
      : error === 'save'
        ? 'The permission matrix could not be saved.'
        : undefined;

  async function saveAction(formData: FormData) {
    'use server';
    const actor = await assertPermission(PERMISSIONS.USER_MANAGE);
    const roleId = formData.get('roleId');
    if (typeof roleId !== 'string' || roleId === '') {
      redirect('/settings/roles?error=invalid');
    }
    // Unchecked boxes are absent from FormData, so an empty array means
    // "revoke everything" for this role, not "no change".
    const keys = formData
      .getAll('permissionKeys')
      .filter((value): value is string => typeof value === 'string');
    try {
      await setRolePermissions(roleId, keys, actor.id);
    } catch {
      redirect('/settings/roles?error=save');
    }
    revalidatePath('/settings/roles');
    revalidatePath('/users');
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Roles and permissions</h1>
        <p className="mt-1 text-sm text-slate-600">
          The saved matrix is authoritative for every role. Only an admin may change the admin
          role, you cannot edit your own role, and the last admin or user.manage holder cannot be
          removed. Clearing all boxes removes that role's grants.
        </p>
      </div>

      {message ? (
        <p role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          {message}
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        {roles.map((role) => (
          <Card key={role.id}>
            <CardTitle>{role.name}</CardTitle>
            <CardDescription>
              {role.description ?? `${role.grants.length} of ${ALL_PERMISSIONS.length} permissions granted.`}
            </CardDescription>
            <form action={saveAction} className="mt-4">
              <InputRoleId value={role.id} />
              <Table caption={`Permissions granted to ${role.name}`}>
                <TableHead>
                  <TableRow>
                    <TableHeaderCell>Permission</TableHeaderCell>
                    <TableHeaderCell>Granted</TableHeaderCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {ALL_PERMISSIONS.map((permission) => (
                    <TableRow key={permission}>
                      <TableCell>
                        <label htmlFor={`${role.id}-${permission}`} className="text-sm text-slate-800">
                          {labelFor(permission)}
                        </label>
                      </TableCell>
                      <TableCell>
                        <input
                          id={`${role.id}-${permission}`}
                          type="checkbox"
                          name="permissionKeys"
                          value={permission}
                          defaultChecked={role.grants.includes(permission)}
                          className="size-4 accent-brand-700"
                        />
                        <span className="sr-only"> for {role.name}</span>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <div className="mt-4">
                <Button type="submit" size="sm">
                  Save {role.name} permissions
                </Button>
              </div>
            </form>
          </Card>
        ))}
      </div>
    </div>
  );
}

/** Hidden role id: the browser supplies only which row to edit. */
function InputRoleId({ value }: { value: string }) {
  return <input type="hidden" name="roleId" value={value} />;
}
