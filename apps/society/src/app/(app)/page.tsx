import type { Metadata } from 'next';
import { Card, CardDescription, CardTitle } from '../../components/ui/card';
import { requireUser } from '../../lib/auth/require-user';
import { listBranches } from '../../lib/branches/service';
import { listMembers } from '../../lib/members/service';
import {
  ForbiddenError,
  hasPermission,
  PERMISSIONS,
  scopedBranches,
} from '../../lib/rbac/guards';
import { listRuleStatuses } from '../../lib/rules/gate';
import { listAccounts } from '../../lib/savings/service';

export const metadata: Metadata = { title: 'Dashboard' };

export default async function HomePage() {
  const user = await requireUser();
  const scope = scopedBranches(user);

  // The services re-authorize and apply branch scope on every call. A user
  // without a read grant sees no number instead of breaking the whole page.
  const [memberCount, branchList, savingsAccountCount] = await Promise.all([
    hasPermission(user, PERMISSIONS.MEMBER_VIEW)
      ? listMembers({ page: 1 }, user.id).then(({ total }) => total)
      : Promise.resolve(null),
    hasPermission(user, PERMISSIONS.BRANCH_VIEW)
      ? listBranches(user.id).catch((error: unknown) => {
          if (error instanceof ForbiddenError) {
            return [];
          }
          throw error;
        })
      : Promise.resolve(null),
    hasPermission(user, PERMISSIONS.SAVINGS_VIEW)
      ? listAccounts({ page: 1 }, user.id).then(({ total }) => total)
      : Promise.resolve(null),
  ]);

  // Admins see every branch; everyone else sees only the branches they are
  // assigned to. Rule verification is per branch, so the dashboard reports the
  // status of exactly the branches this actor can reach.
  const branchIds = scope.includes('*') ? (branchList ?? []).map((branch) => branch.id) : scope;
  const statuses = await listRuleStatuses(branchIds);
  const total = statuses.length;
  const verifiedStatuses = statuses.filter((status) => status.verified);
  const verifiedCount = verifiedStatuses.length;
  const branchCodes = new Map((branchList ?? []).map((branch) => [branch.id, branch.code]));
  const verifiedCodes = verifiedStatuses.map(
    (status) => branchCodes.get(status.branchId) ?? status.branchId,
  );
  const branchCount = branchList ? branchList.length : null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Dashboard</h1>
        <p className="mt-1 text-sm text-slate-600">
          Today at a glance for your cooperative society.
        </p>
      </div>

      <dl className="grid gap-4 sm:grid-cols-2">
        <Card>
          <dt className="text-sm font-medium text-slate-600">Members</dt>
          <dd
            className="mt-2 text-3xl font-semibold tabular-nums text-slate-900"
            data-testid="dashboard-member-count"
          >
            {memberCount ?? '—'}
          </dd>
        </Card>
        <Card>
          <dt className="text-sm font-medium text-slate-600">Branches</dt>
          <dd
            className="mt-2 text-3xl font-semibold tabular-nums text-slate-900"
            data-testid="dashboard-branch-count"
          >
            {branchCount ?? '—'}
          </dd>
        </Card>
        <Card>
          <dt className="text-sm font-medium text-slate-600">Savings accounts</dt>
          <dd
            className="mt-2 text-3xl font-semibold tabular-nums text-slate-900"
            data-testid="dashboard-savings-account-count"
          >
            {savingsAccountCount ?? '—'}
          </dd>
        </Card>
      </dl>

      <Card>
        <CardTitle>
          {total === 0 || verifiedCount === 0
            ? 'Rules not verified'
            : `Rules verified for ${verifiedCount} of ${total} branch${total === 1 ? '' : 'es'}`}
        </CardTitle>
        <CardDescription>
          {verifiedCount > 0
            ? `Money movement is enabled for ${verifiedCodes.join(', ')}. Saving rules disables it again.`
            : 'Money movement stays disabled until the financial rules are configured and verified.'}
        </CardDescription>
      </Card>
    </div>
  );
}
