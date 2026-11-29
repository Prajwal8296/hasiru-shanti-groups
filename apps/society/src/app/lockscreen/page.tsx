import type { Metadata } from 'next';
import { requireUser } from '../../lib/auth/require-user';

export const metadata: Metadata = { title: 'Lock screen' };

/** Re-enter the current user's password to resume this locked session. */
export default async function LockScreenPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  // The only page allowed to read a locked session without bouncing to itself.
  const [user, { error }] = await Promise.all([
    requireUser({ allowLocked: true }),
    searchParams,
  ]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-900 px-4 py-10">
      <div className="w-full max-w-md rounded-lg bg-white p-8 shadow-lg">
        <h1 className="mb-2 text-2xl font-semibold text-slate-900">Screen locked</h1>
        <p className="mb-2 text-sm text-slate-600">
          Signed in as {user.email}. Enter your password to continue.
        </p>
        <p className="mb-6 text-sm text-slate-600">
          Leaving this page keeps the session locked; use another account to sign in instead.
        </p>

        <form action="/api/auth/unlock" method="post" className="space-y-5">
          <div>
            <label htmlFor="lock-password" className="mb-1 block text-sm font-medium text-slate-700">
              Password
            </label>
            <input
              id="lock-password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900"
            />
          </div>
          {error === 'invalid' && (
            <p role="alert" className="text-sm text-red-700">
              Incorrect password. The session is still locked.
            </p>
          )}
          <button
            type="submit"
            className="w-full rounded-md bg-slate-900 px-4 py-2 font-medium text-white hover:bg-slate-800"
          >
            Unlock
          </button>
        </form>

        <form action="/api/auth/logout" method="post" className="mt-4">
          <button type="submit" className="text-sm text-slate-600 underline">
            Use another account
          </button>
        </form>
      </div>
    </main>
  );
}
