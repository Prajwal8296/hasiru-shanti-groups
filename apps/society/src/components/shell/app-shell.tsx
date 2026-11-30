import type { ReactNode } from 'react';
import type { User } from '../../lib/auth/require-user';
import { Sidebar } from './sidebar';
import { Topbar } from './topbar';

export type AppShellProps = {
  user: Pick<User, 'name' | 'email'>;
  branches: string[];
  children: ReactNode;
};

/** Shared layout for every authenticated page. */
export function AppShell({ user, branches, children }: AppShellProps) {
  return (
    <div className="min-h-screen md:flex">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-brand-700 focus:shadow-lg"
      >
        Skip to main content
      </a>
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar user={user} branches={branches} />
        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6 lg:px-8"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
