import type { ReactNode } from 'react';
import { AppShell } from '../../components/shell/app-shell';
import { requireUser } from '../../lib/auth/require-user';
import { scopedBranches } from '../../lib/rbac/guards';

/** Every (app) route is authenticated and wrapped in the shared shell. */
export default async function AuthenticatedLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  return (
    <AppShell user={user} branches={scopedBranches(user)}>
      {children}
    </AppShell>
  );
}
