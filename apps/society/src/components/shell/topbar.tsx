import Link from 'next/link';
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
        <Link
          href="/lockscreen"
          className="rounded-md px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
        >
          Lock screen
        </Link>
        <form action="/api/auth/logout" method="post">
          <Button type="submit" variant="secondary" size="sm">
            Sign out
          </Button>
        </form>
      </div>
    </header>
  );
}
