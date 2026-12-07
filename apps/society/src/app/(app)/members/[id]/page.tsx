import type { Metadata } from 'next';
import Link from 'next/link';
import { Card, CardDescription, CardTitle } from '../../../../components/ui/card';
import { decryptPii, decryptPiiWithAudit } from '../../../../lib/audit';
import { maskIdentifier } from '../../../../lib/pii';
import {
  getMember,
  listMemberBranches,
  listMemberGroups,
} from '../../../../lib/members/service';
import { assertPermission, hasPermission } from '../../../../lib/rbac/guards';
import { PERMISSIONS } from '../../../../lib/rbac/permissions';

export const metadata: Metadata = { title: 'Member details' };

type PageProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ created?: string | string[]; updated?: string | string[] }>;
};

export default async function MemberDetailPage({ params, searchParams }: PageProps) {
  const user = await assertPermission(PERMISSIONS.MEMBER_VIEW);
  const canViewKyc = hasPermission(user, PERMISSIONS.KYC_VIEW);
  const { id } = await params;
  const { created, updated } = await searchParams;
  const member = await getMember(id, user.id);
  const [branches, groups] = await Promise.all([
    listMemberBranches(user.id),
    listMemberGroups(user.id),
  ]);
  const branch = branches.find((candidate) => candidate.id === member.branchId);
  const group = groups.find((candidate) => candidate.id === member.groupId);

  // Only this audited path returns plaintext KYC; plain Drizzle reads keep the
  // ciphertext so list and edit screens never leak an unlogged identifier.
  // Without kyc.view the value is decrypted only to mask it, so no full
  // identifier is shown and no decrypt audit row is warranted.
  const aadhaarOrGst = member.aadhaarOrGst
    ? canViewKyc
      ? await decryptPiiWithAudit({
          value: member.aadhaarOrGst,
          actorId: user.id,
          branchId: member.branchId,
          entityType: 'member',
          entityId: member.id,
          field: 'aadhaarOrGst',
        })
      : maskIdentifier(decryptPii(member.aadhaarOrGst))
    : null;
  const pan = member.pan
    ? canViewKyc
      ? await decryptPiiWithAudit({
          value: member.pan,
          actorId: user.id,
          branchId: member.branchId,
          entityType: 'member',
          entityId: member.id,
          field: 'pan',
        })
      : maskIdentifier(decryptPii(member.pan))
    : null;

  const details: { label: string; value: string }[] = [
    { label: 'Member no.', value: member.memberNo },
    { label: 'Branch', value: branch ? `${branch.code} — ${branch.name}` : member.branchId },
    { label: 'Group', value: group?.name ?? '—' },
    { label: 'F/H name', value: member.guardianName ?? '—' },
    { label: 'Senior citizen', value: member.seniorCitizen ? 'Yes' : 'No' },
    { label: 'Enroll date', value: member.enrollDate },
    { label: 'Aadhaar/GST', value: aadhaarOrGst ?? '—' },
    { label: 'PAN', value: pan ?? '—' },
    { label: 'KYC status', value: member.kycStatus },
    { label: 'Mobile', value: member.mobile },
    { label: 'Loans', value: '—' },
    { label: 'Deposits', value: '—' },
    { label: 'Status', value: member.status },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{member.name}</h1>
          <p className="mt-1 text-sm text-slate-600">
            Member {member.memberNo} · {branch?.code ?? member.branchId}
          </p>
        </div>
        {hasPermission(user, PERMISSIONS.MEMBER_EDIT) ? (
          <Link
            href={`/members/${member.id}/edit`}
            className="inline-flex items-center rounded-md bg-brand-700 px-4 py-2 text-sm font-medium text-white hover:bg-brand-800"
          >
            Edit member
          </Link>
        ) : null}
      </div>

      {created || updated ? (
        <p role="status" className="rounded-md border border-green-300 bg-green-50 p-3 text-sm text-green-800">
          {updated ? 'Member updated.' : 'Member created.'}
        </p>
      ) : null}

      <Card>
        <CardTitle>Member record</CardTitle>
        <CardDescription>
          {canViewKyc
            ? 'KYC identifiers were decrypted and logged against your account.'
            : 'Full Aadhaar/PAN require the kyc.view permission; only the last four digits are shown.'}
        </CardDescription>
        <dl className="mt-4 grid gap-x-8 gap-y-4 sm:grid-cols-2">
          {details.map((detail) => (
            <div key={detail.label} className="border-b border-slate-100 pb-3">
              <dt className="text-xs font-semibold uppercase tracking-wide text-slate-600">{detail.label}</dt>
              <dd className="mt-1 text-sm text-slate-900">{detail.value}</dd>
            </div>
          ))}
        </dl>
      </Card>

      <Link href="/members" className="text-sm text-brand-700 underline underline-offset-2">
        Back to members
      </Link>
    </div>
  );
}
