import type { User } from '../../lib/auth/require-user';
import { Button } from '../ui/button';
import { BranchSwitcher } from './branch-switcher';

export type TopbarProps = {
  user: Pick<User, 'name' | 'email'>;
  branches?: string[];
};

export function Topbar({ user, branches = [] }: TopbarProps) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-6 lg:px-8">
      <div className="min-w-0">
        <p className="text-xs font-medium uppercase tracking-wide text-slate-600">Signed in as</p>
        <p className="truncate text-sm font-semibold text-slate-900">{user.name}</p>
      </div>

      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
        <BranchSwitcher branches={branches} />
        <form action="/api/auth/lock" method="post">
          <Button type="submit" variant="secondary" size="sm">
            Lock screen
          </Button>
        </form>
        <form action="/api/auth/logout" method="post">
          <Button type="submit" variant="secondary" size="sm">
            Sign out
          </Button>
        </form>
        <form action="/api/auth/logout-all" method="post">
          <Button type="submit" variant="secondary" size="sm">
            Sign out everywhere
          </Button>
        </form>
      </div>
    </header>
  );
}
