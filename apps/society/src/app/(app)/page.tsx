import type { Metadata } from 'next';
import { requireUser } from '../../lib/auth/require-user';

export const metadata: Metadata = { title: 'Dashboard' };

/**
 * Minimal protected landing page so a sign-in has somewhere to go. Task 6
 * replaces this placeholder with the real dashboard and app shell.
 */
export default async function HomePage() {
  const user = await requireUser();

  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="text-2xl font-semibold text-slate-900">Dashboard</h1>
      <p className="mt-2 text-sm text-slate-600">Signed in as {user.name}.</p>
      <form action="/api/auth/logout" method="post" className="mt-6">
        <button
          type="submit"
          className="rounded-md border border-slate-300 px-4 py-2 text-slate-700 hover:bg-slate-100"
        >
          Sign out
        </button>
      </form>
    </main>
  );
}
