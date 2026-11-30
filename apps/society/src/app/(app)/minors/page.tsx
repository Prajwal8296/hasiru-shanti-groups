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
import { createMinor, listMinors, minorSchema } from '../../../lib/holdings/service';
import { listMembers } from '../../../lib/members/service';
import { assertPermission, hasPermission } from '../../../lib/rbac/guards';
import { PERMISSIONS } from '../../../lib/rbac/permissions';

export const metadata: Metadata = { title: 'Minors' };

type PageProps = {
  searchParams: Promise<{ created?: string | string[]; error?: string | string[] }>;
};

function text(formData: FormData, key: string): string | undefined {
  const value = formData.get(key);
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

export default async function MinorsPage({ searchParams }: PageProps) {
  const user = await assertPermission(PERMISSIONS.MEMBER_VIEW);
  const [rows, members] = await Promise.all([
    listMinors(user.id),
    listMembers({ page: 1 }, user.id),
  ]);
  const { created, error } = await searchParams;
  const canCreate = hasPermission(user, PERMISSIONS.MEMBER_CREATE);
  const memberNames = new Map(members.rows.map((member) => [member.id, `${member.memberNo} — ${member.name}`]));

  async function createAction(formData: FormData) {
    'use server';
    const actor = await assertPermission(PERMISSIONS.MEMBER_CREATE);
    const parsed = minorSchema.safeParse({
      memberId: formData.get('memberId'),
      name: formData.get('name'),
      dateOfBirth: text(formData, 'dateOfBirth'),
      relation: text(formData, 'relation'),
    });
    if (!parsed.success) {
      redirect('/minors?error=invalid');
    }
    try {
      await createMinor(parsed.data, actor.id);
    } catch {
      redirect('/minors?error=create');
    }
    revalidatePath('/minors');
    redirect('/minors?created=1');
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Minors</h1>
        <p className="mt-1 text-sm text-slate-600">
          Children linked to a member account. Records are append-only.
        </p>
      </div>

      {created ? (
        <p role="status" className="rounded-md border border-green-300 bg-green-50 p-3 text-sm text-green-800">
          Minor recorded.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          {error === 'invalid'
            ? 'Check the member, name and date of birth before saving.'
            : 'The minor could not be recorded.'}
        </p>
      ) : null}

      {canCreate ? (
        <Card>
          <CardTitle>Add a minor</CardTitle>
          <CardDescription>Choose the member whose account holds the minor&apos;s details.</CardDescription>
          <form action={createAction} className="mt-4 grid gap-4 sm:grid-cols-2">
            <FormField id="minor-member" label="Member" required>
              <Select id="minor-member" name="memberId" required defaultValue="" disabled={members.rows.length === 0}>
                <option value="" disabled>Select a member</option>
                {members.rows.map((member) => (
                  <option key={member.id} value={member.id}>{memberNames.get(member.id)}</option>
                ))}
              </Select>
            </FormField>
            <FormField id="minor-name" label="Minor name" required>
              <Input id="minor-name" name="name" required maxLength={120} autoComplete="off" />
            </FormField>
            <FormField id="minor-dob" label="Date of birth" hint="Optional">
              <Input id="minor-dob" name="dateOfBirth" type="date" />
            </FormField>
            <FormField id="minor-relation" label="Relation" hint="For example, Daughter">
              <Input id="minor-relation" name="relation" maxLength={80} />
            </FormField>
            <div className="sm:col-span-2">
              <Button type="submit" disabled={members.rows.length === 0}>Record minor</Button>
            </div>
          </form>
        </Card>
      ) : null}

      <Card>
        <CardTitle>Minor records</CardTitle>
        <CardDescription>
          {rows.length === 0 ? 'No minor records are available in your branches.' : `${rows.length} record(s) shown.`}
        </CardDescription>
        <div className="mt-4">
          <Table caption="Minors linked to members">
            <TableHead>
              <TableRow>
                <TableHeaderCell>Member</TableHeaderCell>
                <TableHeaderCell>Minor name</TableHeaderCell>
                <TableHeaderCell>Date of birth</TableHeaderCell>
                <TableHeaderCell>Relation</TableHeaderCell>
                <TableHeaderCell>Recorded</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow><TableCell colSpan={5}>No minors recorded.</TableCell></TableRow>
              ) : (
                rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>{memberNames.get(row.memberId) ?? row.memberId}</TableCell>
                    <TableCell className="font-medium text-slate-900">{row.name}</TableCell>
                    <TableCell>{row.dateOfBirth ?? '—'}</TableCell>
                    <TableCell>{row.relation ?? '—'}</TableCell>
                    <TableCell>{row.createdAt.toISOString().slice(0, 10)}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </Card>
    </div>
  );
}
