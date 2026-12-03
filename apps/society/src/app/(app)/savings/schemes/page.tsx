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
import { assertPermission, hasPermission } from '../../../../lib/rbac/guards';
import { PERMISSIONS } from '../../../../lib/rbac/permissions';
import { createScheme, listSchemes, schemeSchema } from '../../../../lib/savings/service';

export const metadata: Metadata = { title: 'Savings schemes' };

type PageProps = {
  searchParams: Promise<{ error?: string | string[] }>;
};

function rateLabel(rateBps: number): string {
  return `${(rateBps / 100).toFixed(2)}%`;
}

export default async function SavingsSchemesPage({ searchParams }: PageProps) {
  const user = await assertPermission(PERMISSIONS.SAVINGS_VIEW);
  const canOpen = hasPermission(user, PERMISSIONS.SAVINGS_OPEN);
  const [schemes, branches] = await Promise.all([listSchemes(user.id), listBranches(user.id)]);
  const { error } = await searchParams;
  const message =
    error === 'invalid'
      ? 'Check the scheme code, name, rate and branch before saving.'
      : error === 'create'
        ? 'The scheme could not be created. Its code may already be in use in this branch.'
        : undefined;
  const branchNames = new Map(branches.map((branch) => [branch.id, branch.name]));

  async function createAction(formData: FormData) {
    'use server';
    const actor = await assertPermission(PERMISSIONS.SAVINGS_OPEN);
    const rawRate = formData.get('rateBps');
    const parsed = schemeSchema.safeParse({
      branchId: formData.get('branchId'),
      code: formData.get('code'),
      name: formData.get('name'),
      rateBps:
        typeof rawRate === 'string' && rawRate.trim() !== '' ? Number(rawRate) : rawRate,
    });
    if (!parsed.success) {
      redirect('/savings/schemes?error=invalid');
    }
    try {
      await createScheme(parsed.data, actor.id);
    } catch {
      redirect('/savings/schemes?error=create');
    }
    revalidatePath('/savings/schemes');
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Savings schemes</h1>
        <p className="mt-1 text-sm text-slate-600">
          Schemes are defined per branch. Codes are unique within a branch; the rate is a whole
          number of basis points (100 bps = 1%).
        </p>
      </div>

      {message ? (
        <p role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          {message}
        </p>
      ) : null}

      {canOpen && branches.length > 0 ? (
        <Card>
          <CardTitle>Add a scheme</CardTitle>
          <CardDescription>Define a savings product before opening member accounts.</CardDescription>
          <form action={createAction} className="mt-4 grid gap-4 sm:grid-cols-2">
            <FormField id="new-scheme-code" label="Code" required hint="For example, REG">
              <Input
                id="new-scheme-code"
                name="code"
                required
                maxLength={64}
                autoComplete="off"
                aria-describedby="new-scheme-code-hint"
                placeholder="REG"
              />
            </FormField>
            <FormField id="new-scheme-name" label="Name" required>
              <Input id="new-scheme-name" name="name" required maxLength={120} autoComplete="off" />
            </FormField>
            <FormField
              id="new-scheme-rate"
              label="Rate (basis points)"
              required
              hint="A whole number from 0 to 10000"
            >
              <Input
                id="new-scheme-rate"
                name="rateBps"
                type="number"
                min={0}
                max={10000}
                step={1}
                required
                aria-describedby="new-scheme-rate-hint"
                placeholder="750"
              />
            </FormField>
            <FormField id="new-scheme-branch" label="Branch" required>
              <Select id="new-scheme-branch" name="branchId" required defaultValue={branches[0]!.id}>
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.code} — {branch.name}
                  </option>
                ))}
              </Select>
            </FormField>
            <div className="sm:col-span-2">
              <Button type="submit">Add scheme</Button>
            </div>
          </form>
        </Card>
      ) : null}

      <Card>
        <CardTitle>Scheme list</CardTitle>
        <CardDescription>
          {schemes.length === 0
            ? 'No savings schemes are available in your branches yet.'
            : `${schemes.length} scheme${schemes.length === 1 ? '' : 's'} shown.`}
        </CardDescription>
        <div className="mt-4">
          <Table caption="Savings schemes in your branches">
            <TableHead>
              <TableRow>
                <TableHeaderCell>Code</TableHeaderCell>
                <TableHeaderCell>Name</TableHeaderCell>
                <TableHeaderCell>Rate</TableHeaderCell>
                <TableHeaderCell>Branch</TableHeaderCell>
                <TableHeaderCell>Status</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {schemes.map((scheme) => (
                <TableRow key={scheme.id}>
                  <TableCell className="font-mono text-xs">{scheme.code}</TableCell>
                  <TableCell>{scheme.name}</TableCell>
                  <TableCell>
                    {rateLabel(scheme.rateBps)} <span className="text-slate-600">({scheme.rateBps} bps)</span>
                  </TableCell>
                  <TableCell>{branchNames.get(scheme.branchId) ?? scheme.branchId}</TableCell>
                  <TableCell>{scheme.isActive ? 'Active' : 'Inactive'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Card>
    </div>
  );
}
