import type { Metadata } from 'next';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { Button } from '../../../../../components/ui/button';
import { Card, CardDescription, CardTitle } from '../../../../../components/ui/card';
import { FormField } from '../../../../../components/ui/form-field';
import { Input } from '../../../../../components/ui/input';
import { Select } from '../../../../../components/ui/select';
import {
  getMember,
  listMemberBranches,
  listMemberGroups,
  updateMember,
  updateMemberSchema,
  type Member,
} from '../../../../../lib/members/service';
import { assertPermission } from '../../../../../lib/rbac/guards';
import { PERMISSIONS } from '../../../../../lib/rbac/permissions';

export const metadata: Metadata = { title: 'Edit member' };

type PageProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string | string[] }>;
};

function text(formData: FormData, key: string): string | undefined {
  const value = formData.get(key);
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

export default async function EditMemberPage({ params, searchParams }: PageProps) {
  const user = await assertPermission(PERMISSIONS.MEMBER_EDIT);
  const { id } = await params;
  const member = await getMember(id, user.id, PERMISSIONS.MEMBER_EDIT);
  const [branches, groups] = await Promise.all([
    listMemberBranches(user.id, PERMISSIONS.MEMBER_EDIT),
    listMemberGroups(user.id, PERMISSIONS.MEMBER_EDIT),
  ]);
  const { error } = await searchParams;

  async function saveAction(formData: FormData) {
    'use server';
    const actor = await assertPermission(PERMISSIONS.MEMBER_EDIT);
    const groupValue = formData.get('groupId');
    const patch = updateMemberSchema.safeParse({
      branchId: formData.get('branchId'),
      groupId: typeof groupValue === 'string' && groupValue !== '' ? groupValue : null,
      name: formData.get('name'),
      guardianName: text(formData, 'guardianName') ?? (formData.get('clearGuardian') === 'on' ? null : undefined),
      seniorCitizen: formData.get('seniorCitizen') === 'on',
      enrollDate: formData.get('enrollDate'),
      aadhaarOrGst:
        text(formData, 'aadhaarOrGst') ?? (formData.get('clearAadhaar') === 'on' ? null : undefined),
      pan: text(formData, 'pan') ?? (formData.get('clearPan') === 'on' ? null : undefined),
      kycStatus: formData.get('kycStatus'),
      mobile: formData.get('mobile'),
      status: formData.get('status'),
    });
    if (!patch.success) {
      redirect(`/members/${id}/edit?error=invalid`);
    }

    let updated: Member | undefined;
    try {
      updated = await updateMember(id, patch.data, actor.id);
    } catch {
      // Report failure instead of silently discarding the edit.
    }
    if (!updated) {
      redirect(`/members/${id}/edit?error=save`);
    }
    revalidatePath('/members');
    revalidatePath(`/members/${id}`);
    redirect(`/members/${id}?updated=1`);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Edit member</h1>
        <p className="mt-1 text-sm text-slate-600">
          {member.name} · {member.memberNo}. Changes are recorded in the audit log.
        </p>
      </div>

      {error ? (
        <p role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          {error === 'invalid'
            ? 'Check the name, branch, date, mobile and KYC details before saving.'
            : 'The changes could not be saved.'}
        </p>
      ) : null}

      <Card>
        <CardTitle>Member details</CardTitle>
        <CardDescription>
          KYC identifiers stay encrypted; leave the fields blank to keep the values already on file.
        </CardDescription>
        <form action={saveAction} className="mt-4 grid gap-4 sm:grid-cols-2">
          <FormField id="edit-member-branch" label="Branch" required>
            <Select id="edit-member-branch" name="branchId" required defaultValue={member.branchId}>
              {branches.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.code} — {branch.name}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField id="edit-member-group" label="Group" hint="Optional">
            <Select id="edit-member-group" name="groupId" defaultValue={member.groupId ?? ''}>
              <option value="">No group</option>
              {groups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.code ? `${group.code} — ` : ''}
                  {group.name}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField id="edit-member-name" label="Name" required>
            <Input id="edit-member-name" name="name" required maxLength={120} defaultValue={member.name} />
          </FormField>
          <FormField id="edit-member-guardian" label="F/H name" hint="Optional">
            <Input
              id="edit-member-guardian"
              name="guardianName"
              maxLength={120}
              defaultValue={member.guardianName ?? ''}
            />
          </FormField>
          <FormField id="edit-member-enroll" label="Enroll date" required>
            <Input
              id="edit-member-enroll"
              name="enrollDate"
              type="date"
              required
              defaultValue={member.enrollDate}
            />
          </FormField>
          <FormField id="edit-member-mobile" label="Mobile" required>
            <Input
              id="edit-member-mobile"
              name="mobile"
              type="tel"
              inputMode="numeric"
              required
              pattern="[6-9][0-9]{9}"
              defaultValue={member.mobile}
            />
          </FormField>
          <FormField
            id="edit-member-aadhaar"
            label="Aadhaar/GST"
            hint={member.aadhaarOrGst ? 'On file — leave blank to keep' : 'Optional'}
          >
            <Input id="edit-member-aadhaar" name="aadhaarOrGst" maxLength={64} autoComplete="off" />
          </FormField>
          <FormField id="edit-member-pan" label="PAN" hint={member.pan ? 'On file — leave blank to keep' : 'Optional; ABCDE1234F'}>
            <Input id="edit-member-pan" name="pan" maxLength={10} autoComplete="off" />
          </FormField>
          <FormField id="edit-member-kyc" label="KYC status" required>
            <Select id="edit-member-kyc" name="kycStatus" required defaultValue={member.kycStatus}>
              <option value="pending">Pending</option>
              <option value="verified">Verified</option>
              <option value="rejected">Rejected</option>
            </Select>
          </FormField>
          <FormField id="edit-member-status" label="Status" required>
            <Select id="edit-member-status" name="status" required defaultValue={member.status}>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </Select>
          </FormField>
          <fieldset className="space-y-2 sm:col-span-2">
            <legend className="text-sm font-medium text-slate-800">Options</legend>
            <div className="flex flex-wrap gap-x-6 gap-y-2">
              <div className="flex items-center gap-2">
                <input
                  id="edit-member-senior"
                  type="checkbox"
                  name="seniorCitizen"
                  defaultChecked={member.seniorCitizen}
                  className="size-4 accent-brand-700"
                />
                <label htmlFor="edit-member-senior" className="text-sm text-slate-800">
                  Senior citizen
                </label>
              </div>
              {member.guardianName ? (
                <div className="flex items-center gap-2">
                  <input id="edit-member-clear-guardian" type="checkbox" name="clearGuardian" className="size-4 accent-brand-700" />
                  <label htmlFor="edit-member-clear-guardian" className="text-sm text-slate-800">
                    Clear F/H name
                  </label>
                </div>
              ) : null}
              {member.aadhaarOrGst ? (
                <div className="flex items-center gap-2">
                  <input id="edit-member-clear-aadhaar" type="checkbox" name="clearAadhaar" className="size-4 accent-brand-700" />
                  <label htmlFor="edit-member-clear-aadhaar" className="text-sm text-slate-800">
                    Clear Aadhaar/GST
                  </label>
                </div>
              ) : null}
              {member.pan ? (
                <div className="flex items-center gap-2">
                  <input id="edit-member-clear-pan" type="checkbox" name="clearPan" className="size-4 accent-brand-700" />
                  <label htmlFor="edit-member-clear-pan" className="text-sm text-slate-800">
                    Clear PAN
                  </label>
                </div>
              ) : null}
            </div>
          </fieldset>
          <div className="flex gap-3 sm:col-span-2">
            <Button type="submit">Save changes</Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
