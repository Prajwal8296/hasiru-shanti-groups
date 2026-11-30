import type { Metadata } from 'next';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { Button } from '../../../../components/ui/button';
import { Card, CardDescription, CardTitle } from '../../../../components/ui/card';
import { FormField } from '../../../../components/ui/form-field';
import { Input } from '../../../../components/ui/input';
import { Select } from '../../../../components/ui/select';
import {
  createMember,
  createMemberSchema,
  listMemberBranches,
  listMemberGroups,
  type Member,
} from '../../../../lib/members/service';
import { assertPermission } from '../../../../lib/rbac/guards';
import { PERMISSIONS } from '../../../../lib/rbac/permissions';

export const metadata: Metadata = { title: 'New member' };

type PageProps = {
  searchParams: Promise<{ error?: string | string[] }>;
};

function text(formData: FormData, key: string): string | undefined {
  const value = formData.get(key);
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

export default async function NewMemberPage({ searchParams }: PageProps) {
  const user = await assertPermission(PERMISSIONS.MEMBER_CREATE);
  const [branches, groups] = await Promise.all([
    listMemberBranches(user.id, PERMISSIONS.MEMBER_CREATE),
    listMemberGroups(user.id, PERMISSIONS.MEMBER_CREATE),
  ]);
  const { error } = await searchParams;

  async function createAction(formData: FormData) {
    'use server';
    const actor = await assertPermission(PERMISSIONS.MEMBER_CREATE);
    const parsed = createMemberSchema.safeParse({
      branchId: formData.get('branchId'),
      groupId: text(formData, 'groupId'),
      name: formData.get('name'),
      guardianName: text(formData, 'guardianName'),
      seniorCitizen: formData.get('seniorCitizen') === 'on',
      enrollDate: formData.get('enrollDate'),
      aadhaarOrGst: text(formData, 'aadhaarOrGst'),
      pan: text(formData, 'pan'),
      kycStatus: formData.get('kycStatus'),
      mobile: formData.get('mobile'),
      status: formData.get('status'),
    });
    if (!parsed.success) {
      redirect('/members/new?error=invalid');
    }

    let created: Member | undefined;
    try {
      created = await createMember(parsed.data, actor.id);
    } catch {
      // Surface a validation or database failure without leaving a half-written record.
    }
    if (!created) {
      redirect('/members/new?error=create');
    }
    revalidatePath('/members');
    redirect(`/members/${created.id}?created=1`);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">New member</h1>
        <p className="mt-1 text-sm text-slate-600">
          The member number is assigned automatically from the branch sequence.
        </p>
      </div>

      {error ? (
        <p role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          {error === 'invalid'
            ? 'Check the name, branch, date, mobile and KYC details before saving.'
            : 'The member could not be saved. The member number may already be in use.'}
        </p>
      ) : null}

      <Card>
        <CardTitle>Member details</CardTitle>
        <CardDescription>KYC identifiers are encrypted when saved and revealed only with an audit entry.</CardDescription>
        <form action={createAction} className="mt-4 grid gap-4 sm:grid-cols-2">
          <FormField id="new-member-branch" label="Branch" required>
            <Select id="new-member-branch" name="branchId" required defaultValue="">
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
          <FormField id="new-member-group" label="Group" hint="Optional">
            <Select id="new-member-group" name="groupId" defaultValue="">
              <option value="">No group</option>
              {groups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.code ? `${group.code} — ` : ''}
                  {group.name}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField id="new-member-name" label="Name" required>
            <Input id="new-member-name" name="name" required maxLength={120} autoComplete="off" />
          </FormField>
          <FormField id="new-member-guardian" label="F/H name" hint="Parent or guardian, optional">
            <Input id="new-member-guardian" name="guardianName" maxLength={120} />
          </FormField>
          <FormField id="new-member-enroll" label="Enroll date" required>
            <Input id="new-member-enroll" name="enrollDate" type="date" required />
          </FormField>
          <FormField id="new-member-mobile" label="Mobile" required hint="10-digit Indian mobile number">
            <Input id="new-member-mobile" name="mobile" type="tel" inputMode="numeric" required pattern="[6-9][0-9]{9}" />
          </FormField>
          <FormField id="new-member-aadhaar" label="Aadhaar/GST" hint="Optional; encrypted at rest">
            <Input id="new-member-aadhaar" name="aadhaarOrGst" maxLength={64} autoComplete="off" />
          </FormField>
          <FormField id="new-member-pan" label="PAN" hint="Optional; ABCDE1234F format">
            <Input id="new-member-pan" name="pan" maxLength={10} autoComplete="off" />
          </FormField>
          <FormField id="new-member-kyc" label="KYC status" required>
            <Select id="new-member-kyc" name="kycStatus" required defaultValue="pending">
              <option value="pending">Pending</option>
              <option value="verified">Verified</option>
              <option value="rejected">Rejected</option>
            </Select>
          </FormField>
          <FormField id="new-member-status" label="Status" required>
            <Select id="new-member-status" name="status" required defaultValue="active">
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </Select>
          </FormField>
          <fieldset className="sm:col-span-2">
            <legend className="text-sm font-medium text-slate-800">Senior citizen</legend>
            <div className="mt-2 flex items-center gap-2">
              <input
                id="new-member-senior"
                type="checkbox"
                name="seniorCitizen"
                className="size-4 accent-brand-700"
              />
              <label htmlFor="new-member-senior" className="text-sm text-slate-800">
                Member is a senior citizen
              </label>
            </div>
          </fieldset>
          <div className="flex gap-3 sm:col-span-2">
            <Button type="submit" disabled={branches.length === 0}>
              Save member
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
