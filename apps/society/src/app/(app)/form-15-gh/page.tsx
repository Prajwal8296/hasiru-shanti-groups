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
  form15Schema,
  listForm15Records,
  recordForm15,
} from '../../../lib/holdings/service';
import { listMembers } from '../../../lib/members/service';
import { displayToPaise, formatPaise } from '../../../lib/money';
import { assertPermission, hasPermission } from '../../../lib/rbac/guards';
import { PERMISSIONS } from '../../../lib/rbac/permissions';

export const metadata: Metadata = { title: 'Form 15G/H' };

type PageProps = {
  searchParams: Promise<{ created?: string | string[]; error?: string | string[] }>;
};

function text(formData: FormData, key: string): string | undefined {
  const value = formData.get(key);
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/** Blank amounts are stored as SQL NULL; invalid amounts are left for Zod. */
function optionalPaise(formData: FormData, key: string): string | undefined {
  const value = text(formData, key);
  if (value === undefined) {
    return undefined;
  }
  try {
    return displayToPaise(value).toString();
  } catch {
    return '';
  }
}

export default async function Form15Page({ searchParams }: PageProps) {
  const user = await assertPermission(PERMISSIONS.MEMBER_VIEW);
  const [rows, members] = await Promise.all([
    listForm15Records(user.id),
    listMembers({ page: 1 }, user.id),
  ]);
  const { created, error } = await searchParams;
  const canCreate = hasPermission(user, PERMISSIONS.MEMBER_CREATE);
  const memberNames = new Map(members.rows.map((member) => [member.id, `${member.memberNo} — ${member.name}`]));

  async function createAction(formData: FormData) {
    'use server';
    const actor = await assertPermission(PERMISSIONS.MEMBER_CREATE);
    const parsed = form15Schema.safeParse({
      memberId: formData.get('memberId'),
      financialYear: formData.get('financialYear'),
      formType: formData.get('formType'),
      declaredAmountPaise: optionalPaise(formData, 'declaredAmount'),
    });
    if (!parsed.success) {
      redirect('/form-15-gh?error=invalid');
    }
    try {
      await recordForm15(parsed.data, actor.id);
    } catch {
      redirect('/form-15-gh?error=create');
    }
    revalidatePath('/form-15-gh');
    redirect('/form-15-gh?created=1');
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Form 15G/H</h1>
        <p className="mt-1 text-sm text-slate-600">
          Declarations filed by members to receive payment without tax deduction. Records are append-only.
        </p>
      </div>

      {created ? (
        <p role="status" className="rounded-md border border-green-300 bg-green-50 p-3 text-sm text-green-800">
          Declaration recorded.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          {error === 'invalid'
            ? 'Check the member, financial year (YYYY-YY), form type and amount.'
            : 'The declaration could not be recorded.'}
        </p>
      ) : null}

      {canCreate ? (
        <Card>
          <CardTitle>Record a declaration</CardTitle>
          <CardDescription>Amounts are entered in rupees and stored as integer paise.</CardDescription>
          <form action={createAction} className="mt-4 grid gap-4 sm:grid-cols-2">
            <FormField id="form15-member" label="Member" required>
              <Select id="form15-member" name="memberId" required defaultValue="" disabled={members.rows.length === 0}>
                <option value="" disabled>Select a member</option>
                {members.rows.map((member) => (
                  <option key={member.id} value={member.id}>{memberNames.get(member.id)}</option>
                ))}
              </Select>
            </FormField>
            <FormField id="form15-year" label="Financial year" required hint="For example, 2025-26">
              <Input id="form15-year" name="financialYear" required pattern="[0-9]{4}-[0-9]{2}" placeholder="2025-26" maxLength={7} />
            </FormField>
            <FormField id="form15-type" label="Form type" required>
              <Select id="form15-type" name="formType" required defaultValue="15G">
                <option value="15G">Form 15G</option>
                <option value="15H">Form 15H</option>
              </Select>
            </FormField>
            <FormField id="form15-amount" label="Declared amount (₹)" hint="Optional">
              <Input id="form15-amount" name="declaredAmount" inputMode="decimal" placeholder="0.00" />
            </FormField>
            <div className="sm:col-span-2">
              <Button type="submit" disabled={members.rows.length === 0}>Record declaration</Button>
            </div>
          </form>
        </Card>
      ) : null}

      <Card>
        <CardTitle>Declarations</CardTitle>
        <CardDescription>
          {rows.length === 0
            ? 'No declarations are available in your branches.'
            : `${rows.length} declaration(s) shown.`}
        </CardDescription>
        <div className="mt-4">
          <Table caption="Form 15G and 15H declarations">
            <TableHead>
              <TableRow>
                <TableHeaderCell>Member</TableHeaderCell>
                <TableHeaderCell>Financial year</TableHeaderCell>
                <TableHeaderCell>Form</TableHeaderCell>
                <TableHeaderCell>Declared amount</TableHeaderCell>
                <TableHeaderCell>Recorded</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow><TableCell colSpan={5}>No declarations recorded.</TableCell></TableRow>
              ) : (
                rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>{memberNames.get(row.memberId) ?? row.memberId}</TableCell>
                    <TableCell>{row.financialYear}</TableCell>
                    <TableCell>{row.formType}</TableCell>
                    <TableCell>{row.declaredAmountPaise === null ? '—' : `₹${formatPaise(row.declaredAmountPaise)}`}</TableCell>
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
