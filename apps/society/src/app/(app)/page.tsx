import type { Metadata } from 'next';
import { Card, CardDescription, CardTitle } from '../../components/ui/card';
import { requireUser } from '../../lib/auth/require-user';
import { listBranches } from '../../lib/branches/service';
import { listMembers } from '../../lib/members/service';
import { hasPermission, PERMISSIONS, scopedBranches } from '../../lib/rbac/guards';
import { getRules } from '../../lib/rules/gate';
import { listAccounts } from '../../lib/savings/service';

export const metadata: Metadata = { title: 'Dashboard' };

export default async function HomePage() {
  const user = await requireUser();

  // The services re-authorize and apply branch scope on every call. A user
  // without a read grant sees no number instead of breaking the whole page.
  const [memberCount, branchCount, savingsAccountCount, rules] = await Promise.all([
    hasPermission(user, PERMISSIONS.MEMBER_VIEW)
      ? listMembers({ page: 1 }, user.id).then(({ total }) => total)
      : Promise.resolve(null),
    hasPermission(user, PERMISSIONS.BRANCH_VIEW)
      ? listBranches(user.id).then((branches) => branches.length)
      : Promise.resolve(null),
    hasPermission(user, PERMISSIONS.SAVINGS_VIEW)
      ? listAccounts({ page: 1 }, user.id).then(({ total }) => total)
      : Promise.resolve(null),
    getRules(),
  ]);
  // The enforced gate is branch-aware: only the branch whose rules were
  // verified may post. Show that, not a global "money moves anywhere" flag.
  const scope = scopedBranches(user);
  const verified =
    rules?.verifiedAt != null &&
    (scope.includes('*') || scope.includes(rules.branchId));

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
        <CardTitle>{verified ? 'Rules verified' : 'Rules not verified'}</CardTitle>
        <CardDescription>
          {verified
            ? 'Money movement is enabled only for the branch whose rules were verified. Saving rules disables it again.'
            : 'Money movement stays disabled until the financial rules are configured and verified.'}
        </CardDescription>
      </Card>
    </div>
  );
}
