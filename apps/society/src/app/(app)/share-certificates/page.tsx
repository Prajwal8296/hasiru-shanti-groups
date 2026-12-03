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
  InsufficientSharesError,
  issueShareCertificate,
  listShareCertificates,
  shareCertificateSchema,
} from '../../../lib/holdings/service';
import { listMembers } from '../../../lib/members/service';
import { assertPermission, hasPermission } from '../../../lib/rbac/guards';
import { PERMISSIONS } from '../../../lib/rbac/permissions';

export const metadata: Metadata = { title: 'Share certificates' };

type PageProps = {
  searchParams: Promise<{ created?: string | string[]; error?: string | string[] }>;
};

export default async function ShareCertificatesPage({ searchParams }: PageProps) {
  const user = await assertPermission(PERMISSIONS.MEMBER_VIEW);
  const [rows, members] = await Promise.all([
    listShareCertificates(user.id),
    listMembers({ page: 1 }, user.id),
  ]);
  const { created, error } = await searchParams;
  const canCreate = hasPermission(user, PERMISSIONS.MEMBER_CREATE);
  const memberNames = new Map(members.rows.map((member) => [member.id, `${member.memberNo} — ${member.name}`]));

  async function createAction(formData: FormData) {
    'use server';
    const actor = await assertPermission(PERMISSIONS.MEMBER_CREATE);
    const parsed = shareCertificateSchema.safeParse({
      memberId: formData.get('memberId'),
      certificateNo: formData.get('certificateNo'),
      shares: Number(formData.get('shares')),
    });
    if (!parsed.success) {
      redirect('/share-certificates?error=invalid');
    }
    try {
      await issueShareCertificate(parsed.data, actor.id);
    } catch (error) {
      if (error instanceof InsufficientSharesError) {
        redirect('/share-certificates?error=shares');
      }
      redirect('/share-certificates?error=create');
    }
    revalidatePath('/share-certificates');
    redirect('/share-certificates?created=1');
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Share certificates</h1>
        <p className="mt-1 text-sm text-slate-600">
          Certificates issued for member shareholdings. Records are append-only.
        </p>
      </div>

      {created ? (
        <p role="status" className="rounded-md border border-green-300 bg-green-50 p-3 text-sm text-green-800">
          Share certificate issued.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          {error === 'invalid'
            ? 'Check the member, certificate number and share count before saving.'
            : error === 'shares'
              ? 'That member does not hold enough shares for this certificate.'
              : 'The certificate could not be issued. Its number may already be in use.'}
        </p>
      ) : null}

      {canCreate ? (
        <Card>
          <CardTitle>Issue a certificate</CardTitle>
          <CardDescription>Certificate numbers must be unique within the society.</CardDescription>
          <form action={createAction} className="mt-4 grid gap-4 sm:grid-cols-2">
            <FormField id="certificate-member" label="Member" required>
              <Select id="certificate-member" name="memberId" required defaultValue="" disabled={members.rows.length === 0}>
                <option value="" disabled>Select a member</option>
                {members.rows.map((member) => (
                  <option key={member.id} value={member.id}>{memberNames.get(member.id)}</option>
                ))}
              </Select>
            </FormField>
            <FormField id="certificate-no" label="Certificate number" required>
              <Input id="certificate-no" name="certificateNo" required maxLength={64} autoComplete="off" />
            </FormField>
            <FormField id="certificate-shares" label="Shares" required>
              <Input id="certificate-shares" name="shares" type="number" min="1" step="1" required />
            </FormField>
            <div className="sm:col-span-2">
              <Button type="submit" disabled={members.rows.length === 0}>Issue certificate</Button>
            </div>
          </form>
        </Card>
      ) : null}

      <Card>
        <CardTitle>Certificates</CardTitle>
        <CardDescription>
          {rows.length === 0
            ? 'No certificates are available in your branches.'
            : `${rows.length} certificate(s) shown.`}
        </CardDescription>
        <div className="mt-4">
          <Table caption="Share certificates issued to members">
            <TableHead>
              <TableRow>
                <TableHeaderCell>Certificate no.</TableHeaderCell>
                <TableHeaderCell>Member</TableHeaderCell>
                <TableHeaderCell>Shares</TableHeaderCell>
                <TableHeaderCell>Issued</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow><TableCell colSpan={4}>No certificates issued.</TableCell></TableRow>
              ) : (
                rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="font-medium text-slate-900">{row.certificateNo}</TableCell>
                    <TableCell>{memberNames.get(row.memberId) ?? row.memberId}</TableCell>
                    <TableCell>{row.shares}</TableCell>
                    <TableCell>{row.issuedAt.toISOString().slice(0, 10)}</TableCell>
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
